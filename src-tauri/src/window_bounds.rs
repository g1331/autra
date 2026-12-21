use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::{fs, io, path::PathBuf};
use tauri::{Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewWindow, WindowEvent};

// The virtual desktop has physical (possibly negative) origins. Store dimensions
// in logical pixels so the same window survives a change of monitor DPI.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

#[derive(Clone, Copy)]
struct Area {
    origin: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    scale: f64,
}

impl From<&tauri::Monitor> for Area {
    fn from(m: &tauri::Monitor) -> Self {
        let work = m.work_area();
        Self {
            origin: work.position,
            size: work.size,
            scale: m.scale_factor(),
        }
    }
}

struct Placement {
    position: Option<PhysicalPosition<i32>>,
    size: PhysicalSize<u32>,
    minimum: PhysicalSize<u32>,
    maximized: bool,
}

fn placement(saved: Option<Bounds>, areas: &[Area], current: Area) -> Placement {
    let saved = saved.filter(|b| b.width > 0 && b.height > 0);
    let target = saved.and_then(|b| {
        areas.iter().find(|a| {
            (0..i64::from(a.size.width)).contains(&(i64::from(b.x) - i64::from(a.origin.x)))
                && (0..i64::from(a.size.height)).contains(&(i64::from(b.y) - i64::from(a.origin.y)))
        })
    });
    let area = target.copied().unwrap_or(current);
    let pixels = |n: u32| (f64::from(n) * area.scale).round() as u32;
    let minimum = PhysicalSize::new(
        pixels(1080).min(area.size.width),
        pixels(720).min(area.size.height),
    );
    let size = PhysicalSize::new(
        pixels(saved.map_or(1480, |b| b.width)).clamp(minimum.width, area.size.width),
        pixels(saved.map_or(920, |b| b.height)).clamp(minimum.height, area.size.height),
    );
    let position = saved.zip(target).map(|(b, a)| {
        PhysicalPosition::new(
            b.x.min(
                a.origin
                    .x
                    .saturating_add_unsigned(a.size.width - size.width),
            ),
            b.y.min(
                a.origin
                    .y
                    .saturating_add_unsigned(a.size.height - size.height),
            ),
        )
    });
    Placement {
        position,
        size,
        minimum,
        maximized: saved.is_some_and(|b| b.maximized),
    }
}

pub(super) struct WindowState {
    path: PathBuf,
    normal: Mutex<Option<Bounds>>,
}

fn capture(window: &WebviewWindow) -> tauri::Result<Bounds> {
    let pos = window.outer_position()?;
    let size = window
        .inner_size()?
        .to_logical::<u32>(window.scale_factor()?);
    Ok(Bounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized: false,
    })
}

pub(super) fn restore(window: &WebviewWindow, path: PathBuf) -> tauri::Result<WindowState> {
    let saved = fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let monitors = window.available_monitors()?;
    let areas: Vec<_> = monitors.iter().map(Area::from).collect();
    let current = window.current_monitor()?.or(window.primary_monitor()?);
    let mut normal = None;
    if let Some(monitor) = current.as_ref() {
        let plan = placement(saved, &areas, Area::from(monitor));
        window.set_min_size(Some(plan.minimum))?;
        if let Some(position) = plan.position {
            window.set_position(position)?;
        }
        window.set_size(plan.size)?;
        if plan.position.is_none() {
            window.center()?;
        }
        let mut bounds = capture(window)?;
        bounds.maximized = plan.maximized;
        normal = Some(bounds);
        if plan.maximized {
            window.maximize()?;
        }
    } else {
        window.center()?;
    }
    Ok(WindowState {
        path,
        normal: Mutex::new(normal),
    })
}

fn persist(path: &std::path::Path, bounds: Bounds) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let staging = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&staging, serde_json::to_vec(&bounds)?)?;
    fs::rename(staging, path)
}

pub(super) fn track(app: &tauri::AppHandle, event: &RunEvent) {
    let Some(state) = app.try_state::<WindowState>() else {
        return;
    };
    match event {
        RunEvent::WindowEvent {
            label,
            event:
                WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. },
            ..
        } if label == "main" => {
            if let Some(window) = app.get_webview_window(label)
                && let Ok(false) = window.is_minimized()
                && let Ok(maximized) = window.is_maximized()
            {
                if maximized {
                    if let Some(bounds) = state.normal.lock().as_mut() {
                        bounds.maximized = true;
                    }
                } else if let Ok(bounds) = capture(&window) {
                    *state.normal.lock() = Some(bounds);
                }
            }
        }
        RunEvent::Exit => {
            if let Some(bounds) = *state.normal.lock()
                && let Err(error) = persist(&state.path, bounds)
            {
                eprintln!("Cannot save window bounds: {error}");
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Area = Area {
        origin: PhysicalPosition::new(0, 0),
        size: PhysicalSize::new(1920, 1040),
        scale: 1.0,
    };
    const LEFT: Area = Area {
        origin: PhysicalPosition::new(-2560, -100),
        size: PhysicalSize::new(2560, 1400),
        scale: 1.5,
    };
    const SAVED: Bounds = Bounds {
        x: -2500,
        y: -80,
        width: 1200,
        height: 800,
        maximized: true,
    };

    #[test]
    fn replaces_saved_bounds_and_leaves_no_staging_file() {
        let dir = std::env::temp_dir().join(format!("autra-window-{}", std::process::id()));
        let path = dir.join("window.json");
        persist(&path, SAVED).unwrap();
        persist(
            &path,
            Bounds {
                x: 120,
                maximized: false,
                ..SAVED
            },
        )
        .unwrap();
        let restored: Bounds = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(restored.x, 120);
        assert!(!restored.maximized);
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn first_launch_corrupt_size_and_disconnected_display_center() {
        for saved in [
            None,
            Some(Bounds {
                x: 50,
                y: 10,
                width: 0,
                ..SAVED
            }),
            Some(SAVED),
        ] {
            assert_eq!(placement(saved, &[MAIN], MAIN).position, None);
        }
    }

    #[test]
    fn negative_secondary_preserves_physical_origin_and_scales_dimensions() {
        let plan = placement(Some(SAVED), &[MAIN, LEFT], MAIN);
        assert_eq!(plan.position, Some(PhysicalPosition::new(-2500, -80)));
        assert_eq!(plan.size, PhysicalSize::new(1800, 1200));
        assert!(plan.maximized);
    }

    #[test]
    fn clips_size_and_position_to_work_area_even_on_small_displays() {
        let saved = Bounds {
            x: 1919,
            y: 1000,
            width: u32::MAX,
            height: 1,
            ..SAVED
        };
        let plan = placement(Some(saved), &[MAIN], MAIN);
        assert_eq!(plan.size, PhysicalSize::new(1920, 720));
        assert_eq!(plan.position, Some(PhysicalPosition::new(0, 320)));
        let small = Area { scale: 2.0, ..MAIN };
        assert_eq!(placement(None, &[small], small).size, MAIN.size);
    }
}

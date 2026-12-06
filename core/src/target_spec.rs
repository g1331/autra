use serde::{Deserialize, Serialize};

/// Output identity, independent of the operating system running the workbench.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum BuildTarget {
    #[serde(rename = "windows-x64-controlled-v1")]
    WindowsX64ControlledV1,
    #[serde(rename = "linux-x64-controlled-v1")]
    LinuxX64ControlledV1,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TargetSpec {
    pub id: &'static str,
    pub abi: &'static str,
    pub native_port: &'static str,
    pub link_libraries: &'static [&'static str],
    pub binary_name: &'static str,
    pub object_format: &'static str,
    pub required_sections: &'static [&'static str],
    pub logical_clock: &'static str,
}

impl BuildTarget {
    pub const ALL: [Self; 2] = [Self::WindowsX64ControlledV1, Self::LinuxX64ControlledV1];

    pub const fn spec(self) -> TargetSpec {
        match self {
            Self::WindowsX64ControlledV1 => TargetSpec {
                id: "windows-x64-controlled-v1",
                abi: "x86_64-w64-mingw32",
                native_port: "FreeRTOS/MSVC-MingW + Windows host adapter",
                link_libraries: &["winmm", "bcrypt"],
                binary_name: "ecu_host_batch.exe",
                object_format: "PE32+ x86-64",
                required_sections: &[".text", ".data", ".rdata", ".tls", ".os_vec", ".os_code"],
                logical_clock: "explicit controlled 1ms tick",
            },
            Self::LinuxX64ControlledV1 => TargetSpec {
                id: "linux-x64-controlled-v1",
                abi: "x86_64-linux-gnu",
                native_port: "FreeRTOS/GCC Posix + Linux host adapter",
                link_libraries: &["pthread"],
                binary_name: "ecu_host_batch",
                object_format: "ELF64 x86-64",
                required_sections: &[".text", ".data", ".bss", ".os_vec", ".os_code"],
                logical_clock: "explicit controlled 1ms tick",
            },
        }
    }
}

/// Preserve the legacy upstream alias without a case-folded include collision.
pub(crate) fn kernel_path(path: &str) -> Option<&str> {
    path.strip_prefix("third_party/freertos/").map(|name| {
        if name == "include/StackMacros.h" {
            "compat/include/StackMacros.h"
        } else {
            name
        }
    })
}

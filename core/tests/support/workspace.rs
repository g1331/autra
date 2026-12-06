#[cfg(feature = "official-oracles")]
use autosar_config_core::schema;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) struct Scratch(pub(crate) PathBuf);
impl Scratch {
    pub(crate) fn new() -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        // Coarse Windows clocks can repeat a nonce across parallel tests.
        static SEQUENCE: AtomicUsize = AtomicUsize::new(0);
        let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "autosar-config-{}-{nonce}-{sequence}",
            std::process::id()
        ));
        fs::create_dir(&path).unwrap();
        // Keep the plain path: native compilers reject Windows verbatim (`\\?\`) paths.
        // Tests comparing against reported source paths canonicalize their own side.
        Self(path)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        // A failing test keeps its scene; CI uploads the scratch root on failure.
        if std::thread::panicking() {
            eprintln!("scratch retained at {}", self.0.display());
        } else if !super::tooling::c_coverage() {
            // gcov still needs the compiler notes and generated sources after the test.
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}
#[cfg(feature = "official-oracles")]
pub(crate) fn archive() -> PathBuf {
    schema::schema_archive(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".."))
}

//! Real generated ECU through the same HostBatch interface used by the workbench.
use super::*;

#[test]
// Verifies: SWS_Xcp_00708, 00713, 00715, 00862, 00864
fn xcp_can_roundtrip() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::nm::xcp_sources(false)).unwrap();
    let project = scratch.0.join("project");
    single_component_project_into(&scratch.0, &project, tooling::native_target(), &plan);
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("build"));
    let (output, _) = super::nm::run(
        &binary,
        &scratch.0.join("logs"),
        "HostBatchV2",
        &[
            (10, "RX 0 STANDARD 0 1296 8 ff00000000000000\n"),
            (20, "RX 0 STANDARD 0 1296 8 f600000000200000\n"),
            (30, "RX 0 STANDARD 0 1296 8 f002dead00000000\n"),
            (40, "RX 0 STANDARD 0 1296 8 f402000000200000\n"),
            (50, "RX 0 STANDARD 0 1296 8 f600000000100000\n"),
            (60, "RX 0 STANDARD 0 1296 8 f001990000000000\n"),
            (70, "RX 0 STANDARD 0 1296 8 f504000000000000\n"),
            (80, "RX 0 STANDARD 0 1296 8 f402000003200000\n"),
            (90, ""),
        ],
        None,
    );
    let data: Vec<_> = output
        .lines()
        .filter(|line| line.starts_with("OUT ") && line.contains(" id=1297 "))
        .map(|line| line.split_once(" data=").unwrap().1)
        .collect();
    assert_eq!(
        data,
        [
            "ff01800808000101",
            "ff00000000000000",
            "ff00000000000000",
            "ffdead0000000000",
            "ff00000000000000",
            "fe24000000000000",
            "ff00000000000000",
            "fe22000000000000"
        ],
        "{output}"
    );
}

#[test]
fn xcp_fd_short_download() {
    let scratch = Scratch::new();
    let plan = build(&crate::support::nm::xcp_sources(true)).unwrap();
    let project = scratch.0.join("project");
    single_component_project_into(&scratch.0, &project, tooling::native_target(), &plan);
    let a2l = std::fs::read_to_string(project.join("generated/Xcp.a2l")).unwrap();
    assert!(a2l.contains("1000 12 12") && a2l.contains("OPTIONAL_CMD SHORT_DOWNLOAD"));
    let binary = super::sealed_builds::host_batch(&project, &scratch.0.join("build"));
    let (output, _) = super::nm::run(
        &binary,
        &scratch.0.join("logs"),
        "HostBatchV2",
        &[
            (10, "RX 0 STANDARD 1 1296 12 ff0000000000000000000000\n"),
            (20, "RX 0 STANDARD 1 1296 12 ed04000000200000deadbeef\n"),
            (30, "RX 0 STANDARD 1 1296 12 f40400000020000000000000\n"),
            (40, ""),
        ],
        None,
    );
    assert!(
        output.contains("fd=1 id=1297 length=12 data=ffdeadbeef00000000000000"),
        "{output}"
    );
}

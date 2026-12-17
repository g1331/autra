"""Unit tests for bare-metal Cortex-M budget parsing, host-header leak scanning, and QEMU probe gating."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from autosar_tooling.baremetal import (
    DEFAULT_BUDGET_POLICY,
    REQUIRED_PROBE_CHECKS,
    SectionFootprint,
    aggregate_module_footprints,
    check_depfile_host_leaks,
    collect_target_source_paths,
    evaluate_budget,
    is_forbidden_host_header,
    load_budget_policy,
    parse_depfile_headers,
    parse_gnu_ld_map,
    parse_probe_output,
    parse_size_sysv,
    render_summary_markdown,
    scan_source_includes,
)

SAMPLE_NINJA_DEPS = """\
CMakeFiles/autra_bsw_mcal_stack.dir/CanIf.c.obj: #deps 4, deps mtime 12345 (VALID)
    /repo/runtime/bsw/comm/CanIf/src/CanIf.c
    /repo/tests/baremetal/cortex-m/include/Platform_Types.h
    /repo/runtime/common/include/Std_Types.h
    /usr/lib/arm-none-eabi/include/string.h

CMakeFiles/autra_bsw_mcal_stack.dir/Fls.c.obj: #deps 2, deps mtime 12346 (VALID)
    /repo/runtime/mcal/Fls/src/Fls.c
    /repo/runtime/host/include/Fls_HostSector.h
"""

SAMPLE_MAKE_DEPFILE = """\
CanIf.o: CanIf.c \\
  Platform_Types.h Std_Types.h \\
  /usr/include/pthread.h /usr/include/sys/mman.h
"""

SAMPLE_ARCHIVE_SIZE = """\
CanIf.c.obj   (ex libautra_bsw_mcal_stack.a):
section                size   addr
.text.CanIf_Init        320      0
.text.CanIf_Transmit    480      0
.rodata.const            64      0
.data.rel.ro             32      0
.data                    16      0
.bss                    128      0
.comment                 40      0
.ARM.attributes          48      0
Total                  1128


Crc.c.obj   (ex libautra_bsw_mcal_stack.a):
section                size   addr
.text                    80      0
.rodata                 256      0
Total                   336


Crc_CalculateCRC32.c.obj   (ex libautra_bsw_mcal_stack.a):
section                size   addr
.text                   160      0
.rodata                1024      0
Total                  1184
"""

SAMPLE_ELF_SIZE = """\
autra_baremetal_probe.elf  :
section         size        addr
.isr_vector      192           0
.text           4096         192
.rodata          512        4288
.data             64   536870912
.bss            4608   536870976
.stack          4096   536875584
.comment          42           0
Total          13610
"""

SAMPLE_LD_MAP = """\
Memory Configuration

Name             Origin             Length             Attributes
FLASH            0x00000000         0x00080000         xr
RAM              0x20000000         0x00020000         xrw

Linker script and memory map

.isr_vector     0x00000000       0xc0
 *(.isr_vector)

.text           0x000000c0     0x1000
 *(.text)

.rodata
                0x000010c0      0x200
 *(.rodata)

.data           0x20000000       0x40 load address 0x000012c0
 *(.data)

.bss            0x20000040     0x1200
 *(.bss)

.stack          0x20001240     0x1000
 _sstack_msp = .

Cross Reference Table
"""

PASSING_PROBE_OUTPUT = """\
PROBE_BEGIN target=cortex-m machine=mps2-an386
CHECK SYSTICK_PENDSV PASS ticks=6 switches=6 task_a=3 task_b=3
CHECK NVIC_BASEPRI_PREEMPT PASS irq0=2 irq1=1 ipsr=16
CHECK SCHM_NESTING PASS depth_peak=2 deferred_before_outer=0 fired_after_outer=1
CHECK BSW_SMOKE PASS crc8=75 crc32=3421780262
CHECK STACK_BOUNDARY PASS msp_used=384 msp_total=4096 task_a_used=256 task_a_total=2048 task_b_used=192 task_b_total=2048
PROBE_SUMMARY PASS passed=5 failed=0
"""


class BaremetalToolingTests(unittest.TestCase):
    def test_host_header_classifier_distinguishes_host_vs_baremetal(self):
        for clean in (
            "Platform_Types.h",
            "Std_Types.h",
            "string.h",
            "/usr/lib/arm-none-eabi/include/stdint.h",
            "Can_Host.h",
            "Fls_HostSector.h",
            "Ecu_Status.h",
        ):
            self.assertIsNone(is_forbidden_host_header(clean), clean)

        for forbidden in (
            "pthread.h",
            "/usr/include/unistd.h",
            "sys/mman.h",
            "windows.h",
            "Windows.h",
            "Os_HostLinux.h",
            "FreeRTOS.h",
            "runtime/os/src/host/linux/Os_HostLinux.h",
            "third_party/freertos/include/task.h",
        ):
            self.assertIsNotNone(is_forbidden_host_header(forbidden), forbidden)

    def test_depfile_parsers_and_leak_detection(self):
        ninja_deps = parse_depfile_headers(SAMPLE_NINJA_DEPS)
        self.assertEqual(len(ninja_deps), 2)
        self.assertEqual(check_depfile_host_leaks(ninja_deps), [])

        make_deps = parse_depfile_headers(SAMPLE_MAKE_DEPFILE)
        leaks = check_depfile_host_leaks(make_deps)
        self.assertEqual(len(leaks), 2)
        self.assertEqual({leak.header for leak in leaks}, {"/usr/include/pthread.h", "/usr/include/sys/mman.h"})

    def test_repository_target_sources_have_zero_host_header_leaks(self):
        paths = collect_target_source_paths(gendata_dir=None)
        self.assertGreater(len(paths), 30)
        leaks = scan_source_includes(paths)
        self.assertEqual(leaks, [], f"Unexpected host header leaks: {leaks}")

    def test_static_source_scanner_flags_real_includes_and_ignores_comments(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            clean = root / "clean.c"
            clean.write_text('/* #include <pthread.h> */\n#include <stdint.h>\n', encoding="utf-8")
            dirty = root / "dirty.c"
            dirty.write_text('#include <stdint.h>\n#include <windows.h>\n#include "Os_Host.h"\n', encoding="utf-8")

            leaks = scan_source_includes([clean, dirty], root=root)
            self.assertEqual(len(leaks), 2)
            self.assertEqual(leaks[0].source, "dirty.c")
            self.assertEqual(leaks[0].header, "windows.h")
            self.assertEqual(leaks[0].line, 2)
            self.assertEqual(leaks[1].header, "Os_Host.h")
            self.assertEqual(leaks[1].line, 3)

    def test_size_sysv_and_module_aggregation(self):
        objects = parse_size_sysv(SAMPLE_ARCHIVE_SIZE)
        self.assertEqual(set(objects), {"CanIf.c.obj", "Crc.c.obj", "Crc_CalculateCRC32.c.obj"})
        self.assertEqual(objects["CanIf.c.obj"].text, 800)
        self.assertEqual(objects["CanIf.c.obj"].rodata, 96)
        self.assertEqual(objects["CanIf.c.obj"].data, 16)
        self.assertEqual(objects["CanIf.c.obj"].bss, 128)
        self.assertEqual(objects["CanIf.c.obj"].flash_bytes, 912)
        self.assertEqual(objects["CanIf.c.obj"].ram_bytes, 144)

        gendata_objs = {
            "Rte.c.obj": SectionFootprint(name="Rte.c.obj", text=512, rodata=64, data=0, bss=32),
            "Com_PBcfg.c.obj": SectionFootprint(name="Com_PBcfg.c.obj", text=0, rodata=256, data=0, bss=16),
        }
        modules = aggregate_module_footprints(objects, gendata_objects=gendata_objs)
        self.assertEqual(set(modules), {"CanIf", "Crc", "autra_gendata"})
        self.assertEqual(modules["Crc"].text, 240)
        self.assertEqual(modules["Crc"].rodata, 1280)
        self.assertEqual(modules["autra_gendata"].flash_bytes, 832)
        self.assertEqual(modules["autra_gendata"].ram_bytes, 48)

    def test_gnu_ld_map_matches_elf_size_sysv(self):
        elf_entries = parse_size_sysv(SAMPLE_ELF_SIZE)
        self.assertEqual(len(elf_entries), 1)
        elf = next(iter(elf_entries.values()))
        ld_map = parse_gnu_ld_map(SAMPLE_LD_MAP)
        self.assertEqual(elf.text, 4288)
        self.assertEqual(elf.rodata, 512)
        self.assertEqual(elf.data, 64)
        self.assertEqual(elf.bss, 4608)
        self.assertEqual(elf.stack, 4096)
        self.assertEqual(ld_map["flashBytes"], elf.flash_bytes)
        self.assertEqual(ld_map["ramBytes"], elf.ram_bytes)
        self.assertEqual(ld_map["stackBytes"], elf.stack)

    def test_budget_evaluation_passes_and_rejects_overruns_missing_and_mismatches(self):
        policy = load_budget_policy(DEFAULT_BUDGET_POLICY)
        required = list(policy["requiredModules"])
        modules = {
            name: SectionFootprint(name=name, text=1024, rodata=256, data=16, bss=128)
            for name in required
        }
        elf = next(iter(parse_size_sysv(SAMPLE_ELF_SIZE).values()))
        ld_map = parse_gnu_ld_map(SAMPLE_LD_MAP)

        ok = evaluate_budget(modules, elf, policy, map_summary=ld_map)
        self.assertTrue(ok.passed, ok.violations)
        self.assertEqual(ok.missing_modules, [])

        # Module Flash overrun
        bloated = dict(modules)
        bloated["Det"] = SectionFootprint(name="Det", text=40000, rodata=0, data=0, bss=64)
        over = evaluate_budget(bloated, elf, policy, map_summary=ld_map)
        self.assertFalse(over.passed)
        self.assertTrue(any("module Det Flash" in v for v in over.violations))

        # Missing required module
        incomplete = dict(modules)
        del incomplete["CanNm"]
        missing = evaluate_budget(incomplete, elf, policy, map_summary=ld_map)
        self.assertFalse(missing.passed)
        self.assertEqual(missing.missing_modules, ["CanNm"])

        # ELF vs map mismatch
        bad_map = dict(ld_map, flashBytes=ld_map["flashBytes"] + 16)
        mismatch = evaluate_budget(modules, elf, policy, map_summary=bad_map)
        self.assertFalse(mismatch.passed)
        self.assertTrue(any("ELF/map Flash mismatch" in v for v in mismatch.violations))

        # Firmware RAM+stack capacity exceeded
        huge_elf = SectionFootprint(name="huge.elf", text=1024, rodata=0, data=0, bss=130000, stack=4096)
        cap_fail = evaluate_budget(modules, huge_elf, policy)
        self.assertFalse(cap_fail.passed)
        self.assertTrue(any("exceeds target capacity" in v for v in cap_fail.violations))

    def test_probe_output_parser_pass_and_failure_modes(self):
        ok = parse_probe_output(PASSING_PROBE_OUTPUT, exit_code=0)
        self.assertTrue(ok.passed, ok.errors)
        self.assertEqual(set(ok.checks), set(REQUIRED_PROBE_CHECKS))

        # Non-zero exit code fails even if output says PASS
        bad_exit = parse_probe_output(PASSING_PROBE_OUTPUT, exit_code=1)
        self.assertFalse(bad_exit.passed)

        # Timeout fails
        timeout = parse_probe_output("PROBE_BEGIN target=cortex-m\n", exit_code=-1, timed_out=True)
        self.assertFalse(timeout.passed)
        self.assertTrue(timeout.timed_out)

        # Single failed check
        failed_check = PASSING_PROBE_OUTPUT.replace(
            "CHECK SCHM_NESTING PASS", "CHECK SCHM_NESTING FAIL"
        ).replace("PROBE_SUMMARY PASS passed=5 failed=0", "PROBE_SUMMARY FAIL passed=4 failed=1")
        schm_fail = parse_probe_output(failed_check, exit_code=1)
        self.assertFalse(schm_fail.passed)
        self.assertTrue(any("SCHM_NESTING" in e for e in schm_fail.errors))

        # Hardware fault
        fault = parse_probe_output("PROBE_BEGIN target=cortex-m\nPROBE_FAULT HARDFAULT\n", exit_code=1)
        self.assertFalse(fault.passed)
        self.assertEqual(fault.faults, ["PROBE_FAULT HARDFAULT"])

        # Bogus zero stack watermark rejected
        zero_stack = PASSING_PROBE_OUTPUT.replace("msp_used=384", "msp_used=0")
        stack_fail = parse_probe_output(zero_stack, exit_code=0)
        self.assertFalse(stack_fail.passed)
        self.assertTrue(any("out-of-bounds watermark" in e for e in stack_fail.errors))

    def test_summary_markdown_renders_tables_and_scope_boundary(self):
        policy = load_budget_policy(DEFAULT_BUDGET_POLICY)
        modules = {
            name: SectionFootprint(name=name, text=512, rodata=64, data=8, bss=32)
            for name in policy["requiredModules"]
        }
        elf = next(iter(parse_size_sysv(SAMPLE_ELF_SIZE).values()))
        budget = evaluate_budget(modules, elf, policy, map_summary=parse_gnu_ld_map(SAMPLE_LD_MAP))
        probe = parse_probe_output(PASSING_PROBE_OUTPUT, exit_code=0)
        md = render_summary_markdown(budget, probe, [], cpu="cortex-m4", machine="mps2-an386")
        self.assertIn("Per-Module Static Footprint", md)
        self.assertIn("`autra_gendata`", md)
        self.assertIn("`SCHM_NESTING`", md)
        self.assertIn("M5", md)


if __name__ == "__main__":
    unittest.main()

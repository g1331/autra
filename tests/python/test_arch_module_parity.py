"""Keep delivered modules in sync across the workbench, runtime and Cortex-M budget."""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from autosar_tooling import ROOT, coverage

MODULE_NAVIGATION_TS = ROOT / "ui/src/features/views/model/moduleNavigation.ts"
DELIVERED_MODULES = {module.label for module in coverage.BSW if module.status == coverage.DELIVERED}
RUNTIME_MODULES = DELIVERED_MODULES - {"Os"}


def runtime_module_names(runtime: Path) -> set[str]:
    # Compare entry names as strings even on case-insensitive filesystems.
    groups = [group for group in (runtime / "bsw").iterdir() if group.is_dir()]
    return {
        module.name
        for parent in [*groups, runtime / "mcal"]
        for module in parent.iterdir()
        if module.is_dir()
    }


def strip_ts_comments(source: str) -> str:
    """Remove // line comments and /* ... */ block comments from TypeScript source."""
    without_block = re.sub(r"/\*.*?\*/", "", source, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_block)


def parse_delivered_arch_modules(source: str) -> list[str]:
    cleaned = strip_ts_comments(source)
    match = re.search(
        r"export\s+const\s+DELIVERED_ARCH_MODULES\s*:\s*readonly\s+DeliveredArchModuleId\[\]\s*=\s*\[(.*?)\]\s*as\s+const\s*;",
        cleaned,
        flags=re.DOTALL,
    )
    if not match:
        raise AssertionError("Could not locate DELIVERED_ARCH_MODULES array in moduleNavigation.ts")
    return re.findall(r"'([^']+)'", match.group(1))


def parse_delivered_arch_module_id_union(source: str) -> list[str]:
    cleaned = strip_ts_comments(source)
    match = re.search(
        r"export\s+type\s+DeliveredArchModuleId\s*=(.*?);",
        cleaned,
        flags=re.DOTALL,
    )
    if not match:
        raise AssertionError("Could not locate DeliveredArchModuleId union in moduleNavigation.ts")
    return re.findall(r"'([^']+)'", match.group(1))


def parse_arch_module_meta_keys(source: str) -> set[str]:
    cleaned = strip_ts_comments(source)
    match = re.search(
        r"export\s+const\s+ARCH_MODULE_META\s*:[^=]+=\s*\{(.*?)\n\};",
        cleaned,
        flags=re.DOTALL,
    )
    if not match:
        raise AssertionError("Could not locate ARCH_MODULE_META object in moduleNavigation.ts")
    return set(re.findall(r"(?m)^\s{2}([A-Za-z0-9_]+)\s*:\s*\{", match.group(1)))


def diff_module_sets(expected: set[str], actual: set[str]) -> tuple[list[str], list[str]]:
    return sorted(expected - actual), sorted(actual - expected)


class ArchModuleParityTests(unittest.TestCase):
    def test_delivered_modules_have_exact_runtime_directory_names(self):
        self.assertSetEqual(RUNTIME_MODULES - runtime_module_names(ROOT / "runtime"), set())

    def test_lowercase_runtime_directory_does_not_match(self):
        with TemporaryDirectory() as directory:
            runtime = Path(directory)
            (runtime / "bsw/diag" / "fim").mkdir(parents=True)
            (runtime / "mcal").mkdir()
            names = runtime_module_names(runtime)
            self.assertIn("fim", names)
            self.assertNotIn("FiM", names)

    def test_cortex_m_budget_requires_delivered_modules(self):
        budget = ROOT / "tests/baremetal/cortex-m/budget.json"
        required = json.loads(budget.read_text(encoding="utf-8"))["requiredModules"]
        self.assertSetEqual(RUNTIME_MODULES - set(required), set())

    def test_delivered_bsw_mcal_modules_match_workbench_registry(self):
        self.assertTrue(MODULE_NAVIGATION_TS.is_file(), f"missing {MODULE_NAVIGATION_TS}")
        source = MODULE_NAVIGATION_TS.read_text(encoding="utf-8")

        ui_modules_list = parse_delivered_arch_modules(source)
        ui_union_list = parse_delivered_arch_module_id_union(source)
        ui_meta_keys = parse_arch_module_meta_keys(source)

        self.assertEqual(
            len(ui_modules_list),
            len(set(ui_modules_list)),
            f"Duplicate entries in DELIVERED_ARCH_MODULES: {ui_modules_list}",
        )
        self.assertEqual(
            len(ui_union_list),
            len(set(ui_union_list)),
            f"Duplicate entries in DeliveredArchModuleId: {ui_union_list}",
        )

        # coverage.BSW holds all BSW (GROUPS) + MCAL modules; RTE (Layer 2) and CROSS specs
        # (StdTypes/PlatformTypes/ComStackTypes/MemMap) are deliberately separated in coverage.py.
        self.assertEqual(coverage.RTE.status, coverage.DELIVERED)
        ui_delivered = set(ui_modules_list)

        missing_from_ui, extra_in_ui = diff_module_sets(DELIVERED_MODULES, ui_delivered)
        self.assertEqual(
            (missing_from_ui, extra_in_ui),
            ([], []),
            f"coverage.py DELIVERED BSW/MCAL modules drifted from DELIVERED_ARCH_MODULES: "
            f"missing_from_ui={missing_from_ui}, extra_in_ui={extra_in_ui}",
        )

        self.assertEqual(
            set(ui_union_list),
            ui_delivered,
            "DeliveredArchModuleId union must match DELIVERED_ARCH_MODULES",
        )
        self.assertEqual(
            ui_meta_keys,
            ui_delivered,
            "ARCH_MODULE_META keys must match DELIVERED_ARCH_MODULES",
        )

    def test_parity_check_detects_missing_or_extra_module(self):
        self.assertIn("MemAcc", DELIVERED_MODULES)
        missing, extra = diff_module_sets(DELIVERED_MODULES, DELIVERED_MODULES - {"MemAcc"})
        self.assertEqual(missing, ["MemAcc"])
        self.assertEqual(extra, [])

        missing, extra = diff_module_sets(DELIVERED_MODULES, DELIVERED_MODULES | {"PhantomMod"})
        self.assertEqual(missing, [])
        self.assertEqual(extra, ["PhantomMod"])


if __name__ == "__main__":
    unittest.main()

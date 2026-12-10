"""Exercise inventory mutations and the read-only catalog command contract."""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import catalog


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.index, self.rows = catalog.load_catalog()

    def test_current_catalog_matches_entire_baseline(self):
        self.assertEqual(len(self.rows), 221)
        self.assertEqual(sum(row["id"].startswith("R") for row in self.rows), 200)
        self.assertEqual(sum(row["id"].startswith("D") for row in self.rows), 21)
        categories = {row["id"]: row["category"] for row in self.rows}
        self.assertEqual(categories["R13.6"], "Required")
        self.assertEqual(categories["R17.5"], "Required")
        self.assertEqual(categories["R21.11"], "Advisory")
        self.assertEqual(categories["R21.12"], "Required")
        self.assertTrue(all(row["group"] and (catalog.ROOT / row["guidance_file"]).is_file() for row in self.rows))

    def assert_catalog_mutation_rejected(self, mutate):
        with tempfile.TemporaryDirectory(prefix="misra-catalog-test-") as directory:
            root = Path(directory)
            shutil.copytree(catalog.ROOT / "references", root / "references")
            mutate(root)
            with self.assertRaises(ValueError):
                catalog.load_catalog(root)

    def test_missing_or_empty_traps_reference_is_rejected(self):
        self.assert_catalog_mutation_rejected(lambda root: (root / "references/c99-autosar-traps.md").unlink())
        self.assert_catalog_mutation_rejected(
            lambda root: (root / "references/c99-autosar-traps.md").write_text("  \n", encoding="utf-8")
        )

        def missing_group(root):
            p = root / "references/baseline-index.json"
            data = json.loads(p.read_text(encoding="utf-8"))
            data["guideline_metadata"][0]["group"] = ""
            p.write_text(json.dumps(data), encoding="utf-8")

        self.assert_catalog_mutation_rejected(missing_group)

        def dangling_guidance(root):
            p = root / "references/baseline-index.json"
            data = json.loads(p.read_text(encoding="utf-8"))
            data["guideline_metadata"][0]["guidance_file"] = "references/deleted.md"
            p.write_text(json.dumps(data), encoding="utf-8")

        self.assert_catalog_mutation_rejected(dangling_guidance)

    def test_duplicate_identifier_is_rejected(self):
        def mutate(root):
            p = root / "references/baseline-index.json"
            data = json.loads(p.read_text(encoding="utf-8"))
            data["guideline_metadata"].append(dict(data["guideline_metadata"][0]))
            p.write_text(json.dumps(data), encoding="utf-8")
        self.assert_catalog_mutation_rejected(mutate)

    def test_wrong_category_is_rejected(self):
        def mutate(root):
            p = root / "references/baseline-index.json"
            data = json.loads(p.read_text(encoding="utf-8"))
            for row in data["guideline_metadata"]:
                if row["id"] == "R17.5":
                    row["category"] = "Advisory"
            p.write_text(json.dumps(data), encoding="utf-8")
        self.assert_catalog_mutation_rejected(mutate)

    def test_baseline_identifier_tampering_is_rejected(self):
        def mutate(root):
            p = root / "references/baseline-index.json"
            data = json.loads(p.read_text(encoding="utf-8"))
            data["guideline_metadata"][0]["id"] = "D99.1"
            p.write_text(json.dumps(data), encoding="utf-8")
        self.assert_catalog_mutation_rejected(mutate)

    def test_revision_swap_is_rejected_even_if_counts_are_unchanged(self):
        def mutate(root):
            p = root / "references/baseline-index.json"
            data = json.loads(p.read_text(encoding="utf-8"))
            rows = data["guideline_metadata"]
            rows[0]["introduced"], rows[16]["introduced"] = rows[16]["introduced"], rows[0]["introduced"]
            p.write_text(json.dumps(data), encoding="utf-8")
        self.assert_catalog_mutation_rejected(mutate)

    def run_catalog(self, *arguments):
        return subprocess.run(
            [sys.executable, str(catalog.ROOT / "scripts/catalog.py"), *arguments],
            capture_output=True, text=True, encoding="utf-8", check=False,
        )

    def test_query_filters_exact_identifiers(self):
        result = self.run_catalog("query", "--id", "R17.3", "--id", "R21.4")
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)
        self.assertEqual({row["id"] for row in rows}, {"R17.3", "R21.4"})
        self.assertTrue(
            all(
                row["category"]
                and row["introduced"]
                and row["reference_url"]
                and row["group"]
                and (catalog.ROOT / row["guidance_file"]).is_file()
                for row in rows
            )
        )

    def test_query_intersects_group_and_identifier(self):
        result = self.run_catalog("query", "--group", "libraries", "--id", "R21.6", "--id", "R17.3")
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)
        self.assertEqual([row["id"] for row in rows], ["R21.6"])
        self.assertTrue(all((catalog.ROOT / row["guidance_file"]).is_file() for row in rows))

        libraries_all = self.run_catalog("query", "--group", "libraries")
        self.assertEqual(libraries_all.returncode, 0, libraries_all.stderr)
        lib_rows = json.loads(libraries_all.stdout)
        self.assertTrue(lib_rows)
        self.assertTrue(all(row["group"] == "libraries" and (catalog.ROOT / row["guidance_file"]).is_file() for row in lib_rows))

    def test_query_rejects_unknown_identifier_and_empty_selection(self):
        for arguments in (("--id", "R99.1"), ("--group", "missing")):
            with self.subTest(arguments=arguments):
                result = self.run_catalog("query", *arguments)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertIn("ERROR:", result.stderr)

    def test_official_comparison_rejects_a_duplicate(self):
        contents = "\n".join(f"{'Dir' if r['id'].startswith('D') else 'Rule'} {r['id'][1:]}\t{r['category']}" for r in self.rows)
        with tempfile.TemporaryDirectory(prefix="misra-source-test-") as directory:
            p = Path(directory) / "synthetic-metadata.txt"
            p.write_text(contents, encoding="utf-8")
            catalog.compare_official(p, self.rows)
            p.write_text(contents + "\nDir 1.1\tRequired\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                catalog.compare_official(p, self.rows)


if __name__ == "__main__":
    unittest.main()

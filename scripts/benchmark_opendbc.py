"""Benchmark DBC inspection, project creation and validation without publishing CLI payloads."""

import argparse
import json
import math
import subprocess
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from urllib.parse import quote

UPSTREAM = "https://github.com/commaai/opendbc.git"
REVISION = "38bf7e4dfdb7c31ef66bec2af7ef30f3ddf01331"
STAGES = ("check", "import", "validate")


def fetch(directory, url, ref):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=directory, text=True).strip()

    git("init", "--quiet")
    git("fetch", "--quiet", "--depth=1", "--no-tags", "--", url, ref)
    commit = git("rev-parse", "--verify", "FETCH_HEAD^{commit}")
    git("checkout", commit, "--", "opendbc/dbc")
    return directory / "opendbc/dbc", commit


def discover(root):
    return sorted(
        path.relative_to(root).as_posix()
        for path in root.rglob("*.dbc")
        if path.is_file() and not path.is_symlink()
    )


def counts(data, *keys):
    values = [data[key] for key in keys]
    if any(type(value) is not int or value < 0 for value in values):
        raise ValueError("invalid CLI count")
    return values


def classify(stage, code, data):
    # Exit 1 is an expected validation rejection. Other failures must trip the crash gate.
    if code not in (0, 1) or not isinstance(data, dict):
        return {"status": "crash"}
    if stage == "validate":
        errors, warnings = counts(data["summary"], "errorCount", "warningCount")
        return {
            "status": "failed" if code or errors else "passed",
            "errors": errors,
            "warnings": warnings,
        }

    stats = data["stats"]
    if stage == "check":
        if code and not stats:
            message = str(data["diagnostics"][0]["message"])
            empty = any(
                marker in message
                for marker in (
                    "no nodes or messages",
                    "is empty",
                    "未包含任何节点或报文",
                    "内容为空",
                    "empty_database",
                    "empty_file",
                )
            )
            return {"status": "template" if empty else "rejected"}
        frames, signals = counts(stats, "frames", "signals")
        if not frames and not signals:
            return {"status": "template"}
        return {"status": "conflict" if code else "clean"}

    if code:
        return {"status": "rejected"}
    if data["written"] is not True or not isinstance(data["project"], str) or not data["project"]:
        raise ValueError("missing project")
    total, retained, skipped = counts(stats, "signals", "importedSignalCount", "skippedSignalCount")
    return {"status": "passed", "signals": total, "retained": retained, "skipped": skipped}


def run_stage(stage, row, args, root, temp):
    source = root / row["file"]
    if stage == "check":
        command = ["import-dbc", source, "--check"]
    elif stage == "import":
        command = ["import-dbc", source, "--out", temp / str(row["index"])]
    else:
        command = ["validate", row.pop("project")]

    def invoke(*flags):
        argv = [args.autra_bin, *command, *flags]
        remaining = args.timeout - (perf_counter() - start)
        if remaining <= 0:
            raise subprocess.TimeoutExpired(argv, args.timeout)
        return subprocess.run(
            argv,
            check=False,
            capture_output=True,
            timeout=remaining,
        )

    start = perf_counter()
    try:
        if stage == "validate":
            proc = invoke("--format", "json")
            if proc.returncode == 2 and b"unknown option '--format'" in proc.stderr:
                proc = invoke("--json")
        else:
            proc = invoke("--json")
        data = json.loads(proc.stdout)
        result = classify(stage, proc.returncode, data)
        if stage == "import" and result["status"] == "passed":
            row["project"] = data["project"]
    except subprocess.TimeoutExpired:
        result = {"status": "timeout"}
    except (ValueError, KeyError, TypeError, IndexError):
        result = {"status": "crash"}
    row[stage] = dict(result, seconds=perf_counter() - start)


def timing(rows, stage, wall):
    ordered = sorted(rows, key=lambda row: -row[stage]["seconds"])
    top = [{"file": r["file"], "seconds": r[stage]["seconds"]} for r in ordered[:5]]
    return {
        "wall_seconds": wall,
        "process_seconds": sum(r[stage]["seconds"] for r in rows),
        "slowest": top[0] if top else None,
        "top5": top,
    }


def summarize(rows):
    def cohort(group):
        passed = sum(r["import"]["status"] == "passed" for r in group)
        return {
            "passed": passed,
            "total": len(group),
            "rate": passed / len(group) if group else None,
        }

    def affected(status):
        return sum(any(r.get(s, {}).get("status") == status for s in STAGES) for r in rows)

    checks = Counter(r["check"]["status"] for r in rows)
    clean = [r for r in rows if r["check"]["status"] == "clean"]
    non_template = [r for r in rows if r["check"]["status"] != "template"]
    validated = [r["validate"] for r in rows if "validate" in r]
    signals = {
        key: sum(r["import"].get(key, 0) for r in rows)
        for key in ("signals", "retained", "skipped")
    }
    signals["closed"] = all(
        i["signals"] == i["retained"] + i["skipped"]
        for i in (r["import"] for r in rows)
        if i["status"] == "passed"
    )
    return {
        "total": len(rows),
        "conflict_free": len(clean),
        "conflicts": checks["conflict"],
        "templates": checks["template"],
        "rejected": checks["rejected"],
        "check_crashes": checks["crash"],
        "check_timeouts": checks["timeout"],
        "crashes": affected("crash"),
        "timeouts": affected("timeout"),
        "imports": {
            "all": cohort(rows),
            "non_template": cohort(non_template),
            "clean": cohort(clean),
        },
        "validation": {
            "passed": sum(v["status"] == "passed" for v in validated),
            "clean": sum(v["status"] == "passed" and not v["warnings"] for v in validated),
            "errors": sum(v.get("errors", 0) for v in validated),
            "warnings": sum(v.get("warnings", 0) for v in validated),
        },
        "signal_counts": signals,
    }


def benchmark(args, temp):
    root, commit = args.corpus_dir, None
    if root is None:
        root, commit = fetch(temp, args.opendbc_url, args.opendbc_ref)
    root = root.resolve()
    rows = [{"index": i, "file": name} for i, name in enumerate(discover(root))]
    if not rows:
        raise ValueError("no .dbc files found")
    timings = {}
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for stage in STAGES:
            group = rows if stage != "validate" else [r for r in rows if "project" in r]
            start = perf_counter()
            futures = [pool.submit(run_stage, stage, r, args, root, temp) for r in group]
            for future in futures:
                future.result()
            timings[stage] = timing(group, stage, perf_counter() - start)
    return {
        "commit": commit,
        "jobs": args.jobs,
        "timeout": args.timeout,
        "summary": summarize(rows),
        "timings": timings,
        "files": rows,
    }


def markdown(report):
    s = report["summary"]
    v = s["validation"]
    signals = s["signal_counts"]
    lines = [
        f"## DBC corpus benchmark ({report['commit'] or 'local'})",
        "",
        (
            f"Files: {s['total']} · conflict-free: {s['conflict_free']} · conflicts: {s['conflicts']} · "
            f"templates: {s['templates']} · rejected: {s['rejected']} · "
            f"check crashes: {s['check_crashes']} · check timeouts: {s['check_timeouts']}"
        ),
        "",
        (f"All stages: crashes: {s['crashes']} · timeouts: {s['timeouts']}"),
        "",
        "| Import cohort | Passed | Rate |",
        "| --- | ---: | ---: |",
    ]
    for name, cohort in s["imports"].items():
        rate = f"{cohort['rate']:.2%}" if cohort["total"] else "n/a"
        lines.append(f"| {name} | {cohort['passed']}/{cohort['total']} | {rate} |")
    lines.extend(
        [
            "",
            (
                f"Validated: {v['passed']} passed · {v['clean']} without errors or warnings · "
                f"errors: {v['errors']} · warnings: {v['warnings']}"
            ),
            "",
            (
                f"Signals in successful imports: {signals['signals']} · retained: {signals['retained']} · "
                f"skipped: {signals['skipped']} · balanced per file: {signals['closed']}"
            ),
            "",
            "| Stage | Wall (s) | Cumulative (s) | Slowest 5 (s), descending |",
            "| --- | ---: | ---: | --- |",
        ]
    )
    for stage, t in report["timings"].items():
        slow = ", ".join(f"`{quote(r['file'])}` {r['seconds']:.3f}" for r in t["top5"])
        lines.append(f"| {stage} | {t['wall_seconds']:.3f} | {t['process_seconds']:.3f} | {slow} |")
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus-dir", type=Path)
    parser.add_argument("--opendbc-url", default=UPSTREAM)
    parser.add_argument("--opendbc-ref", default=REVISION)
    parser.add_argument("--autra-bin", default="autra")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--timeout", type=float, default=15)
    parser.add_argument("--json-out", type=Path)
    parser.add_argument("--markdown-out", type=Path)
    parser.add_argument("--min-pass-count", type=int)
    parser.add_argument("--max-validation-errors", type=int, default=0)
    parser.add_argument("--max-timeouts", type=int)
    parser.add_argument("--max-crashes", type=int)
    args = parser.parse_args(argv)
    if args.jobs < 1 or not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("jobs and timeout must be positive and finite")

    with TemporaryDirectory(prefix="autra-opendbc-") as directory:
        report = benchmark(args, Path(directory))
    summary = report["summary"]
    failed = []
    if args.min_pass_count is not None and (
        summary["imports"]["all"]["passed"] < args.min_pass_count
        or summary["validation"]["passed"] < args.min_pass_count
    ):
        failed.append("min-pass-count")
    if summary["validation"]["errors"] > args.max_validation_errors:
        failed.append("max-validation-errors")
    if args.max_timeouts is not None and summary["timeouts"] > args.max_timeouts:
        failed.append("max-timeouts")
    if args.max_crashes is not None and summary["crashes"] > args.max_crashes:
        failed.append("max-crashes")
    report["failed_thresholds"] = failed
    output = markdown(report)
    if failed:
        output += "\nFailed thresholds: " + ", ".join(failed) + "\n"
    print(output, end="")
    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if args.markdown_out:
        args.markdown_out.parent.mkdir(parents=True, exist_ok=True)
        args.markdown_out.write_text(output, encoding="utf-8")
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(main())

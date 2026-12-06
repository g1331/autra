"""Analyze a sealed generated C project without modifying its source package."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import platform
import re
import shutil
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path, PurePath

from ecu_tools.build import (
    FILE_HASHES,
    TARGETS,
    compiler_include_paths,
    digest,
    kernel_patch_environment,
    kernel_patch_targets,
    refuse_links,
    require_kernel_identity,
    require_kernel_patch_applied,
    safe_relative,
    sealed_sources,
    target_configuration,
    target_entry,
    tool_argument,
)
from ecu_tools.process import ProcessSpec, run_bounded

from autosar_tooling import (
    ROOT,
    c_acceptance,
    c_comparison,
    c_preprocessor,
    c_retention,
    c_sdk,
    c_standard,
)

CPPCHECK_VERSION = "2.21.0"
CPPCHECK_REVISION = "e73bf44c3e49686b7495fab352d03a6c6075516b"
ADDON_HASHES = {
    "misra.py": "d1f7947b6c2c6f3980314155d6a89f0e6a9435456fb3a02ac1ded25a99af3f44",
    "cppcheckdata.py": "8f14a656e8c753246ca86fe9ab047ebee2b1ef23ab94304cbe710423bbe8baeb",
    "misra_9.py": "2116c59e403c49c662590d4d83a9d220256c0e396fa13c20a475e43d87970c70",
}
TIMEOUT = 600
HEADER_PROBE_OPERATORS = ("__has_include", "__has_include_next")
EMBED_SUPPORT_LITERAL = '"AUTSARO_COMPILER_HAS_EMBED"'


def run(argv: list[str], directory: Path, stage: str, timeout: int = TIMEOUT, *,
        context: str | None = None, cwd: Path | None = None,
        env: dict[str, str] | None = None) -> tuple[int, str, str]:
    """Keep raw subprocess output and reclaim owned processes on timeout."""
    try:
        result = run_bounded(ProcessSpec.seconds(argv, cwd or directory, timeout, directory, stage, env=env),
                             allowed_exit_codes=(0, 1) if stage == "cppcheck" else (0,))
    except (RuntimeError, OSError) as error:
        if context is None:
            raise
        raise RuntimeError(f"{context}: {error}") from error
    stdout = result.stdout.read_text(encoding="utf-8", errors="replace")
    stderr = result.stderr.read_text(encoding="utf-8", errors="replace")
    (directory / f"{stage}.stdout.log").write_text(stdout, encoding="utf-8")
    (directory / f"{stage}.stderr.log").write_text(stderr, encoding="utf-8")
    return result.exit_code or 0, stdout, stderr


def addon_directory(executable: Path) -> Path:
    requested = os.environ.get("CPPCHECK_ADDON_DIR")
    candidates = ([Path(requested)] if requested else [
        executable.parent.parent / "share/cppcheck/addons",
        executable.parent / "addons",
        Path("/usr/share/cppcheck/addons"),
    ])
    for path in candidates:
        if all((path / name).is_file() for name in ("misra.py", "cppcheckdata.py", "misra_9.py")):
            return path.resolve()
    raise ValueError("Cppcheck 2.21.0 addons missing; set CPPCHECK_ADDON_DIR")


def tool_identity(directory: Path) -> tuple[Path, Path, dict]:
    found = os.environ.get("CPPCHECK") or shutil.which("cppcheck")
    if not found or not Path(found).is_file():
        raise ValueError("Cppcheck is missing; install the pinned 2.21.0 release")
    executable = Path(found).resolve()
    _, stdout, stderr = run([str(executable), "--version"], directory, "version", 30)
    if stdout.strip() != f"Cppcheck {CPPCHECK_VERSION}":
        raise ValueError(f"Cppcheck version mismatch: {stdout.strip()} {stderr.strip()}")
    addons = addon_directory(executable)
    hashes = {name: digest(addons / name) for name in ADDON_HASHES}
    if hashes != ADDON_HASHES:
        raise ValueError("Cppcheck addon hashes differ from the pinned 2.21.0 source")
    _, filesdir, _ = run([str(executable), "--filesdir"], directory, "files-directory", 30)
    if filesdir.strip() and not Path(filesdir.strip()).is_absolute():
        raise ValueError("Cppcheck reported a relative files directory")
    return executable, addons, {
        "version": CPPCHECK_VERSION,
        "expectedSourceRevision": CPPCHECK_REVISION,
        "binarySha256": digest(executable),
        "filesDirectory": filesdir.strip(),
        "addons": hashes,
    }


def coverage(addons: Path) -> dict:
    """Report checker availability; never infer per-rule compliance from zero findings."""
    sys.path.insert(0, str(addons))
    try:
        spec = importlib.util.spec_from_file_location("_autsaro_misra", addons / "misra.py")
        if spec is None or spec.loader is None:
            raise ValueError("Cannot load MISRA addon coverage")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        addon_rules = module.getAddonRules()
        core_rules = module.getCppcheckRules()
    finally:
        sys.path.pop(0)
    inventory = json.loads((ROOT / ".agents/skills/misra-c2012/references/baseline-index.json").read_text(encoding="utf-8"))
    # The locked repository inventory includes directives and amendment guidance.
    items = inventory["guideline_metadata"]
    available = {f"R{value}" for value in [*addon_rules, *core_rules]}
    result = {
        "basis": "MISRA C:2012 + AMD1-AMD4 + TC1-TC2; C99",
        "completeCompliance": False,
        "knownCheckerLimitations": [{
            "guideline": "R5.1",
            "detail": "Pinned misra_5_1 compares external variable names, but omits function names and does not derive the actual compiler/linker significance limits. Manual evaluation must include external functions and the selected toolchain. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R5.1; AMD2.33-34",
        }, {
            "guideline": "R5.5",
            "detail": "Pinned misra_5_5 collects raw macro directives, including excluded definitions, and compares variables and named scopes rather than every post-preprocessing identifier. Manual evaluation must follow active definitions, actual identifier categories and standard-header scope. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R5.5; section 6.7; AMD2.39",
        }, {
            "guideline": "R5.7",
            "detail": "Pinned misra_5_7 merges tag records by name, but does not compare tags with identifiers in other namespaces. Manual evaluation must distinguish actual tags, associated typedefs and conditional declarations. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R5.7; AMD2.40",
        }, {
            "guideline": "R8.8",
            "detail": "Pinned misra_8_8 checks static/extern redeclarations of global variables, but omits function declarations and definitions. Manual evaluation must check static on each declaration of an internal-linkage function. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R8.8",
        }, {
            "guideline": "R10.1",
            "detail": "Pinned misra_10_1 checks some shift and character-bitwise operands, but omits signed bitwise operands, unary complement and the logical-operand restrictions, including the TC1 pointer clarification. Checker availability is partial; manual evaluation must follow actual operand types and macro expansions. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R10.1; TC1 R10.1; AMD3.20",
        }, {
            "guideline": "R10.3",
            "detail": "Pinned misra_10_3 visits assignment operators, but omits function arguments, return conversions and case-label conversions. It also does not diagnose every signed/unsigned category change. Manual evaluation must include these implicit conversions and the applicable constant exceptions. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R10.3; TC1 R10.3; TC2.20",
        }, {
            "guideline": "R10.6",
            "detail": "Pinned misra_10_6 visits simple assignments, but omits function-argument and return conversions. Manual evaluation must include all assigning operations and distinguish constant expressions from composite expressions. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R10.6; section 8.10.3; TC1 section 8.10.3",
        }, {
            "guideline": "R13.5",
            "detail": "Pinned misra_13_5 counts assignments and increment/decrement operations, but omits function calls and volatile reads on logical right-hand operands. Manual evaluation must follow the actual types and call closure. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R13.5; TC1 Appendix J",
        }, {
            "guideline": "R14.4",
            "detail": "Pinned misra_14_4 visits if/while but omits for conditions; its isBoolExpression helper also treats integer literals 0 and 1 as Boolean. This is weaker than the C99 essential-Boolean obligation. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R14.4",
        }, {
            "guideline": "R20.1",
            "detail": "Pinned misra_20_1 derives the first code position from the semantic tokenlist rather than each file's original contents before preprocessing. Typedef-only prefixes and code in excluded branches can be omitted, leaving later includes unreported. Manual evaluation must inspect original directive order, including those prefixes and branches. Raw diagnostics remain unchanged.",
            "basis": "MISRA C:2012 R20.1 Amplification; AMD2.27",
        }, {
            "guideline": "R21.8",
            "detail": "Pinned addon still reports getenv although AMD1 removed that prohibition. AMD2.81 defines the termination-call set as abort/exit/_Exit/quick_exit, but the pinned addon omits the latter two. Raw diagnostics remain unchanged.",
            "basis": "https://misra.org.uk/app/uploads/2021/06/MISRA-C-2012-AMD2.pdf",
        }],
        "rules": [{"id": item["id"], "category": item["category"],
                   "automaticChecker": item["id"] in available,
                   "assessment": "not_assessed"} for item in items],
        "projectChecks": {"autsaro-dynamicAllocation": "Direct calls only; partial Dir 4.12 check",
                          "autsaro-hostThreadInBsw": "Project adapter boundary; not complete Dir 5.3"},
    }

    result["manualAssessment"] = c_standard.manual_assessment(result["rules"])
    return result


def probe_include_search(compiler: str, flags: list[str], directory: Path,
                         windows: bool, *, cwd: Path | None = None) -> tuple[list[str], dict]:
    """The include directories the compiler uses now, and its search order and variables."""
    empty = directory / "headers.c"
    empty.write_text("", encoding="utf-8")
    _, _, header_log = run([compiler, *flags, "-E", "-Wp,-v", "-x", "c", str(empty)], directory,
                           "compiler-headers", 30,
                           context="Cannot discover compiler include search paths", cwd=cwd)
    work = cwd or directory
    return (compiler_include_paths(header_log, work),
            c_sdk.include_search(header_log, work, c_sdk.provider_root(compiler, windows), os.environ))


def probe_predefines(compiler: str, flags: list[str], project: Path, includes: list[str],
                     directory: Path, *, cwd: Path | None = None) -> str:
    empty = directory / "headers.c"
    # GCC infers C from .c, as it does for each translation unit.
    _, macros, _ = run([compiler, *flags, *("-I" + tool_argument(project / name) for name in includes),
                        "-dM", "-E", str(empty)], directory, "compiler-macros", 30,
                       context="Cannot discover compiler predefined macros", cwd=cwd)
    if "#define __GNUC__ " not in macros:
        raise ValueError("Cannot discover compiler predefined macros")
    return macros


def probe_embed_support(compiler_args: list[str], directory: Path) -> bool:
    probe = directory / "compiler-embed.c"
    # A specs-defined macro of the same name cannot expand inside a string.
    probe.write_text(f"#ifdef __has_embed\n{EMBED_SUPPORT_LITERAL}\n#endif\n", encoding="utf-8")
    _, stdout, _ = run([*compiler_args, "-E", str(probe)], directory, "compiler-embed", 30,
                       context="Cannot discover compiler resource probe support")
    return EMBED_SUPPORT_LITERAL in stdout.splitlines()


def project_include_search(includes: list[str], root: PurePath, search: dict) -> dict:
    project_paths = dict.fromkeys(
        c_sdk.relative_name(Path(path).resolve(strict=True), root) for path in includes)
    # If a declared -I already occurs in the ambient search, GCC may deduplicate it.
    # Keep its original position in the comparison instead of masking a move.
    ambient = set(search["system"]) | set(search["quote"])
    project_only = [path for path in project_paths if path not in ambient]
    return {**search, "system": [*project_only, *search["system"]]}


def preprocess_unit(compiler_args: list[str], directory: Path, index: int, project: Path,
                    name: str, provider: PurePath, search: dict, *,
                    cwd: Path | None = None) -> tuple[str, str]:
    """Capture search order on both real TU preprocessing invocations."""
    source = project / name
    # Pass verbosity directly to cc1. Driver -v would change the specs evaluated
    # for the actual preprocessing options, notably rules conditional on !v.
    args = [*compiler_args, "-Wp,-v", "-E"]
    _, definitions, log = run([*args, "-dM", str(source)], directory, f"compiler-defines-{index}", 60,
                              cwd=cwd, context=f"Compiler preprocessing failed for {name}")
    if c_sdk.include_search(log, cwd or directory, provider, os.environ) != search:
        raise ValueError(f"Unexpected compiler search order with project include flags in {name} (-dM)")
    _, provenance, log = run([*args, "-dD", *c_preprocessor.WARNINGS,
                              "-MD", "-MF", str(directory / f"compiler-origins-{index}.d"),
                              "-MT", "autsaro-tu", tool_argument(source)],
                             directory, f"compiler-origins-{index}", 60, cwd=cwd,
                             context=f"Compiler source tracing failed for {name}")
    if c_sdk.include_search(log, cwd or directory, provider, os.environ) != search:
        raise ValueError(f"Unexpected compiler search order with project include flags in {name} (-dD)")
    return definitions, provenance


def prepare(project: Path, target_id: str, output: Path, *,
            analysis_baseline: bool = False) -> tuple[Path, list[str], list[dict], dict]:
    names, target = sealed_sources(project, analysis_baseline=analysis_baseline)
    if target["target"] != target_id:
        raise ValueError("Requested analysis target differs from the sealed target")
    if TARGETS[target_id] != platform.system():
        raise ValueError("Analyze each target on its corresponding Windows/Linux host")
    flags, sources, includes = target_configuration(names, target)
    compiler = os.environ.get("AUTOSAR_CC") or shutil.which("gcc")
    if not compiler or not Path(compiler).is_file():
        raise ValueError("GCC is required to discover the target's system headers")
    compiler = str(Path(compiler).resolve())
    _, machine, _ = run([compiler, "-dumpmachine"], output, "compiler-target", 30,
                context="Cannot identify diagnostic compiler target")
    if machine.strip() != target["abi"]:
        raise ValueError("Diagnostic compiler ABI differs from the sealed target")
    _, compiler_release, _ = run([compiler, "-dumpfullversion", "-dumpversion"], output, "compiler-release", 30,
                context="Cannot identify diagnostic compiler release")
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)*", compiler_release.strip()):
        raise ValueError("Invalid diagnostic compiler release")
    _, compiler_version, _ = run([compiler, "--version"], output, "compiler-version", 30,
                context="Cannot identify diagnostic compiler")
    system_includes, search = probe_include_search(
        compiler, flags, output, target_id.startswith("windows"))
    root = output / "project"
    shutil.copytree(project, root)
    sealed_sources(root, analysis_baseline=analysis_baseline)
    sources = list(sources)
    patched_lines = {}
    provenance_error = None
    if target.get("profile") == "ecu":
        kernel_sources = target.get("kernelSources")
        if (not isinstance(kernel_sources, list) or not kernel_sources
                or any(not isinstance(name, str) or not safe_relative(name) for name in kernel_sources)):
            raise ValueError("Pinned kernel translation units are missing")
        if target.get("kernelPatches"):
            git = shutil.which("git")
            if not git:
                raise ValueError("Git is required to prepare the reviewed kernel patches")
            for index, patch in enumerate(target["kernelPatches"]):
                patch_path = patch["path"].removeprefix("runtime/")
                if patch_path not in names:
                    raise ValueError("Pinned kernel patch is outside the sealed inventory")
                before = kernel_patch_targets(root / "kernel", root / patch_path, patch["includes"])
                argv = [str(Path(git).resolve()), "-c", "core.autocrlf=false",
                        "-c", "core.quotePath=false", "apply", "--verbose", "--ignore-space-change",
                        *("--include=" + name for name in patch["includes"]), str(root / patch_path)]
                # Apply only inside the copied kernel, never the authoritative source.
                _, _, report = run(
                    argv, output, f"patch-{index}", 30, context=f"Kernel patch {index} failed",
                    cwd=root / "kernel",
                    env={**kernel_patch_environment(root / "kernel"), "LC_ALL": "C"})
                require_kernel_patch_applied(root / patch_path, before)
                if provenance_error is None:
                    try:
                        patched_lines = kernel_patched_lines(
                            before, root, patched_lines, root / patch_path, report)
                    except ValueError as error:
                        # Final pinned bytes take precedence over derived line provenance.
                        provenance_error = error
        require_kernel_identity(root / "kernel", target.get("kernelSha256"))
        if provenance_error is not None:
            raise provenance_error
        sources.extend("kernel/" + name for name in kernel_sources)
        sources.extend(target_entry(names, target, mode) for mode in ("host-batch", "probe"))
    elif target.get("profile") != "host":  # plain sealed C project, used by analyzer fixtures; deliveries are always "ecu"
        raise ValueError("Unknown sealed C profile")
    if len(sources) != len(set(sources)) or any(not (root / name).is_file() for name in sources):
        raise ValueError("C translation-unit inventory is duplicated or incomplete")
    # Declared C files outside the link closure are still checked; distinguish them
    # in the report, rather than silently dropping optional/test adapters. Component
    # skeletons repeat the application definitions and belong to no program.
    supplemental = [name for name in names if name.endswith(".c") and name not in sources
                    and not name.startswith(("kernel/", "generated/templates/"))]
    host_sources = []
    if target["profile"] == "ecu":
        # The project addon already excludes the kernel and its ports.
        host_sources = [name for name in sources + supplemental
                        if not c_comparison.target_unit(name) and not name.startswith("kernel/")]
        sources = [name for name in sources if c_comparison.target_unit(name)]
        supplemental = [name for name in supplemental if c_comparison.target_unit(name)]
    sources.extend(supplemental)
    if any(not (root / name).is_dir() for name in includes):
        raise ValueError("Declared project include directory is missing")
    macros = probe_predefines(compiler, flags, root, includes, output)
    predefines = sorted(macros.splitlines())
    (output / "compiler-predefines.h").write_text(macros, encoding="utf-8")
    includes = [tool_argument(root / name) for name in includes]
    provider = c_sdk.provider_root(compiler, target_id.startswith("windows"))
    unit_search = project_include_search(includes, provider, search)
    builtins = ["-D" + line[8:].replace(" ", "=", 1) for line in macros.splitlines()
                if line.startswith("#define ") and line[8:].split(" ", 1)[0] in {
                    "__GNUC__", "__GNUC_MINOR__", "__GNUC_PATCHLEVEL__", "__x86_64__",
                    "_WIN32", "_WIN64", "__MINGW32__", "__MINGW64__", "_UCRT",
                    "__linux__", "__unix__", "__LP64__", "__STDC_VERSION__", "__STDC__"}]
    owned_text = "\n".join((root / name).read_text(encoding="utf-8")
                            for name in [*sources, *(name for name in names if name.endswith(".h"))])
    identifiers = set(re.findall(r"\b[A-Za-z_]\w*\b", owned_text))
    owned_macros = set(re.findall(r"^\s*#\s*define\s+(\w+)", owned_text, re.MULTILINE))
    model = None
    if target_id.startswith("linux") and "SIGRTMIN" in identifiers:
        model = output / "platform-model.h"
        # Preserve the actual function-valued glibc signal macro.
        model.write_text("#ifndef AUTSAR_GLIBC_ANALYSIS_MODEL_H\n#define AUTSAR_GLIBC_ANALYSIS_MODEL_H\n"
                         "extern int __libc_current_sigrtmin(void);\n"
                         "#endif\n", encoding="utf-8")
        validation = output / "platform-model-check.c"
        validation.write_text("#include <signal.h>\n"
                              "int (*AutsaroSignalPrototype)(void) = &__libc_current_sigrtmin;\n",
                              encoding="utf-8")
        run([compiler, *flags, *("-I" + path for path in includes), "-fsyntax-only", str(validation)], output, "platform-model-check", 30,
                context="Linux library analysis model differs from the actual compiler headers")
    per_unit_macros = {}
    sdk_units = {}
    project_units = {}
    sdk_inputs = {}
    stdio_modes = {}
    mode_names = {"_IOFBF", "_IOLBF", "_IONBF"} if "setvbuf" in identifiers else set()
    # Build the lookup sets once: per-line set arithmetic over every compiler
    # define holds the GIL long enough to starve the other workers' timeouts.
    external_names = identifiers - owned_macros
    standard_constants = {f"{prefix}{width}_C" for prefix in ("INT", "UINT")
                          for width in ("8", "16", "32", "64", "MAX")}
    function_macro_names = standard_constants & external_names
    candidate_names = external_names | mode_names
    host_text = owned_text + "\n" + "\n".join((root / name).read_text(encoding="utf-8") for name in host_sources)
    host_external_names = (set(re.findall(r"\b[A-Za-z_]\w*\b", host_text))
                           - set(re.findall(r"^\s*#\s*define\s+(\w+)", host_text, re.MULTILINE)))
    unit_flags = [*flags, *("-I" + path for path in includes)]
    compiler_args = [compiler, *unit_flags]
    has_embed = probe_embed_support(compiler_args, output)
    operators = (*HEADER_PROBE_OPERATORS, "__has_embed") if has_embed else HEADER_PROBE_OPERATORS
    probe_traps = [f"{name}(operand)=AUTSARO_UNTRACKED_HEADER_PROBE(" for name in operators]
    trap_definitions = {"#define " + trap.replace("=", " ", 1) for trap in probe_traps}

    def compiler_unit(item):
        index, name = item
        unit_modes = {}
        is_host = index >= len(sources)
        functions = standard_constants & host_external_names if is_host else function_macro_names
        candidates = host_external_names if is_host else candidate_names
        run([compiler, *unit_flags,
            "-fsyntax-only", str(root / name)], output, f"compiler-unit-{index}", 60,
            context=f"Compiler validation failed for {name}")
        if is_host:
            _, definitions, _ = run([*compiler_args, "-dM", "-E", tool_argument(root / name)],
                                    output, f"compiler-defines-{index}", 60,
                                    context=f"Compiler preprocessing failed for {name}")
            headers, inputs, project_headers = (), {}, []
        else:
            definitions, provenance = preprocess_unit(
                compiler_args, output, index, root, name, provider, unit_search)
            # GCC's dependency list omits paths tested without opening them.
            # Keep defined(operator) true but make evaluating the operator fail.
            # GCC warns when replacing these built-ins, even with -Wno-builtin-macro-redefined.
            _, trapped, _ = run([compiler, *unit_flags, "-Wno-error",
                                *("-D" + trap for trap in probe_traps), "-dM", "-E", str(root / name)],
                                output, f"compiler-header-probes-{index}", 60,
                                context=f"Cannot verify absence of untracked header existence probes in {name}")
            trapped_definitions = set(trapped.splitlines())
            if (not trap_definitions <= trapped_definitions
                    or trapped_definitions - trap_definitions != set(definitions.splitlines())):
                raise ValueError(f"Header existence probe check changed compiler macro discovery in {name}")
            inputs = c_sdk.preprocessing(provenance, root, identifiers)
            dependency_text = (output / f"compiler-origins-{index}.d").read_text(encoding="utf-8")
            headers = c_sdk.dependency_headers(dependency_text, root)
            project_headers = sorted({path.relative_to(root).as_posix()
                                      for item in c_sdk.dependency_paths(dependency_text)
                                      if (path := Path(item).resolve()).is_relative_to(root)})
        function_macros = ["-D" + line[8:].replace(" ", "=", 1)
                           for line in definitions.splitlines() if line.startswith("#define ")
                           and line[8:].split("(", 1)[0] in functions]
        macro_names = [line[8:].split(" ", 1)[0] for line in definitions.splitlines()
                       if line.startswith("#define ")
                       and line[8:].split(" ", 1)[0] in candidates
                       and "(" not in line[8:].split(" ", 1)[0]]
        probe = output / f"macro-probe-{index}.c"
        probe.write_text('#include "' + tool_argument(root / name) + '"\n' +
                         "".join(f"AUTSAR_VALUE_{macro} {macro}\n" for macro in macro_names), encoding="utf-8")
        _, expanded, _ = run([compiler, *flags, *("-I" + path for path in includes),
                                "-E", "-P", str(probe)], output, f"compiler-values-{index}", 60,
                                context=f"Compiler macro expansion failed for {name}")
        unit_macros = function_macros
        for line in expanded.splitlines():
            if not line.startswith("AUTSAR_VALUE_"):
                continue
            macro, _, value = line.removeprefix("AUTSAR_VALUE_").partition(" ")
            numeric = re.fullmatch(r"[()\s0-9a-fA-FxXuUlL+*/|&<>~-]+", value)
            dynamic = model is not None and macro == "SIGRTMIN" and re.fullmatch(
                r"[()\s]*__libc_current_sigrtmin\s*\(\s*\)[()\s]*", value)
            if numeric or dynamic:
                unit_macros.append(f"-D{macro}={value}")
                if macro in mode_names:
                    try:
                        unit_modes[macro] = int(value.strip("() ").rstrip("uUlL"), 0)
                    except ValueError as error:
                        raise ValueError(f"Unsupported stdio mode expansion: {macro}") from error
            elif model is not None and macro in {"SIGRTMIN", "PTHREAD_STACK_MIN"}:
                raise ValueError(f"Unsupported Linux system macro expansion: {macro}")
        return name, unit_macros, unit_modes, headers, inputs, project_headers

    # Each TU owns distinct probe/log paths; collect in declared source order.
    # Use available CPUs while bounding native compiler memory/process fan-out.
    compiler_workers = min(4, os.cpu_count() or 1, int(os.environ.get("CARGO_BUILD_JOBS", "4")))
    host_units = set(host_sources)
    with ThreadPoolExecutor(max_workers=compiler_workers) as executor:
        try:
            for name, macros, modes, headers, inputs, project_headers in executor.map(
                compiler_unit, enumerate([*sources, *host_sources]),
            ):
                per_unit_macros[name] = macros
                if name in host_units:
                    continue
                project_units[name] = project_headers
                sdk_units[name] = sorted(path.as_posix() for path in headers)
                sdk_inputs[name] = inputs
                for mode, value in modes.items():
                    if mode in stdio_modes and stdio_modes[mode] != value:
                        raise ValueError(f"Inconsistent compiler stdio mode: {mode}")
                    stdio_modes[mode] = value
        except BaseException:
            executor.shutdown(wait=True, cancel_futures=True)
            raise
    library_model = None
    if target_id.startswith("windows") and mode_names:
        if set(stdio_modes) != mode_names:
            raise ValueError("Compiler did not report the complete setvbuf mode inventory")
        library_model = output / "platform-library.cfg"
        library_model.write_text('<def format="2"><function name="setvbuf"><arg nr="3"><valid>' +
                                 ",".join(str(stdio_modes[name]) for name in sorted(mode_names)) +
                                 '</valid></arg></function></def>\n', encoding="utf-8")
    database = [{"directory": tool_argument(root), "file": tool_argument(root / name),
                 "arguments": ["gcc", *flags, *builtins, *per_unit_macros[name],
                               *("-I" + path for path in includes), "-c", tool_argument(root / name)]}
                for name in [*sources, *host_sources]]
    packages = c_sdk.msys_headers(Path(compiler)) if target_id.startswith("windows") else c_sdk.debian_headers()
    sdk_headers = [c_sdk.header_identity(Path(path), root, target_id, machine.strip(), packages)
                   for path in sorted({path for paths in sdk_units.values() for path in paths})]
    scope = {"target": target_id, "profile": target["profile"], "entries": {c_retention.TARGET_PROGRAM: None},
                                   "compilerFlags": flags, "compilerWorkers": compiler_workers, "includePaths": target["includePaths"],
                                   "systemIncludePaths": system_includes, "diagnosticCompiler": {"path": compiler, "version": compiler_version, "sha256": digest(Path(compiler))},
                                   "compilerDiscoveredDefines": {name: per_unit_macros[name] for name in sources},
                                   "projectTranslationUnits": project_units,
                                   "sdkHeaders": sdk_headers, "sdkTranslationUnits": sdk_units,
                                   "sdkMacroInputs": sdk_inputs,
                                   "sdkLineDirectives": bool(re.search(r"(?m)^\s*#\s*(?:line\b|[0-9])", owned_text)),
                                   "compilerSemanticInputs": {"machine": machine.strip(), "release": compiler_release.strip(),
                                                              "predefines": predefines,
                                                              "builtins": sorted(builtins),
                                                              "includeSearch": search},
                                   "platformModel": {"path": str(model), "sha256": digest(model)} if model else None,
                                   "platformLibrary": {"path": str(library_model), "sha256": digest(library_model), "stdioModes": stdio_modes} if library_model else None,
                                   "translationUnits": sources, "supplemental": supplemental,
                                   **({"hostProjectTranslationUnits": host_sources} if host_sources else {}),
                                   "adoptedSources": [name for name in sources if name.startswith("kernel/")],
                                   "patchedKernel": target.get("kernelPatches", []),
                                   "patchedLines": patched_lines}
    c_sdk.bind_wait_definitions(scope)
    return root, sources, database, scope


def _kernel_patch_hunks(patch: Path) -> dict[str, list[tuple]]:
    """Read the ordered unified hunks that Git has successfully applied."""
    files = {}
    name = None
    operations = None
    old_left = new_left = 0
    for line in patch.read_text(encoding="utf-8").split("\n"):
        if operations is not None:
            if line.startswith("\\ No newline at end of file"):
                continue
            if not line or line[0] not in " +-":
                raise ValueError("Incomplete kernel patch hunk")
            operations.append((line[0], line[1:]))
            old_left -= line[0] != "+"
            new_left -= line[0] != "-"
            if old_left < 0 or new_left < 0:
                raise ValueError("Kernel patch hunk counts differ")
            if old_left == new_left == 0:
                operations = None
            continue
        if line.startswith("+++ b/"):
            name = line[6:].split("\t", 1)[0]
            if name in files:
                raise ValueError("Duplicate kernel patch source")
            files[name] = []
        match = re.match(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", line)
        if match:
            if name is None:
                raise ValueError("Kernel patch hunk has no source")
            old_left = int(match[2] or 1)
            new_left = int(match[4] or 1)
            operations = []
            files[name].append((int(match[3]), old_left, new_left, operations))
    if operations is not None:
        raise ValueError("Incomplete kernel patch hunk")
    return files


def _kernel_patch_offsets(report: str, hunks: dict) -> dict[tuple[str, int], int]:
    """Read actual hunk positions from Git's C-locale verbose output."""
    offsets = {}
    name = None
    for line in report.splitlines():
        checked = re.fullmatch(r"Checking patch (.+)\.\.\.", line)
        if checked:
            name = checked[1]
            if name.startswith('"'):
                name = json.loads(name)
        applied = re.fullmatch(r"Hunk #(\d+) succeeded at (\d+)(?: .*)?\.", line)
        if applied:
            if name not in hunks:
                raise ValueError("Kernel patch application report has no source")
            offsets[name, int(applied[1])] = int(applied[2])
    return offsets


def kernel_patched_lines(
    before: dict[Path, bytes], root: Path, previous: dict[str, list[int]], patch: Path, report: str
) -> dict[str, list[int]]:
    """Carry line identities through actual hunks, never rematching duplicate text."""
    hunks = _kernel_patch_hunks(patch)
    offsets = _kernel_patch_offsets(report, hunks)
    lines = dict(previous)
    for path, data in sorted(before.items()):
        name = path.relative_to(root).as_posix()
        relative = path.relative_to(root / "kernel").as_posix()
        if not hunks.get(relative):
            raise ValueError(f"Kernel patch source has no hunks: {name}")
        text = data.decode("utf-8").replace("\r\n", "\n").split("\n")
        if text[-1] == "":
            text.pop()
        owned = set(previous.get(name, ()))
        identities = [index + 1 in owned for index in range(len(text))]
        for number, (declared, old_count, new_count, operations) in enumerate(hunks[relative], 1):
            applied = offsets.get((relative, number), declared)
            start = applied - 1 if new_count else applied
            if start < 0 or start + old_count > len(text):
                raise ValueError(f"Kernel patch hunk position differs: {name}")
            replacement = []
            flags = []
            cursor = start
            for kind, content in operations:
                if kind == "+":
                    replacement.append(content)
                    flags.append(True)
                else:
                    if kind == " ":
                        replacement.append(text[cursor])
                        flags.append(identities[cursor])
                    cursor += 1
            text[start:start + old_count] = replacement
            identities[start:start + old_count] = flags
        actual = path.read_text(encoding="utf-8").split("\n")
        if actual[-1] == "":
            actual.pop()
        if text != actual:
            raise ValueError(f"Kernel patch hunk provenance differs: {name}")
        lines[name] = [index + 1 for index, flag in enumerate(identities) if flag]
    return lines


def parse_diagnostics(xml: str, root: Path, patched_lines: dict[str, list[int]] | None = None) -> list[dict]:
    tree = ET.fromstring(xml)
    if tree.tag != "results" or tree.find("errors") is None:
        raise ValueError("Cppcheck did not produce a complete XML result")
    diagnostics = []
    for error in tree.findall("errors/error"):
        locations = []
        for location in error.findall("location"):
            file = location.get("file", "")
            path = Path(file)
            if path.is_absolute() and path.is_relative_to(root):
                file = path.relative_to(root).as_posix()
            locations.append({"file": file, "line": location.get("line"), "column": location.get("column")})
        # A diagnostic on a line a pinned patch added or changed is project code, not adopted.
        patched = any(row["line"] is not None and int(row["line"]) in (patched_lines or {}).get(row["file"], ())
                      for row in locations)
        diagnostics.append({"id": error.get("id"), "severity": error.get("severity"),
                            "message": error.get("msg"), "locations": locations, "patched": patched,
                            "adopted": bool(locations) and not patched
                            and all(row["file"].startswith("kernel/") for row in locations)})
    return diagnostics


def analyzer_inputs(data: dict, root: Path, scope: dict) -> tuple[str, dict]:
    """Account for every dump file, including raw/directive-only conditional heads."""
    root = root.resolve()
    source = Path(data["source"]).resolve()
    if not source.is_relative_to(root):
        raise ValueError("Cppcheck receipt source is outside the project")
    files = data.get("files")
    if (not isinstance(files, list) or not files or files != sorted(set(files))
            or any(not isinstance(name, str) or not name for name in files)):
        raise ValueError("Cppcheck actual input inventory missing or invalid")
    files = {Path(name).resolve() for name in files}
    if source not in files:
        raise ValueError("Cppcheck actual input inventory missing or invalid")
    sdk = {Path(row["path"]).resolve(): row["path"] for row in scope.get("sdkHeaders", [])}
    models = {Path(scope[name]["path"]).resolve()
              for name in ("platformModel",) if scope.get(name)}
    inputs = {"project": [], "sdk": [], "unbound": []}
    for path in files:
        if path.is_relative_to(root):
            inputs["project"].append(path.relative_to(root).as_posix())
        elif path in sdk:
            inputs["sdk"].append(sdk[path])
        elif path not in models:
            inputs["unbound"].append(path.as_posix())
    return source.relative_to(root).as_posix(), {kind: sorted(names) for kind, names in inputs.items()}


def analyze_program(executable: Path, addons: Path, root: Path, sources: list[str], database: list[dict],
                    scope: dict, target_id: str, output: Path, *,
                    rename_units: set[str] | None = None,
                    misra: bool = True) -> tuple[int, bool, list[dict], list[str], dict]:
    (output / "compile_commands.json").write_text(json.dumps(database, indent=2) + "\n", encoding="utf-8")
    for name, config in {
        **({"misra": {"script": str(addons / "misra.py"), "ctu": True}} if misra else {}),
        "project": {"script": str(Path(__file__).with_name("c_addon.py")),
                    "args": [f"--data-directory={addons}", f"--source-root={root}",
                             f"--receipt-directory={output / 'addon-receipts'}",
                             *(f"--rename-unit={name}" for name in sorted((rename_units or set()).intersection(sources)))]},
    }.items():
        (output / f"{name}.json").write_text(json.dumps(config) + "\n", encoding="utf-8")
    (output / "cache").mkdir()
    platform_name = "win64" if target_id.startswith("windows") else "unix64"
    argv = [str(executable), "--std=c99", "--language=c", f"--platform={platform_name}",
            "--check-level=" + ("exhaustive" if misra else "reduced"),
            *("--library=" + path for path in scope["cppcheckLibraries"].values()),
            "--enable=" + ("warning,style,performance,portability,information" if misra else "warning"),
            "--error-exitcode=1",
            "--xml", "--xml-version=2", "--addon-python=" + sys.executable,
            "--project=" + str(output / "compile_commands.json"),
            "--cppcheck-build-dir=" + str(output / "cache"),
            "--checkers-report=" + str(output / "checkers.txt"),
            *([f"--addon={output / 'misra.json'}"] if misra else []),
            "--addon=" + str(output / "project.json")]
    if misra and scope.get("platformModel"):
        argv.append("--include=" + scope["platformModel"]["path"])
    if misra and scope.get("platformLibrary"):
        argv.append("--library=" + scope["platformLibrary"]["path"])
    command = argv
    code, _, stderr = run(argv, output, "cppcheck")
    (output / "diagnostics.xml").write_text(stderr, encoding="utf-8")
    diagnostics = parse_diagnostics(stderr, root, scope.get("patchedLines"))
    passed = code == 0 and not any(row["id"] != "checkersReport" for row in diagnostics)
    inventory = (output / "cache/files.txt").read_text(encoding="utf-8").splitlines()
    parsed = {Path(line.split(":::" , 1)[-1]).resolve() for line in inventory}
    if parsed != {(root / name).resolve() for name in sources}:
        raise ValueError("Cppcheck translation-unit inventory differs from requested sources")
    receipts = list((output / "addon-receipts").glob("*.json"))
    addon_units = set()
    inputs = {}
    unsigned = []
    for receipt in receipts:
        data = json.loads(receipt.read_text(encoding="utf-8"))
        if (not isinstance(data, dict) or not isinstance(data.get("units"), list)
                or not data["units"] or any(not isinstance(unit, str) or not unit for unit in data["units"])
                or type(data.get("configurations")) is not int or data["configurations"] < 1):
            raise ValueError("Invalid project addon receipt structure")
        unit, actual = analyzer_inputs(data, root, scope)
        if unit in inputs:
            raise ValueError("Cppcheck actual input TU is duplicated")
        inputs[unit] = actual
        addon_units.update(Path(unit).resolve() for unit in data["units"])
        unsigned.extend(data.get("unsignedLiterals", []))
    if addon_units != parsed or set(inputs) != set(sources) or len(receipts) != len(sources):
        raise ValueError("Project addon did not analyze every translation unit")
    if misra:
        c_sdk.classify(diagnostics, scope, unsigned, root)
    incomplete = {"misra-config", "syntaxError", "preprocessorErrorDirective", "internalError",
                  "cppcheckError", "addonError", "missingInclude", "missingIncludeSystem", "toomanyconfigs"}
    if any(row["id"] in incomplete for row in diagnostics):
        raise ValueError("Analyzer configuration or parsing is incomplete; raw diagnostics retained")
    return code, passed, diagnostics, command, inputs


def semantic_identity(executable: Path, scope: dict, directories: tuple[Path, ...] = ()) -> dict:
    """Capture actual inputs; installation paths and binary carriers are provenance only."""
    libraries = ("std", "windows" if scope["target"].startswith("windows") else "posix")
    candidates = (executable.parent / "cfg", executable.parent.parent / "share/cppcheck/cfg",
                  Path("/usr/share/cppcheck/cfg"))
    cfg = next((path for path in candidates if all((path / (name + ".cfg")).is_file() for name in libraries)), None)
    if cfg is None:
        raise ValueError("Cppcheck analysis library contents unavailable")
    scope["cppcheckLibraries"] = {name: str((cfg / (name + ".cfg")).resolve()) for name in libraries}
    drivers = [Path(__file__), Path(__file__).with_name("c_addon.py"), Path(__file__).with_name("c_comparison.py"), Path(c_sdk.__file__), Path(c_standard.__file__), Path(c_retention.__file__), Path(c_acceptance.__file__), Path(c_preprocessor.__file__)]
    # Build/owner helpers determine selected inputs, patching and executed processes.
    import ecu_tools.build
    import ecu_tools.owner
    import ecu_tools.process
    drivers.extend(Path(module.__file__) for module in (ecu_tools.build, ecu_tools.process, ecu_tools.owner))
    drivers.extend(Path(ecu_tools.process.__file__).with_name(name) for name in ("launch.py", "windows_job.py"))
    def text_hash(path):
        return hashlib.sha256(path.read_text(encoding="utf-8").encode("utf-8")).hexdigest()
    filesdir = Path(scope["cppcheckFilesDirectory"]) if scope.get("cppcheckFilesDirectory") else None
    # Cppcheck 2.21 Library::load and AddonInfo::getFullPath search in this order.
    def first(paths, name):
        found = next((path / name for path in paths if (path / name).is_file()), None)
        if found is None:
            raise ValueError(f"Actual Cppcheck input unavailable: {name}")
        return found.resolve()
    runtimes = []
    implicit = []
    for directory in directories or (Path.cwd(),):
        implicit.append(first([directory, executable.parent, executable.parent / "cfg",
                               *([filesdir / "cfg"] if filesdir else [])], "std.cfg"))
        runner = first([directory, executable.parent, executable.parent / "addons",
                        *([filesdir, filesdir / "addons"] if filesdir else [])], "runaddon.py")
        runtimes.append({name: str(first([runner.parent], name))
                         for name in ("runaddon.py", "cppcheck.py", "cppcheckdata.py")})
        config = next((path / "cppcheck.cfg" for path in
                       ([filesdir, executable.parent] if filesdir else [executable.parent])
                       if (path / "cppcheck.cfg").is_file()), None)
        # External addons/suppressions introduce an unbounded extra input closure.
        if config and any(json.loads(config.read_text(encoding="utf-8")).get(key)
                          for key in ("addons", "suppressions", "safety")):
            raise ValueError("Implicit Cppcheck config adds unsupported addons, suppressions or safety overrides")
        scope["cppcheckConfig"] = {"path": str(config), "sha256": text_hash(config)} if config else None
    runtime_hashes = [{name: text_hash(Path(path)) for name, path in runtime.items()} for runtime in runtimes]
    if (any(value != runtime_hashes[0] for value in runtime_hashes)
            or any(text_hash(path) != text_hash(implicit[0]) for path in implicit)):
        raise ValueError("Cppcheck implicit inputs differ between programs")
    scope["implicitStdLibrary"] = str(implicit[0])
    scope["addonRuntime"] = runtimes[0]
    return {
        "version": c_comparison.SEMANTIC_VERSION,
        "sdk": c_sdk.semantic(scope),
        "compiler": scope["compilerSemanticInputs"],
        "defines": {name: sorted(values) for name, values in scope["compilerDiscoveredDefines"].items()},
        "models": {name: text_hash(Path(scope[name]["path"])) if scope[name] else None
                   for name in ("platformModel", "platformLibrary")},
        "libraries": {**{name: text_hash(Path(path)) for name, path in scope["cppcheckLibraries"].items()},
                      "implicitStd": text_hash(implicit[0])},
        "addonRuntime": runtime_hashes[0],
        "analysisCode": {path.name: text_hash(path) for path in drivers},
    }


def recheck_compiler_inputs(scope: dict, project: Path) -> None:
    """Check the current search order, environment variables and predefined macros.

    Run in the analysis directory for relative CPATH entries and MinGW rooted paths.
    """
    directory = project.parent
    with tempfile.TemporaryDirectory(prefix="c-search-", dir=directory) as temporary:
        compiler = scope["diagnosticCompiler"]["path"]
        flags = scope["compilerFlags"]
        _, search = probe_include_search(
            compiler, flags, Path(temporary), scope["target"].startswith("windows"), cwd=directory)
        if search != scope["compilerSemanticInputs"]["includeSearch"]:
            raise ValueError("Actual include search order or variables changed since analysis")
        macros = probe_predefines(compiler, flags, project, scope["includePaths"],
                                 Path(temporary), cwd=directory)
        if sorted(macros.splitlines()) != scope["compilerSemanticInputs"]["predefines"]:
            raise ValueError("Actual compiler predefined macros changed since analysis")
        includes = [tool_argument(project / name) for name in scope["includePaths"]]
        provider = c_sdk.provider_root(compiler, scope["target"].startswith("windows"))
        unit_search = project_include_search(includes, provider, search)
        compiler_args = [compiler, *flags, *("-I" + path for path in includes)]
        for index, name in enumerate(scope["translationUnits"]):
            if not isinstance(name, str) or not safe_relative(name) or not name.endswith(".c"):
                raise ValueError(f"Invalid translation unit in analysis receipt: {name}")
            refuse_links(project / name, project)
            preprocess_unit(compiler_args, Path(temporary), index, project, name,
                            provider, unit_search, cwd=directory)


def recheck_semantic_inputs(summary: dict, project: Path, tool: tuple[Path, Path, dict]) -> None:
    """Reuse actual SDK/provider, implicit-runner and driver checks on this host."""
    executable, _addons, identity = tool
    scope = deepcopy(summary["scope"])
    if TARGETS[scope["target"]] != platform.system():
        raise ValueError("Strict acceptance must run on the analysis target's Windows/Linux host")
    for field in ("version", "expectedSourceRevision", "addons"):
        if identity[field] != summary["tool"][field]:
            raise ValueError(f"Analysis tool identity changed: {field}")
    refuse_links(project)
    project = project.resolve(strict=True)
    names = [row["name"] for row in summary["programs"]]
    if any(name not in c_retention.ANALYSIS_PROGRAMS for name in names):
        raise ValueError("Unsupported analysis program directory")
    directories = (project.parent,) if len(names) == 1 else tuple(project.parent / name for name in names)
    scope["cppcheckFilesDirectory"] = identity.get("filesDirectory", "")
    recheck_compiler_inputs(scope, project)
    if semantic_identity(executable, scope, directories) != summary["semanticIdentity"]:
        raise ValueError("Actual semantic inputs changed since analysis")


def check(project: Path, target_id: str, output: Path, baseline: Path | None = None,
          *, sdk_revision: str | None = None, rename_units: set[str] | None = None) -> int:
    refuse_links(project)
    project = project.resolve(strict=True)
    refuse_links(output)
    output = output.absolute().resolve()
    if output == project or output.is_relative_to(project) or project.is_relative_to(output):
        raise ValueError("C analysis output must be separate from the sealed source project")
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError("C analysis output must be new or empty")
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    summary = {"passed": False, "error": None}
    try:
        executable, addons, identity = tool_identity(output)
        summary["tool"] = identity
        summary["coverage"] = coverage(addons)
        summary["sourceSealSha256"] = digest(project / FILE_HASHES)
        analysis_baseline = sdk_revision is not None
        root, sources, database, scope = prepare(
            project, target_id, output, analysis_baseline=analysis_baseline,
        )
        summary["scope"] = scope
        scope["cppcheckFilesDirectory"] = identity.get("filesDirectory", "")
        directories = (output,)
        summary["semanticIdentity"] = semantic_identity(executable, scope, directories)
        if host_sources := scope.get("hostProjectTranslationUnits"):
            host_output = output / "host-project-checks"
            host_output.mkdir(mode=0o700)
            _, _, host_diagnostics, host_command, _ = analyze_program(
                executable, addons, root, host_sources, database[len(sources):],
                scope, target_id, host_output, misra=False,
            )
            summary["hostProjectChecks"] = {
                "command": host_command, "translationUnits": host_sources,
                "diagnostics": [row for row in host_diagnostics if row["id"] == "autsaro-dynamicAllocation"],
            }
        code, passed, diagnostics, command, inputs = analyze_program(
            executable, addons, root, sources, database[:len(sources)], scope, target_id, output,
            **({"rename_units": rename_units} if rename_units else {}))
        program = c_retention.TARGET_PROGRAM
        summary["programs"] = [{"name": program, "entry": None, "translationUnits": sources,
                                "exitCode": code, "passed": passed, "command": command}]
        scope["cppcheckInputs"] = {unit: {kind: sorted(names) for kind, names in actual.items()}
                                  for unit, actual in inputs.items()}
        summary["diagnostics"] = diagnostics
        for diagnostic in diagnostics:
            diagnostic["programs"] = [program]
            diagnostic["complianceScope"] = [
                c_comparison.location_scope(scope, location)
                for location in diagnostic["locations"]]
        summary["complianceScope"] = c_comparison.scope_statistics(summary)
        if scope.get("profile") == "ecu":
            summary["generatedRetention"] = c_retention.analyze(diagnostics, root, target_id)
        summary["sourceClassification"] = c_sdk.summary(diagnostics, scope.get("sdkHeaders", []), not scope.get("sdkLineDirectives", False))
        sealed_sources(project, analysis_baseline=analysis_baseline)
        if digest(project / FILE_HASHES) != summary["sourceSealSha256"]:
            raise ValueError("Source seal changed during analysis")
        if semantic_identity(executable, scope, directories) != summary["semanticIdentity"]:
            raise ValueError("Semantic inputs changed during analysis")
        summary["passed"] = passed
        if scope.get("profile") == "ecu" and sdk_revision is None and "projectTranslationUnits" in scope:
            started = time.monotonic()
            try:
                summary["preprocessingEvidence"] = c_preprocessor.collect(scope, root, output, run)
            except (OSError, ValueError, RuntimeError) as error:
                elapsed = round(time.monotonic() - started, 2)
                summary["preprocessingEvidence"] = {"error": str(error), "elapsedSeconds": elapsed}
                print(f"Conditional evaluation evidence failed after {elapsed:.2f}s: {error}", file=sys.stderr)
        summary["projectAcceptance"] = c_acceptance.evaluate(
            summary, root, **({"sdk_revision": sdk_revision} if sdk_revision is not None else {}))
        if baseline is not None:
            from autosar_tooling.c_comparison import compare
            summary["comparison"] = compare(summary, project, output, baseline)
            for kind, rows in summary["comparison"].items():
                print(f"C baseline {kind}: {sum(row['count'] for row in rows)} occurrences")
                for row in rows:
                    print(f"  {row['rule']} {row['file']} x{row['count']}: {row['source']}")
        print(f"C analysis {target_id}: {len(sources)} units, {len(diagnostics)} diagnostics; passed={summary['passed']}")
        return 0 if summary["passed"] else 1
    except (ValueError, RuntimeError, OSError, ET.ParseError, KeyError, TypeError, ImportError) as error:
        summary["passed"] = False
        summary["error"] = str(error)
        summary["projectAcceptance"] = {"format": c_acceptance.FORMAT, "status": "error",
                                        "target": target_id, "caseId": None, "inputIdentity": None,
                                        "contexts": [], "assessmentInputs": None, "occurrences": [],
                                        "objects": [{"kind": "execution", "id": "analysis", "reason": str(error)}]}
        print(f"C analysis failed: {error}", file=sys.stderr)
        return 1
    finally:
        (output / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

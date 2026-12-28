set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

# Transparent everyday commands for Autra (ADR 0034).

default:
    @just --list

test-core:
    cargo test --locked -p autosar-config-core

test-cli:
    cargo test --locked -p autra-cli

test-native:
    uv run --locked python -X utf8 -m autosar_tooling test-native

test-c:
    cmake -S tests/c -B build/c-tests -G Ninja -DCMAKE_BUILD_TYPE=Debug
    cmake --build build/c-tests
    ctest --test-dir build/c-tests --output-on-failure

test-desktop:
    cargo test --locked --profile dev -p autosar-config-desktop

test-ui:
    npm run test --prefix ui

test-py:
    uv run --locked python -X utf8 -B -m unittest discover -s tests/python

test-fuzz:
    cargo test --locked --manifest-path fuzz/Cargo.toml

preflight base="origin/master" option="" extra="":
    @uv run --locked python -X utf8 -m autosar_tooling preflight {{quote(base)}} {{if option != "" {quote(option)} else {""}}} {{if extra != "" {quote(extra)} else {""}}}

quality base="origin/master":
    uv run --locked python -X utf8 -m autosar_tooling quality --scope all --merge-base "{{base}}"

fetch-official:
    uv run --locked python -X utf8 -m autosar_tooling fetch-official

ipc-generate:
    npm run ipc:generate --prefix ui

ipc-check:
    npm run ipc:check --prefix ui

lint:
    cargo clippy --locked -p autosar-config-core --all-targets --features ipc-types,native-tests,verification-metrics -- -D warnings
    cargo clippy --locked -p autra-cli --all-targets -- -D warnings
    cargo clippy --locked -p autosar-config-desktop --all-targets -- -D warnings
    npm run lint --prefix ui
    uv run --locked ruff check tools tests/python scripts core/tests/fixtures
    uv run --locked ruff format --check tools tests/python scripts core/tests/fixtures

fmt:
    cargo fmt --all
    npm exec --prefix ui -- prettier --config ui/.prettierrc.json --write ui/src ui/tests

fmt-py:
    uv run --locked ruff format tools tests/python scripts core/tests/fixtures

dev:
    npm run tauri --prefix ui -- dev

build:
    npm run build --prefix ui
    cargo build --locked -p autra-cli
    cargo build --locked -p autosar-config-desktop

check: test-core test-cli test-desktop test-ui test-py ipc-check lint

# Transparent everyday commands for Autra (ADR 0034).
# Every recipe invokes the underlying standard toolchain directly.

default:
    @just --list

test-core:
    cargo test --locked -p autosar-config-core

test-native:
    cargo test --locked -p autosar-config-core --features native-tests --lib --test native

test-c:
    cmake -S tests/c -B build/c-tests -G Ninja -DCMAKE_BUILD_TYPE=Debug
    cmake --build build/c-tests
    ctest --test-dir build/c-tests --output-on-failure

test-desktop:
    cargo test --locked --profile dev -p autosar-config-desktop

test-ui:
    npm run test --prefix ui

test-py:
    uv run --locked python -B -m unittest discover -s tests/python

test-fuzz:
    cargo test --locked --manifest-path fuzz/Cargo.toml

quality base="origin/master":
    uv run --locked python -m autosar_tooling quality --scope all --merge-base {{base}}

fetch-official:
    uv run --locked python -m autosar_tooling fetch-official

ipc-generate:
    npm run ipc:generate --prefix ui

ipc-check:
    npm run ipc:check --prefix ui

lint:
    cargo clippy --locked -p autosar-config-core --all-targets --features ipc-types,native-tests,verification-metrics -- -D warnings
    cargo clippy --locked -p autosar-config-desktop --all-targets -- -D warnings
    npm run lint --prefix ui
    uv run --locked ruff check tools tests/python scripts

fmt:
    cargo fmt --all
    npm exec --prefix ui -- prettier --config .prettierrc.json --write src tests

dev:
    npm run tauri --prefix ui -- dev

build:
    npm run build --prefix ui
    cargo build --locked -p autosar-config-desktop

check: test-core test-desktop test-ui test-py ipc-check lint

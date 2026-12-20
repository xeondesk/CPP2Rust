# CPP2Rust Native Workspace

This directory is the **single source of truth** for the native offline CPP2Rust compiler:

- `Cargo.toml` / `crates/cpp2rust-cli/` — Rust CLI implementing typed Clang AST v1.0 parsing (`protocol.rs`), recursive IR lowering (`ir.rs`), conservative ownership & mutability analysis (`ownership.rs`), edition-aware Rust code generation with Strict Mode blocking (`codegen.rs`), and configurable stderr differential comparison (`verify.rs`).
- `schemas/clang_ast_v1.schema.json` — Versioned single-JSON document contract (`schemaVersion: "1.0"`) shared between `clang_bridge` and `cpp2rust-cli`.
- `clang_bridge/` — C++17 Clang LibTooling AST extractor emitting a single valid JSON document matching `clang_ast_v1.schema.json`.
- `scripts/install.sh` — Offline build script for local Linux/macOS/WSL environments.

## Build & Test Locally

```bash
./scripts/install.sh
```

Or run manually:

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Example Pipeline

```bash
# 1. Extract Clang AST v1.0 JSON from a project with compile_commands.json
./clang_bridge/build/cpp2rust-clang-bridge -p build src/math.cpp > /tmp/ast.json

# 2. Lower to a Rust crate using Strict Mode
./target/release/cpp2rust --ast-json /tmp/ast.json -o /tmp/math_rs --mode strict --edition 2024 --name math_rs
```

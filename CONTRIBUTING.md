# Contributing to CPP2Rust

CPP2Rust is a **100% deterministic, AI-free** compiler project. Contributions must never introduce LLM calls, AI SDK dependencies, silent syntax dropping, or misleading equivalence/success claims.

## Repository Rules

1. **Single source of truth for native compiler code:** Make native Rust and Clang LibTooling changes directly in `native/`. Do not re-introduce duplicated Rust source strings inside TypeScript files.
2. **Versioned Clang AST schema:** Any change to the JSON emitted by `native/clang_bridge/src/ast_extractor.cpp` must be reflected in `native/schemas/clang_ast_v1.schema.json` and `native/crates/cpp2rust-cli/src/protocol.rs`.
3. **Fail closed in Strict Mode:** Unsupported C++ constructs, raw pointers, or parser recovery/skipped-token events must emit explicit diagnostics and block Rust output in Strict Mode.
4. **Golden fixtures:** Update or add fixtures under `tests/fixtures/` when modifying code generation, and cite the fixture in `FEATURE_SUPPORT_MATRIX`.

## Local Verification

TypeScript workbench & compiler preview:

```bash
npm run lint
npm test
npm run build
```

Native Rust workspace & Clang bridge:

```bash
cd native
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test --workspace
```

All three jobs run automatically in `.github/workflows/ci.yml`.

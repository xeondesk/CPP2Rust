# CPP2Rust Safety & Semantics Contract

This document defines the exact guarantees—and explicit non-guarantees—of CPP2Rust across its three conversion modes and two execution engines (`native/` Rust/Clang CLI and the `src/compiler/` browser editor preview).

## 1. Conversion Modes

| Mode | Unsupported Constructs | Raw Pointers & `unsafe` | Local Escape / Dangling Ref | Skipped Parser Tokens | Output Generation |
| --- | --- | --- | --- | --- | --- |
| **`strict`** | Blocked (`FAILED`) | Blocked (`FAILED`) | Blocked (`FAILED` in native analyzer) | Blocked (`FAILED`) | **No Rust files emitted** on any violation |
| **`safe`** | Flagged (`WARNING` / `unimplemented!`) | Converted to `Option<&T>` / `Option<&mut T>` where modeled; flagged otherwise | Flagged diagnostic | Flagged (`WARNING`) | Emits Rust with explicit warnings |
| **`compat`** | Flagged (`WARNING`) | Emits scoped `unsafe { ... }` with `// SAFETY:` comments and structured `unsafeAudit` entries | Flagged diagnostic | Flagged (`WARNING`) | Emits Rust with explicit unsafe audit |

## 2. Guarantees

- **Deterministic & AI-Free**: Identical inputs and options produce byte-identical outputs using deterministic compiler rules only. Zero LLM, ML, or cloud inference calls are used.
- **No Silent Success on Skipped Input**: Both engines record parser recoveries/skipped tokens and block output in `strict` mode whenever any token is skipped or any unsupported construct appears.
- **Structured Unsafe Audit**: Every `unsafe` block emitted in `compat` mode is logged with file, line, column, construct kind, and rationale.
- **Honest Differential Verdicts**: Differential runs report `"Equivalent for supplied test inputs"` (with configurable `stderr` policy: `strict` or `ignore`). They never claim universal or formal equivalence.
- **Fail-Closed Native Codegen**: In `native/crates/cpp2rust-cli`, `ConversionMode::Strict` refuses to emit Cargo artifacts if `module.unsupported`, `ownership.raw_pointer_symbols`, or `ownership.escape_findings` is non-empty.

## 3. Explicit Non-Guarantees

CPP2Rust does **not** formally prove:

- Arbitrary C++ aliasing, pointer provenance, or iterator invalidation freedom.
- Absence of undefined behavior (UB) in the original C++ program (e.g., signed integer overflow, strict aliasing violations, uninitialized reads).
- Complete lifetime inference across multi-function call graphs or heap-allocated cyclic graphs (native escape analysis currently covers direct local `&x`, `&x.field`, and single-hop local pointer/reference aliases within a function).
- Thread-safety / data-race freedom of translated concurrent C++ programs beyond Rust's standard `Send`/`Sync` compile-time checks.
- Equivalence of `continue` semantics when lowering non-canonical C++ `for` loops to `while` in `safe`/`compat` modes (the native analyzer now flags these as `LOOP_CONTINUE` with source spans and **blocks** them in `strict` mode so step updates cannot be silently skipped).

## 4. Engine Separation

- **`src/compiler/` (browser preview)**: Experimental pure-TypeScript preview parser and transpiler running in a Web Worker for instant interactive inspection. Not a replacement for Clang LibTooling.
- **`native/` (offline CLI)**: Canonical Rust Cargo workspace consuming versioned `clang_ast_v1.schema.json` documents emitted by `clang_bridge`. Build and test locally or in CI with `rustc`/`cargo` and LLVM/Clang headers.

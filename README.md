# CPP2Rust

Deterministic, **100% AI-free** C++ to Rust transpiler workbench and checked-in native Rust/Clang compiler workspace.

## Architecture (Single Source of Truth)

| Directory | Purpose |
| --- | --- |
| `native/` | Canonical offline Rust Cargo workspace (`cpp2rust-cli`), versioned Clang AST v1.0 JSON schema (`schemas/clang_ast_v1.schema.json`), and C++17 Clang LibTooling bridge (`clang_bridge/`). |
| `src/compiler/` | **Experimental browser editor preview** (schema v1.0). Lets engineers inspect IR, diagnostics, ownership mappings, and strict-mode gates live in the browser. |
| `server.ts` | Express API serving live toolchain probing, dynamic `package.json` AI-dependency auditing, the checked-in `native/` workspace explorer/tarball, and an **opt-in, disabled-by-default** differential verifier. |
| `tests/fixtures/` | Golden C++ → Rust snapshot fixtures. |
| `.github/workflows/ci.yml` | CI pipelines for TypeScript (`lint`, `test`, `build`), Rust (`fmt`, `clippy`, `test`), and the Clang LibTooling bridge CMake build. |

## Quick Start (Workbench)

```bash
npm install
npm test
npm run lint
npm run build
npm run dev
```

The server listens on `http://localhost:3000`. Differential code execution (`POST /api/verify/differential`) is **disabled by default** (`HTTP 403`). See `SECURITY.md` before opting in locally.

## Quick Start (Native Rust CLI & Clang Bridge)

Requires local `rustc`/`cargo` (1.85+), `rustfmt`, `cmake`, and LLVM/Clang development headers:

```bash
cd native
./scripts/install.sh
```

## AI-Free Verification

No AI SDKs, LLM APIs, or cloud inference services are listed in `package.json` or `native/Cargo.toml`. `GET /api/toolchain` computes `aiDependencies` and `aiPackagesFound` dynamically from the live `package.json` manifest on every request.

## Honesty & Supported Scope

- See `SAFETY_CONTRACT.md` for exact `strict`, `safe`, and `compat` mode guarantees and explicit non-guarantees.
- Strict Mode fails closed on **any** error, unsupported feature, raw pointer, local escape (native analyzer), or skipped parser token.
- Differential equivalence verdicts state **"Equivalent for supplied test inputs"** — never formal whole-program equivalence.
- Native Rust and Clang LibTooling builds run locally or in GitHub Actions CI when `rustc`/`cargo`/`clang++` are installed.

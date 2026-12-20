# Security Policy

## Threat Model & Execution Boundary

CPP2Rust's Express backend (`server.ts`) exposes `POST /api/verify/differential`, which compiles and executes submitted C++ and Rust source code when enabled. Because standard Node.js timeouts and buffer caps are **not** an OS-level sandbox:

1. **Disabled by default:** Differential execution returns HTTP `403` (`EXECUTION_DISABLED`) unless `CPP2RUST_ENABLE_DIFFERENTIAL=true` is explicitly set in the server environment.
2. **Optional Bearer token authentication:** Set `CPP2RUST_VERIFY_TOKEN` on any shared workstation or CI runner. Requests must send `Authorization: Bearer <token>`, compared with `crypto.timingSafeEqual`.
3. **Layered resource protections:**
   - Per-IP fixed-window rate limit (10 requests / 60s).
   - Bounded concurrency semaphore (max 2 active verification jobs).
   - Strict upload limits: max 20 files, 100 KB per file, 256 KB total project payload, 8 KB stdin.
   - Strict path normalization, traversal rejection, duplicate-path rejection, and source/manifest extension allowlist.
   - Detached process-group termination (`SIGKILL` to `-pid`) on timeout and empty child environment (`env: {}`).
4. **Workspace read confinement:** `GET /api/rust-workspace/file` resolves paths strictly within `native/` using `path.resolve` + trailing `path.sep` checks.
5. **No raw HTML injection:** All syntax highlighting renders pure React token spans (`HighlightedCode.tsx`) without `dangerouslySetInnerHTML`.

## Local Opt-In (Trusted Workstations Only)

```bash
CPP2RUST_ENABLE_DIFFERENTIAL=true CPP2RUST_VERIFY_TOKEN=<strong-random-token> npm run dev
```

Never enable `CPP2RUST_ENABLE_DIFFERENTIAL=true` on a public, unauthenticated host without placing the process inside an isolated rootless container/VM with strict CPU, memory, PID, filesystem, and network limits.

## Reporting Issues

Please report security concerns privately to the repository maintainers before disclosing details publicly. Do not include secrets or executable exploit payloads in public issue trackers.

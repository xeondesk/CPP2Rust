#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "[1/3] Checking Rust toolchain..."
command -v cargo >/dev/null || { echo "Install Rust via https://rustup.rs"; exit 1; }
command -v rustfmt >/dev/null || { echo "Run: rustup component add rustfmt"; exit 1; }

echo "[2/3] Building cpp2rust-cli..."
cargo build --manifest-path "$ROOT_DIR/Cargo.toml" --release
cargo test --manifest-path "$ROOT_DIR/Cargo.toml"

if command -v cmake >/dev/null && command -v clang++ >/dev/null; then
  echo "[3/3] Building clang_bridge AST extractor..."
  cmake -S "$ROOT_DIR/clang_bridge" -B "$ROOT_DIR/clang_bridge/build" -DCMAKE_BUILD_TYPE=Release
  cmake --build "$ROOT_DIR/clang_bridge/build" -j
else
  echo "[3/3] Skipping clang_bridge (cmake or clang++ not found on PATH)."
fi

echo "Done. Run: $ROOT_DIR/target/release/cpp2rust --help"

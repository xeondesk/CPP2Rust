import type { TargetSpec, TargetTriple } from './types';

export const TARGET_SPECS: Record<TargetTriple, TargetSpec> = {
  'x86_64-unknown-linux-gnu': {
    triple: 'x86_64-unknown-linux-gnu',
    label: 'Linux x86_64 (LP64)',
    dataModel: 'LP64',
    pointerBits: 64,
    charSigned: true,
    shortBits: 16,
    intBits: 32,
    longBits: 64,
    longLongBits: 64,
    wcharBits: 32,
    sizeType: 'usize',
    ptrDiffType: 'isize',
  },
  'x86_64-pc-windows-msvc': {
    triple: 'x86_64-pc-windows-msvc',
    label: 'Windows x86_64 MSVC (LLP64)',
    dataModel: 'LLP64',
    pointerBits: 64,
    charSigned: true,
    shortBits: 16,
    intBits: 32,
    longBits: 32,
    longLongBits: 64,
    wcharBits: 16,
    sizeType: 'usize',
    ptrDiffType: 'isize',
  },
  'aarch64-apple-darwin': {
    triple: 'aarch64-apple-darwin',
    label: 'macOS ARM64 (LP64)',
    dataModel: 'LP64',
    pointerBits: 64,
    charSigned: true,
    shortBits: 16,
    intBits: 32,
    longBits: 64,
    longLongBits: 64,
    wcharBits: 32,
    sizeType: 'usize',
    ptrDiffType: 'isize',
  },
  'wasm32-unknown-unknown': {
    triple: 'wasm32-unknown-unknown',
    label: 'WebAssembly 32-bit (ILP32)',
    dataModel: 'ILP32',
    pointerBits: 32,
    charSigned: true,
    shortBits: 16,
    intBits: 32,
    longBits: 32,
    longLongBits: 64,
    wcharBits: 32,
    sizeType: 'usize',
    ptrDiffType: 'isize',
  },
};

export function getTargetSpec(triple: TargetTriple): TargetSpec {
  return TARGET_SPECS[triple] ?? TARGET_SPECS['x86_64-unknown-linux-gnu'];
}

export function rustIntForBits(bits: number, unsigned: boolean): string {
  const prefix = unsigned ? 'u' : 'i';
  if (bits === 8 || bits === 16 || bits === 32 || bits === 64 || bits === 128) {
    return `${prefix}${bits}`;
  }
  return unsigned ? 'u32' : 'i32';
}

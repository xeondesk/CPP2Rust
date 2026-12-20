import assert from 'node:assert/strict';
import test from 'node:test';
import { detectLanguage, highlightCode } from './syntaxHighlight';

test('detectLanguage maps compiler workspace extensions accurately', () => {
  assert.equal(detectLanguage('src/main.rs'), 'rust');
  assert.equal(detectLanguage('include/geometry.hpp'), 'cpp');
  assert.equal(detectLanguage('main.cpp'), 'cpp');
  assert.equal(detectLanguage('Cargo.toml'), 'toml');
  assert.equal(detectLanguage('conversion-report.json'), 'json');
  assert.equal(detectLanguage('CMakeLists.txt'), 'cmake');
  assert.equal(detectLanguage('scripts/install.sh'), 'bash');
  assert.equal(detectLanguage('README.md'), 'markdown');
});

test('highlightCode preserves exact source text round-trip for C++ and Rust', () => {
  const cpp = `#include <iostream>\nint main() {\n    std::cout << "Hello" << std::endl;\n    return 0;\n}`;
  const cppTokens = highlightCode(cpp, 'cpp');
  assert.equal(cppTokens.map((t) => t.text).join(''), cpp);
  assert.ok(cppTokens.some((t) => t.kind === 'preprocessor' && t.text.includes('#include')));
  assert.ok(cppTokens.some((t) => t.kind === 'string' && t.text === '<iostream>'));
  assert.ok(cppTokens.some((t) => t.kind === 'type' && t.text === 'int'));
  assert.ok(cppTokens.some((t) => t.kind === 'keyword' && t.text === 'return'));

  const rust = `#[derive(Debug)]\npub fn main() {\n    println!("Count: {}", 42_i32);\n}`;
  const rsTokens = highlightCode(rust, 'rust');
  assert.equal(rsTokens.map((t) => t.text).join(''), rust);
  assert.ok(rsTokens.some((t) => t.kind === 'attribute' && t.text === '#[derive(Debug)]'));
  assert.ok(rsTokens.some((t) => t.kind === 'macro' && t.text === 'println!'));
  assert.ok(rsTokens.some((t) => t.kind === 'number' && t.text === '42_i32'));
});

test('highlightCode tokenizes TOML sections, keys, and JSON keys accurately', () => {
  const toml = `[package]\nname = "cpp2rust"\nedition = "2024"\n`;
  const tomlTokens = highlightCode(toml, 'toml');
  assert.equal(tomlTokens.map((t) => t.text).join(''), toml);
  assert.ok(tomlTokens.some((t) => t.kind === 'keyword' && t.text === '[package]'));
  assert.ok(tomlTokens.some((t) => t.kind === 'key' && t.text.trim() === 'name'));

  const json = `{"mode": "strict", "errors": 3, "aiUsed": false}`;
  const jsonTokens = highlightCode(json, 'json');
  assert.equal(jsonTokens.map((t) => t.text).join(''), json);
  assert.ok(jsonTokens.some((t) => t.kind === 'key' && t.text === '"mode"'));
  assert.ok(jsonTokens.some((t) => t.kind === 'number' && t.text === '3'));
  assert.ok(jsonTokens.some((t) => t.kind === 'keyword' && t.text === 'false'));
});

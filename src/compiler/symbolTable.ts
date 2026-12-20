import type { IrModule } from './ir';
import type { Diagnostic } from './types';

export interface SymbolEntry {
  name: string;
  kind: 'function' | 'class' | 'enum' | 'var' | 'typedef' | 'namespace';
  rustName: string;
  signature?: string;
  scope: string;
}

export interface SymbolTable {
  symbols: SymbolEntry[];
  overloadCount: number;
  classMap: Map<string, string>;
}

/**
 * Resolves symbols across module scopes and assigns deterministic Rust names
 * for overloaded C++ functions (e.g., foo, foo_i32, foo_f64).
 */
export function resolveSymbols(mod: IrModule): { table: SymbolTable; diagnostics: Diagnostic[] } {
  const symbols: SymbolEntry[] = [];
  const diagnostics: Diagnostic[] = [];
  const classMap = new Map<string, string>();
  let overloadCount = 0;

  function shortTypeTag(raw: string): string {
    return raw
      .replace(/const\s+/g, '')
      .replace(/std::/g, '')
      .replace(/[^A-Za-z0-9]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .toLowerCase() || 'arg';
  }

  function visit(m: IrModule, scopePath: string) {
    // Disambiguate overloaded functions deterministically
    const fnGroups = new Map<string, typeof m.functions>();
    for (const fn of m.functions) {
      const list = fnGroups.get(fn.name) ?? [];
      list.push(fn);
      fnGroups.set(fn.name, list);
    }

    for (const [name, list] of fnGroups.entries()) {
      if (list.length > 1) {
        overloadCount += list.length - 1;
        list.forEach((fn, idx) => {
          const suffix = fn.params.map((p) => shortTypeTag(p.type.cppRaw)).join('_') || `v${idx}`;
          fn.rustName = idx === 0 && name === 'main' ? 'main' : `${name}_${suffix}`;
          diagnostics.push({
            id: `sym-overload-${fn.id}`,
            code: 'SYM001',
            severity: 'info',
            stage: 'Symbol Resolution',
            message: `Overloaded function "${name}" deterministically renamed to "${fn.rustName}" in Rust.`,
            span: fn.span,
            hint: 'Rust does not support ad-hoc function overloading; parameter-type suffixes preserve each overload.',
          });
        });
      }
    }

    for (const fn of m.functions) {
      symbols.push({
        name: fn.name,
        kind: 'function',
        rustName: fn.rustName,
        signature: `${fn.returnType.cppRaw} (${fn.params.map((p) => p.type.cppRaw).join(', ')})`,
        scope: scopePath,
      });
    }

    for (const cls of m.classes) {
      classMap.set(cls.name, scopePath ? `${scopePath}::${cls.name}` : cls.name);
      symbols.push({
        name: cls.name,
        kind: 'class',
        rustName: cls.name,
        scope: scopePath,
      });
    }

    for (const en of m.enums) {
      symbols.push({
        name: en.name,
        kind: 'enum',
        rustName: en.name,
        scope: scopePath,
      });
    }

    for (const g of m.globals) {
      symbols.push({
        name: g.name,
        kind: 'var',
        rustName: g.name.toUpperCase(),
        scope: scopePath,
      });
    }

    for (const ta of m.typeAliases) {
      symbols.push({
        name: ta.alias,
        kind: 'typedef',
        rustName: ta.alias,
        scope: scopePath,
      });
    }

    for (const sub of m.submodules) {
      symbols.push({
        name: sub.name,
        kind: 'namespace',
        rustName: sub.name.toLowerCase(),
        scope: scopePath,
      });
      visit(sub, scopePath ? `${scopePath}::${sub.name}` : sub.name);
    }
  }

  visit(mod, '');

  return {
    table: { symbols, overloadCount, classMap },
    diagnostics,
  };
}

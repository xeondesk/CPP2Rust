import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FEATURE_SUPPORT_MATRIX, STDLIB_MAPPINGS, type StdlibMappingEntry } from '../compiler/stdlibMappings';

const CATEGORIES: ('All' | StdlibMappingEntry['category'])[] = [
  'All',
  'Containers',
  'Strings',
  'Smart Pointers',
  'Utilities',
  'Algorithms',
  'I/O',
  'Concurrency',
];

export function LibraryMapView() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'All' | StdlibMappingEntry['category']>('All');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return STDLIB_MAPPINGS.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.cppSymbol.toLowerCase().includes(q) ||
        item.rustEquivalent.toLowerCase().includes(q) ||
        item.semanticDifferences.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Standard Library Mapping &amp; Support Matrix
        </h1>
        <p className="text-sm text-slate-600 mt-1 max-w-2xl">
          Deterministic, versioned translation rules documenting required imports, type constraints, and semantic differences between C++ and Rust.
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
          {CATEGORIES.map((c) => {
            const active = category === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {c}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search standard library mappings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search symbol (e.g. unordered_map)"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#c2410c]/30 focus:border-[#c2410c]"
          />
        </div>
      </div>

      {/* Mapping Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="py-2.5 pl-5 pr-4 font-semibold">C++ Symbol</th>
                <th className="py-2.5 pr-4 font-semibold">Rust Equivalent</th>
                <th className="py-2.5 pr-4 font-semibold">Imports</th>
                <th className="py-2.5 pr-4 font-semibold">Semantic Differences</th>
                <th className="py-2.5 pr-4 font-semibold">Versions</th>
                <th className="py-2.5 pr-5 font-semibold">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No mappings match "{query}".
                  </td>
                </tr>
              ) : (
                filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 pl-5 pr-4 font-mono font-medium text-slate-900 whitespace-nowrap">{m.cppSymbol}</td>
                    <td className="py-3 pr-4 font-mono text-[#c2410c] font-medium whitespace-nowrap">{m.rustEquivalent}</td>
                    <td className="py-3 pr-4 font-mono text-slate-500 whitespace-nowrap">{m.requiredImports.join(', ')}</td>
                    <td className="py-3 pr-4 text-slate-700 leading-relaxed max-w-md">{m.semanticDifferences}</td>
                    <td className="py-3 pr-4 text-slate-500 whitespace-nowrap">{m.cppVersions}</td>
                    <td className="py-3 pr-5 font-medium text-slate-800 whitespace-nowrap">{m.confidence}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Feature Support Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Honest feature support matrix</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="py-2.5 pl-5 pr-4 font-semibold">Category</th>
                <th className="py-2.5 pr-4 font-semibold">Feature</th>
                <th className="py-2.5 pr-4 font-semibold">Support Status</th>
                <th className="py-2.5 pr-4 font-semibold">Standards</th>
                <th className="py-2.5 pr-4 font-semibold">Fixture</th>
                <th className="py-2.5 pr-5 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {FEATURE_SUPPORT_MATRIX.map((r) => (
                <tr key={r.feature} className="hover:bg-slate-50/70">
                  <td className="py-3 pl-5 pr-4 text-slate-500 whitespace-nowrap">{r.category}</td>
                  <td className="py-3 pr-4 font-medium text-slate-900">{r.feature}</td>
                  <td
                    className={`py-3 pr-4 font-semibold whitespace-nowrap ${
                      r.status === 'Fully supported'
                        ? 'text-emerald-700'
                        : r.status === 'Unsupported'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {r.status}
                  </td>
                  <td className="py-3 pr-4 text-slate-500 whitespace-nowrap">{r.cppVersions}</td>
                  <td className="py-3 pr-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {r.testFixture ?? '—'}
                  </td>
                  <td className="py-3 pr-5 text-slate-600">{r.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

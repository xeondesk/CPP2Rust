import { useMemo } from 'react';
import {
  detectLanguage,
  highlightCode,
  TOKEN_CLASSES,
  type HighlightLanguage,
} from '../utils/syntaxHighlight';

interface HighlightedCodeProps {
  code: string;
  fileName?: string;
  language?: HighlightLanguage;
  className?: string;
}

export function HighlightedCode({
  code,
  fileName = '',
  language,
  className = '',
}: HighlightedCodeProps) {
  const lang = language ?? detectLanguage(fileName);
  const tokens = useMemo(() => highlightCode(code, lang), [code, lang]);

  return (
    <code className={className} data-language={lang}>
      {tokens.map((tok, idx) =>
        tok.kind === 'plain' ? (
          tok.text
        ) : (
          <span key={idx} className={TOKEN_CLASSES[tok.kind]}>
            {tok.text}
          </span>
        )
      )}
    </code>
  );
}

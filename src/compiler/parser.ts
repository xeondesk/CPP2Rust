import type {
  CppBaseSpec,
  CppBlockStmt,
  CppCatchClause,
  CppClassDecl,
  CppDecl,
  CppEnumDecl,
  CppEnumVariant,
  CppExpr,
  CppFieldDecl,
  CppFunctionDecl,
  CppInitItem,
  CppParam,
  CppStmt,
  CppSwitchCase,
  CppTemplateParam,
  CppTranslationUnit,
  CppTypeRef,
  CppVarDecl,
} from './ast';
import type { Diagnostic, ParseRecoveryRecord, SourceSpan, Token } from './types';

const TYPE_KEYWORDS = new Set([
  'void', 'bool', 'char', 'char8_t', 'char16_t', 'char32_t', 'wchar_t',
  'short', 'int', 'long', 'signed', 'unsigned', 'float', 'double', 'auto',
]);

const MOD_KEYWORDS = new Set([
  'const', 'volatile', 'static', 'inline', 'virtual', 'explicit',
  'constexpr', 'consteval', 'thread_local', 'extern', 'mutable',
]);

export class CppParser {
  private tokens: Token[];
  private pos = 0;
  public diagnostics: Diagnostic[] = [];
  public recoveries: ParseRecoveryRecord[] = [];
  private file: string;

  constructor(tokens: Token[], file: string) {
    this.tokens = tokens;
    this.file = file;
  }

  private recordRecovery(token: string, reason: string, span: SourceSpan) {
    this.recoveries.push({
      file: this.file,
      token,
      reason,
      span,
    });
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private advance(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return t;
  }

  private match(text: string): boolean {
    if (this.peek().text === text) {
      this.advance();
      return true;
    }
    return false;
  }

  private expect(text: string, ctx: string): Token {
    if (this.peek().text === text) return this.advance();
    const t = this.peek();
    this.addDiag('PARSE001', 'warning', `Expected "${text}" in ${ctx}, found "${t.text || 'EOF'}".`, t.span);
    return t;
  }

  private addDiag(code: string, severity: 'error' | 'warning' | 'info', message: string, span: SourceSpan, feature?: string) {
    this.diagnostics.push({
      id: `parse-${this.file}-${span.line}-${span.column}-${this.diagnostics.length}`,
      code,
      severity,
      stage: 'Parser',
      message,
      span,
      feature,
    });
  }

  private atEnd(): boolean {
    return this.peek().kind === 'eof';
  }

  public parseTranslationUnit(): CppTranslationUnit {
    const decls: CppDecl[] = [];
    while (!this.atEnd()) {
      const before = this.pos;
      if (this.match(';')) continue;
      const d = this.parseTopLevelDecl();
      if (d) decls.push(d);
      if (this.pos === before && !this.atEnd()) {
        const bad = this.advance();
        const reason = `Skipped unexpected token "${bad.text}" at top level.`;
        this.recordRecovery(bad.text, reason, bad.span);
        this.addDiag('PARSE002', 'warning', reason, bad.span);
      }
    }
    return {
      file: this.file,
      decls,
      span: { file: this.file, line: 1, column: 1 },
    };
  }

  private parseTemplateHeader(): CppTemplateParam[] {
    if (!this.match('template')) return [];
    const params: CppTemplateParam[] = [];
    if (!this.match('<')) return params;
    while (!this.atEnd() && this.peek().text !== '>') {
      const t = this.peek();
      if (t.text === 'typename' || t.text === 'class') {
        this.advance();
        const isVariadic = this.match('...');
        const name = this.peek().kind === 'ident' ? this.advance().text : `T${params.length}`;
        if (this.match('=')) this.skipBalancedUntil([',', '>']);
        params.push({ kind: 'type', name, isVariadic });
      } else {
        const typeTok = this.advance().text;
        const name = this.peek().kind === 'ident' ? this.advance().text : `N${params.length}`;
        if (this.match('=')) this.skipBalancedUntil([',', '>']);
        params.push({ kind: 'nontype', name, typeName: typeTok });
      }
      if (!this.match(',')) break;
    }
    this.match('>');
    return params;
  }

  private skipBalancedUntil(stopAt: string[]): string {
    const parts: string[] = [];
    let depthParen = 0;
    let depthBracket = 0;
    let depthBrace = 0;
    let depthAngle = 0;
    while (!this.atEnd()) {
      const t = this.peek();
      if (depthParen === 0 && depthBracket === 0 && depthBrace === 0 && depthAngle === 0 && stopAt.includes(t.text)) {
        break;
      }
      if (t.text === '(') depthParen++;
      else if (t.text === ')') depthParen = Math.max(0, depthParen - 1);
      else if (t.text === '[') depthBracket++;
      else if (t.text === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (t.text === '{') depthBrace++;
      else if (t.text === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (t.text === '<') depthAngle++;
      else if (t.text === '>') depthAngle = Math.max(0, depthAngle - 1);
      parts.push(this.advance().text);
    }
    return parts.join(' ');
  }

  private parseTopLevelDecl(): CppDecl | null {
    const span = this.peek().span;
    // Handle attributes [[...]]
    while (this.peek().text === '[' && this.peek(1).text === '[') {
      this.advance();
      this.advance();
      while (!this.atEnd() && !(this.peek().text === ']' && this.peek(1).text === ']')) this.advance();
      this.match(']');
      this.match(']');
    }

    // Check C++20 concept or requires -> record as unsupported cleanly
    if (this.peek().text === 'static_assert') {
      this.advance();
      this.skipBalancedUntil([';']);
      this.match(';');
      return {
        kind: 'unsupported',
        feature: 'static_assert',
        rawText: 'static_assert(...)',
        reason: 'Compile-time static_assert requires manual verification as a const assertion in Rust.',
        span,
      };
    }

    const templateParams = this.parseTemplateHeader();
    if (this.peek().text === 'concept') {
      this.advance();
      const name = this.peek().kind === 'ident' ? this.advance().text : 'Concept';
      this.skipBalancedUntil([';']);
      this.match(';');
      this.addDiag('PARSE010', 'warning', `C++20 concept "${name}" requires manual trait-bound translation.`, span, 'concepts');
      return {
        kind: 'unsupported',
        feature: 'cpp20_concept',
        rawText: `concept ${name}`,
        reason: 'C++20 concepts are not automatically lowered to Rust trait bounds.',
        span,
      };
    }

    if (this.peek().text === 'namespace') {
      return this.parseNamespace();
    }

    if (this.peek().text === 'using') {
      return this.parseUsing();
    }

    if (this.peek().text === 'typedef') {
      return this.parseTypedef();
    }

    if (this.peek().text === 'enum') {
      return this.parseEnum();
    }

    if (this.peek().text === 'class' || this.peek().text === 'struct' || this.peek().text === 'union') {
      const kw = this.peek().text;
      // Distinguish forward decl / var decl returning struct from class definition
      if (this.looksLikeClassDef()) {
        if (kw === 'union') {
          this.advance();
          const uname = this.peek().kind === 'ident' ? this.advance().text : 'AnonUnion';
          if (this.peek().text === '{') {
            this.advance();
            let d = 1;
            while (!this.atEnd() && d > 0) {
              if (this.peek().text === '{') d++;
              else if (this.peek().text === '}') d--;
              this.advance();
            }
          }
          this.match(';');
          this.addDiag('PARSE011', 'warning', `C++ union "${uname}" requires unsafe field access or tagged enum refactor.`, span, 'union');
          return {
            kind: 'unsupported',
            feature: 'union',
            rawText: `union ${uname}`,
            reason: 'C++ unions have untagged overlapping storage; use Rust enum or unsafe union.',
            span,
          };
        }
        return this.parseClass(templateParams);
      }
    }

    // Collect leading modifiers
    let isStatic = false;
    let isInline = false;
    let isVirtual = false;
    let isConstexpr = false;
    let isThreadLocal = false;
    let isExtern = false;

    while (this.peek().kind === 'keyword' && ['static', 'inline', 'virtual', 'explicit', 'constexpr', 'consteval', 'thread_local', 'extern'].includes(this.peek().text)) {
      const m = this.advance().text;
      if (m === 'static') isStatic = true;
      if (m === 'inline') isInline = true;
      if (m === 'virtual') isVirtual = true;
      if (m === 'constexpr' || m === 'consteval') isConstexpr = true;
      if (m === 'thread_local') isThreadLocal = true;
      if (m === 'extern') isExtern = true;
    }

    // extern "C" { ... }
    if (isExtern && this.peek().kind === 'string') {
      this.advance();
      if (this.match('{')) {
        const inner: CppDecl[] = [];
        while (!this.atEnd() && !this.match('}')) {
          const d = this.parseTopLevelDecl();
          if (d) inner.push(d);
        }
        return { kind: 'namespace', name: 'extern_c', decls: inner, span };
      }
    }

    // Out-of-line destructor ClassName::~ClassName()
    if (this.peek().kind === 'ident' && this.peek(1).text === '::' && this.peek(2).text === '~') {
      const owner = this.advance().text;
      this.advance(); // ::
      this.advance(); // ~
      const name = this.advance().text;
      const params = this.parseParamList();
      const body = this.peek().text === '{' ? this.parseBlock() : (this.match(';'), undefined);
      return {
        kind: 'function',
        name: `~${name}`,
        returnType: this.makeVoidType(span),
        params,
        body,
        templateParams,
        isStatic: false,
        isInline,
        isConst: false,
        isVirtual: false,
        isOverride: false,
        isPureVirtual: false,
        isConstexpr: false,
        isNoexcept: false,
        isConstructor: false,
        isDestructor: true,
        isOperator: false,
        isVariadic: false,
        memberInitList: [],
        ownerClass: owner,
        span,
      };
    }

    const retType = this.parseTypeRef();
    if (!retType) return null;

    // Function or variable name (supports Class::method and operator+)
    let ownerClass: string | undefined;
    let name = '';
    let isOperator = false;

    if (this.peek().kind === 'ident' && this.peek(1).text === '::') {
      ownerClass = this.advance().text;
      this.advance(); // ::
      if (this.peek().text === 'operator') {
        isOperator = true;
        name = this.parseOperatorName();
      } else {
        name = this.peek().kind === 'ident' ? this.advance().text : '';
      }
    } else if (this.peek().text === 'operator') {
      isOperator = true;
      name = this.parseOperatorName();
    } else if (this.peek().kind === 'ident') {
      name = this.advance().text;
    } else if (this.peek().text === '(' && ownerClass === undefined && templateParams.length === 0) {
      // Constructor out-of-line: Class::Class(...)
      name = retType.base;
    }

    if (this.peek().text === '(') {
      const { params, isVariadic } = this.parseParamListWithVariadic();
      let isConst = false;
      let isOverride = false;
      let isNoexcept = false;
      let isPureVirtual = false;
      let actualRetType = retType;

      while (true) {
        if (this.match('const')) isConst = true;
        else if (this.match('override')) isOverride = true;
        else if (this.match('final')) continue;
        else if (this.match('noexcept')) {
          isNoexcept = true;
          if (this.peek().text === '(') {
            this.advance();
            this.skipBalancedUntil([')']);
            this.match(')');
          }
        } else break;
      }

      // Trailing return type -> T
      if (this.match('->')) {
        const trailing = this.parseTypeRef();
        if (trailing) actualRetType = trailing;
      }

      let memberInitList: CppInitItem[] = [];
      if (this.match(':')) {
        memberInitList = this.parseMemberInitList();
      }

      if (this.match('=')) {
        if (this.peek().text === '0') {
          this.advance();
          isPureVirtual = true;
        } else if (this.peek().text === 'default' || this.peek().text === 'delete') {
          this.advance();
        }
        this.match(';');
        return {
          kind: 'function',
          name: name || 'anon',
          returnType: actualRetType,
          params,
          body: undefined,
          templateParams,
          isStatic,
          isInline,
          isConst,
          isVirtual,
          isOverride,
          isPureVirtual,
          isConstexpr,
          isNoexcept,
          isConstructor: false,
          isDestructor: false,
          isOperator,
          isVariadic,
          memberInitList,
          ownerClass,
          span,
        };
      }

      const body = this.peek().text === '{' ? this.parseBlock() : (this.match(';'), undefined);
      return {
        kind: 'function',
        name: name || 'anon',
        returnType: actualRetType,
        params,
        body,
        templateParams,
        isStatic,
        isInline,
        isConst,
        isVirtual,
        isOverride,
        isPureVirtual,
        isConstexpr,
        isNoexcept,
        isConstructor: false,
        isDestructor: false,
        isOperator,
        isVariadic,
        memberInitList,
        ownerClass,
        span,
      };
    }

    // Variable / global declaration
    let arraySize: string | undefined;
    if (this.match('[')) {
      arraySize = this.skipBalancedUntil([']']);
      this.match(']');
    }
    let init: CppExpr | undefined;
    if (this.match('=')) {
      init = this.parseExpr();
    } else if (this.peek().text === '{') {
      init = this.parseInitListExpr();
    }
    this.match(';');
    if (arraySize) retType.arraySize = arraySize;
    return {
      kind: 'var',
      name: name || 'unnamed',
      type: retType,
      init,
      isStatic,
      isConstexpr,
      isThreadLocal,
      span,
    };
  }

  private looksLikeClassDef(): boolean {
    let offset = 1;
    if (this.peek(offset).kind === 'ident') offset++;
    if (this.peek(offset).text === 'final') offset++;
    if (this.peek(offset).text === ':' || this.peek(offset).text === '{' || this.peek(offset).text === ';') {
      return true;
    }
    return false;
  }

  private parseNamespace(): CppDecl {
    const span = this.advance().span; // namespace
    let name = 'anon';
    if (this.peek().kind === 'ident') {
      name = this.advance().text;
      while (this.match('::') && this.peek().kind === 'ident') {
        name += `::${this.advance().text}`;
      }
    }
    this.expect('{', `namespace ${name}`);
    const decls: CppDecl[] = [];
    while (!this.atEnd() && this.peek().text !== '}') {
      const before = this.pos;
      const d = this.parseTopLevelDecl();
      if (d) decls.push(d);
      if (this.pos === before && !this.atEnd()) {
        const bad = this.advance();
        const reason = `Skipped unexpected token "${bad.text}" inside namespace ${name}.`;
        this.recordRecovery(bad.text, reason, bad.span);
        this.addDiag('PARSE003', 'warning', reason, bad.span);
      }
    }
    this.expect('}', `namespace ${name}`);
    return { kind: 'namespace', name, decls, span };
  }

  private parseUsing(): CppDecl {
    const span = this.advance().span; // using
    if (this.match('namespace')) {
      const parts: string[] = [];
      while (!this.atEnd() && this.peek().text !== ';') {
        parts.push(this.advance().text);
      }
      this.match(';');
      return { kind: 'using', isNamespaceDirective: true, target: parts.join(''), span };
    }
    const alias = this.peek().kind === 'ident' ? this.advance().text : undefined;
    if (this.match('=')) {
      const parts: string[] = [];
      while (!this.atEnd() && this.peek().text !== ';') parts.push(this.advance().text);
      this.match(';');
      return { kind: 'using', isNamespaceDirective: false, alias, target: parts.join(' '), span };
    }
    while (!this.atEnd() && this.peek().text !== ';') this.advance();
    this.match(';');
    return { kind: 'using', isNamespaceDirective: false, alias, target: alias ?? '', span };
  }

  private parseTypedef(): CppDecl {
    const span = this.advance().span; // typedef
    const targetType = this.parseTypeRef() ?? this.makeVoidType(span);
    const alias = this.peek().kind === 'ident' ? this.advance().text : 'Alias';
    this.skipBalancedUntil([';']);
    this.match(';');
    return { kind: 'typedef', alias, targetType, span };
  }

  private parseEnum(): CppDecl {
    const span = this.advance().span; // enum
    const isScoped = this.match('class') || this.match('struct');
    const name = this.peek().kind === 'ident' ? this.advance().text : 'AnonEnum';
    let underlyingType: string | undefined;
    if (this.match(':')) {
      underlyingType = this.parseTypeRef()?.raw;
    }
    const variants: CppEnumVariant[] = [];
    if (this.match('{')) {
      while (!this.atEnd() && this.peek().text !== '}') {
        const vs = this.peek().span;
        if (this.peek().kind !== 'ident') {
          this.advance();
          continue;
        }
        const vname = this.advance().text;
        let value: CppExpr | undefined;
        if (this.match('=')) value = this.parseAssignExpr();
        variants.push({ name: vname, value, span: vs });
        if (!this.match(',')) break;
      }
      this.match('}');
    }
    this.match(';');
    return { kind: 'enum', name, isScoped, underlyingType, variants, span } as CppEnumDecl;
  }

  private parseClass(templateParams: CppTemplateParam[]): CppClassDecl {
    const kwTok = this.advance();
    const kind = kwTok.text === 'class' ? 'class' : 'struct';
    const name = this.peek().kind === 'ident' ? this.advance().text : 'AnonStruct';
    this.match('final');

    const bases: CppBaseSpec[] = [];
    if (this.match(':')) {
      while (!this.atEnd() && this.peek().text !== '{') {
        let access: 'public' | 'private' | 'protected' = kind === 'class' ? 'private' : 'public';
        let isVirtual = false;
        while (['public', 'private', 'protected', 'virtual'].includes(this.peek().text)) {
          const t = this.advance().text;
          if (t === 'virtual') isVirtual = true;
          else access = t as 'public' | 'private' | 'protected';
        }
        let bname = this.peek().text;
        if (this.peek().kind === 'ident') {
          bname = this.advance().text;
          while (this.match('::') && this.peek().kind === 'ident') {
            bname += `::${this.advance().text}`;
          }
          if (this.peek().text === '<') {
            this.advance();
            const ta = this.skipBalancedUntil(['>']);
            this.match('>');
            bname += `<${ta}>`;
          }
        }
        bases.push({ access, name: bname, isVirtual });
        if (!this.match(',')) break;
      }
    }

    const fields: CppFieldDecl[] = [];
    const methods: CppFunctionDecl[] = [];
    const friends: string[] = [];
    let hasVirtual = false;
    let isAbstract = false;

    if (this.match('{')) {
      let curAccess: 'public' | 'private' | 'protected' = kind === 'class' ? 'private' : 'public';
      while (!this.atEnd() && this.peek().text !== '}') {
        const before = this.pos;
        if (this.match(';')) continue;
        if ((this.peek().text === 'public' || this.peek().text === 'private' || this.peek().text === 'protected') && this.peek(1).text === ':') {
          curAccess = this.advance().text as 'public' | 'private' | 'protected';
          this.advance(); // :
          continue;
        }
        if (this.match('friend')) {
          friends.push(this.skipBalancedUntil([';']));
          this.match(';');
          continue;
        }

        const mSpan = this.peek().span;
        const mTemplates = this.parseTemplateHeader();

        // Destructor
        if (this.peek().text === 'virtual' && this.peek(1).text === '~') {
          this.advance();
          hasVirtual = true;
        }
        if (this.match('~')) {
          const dname = this.peek().kind === 'ident' ? this.advance().text : name;
          const params = this.parseParamList();
          let isDefault = false;
          if (this.match('=')) {
            this.advance();
            isDefault = true;
            this.match(';');
          }
          const body = !isDefault && this.peek().text === '{' ? this.parseBlock() : (this.match(';'), undefined);
          methods.push({
            kind: 'function',
            name: `~${dname}`,
            returnType: this.makeVoidType(mSpan),
            params,
            body,
            templateParams: mTemplates,
            isStatic: false,
            isInline: false,
            isConst: false,
            isVirtual: hasVirtual,
            isOverride: false,
            isPureVirtual: false,
            isConstexpr: false,
            isNoexcept: false,
            isConstructor: false,
            isDestructor: true,
            isOperator: false,
            isVariadic: false,
            memberInitList: [],
            access: curAccess,
            ownerClass: name,
            span: mSpan,
          });
          continue;
        }

        // Member modifiers
        let isStatic = false;
        let isInline = false;
        let isVirtual = false;
        let isConstexpr = false;
        while (['static', 'inline', 'virtual', 'explicit', 'constexpr'].includes(this.peek().text)) {
          const m = this.advance().text;
          if (m === 'static') isStatic = true;
          if (m === 'inline') isInline = true;
          if (m === 'virtual') { isVirtual = true; hasVirtual = true; }
          if (m === 'constexpr') isConstexpr = true;
        }

        // Constructor: ClassName(...)
        if (this.peek().text === name && this.peek(1).text === '(') {
          this.advance();
          const params = this.parseParamList();
          let memberInitList: CppInitItem[] = [];
          if (this.match(':')) memberInitList = this.parseMemberInitList();
          let body: CppBlockStmt | undefined;
          if (this.match('=')) {
            this.advance();
            this.match(';');
          } else if (this.peek().text === '{') {
            body = this.parseBlock();
          } else {
            this.match(';');
          }
          methods.push({
            kind: 'function',
            name,
            returnType: {
              raw: name, base: name, isConst: false, isVolatile: false,
              isUnsigned: false, isSigned: false, pointerDepth: 0, isRef: false, isRvalueRef: false,
              templateArgs: [], span: mSpan,
            },
            params,
            body,
            templateParams: mTemplates,
            isStatic: false,
            isInline,
            isConst: false,
            isVirtual: false,
            isOverride: false,
            isPureVirtual: false,
            isConstexpr,
            isNoexcept: false,
            isConstructor: true,
            isDestructor: false,
            isOperator: false,
            isVariadic: false,
            memberInitList,
            access: curAccess,
            ownerClass: name,
            span: mSpan,
          });
          continue;
        }

        const ftype = this.parseTypeRef();
        if (!ftype) {
          this.advance();
          continue;
        }

        let isOperator = false;
        let mname = '';
        if (this.peek().text === 'operator') {
          isOperator = true;
          mname = this.parseOperatorName();
        } else if (this.peek().kind === 'ident') {
          mname = this.advance().text;
        }

        if (this.peek().text === '(') {
          const { params, isVariadic } = this.parseParamListWithVariadic();
          let isConst = false;
          let isOverride = false;
          let isNoexcept = false;
          let isPureVirtual = false;
          while (true) {
            if (this.match('const')) isConst = true;
            else if (this.match('override')) isOverride = true;
            else if (this.match('final')) continue;
            else if (this.match('noexcept')) isNoexcept = true;
            else break;
          }
          if (this.match('=')) {
            if (this.peek().text === '0') {
              this.advance();
              isPureVirtual = true;
              isAbstract = true;
            } else {
              this.advance();
            }
            this.match(';');
            methods.push({
              kind: 'function',
              name: mname,
              returnType: ftype,
              params,
              body: undefined,
              templateParams: mTemplates,
              isStatic,
              isInline,
              isConst,
              isVirtual,
              isOverride,
              isPureVirtual,
              isConstexpr,
              isNoexcept,
              isConstructor: false,
              isDestructor: false,
              isOperator,
              isVariadic,
              memberInitList: [],
              access: curAccess,
              ownerClass: name,
              span: mSpan,
            });
          } else {
            const body = this.peek().text === '{' ? this.parseBlock() : (this.match(';'), undefined);
            methods.push({
              kind: 'function',
              name: mname,
              returnType: ftype,
              params,
              body,
              templateParams: mTemplates,
              isStatic,
              isInline,
              isConst,
              isVirtual,
              isOverride,
              isPureVirtual,
              isConstexpr,
              isNoexcept,
              isConstructor: false,
              isDestructor: false,
              isOperator,
              isVariadic,
              memberInitList: [],
              access: curAccess,
              ownerClass: name,
              span: mSpan,
            });
          }
        } else {
          // One or more comma-separated field declarations
          const fieldNames = [mname || 'field'];
          let init: CppExpr | undefined;
          if (this.match('=')) init = this.parseAssignExpr();
          else if (this.peek().text === '{') init = this.parseInitListExpr();
          fields.push({
            kind: 'field',
            name: fieldNames[0],
            type: ftype,
            init,
            isStatic,
            isConst: ftype.isConst,
            access: curAccess,
            span: mSpan,
          });
          while (this.match(',')) {
            if (this.peek().kind === 'ident') {
              const extra = this.advance().text;
              let extraInit: CppExpr | undefined;
              if (this.match('=')) extraInit = this.parseAssignExpr();
              fields.push({
                kind: 'field',
                name: extra,
                type: ftype,
                init: extraInit,
                isStatic,
                isConst: ftype.isConst,
                access: curAccess,
                span: mSpan,
              });
            }
          }
          this.match(';');
        }

        if (this.pos === before && !this.atEnd()) {
          const bad = this.advance();
          const reason = `Skipped unexpected token "${bad.text}" inside class ${name}.`;
          this.recordRecovery(bad.text, reason, bad.span);
          this.addDiag('PARSE004', 'warning', reason, bad.span);
        }
      }
      this.expect('}', `class ${name}`);
    }
    this.match(';');

    return {
      kind,
      name,
      bases,
      fields,
      methods,
      templateParams,
      hasVirtual,
      isAbstract,
      friends,
      span: kwTok.span,
    };
  }

  private parseOperatorName(): string {
    this.advance(); // operator
    let op = '';
    if (this.peek().text === '(' && this.peek(1).text === ')') {
      this.advance(); this.advance();
      op = '()';
    } else if (this.peek().text === '[' && this.peek(1).text === ']') {
      this.advance(); this.advance();
      op = '[]';
    } else {
      op = this.advance().text;
    }
    return `operator${op}`;
  }

  private parseMemberInitList(): CppInitItem[] {
    const items: CppInitItem[] = [];
    while (!this.atEnd() && this.peek().text !== '{' && this.peek().text !== ';') {
      const name = this.peek().kind === 'ident' ? this.advance().text : '';
      const args: CppExpr[] = [];
      if (this.match('(')) {
        while (!this.atEnd() && this.peek().text !== ')') {
          args.push(this.parseAssignExpr());
          if (!this.match(',')) break;
        }
        this.match(')');
      } else if (this.match('{')) {
        while (!this.atEnd() && this.peek().text !== '}') {
          args.push(this.parseAssignExpr());
          if (!this.match(',')) break;
        }
        this.match('}');
      }
      if (name) items.push({ name, args });
      if (!this.match(',')) break;
    }
    return items;
  }

  private parseParamList(): CppParam[] {
    return this.parseParamListWithVariadic().params;
  }

  private parseParamListWithVariadic(): { params: CppParam[]; isVariadic: boolean } {
    const params: CppParam[] = [];
    let isVariadic = false;
    this.expect('(', 'parameter list');
    if (this.peek().text === 'void' && this.peek(1).text === ')') {
      this.advance();
      this.advance();
      return { params, isVariadic };
    }
    while (!this.atEnd() && this.peek().text !== ')') {
      if (this.match('...')) {
        isVariadic = true;
        break;
      }
      const pSpan = this.peek().span;
      const pType = this.parseTypeRef();
      if (!pType) break;
      let pName = `arg${params.length}`;
      if (this.match('...')) {
        isVariadic = true;
      }
      if (this.peek().kind === 'ident') {
        pName = this.advance().text;
      }
      let defaultValue: CppExpr | undefined;
      if (this.match('=')) {
        defaultValue = this.parseAssignExpr();
      }
      params.push({ name: pName, type: pType, defaultValue, span: pSpan });
      if (!this.match(',')) break;
    }
    this.expect(')', 'parameter list');
    return { params, isVariadic };
  }

  private makeVoidType(span: SourceSpan): CppTypeRef {
    return {
      raw: 'void', base: 'void', isConst: false, isVolatile: false,
      isUnsigned: false, isSigned: false, pointerDepth: 0, isRef: false, isRvalueRef: false,
      templateArgs: [], span,
    };
  }

  private parseTypeRef(): CppTypeRef | null {
    const start = this.peek();
    if (this.atEnd()) return null;

    let isConst = false;
    let isVolatile = false;
    let isUnsigned = false;
    let isSigned = false;
    const baseParts: string[] = [];
    const templateArgs: CppTypeRef[] = [];

    if (this.match('typename')) {
      // skip optional typename
    }

    while (this.peek().kind === 'keyword' && ['const', 'volatile', 'unsigned', 'signed'].includes(this.peek().text)) {
      const k = this.advance().text;
      if (k === 'const') isConst = true;
      else if (k === 'volatile') isVolatile = true;
      else if (k === 'unsigned') isUnsigned = true;
      else if (k === 'signed') isSigned = true;
    }

    if (this.peek().text === 'struct' || this.peek().text === 'class' || this.peek().text === 'enum') {
      this.advance();
    }

    if (this.peek().kind === 'keyword' && TYPE_KEYWORDS.has(this.peek().text)) {
      while (this.peek().kind === 'keyword' && TYPE_KEYWORDS.has(this.peek().text)) {
        baseParts.push(this.advance().text);
      }
    } else if (this.peek().kind === 'ident') {
      baseParts.push(this.advance().text);
      while (this.peek().text === '::' && this.peek(1).kind === 'ident' && this.peek(2).text !== '(') {
        this.advance();
        baseParts.push('::' + this.advance().text);
      }
      if (this.peek().text === '<') {
        this.advance();
        while (!this.atEnd() && this.peek().text !== '>') {
          const arg = this.parseTypeRef();
          if (arg) templateArgs.push(arg);
          else this.advance();
          if (this.peek().text === '>>') {
            // Split >> into two >
            this.tokens.splice(this.pos, 1,
              { ...this.peek(), text: '>' },
              { ...this.peek(), text: '>' }
            );
            break;
          }
          if (!this.match(',')) break;
        }
        this.match('>');
      }
    } else if (isUnsigned || isSigned) {
      baseParts.push('int');
    } else {
      return null;
    }

    // Trailing const/volatile (e.g., int const * x)
    while (this.peek().text === 'const' || this.peek().text === 'volatile') {
      if (this.advance().text === 'const') isConst = true;
      else isVolatile = true;
    }

    let pointerDepth = 0;
    let isRef = false;
    let isRvalueRef = false;
    while (true) {
      if (this.match('*')) {
        pointerDepth++;
        while (this.peek().text === 'const' || this.peek().text === 'volatile') this.advance();
      } else if (this.match('&&')) {
        isRvalueRef = true;
      } else if (this.match('&')) {
        isRef = true;
      } else break;
    }

    let base = baseParts.join(' ').replace(/\s+::/g, '::');
    if ((isUnsigned || isSigned) && !base.startsWith('unsigned ') && !base.startsWith('signed ')) {
      base = `${isUnsigned ? 'unsigned' : 'signed'} ${base}`;
    }

    const tArgStr = templateArgs.length > 0 ? `<${templateArgs.map((a) => a.raw).join(', ')}>` : '';
    const raw = `${isConst ? 'const ' : ''}${isVolatile ? 'volatile ' : ''}${base}${tArgStr}${'*'.repeat(pointerDepth)}${isRvalueRef ? '&&' : isRef ? '&' : ''}`;

    return {
      raw,
      base,
      isConst,
      isVolatile,
      isUnsigned,
      isSigned,
      pointerDepth,
      isRef,
      isRvalueRef,
      templateArgs,
      span: start.span,
    };
  }

  private parseBlock(): CppBlockStmt {
    const span = this.expect('{', 'block').span;
    const stmts: CppStmt[] = [];
    while (!this.atEnd() && this.peek().text !== '}') {
      const before = this.pos;
      stmts.push(this.parseStmt());
      if (this.pos === before && !this.atEnd()) {
        const bad = this.advance();
        const reason = `Skipped unexpected token "${bad.text}" inside block statement.`;
        this.recordRecovery(bad.text, reason, bad.span);
        this.addDiag('PARSE005', 'warning', reason, bad.span);
      }
    }
    this.expect('}', 'block');
    return { kind: 'block', stmts, span };
  }

  private parseStmt(): CppStmt {
    const t = this.peek();
    if (t.text === ';') {
      this.advance();
      return { kind: 'empty', span: t.span };
    }
    if (t.text === '{') return this.parseBlock();
    if (t.text === 'return') {
      this.advance();
      const val = this.peek().text === ';' ? undefined : this.parseExpr();
      this.match(';');
      return { kind: 'return', value: val, span: t.span };
    }
    if (t.text === 'break') {
      this.advance(); this.match(';');
      return { kind: 'break', span: t.span };
    }
    if (t.text === 'continue') {
      this.advance(); this.match(';');
      return { kind: 'continue', span: t.span };
    }
    if (t.text === 'goto') {
      this.advance();
      const label = this.peek().kind === 'ident' ? this.advance().text : 'unknown';
      this.match(';');
      this.addDiag('PARSE020', 'warning', `goto statement jumping to label "${label}" requires manual structured-control refactor.`, t.span, 'goto');
      return { kind: 'goto', label, span: t.span };
    }
    if (t.kind === 'ident' && this.peek(1).text === ':') {
      const label = this.advance().text;
      this.advance(); // :
      const inner = this.parseStmt();
      return { kind: 'label', label, stmt: inner, span: t.span };
    }
    if (t.text === 'if') return this.parseIf();
    if (t.text === 'while') return this.parseWhile();
    if (t.text === 'do') return this.parseDoWhile();
    if (t.text === 'for') return this.parseFor();
    if (t.text === 'switch') return this.parseSwitch();
    if (t.text === 'try') return this.parseTry();
    if (t.text === 'throw') {
      this.advance();
      const val = this.peek().text === ';' ? undefined : this.parseExpr();
      this.match(';');
      return { kind: 'throw', value: val, span: t.span };
    }

    // Variable declaration check (lookahead)
    if (this.looksLikeVarDecl()) {
      const decl = this.parseLocalVarDecl();
      if (decl) return { kind: 'var_decl', decl, span: t.span };
    }

    const expr = this.parseExpr();
    this.match(';');
    return { kind: 'expr', expr, span: t.span };
  }

  private looksLikeVarDecl(): boolean {
    const saved = this.pos;
    try {
      while (this.peek().kind === 'keyword' && MOD_KEYWORDS.has(this.peek().text)) this.advance();
      const t = this.peek();
      if (t.kind === 'keyword' && TYPE_KEYWORDS.has(t.text)) {
        // Make sure it's not a functional cast like int(x)
        const after = this.parseTypeRef();
        if (!after) return false;
        return this.peek().kind === 'ident' && !['return', 'if', 'else'].includes(this.peek().text);
      }
      if (t.kind === 'ident') {
        const after = this.parseTypeRef();
        if (!after) return false;
        const next = this.peek();
        if (next.kind === 'ident' && !['else', 'while', 'return'].includes(next.text)) {
          return true;
        }
      }
      return false;
    } finally {
      this.pos = saved;
    }
  }

  private parseLocalVarDecl(): CppVarDecl | null {
    const span = this.peek().span;
    let isStatic = false;
    let isConstexpr = false;
    let isThreadLocal = false;
    while (this.peek().text === 'static' || this.peek().text === 'constexpr' || this.peek().text === 'thread_local') {
      const m = this.advance().text;
      if (m === 'static') isStatic = true;
      if (m === 'constexpr') isConstexpr = true;
      if (m === 'thread_local') isThreadLocal = true;
    }
    const type = this.parseTypeRef();
    if (!type) return null;
    const name = this.peek().kind === 'ident' ? this.advance().text : 'var';
    if (this.match('[')) {
      type.arraySize = this.skipBalancedUntil([']']);
      this.match(']');
    }
    let init: CppExpr | undefined;
    if (this.match('=')) {
      init = this.parseAssignExpr();
    } else if (this.peek().text === '{') {
      init = this.parseInitListExpr();
    } else if (this.peek().text === '(') {
      // Direct initialization: T x(a, b);
      this.advance();
      const args: CppExpr[] = [];
      while (!this.atEnd() && this.peek().text !== ')') {
        args.push(this.parseAssignExpr());
        if (!this.match(',')) break;
      }
      this.match(')');
      init = {
        kind: 'call',
        callee: { kind: 'ident', name: `${type.base}::new`, span },
        args,
        span,
      };
    }
    this.match(';');
    return { kind: 'var', name, type, init, isStatic, isConstexpr, isThreadLocal, span };
  }

  private parseIf(): CppStmt {
    const span = this.advance().span;
    this.match('constexpr');
    this.expect('(', 'if condition');
    const cond = this.parseExpr();
    this.expect(')', 'if condition');
    const thenBranch = this.parseStmt();
    let elseBranch: CppStmt | undefined;
    if (this.match('else')) elseBranch = this.parseStmt();
    return { kind: 'if', cond, thenBranch, elseBranch, span };
  }

  private parseWhile(): CppStmt {
    const span = this.advance().span;
    this.expect('(', 'while condition');
    const cond = this.parseExpr();
    this.expect(')', 'while condition');
    const body = this.parseStmt();
    return { kind: 'while', cond, body, span };
  }

  private parseDoWhile(): CppStmt {
    const span = this.advance().span;
    const body = this.parseStmt();
    this.expect('while', 'do-while');
    this.expect('(', 'do-while condition');
    const cond = this.parseExpr();
    this.expect(')', 'do-while condition');
    this.match(';');
    return { kind: 'do_while', body, cond, span };
  }

  private parseFor(): CppStmt {
    const span = this.advance().span;
    this.expect('(', 'for header');

    // Detect range-based for: for (T x : container)
    const saved = this.pos;
    let isRangeFor = false;
    let depth = 0;
    while (!this.atEnd()) {
      const tk = this.peek().text;
      if (tk === '(' || tk === '[' || tk === '{') depth++;
      else if (tk === ')' || tk === ']' || tk === '}') {
        if (depth === 0) break;
        depth--;
      } else if (tk === ';' && depth === 0) break;
      else if (tk === ':' && depth === 0 && this.peek(1).text !== ':') {
        isRangeFor = true;
        break;
      }
      this.advance();
    }
    this.pos = saved;

    if (isRangeFor) {
      const varType = this.parseTypeRef() ?? {
        raw: 'auto', base: 'auto', isConst: false, isVolatile: false,
        isUnsigned: false, isSigned: false, pointerDepth: 0, isRef: false, isRvalueRef: false,
        templateArgs: [], span,
      };
      const varName = this.peek().kind === 'ident' ? this.advance().text : 'item';
      this.expect(':', 'range-for');
      const iterable = this.parseExpr();
      this.expect(')', 'range-for');
      const body = this.parseStmt();
      return {
        kind: 'range_for',
        varType,
        varName,
        isRef: varType.isRef,
        isConst: varType.isConst,
        iterable,
        body,
        span,
      };
    }

    let init: CppStmt | undefined;
    if (!this.match(';')) {
      if (this.looksLikeVarDecl()) {
        const d = this.parseLocalVarDecl();
        if (d) init = { kind: 'var_decl', decl: d, span: d.span };
      } else {
        init = { kind: 'expr', expr: this.parseExpr(), span: this.peek().span };
        this.match(';');
      }
    }
    let cond: CppExpr | undefined;
    if (!this.match(';')) {
      cond = this.parseExpr();
      this.match(';');
    }
    let step: CppExpr | undefined;
    if (this.peek().text !== ')') {
      step = this.parseExpr();
    }
    this.expect(')', 'for header');
    const body = this.parseStmt();
    return { kind: 'for', init, cond, step, body, span };
  }

  private parseSwitch(): CppStmt {
    const span = this.advance().span;
    this.expect('(', 'switch');
    const expr = this.parseExpr();
    this.expect(')', 'switch');
    this.expect('{', 'switch body');
    const cases: CppSwitchCase[] = [];
    while (!this.atEnd() && this.peek().text !== '}') {
      const cSpan = this.peek().span;
      if (this.match('case')) {
        const test = this.parseAssignExpr();
        this.expect(':', 'case');
        const stmts: CppStmt[] = [];
        while (!this.atEnd() && this.peek().text !== 'case' && this.peek().text !== 'default' && this.peek().text !== '}') {
          stmts.push(this.parseStmt());
        }
        const endsWithBreakOrRet = stmts.length > 0 && (stmts[stmts.length - 1].kind === 'break' || stmts[stmts.length - 1].kind === 'return');
        cases.push({ test, stmts, hasFallthrough: stmts.length > 0 && !endsWithBreakOrRet, span: cSpan });
      } else if (this.match('default')) {
        this.expect(':', 'default');
        const stmts: CppStmt[] = [];
        while (!this.atEnd() && this.peek().text !== 'case' && this.peek().text !== 'default' && this.peek().text !== '}') {
          stmts.push(this.parseStmt());
        }
        cases.push({ test: undefined, stmts, hasFallthrough: false, span: cSpan });
      } else {
        this.advance();
      }
    }
    this.expect('}', 'switch body');
    return { kind: 'switch', expr, cases, span };
  }

  private parseTry(): CppStmt {
    const span = this.advance().span;
    const body = this.parseBlock();
    const catches: CppCatchClause[] = [];
    while (this.match('catch')) {
      const cSpan = this.peek().span;
      this.expect('(', 'catch');
      if (this.match('...')) {
        this.expect(')', 'catch');
        const cBody = this.parseBlock();
        catches.push({ isCatchAll: true, body: cBody, span: cSpan });
      } else {
        const paramType = this.parseTypeRef() ?? undefined;
        const paramName = this.peek().kind === 'ident' ? this.advance().text : undefined;
        this.expect(')', 'catch');
        const cBody = this.parseBlock();
        catches.push({ paramType, paramName, isCatchAll: false, body: cBody, span: cSpan });
      }
    }
    return { kind: 'try', body, catches, span };
  }

  // --- Expression Parser (Precedence Climbing) ---
  private parseExpr(): CppExpr {
    let expr = this.parseAssignExpr();
    while (this.match(',')) {
      const right = this.parseAssignExpr();
      expr = { kind: 'binary', op: ',', left: expr, right, span: expr.span };
    }
    return expr;
  }

  private parseAssignExpr(): CppExpr {
    const left = this.parseTernaryExpr();
    const ops = ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='];
    if (ops.includes(this.peek().text)) {
      const op = this.advance().text;
      const right = this.parseAssignExpr();
      return { kind: 'binary', op, left, right, span: left.span };
    }
    return left;
  }

  private parseTernaryExpr(): CppExpr {
    const cond = this.parseBinaryExpr(1);
    if (this.match('?')) {
      const thenExpr = this.parseExpr();
      this.expect(':', 'ternary expression');
      const elseExpr = this.parseAssignExpr();
      return { kind: 'ternary', cond, thenExpr, elseExpr, span: cond.span };
    }
    return cond;
  }

  private prec(op: string): number {
    switch (op) {
      case '||': return 1;
      case '&&': return 2;
      case '|': return 3;
      case '^': return 4;
      case '&': return 5;
      case '==': case '!=': return 6;
      case '<': case '>': case '<=': case '>=': case '<=>': return 7;
      case '<<': case '>>': return 8;
      case '+': case '-': return 9;
      case '*': case '/': case '%': return 10;
      default: return 0;
    }
  }

  private parseBinaryExpr(minPrec: number): CppExpr {
    let left = this.parseUnaryExpr();
    while (true) {
      const op = this.peek().text;
      const p = this.prec(op);
      if (p < minPrec) break;
      this.advance();
      const right = this.parseBinaryExpr(p + 1);
      left = { kind: 'binary', op, left, right, span: left.span };
    }
    return left;
  }

  private parseUnaryExpr(): CppExpr {
    const t = this.peek();
    if (['!', '~', '-', '+', '*', '&', '++', '--'].includes(t.text)) {
      const op = this.advance().text;
      const operand = this.parseUnaryExpr();
      return { kind: 'unary', op, operand, prefix: true, span: t.span };
    }
    if (t.text === 'sizeof') {
      this.advance();
      let text = '';
      if (this.match('(')) {
        text = this.skipBalancedUntil([')']);
        this.match(')');
      } else {
        text = this.advance().text;
      }
      return { kind: 'sizeof', operandText: text, span: t.span };
    }
    if (t.text === 'new') {
      this.advance();
      const targetType = this.parseTypeRef() ?? this.makeVoidType(t.span);
      let isArray = false;
      let arraySize: CppExpr | undefined;
      const args: CppExpr[] = [];
      if (this.match('[')) {
        isArray = true;
        arraySize = this.parseExpr();
        this.match(']');
      } else if (this.match('(')) {
        while (!this.atEnd() && this.peek().text !== ')') {
          args.push(this.parseAssignExpr());
          if (!this.match(',')) break;
        }
        this.match(')');
      } else if (this.match('{')) {
        while (!this.atEnd() && this.peek().text !== '}') {
          args.push(this.parseAssignExpr());
          if (!this.match(',')) break;
        }
        this.match('}');
      }
      return { kind: 'new', targetType, args, isArray, arraySize, span: t.span };
    }
    if (t.text === 'delete') {
      this.advance();
      let isArray = false;
      if (this.match('[')) {
        isArray = true;
        this.match(']');
      }
      const operand = this.parseUnaryExpr();
      return { kind: 'delete', operand, isArray, span: t.span };
    }
    if (['static_cast', 'dynamic_cast', 'const_cast', 'reinterpret_cast'].includes(t.text)) {
      const castKind = this.advance().text as 'static_cast' | 'dynamic_cast' | 'const_cast' | 'reinterpret_cast';
      this.expect('<', castKind);
      const targetType = this.parseTypeRef() ?? this.makeVoidType(t.span);
      this.expect('>', castKind);
      this.expect('(', castKind);
      const expr = this.parseExpr();
      this.expect(')', castKind);
      return { kind: 'cast', castKind, targetType, expr, span: t.span };
    }
    // C-style cast (type)expr
    if (t.text === '(') {
      const saved = this.pos;
      this.advance();
      const first = this.peek();
      if (first.kind === 'keyword' && TYPE_KEYWORDS.has(first.text)) {
        const castType = this.parseTypeRef();
        if (castType && this.match(')')) {
          const next = this.peek();
          if (next.kind === 'ident' || next.kind === 'number' || next.text === '(' || next.text === '-' || next.text === '*' || next.text === '&') {
            const inner = this.parseUnaryExpr();
            return { kind: 'cast', castKind: 'c', targetType: castType, expr: inner, span: t.span };
          }
        }
      }
      this.pos = saved;
    }
    return this.parsePostfixExpr();
  }

  private parsePostfixExpr(): CppExpr {
    let expr = this.parsePrimaryExpr();
    while (true) {
      const t = this.peek();
      if (t.text === '(') {
        this.advance();
        const args: CppExpr[] = [];
        while (!this.atEnd() && this.peek().text !== ')') {
          args.push(this.parseAssignExpr());
          if (!this.match(',')) break;
        }
        this.expect(')', 'call arguments');
        expr = { kind: 'call', callee: expr, args, span: expr.span };
      } else if (t.text === '.' || t.text === '->') {
        const isArrow = this.advance().text === '->';
        const member = this.peek().kind === 'ident' ? this.advance().text : '';
        expr = { kind: 'member', object: expr, member, isArrow, span: expr.span };
      } else if (t.text === '[') {
        this.advance();
        const index = this.parseExpr();
        this.expect(']', 'index');
        expr = { kind: 'index', object: expr, index, span: expr.span };
      } else if (t.text === '++' || t.text === '--') {
        const op = this.advance().text;
        expr = { kind: 'unary', op, operand: expr, prefix: false, span: expr.span };
      } else break;
    }
    return expr;
  }

  private parseInitListExpr(): CppExpr {
    const span = this.expect('{', 'initializer list').span;
    const elements: CppExpr[] = [];
    while (!this.atEnd() && this.peek().text !== '}') {
      elements.push(this.parseAssignExpr());
      if (!this.match(',')) break;
    }
    this.expect('}', 'initializer list');
    return { kind: 'init_list', elements, span };
  }

  private parsePrimaryExpr(): CppExpr {
    const t = this.peek();

    // Lambda: [capture](params) -> ret { body }
    if (t.text === '[' && this.looksLikeLambda()) {
      return this.parseLambda();
    }

    if (t.text === '{') {
      return this.parseInitListExpr();
    }

    if (t.text === '(') {
      this.advance();
      const inner = this.parseExpr();
      this.expect(')', 'parenthesized expression');
      return inner;
    }

    if (t.kind === 'number') {
      this.advance();
      const isFloat = t.text.includes('.') || t.text.includes('e') || t.text.includes('E') || (t.suffix?.toLowerCase().includes('f') ?? false);
      return { kind: 'literal', litType: isFloat ? 'float' : 'int', value: t.text, suffix: t.suffix, span: t.span };
    }
    if (t.kind === 'string') {
      this.advance();
      return { kind: 'literal', litType: 'string', value: t.text, span: t.span };
    }
    if (t.kind === 'char') {
      this.advance();
      return { kind: 'literal', litType: 'char', value: t.text, span: t.span };
    }
    if (t.text === 'true' || t.text === 'false') {
      this.advance();
      return { kind: 'literal', litType: 'bool', value: t.text, span: t.span };
    }
    if (t.text === 'nullptr') {
      this.advance();
      return { kind: 'literal', litType: 'nullptr', value: 'nullptr', span: t.span };
    }
    if (t.text === 'this') {
      this.advance();
      return { kind: 'ident', name: 'this', span: t.span };
    }

    if (t.kind === 'ident') {
      let name = this.advance().text;
      while (this.match('::')) {
        if (this.peek().kind === 'ident') {
          name += `::${this.advance().text}`;
        } else {
          break;
        }
      }
      // Optional template arguments in qualified call like std::make_unique<Foo>(...)
      if (this.peek().text === '<' && this.looksLikeTemplateArgs()) {
        this.advance();
        const ta = this.skipBalancedUntil(['>']);
        this.match('>');
        if (this.peek().text === '(') {
          this.advance();
          const args: CppExpr[] = [];
          while (!this.atEnd() && this.peek().text !== ')') {
            args.push(this.parseAssignExpr());
            if (!this.match(',')) break;
          }
          this.match(')');
          return {
            kind: 'call',
            callee: { kind: 'ident', name, span: t.span },
            args,
            templateArgs: ta.split(',').map((s) => s.trim()).filter(Boolean),
            span: t.span,
          };
        }
        return { kind: 'ident', name: `${name}<${ta}>`, span: t.span };
      }
      return { kind: 'ident', name, span: t.span };
    }

    // Functional cast like double(x) or int(x)
    if (t.kind === 'keyword' && TYPE_KEYWORDS.has(t.text) && this.peek(1).text === '(') {
      const castType = this.parseTypeRef()!;
      this.advance(); // (
      const inner = this.parseExpr();
      this.match(')');
      return { kind: 'cast', castKind: 'c', targetType: castType, expr: inner, span: t.span };
    }

    this.advance();
    return { kind: 'raw', text: t.text, span: t.span };
  }

  private looksLikeTemplateArgs(): boolean {
    let i = this.pos + 1;
    let depth = 1;
    while (i < this.tokens.length && i < this.pos + 24 && depth > 0) {
      const tk = this.tokens[i].text;
      if (tk === ';' || tk === '{' || tk === '}' || tk === '<<') return false;
      if (tk === '<') depth++;
      else if (tk === '>') {
        depth--;
        if (depth === 0) {
          const next = this.tokens[i + 1]?.text;
          return next === '(' || next === '::' || next === '{';
        }
      }
      i++;
    }
    return false;
  }

  private looksLikeLambda(): boolean {
    let i = this.pos + 1;
    let depth = 1;
    while (i < this.tokens.length && depth > 0) {
      if (this.tokens[i].text === '[') depth++;
      else if (this.tokens[i].text === ']') depth--;
      i++;
    }
    const next = this.tokens[i]?.text;
    return next === '(' || next === '{' || next === 'mutable';
  }

  private parseLambda(): CppExpr {
    const span = this.expect('[', 'lambda').span;
    const capture = this.skipBalancedUntil([']']);
    this.expect(']', 'lambda');
    const params = this.peek().text === '(' ? this.parseParamList() : [];
    this.match('mutable');
    let returnType: CppTypeRef | undefined;
    if (this.match('->')) returnType = this.parseTypeRef() ?? undefined;
    const body = this.peek().text === '{' ? this.parseBlock() : { kind: 'block' as const, stmts: [], span };
    return { kind: 'lambda', capture, params, returnType, body, span };
  }
}

export function parseCpp(
  tokens: Token[],
  file: string
): { unit: CppTranslationUnit; diagnostics: Diagnostic[]; recoveries: ParseRecoveryRecord[] } {
  const parser = new CppParser(tokens, file);
  const unit = parser.parseTranslationUnit();
  return { unit, diagnostics: parser.diagnostics, recoveries: parser.recoveries };
}

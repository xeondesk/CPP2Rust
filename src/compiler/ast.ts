import type { SourceSpan } from './types';

export interface CppTypeRef {
  raw: string;
  base: string;
  isConst: boolean;
  isVolatile: boolean;
  isUnsigned: boolean;
  isSigned: boolean;
  pointerDepth: number;
  isRef: boolean;
  isRvalueRef: boolean;
  templateArgs: CppTypeRef[];
  arraySize?: string;
  span: SourceSpan;
}

export interface CppParam {
  name: string;
  type: CppTypeRef;
  defaultValue?: CppExpr;
  span: SourceSpan;
}

export interface CppTemplateParam {
  kind: 'type' | 'nontype';
  name: string;
  typeName?: string;
  isVariadic?: boolean;
}

export interface CppInitItem {
  name: string;
  args: CppExpr[];
}

export type CppDecl =
  | CppNamespaceDecl
  | CppFunctionDecl
  | CppClassDecl
  | CppEnumDecl
  | CppVarDecl
  | CppUsingDecl
  | CppTypedefDecl
  | CppUnsupportedDecl;

export interface CppNamespaceDecl {
  kind: 'namespace';
  name: string;
  decls: CppDecl[];
  span: SourceSpan;
}

export interface CppFunctionDecl {
  kind: 'function';
  name: string;
  returnType: CppTypeRef;
  params: CppParam[];
  body?: CppBlockStmt;
  templateParams: CppTemplateParam[];
  isStatic: boolean;
  isInline: boolean;
  isConst: boolean;
  isVirtual: boolean;
  isOverride: boolean;
  isPureVirtual: boolean;
  isConstexpr: boolean;
  isNoexcept: boolean;
  isConstructor: boolean;
  isDestructor: boolean;
  isOperator: boolean;
  isVariadic: boolean;
  memberInitList: CppInitItem[];
  access?: 'public' | 'private' | 'protected';
  ownerClass?: string;
  span: SourceSpan;
}

export interface CppFieldDecl {
  kind: 'field';
  name: string;
  type: CppTypeRef;
  init?: CppExpr;
  isStatic: boolean;
  isConst: boolean;
  access: 'public' | 'private' | 'protected';
  span: SourceSpan;
}

export interface CppBaseSpec {
  access: 'public' | 'private' | 'protected';
  name: string;
  isVirtual: boolean;
}

export interface CppClassDecl {
  kind: 'class' | 'struct';
  name: string;
  bases: CppBaseSpec[];
  fields: CppFieldDecl[];
  methods: CppFunctionDecl[];
  templateParams: CppTemplateParam[];
  hasVirtual: boolean;
  isAbstract: boolean;
  friends: string[];
  span: SourceSpan;
}

export interface CppEnumVariant {
  name: string;
  value?: CppExpr;
  span: SourceSpan;
}

export interface CppEnumDecl {
  kind: 'enum';
  name: string;
  isScoped: boolean;
  underlyingType?: string;
  variants: CppEnumVariant[];
  span: SourceSpan;
}

export interface CppVarDecl {
  kind: 'var';
  name: string;
  type: CppTypeRef;
  init?: CppExpr;
  isStatic: boolean;
  isConstexpr: boolean;
  isThreadLocal: boolean;
  span: SourceSpan;
}

export interface CppUsingDecl {
  kind: 'using';
  isNamespaceDirective: boolean;
  alias?: string;
  target: string;
  span: SourceSpan;
}

export interface CppTypedefDecl {
  kind: 'typedef';
  alias: string;
  targetType: CppTypeRef;
  span: SourceSpan;
}

export interface CppUnsupportedDecl {
  kind: 'unsupported';
  feature: string;
  rawText: string;
  reason: string;
  span: SourceSpan;
}

export type CppStmt =
  | CppBlockStmt
  | CppVarDeclStmt
  | CppExprStmt
  | CppReturnStmt
  | CppIfStmt
  | CppWhileStmt
  | CppDoWhileStmt
  | CppForStmt
  | CppRangeForStmt
  | CppSwitchStmt
  | CppTryStmt
  | CppThrowStmt
  | CppBreakStmt
  | CppContinueStmt
  | CppGotoStmt
  | CppLabelStmt
  | CppEmptyStmt;

export interface CppBlockStmt {
  kind: 'block';
  stmts: CppStmt[];
  span: SourceSpan;
}

export interface CppVarDeclStmt {
  kind: 'var_decl';
  decl: CppVarDecl;
  span: SourceSpan;
}

export interface CppExprStmt {
  kind: 'expr';
  expr: CppExpr;
  span: SourceSpan;
}

export interface CppReturnStmt {
  kind: 'return';
  value?: CppExpr;
  span: SourceSpan;
}

export interface CppIfStmt {
  kind: 'if';
  cond: CppExpr;
  thenBranch: CppStmt;
  elseBranch?: CppStmt;
  span: SourceSpan;
}

export interface CppWhileStmt {
  kind: 'while';
  cond: CppExpr;
  body: CppStmt;
  span: SourceSpan;
}

export interface CppDoWhileStmt {
  kind: 'do_while';
  body: CppStmt;
  cond: CppExpr;
  span: SourceSpan;
}

export interface CppForStmt {
  kind: 'for';
  init?: CppStmt;
  cond?: CppExpr;
  step?: CppExpr;
  body: CppStmt;
  span: SourceSpan;
}

export interface CppRangeForStmt {
  kind: 'range_for';
  varType: CppTypeRef;
  varName: string;
  isRef: boolean;
  isConst: boolean;
  iterable: CppExpr;
  body: CppStmt;
  span: SourceSpan;
}

export interface CppSwitchCase {
  test?: CppExpr; // undefined for default
  stmts: CppStmt[];
  hasFallthrough: boolean;
  span: SourceSpan;
}

export interface CppSwitchStmt {
  kind: 'switch';
  expr: CppExpr;
  cases: CppSwitchCase[];
  span: SourceSpan;
}

export interface CppCatchClause {
  paramType?: CppTypeRef;
  paramName?: string;
  isCatchAll: boolean;
  body: CppBlockStmt;
  span: SourceSpan;
}

export interface CppTryStmt {
  kind: 'try';
  body: CppBlockStmt;
  catches: CppCatchClause[];
  span: SourceSpan;
}

export interface CppThrowStmt {
  kind: 'throw';
  value?: CppExpr;
  span: SourceSpan;
}

export interface CppBreakStmt {
  kind: 'break';
  span: SourceSpan;
}

export interface CppContinueStmt {
  kind: 'continue';
  span: SourceSpan;
}

export interface CppGotoStmt {
  kind: 'goto';
  label: string;
  span: SourceSpan;
}

export interface CppLabelStmt {
  kind: 'label';
  label: string;
  stmt: CppStmt;
  span: SourceSpan;
}

export interface CppEmptyStmt {
  kind: 'empty';
  span: SourceSpan;
}

export type CppExpr =
  | { kind: 'literal'; litType: 'int' | 'float' | 'string' | 'char' | 'bool' | 'nullptr'; value: string; suffix?: string; span: SourceSpan }
  | { kind: 'ident'; name: string; span: SourceSpan }
  | { kind: 'binary'; op: string; left: CppExpr; right: CppExpr; span: SourceSpan }
  | { kind: 'unary'; op: string; operand: CppExpr; prefix: boolean; span: SourceSpan }
  | { kind: 'ternary'; cond: CppExpr; thenExpr: CppExpr; elseExpr: CppExpr; span: SourceSpan }
  | { kind: 'call'; callee: CppExpr; args: CppExpr[]; templateArgs?: string[]; span: SourceSpan }
  | { kind: 'member'; object: CppExpr; member: string; isArrow: boolean; span: SourceSpan }
  | { kind: 'index'; object: CppExpr; index: CppExpr; span: SourceSpan }
  | { kind: 'cast'; castKind: 'c' | 'static_cast' | 'dynamic_cast' | 'const_cast' | 'reinterpret_cast'; targetType: CppTypeRef; expr: CppExpr; span: SourceSpan }
  | { kind: 'init_list'; elements: CppExpr[]; span: SourceSpan }
  | { kind: 'new'; targetType: CppTypeRef; args: CppExpr[]; isArray: boolean; arraySize?: CppExpr; span: SourceSpan }
  | { kind: 'delete'; operand: CppExpr; isArray: boolean; span: SourceSpan }
  | { kind: 'sizeof'; operandText: string; span: SourceSpan }
  | { kind: 'lambda'; capture: string; params: CppParam[]; returnType?: CppTypeRef; body: CppBlockStmt; span: SourceSpan }
  | { kind: 'raw'; text: string; span: SourceSpan };

export interface CppTranslationUnit {
  file: string;
  decls: CppDecl[];
  span: SourceSpan;
}

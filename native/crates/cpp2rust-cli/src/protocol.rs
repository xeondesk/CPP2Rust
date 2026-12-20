//! Typed protocol definitions matching `native/schemas/clang_ast_v1.schema.json`.
//! Single versioned JSON document contract shared between `clang_bridge` and `cpp2rust-cli`.

use serde::{Deserialize, Serialize};

pub const SCHEMA_VERSION: &str = "1.0";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceSpan {
    pub file: String,
    pub line: u32,
    pub column: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_column: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstDocument {
    pub schema_version: String,
    pub producer: String,
    pub target_triple: String,
    pub working_directory: String,
    pub arguments: Vec<String>,
    pub translation_units: Vec<TranslationUnit>,
    pub diagnostics: Vec<AstDiagnostic>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstDiagnostic {
    pub severity: String,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationUnit {
    pub source_file: String,
    pub declarations: Vec<AstDecl>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeRef {
    pub raw: String,
    pub base: String,
    pub is_const: bool,
    pub pointer_depth: u32,
    pub is_ref: bool,
    #[serde(default)]
    pub is_rvalue_ref: bool,
    #[serde(default)]
    pub template_args: Vec<TypeRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstParam {
    pub name: String,
    #[serde(rename = "type")]
    pub ty: TypeRef,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstField {
    pub name: String,
    #[serde(rename = "type")]
    pub ty: TypeRef,
    pub is_public: bool,
    pub is_const: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnumVariant {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstDecl {
    pub kind: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub is_class: bool,
    pub return_type: Option<TypeRef>,
    pub var_type: Option<TypeRef>,
    pub init: Option<AstExpr>,
    #[serde(default)]
    pub params: Vec<AstParam>,
    #[serde(default)]
    pub fields: Vec<AstField>,
    #[serde(default)]
    pub methods: Vec<AstDecl>,
    #[serde(default)]
    pub declarations: Vec<AstDecl>,
    #[serde(default)]
    pub variants: Vec<EnumVariant>,
    pub body: Option<AstStmt>,
    #[serde(default)]
    pub is_const_method: bool,
    #[serde(default)]
    pub is_static: bool,
    #[serde(default)]
    pub is_virtual: bool,
    pub node_kind: Option<String>,
    pub reason: Option<String>,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstStmt {
    pub kind: String,
    pub name: Option<String>,
    #[serde(rename = "type")]
    pub ty: Option<TypeRef>,
    pub init: Option<AstExpr>,
    pub for_init: Option<Box<AstStmt>>,
    pub for_step: Option<AstExpr>,
    pub expr: Option<AstExpr>,
    pub cond: Option<AstExpr>,
    #[serde(default)]
    pub stmts: Vec<AstStmt>,
    pub then_branch: Option<Box<AstStmt>>,
    pub else_branch: Option<Box<AstStmt>>,
    pub body: Option<Box<AstStmt>>,
    pub node_kind: Option<String>,
    pub reason: Option<String>,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AstExpr {
    pub kind: String,
    pub text: Option<String>,
    pub op: Option<String>,
    pub callee: Option<Box<AstExpr>>,
    pub left: Option<Box<AstExpr>>,
    pub right: Option<Box<AstExpr>>,
    pub operand: Option<Box<AstExpr>>,
    pub object: Option<Box<AstExpr>>,
    pub member: Option<String>,
    #[serde(default)]
    pub args: Vec<AstExpr>,
    pub reason: Option<String>,
    pub span: Option<SourceSpan>,
}

pub fn parse_ast_document(json: &str) -> Result<AstDocument, String> {
    let doc: AstDocument =
        serde_json::from_str(json).map_err(|e| format!("Invalid AST JSON document: {e}"))?;
    if doc.schema_version != SCHEMA_VERSION {
        return Err(format!(
            "Unsupported AST schema version '{}'; expected '{SCHEMA_VERSION}'.",
            doc.schema_version
        ));
    }
    Ok(doc)
}

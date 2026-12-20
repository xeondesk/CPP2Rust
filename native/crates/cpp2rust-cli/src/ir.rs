//! Real recursive IR lowering from Clang AST v1.0 documents.
//! Never drops parameters, record fields, nested namespaces, or function bodies.

use crate::protocol::{AstDecl, AstDocument, AstExpr, AstStmt, SourceSpan, TypeRef};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct IrModule {
    pub schema_version: String,
    pub source_file: String,
    pub target_triple: String,
    pub items: Vec<IrItem>,
    pub unsupported: Vec<UnsupportedRecord>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnsupportedRecord {
    pub node_kind: String,
    pub reason: String,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize)]
pub enum IrItem {
    Namespace { name: String, items: Vec<IrItem> },
    Struct { name: String, fields: Vec<IrField>, methods: Vec<IrFunction> },
    Enum { name: String, variants: Vec<(String, Option<i64>)> },
    Function(IrFunction),
    GlobalVar { name: String, ty: TypeRef, init: Option<IrExpr>, span: Option<SourceSpan> },
}

#[derive(Debug, Clone, Serialize)]
pub struct IrField {
    pub name: String,
    pub ty: TypeRef,
    pub is_public: bool,
    pub is_const: bool,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrParam {
    pub name: String,
    pub ty: TypeRef,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrFunction {
    pub name: String,
    pub return_type: TypeRef,
    pub params: Vec<IrParam>,
    pub body: Option<Vec<IrStmt>>,
    pub is_const_method: bool,
    pub is_static: bool,
    pub is_virtual: bool,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize)]
pub enum IrStmt {
    Block(Vec<IrStmt>),
    VarDecl { name: String, ty: TypeRef, init: Option<IrExpr>, span: Option<SourceSpan> },
    Return { expr: Option<IrExpr>, span: Option<SourceSpan> },
    If { cond: IrExpr, then_branch: Box<IrStmt>, else_branch: Option<Box<IrStmt>> },
    While { cond: IrExpr, body: Box<IrStmt> },
    For { init: Option<Box<IrStmt>>, cond: Option<IrExpr>, step: Option<IrExpr>, body: Box<IrStmt> },
    Expr(IrExpr),
    Break,
    Continue { span: Option<SourceSpan> },
    Unsupported { node_kind: String, reason: String, span: Option<SourceSpan> },
}

#[derive(Debug, Clone, Serialize)]
pub enum IrExpr {
    Literal { kind: String, text: String },
    Ident(String),
    Binary { op: String, left: Box<IrExpr>, right: Box<IrExpr> },
    Unary { op: String, operand: Box<IrExpr> },
    Call { callee: Box<IrExpr>, args: Vec<IrExpr> },
    Member { object: Box<IrExpr>, member: String },
    Index { object: Box<IrExpr>, index: Box<IrExpr> },
    Unsupported { reason: String, span: Option<SourceSpan> },
}

pub fn lower_document(doc: &AstDocument) -> Vec<IrModule> {
    doc.translation_units
        .iter()
        .map(|tu| {
            let mut unsupported = Vec::new();
            let items = tu
                .declarations
                .iter()
                .filter_map(|d| lower_decl(d, &mut unsupported))
                .collect();
            IrModule {
                schema_version: doc.schema_version.clone(),
                source_file: tu.source_file.clone(),
                target_triple: doc.target_triple.clone(),
                items,
                unsupported,
            }
        })
        .collect()
}

fn lower_decl(decl: &AstDecl, unsupported: &mut Vec<UnsupportedRecord>) -> Option<IrItem> {
    match decl.kind.as_str() {
        "namespace" => {
            let items = decl
                .declarations
                .iter()
                .filter_map(|c| lower_decl(c, unsupported))
                .collect();
            Some(IrItem::Namespace {
                name: decl.name.clone(),
                items,
            })
        }
        "record" => {
            let fields = decl
                .fields
                .iter()
                .map(|f| IrField {
                    name: f.name.clone(),
                    ty: f.ty.clone(),
                    is_public: f.is_public,
                    is_const: f.is_const,
                    span: f.span.clone(),
                })
                .collect();
            let methods = decl
                .methods
                .iter()
                .filter_map(|m| lower_function(m, unsupported))
                .collect();
            Some(IrItem::Struct {
                name: decl.name.clone(),
                fields,
                methods,
            })
        }
        "enum" => Some(IrItem::Enum {
            name: decl.name.clone(),
            variants: decl.variants.iter().map(|v| (v.name.clone(), v.value)).collect(),
        }),
        "function" => lower_function(decl, unsupported).map(IrItem::Function),
        "globalVar" => {
            let ty = decl.var_type.clone().unwrap_or_else(|| TypeRef {
                raw: "int".into(),
                base: "int".into(),
                is_const: false,
                pointer_depth: 0,
                is_ref: false,
                is_rvalue_ref: false,
                template_args: vec![],
            });
            Some(IrItem::GlobalVar {
                name: decl.name.clone(),
                ty,
                init: decl.init.as_ref().map(|e| lower_expr(e, unsupported)),
                span: decl.span.clone(),
            })
        }
        _ => {
            unsupported.push(UnsupportedRecord {
                node_kind: decl.node_kind.clone().unwrap_or_else(|| decl.kind.clone()),
                reason: decl
                    .reason
                    .clone()
                    .unwrap_or_else(|| "Unsupported top-level declaration".into()),
                span: decl.span.clone(),
            });
            None
        }
    }
}

fn lower_function(decl: &AstDecl, unsupported: &mut Vec<UnsupportedRecord>) -> Option<IrFunction> {
    if decl.kind != "function" {
        return None;
    }
    let return_type = decl.return_type.clone().unwrap_or_else(|| TypeRef {
        raw: "void".into(),
        base: "void".into(),
        is_const: false,
        pointer_depth: 0,
        is_ref: false,
        is_rvalue_ref: false,
        template_args: vec![],
    });
    let params = decl
        .params
        .iter()
        .map(|p| IrParam {
            name: p.name.clone(),
            ty: p.ty.clone(),
            span: p.span.clone(),
        })
        .collect();
    let body = decl.body.as_ref().map(|stmt| match lower_stmt(stmt, unsupported) {
        IrStmt::Block(stmts) => stmts,
        other => vec![other],
    });

    Some(IrFunction {
        name: decl.name.clone(),
        return_type,
        params,
        body,
        is_const_method: decl.is_const_method,
        is_static: decl.is_static,
        is_virtual: decl.is_virtual,
        span: decl.span.clone(),
    })
}

fn lower_stmt(stmt: &AstStmt, unsupported: &mut Vec<UnsupportedRecord>) -> IrStmt {
    match stmt.kind.as_str() {
        "block" => IrStmt::Block(
            stmt.stmts
                .iter()
                .map(|s| lower_stmt(s, unsupported))
                .collect(),
        ),
        "varDecl" => IrStmt::VarDecl {
            name: stmt.name.clone().unwrap_or_else(|| "unnamed".into()),
            ty: stmt.ty.clone().unwrap_or_else(|| TypeRef {
                raw: "auto".into(),
                base: "auto".into(),
                is_const: false,
                pointer_depth: 0,
                is_ref: false,
                is_rvalue_ref: false,
                template_args: vec![],
            }),
            init: stmt.init.as_ref().map(|e| lower_expr(e, unsupported)),
            span: stmt.span.clone(),
        },
        "return" => IrStmt::Return {
            expr: stmt.expr.as_ref().map(|e| lower_expr(e, unsupported)),
            span: stmt.span.clone(),
        },
        "if" => IrStmt::If {
            cond: stmt
                .cond
                .as_ref()
                .map(|e| lower_expr(e, unsupported))
                .unwrap_or_else(|| IrExpr::Unsupported {
                    reason: "Missing if condition".into(),
                    span: stmt.span.clone(),
                }),
            then_branch: Box::new(
                stmt.then_branch
                    .as_ref()
                    .map(|s| lower_stmt(s, unsupported))
                    .unwrap_or(IrStmt::Block(vec![])),
            ),
            else_branch: stmt
                .else_branch
                .as_ref()
                .map(|s| Box::new(lower_stmt(s, unsupported))),
        },
        "while" => IrStmt::While {
            cond: stmt
                .cond
                .as_ref()
                .map(|e| lower_expr(e, unsupported))
                .unwrap_or_else(|| IrExpr::Unsupported {
                    reason: "Missing while condition".into(),
                    span: stmt.span.clone(),
                }),
            body: Box::new(
                stmt.body
                    .as_ref()
                    .map(|s| lower_stmt(s, unsupported))
                    .unwrap_or(IrStmt::Block(vec![])),
            ),
        },
        "for" => IrStmt::For {
            init: stmt
                .for_init
                .as_ref()
                .map(|s| Box::new(lower_stmt(s, unsupported))),
            cond: stmt.cond.as_ref().map(|e| lower_expr(e, unsupported)),
            step: stmt.for_step.as_ref().map(|e| lower_expr(e, unsupported)),
            body: Box::new(
                stmt.body
                    .as_ref()
                    .map(|s| lower_stmt(s, unsupported))
                    .unwrap_or(IrStmt::Block(vec![])),
            ),
        },
        "expr" => IrStmt::Expr(
            stmt.expr
                .as_ref()
                .map(|e| lower_expr(e, unsupported))
                .unwrap_or_else(|| IrExpr::Unsupported {
                    reason: "Missing expression statement payload".into(),
                    span: stmt.span.clone(),
                }),
        ),
        "break" => IrStmt::Break,
        "continue" => IrStmt::Continue {
            span: stmt.span.clone(),
        },
        _ => {
            let node_kind = stmt.node_kind.clone().unwrap_or_else(|| stmt.kind.clone());
            let reason = stmt
                .reason
                .clone()
                .unwrap_or_else(|| "Unsupported statement node".into());
            unsupported.push(UnsupportedRecord {
                node_kind: node_kind.clone(),
                reason: reason.clone(),
                span: stmt.span.clone(),
            });
            IrStmt::Unsupported {
                node_kind,
                reason,
                span: stmt.span.clone(),
            }
        }
    }
}

fn lower_expr(expr: &AstExpr, unsupported: &mut Vec<UnsupportedRecord>) -> IrExpr {
    match expr.kind.as_str() {
        "intLiteral" | "floatLiteral" | "boolLiteral" | "stringLiteral" | "charLiteral" => {
            IrExpr::Literal {
                kind: expr.kind.clone(),
                text: expr.text.clone().unwrap_or_default(),
            }
        }
        "ident" => IrExpr::Ident(expr.text.clone().unwrap_or_default()),
        "binary" => IrExpr::Binary {
            op: expr.op.clone().unwrap_or_default(),
            left: Box::new(
                expr.left
                    .as_ref()
                    .map(|l| lower_expr(l, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("_missing_lhs".into())),
            ),
            right: Box::new(
                expr.right
                    .as_ref()
                    .map(|r| lower_expr(r, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("_missing_rhs".into())),
            ),
        },
        "unary" => IrExpr::Unary {
            op: expr.op.clone().unwrap_or_default(),
            operand: Box::new(
                expr.operand
                    .as_ref()
                    .map(|o| lower_expr(o, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("_missing_operand".into())),
            ),
        },
        "call" => IrExpr::Call {
            callee: Box::new(
                expr.callee
                    .as_ref()
                    .map(|c| lower_expr(c, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("_missing_callee".into())),
            ),
            args: expr.args.iter().map(|a| lower_expr(a, unsupported)).collect(),
        },
        "member" => IrExpr::Member {
            object: Box::new(
                expr.object
                    .as_ref()
                    .map(|o| lower_expr(o, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("_missing_obj".into())),
            ),
            member: expr.member.clone().unwrap_or_default(),
        },
        "index" => IrExpr::Index {
            object: Box::new(
                expr.object
                    .as_ref()
                    .map(|o| lower_expr(o, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("_missing_obj".into())),
            ),
            index: Box::new(
                expr.right
                    .as_ref()
                    .map(|r| lower_expr(r, unsupported))
                    .unwrap_or_else(|| IrExpr::Ident("0".into())),
            ),
        },
        _ => {
            let reason = expr
                .reason
                .clone()
                .unwrap_or_else(|| "Unsupported expression node".into());
            unsupported.push(UnsupportedRecord {
                node_kind: expr.text.clone().unwrap_or_else(|| expr.kind.clone()),
                reason: reason.clone(),
                span: expr.span.clone(),
            });
            IrExpr::Unsupported {
                reason,
                span: expr.span.clone(),
            }
        }
    }
}

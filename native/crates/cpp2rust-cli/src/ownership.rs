//! Conservative mutability, ownership, and unsafe-boundary analysis.
//! Replaces previous no-op stubs with concrete diagnostics and mutable-binding inference.

use crate::ir::{IrExpr, IrFunction, IrItem, IrModule, IrStmt};
use crate::protocol::SourceSpan;
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize)]
pub struct OwnershipSummary {
    pub mutable_bindings: HashSet<String>,
    pub raw_pointer_symbols: Vec<RawPointerFinding>,
    pub escape_findings: Vec<EscapeFinding>,
    pub loop_continue_findings: Vec<LoopContinueFinding>,
    pub virtual_methods: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RawPointerFinding {
    pub symbol: String,
    pub reason: String,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EscapeFinding {
    pub symbol: String,
    pub reason: String,
    pub span: Option<SourceSpan>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoopContinueFinding {
    pub symbol: String,
    pub reason: String,
    pub span: Option<SourceSpan>,
}

pub fn analyze(module: &IrModule) -> OwnershipSummary {
    let mut summary = OwnershipSummary {
        mutable_bindings: HashSet::new(),
        raw_pointer_symbols: Vec::new(),
        escape_findings: Vec::new(),
        loop_continue_findings: Vec::new(),
        virtual_methods: Vec::new(),
    };
    for item in &module.items {
        visit_item(item, &mut summary);
    }
    summary
}

fn visit_item(item: &IrItem, summary: &mut OwnershipSummary) {
    match item {
        IrItem::Namespace { items, .. } => {
            for child in items {
                visit_item(child, summary);
            }
        }
        IrItem::Struct { fields, methods, name } => {
            for f in fields {
                if f.ty.pointer_depth > 0 {
                    summary.raw_pointer_symbols.push(RawPointerFinding {
                        symbol: format!("{name}::{}", f.name),
                        reason: "Raw pointer field requires lifetime-safe borrow or Box/Option ownership.".into(),
                        span: f.span.clone(),
                    });
                }
            }
            for m in methods {
                visit_function(m, summary);
            }
        }
        IrItem::Function(f) => visit_function(f, summary),
        IrItem::GlobalVar { name, ty, span, .. } => {
            if ty.pointer_depth > 0 {
                summary.raw_pointer_symbols.push(RawPointerFinding {
                    symbol: name.clone(),
                    reason: "Global raw pointer requires explicit synchronization and ownership design.".into(),
                    span: span.clone(),
                });
            }
        }
        IrItem::Enum { .. } => {}
    }
}

struct FunctionScope {
    local_bindings: HashSet<String>,
    local_addr_aliases: HashSet<String>,
    in_for_with_step: bool,
}

fn visit_function(func: &IrFunction, summary: &mut OwnershipSummary) {
    if func.is_virtual {
        summary.virtual_methods.push(func.name.clone());
    }
    let mut fn_scope = FunctionScope {
        local_bindings: HashSet::new(),
        local_addr_aliases: HashSet::new(),
        in_for_with_step: false,
    };
    for p in &func.params {
        if p.ty.pointer_depth > 0 {
            summary.raw_pointer_symbols.push(RawPointerFinding {
                symbol: format!("{}::{}", func.name, p.name),
                reason: "Raw pointer parameter requires unsafe dereference or borrow conversion.".into(),
                span: p.span.clone(),
            });
        }
    }
    if let Some(stmts) = &func.body {
        for s in stmts {
            visit_stmt(s, &func.name, &mut fn_scope, summary);
        }
    }
}

fn local_addr_target(expr: &IrExpr, fn_scope: &FunctionScope) -> Option<String> {
    match expr {
        IrExpr::Unary { op, operand } if op == "&" => match operand.as_ref() {
            IrExpr::Ident(name) if fn_scope.local_bindings.contains(name) => Some(name.clone()),
            IrExpr::Member { object, .. } => match object.as_ref() {
                IrExpr::Ident(name) if fn_scope.local_bindings.contains(name) => Some(name.clone()),
                _ => None,
            },
            _ => None,
        },
        IrExpr::Ident(name) if fn_scope.local_addr_aliases.contains(name) => Some(name.clone()),
        _ => None,
    }
}

fn visit_stmt(
    stmt: &IrStmt,
    scope: &str,
    fn_scope: &mut FunctionScope,
    summary: &mut OwnershipSummary,
) {
    match stmt {
        IrStmt::Block(stmts) => stmts
            .iter()
            .for_each(|s| visit_stmt(s, scope, fn_scope, summary)),
        IrStmt::VarDecl { name, ty, init, span } => {
            fn_scope.local_bindings.insert(name.clone());
            if ty.pointer_depth > 0 {
                summary.raw_pointer_symbols.push(RawPointerFinding {
                    symbol: format!("{scope}::{name}"),
                    reason: "Local raw pointer binding requires manual ownership verification.".into(),
                    span: span.clone(),
                });
            }
            if let Some(e) = init {
                if local_addr_target(e, fn_scope).is_some() {
                    fn_scope.local_addr_aliases.insert(name.clone());
                }
                visit_expr(e, summary);
            }
        }
        IrStmt::Return { expr: Some(e), span } => {
            if let Some(target) = local_addr_target(e, fn_scope) {
                summary.escape_findings.push(EscapeFinding {
                    symbol: format!("{scope}::{target}"),
                    reason: "Returning address or reference to a stack-local binding creates a dangling borrow in Rust.".into(),
                    span: span.clone(),
                });
            }
            visit_expr(e, summary);
        }
        IrStmt::Return { expr: None, .. } | IrStmt::Break | IrStmt::Unsupported { .. } => {}
        IrStmt::Continue { span } => {
            if fn_scope.in_for_with_step {
                summary.loop_continue_findings.push(LoopContinueFinding {
                    symbol: scope.to_string(),
                    reason: "continue inside a lowered C++ for-loop with a step expression would skip the step update in a while-loop lowering.".into(),
                    span: span.clone(),
                });
            }
        }
        IrStmt::Expr(e) => visit_expr(e, summary),
        IrStmt::If { cond, then_branch, else_branch } => {
            visit_expr(cond, summary);
            visit_stmt(then_branch, scope, fn_scope, summary);
            if let Some(el) = else_branch {
                visit_stmt(el, scope, fn_scope, summary);
            }
        }
        IrStmt::While { cond, body } => {
            visit_expr(cond, summary);
            let prev = fn_scope.in_for_with_step;
            fn_scope.in_for_with_step = false;
            visit_stmt(body, scope, fn_scope, summary);
            fn_scope.in_for_with_step = prev;
        }
        IrStmt::For { init, cond, step, body } => {
            if let Some(i) = init {
                visit_stmt(i, scope, fn_scope, summary);
            }
            if let Some(c) = cond {
                visit_expr(c, summary);
            }
            let prev = fn_scope.in_for_with_step;
            fn_scope.in_for_with_step = step.is_some();
            visit_stmt(body, scope, fn_scope, summary);
            fn_scope.in_for_with_step = prev;
            if let Some(st) = step {
                visit_expr(st, summary);
            }
        }
    }
}

fn visit_expr(expr: &IrExpr, summary: &mut OwnershipSummary) {
    match expr {
        IrExpr::Binary { op, left, right } => {
            if matches!(
                op.as_str(),
                "=" | "+=" | "-=" | "*=" | "/=" | "%=" | "&=" | "|=" | "^=" | "<<=" | ">>="
            ) {
                if let IrExpr::Ident(name) = left.as_ref() {
                    summary.mutable_bindings.insert(name.clone());
                }
            }
            visit_expr(left, summary);
            visit_expr(right, summary);
        }
        IrExpr::Unary { op, operand } => {
            if matches!(op.as_str(), "++" | "--") {
                if let IrExpr::Ident(name) = operand.as_ref() {
                    summary.mutable_bindings.insert(name.clone());
                }
            }
            visit_expr(operand, summary);
        }
        IrExpr::Call { callee, args } => {
            visit_expr(callee, summary);
            args.iter().for_each(|a| visit_expr(a, summary));
        }
        IrExpr::Member { object, .. } => visit_expr(object, summary),
        IrExpr::Index { object, index } => {
            visit_expr(object, summary);
            visit_expr(index, summary);
        }
        IrExpr::Literal { .. } | IrExpr::Ident(_) | IrExpr::Unsupported { .. } => {}
    }
}

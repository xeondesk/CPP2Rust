//! Deterministic Rust code generator for the documented procedural/value-type subset.
//! Fails closed in Strict Mode whenever unsupported nodes or raw pointers appear.

use crate::ir::{IrExpr, IrFunction, IrItem, IrModule, IrStmt};
use crate::ownership::OwnershipSummary;
use crate::protocol::{SCHEMA_VERSION, TypeRef};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConversionMode {
    Safe,
    Compat,
    Strict,
}

#[derive(Debug, Clone, Serialize)]
pub struct GeneratedArtifact {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConversionReport {
    pub schema_version: String,
    pub source_file: String,
    pub target_triple: String,
    pub edition: String,
    pub blocked: bool,
    pub unsupported_count: usize,
    pub raw_pointer_count: usize,
    pub escape_finding_count: usize,
    pub loop_continue_finding_count: usize,
    pub unsafe_blocks_emitted: usize,
    pub diagnostics: Vec<String>,
}

pub fn generate_project(
    project_name: &str,
    edition: &str,
    mode: ConversionMode,
    module: &IrModule,
    ownership: &OwnershipSummary,
) -> (Vec<GeneratedArtifact>, ConversionReport) {
    let mut diagnostics = Vec::new();
    let mut unsafe_blocks = 0usize;

    for u in &module.unsupported {
        diagnostics.push(format!("UNSUPPORTED [{}]: {}", u.node_kind, u.reason));
    }
    for ptr in &ownership.raw_pointer_symbols {
        diagnostics.push(format!("RAW_PTR [{}]: {}", ptr.symbol, ptr.reason));
    }
    for esc in &ownership.escape_findings {
        diagnostics.push(format!("ESCAPE [{}]: {}", esc.symbol, esc.reason));
    }
    for lc in &ownership.loop_continue_findings {
        diagnostics.push(format!("LOOP_CONTINUE [{}]: {}", lc.symbol, lc.reason));
    }

    let blocked = mode == ConversionMode::Strict
        && (!module.unsupported.is_empty()
            || !ownership.raw_pointer_symbols.is_empty()
            || !ownership.escape_findings.is_empty()
            || !ownership.loop_continue_findings.is_empty());

    let report = ConversionReport {
        schema_version: SCHEMA_VERSION.into(),
        source_file: module.source_file.clone(),
        target_triple: module.target_triple.clone(),
        edition: edition.into(),
        blocked,
        unsupported_count: module.unsupported.len(),
        raw_pointer_count: ownership.raw_pointer_symbols.len(),
        escape_finding_count: ownership.escape_findings.len(),
        loop_continue_finding_count: ownership.loop_continue_findings.len(),
        unsafe_blocks_emitted: unsafe_blocks,
        diagnostics,
    };

    if blocked {
        return (vec![], report);
    }

    let mut body = String::new();
    body.push_str("// Generated deterministically by cpp2rust-cli (schema v1.0, zero AI)\n");
    body.push_str(&format!("// Source: {}\n\n", module.source_file));

    for item in &module.items {
        emit_item(
            item,
            ownership,
            mode,
            &module.target_triple,
            0,
            &mut body,
            &mut unsafe_blocks,
        );
        body.push('\n');
    }

    let safe_name = project_name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect::<String>();

    let cargo_toml = format!(
        "[package]\nname = \"{}\"\nversion = \"0.1.0\"\nedition = \"{edition}\"\n\n[dependencies]\n",
        if safe_name.is_empty() { "cpp2rust_output" } else { &safe_name }
    );

    let has_main = module
        .items
        .iter()
        .any(|i| matches!(i, IrItem::Function(f) if f.name == "main"));
    let rs_path = if has_main { "src/main.rs" } else { "src/lib.rs" };

    let mut final_report = report;
    final_report.unsafe_blocks_emitted = unsafe_blocks;
    let report_json = serde_json::to_string_pretty(&final_report).unwrap_or_else(|_| "{}".into());

    (
        vec![
            GeneratedArtifact { path: "Cargo.toml".into(), content: cargo_toml },
            GeneratedArtifact { path: rs_path.into(), content: body },
            GeneratedArtifact { path: "conversion-report.json".into(), content: report_json },
        ],
        final_report,
    )
}

fn map_type(ty: &TypeRef, mode: ConversionMode, target_triple: &str) -> String {
    let base = match ty.base.as_str() {
        "void" => "()".to_string(),
        "bool" => "bool".to_string(),
        "char" => "i8".to_string(),
        "unsigned char" => "u8".to_string(),
        "short" => "i16".to_string(),
        "unsigned short" => "u16".to_string(),
        "int" => "i32".to_string(),
        "unsigned int" => "u32".to_string(),
        "long" => {
            if target_triple.contains("windows") {
                "i32".to_string()
            } else {
                "i64".to_string()
            }
        }
        "unsigned long" => {
            if target_triple.contains("windows") {
                "u32".to_string()
            } else {
                "u64".to_string()
            }
        }
        "long long" => "i64".to_string(),
        "unsigned long long" => "u64".to_string(),
        "float" => "f32".to_string(),
        "double" => "f64".to_string(),
        "size_t" | "std::size_t" => "usize".to_string(),
        other => other.replace("::", "_"),
    };

    if ty.pointer_depth > 0 {
        let mut out = base;
        for _ in 0..ty.pointer_depth {
            out = match (mode, ty.is_const) {
                (ConversionMode::Compat, true) => format!("*const {out}"),
                (ConversionMode::Compat, false) => format!("*mut {out}"),
                (_, true) => format!("Option<&{out}>"),
                (_, false) => format!("Option<&mut {out}>"),
            };
        }
        out
    } else if ty.is_ref {
        if ty.is_const { format!("&{base}") } else { format!("&mut {base}") }
    } else {
        base
    }
}

fn emit_item(
    item: &IrItem,
    ownership: &OwnershipSummary,
    mode: ConversionMode,
    target_triple: &str,
    indent: usize,
    out: &mut String,
    unsafe_blocks: &mut usize,
) {
    let pad = "    ".repeat(indent);
    match item {
        IrItem::Namespace { name, items } => {
            out.push_str(&format!("{pad}pub mod {name} {{\n"));
            for child in items {
                emit_item(
                    child,
                    ownership,
                    mode,
                    target_triple,
                    indent + 1,
                    out,
                    unsafe_blocks,
                );
            }
            out.push_str(&format!("{pad}}}\n"));
        }
        IrItem::Struct { name, fields, methods } => {
            out.push_str(&format!("{pad}#[derive(Debug, Clone)]\n"));
            out.push_str(&format!("{pad}pub struct {name} {{\n"));
            for f in fields {
                let vis = if f.is_public { "pub " } else { "" };
                let ty = map_type(&f.ty, mode, target_triple);
                out.push_str(&format!("{pad}    {vis}{}: {ty},\n", f.name));
            }
            out.push_str(&format!("{pad}}}\n"));
            if !methods.is_empty() {
                out.push_str(&format!("\n{pad}impl {name} {{\n"));
                for m in methods {
                    emit_fn(
                        m,
                        true,
                        ownership,
                        mode,
                        target_triple,
                        indent + 1,
                        out,
                        unsafe_blocks,
                    );
                }
                out.push_str(&format!("{pad}}}\n"));
            }
        }
        IrItem::Enum { name, variants } => {
            out.push_str(&format!("{pad}#[derive(Debug, Clone, Copy, PartialEq, Eq)]\n"));
            out.push_str(&format!("{pad}pub enum {name} {{\n"));
            for (vname, val) in variants {
                match val {
                    Some(v) => out.push_str(&format!("{pad}    {vname} = {v},\n")),
                    None => out.push_str(&format!("{pad}    {vname},\n")),
                }
            }
            out.push_str(&format!("{pad}}}\n"));
        }
        IrItem::Function(f) => {
            emit_fn(f, false, ownership, mode, target_triple, indent, out, unsafe_blocks);
        }
        IrItem::GlobalVar { name, ty, init, .. } => {
            let rust_ty = map_type(ty, mode, target_triple);
            let val = init
                .as_ref()
                .map(|e| emit_expr(e, mode, unsafe_blocks))
                .unwrap_or_else(|| "Default::default()".into());
            out.push_str(&format!("{pad}pub const {name}: {rust_ty} = {val};\n"));
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn emit_fn(
    f: &IrFunction,
    is_method: bool,
    ownership: &OwnershipSummary,
    mode: ConversionMode,
    target_triple: &str,
    indent: usize,
    out: &mut String,
    unsafe_blocks: &mut usize,
) {
    let pad = "    ".repeat(indent);
    let mut params = Vec::new();
    if is_method && !f.is_static {
        params.push(if f.is_const_method { "&self".into() } else { "&mut self".into() });
    }
    for p in &f.params {
        let rust_ty = map_type(&p.ty, mode, target_triple);
        params.push(format!("{}: {rust_ty}", p.name));
    }
    let ret = map_type(&f.return_type, mode, target_triple);
    let ret_sig = if ret == "()" || f.name == "main" {
        String::new()
    } else {
        format!(" -> {ret}")
    };
    let vis = if f.name == "main" { "" } else { "pub " };
    match &f.body {
        Some(stmts) => {
            out.push_str(&format!("{pad}{vis}fn {}({}){ret_sig} {{\n", f.name, params.join(", ")));
            for s in stmts {
                emit_stmt(s, ownership, mode, target_triple, indent + 1, out, unsafe_blocks);
            }
            out.push_str(&format!("{pad}}}\n"));
        }
        None => {
            out.push_str(&format!("{pad}// Declaration only (no body in AST)\n"));
            out.push_str(&format!("{pad}{vis}fn {}({}){ret_sig};\n", f.name, params.join(", ")));
        }
    }
}

fn emit_stmt(
    stmt: &IrStmt,
    ownership: &OwnershipSummary,
    mode: ConversionMode,
    target_triple: &str,
    indent: usize,
    out: &mut String,
    unsafe_blocks: &mut usize,
) {
    let pad = "    ".repeat(indent);
    match stmt {
        IrStmt::Block(stmts) => {
            out.push_str(&format!("{pad}{{\n"));
            for s in stmts {
                emit_stmt(s, ownership, mode, target_triple, indent + 1, out, unsafe_blocks);
            }
            out.push_str(&format!("{pad}}}\n"));
        }
        IrStmt::VarDecl { name, ty, init, .. } => {
            let mut_kw = if ownership.mutable_bindings.contains(name) { "mut " } else { "" };
            let rust_ty = map_type(ty, mode, target_triple);
            let ty_ann = if ty.base == "auto" { String::new() } else { format!(": {rust_ty}") };
            match init {
                Some(e) => out.push_str(&format!(
                    "{pad}let {mut_kw}{name}{ty_ann} = {};\n",
                    emit_expr(e, mode, unsafe_blocks)
                )),
                None => out.push_str(&format!("{pad}let {mut_kw}{name}{ty_ann};\n")),
            }
        }
        IrStmt::Return { expr: Some(e), .. } => {
            out.push_str(&format!("{pad}return {};\n", emit_expr(e, mode, unsafe_blocks)));
        }
        IrStmt::Return { expr: None, .. } => out.push_str(&format!("{pad}return;\n")),
        IrStmt::If { cond, then_branch, else_branch } => {
            out.push_str(&format!("{pad}if {} {{\n", emit_expr(cond, mode, unsafe_blocks)));
            emit_stmt(then_branch, ownership, mode, target_triple, indent + 1, out, unsafe_blocks);
            out.push_str(&format!("{pad}}}"));
            if let Some(el) = else_branch {
                out.push_str(" else {\n");
                emit_stmt(el, ownership, mode, target_triple, indent + 1, out, unsafe_blocks);
                out.push_str(&format!("{pad}}}"));
            }
            out.push('\n');
        }
        IrStmt::While { cond, body } => {
            out.push_str(&format!("{pad}while {} {{\n", emit_expr(cond, mode, unsafe_blocks)));
            emit_stmt(body, ownership, mode, target_triple, indent + 1, out, unsafe_blocks);
            out.push_str(&format!("{pad}}}\n"));
        }
        IrStmt::For { init, cond, step, body } => {
            out.push_str(&format!("{pad}{{\n"));
            if let Some(i) = init {
                emit_stmt(i, ownership, mode, target_triple, indent + 1, out, unsafe_blocks);
            }
            let cond_src = cond
                .as_ref()
                .map(|c| emit_expr(c, mode, unsafe_blocks))
                .unwrap_or_else(|| "true".into());
            out.push_str(&format!("{pad}    while {cond_src} {{\n"));
            emit_stmt(body, ownership, mode, target_triple, indent + 2, out, unsafe_blocks);
            if let Some(st) = step {
                out.push_str(&format!(
                    "{pad}        {};\n",
                    emit_expr(st, mode, unsafe_blocks)
                ));
            }
            out.push_str(&format!("{pad}    }}\n"));
            out.push_str(&format!("{pad}}}\n"));
        }
        IrStmt::Expr(e) => out.push_str(&format!("{pad}{};\n", emit_expr(e, mode, unsafe_blocks))),
        IrStmt::Break => out.push_str(&format!("{pad}break;\n")),
        IrStmt::Continue { .. } => out.push_str(&format!("{pad}continue;\n")),
        IrStmt::Unsupported { node_kind, reason, .. } => {
            out.push_str(&format!("{pad}unimplemented!(\"cpp2rust unsupported {node_kind}: {reason}\");\n"));
        }
    }
}

fn emit_expr(expr: &IrExpr, mode: ConversionMode, unsafe_blocks: &mut usize) -> String {
    match expr {
        IrExpr::Literal { kind, text } => {
            if kind == "stringLiteral" {
                format!("\"{}\".to_string()", text.replace('\\', "\\\\").replace('"', "\\\""))
            } else {
                text.clone()
            }
        }
        IrExpr::Ident(n) => n.clone(),
        IrExpr::Binary { op, left, right } => {
            format!("{} {op} {}", emit_expr(left, mode, unsafe_blocks), emit_expr(right, mode, unsafe_blocks))
        }
        IrExpr::Unary { op, operand } => {
            let inner = emit_expr(operand, mode, unsafe_blocks);
            if op == "++" {
                format!("{inner} += 1")
            } else if op == "--" {
                format!("{inner} -= 1")
            } else if op == "*" && mode == ConversionMode::Compat {
                *unsafe_blocks += 1;
                format!("/* SAFETY: raw pointer deref preserved from C++ */ unsafe {{ *{inner} }}")
            } else {
                format!("{op}{inner}")
            }
        }
        IrExpr::Call { callee, args } => {
            let a = args.iter().map(|x| emit_expr(x, mode, unsafe_blocks)).collect::<Vec<_>>().join(", ");
            format!("{}({a})", emit_expr(callee, mode, unsafe_blocks))
        }
        IrExpr::Member { object, member } => {
            format!("{}.{member}", emit_expr(object, mode, unsafe_blocks))
        }
        IrExpr::Index { object, index } => {
            format!("{}[{} as usize]", emit_expr(object, mode, unsafe_blocks), emit_expr(index, mode, unsafe_blocks))
        }
        IrExpr::Unsupported { reason, .. } => format!("todo!(\"{reason}\")"),
    }
}

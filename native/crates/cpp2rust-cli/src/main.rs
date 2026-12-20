use cpp2rust_cli::codegen::{ConversionMode, generate_project};
use cpp2rust_cli::ir::lower_document;
use cpp2rust_cli::ownership::analyze;
use cpp2rust_cli::protocol::{SCHEMA_VERSION, parse_ast_document};
use std::env;
use std::fs;
use std::path::PathBuf;
use std::process;

fn usage() {
    eprintln!(
        "cpp2rust 0.1.0 (schema v{SCHEMA_VERSION}, deterministic, zero AI)\n\
         Usage:\n  \
           cpp2rust --ast-json <path> -o <outdir> [--mode safe|compat|strict] [--edition 2021|2024] [--name <pkg>]"
    );
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "--help" || a == "-h") {
        usage();
        process::exit(0);
    }

    let mut ast_path: Option<PathBuf> = None;
    let mut out_dir: Option<PathBuf> = None;
    let mut mode = ConversionMode::Safe;
    let mut edition = "2024".to_string();
    let mut pkg_name = "cpp2rust_output".to_string();

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--ast-json" => {
                i += 1;
                ast_path = args.get(i).map(PathBuf::from);
            }
            "-o" | "--out" => {
                i += 1;
                out_dir = args.get(i).map(PathBuf::from);
            }
            "--mode" => {
                i += 1;
                mode = match args.get(i).map(String::as_str) {
                    Some("strict") => ConversionMode::Strict,
                    Some("compat") => ConversionMode::Compat,
                    _ => ConversionMode::Safe,
                };
            }
            "--strict" => mode = ConversionMode::Strict,
            "--edition" => {
                i += 1;
                if let Some(ed) = args.get(i) {
                    edition = ed.clone();
                }
            }
            "--name" => {
                i += 1;
                if let Some(n) = args.get(i) {
                    pkg_name = n.clone();
                }
            }
            other => {
                eprintln!("Unknown argument: {other}");
                usage();
                process::exit(2);
            }
        }
        i += 1;
    }

    let ast_path = ast_path.unwrap_or_else(|| {
        eprintln!("Missing required --ast-json <path> argument.");
        process::exit(2);
    });
    let out_dir = out_dir.unwrap_or_else(|| PathBuf::from("cpp2rust_out"));

    let raw = fs::read_to_string(&ast_path).unwrap_or_else(|e| {
        eprintln!("Failed to read {}: {e}", ast_path.display());
        process::exit(1);
    });
    let doc = parse_ast_document(&raw).unwrap_or_else(|e| {
        eprintln!("{e}");
        process::exit(1);
    });
    let modules = lower_document(&doc);
    let Some(first) = modules.first() else {
        eprintln!("No translation units present in AST document.");
        process::exit(1);
    };
    let ownership = analyze(first);
    let (artifacts, report) = generate_project(&pkg_name, &edition, mode, first, &ownership);

    if report.blocked {
        eprintln!(
            "Strict Mode blocked output: {} unsupported node(s), {} raw pointer finding(s).",
            report.unsupported_count, report.raw_pointer_count
        );
        for d in &report.diagnostics {
            eprintln!("  - {d}");
        }
        process::exit(3);
    }

    for art in artifacts {
        let dest = out_dir.join(&art.path);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).expect("create output directory");
        }
        fs::write(&dest, art.content).expect("write generated artifact");
    }
    println!(
        "Generated Rust crate in {} (schema v{SCHEMA_VERSION}, edition {edition}, {} unsafe block(s)).",
        out_dir.display(),
        report.unsafe_blocks_emitted
    );
}

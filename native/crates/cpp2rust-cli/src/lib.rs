pub mod codegen;
pub mod ir;
pub mod ownership;
pub mod protocol;
pub mod verify;

#[cfg(test)]
mod tests {
    use super::codegen::{ConversionMode, generate_project};
    use super::ir::lower_document;
    use super::ownership::analyze;
    use super::protocol::{SCHEMA_VERSION, parse_ast_document};
    use super::verify::{StderrPolicy, compare_outputs};

    const SAMPLE_AST: &str = r#"{
      "schemaVersion": "1.0",
      "producer": "unit-test",
      "targetTriple": "x86_64-unknown-linux-gnu",
      "workingDirectory": ".",
      "arguments": [],
      "diagnostics": [],
      "translationUnits": [{
        "sourceFile": "src/math.cpp",
        "declarations": [
          {
            "kind": "record",
            "name": "Pair",
            "isClass": false,
            "fields": [
              { "name": "x", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false }, "isPublic": true, "isConst": false },
              { "name": "y", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false }, "isPublic": true, "isConst": false }
            ],
            "methods": []
          },
          {
            "kind": "function",
            "name": "add_scaled",
            "returnType": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false },
            "params": [
              { "name": "a", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false } },
              { "name": "b", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false } }
            ],
            "body": {
              "kind": "block",
              "stmts": [
                {
                  "kind": "varDecl",
                  "name": "acc",
                  "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false },
                  "init": { "kind": "binary", "op": "+", "left": { "kind": "ident", "text": "a" }, "right": { "kind": "ident", "text": "b" } }
                },
                {
                  "kind": "expr",
                  "expr": { "kind": "binary", "op": "+=", "left": { "kind": "ident", "text": "acc" }, "right": { "kind": "intLiteral", "text": "1" } }
                },
                {
                  "kind": "return",
                  "expr": { "kind": "ident", "text": "acc" }
                }
              ]
            }
          }
        ]
      }]
    }"#;

    #[test]
    fn lowers_fields_params_mutability_and_body() {
        let doc = parse_ast_document(SAMPLE_AST).expect("valid AST v1.0");
        assert_eq!(doc.schema_version, SCHEMA_VERSION);
        let ir = lower_document(&doc);
        let ownership = analyze(&ir[0]);
        assert!(ownership.mutable_bindings.contains("acc"));
        let (artifacts, report) = generate_project("math_pkg", "2024", ConversionMode::Strict, &ir[0], &ownership);
        assert!(!report.blocked);
        let lib_rs = artifacts.iter().find(|a| a.path == "src/lib.rs").expect("lib.rs");
        assert!(lib_rs.content.contains("pub x: i32,"));
        assert!(lib_rs.content.contains("pub fn add_scaled(a: i32, b: i32) -> i32"));
        assert!(lib_rs.content.contains("let mut acc: i32 = a + b;"));
        assert!(lib_rs.content.contains("return acc;"));
    }

    #[test]
    fn strict_mode_blocks_unsupported_nodes() {
        let doc_with_unsupported = SAMPLE_AST.replace(
            r#""declarations": ["#,
            r#""declarations": [{ "kind": "unsupported", "nodeKind": "ConceptDecl", "reason": "C++20 concept not lowered" },"#,
        );
        let doc = parse_ast_document(&doc_with_unsupported).expect("valid AST JSON");
        let ir = lower_document(&doc);
        let ownership = analyze(&ir[0]);
        let (artifacts, report) =
            generate_project("math_pkg", "2024", ConversionMode::Strict, &ir[0], &ownership);
        assert!(report.blocked);
        assert!(artifacts.is_empty());
        assert_eq!(report.unsupported_count, 1);
    }

    #[test]
    fn differential_stderr_policy_toggle() {
        let strict = compare_outputs(0, "ok\n", "warnA", 0, "ok\n", "warnB", StderrPolicy::Strict);
        assert!(!strict.equivalent_for_inputs);
        let ignored = compare_outputs(0, "ok\n", "warnA", 0, "ok\n", "warnB", StderrPolicy::Ignore);
        assert!(ignored.equivalent_for_inputs);
    }

    #[test]
    fn lowers_for_loop_without_dropping_step() {
        let ast = r#"{
          "schemaVersion": "1.0",
          "producer": "unit-test",
          "targetTriple": "x86_64-unknown-linux-gnu",
          "workingDirectory": ".",
          "arguments": [],
          "diagnostics": [],
          "translationUnits": [{
            "sourceFile": "src/sum.cpp",
            "declarations": [{
              "kind": "function",
              "name": "sum_to",
              "returnType": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false },
              "params": [{ "name": "n", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false } }],
              "body": {
                "kind": "block",
                "stmts": [
                  { "kind": "varDecl", "name": "total", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false }, "init": { "kind": "intLiteral", "text": "0" } },
                  {
                    "kind": "for",
                    "forInit": { "kind": "varDecl", "name": "i", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false }, "init": { "kind": "intLiteral", "text": "0" } },
                    "cond": { "kind": "binary", "op": "<", "left": { "kind": "ident", "text": "i" }, "right": { "kind": "ident", "text": "n" } },
                    "forStep": { "kind": "unary", "op": "++", "operand": { "kind": "ident", "text": "i" } },
                    "body": { "kind": "block", "stmts": [{ "kind": "expr", "expr": { "kind": "binary", "op": "+=", "left": { "kind": "ident", "text": "total" }, "right": { "kind": "ident", "text": "i" } } }] }
                  },
                  { "kind": "return", "expr": { "kind": "ident", "text": "total" } }
                ]
              }
            }]
          }]
        }"#;
        let doc = parse_ast_document(ast).expect("valid AST v1.0");
        let ir = lower_document(&doc);
        let ownership = analyze(&ir[0]);
        assert!(ownership.mutable_bindings.contains("i"));
        assert!(ownership.mutable_bindings.contains("total"));
        let (artifacts, report) = generate_project("sum_pkg", "2024", ConversionMode::Strict, &ir[0], &ownership);
        assert!(!report.blocked);
        let lib_rs = artifacts.iter().find(|a| a.path == "src/lib.rs").expect("lib.rs");
        assert!(lib_rs.content.contains("let mut i: i32 = 0;"));
        assert!(lib_rs.content.contains("while i < n"));
        assert!(lib_rs.content.contains("i += 1;"));
    }

    #[test]
    fn strict_mode_blocks_local_escape_return() {
        let ast = r#"{
          "schemaVersion": "1.0",
          "producer": "unit-test",
          "targetTriple": "x86_64-unknown-linux-gnu",
          "workingDirectory": ".",
          "arguments": [],
          "diagnostics": [],
          "translationUnits": [{
            "sourceFile": "src/dangle.cpp",
            "declarations": [{
              "kind": "function",
              "name": "dangling",
              "returnType": { "raw": "int&", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": true },
              "params": [],
              "body": {
                "kind": "block",
                "stmts": [
                  { "kind": "varDecl", "name": "local_val", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false }, "init": { "kind": "intLiteral", "text": "42" } },
                  { "kind": "return", "expr": { "kind": "unary", "op": "&", "operand": { "kind": "ident", "text": "local_val" } } }
                ]
              }
            }]
          }]
        }"#;
        let doc = parse_ast_document(ast).expect("valid AST v1.0");
        let ir = lower_document(&doc);
        let ownership = analyze(&ir[0]);
        assert_eq!(ownership.escape_findings.len(), 1);
        let (artifacts, report) = generate_project("dangle_pkg", "2024", ConversionMode::Strict, &ir[0], &ownership);
        assert!(report.blocked);
        assert_eq!(report.escape_finding_count, 1);
        assert!(artifacts.is_empty());
    }

    #[test]
    fn strict_mode_blocks_continue_in_lowered_for_loop() {
        let ast = r#"{
          "schemaVersion": "1.0",
          "producer": "unit-test",
          "targetTriple": "x86_64-unknown-linux-gnu",
          "workingDirectory": ".",
          "arguments": [],
          "diagnostics": [],
          "translationUnits": [{
            "sourceFile": "src/skip.cpp",
            "declarations": [{
              "kind": "function",
              "name": "skip_odd",
              "returnType": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false },
              "params": [{ "name": "n", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false } }],
              "body": {
                "kind": "block",
                "stmts": [{
                  "kind": "for",
                  "forInit": { "kind": "varDecl", "name": "i", "type": { "raw": "int", "base": "int", "isConst": false, "pointerDepth": 0, "isRef": false }, "init": { "kind": "intLiteral", "text": "0" } },
                  "cond": { "kind": "binary", "op": "<", "left": { "kind": "ident", "text": "i" }, "right": { "kind": "ident", "text": "n" } },
                  "forStep": { "kind": "unary", "op": "++", "operand": { "kind": "ident", "text": "i" } },
                  "body": { "kind": "block", "stmts": [{ "kind": "continue", "span": { "file": "src/skip.cpp", "line": 4, "column": 5 } }] }
                }]
              }
            }]
          }]
        }"#;
        let doc = parse_ast_document(ast).expect("valid AST v1.0");
        let ir = lower_document(&doc);
        let ownership = analyze(&ir[0]);
        assert_eq!(ownership.loop_continue_findings.len(), 1);
        assert_eq!(ownership.loop_continue_findings[0].span.as_ref().unwrap().line, 4);
        let (artifacts, report) = generate_project("skip_pkg", "2024", ConversionMode::Strict, &ir[0], &ownership);
        assert!(report.blocked);
        assert_eq!(report.loop_continue_finding_count, 1);
        assert!(artifacts.is_empty());
    }
}

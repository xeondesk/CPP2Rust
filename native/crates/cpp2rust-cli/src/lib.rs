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
}

//! Differential comparison helper respecting configurable stderr equivalence policy.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StderrPolicy {
    Strict,
    Ignore,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffOutcome {
    pub equivalent_for_inputs: bool,
    pub exit_code_match: bool,
    pub stdout_match: bool,
    pub stderr_match: bool,
    pub stderr_policy: StderrPolicy,
    pub verdict_label: String,
}

pub fn compare_outputs(
    cpp_exit: i32,
    cpp_stdout: &str,
    cpp_stderr: &str,
    rust_exit: i32,
    rust_stdout: &str,
    rust_stderr: &str,
    policy: StderrPolicy,
) -> DiffOutcome {
    let exit_code_match = cpp_exit == rust_exit;
    let stdout_match = cpp_stdout == rust_stdout;
    let stderr_match = cpp_stderr == rust_stderr;
    let equivalent_for_inputs = exit_code_match
        && stdout_match
        && (policy == StderrPolicy::Ignore || stderr_match);

    let verdict_label = if equivalent_for_inputs {
        if !stderr_match && policy == StderrPolicy::Ignore {
            "Equivalent for supplied test inputs (stderr ignored)".into()
        } else {
            "Equivalent for supplied test inputs".into()
        }
    } else if !exit_code_match {
        "Mismatch: exit codes differ".into()
    } else if !stdout_match {
        "Mismatch: stdout differs".into()
    } else {
        "Mismatch: stderr differs (strict policy)".into()
    };

    DiffOutcome {
        equivalent_for_inputs,
        exit_code_match,
        stdout_match,
        stderr_match,
        stderr_policy: policy,
        verdict_label,
    }
}

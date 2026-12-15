//! Runs the real SDK on the cases of docs/CONTRACT.md. No network, keys or wallet database.

use serde_json::{Value, json};
use zbench_zcash_adapter::{SDK_VERSION, handle_line};

const PAYMENT: u64 = 100_000_000;

fn request(profile: &str, allowed: &[&str], notes: &[(u32, &str, u64)]) -> Value {
    let notes: Vec<Value> = notes
        .iter()
        .map(|(id, pool, zat)| json!({"id": id, "pool": pool, "zat": zat}))
        .collect();
    json!({
        "v": 1,
        "request_id": "r1",
        "profile": profile,
        "case": {
            "v": 1,
            "id": "test",
            "context": "nu63-main-3500000",
            "allowed": allowed,
            "payment": {"to_pool": "ironwood", "zat": PAYMENT},
            "notes": notes,
        },
    })
}

fn answer(request: &Value) -> Value {
    serde_json::to_value(handle_line(&request.to_string())).unwrap()
}

fn pool_001(profile: &str, allowed: &[&str]) -> Value {
    request(
        profile,
        allowed,
        &[
            (1, "ironwood", 55_000_000),
            (2, "ironwood", 35_000_000),
            (3, "sapling", 20_000_000),
        ],
    )
}

fn selected_ids(response: &Value) -> Vec<u64> {
    assert_eq!(response["status"], "planned", "{response}");
    let ids = response["selected_ids"].as_array().unwrap();
    ids.iter().map(|id| id.as_u64().unwrap()).collect()
}

/// Selected inputs must equal the payment, all change and the fee.
fn assert_balances(request: &Value, response: &Value) {
    let ids = selected_ids(response);
    let inputs: u64 = request["case"]["notes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|note| ids.contains(&note["id"].as_u64().unwrap()))
        .map(|note| note["zat"].as_u64().unwrap())
        .sum();
    let change: u64 = response["change"]
        .as_array()
        .unwrap()
        .iter()
        .map(|output| output["zat"].as_u64().unwrap())
        .sum();
    let fee = response["fee_zat"].as_u64().unwrap();
    assert_eq!(response["payment"], request["case"]["payment"]);
    assert_eq!(inputs, PAYMENT + change + fee, "{response}");
}

#[test]
fn t1_the_restriction_refuses_the_payment() {
    let response = answer(&pool_001("respect", &["ironwood"]));
    assert_eq!(response["source"], "sdk");
    assert_eq!(response["effective_allowed"], json!(["ironwood"]));
    assert_eq!(response["status"], "insufficient", "{response}");
    assert_eq!(response["available_zat"], 90_000_000);
    assert!(response["required_zat"].as_u64().unwrap() > PAYMENT);
}

#[test]
fn t2_the_lost_setting_spends_the_forbidden_note() {
    let request = pool_001("drop-setting", &["ironwood"]);
    let response = answer(&request);
    assert_eq!(response["source"], "sdk");
    assert_eq!(
        response["effective_allowed"],
        json!(["ironwood", "sapling"])
    );
    assert!(selected_ids(&response).contains(&3), "{response}");
    assert_balances(&request, &response);
}

#[test]
fn t3_a_funded_payment_stays_in_the_permitted_pool() {
    let notes = [(1, "ironwood", 55_000_000), (2, "ironwood", 55_000_000)];
    let request = request("respect", &["ironwood"], &notes);
    let response = answer(&request);
    assert_balances(&request, &response);
}

#[test]
fn t4_mixing_is_planned_when_the_user_allows_both_pools() {
    let request = pool_001("respect", &["ironwood", "sapling"]);
    let response = answer(&request);
    assert!(selected_ids(&response).contains(&3), "{response}");
    assert_balances(&request, &response);
}

#[test]
fn bad_input_never_looks_like_an_sdk_answer() {
    let valid = pool_001("respect", &["ironwood"]);
    let with = |pointer: &str, value: Value| {
        let mut request = valid.clone();
        *request.pointer_mut(pointer).unwrap() = value;
        request.to_string()
    };
    let too_many: Vec<_> = (1..=65)
        .map(|id| json!({"id": id, "pool": "ironwood", "zat": 1}))
        .collect();
    let cases = [
        ("error", with("/request_id", json!(""))),
        ("error", with("/case/id", json!("   "))),
        ("error", with("/case/notes/1/id", json!(1))),
        ("error", with("/case/notes/1/id", json!(0))),
        ("error", with("/case/notes/1/id", json!(4_294_967_296u64))),
        ("error", with("/case/notes/1/zat", json!(0))),
        ("error", with("/case/notes/1/zat", json!(-5))),
        ("error", with("/case/notes/1/zat", json!(0.5))),
        ("error", with("/case/notes/1/zat", json!(u64::MAX))),
        (
            "error",
            with("/case/notes/1/zat", json!(2_100_000_000_000_000u64)),
        ),
        ("error", with("/case/payment/zat", json!(0))),
        ("error", with("/case/notes/1/pool", json!("orchard"))),
        ("error", with("/case/notes", json!([]))),
        ("error", with("/case/notes", json!(too_many))),
        ("error", with("/case/allowed", json!([]))),
        (
            "error",
            with("/case/allowed", json!(["sapling", "sapling"])),
        ),
        ("error", valid.to_string().replacen('{', r#"{"v":1,"#, 1)),
        ("error", valid.to_string()[..40].to_owned()),
        ("error", String::new()),
        ("unsupported", with("/v", json!(2))),
        ("unsupported", with("/case/v", json!(2))),
        ("unsupported", with("/case/context", json!("other"))),
        (
            "unsupported",
            with("/case/payment/to_pool", json!("sapling")),
        ),
        ("unsupported", with("/profile", json!("other"))),
    ];
    for (status, line) in cases {
        let response = serde_json::to_value(handle_line(&line)).unwrap();
        assert_eq!(response["status"], status, "{line}\n{response}");
        assert_eq!(response["source"], Value::Null, "{line}");
    }
}

#[test]
fn invalid_values_are_not_copied_into_error_messages() {
    let mut bad = pool_001("respect", &["ironwood"]);
    bad["case"]["notes"][0]["pool"] = json!("private-input");
    let response = answer(&bad);
    assert_eq!(response["status"], "error");
    assert_eq!(response["request_id"], "r1");
    assert!(
        !response["reason"]
            .as_str()
            .unwrap()
            .contains("private-input")
    );
}

#[test]
fn a_bad_line_does_not_interrupt_the_recorded_run() {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let mut child = Command::new(env!("CARGO_BIN_EXE_zbench-zcash-adapter"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    input.write_all(b"\xff\n").unwrap();
    input
        .write_all(include_bytes!("../../evidence/c1/requests.jsonl"))
        .unwrap();
    drop(input);
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).unwrap();
    let (first, rest) = stdout.split_once('\n').unwrap();
    let invalid: Value = serde_json::from_str(first).unwrap();
    assert_eq!(invalid["status"], "error");
    assert_eq!(invalid["source"], Value::Null);
    assert_eq!(rest, include_str!("../../evidence/c1/responses.jsonl"));
}

#[test]
fn the_reported_sdk_version_is_the_locked_one() {
    let lock = include_str!("../../adapters/zcash/Cargo.lock").replace('\r', "");
    let entry = format!("name = \"zcash_client_backend\"\nversion = \"{SDK_VERSION}\"\n");
    assert!(lock.contains(&entry));
}

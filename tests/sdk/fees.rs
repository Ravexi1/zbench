//! Compares the SDK's fee with ZIP 317 and shows where the fee decides between a plan and a
//! refusal.
//!
//! A plan does not list its action counts. They come from the functions the transaction builder
//! uses to size each bundle, so dummy spends, outputs and actions are included.

use orchard::bundle::BundleVersion;
use serde_json::{Value, json};
use zbench_zcash_adapter::handle_line;

/// ZIP 317 before its revision 2, which starts at height 3 590 000. The cases use 3 500 000.
const MARGINAL_FEE: u64 = 5_000;
const GRACE_ACTIONS: usize = 2;
/// The SDK does not create change below the marginal fee, except for exactly zero.
const SMALLEST_CHANGE: u64 = MARGINAL_FEE;

const PAYMENT: u64 = 100_000_000;
const NOTE: u64 = 10_000_000;

type Note = (&'static str, u64);

/// Plans the payment with the given notes, numbered from 1. Both pools are permitted.
fn plan(notes: &[Note], payment: u64) -> Value {
    let notes: Vec<Value> = (1..)
        .zip(notes)
        .map(|(id, (pool, zat))| json!({"id": id, "pool": pool, "zat": zat}))
        .collect();
    let request = json!({
        "v": 1,
        "request_id": "fee",
        "profile": "respect",
        "case": {
            "v": 1,
            "id": "fee",
            "context": "nu63-main-3500000",
            "allowed": ["ironwood", "sapling"],
            "payment": {"to_pool": "ironwood", "zat": payment},
            "notes": notes,
        },
    });
    let response = serde_json::to_value(handle_line(&request.to_string())).unwrap();
    assert_eq!(response["source"], "sdk", "{response}");
    response
}

fn zat(value: &Value) -> u64 {
    value.as_u64().unwrap()
}

/// The logical actions of a plan in the Sapling and Ironwood bundles, dummies included.
fn actions(notes: &[Note], plan: &Value) -> (usize, usize) {
    assert_eq!(plan["status"], "planned", "{plan}");
    let spends = |pool: &str| {
        let ids = plan["selected_ids"].as_array().unwrap().iter();
        ids.filter(|id| notes[zat(id) as usize - 1].0 == pool)
            .count()
    };
    let outputs = |pool: &str| {
        let change = plan["change"].as_array().unwrap().iter();
        change.filter(|output| output["pool"] == pool).count()
            + usize::from(plan["payment"]["to_pool"] == pool)
    };

    let bundle = sapling::builder::BundleType::DEFAULT;
    let spent = spends("sapling");
    let sapling = bundle
        .num_spends(spent)
        .unwrap()
        .max(bundle.num_outputs(spent, outputs("sapling")).unwrap());
    let ironwood = orchard::builder::BundleType::DEFAULT
        .num_actions(
            BundleVersion::ironwood_v3().default_flags(),
            spends("ironwood"),
            outputs("ironwood"),
        )
        .unwrap();
    (sapling, ironwood)
}

fn zip317(actions: (usize, usize)) -> u64 {
    MARGINAL_FEE * (actions.0 + actions.1).max(GRACE_ACTIONS) as u64
}

#[test]
fn recorded_plans_cost_the_fee_worked_out_by_hand() {
    const I: &str = "ironwood";
    const S: &str = "sapling";
    let pool_001 = [(I, 55_000_000), (I, 35_000_000), (S, 20_000_000)];
    let mut noise_first = vec![(I, 1_000_000); 4];
    noise_first.extend(pool_001);

    // Every plan has two Ironwood outputs: the payment and the change. A bundle that spends
    // anything is padded to two outputs in Sapling and to two actions in Ironwood.
    let cases = [
        ("funded", vec![(I, 55_000_000); 2], (0, 2), 10_000),
        (
            "three Ironwood notes",
            vec![(I, 40_000_000); 3],
            (0, 3),
            15_000,
        ),
        ("reserve", vec![(S, 120_000_000)], (2, 2), 20_000),
        (
            "three Sapling notes",
            vec![(S, 40_000_000); 3],
            (3, 2),
            25_000,
        ),
        ("pool-001", pool_001.to_vec(), (2, 2), 20_000),
        ("noise-first", noise_first, (2, 6), 40_000),
    ];
    for (name, notes, counts, fee) in cases {
        let plan = plan(&notes, PAYMENT);
        assert_eq!(
            plan["selected_ids"].as_array().unwrap().len(),
            notes.len(),
            "{name}"
        );
        assert_eq!(actions(&notes, &plan), counts, "{name}");
        assert_eq!(zat(&plan["fee_zat"]), fee, "{name}");
        assert_eq!(zip317(counts), fee, "{name}");
    }
}

/// Spends every note of many pool mixtures, up to the 64 notes of contract v1. Each payment is
/// moved one zatoshi at a time across the point where the fee stops fitting.
#[test]
fn the_fee_decides_the_outcome_to_the_last_zatoshi() {
    let counts = [0, 1, 2, 3];
    let mut mixtures: Vec<(usize, usize)> = counts
        .iter()
        .flat_map(|sapling| counts.iter().map(move |ironwood| (*sapling, *ironwood)))
        .filter(|mixture| *mixture != (0, 0))
        .collect();
    mixtures.extend([(64, 0), (0, 64), (32, 32)]);

    for (sapling, ironwood) in mixtures {
        let mut notes = vec![("sapling", NOTE); sapling];
        notes.extend(vec![("ironwood", NOTE); ironwood]);
        let total = NOTE * notes.len() as u64;
        let padded = (
            if sapling > 0 { sapling.max(2) } else { 0 },
            ironwood.max(2),
        );
        let fee = zip317(padded);

        for change in [0, SMALLEST_CHANGE] {
            let plan = plan(&notes, total - fee - change);
            assert_eq!(actions(&notes, &plan), padded, "{sapling}+{ironwood}");
            assert_eq!(zat(&plan["fee_zat"]), fee, "{sapling}+{ironwood}");
            let returned: u64 = plan["change"]
                .as_array()
                .unwrap()
                .iter()
                .map(|output| zat(&output["zat"]))
                .sum();
            assert_eq!(returned, change, "{plan}");
        }

        // One zatoshi short of the fee, then change that is too small to create.
        for (payment, required) in [
            (total - fee + 1, total + 1),
            (total - fee - 1, total - 1 + SMALLEST_CHANGE),
            (total - fee - SMALLEST_CHANGE + 1, total + 1),
        ] {
            let refusal = plan(&notes, payment);
            assert_eq!(refusal["status"], "insufficient", "{refusal}");
            assert_eq!(zat(&refusal["available_zat"]), total, "{refusal}");
            assert_eq!(zat(&refusal["required_zat"]), required, "{refusal}");
        }
    }
}

/// A refusal does not prove that the money is missing. `FixedNotes` hands out dust in list
/// order, and the SDK then refuses a payment that the last note covers exactly.
#[test]
fn dust_can_block_an_affordable_payment() {
    let enough = ("ironwood", PAYMENT + 10_000);
    assert_eq!(plan(&[enough], PAYMENT)["status"], "planned");

    let dust = ("ironwood", 1_000);
    let refusal = plan(&[dust, enough], PAYMENT);
    assert_eq!(refusal["status"], "insufficient", "{refusal}");
    assert_eq!(zat(&refusal["available_zat"]), PAYMENT + 11_000);
    assert_eq!(zat(&refusal["required_zat"]), PAYMENT + 15_000);

    let reordered = plan(&[enough, dust], PAYMENT);
    assert_eq!(reordered["selected_ids"], json!([1]), "{reordered}");
}

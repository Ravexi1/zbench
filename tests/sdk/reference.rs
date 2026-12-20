//! Checks the assumptions of `zbench reference` on the SDK's own proposals.
//!
//! Every expected value is worked out here. Nothing is read from the C++ model or its output.
//! The module is compiled into `plan`, because padding exists only in the SDK proposal and not
//! in the v1 response.

use super::*;
use crate::Note;
use Pool::{Ironwood, Sapling};
use orchard::bundle::BundleVersion;

const MARGINAL_FEE: u64 = 5_000;

/// What one proposal says about itself.
#[derive(Debug, PartialEq)]
struct Seen {
    ids: Vec<u32>,
    /// Logical actions in the Sapling and Ironwood bundles, padding included.
    actions: (usize, usize),
    fee: u64,
    change: Vec<u64>,
}

fn case(allowed: &[Pool], payment: u64, notes: &[(u32, Pool, u64)]) -> Case {
    Case {
        v: 1,
        id: "reference".to_owned(),
        context: "nu63-main-3500000".to_owned(),
        allowed: allowed.to_vec(),
        payment: Output {
            to_pool: Ironwood,
            zat: payment,
        },
        notes: notes
            .iter()
            .map(|&(id, pool, zat)| Note { id, pool, zat })
            .collect(),
    }
}

/// The SDK's proposal, or the available and required amounts of its refusal.
fn ask(case: &Case, profile: Profile) -> Result<Seen, (u64, u64)> {
    let proposal = match select(case, &policy::for_request(case, profile)) {
        Ok(proposal) => proposal,
        Err(Outcome::Insufficient {
            available_zat,
            required_zat,
            ..
        }) => return Err((available_zat, required_zat)),
        Err(other) => panic!("unexpected answer: {other:?}"),
    };
    assert_eq!(proposal.steps().len(), 1);
    let step = proposal.steps().first();
    for pool in [PoolType::ORCHARD, PoolType::TRANSPARENT] {
        assert!(!step.involves(pool), "{pool:?}");
    }
    let dummies = step.balance().dummy_outputs().expect("padding is known");
    let sapling = step.input_count_in_pool(PoolType::SAPLING).max(
        step.output_count_in_pool(PoolType::SAPLING)
            + step.change_count_in_pool(PoolType::SAPLING)
            + dummies.sapling(),
    );
    let ironwood = step
        .ironwood_action_count(step.ironwood_bundle_padding(), BundleVersion::ironwood_v3())
        .unwrap();

    let notes = step.shielded_inputs().unwrap().notes();
    let mut ids: Vec<u32> = notes.iter().map(|note| *note.internal_note_id()).collect();
    ids.sort_unstable();
    let change = step.balance().proposed_change();
    // The model knows one kind of change: at most a single Ironwood output.
    assert!(change.len() <= 1);
    assert!(change.iter().all(|c| c.output_pool() == PoolType::IRONWOOD));
    let seen = Seen {
        ids,
        actions: (sapling, ironwood),
        fee: step.balance().fee_required().into_u64(),
        change: change.iter().map(|c| c.value().into_u64()).collect(),
    };
    // ZIP 317 applied to the padded bundles, and the balance of the whole step.
    assert_eq!(seen.fee, MARGINAL_FEE * (sapling + ironwood) as u64);
    let spent: u64 = (case.notes.iter())
        .filter(|note| seen.ids.contains(&note.id))
        .map(|note| note.zat)
        .sum();
    assert_eq!(
        spent,
        case.payment.zat + seen.fee + seen.change.iter().sum::<u64>()
    );
    Ok(seen)
}

/// Every mixture of one to ten notes in two pools, moved across both ends of the dust gap.
/// One note less cannot pay, so the SDK has to spend all of them or refuse.
#[test]
fn residuals_at_both_ends_of_the_dust_gap() {
    const NOTE: u64 = 30_000_000;
    let (mut planned, mut refused) = (0, 0);
    for size in 1..=10 {
        for sapling in 0..=size {
            let notes: Vec<_> = (1..=size)
                .map(|id| (id, if id <= sapling { Sapling } else { Ironwood }, NOTE))
                .collect();
            let total = NOTE * u64::from(size);
            // Two outputs go to Ironwood. A bundle that is present is padded to two.
            let actions = (
                if sapling > 0 { sapling.max(2) } else { 0 } as usize,
                (size - sapling).max(2) as usize,
            );
            let fee = MARGINAL_FEE * (actions.0 + actions.1) as u64;
            for (payment, residual) in [
                (total - fee + 1, None),
                (total - fee, Some(0)),
                (total - fee - 1, None),
                (total - fee - 4_999, None),
                (total - fee - 5_000, Some(5_000)),
            ] {
                let answer = ask(
                    &case(&[Ironwood, Sapling], payment, &notes),
                    Profile::Respect,
                );
                if let Some(change) = residual {
                    // An exact payment still carries one change output, worth zero.
                    let expected = Seen {
                        ids: (1..=size).collect(),
                        actions,
                        fee,
                        change: vec![change],
                    };
                    assert_eq!(answer, Ok(expected), "{sapling} of {size}, {payment}");
                    planned += 1;
                } else {
                    let smallest_change = if payment + fee < total { 5_000 } else { 0 };
                    assert_eq!(
                        answer,
                        Err((total, payment + fee + smallest_change)),
                        "{sapling} of {size}, {payment}"
                    );
                    refused += 1;
                }
            }
        }
    }
    assert_eq!((planned, refused), (130, 195));
}

const EQUAL: [(u32, Pool, u64); 3] = [
    (1, Ironwood, 60_000_000),
    (2, Sapling, 60_000_000),
    (3, Sapling, 60_000_000),
];
const ORDERS: [[usize; 3]; 6] = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
];

/// Any two of the three notes pay the same amount with the same fee and the same change.
#[test]
fn equal_totals_hide_which_notes_were_spent() {
    let pair = |ids: &[u32]| Seen {
        ids: ids.to_vec(),
        // One or two Sapling spends and zero or one Ironwood spend: both bundles are padded.
        actions: (2, 2),
        fee: 20_000,
        change: vec![19_980_000],
    };
    for (allowed, ids) in [
        (vec![Sapling], [2, 3]),
        (vec![Ironwood, Sapling], [1, 2]),
        (vec![Ironwood, Sapling], [1, 3]),
        (vec![Ironwood, Sapling], [2, 3]),
    ] {
        let offered: Vec<_> = (EQUAL.into_iter())
            .filter(|(id, ..)| ids.contains(id))
            .collect();
        let answer = ask(&case(&allowed, 100_000_000, &offered), Profile::Respect);
        assert_eq!(answer, Ok(pair(&ids)), "{ids:?}");
    }
    for order in ORDERS {
        let notes = order.map(|i| EQUAL[i]);
        let sapling_only = ask(&case(&[Sapling], 100_000_000, &notes), Profile::Respect);
        assert_eq!(sapling_only, Ok(pair(&[2, 3])), "{order:?}");

        // With both pools any pair is correct. The SDK takes the first two notes it is given.
        let mut first = [notes[0].0, notes[1].0];
        first.sort_unstable();
        let both = case(&[Ironwood, Sapling], 100_000_000, &notes);
        assert_eq!(ask(&both, Profile::Respect), Ok(pair(&first)), "{order:?}");
    }
}

/// A lost setting always widens the policy. It spends an excluded note only in some orders.
#[test]
fn a_lost_setting_is_not_always_a_forbidden_input() {
    let mut forbidden = 0;
    for order in ORDERS {
        let case = case(&[Sapling], 100_000_000, &order.map(|i| EQUAL[i]));
        let (allowed, _) = propose(&case, Profile::Respect);
        assert_eq!(allowed, [Sapling]);
        let (allowed, _) = propose(&case, Profile::DropSetting);
        assert_eq!(allowed, [Ironwood, Sapling]);
        forbidden += usize::from(ask(&case, Profile::DropSetting).unwrap().ids.contains(&1));
    }
    assert_eq!(forbidden, 4);
}

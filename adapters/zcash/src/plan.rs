//! The call into librustzcash. Planning only: nothing here signs, proves or broadcasts.
//!
//! The profile `nu63-main-3500000` fixes mainnet consensus parameters, a target height of
//! 3 500 000 (after NU6.3), the standard ZIP 317 fee, a single change output and one recipient.
//! The two wallet profiles differ only in the `SpendPolicy` they pass.

use orchard::keys::{FullViewingKey, Scope, SpendingKey};
use zcash_client_backend::{
    data_api::{
        anchor_retention::{AnchorRetentionInterval, PoolMigrationParams},
        testing::FixedNotes,
        wallet::{
            ConfirmationsPolicy, TargetHeight,
            input_selection::{
                GreedyInputSelector, InputSelector, InputSelectorError, SpendPolicy,
            },
        },
    },
    fees::{DustOutputPolicy, zip317::SingleOutputChangeStrategy},
    proposal::Proposal,
};
use zcash_keys::address::{Address, UnifiedAddress};
use zcash_primitives::transaction::fees::zip317::FeeRule;
use zcash_protocol::{
    PoolType, ShieldedPool,
    consensus::{BlockHeight, Network, NetworkConstants},
    value::Zatoshis,
    zip318::BlockSpacing,
};
use zip321::{Payment, TransactionRequest};

use crate::{Case, Change, Outcome, Output, Pool, Profile};

mod policy;

const PARAMS: Network = Network::MainNetwork;
const TARGET_HEIGHT: u32 = 3_500_000;
/// The account every `FixedNotes` note belongs to; the source ignores the value.
const ACCOUNT: u32 = 0;

/// Plans the payment of a checked case. Returns the pools the SDK was permitted to use and
/// what it answered.
pub(crate) fn propose(case: &Case, profile: Profile) -> (Vec<Pool>, Outcome) {
    let policy = policy::for_request(case, profile);
    // Read back from the policy itself. The default also permits the legacy Orchard pool, which
    // contract v1 has no name for and no v1 case can hold notes in.
    let effective_allowed = [Pool::Ironwood, Pool::Sapling]
        .into_iter()
        .filter(|pool| policy.permits_shielded(sdk_pool(*pool)))
        .collect();

    let outcome = match select(case, &policy) {
        Ok(proposal) => read_plan(&proposal).unwrap_or_else(|reason| Outcome::Unsupported {
            reason: reason.to_owned(),
        }),
        Err(outcome) => outcome,
    };
    (effective_allowed, outcome)
}

// Keep the original SDK proposal available for the pinned fee tests, without
// adding SDK-specific bundle metadata to the v1 transport.
fn select(case: &Case, policy: &SpendPolicy) -> Result<Proposal<FeeRule, u32>, Outcome> {
    let notes: Vec<_> = case
        .notes
        .iter()
        .map(|note| (sdk_pool(note.pool), note.id, zatoshis(note.zat)))
        .collect();
    let request = TransactionRequest::new(vec![Payment::without_memo(
        recipient().to_zcash_address(&PARAMS),
        zatoshis(case.payment.zat),
    )])
    .expect("a single payment is a valid request");
    let change_strategy = SingleOutputChangeStrategy::<_, FixedNotes>::new(
        FeeRule::standard(),
        None,
        ShieldedPool::Ironwood,
        DustOutputPolicy::default(),
    );

    GreedyInputSelector::new()
        .propose_transaction(
            &PARAMS,
            &FixedNotes::new(&notes),
            TargetHeight::from(TARGET_HEIGHT),
            BlockHeight::from_u32(TARGET_HEIGHT - 1),
            &PoolMigrationParams::new(BlockSpacing::UNIFORM, AnchorRetentionInterval::ZIP_318),
            ConfirmationsPolicy::default(),
            ACCOUNT,
            request,
            &change_strategy,
            policy,
            None,
        )
        .map_err(|err| match err {
            InputSelectorError::InsufficientFunds {
                available,
                required,
                ..
            } => Outcome::Insufficient {
                reason: "insufficient_funds",
                available_zat: available.into_u64(),
                required_zat: required.into_u64(),
            },
            other => Outcome::Error {
                reason: format!("{other:?}"),
            },
        })
}

/// Copies the plan out of the SDK's proposal. Anything contract v1 cannot describe is refused
/// rather than guessed.
fn read_plan(proposal: &Proposal<FeeRule, u32>) -> Result<Outcome, &'static str> {
    if proposal.steps().len() != 1 {
        return Err("the plan has several steps");
    }
    let step = proposal.steps().first();
    if !step.transparent_inputs().is_empty() {
        return Err("the plan spends transparent funds");
    }
    let inputs = step
        .shielded_inputs()
        .ok_or("the plan names no shielded inputs")?;

    let mut payments = step.transaction_request().payments().iter();
    let (Some((index, payment)), None) = (payments.next(), payments.next()) else {
        return Err("the plan does not have exactly one payment");
    };
    let payment_pool = step
        .payment_pools()
        .get(index)
        .ok_or("the plan does not name the payment pool")?;
    let amount = payment.amount().ok_or("the payment has no amount")?;

    Ok(Outcome::Planned {
        selected_ids: inputs
            .notes()
            .iter()
            .map(|note| *note.internal_note_id())
            .collect(),
        payment: Output {
            to_pool: contract_pool(*payment_pool)?,
            zat: amount.into_u64(),
        },
        change: step
            .balance()
            .proposed_change()
            .iter()
            .map(|change| {
                Ok(Change {
                    pool: contract_pool(change.output_pool())?,
                    zat: change.value().into_u64(),
                })
            })
            .collect::<Result<_, &'static str>>()?,
        fee_zat: step.balance().fee_required().into_u64(),
    })
}

/// The fixed recipient: the same all-zero seed the SDK's own `FixedNotes` uses. Its key is
/// public knowledge, so the address must never receive real funds.
fn recipient() -> Address {
    let key = SpendingKey::from_zip32_seed(&[0; 32], PARAMS.coin_type(), zip32::AccountId::ZERO)
        .expect("the all-zero seed derives a valid spending key");
    let receiver = FullViewingKey::from(&key).address_at(0u32, Scope::External);
    UnifiedAddress::from_receivers(Some(receiver), None, None, None, None)
        .expect("one receiver is enough for a unified address")
        .into()
}

fn zatoshis(value: u64) -> Zatoshis {
    Zatoshis::from_u64(value).expect("amounts were checked against the monetary range")
}

fn sdk_pool(pool: Pool) -> ShieldedPool {
    match pool {
        Pool::Ironwood => ShieldedPool::Ironwood,
        Pool::Sapling => ShieldedPool::Sapling,
    }
}

fn contract_pool(pool: PoolType) -> Result<Pool, &'static str> {
    match pool {
        PoolType::IRONWOOD => Ok(Pool::Ironwood),
        PoolType::SAPLING => Ok(Pool::Sapling),
        _ => Err("the plan uses a pool contract v1 does not cover"),
    }
}

// The assumptions of the C++ reference model, checked on the original proposals.
#[cfg(test)]
#[path = "../../../tests/sdk/reference.rs"]
mod reference;

#[cfg(test)]
mod tests {
    use super::*;
    use orchard::bundle::BundleVersion;

    // This calculation is limited to the single-step, shielded examples below.
    // Derive the fee from the actual proposal, independently of its quoted fee.
    #[test]
    fn zip317_checked_against_padded_proposals() {
        let sample = include_str!("../../../cases/fuzz-42-55/small.json");
        let funded = include_str!("../../../cases/funded.json");
        for (input, policy, expected_sapling, expected_ironwood) in [
            (
                sample,
                SpendPolicy::shielded_pools([ShieldedPool::Sapling]),
                2,
                2,
            ),
            (sample, SpendPolicy::default(), 0, 2),
            (
                funded,
                SpendPolicy::shielded_pools([ShieldedPool::Ironwood]),
                0,
                2,
            ),
        ] {
            let case: Case = serde_json::from_str(input).unwrap();
            let proposal = select(&case, &policy).unwrap();
            let step = proposal.steps().first();
            assert!(step.transparent_inputs().is_empty() && step.prior_step_inputs().is_empty());
            assert!(!step.involves(PoolType::ORCHARD));
            assert!(!step.involves(PoolType::TRANSPARENT));
            let dummy = step
                .balance()
                .dummy_outputs()
                .expect("padded output counts");
            assert_eq!(dummy.orchard(), 0);
            let sapling_outputs = step.output_count_in_pool(PoolType::SAPLING)
                + step.change_count_in_pool(PoolType::SAPLING)
                + dummy.sapling();
            let sapling = step
                .input_count_in_pool(PoolType::SAPLING)
                .max(sapling_outputs);
            let ironwood = step
                .ironwood_action_count(step.ironwood_bundle_padding(), BundleVersion::ironwood_v3())
                .unwrap();
            assert_eq!((sapling, ironwood), (expected_sapling, expected_ironwood));
            let expected = 5_000 * (sapling + ironwood).max(2) as u64;
            let Outcome::Planned { fee_zat, .. } = read_plan(&proposal).unwrap() else {
                panic!("expected a successful payment plan");
            };
            assert_eq!(fee_zat, expected);
        }
    }
}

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

const PARAMS: Network = Network::MainNetwork;
const TARGET_HEIGHT: u32 = 3_500_000;
/// The account every `FixedNotes` note belongs to; the source ignores the value.
const ACCOUNT: u32 = 0;

/// Plans the payment of a checked case. Returns the pools the SDK was permitted to use and
/// what it answered.
pub(crate) fn propose(case: &Case, profile: Profile) -> (Vec<Pool>, Outcome) {
    let policy = match profile {
        Profile::Respect => SpendPolicy::shielded_pools(case.allowed.iter().map(|p| sdk_pool(*p))),
        Profile::DropSetting => SpendPolicy::default(),
    };
    // Read back from the policy itself. The default also permits the legacy Orchard pool, which
    // contract v1 has no name for and no v1 case can hold notes in.
    let effective_allowed = [Pool::Ironwood, Pool::Sapling]
        .into_iter()
        .filter(|pool| policy.permits_shielded(sdk_pool(*pool)))
        .collect();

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

    let result = GreedyInputSelector::new().propose_transaction(
        &PARAMS,
        &FixedNotes::new(&notes),
        TargetHeight::from(TARGET_HEIGHT),
        BlockHeight::from_u32(TARGET_HEIGHT - 1),
        &PoolMigrationParams::new(BlockSpacing::UNIFORM, AnchorRetentionInterval::ZIP_318),
        ConfirmationsPolicy::default(),
        ACCOUNT,
        request,
        &change_strategy,
        &policy,
        None,
    );

    let outcome = match result {
        Ok(proposal) => read_plan(&proposal).unwrap_or_else(|reason| Outcome::Unsupported {
            reason: reason.to_owned(),
        }),
        Err(InputSelectorError::InsufficientFunds {
            available,
            required,
        }) => Outcome::Insufficient {
            reason: "insufficient_funds",
            available_zat: available.into_u64(),
            required_zat: required.into_u64(),
        },
        Err(other) => Outcome::Error {
            reason: format!("{other:?}"),
        },
    };
    (effective_allowed, outcome)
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

//! Compiled only in the disposable replay crate. The function comes from the
//! selected Git object and must match an approved source digest before inclusion.
#[allow(unused_imports)] // Only the later revision names individual pools.
use super::ShieldedPool;
use super::{Address, Case, PARAMS, Profile, SpendPolicy};
use zcash_client_backend::data_api::wallet::input_selection::TransparentSpendPolicy;
use zcash_keys::keys::{
    ReceiverRequirement::{Omit, Require},
    UnifiedAddressRequest, UnifiedSpendingKey,
};

include!("spend_policy_for.rs");

// The address shape comes from a separate fixture, never from the expected
// pool list in the case. Derive a public, synthetic test address locally.
pub(super) fn for_request(_case: &Case, profile: Profile) -> SpendPolicy {
    assert!(matches!(profile, Profile::Respect));
    let request = match std::env::var("ZBENCH_TEST_SENDER").as_deref() {
        Ok("orchard") => UnifiedAddressRequest::ORCHARD,
        Ok("sapling") => UnifiedAddressRequest::custom(Omit, Require, Omit).unwrap(),
        Ok("both") => UnifiedAddressRequest::custom(Require, Require, Omit).unwrap(),
        _ => panic!("missing synthetic sender fixture"),
    };
    let (ua, _) = UnifiedSpendingKey::from_seed(&PARAMS, &[1; 32], zip32::AccountId::ZERO)
        .unwrap()
        .to_unified_full_viewing_key()
        .default_address(request)
        .unwrap();
    spend_policy_for(&Address::Unified(Box::new(ua)))
}

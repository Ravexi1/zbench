//! The normal caller. The history tool swaps this module only in a temporary copy.
use super::{Case, Profile, SpendPolicy, sdk_pool};

pub(super) fn for_request(case: &Case, profile: Profile) -> SpendPolicy {
    match profile {
        Profile::Respect => SpendPolicy::shielded_pools(case.allowed.iter().map(|p| sdk_pool(*p))),
        Profile::DropSetting => SpendPolicy::default(),
    }
}

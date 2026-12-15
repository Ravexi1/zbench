//! The message format of contract v1 (docs/CONTRACT.md, section 2) and its validation.
//!
//! This crate reports what the SDK did. It never judges a plan: the rules live in the C++ core.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use zcash_protocol::value::MAX_MONEY;

mod plan;

/// The only message version this adapter speaks.
const VERSION: u32 = 1;
/// The only network profile this adapter runs; see `plan` for what it fixes.
const CONTEXT: &str = "nu63-main-3500000";
const MAX_NOTES: usize = 64;
/// The pinned `zcash_client_backend` version. A test compares it with Cargo.lock.
pub const SDK_VERSION: &str = "0.25.0";

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Pool {
    Ironwood,
    Sapling,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    v: u32,
    request_id: String,
    profile: String,
    case: Case,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    v: u32,
    id: String,
    context: String,
    allowed: Vec<Pool>,
    payment: Output,
    notes: Vec<Note>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    id: u32,
    pool: Pool,
    zat: u64,
}

/// The payment of a case or of a plan.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Output {
    pub to_pool: Pool,
    pub zat: u64,
}

#[derive(Debug, Serialize)]
pub struct Change {
    pub pool: Pool,
    pub zat: u64,
}

/// How the wallet under test hands the user's setting to the SDK.
#[derive(Clone, Copy, Debug)]
enum Profile {
    /// Passes exactly the pools the user allowed.
    Respect,
    /// Forgets the setting and uses the SDK default, imitating the integration bug.
    DropSetting,
}

#[derive(Debug, Serialize)]
pub struct Response {
    pub v: u32,
    pub request_id: Option<String>,
    pub profile: Option<String>,
    /// `"sdk"` when the SDK was really called, otherwise null.
    pub source: Option<&'static str>,
    pub sdk_version: &'static str,
    /// The pools of contract v1 that the policy given to the SDK permitted.
    pub effective_allowed: Vec<Pool>,
    #[serde(flatten)]
    pub outcome: Outcome,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Outcome {
    Planned {
        /// In the order the SDK returned them.
        selected_ids: Vec<u32>,
        payment: Output,
        change: Vec<Change>,
        fee_zat: u64,
    },
    Insufficient {
        reason: &'static str,
        available_zat: u64,
        required_zat: u64,
    },
    Unsupported {
        reason: String,
    },
    Error {
        reason: String,
    },
}

/// Answers one request line. Never panics on bad input: it becomes `unsupported` or `error`.
pub fn handle_line(line: &str) -> Response {
    handle_bytes(line.as_bytes())
}

/// Decode a single framed message, including invalid UTF-8, without losing subsequent requests.
pub fn handle_bytes(line: &[u8]) -> Response {
    let request: Request = match serde_json::from_slice(line) {
        Ok(request) => request,
        Err(e) => {
            // Echo whatever identifies the request, so that the caller can match the failure.
            let raw: serde_json::Value = serde_json::from_slice(line).unwrap_or_default();
            let text = |key: &str| raw.get(key).and_then(|v| v.as_str()).map(str::to_owned);
            // Serde's full error can contain arbitrary field names or values from the input.
            let problem = if e.is_data() {
                "invalid fields"
            } else {
                "invalid JSON"
            };
            return not_called(
                text("request_id"),
                text("profile"),
                Outcome::Error {
                    reason: format!("{problem} at line {}, column {}", e.line(), e.column()),
                },
            );
        }
    };

    if request.request_id.trim().is_empty() || request.case.id.trim().is_empty() {
        return not_called(
            Some(request.request_id),
            Some(request.profile),
            Outcome::Error {
                reason: "request_id and case.id must be nonempty".to_owned(),
            },
        );
    }
    let (request_id, profile_name) = (Some(request.request_id), Some(request.profile));
    let profile = match profile_name.as_deref() {
        Some("respect") => Profile::Respect,
        Some("drop-setting") => Profile::DropSetting,
        _ => {
            let reason = "unknown profile".to_owned();
            return not_called(request_id, profile_name, Outcome::Unsupported { reason });
        }
    };
    if let Err(outcome) = check(request.v, &request.case) {
        return not_called(request_id, profile_name, outcome);
    }

    let (effective_allowed, outcome) = plan::propose(&request.case, profile);
    Response {
        v: VERSION,
        request_id,
        profile: profile_name,
        source: Some("sdk"),
        sdk_version: SDK_VERSION,
        effective_allowed,
        outcome,
    }
}

/// A response for a request that never reached the SDK.
fn not_called(request_id: Option<String>, profile: Option<String>, outcome: Outcome) -> Response {
    Response {
        v: VERSION,
        request_id: request_id.filter(|id| !id.trim().is_empty()),
        profile: profile.filter(|name| !name.trim().is_empty()),
        source: None,
        sdk_version: SDK_VERSION,
        effective_allowed: vec![],
        outcome,
    }
}

/// Checks what the types cannot express. `FixedNotes` panics on an out-of-range total, so the
/// sum is checked here first.
fn check(message_version: u32, case: &Case) -> Result<(), Outcome> {
    let unsupported = |reason: &str| {
        Err(Outcome::Unsupported {
            reason: reason.to_owned(),
        })
    };
    let error = |reason: &str| {
        Err(Outcome::Error {
            reason: reason.to_owned(),
        })
    };

    if message_version != VERSION || case.v != VERSION {
        return unsupported("unknown version");
    }
    if case.context != CONTEXT {
        return unsupported("unknown context");
    }
    if case.payment.to_pool != Pool::Ironwood {
        return unsupported("the payment must go to ironwood");
    }
    if case.allowed.is_empty() {
        return error("allowed is empty");
    }
    if case.allowed.iter().collect::<BTreeSet<_>>().len() != case.allowed.len() {
        return error("allowed repeats a pool");
    }
    if case.notes.is_empty() || case.notes.len() > MAX_NOTES {
        return error("a case holds 1 to 64 notes");
    }
    let ids: BTreeSet<u32> = case.notes.iter().map(|note| note.id).collect();
    if ids.len() != case.notes.len() || ids.contains(&0) {
        return error("note ids must be unique and positive");
    }
    if case.payment.zat == 0 || case.notes.iter().any(|note| note.zat == 0) {
        return error("amounts must be positive");
    }
    let total = case
        .notes
        .iter()
        .try_fold(0u64, |sum, note| sum.checked_add(note.zat));
    if case.payment.zat > MAX_MONEY || total.is_none_or(|total| total > MAX_MONEY) {
        return error("an amount exceeds the Zcash monetary range");
    }
    Ok(())
}

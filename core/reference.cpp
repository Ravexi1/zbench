#include "reference.hpp"

#include <algorithm>
#include <vector>

namespace zbench {
namespace {

constexpr unsigned limit = 10;
constexpr Zat marginal = 5'000;

// The v1 recipient and optional single change output fit in a padded
// Ironwood bundle. A nonempty Sapling bundle also has at least two actions.
struct Selection {
    std::set<Id> ids;
    std::set<Id> forbidden;
    Zat value = 0;
    Zat sapling = 0;
    Zat ironwood = 0;

    void include(const Scenario& c, Id id) {
        const auto it = c.notes.find(id);
        if (it == c.notes.end() || !ids.insert(id).second)
            throw Problem("INVALID_SELECTION", "Unknown or repeated note ID.");
        const auto& note = it->second;
        value = add(value, note.zat);
        if (!c.allowed.contains(note.pool)) forbidden.insert(id);
        if (note.pool == "sapling") ++sapling;
        else ++ironwood;
    }

    Zat fee() const {
        const Zat actions = std::max<Zat>(2, ironwood) + (sapling ? std::max<Zat>(2, sapling) : 0);
        return marginal * actions;
    }
};

Json enumerate(const Scenario& c) {
    // Scenario::notes is ordered by ID, independently of the SDK's wire order.
    std::vector<Id> allowed;
    for (const auto& [id, note] : c.notes)
        if (c.allowed.contains(note.pool)) allowed.push_back(id);

    Json plans = Json::array();
    std::vector<unsigned> minimal;
    for (unsigned mask = 1; mask < (1u << allowed.size()); ++mask) {
        Selection picked;
        for (unsigned i = 0; i < allowed.size(); ++i)
            if (mask & (1u << i)) picked.include(c, allowed[i]);
        const auto change = picked.value - c.payment - picked.fee();
        if (change < 0 || (change > 0 && change < marginal)) continue;

        // Every proper subset was visited earlier. Feasibility can change
        // with the fee or dust, so checking only one-note removals is unsafe.
        const bool irreducible = std::ranges::none_of(minimal, [mask](unsigned subset) {
            return (subset & mask) == subset;
        });
        if (irreducible) minimal.push_back(mask);
        plans.push_back({{"selected_ids", picked.ids}, {"inputs_zat", picked.value},
                         {"fee_zat", picked.fee()}, {"change_zat", change},
                         {"minimal", irreducible}});
    }
    return plans;
}

void compare(const Scenario& c, const Json& report, Json& result) {
    fields(report, {"v", "mode", "case", "baseline", "candidate", "analysis", "verdict",
                    "findings", "reduction"});
    version(report.at("v"));
    if (report.at("mode") != "live" && report.at("mode") != "recorded")
        throw Problem("INVALID_MODE", "Expected a live or recorded SDK report.");
    const Scenario captured(report.at("case"));
    if (captured.wire != c.wire)
        throw Problem("CASE_MISMATCH", "Report case or note order differs from the original.");

    // Ignore the report's verdict, findings, baseline and derived metrics.
    const auto& r = report.at("candidate");
    result["verdict"] = "incomplete";
    if (!r.is_object() || !r.contains("status"))
        throw Problem("INVALID_RESPONSE", "Missing candidate status.");
    if (r.at("status") != "planned") {
        result["reason"] = "NO_CANDIDATE_PLAN";
        return;
    }
    fields(r, {"v", "request_id", "profile", "source", "sdk_version", "effective_allowed",
               "status", "payment", "selected_ids", "fee_zat", "change"});
    version(r.at("v"));
    if (r.at("request_id") != text(c.wire.at("id")) + "-b" ||
        (r.at("profile") != "respect" && r.at("profile") != "drop-setting"))
        throw Problem("INVALID_RESPONSE", "Expected the candidate of a direct v1 check.");
    if (r.at("source") != "sdk" || r.at("sdk_version") != "0.25.0") {
        result["reason"] = "UNSUPPORTED_SDK";
        return;
    }
    result["policy_drift"] = pools(r.at("effective_allowed")) != c.allowed;
    const auto& payment = r.at("payment");
    fields(payment, {"to_pool", "zat"});
    if (payment.at("to_pool") != "ironwood" || amount(payment.at("zat")) != c.payment)
        throw Problem("PAYMENT_MISMATCH", "Candidate changed the payment.");

    const auto& ids = r.at("selected_ids");
    if (!ids.is_array() || ids.empty() || ids.size() > c.notes.size())
        throw Problem("INVALID_SELECTION", "Expected a nonempty selection of case notes.");
    Selection picked;
    for (const auto& id : ids) picked.include(c, note_id(id));
    const auto fee = amount(r.at("fee_zat"), true);
    const auto& outputs = r.at("change");
    if (!outputs.is_array()) throw Problem("INVALID_RESPONSE", "Expected a change array.");
    Zat change = 0;
    bool supported = outputs.size() <= 1;
    for (const auto& out : outputs) {
        fields(out, {"pool", "zat"});
        if (pool(out.at("pool")) != "ironwood") supported = false;
        // Exact payment may still carry a zero-valued Ironwood output.
        change = add(change, amount(out.at("zat"), true));
    }
    if (picked.value != add(add(c.payment, fee), change))
        throw Problem("UNBALANCED", "Inputs do not cover payment, fee and change exactly.");

    result["selected_ids"] = picked.ids;
    result["forbidden_ids"] = picked.forbidden;
    result["model_fee_zat"] = picked.fee();
    if (!supported || fee != picked.fee() || (change && change < marginal)) {
        result["reason"] = "OUTSIDE_MODEL";
        return;
    }
    if (!picked.forbidden.empty()) {
        result["verdict"] = "fail";
        result["reason"] = "FORBIDDEN_SOURCE";
        return;
    }
    for (const auto& plan : result.at("plans")) {
        if (plan.at("selected_ids") == result.at("selected_ids") &&
            plan.at("fee_zat") == fee && plan.at("change_zat") == change) {
            result["verdict"] = "pass";
            return;
        }
    }
    result["reason"] = "NO_MATCHING_PLAN";
}

} // namespace

Json reference(const Scenario& c, const Json* report) {
    if (c.notes.size() > limit)
        throw Problem("REFERENCE_LIMIT", "The reference model supports at most 10 notes.");
    auto plans = enumerate(c);
    Json result{{"schema", "zbench.reference.v1"}, {"case_id", c.wire.at("id")},
                {"allowed", c.allowed}, {"payment_zat", c.payment}, {"note_limit", limit},
                {"feasible_count", plans.size()}, {"plans", std::move(plans)},
                {"verdict", "enumerated"}};
    if (report) compare(c, *report, result);
    return result;
}

} // namespace zbench

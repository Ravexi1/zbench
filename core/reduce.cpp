#include "zbench.hpp"

namespace zbench {
// Keep the outcome pair plus every violating side and pool. IDs and amounts
// may change as the planner reselects inputs after a deletion.
Json violation_signature(const Json& report) {
    if (report.at("verdict") != "fail") return nullptr;
    Json violations = Json::array();
    for (const auto& finding : report.at("findings")) {
        if (finding.at("code") == "FORBIDDEN_SOURCE")
            violations.push_back({finding.at("side"), finding.at("pool")});
    }
    if (violations.empty()) return nullptr;
    // Dropping the sole permitted note can turn a dust/fee refusal into
    // an ordinary lack of funds without changing either SDK status.
    const auto& analysis = report.at("analysis");
    return Json::array({report.at("baseline").at("status"),
                        report.at("candidate").at("status"), violations,
                        analysis.at("baseline").value("refusal_check", ""),
                        analysis.at("candidate").value("refusal_check", "")});
}

void reduce(Run& original, const Profiles& profiles, const Planner& planner) {
    constexpr int budget = 128;
    auto& report = original.report;
    const auto target = violation_signature(report);
    if (target.is_null()) return;
    Json best = report;
    int attempts = 0;
    std::string stop;
    while (stop.empty()) {
        bool changed = false;
        auto count = best.at("case").at("notes").size();
        for (std::size_t i = count; i > 0 && best.at("case").at("notes").size() > 1; --i) {
            if (attempts == budget) {
                stop = "attempt_limit";
                break;
            }
            Json smaller = best.at("case");
            smaller.at("notes").erase(i - 1);
            auto trial = check(Scenario(std::move(smaller)), profiles, planner, ++attempts);
            if (trial.report.at("verdict") == "incomplete") {
                // A valid but ambiguous refusal simply cannot reproduce the original.
                for (const auto* side : {"baseline", "candidate"}) {
                    const auto& status = trial.report.at(side).at("status");
                    if (status != "error" && status != "unsupported") continue;
                    stop = "adapter_error";
                    report["verdict"] = "incomplete";
                    report["analysis"]["new_regression"] = false;
                    report["findings"].push_back({
                        {"code", "REDUCTION_ERROR"}, {"side", side}, {"note_ids", Json::array()},
                        {"message", "Reduction interrupted. Last proven case retained."}});
                }
                if (!stop.empty()) break;
            }
            if (violation_signature(trial.report) == target) {
                best = std::move(trial.report);
                changed = true;
            }
        }
        if (!changed && stop.empty()) stop = "fixed_point";
    }
    best.erase("v");
    best.erase("mode");
    best.erase("reduction");
    best["attempts"] = attempts;
    best["stop"] = stop;
    report["reduction"] = std::move(best);
}
} // namespace zbench

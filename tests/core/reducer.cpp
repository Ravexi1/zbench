// Deterministic planner doubles for search boundaries that the SDK demo cannot trigger.
#include "zbench.hpp"

#include <iostream>

namespace {
using namespace zbench;

void expect(bool value, const char* message) {
    if (!value) throw std::runtime_error(message);
}

Scenario example() {
    Json rows = Json::array();
    for (int id = 1; id <= 64; ++id)
        rows.push_back({{"id", id}, {"pool", "sapling"}, {"zat", 110000}});
    return Scenario({{"v", 1}, {"id", "budget"}, {"context", "nu63-main-3500000"},
                     {"allowed", {"ironwood"}}, {"payment", {{"to_pool", "ironwood"}, {"zat", 100000}}},
                     {"notes", rows}});
}

Json response(Variant, const Json& request) {
    const auto& notes = request.at("case").at("notes");
    const auto first = notes.front().at("id").get<std::size_t>();
    const bool candidate = request.at("profile") == "drop-setting";
    Json r{{"v", 1}, {"request_id", request.at("request_id")}, {"profile", request.at("profile")},
           {"sdk_version", "test-double"}, {"source", "sdk"}, {"effective_allowed", {"ironwood"}}};
    if (candidate) r["effective_allowed"].push_back("sapling");
    // Only removing the first remaining ID preserves the failure. The reducer
    // must revisit earlier rejected deletions without going beyond its budget.
    if (candidate && first + notes.size() == 65) {
        r["status"] = "planned";
        r["selected_ids"] = Json::array({first});
        r["payment"] = request.at("case").at("payment");
        r["change"] = Json::array();
        r["fee_zat"] = 10000;
    } else {
        r["status"] = "insufficient";
        r["reason"] = "insufficient_funds";
    }
    return r;
}

void budget_test() {
    int calls = 0;
    Planner plan = [&](Variant variant, const Json& request) { ++calls; return response(variant, request); };
    Run run = check(example(), {}, plan);
    reduce(run, {}, plan);
    const auto& reduced = run.report.at("reduction");
    expect(reduced.at("stop") == "attempt_limit", "missing budget stop");
    expect(reduced.at("attempts") == 128 && calls == 258, "wrong number of planning calls");
    expect(reduced.at("case").at("notes").front().at("id") == 3, "lost order or changed IDs");
    expect(run.report.at("case").at("notes").size() == 64, "original case overwritten");
}

void failure_test() {
    Run run = check(example(), {}, response);
    expect(run.report.at("analysis").at("new_regression") == true, "missing initial regression");
    reduce(run, {}, [](Variant, const Json&) -> Json { throw Problem("ADAPTER_EXIT", "Simulated exit"); });
    const auto& reduced = run.report.at("reduction");
    expect(exit_code(run.report) == 2, "adapter error credited as a violation");
    expect(run.report.at("findings").back().at("code") == "REDUCTION_ERROR", "missing reduction error");
    expect(run.report.at("analysis").at("new_regression") == false, "stale regression after error");
    expect(reduced.at("case") == run.report.at("case"), "accepted unverified deletion");
    expect(reduced.at("stop") == "adapter_error", "missing adapter stop");
}
} // namespace

int main() {
    try {
        budget_test();
        failure_test();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}

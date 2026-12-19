#include "fuzz.hpp"

#include <iostream>
#include <vector>

namespace {
using namespace zbench;

void expect(bool value, const char* reason) {
    if (!value) throw std::runtime_error(reason);
}

std::vector<Json> generated(const FuzzOptions& options) {
    std::vector<Json> cases;
    // Collect all generated inputs via the ordered sink without invoking any SDK.
    const auto result = fuzz(options, {}, [](Variant, const Json&) -> Json {
        throw Problem("NO_EVIDENCE", "Generator test only.");
    }, [&](const FuzzItem& item) {
        expect(item.index == options.start + cases.size(), "wrong sink order");
        const auto& wire = item.report.at("case");
        const Scenario c(wire);
        expect(c.notes.size() >= 1 && c.notes.size() <= 64, "invalid note count");
        if (item.family == "ironwood-gap" || item.family == "sapling-gap")
            expect(c.permitted < c.payment && c.payment < c.total, "missing policy gap");
        if (item.family == "overdrawn") expect(c.payment > c.total, "expected overdrawn");
        if (item.family == "one-zat") expect(c.payment == 1, "wrong smallest payment");
        if (item.family == "fee-edge") {
            const auto margin = c.total - c.payment;
            expect((margin >= 9999 && margin <= 10001) || (margin >= 19999 && margin <= 20001),
                   "wrong fee boundary");
        }
        cases.push_back(wire);
    });
    expect(result.at("incomplete") == options.cases && exit_code(result) == 2, "lost missing evidence");
    return cases;
}

void generation_test() {
    FuzzOptions options{.cases = 256, .threads = 1, .seed = 42};
    const auto sequential = generated(options);
    expect(sequential.back().at("notes").size() == 64, "missing upper boundary");
    expect(sequential[0].at("payment").at("zat") == 131069218, "synthetic-v1 sequence changed");
    options.threads = 8;
    expect(sequential == generated(options), "inputs depend on thread count");
    options.start = 62;
    options.cases = 8;
    auto slice = generated(options);
    expect(slice == std::vector<Json>(sequential.begin() + 62, sequential.begin() + 70),
           "replaying a slice changed the inputs");
    ++options.seed;
    expect(slice[0].at("notes") != generated(options)[0].at("notes"), "seed ignored");
}

void unstable_replay_test() {
    // Make one deliberately unstable local test double. A fresh check of the
    // reduced input refuses, even though the search observed a forbidden plan.
    int rounds = 0;
    const auto planner = [&](Variant, const Json& request) {
        const Scenario c(request.at("case"));
        const bool candidate = request.at("profile") == "drop-setting";
        const auto id = text(request.at("request_id"));
        Json r{{"v", 1}, {"request_id", id}, {"profile", request.at("profile")},
               {"source", "sdk"}, {"sdk_version", "test-double"}, {"effective_allowed", c.allowed}};
        if (candidate) r["effective_allowed"] = {"ironwood", "sapling"};
        if (id == "fuzz-42-0-b") ++rounds;
        if (candidate && rounds == 1 && c.total >= c.payment + 10000) {
            r["status"] = "planned";
            r["selected_ids"] = Json::array();
            for (const auto& note : c.wire.at("notes")) r["selected_ids"].push_back(note.at("id"));
            r["payment"] = c.wire.at("payment");
            r["change"] = Json::array({{{"pool", "ironwood"}, {"zat", c.total - c.payment - 10000}}});
            r["fee_zat"] = 10000;
        } else {
            r["status"] = "insufficient";
            r["reason"] = "insufficient_funds";
        }
        return r;
    };
    const auto result = fuzz({.cases = 1}, {}, planner, [](const FuzzItem& row) {
        expect(!row.replay.is_null() && exit_code(row.replay) == 0, "missing replay evidence");
        expect(row.report.at("analysis").at("new_regression") == false, "unverified regression");
    });
    expect(exit_code(result) == 2 && result.at("incomplete") == 1, "unstable case credited");
    expect(result.at("finding_counts").at("REPLAY_MISMATCH") == 1, "lost mismatch evidence");
    expect(result.at("smallest").is_null() && result.at("verified_replays") == 0,
           "non-reproducible case exported");
}
} // namespace

int main() {
    try {
        generation_test();
        unstable_replay_test();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}

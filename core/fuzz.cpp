#include "fuzz.hpp"
#include "parallel.hpp"

#include <algorithm>
#include <array>
#include <limits>
#include <random>
#include <vector>

namespace zbench {
namespace {

// One portable engine per case. Avoid implementation-dependent distributions
// and shuffles so (seed, index) also works across different standard libraries.
class Draw {
    std::mt19937_64 engine_;
public:
    Draw(std::uint32_t seed, std::uint32_t index)
        : engine_((std::uint64_t{seed} << 32) | index) {}

    Zat between(Zat low, Zat high) {
        const auto span = static_cast<std::uint64_t>(high - low + 1);
        const auto cutoff = (std::uint64_t{0} - span) % span;
        auto sample = engine_();
        while (sample < cutoff) sample = engine_();
        return low + static_cast<Zat>(sample % span);
    }
};

constexpr std::array families{"ironwood-gap", "sapling-gap", "both-funded", "overdrawn",
                              "funded", "fee-edge", "one-zat", "mixed"};

Scenario generate(std::uint32_t seed, std::uint32_t index) {
    Draw draw(seed, index);
    const std::string_view family = families[index % families.size()];
    const bool ironwood = family == "ironwood-gap" ||
                          (family != "sapling-gap" && draw.between(0, 1) == 1);
    const auto primary = ironwood ? "ironwood" : "sapling";
    const auto other = ironwood ? "sapling" : "ironwood";
    const bool both = family == "both-funded" ||
                      ((family == "mixed" || family == "overdrawn") && draw.between(0, 2) == 0);
    Json allowed = Json::array({primary});
    if (both) allowed.push_back(other);

    int count = static_cast<int>(draw.between(3, 8));
    if (family == "fee-edge") count = 1;
    if (family == "mixed") count = index % 256 == 255 ? 64 : static_cast<int>(draw.between(2, 12));

    Json notes = Json::array();
    Zat total = 0, permitted = 0;
    for (int i = 0; i < count; ++i) {
        // Mixed cases have at least one note in each pool before shuffling.
        const bool secondary = family == "fee-edge" ||
            (family != "funded" && (i == 1 || (i > 1 && draw.between(0, 1) == 0)));
        const auto value = draw.between(1'000'000, 50'000'000);
        total = add(total, value);
        if (both || !secondary) permitted = add(permitted, value);
        notes.push_back({{"id", i + 1}, {"pool", secondary ? other : primary}, {"zat", value}});
    }
    for (int i = count - 1; i > 0; --i) {
        const auto j = static_cast<std::size_t>(draw.between(0, i));
        notes.at(static_cast<std::size_t>(i)).swap(notes.at(j));
    }

    // Keep room for fees on funded controls. Boundary cases deliberately
    // exercise both sides of two fee amounts without predicting SDK outcomes.
    constexpr Zat headroom = 500'000;
    Zat payment;
    if (family == "ironwood-gap" || family == "sapling-gap")
        payment = draw.between(permitted + 1, total - headroom);
    else if (family == "overdrawn")
        payment = total + draw.between(1, 1'000'000);
    else if (family == "fee-edge") {
        const auto fee = 10'000 * draw.between(1, 2);
        payment = total - fee + draw.between(-1, 1);
    } else if (family == "one-zat")
        payment = 1;
    else
        payment = draw.between(1, total - headroom);

    const auto id = "fuzz-" + std::to_string(seed) + "-" + std::to_string(index);
    return Scenario({{"v", 1}, {"id", id}, {"context", "nu63-main-3500000"},
                     {"allowed", std::move(allowed)}, {"notes", std::move(notes)},
                     {"payment", {{"to_pool", "ironwood"}, {"zat", payment}}}});
}

void minimize(FuzzItem& item, const Profiles& profiles, const Planner& planner) {
    Run run;
    run.report = std::move(item.report);
    reduce(run, profiles, planner);
    item.report = std::move(run.report);
    if (exit_code(item.report) != 1) return;

    const Scenario small(item.report.at("reduction").at("case"));
    item.replay = check(small, profiles, planner).report;
    if (violation_signature(item.replay) != violation_signature(item.report)) {
        // A non-reproducible result is diagnostic evidence only.
        item.report["verdict"] = "incomplete";
        item.report["analysis"]["new_regression"] = false;
        for (const auto& f : item.report.at("reduction").at("findings")) {
            if (f.at("code") != "FORBIDDEN_SOURCE") continue;
            item.report["findings"].push_back({{"code", "REPLAY_MISMATCH"}, {"side", f.at("side")},
                {"note_ids", Json::array()}, {"message", "The reduced case did not reproduce the original violation."}});
        }
    }
}

bool transport_failure(const Json& report) {
    for (const auto& f : report.at("findings")) {
        const auto& code = f.at("code");
        if (code == "ADAPTER_START" || code == "ADAPTER_TIMEOUT" ||
            code == "ADAPTER_IO" || code == "ADAPTER_EXIT" || code == "REDUCTION_ERROR" ||
            code == "INVALID_FRAME" || code == "RESPONSE_SIZE" || code == "INVALID_DATA" ||
            code == "INVALID_RESPONSE" || code == "UNSUPPORTED_VERSION") return true;
    }
    return false;
}

struct Counts {
    unsigned tested = 0, passed = 0, failed = 0, incomplete = 0;
    unsigned violations = 0, regressions = 0, verified = 0;
    std::map<std::string, unsigned> by_family, by_code;
    Json smallest = nullptr;
    Json examples = Json::array();

    void record(const FuzzItem& item, bool representative) {
        ++tested;
        ++by_family[item.family];
        const auto& r = item.report;
        const int code = exit_code(r);
        if (code == 0) ++passed;
        else if (code == 1) ++failed;
        else ++incomplete;
        std::set<std::string> codes;
        for (const auto& finding : r.at("findings")) codes.insert(text(finding.at("code")));
        for (const auto& name : codes) ++by_code[name];
        if (code != 1 || !codes.contains("FORBIDDEN_SOURCE")) return;
        ++violations;
        if (r.at("analysis").at("new_regression") == true) ++regressions;
        if (item.replay.is_null()) return;
        ++verified;
        const auto n = item.replay.at("case").at("notes").size();
        Json example{{"id", r.at("case").at("id")}, {"index", item.index}, {"notes", n},
                     {"family", item.family}, {"original_notes", r.at("case").at("notes").size()},
                     {"attempts", r.at("reduction").at("attempts")}};
        if (representative) examples.push_back(example);
        if (smallest.is_null() || n < smallest.at("notes")) smallest = std::move(example);
    }
};
} // namespace

void validate(const FuzzOptions& opts) {
    if (!opts.cases || opts.cases > 1'000'000 || !opts.threads || opts.threads > 32 ||
        opts.cases - 1 > std::numeric_limits<std::uint32_t>::max() - opts.start)
        throw Problem("FUZZ_RANGE", "Expected 1..1000000 cases, 1..32 threads and uint32 case indices.");
}

Json fuzz(const FuzzOptions& opts, const Profiles& profiles,
          const Planner& planner, const FuzzSink& sink) {
    validate(opts);
    Counts counts;
    std::set<std::pair<std::string, std::string>> seen;
    bool stopped = false;
    while (counts.tested < opts.cases && !stopped) {
        // Probe one case first so a missing executable doesn't start a large run.
        // Only a bounded window of full reports is retained, even for a million cases.
        const auto size = std::min(opts.cases - counts.tested, counts.tested == 0 ? 1u : 64u);
        std::vector<FuzzItem> rows(size);
        detail::parallel_for(size, opts.threads, [&](std::size_t slot) {
            const auto index = opts.start + counts.tested + static_cast<std::uint32_t>(slot);
            rows[slot] = {index, families[index % families.size()],
                          check(generate(opts.seed, index), profiles, planner).report, nullptr};
        });

        // Select representatives in input order, never by which worker finished first.
        std::vector<std::size_t> selected;
        std::vector<bool> representative(size);
        for (std::size_t i = 0; i < rows.size(); ++i) {
            const auto key = violation_signature(rows[i].report);
            if (key.is_null()) continue;
            // A fee boundary and a restricted balance can have the same SDK
            // statuses but exercise different conditions. Keep both.
            representative[i] = seen.emplace(rows[i].family, key.dump()).second;
            if (representative[i] || opts.reduce_all) selected.push_back(i);
        }
        detail::parallel_for(selected.size(), opts.threads, [&](std::size_t i) {
            minimize(rows[selected[i]], profiles, planner);
        });
        for (std::size_t i = 0; i < rows.size(); ++i) {
            const auto& row = rows[i];
            counts.record(row, representative[i]);
            sink(row);
            stopped = stopped || transport_failure(row.report) ||
                      (!row.replay.is_null() && transport_failure(row.replay));
        }
    }
    return {{"v", 1}, {"generator", "synthetic-v1"}, {"seed", opts.seed},
            {"start", opts.start}, {"requested", opts.cases}, {"threads", opts.threads},
            {"baseline", profiles.baseline}, {"candidate", profiles.candidate},
            {"reduce_all", opts.reduce_all}, {"tested", counts.tested}, {"passed", counts.passed},
            {"failed", counts.failed}, {"incomplete", counts.incomplete},
            {"policy_violations", counts.violations}, {"new_regressions", counts.regressions},
            {"families", counts.by_family}, {"finding_counts", counts.by_code},
            {"distinct_signatures", seen.size()}, {"verified_replays", counts.verified},
            {"examples", counts.examples},
            {"smallest", counts.smallest}, {"stopped_early", counts.tested < opts.cases},
            {"verdict", counts.incomplete ? "incomplete" : counts.failed ? "fail" : "pass"}};
}
} // namespace zbench

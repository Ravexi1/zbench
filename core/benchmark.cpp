#include "zbench.hpp"
#include "parallel.hpp"

#include <algorithm>
#include <vector>

namespace zbench {
namespace {
using Clock = std::chrono::steady_clock;
using Duration = Clock::duration;

auto micros(Duration value) {
    return std::chrono::duration_cast<std::chrono::microseconds>(value).count();
}

struct Measurement {
    Json report;
    Duration adapter{};
    Duration core{};
};

struct Batch {
    std::vector<Measurement> rows;
    Json timing;
};

Batch measure(std::span<const Scenario> cases, const Profiles& profiles,
              const Planner& planner, unsigned jobs, unsigned repeat) {
    Batch batch;
    batch.rows.resize(cases.size() * repeat);
    const auto start = Clock::now();
    detail::parallel_for(batch.rows.size(), jobs, [&](std::size_t i) {
        auto& row = batch.rows[i];
        const auto begin = Clock::now();
        auto timed = [&](Variant variant, const Json& request) {
            const auto sent = Clock::now();
            try {
                auto r = planner(variant, request);
                row.adapter += Clock::now() - sent;
                return r;
            } catch (...) {
                row.adapter += Clock::now() - sent;
                throw;
            }
        };
        row.report = check(cases[i % cases.size()], profiles, timed).report;
        row.core = Clock::now() - begin - row.adapter;
    });
    const auto elapsed = Clock::now() - start;
    Duration adapter{}, core{};
    for (const auto& row : batch.rows) {
        adapter += row.adapter;
        core += row.core;
    }
    batch.timing = {{"jobs", jobs}, {"wall_us", micros(elapsed)},
                    {"adapter_sum_us", micros(adapter)}, {"core_sum_us", micros(core)}};
    return batch;
}
} // namespace

Json benchmark(std::span<const Scenario> cases, const Profiles& profiles,
               const Planner& planner, unsigned jobs, unsigned repeat) {
    if (jobs < 2 || jobs > 32 || !repeat || cases.empty() || cases.size() > 4096 / repeat)
        throw Problem("BENCH_SIZE", "Expected 2 to 32 workers and 1 to 4096 comparisons per pass.");
    auto sequential = measure(cases, profiles, planner, 1, repeat);
    auto parallel = measure(cases, profiles, planner, jobs, repeat);
    Json results = Json::array();
    bool identical = true;
    int worst = 0;
    for (std::size_t i = 0; i < sequential.rows.size(); ++i) {
        const auto& a = sequential.rows[i].report;
        const auto& b = parallel.rows[i].report;
        const bool same = a == b;
        identical = identical && same;
        worst = std::max({worst, exit_code(a), exit_code(b)});
        results.push_back({{"case_id", a.at("case").at("id")}, {"same", same},
                           {"sequential", a.at("verdict")}, {"parallel", b.at("verdict")}});
    }
    const auto verdict = !identical || worst == 2 ? "incomplete" : worst == 1 ? "fail" : "pass";
    return {{"v", 1u}, {"verdict", verdict}, {"identical", identical}, {"results", results},
            {"sequential", sequential.timing}, {"parallel", parallel.timing}};
}
} // namespace zbench

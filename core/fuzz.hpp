#pragma once

#include "zbench.hpp"

namespace zbench {

struct FuzzOptions {
    unsigned cases = 100;
    unsigned threads = 4;
    std::uint32_t seed = 42;
    std::uint32_t start = 0;
    bool reduce_all = false;
};

struct FuzzItem {
    std::uint32_t index;
    std::string family;
    Json report;
    Json replay;
};

// The planner can be called concurrently. The sink runs on the calling thread
// in index order, once per scenario, including passing controls.
using FuzzSink = std::function<void(const FuzzItem&)>;
void validate(const FuzzOptions& opts);
Json fuzz(const FuzzOptions& opts, const Profiles& profiles,
          const Planner& planner, const FuzzSink& sink);

} // namespace zbench

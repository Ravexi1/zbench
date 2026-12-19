#pragma once

#include "zbench.hpp"

namespace zbench {

// A bounded model for synthetic proposals. No adapter, network or wallet I/O.
// With a report, only its candidate is compared to the original case.
Json reference(const Scenario& input, const Json* report = nullptr);

} // namespace zbench

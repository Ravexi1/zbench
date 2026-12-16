#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <exception>
#include <thread>
#include <vector>

namespace zbench::detail {

// Each task owns its indexed slot. The caller consumes slots after all joins,
// so completion order changes neither the output nor which error is reported.
template<class Work>
void parallel_for(std::size_t count, unsigned jobs, Work work) {
    if (!count) return;
    std::vector<std::exception_ptr> errors(count);
    std::atomic_size_t next{0};
    {
        std::vector<std::jthread> workers;
        for (std::size_t j = 0; j < std::min<std::size_t>(count, jobs); ++j) {
            workers.emplace_back([&] {
                for (;;) {
                    const auto i = next.fetch_add(1, std::memory_order_relaxed);
                    if (i >= count) break;
                    try {
                        work(i);
                    } catch (...) {
                        errors[i] = std::current_exception();
                    }
                }
            });
        }
    }
    for (const auto& e : errors) if (e) std::rethrow_exception(e);
}

} // namespace zbench::detail

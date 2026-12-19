#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <map>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <nlohmann/json.hpp>

namespace zbench {

using Json = nlohmann::json;
using Zat = std::int64_t;
using Id = std::uint32_t;
using Pools = std::set<std::string>;
inline constexpr Zat max_money = 2'100'000'000'000'000;
inline constexpr std::size_t max_message_bytes = 1 << 20;

struct Problem : std::runtime_error {
    std::string code;
    Problem(std::string tag, const std::string& reason)
        : std::runtime_error(reason), code(std::move(tag)) {}
};

Json parse_json(std::string_view input);
void fields(const Json& object, std::initializer_list<std::string_view> required,
            std::initializer_list<std::string_view> optional = {});
std::string text(const Json& value);
Zat amount(const Json& value, bool allow_zero = false);
Zat add(Zat a, Zat b);
Id note_id(const Json& id);
std::string pool(const Json& value);
Pools pools(const Json& values, bool allow_empty = false);
void version(const Json& value);

struct Note {
    std::string pool;
    Zat zat;
};

// Keep wire order separately: the SDK selects notes in order, while the checker
// resolves the IDs it returns independently of their position.
struct Scenario {
    explicit Scenario(Json input);
    Json wire;
    Pools allowed;
    std::map<Id, Note> notes;
    Zat payment = 0;
    Zat total = 0;
    Zat permitted = 0;
};

struct Profiles {
    std::string baseline = "respect";
    std::string candidate = "drop-setting";
};

// The two executables may implement the same profile. Keep their identities
// independent of both the wire profile and request ID, including during replay.
enum class Variant { baseline, candidate };
using Planner = std::function<Json(Variant, const Json& request)>;
struct Run {
    Json report;
    Json before;
    Json after;
};

Json invoke(const std::string& executable, const Json& request, std::chrono::milliseconds timeout);
Run check(const Scenario& input, const Profiles& profiles, const Planner& plan, int trial = 0);
Json inspect(const Scenario& input, const Json& before, const Json& after);
Json violation_signature(const Json& report);
void reduce(Run& original, const Profiles& profiles, const Planner& plan);
Json benchmark(std::span<const Scenario> cases, const Profiles& profiles,
               const Planner& planner, unsigned jobs, unsigned repeat);
int exit_code(const Json& report);

} // namespace zbench

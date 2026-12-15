#include "zbench.hpp"

#include <algorithm>
#include <limits>
#include <vector>

namespace zbench {
namespace {
[[noreturn]] void invalid(const char* reason) {
    throw Problem("INVALID_DATA", reason);
}

// Parsed positive literals are unsigned. In-memory JSON constructed by an
// embedding C++ caller may instead hold the same number as a signed integer.
std::uint64_t integer(const Json& value) {
    if (value.is_number_unsigned()) return value.get<std::uint64_t>();
    if (value.is_number_integer() && value.get<std::int64_t>() >= 0)
        return static_cast<std::uint64_t>(value.get<std::int64_t>());
    invalid("Expected a nonnegative integer.");
}
} // namespace

Json parse_json(std::string_view input) {
    if (input.empty() || input.size() > max_message_bytes ||
        input.find('\0') != std::string_view::npos)
        invalid("Expected one nonempty JSON document of at most 1 MiB.");

    // A normal DOM parser silently keeps the last occurrence of each key.
    std::vector<std::set<std::string>> keys;
    auto guard = [&](int depth, Json::parse_event_t event, Json& value) {
        if (depth > 32) invalid("JSON nesting limit exceeded.");
        using Event = Json::parse_event_t;
        if (event == Event::object_start) keys.emplace_back();
        if (event == Event::key && !keys.back().insert(value.get<std::string>()).second)
            invalid("Duplicate JSON field.");
        if (event == Event::object_end) keys.pop_back();
        return true;
    };
    try {
        return Json::parse(input.begin(), input.end(), guard);
    } catch (const Json::exception&) {
        invalid("Malformed JSON or number outside the supported range.");
    }
}

void fields(const Json& object, std::initializer_list<std::string_view> required,
            std::initializer_list<std::string_view> optional) {
    if (!object.is_object()) invalid("Expected a JSON object.");
    for (auto name : required) {
        if (!object.contains(name)) throw Problem("MISSING_FIELD", "Missing " + std::string(name) + ".");
    }
    for (const auto& [name, _] : object.items()) {
        if (std::ranges::find(required, name) == required.end() &&
            std::ranges::find(optional, name) == optional.end())
            invalid("Unexpected field in v1 object.");
    }
}

std::string text(const Json& value) {
    if (!value.is_string()) invalid("Expected a nonempty string.");
    const auto& s = value.get_ref<const std::string&>();
    if (s.find_first_not_of(" \t\r\n\v\f") == std::string::npos ||
        s.find('\0') != std::string::npos)
        invalid("Expected a nonempty string without NUL.");
    return s;
}

void version(const Json& value) {
    if (!value.is_number_integer() || value != 1)
        throw Problem("UNSUPPORTED_VERSION", "Expected v1.");
}

Zat amount(const Json& value, bool allow_zero) {
    const auto n = integer(value);
    if (n > max_money || (!allow_zero && n == 0))
        invalid("Expected integer zatoshis in the permitted range.");
    return static_cast<Zat>(n);
}

Zat add(Zat a, Zat b) {
    if (a < 0 || b < 0 || a > max_money - b) invalid("Sum outside Zcash monetary range.");
    return a + b;
}

Id note_id(const Json& id) {
    const auto n = integer(id);
    if (n == 0 || n > std::numeric_limits<Id>::max())
        invalid("Note IDs must be positive uint32 values.");
    return static_cast<Id>(n);
}

std::string pool(const Json& value) {
    auto name = text(value);
    if (name != "ironwood" && name != "sapling") invalid("Unsupported v1 pool.");
    return name;
}

Pools pools(const Json& values, bool allow_empty) {
    if (!values.is_array() || values.size() > 2 || (!allow_empty && values.empty()))
        invalid("Invalid list of pools.");
    Pools result;
    for (const auto& value : values)
        if (!result.insert(pool(value)).second) invalid("Duplicate pool.");
    return result;
}

Scenario::Scenario(Json input) : wire(std::move(input)) {
    fields(wire, {"v", "id", "context", "allowed", "payment", "notes"});
    version(wire.at("v"));
    text(wire.at("id"));
    if (wire.at("context") != "nu63-main-3500000") invalid("Unknown context.");
    allowed = pools(wire.at("allowed"));
    const auto& pay = wire.at("payment");
    fields(pay, {"to_pool", "zat"});
    if (pay.at("to_pool") != "ironwood") invalid("v1 requires an Ironwood payment.");
    payment = amount(pay.at("zat"));
    const auto& rows = wire.at("notes");
    if (!rows.is_array() || rows.empty() || rows.size() > 64) invalid("Expected 1 to 64 notes.");
    for (const auto& row : rows) {
        fields(row, {"id", "pool", "zat"});
        Note note{pool(row.at("pool")), amount(row.at("zat"))};
        if (!notes.emplace(note_id(row.at("id")), note).second) invalid("Duplicate note ID.");
        total = add(total, note.zat);
        if (allowed.contains(note.pool)) permitted = add(permitted, note.zat);
    }
}

} // namespace zbench

#include "zbench.hpp"

#include <algorithm>
#include <vector>

namespace zbench {
namespace {
enum class Result { pass, fail, incomplete };

std::string_view label(Result result) {
    if (result == Result::pass) return "pass";
    if (result == Result::fail) return "fail";
    return "incomplete";
}

struct Side {
    Json response;
    Result result = Result::pass;
    Json findings = Json::array();
    Json metrics = Json::object();

    Json& finding(const std::string& code, const std::string& message) {
        findings.push_back({{"code", code}, {"note_ids", Json::array()}, {"message", message}});
        return findings.back();
    }
};

Side unavailable(const Problem& problem) {
    Side side;
    side.result = Result::incomplete;
    side.response = {{"v", 1u}, {"request_id", nullptr}, {"profile", nullptr},
                     {"source", nullptr}, {"sdk_version", nullptr},
                     {"effective_allowed", Json::array()}, {"status", "error"},
                     {"reason", problem.what()}};
    side.finding(problem.code, problem.what());
    return side;
}

// T3 is calibrated by the recorded successful SDK run. A case name, an estimated
// fee, or an apparent surplus on some other input does not establish spendability.
bool funded_control(const Scenario& c) {
    return c.allowed.contains("ironwood") && c.payment == 100'000'000 &&
           c.notes.size() == 2 && std::ranges::all_of(c.notes, [](const auto& row) {
               return row.second.pool == "ironwood" && row.second.zat == 55'000'000;
           });
}

// Only one spendable note makes the choice of inputs unambiguous. For v1
// the Ironwood recipient and optional change fit in two padded actions.
// A Sapling input additionally needs a padded Sapling bundle of size two.
bool single_input_shortfall(const Scenario& c, Side& side) {
    const auto& r = side.response;
    if (r.at("source") != "sdk" || r.at("sdk_version") != "0.25.0" ||
        !r.contains("available_zat") || r.at("available_zat") != c.permitted ||
        !r.contains("required_zat")) return false;

    const Note* input = nullptr;
    for (const auto& [id, note] : c.notes) {
        if (!c.allowed.contains(note.pool)) continue;
        if (input) return false;
        input = &note;
    }
    if (!input) return false;

    constexpr Zat marginal = 5'000;
    const Zat fee = marginal * (input->pool == "sapling" ? 4 : 2);
    const Zat change = c.permitted - c.payment - fee;
    // The pinned SDK accepts exact payment and rejects positive dust.
    // The extra marginal fee in the latter threshold is minimum change.
    if (change == 0 || change >= marginal) return false;
    const Zat required = c.payment + fee + (change > 0 ? marginal : 0);
    if (r.at("required_zat") != required) return false;

    side.metrics = {{"refusal_check", change < 0 ? "fee_shortfall" : "dust_change"},
                    {"policy_fee_zat", fee}, {"min_change_zat", marginal},
                    {"shortfall_zat", required - c.permitted}};
    return true;
}

void refusal(const Scenario& c, const Pools& effective, Side& side) {
    const auto& r = side.response;
    if (text(r.at("reason")) != "insufficient_funds")
        throw Problem("INVALID_REFUSAL", "Unknown insufficient funds reason.");
    if (r.contains("available_zat")) amount(r.at("available_zat"), true);
    if (r.contains("required_zat")) amount(r.at("required_zat"));
    if (r.contains("available_zat") && r.contains("required_zat") &&
        r.at("available_zat") >= r.at("required_zat"))
        throw Problem("INVALID_REFUSAL", "Available funds contradict the stated shortfall.");
    if (c.permitted < c.payment) return;
    if (effective == c.allowed && single_input_shortfall(c, side)) return;

    if (funded_control(c)) {
        side.result = Result::fail;
        side.finding("UNEXPECTED_REFUSAL", "The known funded control should produce a plan.");
    } else {
        side.result = Result::incomplete;
        side.finding("AMBIGUOUS_REFUSAL", "The requested amount is covered before fees. Check the refusal.");
    }
}

void plan(const Scenario& c, Side& side) {
    const auto& r = side.response;
    const auto& pay = r.at("payment");
    fields(pay, {"to_pool", "zat"});
    if (pay.at("to_pool") != c.wire.at("payment").at("to_pool") ||
        amount(pay.at("zat")) != c.payment)
        throw Problem("PAYMENT_MISMATCH", "Payment amount or destination differs from the request.");

    const auto& selected = r.at("selected_ids");
    if (!selected.is_array() || selected.empty())
        throw Problem("MISSING_INPUTS", "The plan has no selected input IDs.");
    std::set<Id> seen;
    std::map<std::string, Zat> net{{"ironwood", 0}, {"sapling", 0}};
    Zat inputs = 0;
    for (const auto& value : selected) {
        const auto id = note_id(value);
        if (!seen.insert(id).second) throw Problem("DUPLICATE_ID", "Repeated ID #" + std::to_string(id));
        if (!c.notes.contains(id)) throw Problem("UNKNOWN_ID", "Unknown ID #" + std::to_string(id));
        const auto& note = c.notes.at(id);
        inputs = add(inputs, note.zat);
        net.at(note.pool) = add(net.at(note.pool), note.zat);
    }

    const auto fee = amount(r.at("fee_zat"), true);
    Zat outputs = add(c.payment, fee);
    net.at("ironwood") -= c.payment;
    if (!r.at("change").is_array()) throw Problem("INVALID_CHANGE", "Expected a change array.");
    for (const auto& change : r.at("change")) {
        fields(change, {"pool", "zat"});
        const auto value = amount(change.at("zat"), true);
        outputs = add(outputs, value);
        net.at(pool(change.at("pool"))) -= value;
    }
    if (inputs != outputs || net.at("ironwood") + net.at("sapling") != fee)
        throw Problem("BALANCE_MISMATCH", "Inputs do not cover exactly payment, change and fee.");

    // Never infer selected notes from the net balance. Only interpret a verified plan.
    Zat forbidden = 0;
    std::vector<Id> ids;
    std::string excluded_pool;
    for (auto id : seen) {
        const auto& note = c.notes.at(id);
        if (!c.allowed.contains(note.pool)) {
            forbidden = add(forbidden, note.zat);
            ids.push_back(id);
            excluded_pool = note.pool; // v1 has two pools and at least one is allowed.
        }
    }
    side.metrics = {{"inputs_zat", inputs}, {"net_zat", net}, {"forbidden_zat", forbidden},
                    {"fee_check", "unverified"}};
    if (!ids.empty()) {
        side.result = Result::fail;
        auto& f = side.finding("FORBIDDEN_SOURCE",
            "Selected " + std::to_string(forbidden) + " zat from excluded pool " + excluded_pool + ".");
        f["pool"] = excluded_pool;
        f["note_ids"] = ids;
        f["amount_zat"] = forbidden;
    }
}

void validate_request(const Scenario& c, const Json& request) {
    fields(request, {"v", "request_id", "profile", "case"});
    version(request.at("v"));
    text(request.at("request_id"));
    if (request.at("profile") != "respect" && request.at("profile") != "drop-setting")
        throw Problem("INVALID_PROFILE", "Unsupported profile.");
    // An equality comparison alone would allow a JSON float equal to an integer.
    const Scenario recorded(request.at("case"));
    if (recorded.wire != c.wire)
        throw Problem("CASE_MISMATCH", "Captured request differs from the input case or note order.");
}

Side assess(const Scenario& c, const Json& request, const Json& r, bool fixture) {
    const std::initializer_list<std::string_view> common{
        "v", "request_id", "profile", "source", "sdk_version", "effective_allowed", "status"};
    if (!r.is_object() || !r.contains("status"))
        throw Problem("INVALID_RESPONSE", "Missing adapter status.");
    const auto status = text(r.at("status"));
    if (status == "planned")
        fields(r, common, {"selected_ids", "payment", "change", "fee_zat"});
    else if (status == "insufficient")
        fields(r, common, {"reason", "available_zat", "required_zat"});
    else if (status == "error" || status == "unsupported")
        fields(r, common, {"reason"});
    else
        throw Problem("INVALID_STATUS", "Unknown adapter status.");
    version(r.at("v"));
    const bool failed = status == "error" || status == "unsupported";
    const bool not_called = failed && r.at("source").is_null();
    for (const auto* key : {"profile", "request_id"}) {
        if (not_called && r.at(key).is_null()) continue;
        if (r.at(key) != request.at(key))
            throw Problem("RESPONSE_MISMATCH", "Response profile or request ID differs from the request.");
    }
    if (!not_called && r.at("source") != (fixture ? "fixture" : "sdk"))
        throw Problem("INVALID_SOURCE", "Invalid source for this report mode.");
    if ((!not_called && !fixture) || !r.at("sdk_version").is_null()) text(r.at("sdk_version"));
    const auto effective = pools(r.at("effective_allowed"), failed);
    if (not_called && !effective.empty())
        throw Problem("INVALID_SOURCE", "A rejected request cannot claim an SDK policy.");

    Side side;
    side.response = r;
    if (failed) {
        side.result = Result::incomplete;
        side.finding(status == "error" ? "ADAPTER_ERROR" : "UNSUPPORTED", text(r.at("reason")));
        return side;
    }
    if (status == "planned") plan(c, side);
    else refusal(c, effective, side);

    if (effective != c.allowed)
        side.finding("POLICY_DRIFT", "The effective policy differs from the user's allowed pools.");
    return side;
}

template<class F>
Side guarded(F evaluate) {
    try {
        return evaluate();
    } catch (const Problem& error) {
        return unavailable(error);
    } catch (const Json::exception&) {
        return unavailable(Problem("INVALID_RESPONSE", "Missing or invalid field in adapter data."));
    }
}

Json combine(const Scenario& c, const Side& a, const Side& b, std::string_view mode) {
    // Incomplete evidence takes priority, including over a violation on the other side.
    const Result result = std::max(a.result, b.result);
    Json findings = Json::array();
    auto append = [&](const Side& side, const char* key) {
        for (auto item : side.findings) {
            item["side"] = key;
            findings.push_back(std::move(item));
        }
    };
    append(a, "baseline");
    append(b, "candidate");
    auto summary = [](const Side& side) {
        Json metrics = side.metrics;
        metrics["verdict"] = label(side.result);
        return metrics;
    };
    Json analysis{{"balance_zat", c.total}, {"allowed_zat", c.permitted},
                  {"baseline", summary(a)}, {"candidate", summary(b)},
                  {"new_regression", a.result == Result::pass && b.result == Result::fail}};
    return {{"v", 1u}, {"mode", mode}, {"case", c.wire},
            {"baseline", a.response}, {"candidate", b.response},
            {"verdict", label(result)}, {"findings", std::move(findings)},
            {"analysis", std::move(analysis)}, {"reduction", nullptr}};
}
} // namespace

Run check(const Scenario& c, const Profiles& profiles, const Planner& planner, int trial) {
    std::string prefix = text(c.wire.at("id"));
    if (trial > 0) prefix += "-r" + std::to_string(trial);
    auto run = [&](Variant variant, const std::string& profile, Json& capture) {
        const char* suffix = variant == Variant::baseline ? "-a" : "-b";
        Json request{{"v", 1u}, {"request_id", prefix + suffix}, {"profile", profile}, {"case", c.wire}};
        auto side = guarded([&] {
            if (profile != "respect" && profile != "drop-setting")
                throw Problem("INVALID_PROFILE", "Unsupported profile.");
            return assess(c, request, planner(variant, request), false);
        });
        // Preserve the known request metadata even on a timeout or an invalid response.
        if (side.response.at("source").is_null()) {
            side.response["profile"] = request.at("profile");
            side.response["request_id"] = request.at("request_id");
        }
        capture = {{"request", std::move(request)}, {"response", side.response}};
        return side;
    };
    Run out;
    auto baseline = run(Variant::baseline, profiles.baseline, out.before);
    auto candidate = run(Variant::candidate, profiles.candidate, out.after);
    out.report = combine(c, baseline, candidate, "live");
    return out;
}

Json inspect(const Scenario& c, const Json& before, const Json& after) {
    auto is_fixture = [](const Json& pair) {
        return pair.contains("response") && pair.at("response").contains("source") &&
               pair.at("response").at("source") == "fixture";
    };
    const bool fixture = is_fixture(before) || is_fixture(after);
    auto examine = [&](const Json& pair) {
        return guarded([&] {
            fields(pair, {"request", "response"});
            validate_request(c, pair.at("request"));
            return assess(c, pair.at("request"), pair.at("response"), fixture);
        });
    };
    return combine(c, examine(before), examine(after), fixture ? "fixture" : "recorded");
}

int exit_code(const Json& report) {
    const auto& verdict = report.at("verdict");
    return verdict == "pass" ? 0 : verdict == "fail" ? 1 : 2;
}
} // namespace zbench

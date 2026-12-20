#include "fuzz.hpp"
#include "reference.hpp"

#include <cerrno>
#include <charconv>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sys/stat.h>
#include <vector>
#include <unistd.h>

namespace {
namespace fs = std::filesystem;
using namespace zbench;

constexpr auto help = R"(ZBench v1 | synthetic cases only
  zbench validate CASE
  zbench check CASE [--baseline respect] [--candidate drop-setting]
                     [--adapter PATH] [--timeout-ms 5000] [--out FILE]
                     [--save-pair DIR] [--reduce] [--small FILE]
  zbench inspect CASE BEFORE AFTER [--out FILE]
  zbench reference CASE [REPORT] [--out FILE]    (1-10 notes, direct SDK candidate)
  zbench bench CASE... [--jobs 4] [--repeat 1] [--adapter PATH] [--out FILE]
  zbench fuzz [--cases 100] [--threads 4] [--seed 42] [--start 0]
              [--baseline respect] [--candidate drop-setting] [--reduce-all]
              [--artifacts DIR] [--adapter PATH] [--timeout-ms 5000] [--out FILE]

For check, bench and fuzz, replace --adapter PATH with both flags:
  --baseline-adapter OLD --candidate-adapter NEW   (both profiles default to respect)
Single-adapter defaults: baseline respect, candidate drop-setting (a simulated defect).
Profiles: respect, drop-setting. Reports default to stdout. --small implies --reduce.
Fuzz creates a fresh run directory under out/fuzz or --artifacts DIR.
--start is a zero-based index. --reduce-all shrinks every confirmed policy failure.
Exit codes: 0 pass, 1 confirmed failure, 2 incomplete or invalid input.
)";

[[noreturn]] void usage() {
    throw Problem("USAGE", "Invalid command or option. Run zbench --help.");
}

struct Options {
    std::string command;
    std::vector<fs::path> inputs;
    Profiles profiles;
    fs::path output, small, capture;
    fs::path artifacts = "out/fuzz";
    FuzzOptions fuzz;
    fs::path baseline_adapter, candidate_adapter;
    std::chrono::milliseconds timeout{5000};
    unsigned jobs = 4;
    unsigned repeat = 1;
    bool shrink = false;
};

unsigned number(const std::string& value) {
    unsigned n{};
    const auto end = value.data() + value.size();
    const auto parsed = std::from_chars(value.data(), end, n);
    if (parsed.ec != std::errc{} || parsed.ptr != end) usage();
    return n;
}

// Check the final entry itself. Following a symlink would allow rename to
// replace the link, including a dangling one, with a regular report file.
bool regular_or_missing(const fs::path& path) {
    struct stat info{};
    if (::lstat(path.c_str(), &info) == 0) return S_ISREG(info.st_mode);
    return errno == ENOENT;
}

Options parse(int argc, char** argv) {
    Options opts;
    opts.command = argv[1];
    const auto& cmd = opts.command;
    if (cmd != "check" && cmd != "inspect" && cmd != "validate" && cmd != "bench" &&
        cmd != "reference" && cmd != "fuzz") usage();
    const char* target = std::getenv("CARGO_TARGET_DIR");
    opts.baseline_adapter = fs::path(target && *target ? target : "adapters/zcash/target") /
                   "release/zbench-zcash-adapter";
    std::set<std::string> seen;
    for (int i = 2; i < argc; ++i) {
        const std::string key = argv[i];
        if (!key.starts_with("-")) {
            opts.inputs.emplace_back(key);
            continue;
        }
        if (!seen.insert(key).second || cmd == "validate") usage();
        if (cmd == "check" && key == "--reduce") {
            opts.shrink = true;
            continue;
        }
        if (cmd == "fuzz" && key == "--reduce-all") {
            opts.fuzz.reduce_all = true;
            continue;
        }
        if (++i >= argc) usage();
        const std::string value = argv[i];
        if (value.empty() || value.starts_with("--")) usage();
        if (key == "--out") opts.output = value;
        else if (cmd == "inspect" || cmd == "reference") usage();
        else if (cmd == "fuzz" && key == "--cases") opts.fuzz.cases = number(value);
        else if (cmd == "fuzz" && key == "--threads") opts.fuzz.threads = number(value);
        else if (cmd == "fuzz" && key == "--seed") opts.fuzz.seed = number(value);
        else if (cmd == "fuzz" && key == "--start") opts.fuzz.start = number(value);
        else if (cmd == "fuzz" && key == "--artifacts") opts.artifacts = value;
        else if (key == "--small" && cmd == "check") {
            opts.shrink = true;
            opts.small = value;
        } else if (key == "--save-pair" && cmd == "check") opts.capture = value;
        else if (key == "--adapter" || key == "--baseline-adapter") opts.baseline_adapter = value;
        else if (key == "--candidate-adapter") opts.candidate_adapter = value;
        else if (key == "--baseline" || key == "--candidate") {
            if (value != "respect" && value != "drop-setting") usage();
            (key == "--baseline" ? opts.profiles.baseline : opts.profiles.candidate) = value;
        } else if (key == "--timeout-ms" || (cmd == "bench" && (key == "--jobs" || key == "--repeat"))) {
            const auto n = number(value);
            if (!n || n > 600000) usage();
            if (key == "--jobs") opts.jobs = n;
            else if (key == "--repeat") opts.repeat = n;
            else opts.timeout = std::chrono::milliseconds(n);
        } else usage();
    }
    if (seen.contains("--baseline-adapter") || seen.contains("--candidate-adapter")) {
        if (seen.contains("--adapter") || !seen.contains("--baseline-adapter") ||
            !seen.contains("--candidate-adapter")) usage();
        if (!seen.contains("--candidate")) opts.profiles.candidate = "respect";
    } else {
        opts.candidate_adapter = opts.baseline_adapter;
    }
    if (cmd == "fuzz") {
        if (!opts.inputs.empty()) usage();
        validate(opts.fuzz);
    } else if (cmd == "reference") {
        if (opts.inputs.empty() || opts.inputs.size() > 2) usage();
    } else if (cmd == "bench" ? opts.inputs.empty() : opts.inputs.size() != (cmd == "inspect" ? 3u : 1u)) usage();

    std::set<fs::path> paths;
    for (const auto& path : opts.inputs) paths.insert(fs::weakly_canonical(fs::absolute(path)));
    paths.insert(fs::weakly_canonical(fs::absolute(opts.baseline_adapter)));
    paths.insert(fs::weakly_canonical(fs::absolute(opts.candidate_adapter)));
    auto reserve = [&](const fs::path& path) {
        if (path.empty()) return;
        if (!regular_or_missing(path))
            throw Problem("WRITE_ERROR", "Output must be a regular file or a new path.");
        if (!paths.insert(fs::weakly_canonical(fs::absolute(path))).second)
            throw Problem("OUTPUT_CONFLICT", "Use separate paths for inputs, adapter and each output.");
    };
    reserve(opts.output);
    reserve(opts.small);
    if (!opts.capture.empty()) {
        reserve(opts.capture / "before.json");
        reserve(opts.capture / "after.json");
    }
    return opts;
}

Json read_json(const fs::path& path) {
    std::ifstream file(path, std::ios::binary);
    if (!file) throw Problem("READ_ERROR", "Cannot open the input file.");
    std::string bytes;
    char block[8192];
    while (file.read(block, sizeof(block)) || file.gcount()) {
        bytes.append(block, static_cast<std::size_t>(file.gcount()));
        if (bytes.size() > max_message_bytes) throw Problem("INPUT_SIZE", "Input exceeds 1 MiB.");
    }
    if (file.bad()) throw Problem("READ_ERROR", "Could not read the input.");
    return parse_json(bytes);
}

// Publish only complete files, even when the output filesystem fills up.
void emit(const fs::path& path, const Json& document) {
    const auto data = document.dump(2) + "\n";
    if (path.empty()) {
        if (!(std::cout << data << std::flush)) throw Problem("WRITE_ERROR", "Cannot write stdout.");
        return;
    }
    if (path.has_parent_path()) fs::create_directories(path.parent_path());
    std::string temp = path.string() + ".XXXXXX";
    const int fd = ::mkstemp(temp.data());
    if (fd == -1) throw Problem("WRITE_ERROR", "Cannot open report output.");
    std::size_t offset = 0;
    while (offset < data.size()) {
        const auto count = ::write(fd, data.data() + offset, data.size() - offset);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) break;
        offset += static_cast<std::size_t>(count);
    }
    // A long-running adapter or fuzz run may outlive the initial path check.
    if (::close(fd) || offset != data.size() || !regular_or_missing(path) ||
        ::rename(temp.c_str(), path.c_str())) {
        ::unlink(temp.c_str());
        throw Problem("WRITE_ERROR", "Could not save complete output.");
    }
}

int run_fuzz(const Options& opts, const Planner& planner) {
    fs::create_directories(opts.artifacts);
    auto pattern = (opts.artifacts / ("seed-" + std::to_string(opts.fuzz.seed) + "-XXXXXX")).string();
    if (!::mkdtemp(pattern.data())) throw Problem("WRITE_ERROR", "Cannot create fuzz run directory.");
    const fs::path dir(pattern);
    std::cerr << "Artifacts: " << dir << '\n';
    std::ofstream issues(dir / "issues.jsonl");
    if (!issues) throw Problem("WRITE_ERROR", "Cannot open the issue log.");
    auto save = [&](const FuzzItem& item) {
        const auto done = item.index - opts.fuzz.start + 1;
        if (opts.fuzz.cases >= 500 && done % (opts.fuzz.cases / 10) == 0)
            std::cerr << "Checked " << done << "/" << opts.fuzz.cases << '\n';
        if (exit_code(item.report) == 0) return;
        auto report = item.report;
        report["mode"] = "recorded";
        issues << Json{{"index", item.index}, {"family", item.family}, {"report", report}} << '\n';
        if (!issues) throw Problem("WRITE_ERROR", "Cannot write the issue log.");
        if (report.at("reduction").is_null()) return;

        const auto example = dir / text(report.at("case").at("id"));
        emit(example / "case.json", report.at("case"));
        emit(example / "report.json", report);
        if (!item.replay.is_null()) {
            auto replay = item.replay;
            replay["mode"] = "recorded";
            emit(example / "replay.json", replay);
            if (exit_code(report) == 1) emit(example / "small.json", replay.at("case"));
        }
    };
    auto result = fuzz(opts.fuzz, opts.profiles, planner, save);
    issues.close();
    if (!issues) throw Problem("WRITE_ERROR", "Cannot finish the issue log.");
    result["artifacts"] = dir.string();
    emit(dir / "summary.json", result);
    emit(opts.output, result);
    std::cerr << "Scenarios tested: " << result.at("tested")
              << "\nPolicy violations: " << result.at("policy_violations")
              << "\nIncomplete checks: " << result.at("incomplete")
              << "\nVerified replays: " << result.at("verified_replays") << '\n';
    const auto& smallest = result.at("smallest");
    if (!smallest.is_null())
        std::cerr << "Smallest verified case: " << smallest.at("notes") << " note(s) in "
                  << dir / text(smallest.at("id")) / "small.json" << '\n';
    return exit_code(result);
}

int run(const Options& opts) {
    const Planner planner = [&](Variant variant, const Json& request) {
        const auto& path = variant == Variant::baseline ? opts.baseline_adapter : opts.candidate_adapter;
        return invoke(path.string(), request, opts.timeout);
    };
    if (opts.command == "fuzz") return run_fuzz(opts, planner);
    if (opts.command == "bench") {
        std::vector<Scenario> inputs;
        for (const auto& path : opts.inputs) inputs.emplace_back(read_json(path));
        Json result = benchmark(inputs, opts.profiles, planner, opts.jobs, opts.repeat);
        emit(opts.output, result);
        return exit_code(result);
    }
    Scenario c(read_json(opts.inputs[0]));
    if (opts.command == "reference") {
        if (opts.inputs.size() == 1) {
            emit(opts.output, reference(c));
            return 0;
        }
        const Json report = read_json(opts.inputs[1]);
        const Json result = reference(c, &report);
        emit(opts.output, result);
        return exit_code(result);
    }
    if (opts.command == "validate") {
        emit({}, {{"id", c.wire.at("id")}, {"notes", c.notes.size()},
                  {"balance_zat", c.total}, {"allowed_zat", c.permitted}});
        return 0;
    }

    Run output;
    if (opts.command == "inspect") {
        output.report = inspect(c, read_json(opts.inputs[1]), read_json(opts.inputs[2]));
    } else {
        output = check(c, opts.profiles, planner);
        if (opts.shrink) reduce(output, opts.profiles, planner);
        if (!opts.capture.empty()) {
            emit(opts.capture / "before.json", output.before);
            emit(opts.capture / "after.json", output.after);
        }
    }

    const auto& report = output.report;
    const auto& reduced = report.at("reduction");
    emit(opts.output, report);
    if (!opts.small.empty()) {
        if (!reduced.is_null() && report.at("verdict") == "fail")
            emit(opts.small, reduced.at("case"));
        else
            std::cerr << "No confirmed reduction. Small file left untouched.\n";
    }
    std::cerr << text(report.at("verdict"));
    for (const auto& f : report.at("findings"))
        std::cerr << " " << text(f.at("side")) << "/" << text(f.at("code"));
    if (!reduced.is_null())
        std::cerr << " notes=" << c.notes.size() << "->" << reduced.at("case").at("notes").size()
                  << " attempts=" << reduced.at("attempts") << " stop=" << text(reduced.at("stop"));
    std::cerr << '\n';
    return exit_code(report);
}
} // namespace

int main(int argc, char** argv) {
    if (argc < 2 || std::string_view(argv[1]) == "--help") {
        std::cout << help;
        return argc < 2 ? 2 : 0;
    }
    try {
        return run(parse(argc, argv));
    } catch (const zbench::Problem& error) {
        std::cerr << error.code << " " << error.what() << '\n';
    } catch (const std::exception&) {
        std::cerr << "Unable to process inputs or write results.\n";
    }
    return 2;
}

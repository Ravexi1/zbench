#include "zbench.hpp"

#include <cerrno>
#include <charconv>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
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
  zbench bench CASE... [--jobs 4] [--repeat 1] [--adapter PATH] [--out FILE]

Profiles: respect, drop-setting. Reports default to stdout. --small implies --reduce.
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
    fs::path adapter;
    std::chrono::milliseconds timeout{5000};
    unsigned jobs = 4;
    unsigned repeat = 1;
    bool shrink = false;
};

Options parse(int argc, char** argv) {
    Options opts;
    opts.command = argv[1];
    const auto& cmd = opts.command;
    if (cmd != "check" && cmd != "inspect" && cmd != "validate" && cmd != "bench") usage();
    const char* target = std::getenv("CARGO_TARGET_DIR");
    opts.adapter = fs::path(target && *target ? target : "adapters/zcash/target") /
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
        if (++i >= argc) usage();
        const std::string value = argv[i];
        if (value.empty() || value.starts_with("--")) usage();
        if (key == "--out") opts.output = value;
        else if (cmd != "check" && cmd != "bench") usage();
        else if (key == "--small" && cmd == "check") {
            opts.shrink = true;
            opts.small = value;
        } else if (key == "--save-pair" && cmd == "check") opts.capture = value;
        else if (key == "--adapter") opts.adapter = value;
        else if (key == "--baseline" || key == "--candidate") {
            if (value != "respect" && value != "drop-setting") usage();
            (key == "--baseline" ? opts.profiles.baseline : opts.profiles.candidate) = value;
        } else if (key == "--timeout-ms" || (cmd == "bench" && (key == "--jobs" || key == "--repeat"))) {
            unsigned number = 0;
            const auto end = value.data() + value.size();
            const auto parsed = std::from_chars(value.data(), end, number);
            if (parsed.ec != std::errc{} || parsed.ptr != end || !number || number > 600000) usage();
            if (key == "--jobs") opts.jobs = number;
            else if (key == "--repeat") opts.repeat = number;
            else opts.timeout = std::chrono::milliseconds(number);
        } else usage();
    }
    if (cmd == "bench" ? opts.inputs.empty() : opts.inputs.size() != (cmd == "inspect" ? 3u : 1u)) usage();

    std::set<fs::path> paths;
    for (const auto& path : opts.inputs) paths.insert(fs::weakly_canonical(fs::absolute(path)));
    paths.insert(fs::weakly_canonical(fs::absolute(opts.adapter)));
    auto reserve = [&](const fs::path& path) {
        if (!path.empty() && !paths.insert(fs::weakly_canonical(fs::absolute(path))).second)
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
    if (::close(fd) || offset != data.size() || ::rename(temp.c_str(), path.c_str())) {
        ::unlink(temp.c_str());
        throw Problem("WRITE_ERROR", "Could not save complete output.");
    }
}

int run(const Options& opts) {
    const Planner planner = [&](const Json& request) {
        return invoke(opts.adapter.string(), request, opts.timeout);
    };
    if (opts.command == "bench") {
        std::vector<Scenario> inputs;
        for (const auto& path : opts.inputs) inputs.emplace_back(read_json(path));
        Json result = benchmark(inputs, opts.profiles, planner, opts.jobs, opts.repeat);
        emit(opts.output, result);
        return exit_code(result);
    }
    Scenario c(read_json(opts.inputs[0]));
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

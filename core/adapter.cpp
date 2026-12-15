#include "zbench.hpp"

#include <cerrno>
#include <csignal>
#include <poll.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>

extern char** environ;

namespace zbench {
namespace {
using Clock = std::chrono::steady_clock;
using namespace std::chrono_literals;

struct Fd {
    int value;
    explicit Fd(int fd) : value(fd) {}
    Fd(const Fd&) = delete;
    Fd& operator=(const Fd&) = delete;
    ~Fd() { ::close(value); }
};

[[noreturn]] void io_error() {
    throw Problem("ADAPTER_IO", "Could not exchange a request with the adapter.");
}

[[noreturn]] void timed_out() {
    throw Problem("ADAPTER_TIMEOUT", "The adapter exceeded the per-request timeout.");
}

// One process per request. An error, timeout or exception must not leave a
// blocked process (or a wrapper's child) running after the comparison.
class Child {
    pid_t pid_ = -1;
public:
    Child(const std::string& executable, int socket) {
        posix_spawn_file_actions_t actions;
        posix_spawnattr_t attr;
        if (posix_spawn_file_actions_init(&actions)) io_error();
        if (posix_spawnattr_init(&attr)) {
            posix_spawn_file_actions_destroy(&actions);
            io_error();
        }
        char* args[] = {const_cast<char*>(executable.c_str()), nullptr};
        const bool failed =
            posix_spawn_file_actions_adddup2(&actions, socket, STDIN_FILENO) ||
            posix_spawn_file_actions_adddup2(&actions, socket, STDOUT_FILENO) ||
            posix_spawnattr_setpgroup(&attr, 0) ||
            posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETPGROUP) ||
            posix_spawn(&pid_, args[0], &actions, &attr, args, environ);
        posix_spawn_file_actions_destroy(&actions);
        posix_spawnattr_destroy(&attr);
        if (failed) throw Problem("ADAPTER_START", "Cannot launch adapter. Check --adapter and execute permission.");
    }

    Child(const Child&) = delete;
    Child& operator=(const Child&) = delete;
    ~Child() {
        if (pid_ <= 0) return;
        ::kill(-pid_, SIGKILL);
        while (::waitpid(pid_, nullptr, 0) == -1 && errno == EINTR) {}
    }

    void finish(Clock::time_point deadline) {
        int status = 0;
        for (;;) {
            const pid_t done = ::waitpid(pid_, &status, WNOHANG);
            if (done == pid_) break;
            if (done < 0 && errno != EINTR) io_error();
            if (Clock::now() >= deadline) timed_out();
            std::this_thread::sleep_for(100us);
        }
        pid_ = -1;
        if (!WIFEXITED(status) || WEXITSTATUS(status) != 0)
            throw Problem("ADAPTER_EXIT", "Adapter terminated abnormally.");
    }
};

void ready(int fd, short events, Clock::time_point deadline) {
    pollfd item{fd, events, 0};
    for (;;) {
        const auto left = std::chrono::ceil<std::chrono::milliseconds>(deadline - Clock::now());
        if (left <= 0ms) timed_out();
        const int count = ::poll(&item, 1, static_cast<int>(left.count()));
        if (count > 0) return;
        if (count == 0) timed_out();
        if (errno != EINTR) io_error();
    }
}

bool retry() {
    return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR;
}
} // namespace

Json invoke(const std::string& executable, const Json& request, std::chrono::milliseconds timeout) {
    const auto deadline = Clock::now() + timeout;
    const std::string line = request.dump() + '\n';
    if (line.size() > max_message_bytes)
        throw Problem("REQUEST_SIZE", "Request exceeds 1 MiB.");
    int sockets[2];
    if (::socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, sockets)) io_error();
    const Fd parent{sockets[0]};
    Child child = [&] {
        // Close our copy of the peer immediately after spawn, so EOF is observable.
        const Fd peer{sockets[1]};
        return Child(executable, peer.value);
    }();

    std::size_t sent = 0;
    while (sent < line.size()) {
        ready(parent.value, POLLOUT, deadline);
        const auto n = ::send(parent.value, line.data() + sent, line.size() - sent,
                              MSG_DONTWAIT | MSG_NOSIGNAL);
        if (n < 0 && retry()) continue;
        if (n <= 0) io_error();
        sent += static_cast<std::size_t>(n);
    }
    if (::shutdown(parent.value, SHUT_WR)) io_error();

    std::string reply;
    char chunk[8192];
    for (;;) {
        ready(parent.value, POLLIN, deadline);
        const auto n = ::recv(parent.value, chunk, sizeof(chunk), MSG_DONTWAIT);
        if (n < 0 && retry()) continue;
        if (n < 0) io_error();
        if (n == 0) break;
        reply.append(chunk, static_cast<std::size_t>(n));
        if (reply.size() > max_message_bytes)
            throw Problem("RESPONSE_SIZE", "Adapter response exceeds 1 MiB.");
    }
    child.finish(deadline);
    if (reply.empty() || reply.back() != '\n' || reply.find('\n') != reply.size() - 1)
        throw Problem("INVALID_FRAME", "Expected exactly one newline-terminated response.");
    return parse_json(reply);
}
} // namespace zbench

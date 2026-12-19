//! Check the adapter's observed I/O and a set of imports and dependencies on Linux.
#![cfg(target_os = "linux")]

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    thread::{self, sleep},
    time::{Duration, Instant},
};

const ADAPTER: &str = env!("CARGO_BIN_EXE_zbench-zcash-adapter");
const REQUESTS: &str = include_str!("../../evidence/c1/requests.jsonl");
const RESPONSES: &str = include_str!("../../evidence/c1/responses.jsonl");
const TIMEOUT: Duration = Duration::from_secs(5);

// Child does not terminate or reap the process on its own when a test panics.
struct Adapter(Child);

impl Drop for Adapter {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// What the kernel has counted for a process: bytes read, bytes written, reads and writes.
/// It includes files and pipes, whoever opened them.
fn traffic(pid: u32) -> [u64; 4] {
    let report = fs::read_to_string(format!("/proc/{pid}/io")).unwrap();
    ["rchar", "wchar", "syscr", "syscw"].map(|key| {
        let line = report.lines().find(|line| line.starts_with(key)).unwrap();
        line.rsplit(' ').next().unwrap().parse().unwrap()
    })
}

fn open_files(pid: u32) -> Vec<String> {
    let mut files: Vec<String> = fs::read_dir(format!("/proc/{pid}/fd"))
        .unwrap()
        .map(|entry| {
            let entry = entry.unwrap();
            let target = fs::read_link(entry.path()).unwrap();
            format!("{:?} {}", entry.file_name(), target.display())
        })
        .collect();
    files.sort();
    files
}

#[test]
fn a_request_is_the_only_thing_read_and_the_answer_the_only_thing_written() {
    let requests = REQUESTS.split_inclusive('\n');
    let responses = RESPONSES.split_inclusive('\n');
    assert!(!REQUESTS.is_empty(), "empty C1 fixture");
    assert_eq!(
        requests.clone().count(),
        responses.clone().count(),
        "C1 request/response count mismatch"
    );
    assert!(REQUESTS.ends_with('\n') && RESPONSES.ends_with('\n'));

    let mut adapter = Adapter(
        Command::new(ADAPTER)
            .env_clear()
            .current_dir("/")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let pid = adapter.0.id();
    let mut input = adapter.0.stdin.take().unwrap();
    let mut output = BufReader::new(adapter.0.stdout.take().unwrap());
    // Keep a partial or missing line from blocking the test thread indefinitely.
    let (tx, rx) = mpsc::sync_channel(1);
    let reader = thread::spawn(move || {
        loop {
            let mut line = String::new();
            if output.read_line(&mut line).unwrap() == 0 || tx.send(line).is_err() {
                break;
            }
        }
    });
    let mut ask = |request: &str, writes_before: u64| {
        let deadline = Instant::now() + TIMEOUT;
        input.write_all(request.as_bytes()).unwrap();
        let answer = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .expect("adapter did not return a complete reply");
        assert!(answer.ends_with('\n'), "unterminated adapter reply");
        // The answer can arrive a moment before the kernel counts the write that carried it.
        while traffic(pid)[3] == writes_before {
            assert!(Instant::now() < deadline, "adapter write was not counted");
            sleep(Duration::from_millis(1));
        }
        answer
    };

    // A rejected line gets start-up out of the way without calling the SDK.
    let rejected = ask("not a request\n", 0);
    assert!(rejected.contains(r#""source":null"#), "{rejected}");
    let mut before = traffic(pid);
    let files = open_files(pid);

    for (request, recorded) in requests.zip(responses) {
        assert_eq!(ask(request, before[3]), recorded);
        let after = traffic(pid);
        let used: Vec<u64> = after.iter().zip(before).map(|(a, b)| a - b).collect();
        let expected = [request.len() as u64, recorded.len() as u64, 1, 1];
        assert_eq!(used, expected, "{request}");
        assert_eq!(open_files(pid), files);
        before = after;
    }
    drop(input);
    let deadline = Instant::now() + TIMEOUT;
    assert_eq!(
        rx.recv_timeout(TIMEOUT),
        Err(RecvTimeoutError::Disconnected),
        "unexpected extra output or missing EOF"
    );
    reader.join().unwrap();
    loop {
        if let Some(status) = adapter.0.try_wait().unwrap() {
            assert!(status.success(), "{status}");
            break;
        }
        assert!(Instant::now() < deadline, "adapter did not exit after EOF");
        sleep(Duration::from_millis(1));
    }
}

/// Check common network entry points in this dynamically linked test build.
#[test]
fn the_program_does_not_import_common_network_functions() {
    let nm = Command::new("nm")
        .args(["--dynamic", "--undefined-only", ADAPTER])
        .output()
        .expect("binutils, which the linker needs too");
    assert!(nm.status.success());
    let symbols = String::from_utf8(nm.stdout).unwrap();
    let imports: Vec<&str> = symbols
        .lines()
        .filter_map(|line| line.split_whitespace().last()?.split('@').next())
        .collect();
    assert!(imports.contains(&"write"), "{imports:?}");
    for name in ["socket", "connect", "getaddrinfo", "sendto", "recvfrom"] {
        assert!(!imports.contains(&name), "{name} is imported");
    }
}

#[test]
fn the_lockfile_omits_known_wallet_and_network_dependencies() {
    let lock = include_str!("../../adapters/zcash/Cargo.lock").replace('\r', "");
    for name in [
        "zcash_client_sqlite",
        "rusqlite",
        "libsqlite3-sys",
        "tonic",
        "hyper",
        "reqwest",
        "tokio",
        "arti-client",
    ] {
        assert!(!lock.contains(&format!("name = \"{name}\"\n")), "{name}");
    }
}

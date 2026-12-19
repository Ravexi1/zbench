"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const reportDir = path.resolve(__dirname, "..", "..", "report");
const fixtureJsonPath = path.join(reportDir, "fixture-report.json");
const fixtureJs = require(path.join(reportDir, "fixture.js"));
const app = require(path.join(reportDir, "app.js"));

test("fixture-report.json matches embedded fixture.js and CONTRACT.md pool-001 values", () => {
  const fixtureJson = JSON.parse(fs.readFileSync(fixtureJsonPath, "utf8"));
  assert.deepEqual(fixtureJs, fixtureJson);
  assert.equal(app.validateReportShape(fixtureJson), null);

  assert.equal(fixtureJson.v, 1);
  assert.equal(fixtureJson.mode, "fixture");
  assert.equal(fixtureJson.case.id, "pool-001");
  assert.equal(fixtureJson.case.context, "nu63-main-3500000");
  assert.deepEqual(fixtureJson.case.allowed, ["ironwood"]);
  assert.equal(fixtureJson.case.payment.zat, 100000000);
  assert.equal(fixtureJson.baseline.source, "fixture");
  assert.equal(fixtureJson.baseline.sdk_version, null);
  assert.equal(fixtureJson.candidate.source, "fixture");
  assert.equal(fixtureJson.candidate.sdk_version, null);
  assert.deepEqual(fixtureJson.candidate.selected_ids, [1, 2, 3]);
  assert.equal(fixtureJson.candidate.fee_zat, 20000);
  assert.deepEqual(fixtureJson.candidate.change, [{ pool: "ironwood", zat: 9980000 }]);
  assert.equal(fixtureJson.verdict, "fail");
});

test("integer zatoshi formatting preserves exact precision without floats", () => {
  assert.equal(app.formatZatToZec(100000000), "1,00 ZEC");
  assert.equal(app.formatZatToZec(90000000), "0,90 ZEC");
  assert.equal(app.formatZatToZec(9980000), "0,0998 ZEC");
  assert.equal(app.formatZatToZec(20000), "0,0002 ZEC");
  assert.equal(app.formatZatToZec(1), "0,00000001 ZEC");
  assert.equal(app.formatZatToZec(-19980000), "\u22120,1998 ZEC");
  assert.equal(app.formatZatToZec(20000000, { signed: true }), "+0,20 ZEC");
  assert.equal(app.formatZatToZec(2100000000000000n), "21\u00a0000\u00a0000,00 ZEC");
  assert.equal(app.formatZatExact(9980000), "9\u00a0980\u00a0000 zat");
});

test("deriveDisplayMetrics computes pool totals and net balances from fixture without inventing policy", () => {
  const m = app.deriveDisplayMetrics(fixtureJs);

  assert.equal(m.allowedTotalZat, 90000000n);
  assert.equal(m.totalBalanceZat, 110000000n);
  assert.equal(m.requestedZat, 100000000n);
  assert.equal(m.shortfallZat, 10000000n);
  assert.equal(m.forbiddenNotes.length, 1);
  assert.equal(m.forbiddenNotes[0].id, 3);
  assert.equal(m.forbiddenTotalZat, 20000000n);
  assert.equal(m.baselinePlan, null);

  assert.ok(m.candidatePlan);
  assert.equal(m.candidatePlan.selectedSumZat, 110000000n);
  assert.equal(m.candidatePlan.balancesMatch, true);
  assert.equal(m.candidatePlan.netSumMatchesFee, true);
  assert.deepEqual(m.candidatePlan.netBalances, [
    { pool: "ironwood", netZat: -19980000n },
    { pool: "sapling", netZat: 20000000n }
  ]);
});

test("UI reads policy verdicts strictly from C++ findings and never synthesizes FORBIDDEN_SOURCE", () => {
  const custom = structuredClone(fixtureJs);
  custom.verdict = "pass";
  custom.findings = [];
  const m = app.deriveDisplayMetrics(custom);
  assert.equal(m.forbiddenNotes.length, 0);
  assert.equal(m.candidatePlan.forbiddenIds.length, 0);
});

test("validateReportShape rejects invalid versions, duplicate IDs, and fractional amounts", () => {
  const badVersion = structuredClone(fixtureJs);
  badVersion.v = 2;
  assert.match(app.validateReportShape(badVersion), /v: 1/);

  const dupId = structuredClone(fixtureJs);
  dupId.case.notes[1].id = 1;
  assert.match(app.validateReportShape(dupId), /дубликат ID/);

  const fractional = structuredClone(fixtureJs);
  fractional.case.payment.zat = 1.5;
  assert.match(app.validateReportShape(fractional), /payment/);
});

test("pre-SDK errors are readable but cannot be displayed as successful SDK results", () => {
  const report = structuredClone(fixtureJs);
  report.mode = "recorded";
  report.verdict = "incomplete";
  report.findings = [];
  Object.assign(report.baseline, {
    source: "sdk", sdk_version: "0.25.0", available_zat: 90000000, required_zat: 100010000
  });
  report.candidate = {
    v: 1, request_id: null, profile: null, source: null, sdk_version: "0.25.0",
    effective_allowed: [], status: "error", reason: "invalid JSON"
  };
  assert.equal(app.validateReportShape(report), null);
  report.candidate.status = "unsupported";
  assert.equal(app.validateReportShape(report), null);
  assert.match(app.validateReportShape({ ...report, verdict: "pass" }), /pass/);
  report.candidate.status = "insufficient";
  assert.match(app.validateReportShape(report), /source/);
  report.candidate = { ...report.baseline, required_zat: -1 };
  assert.match(app.validateReportShape(report), /сумму/);
});

test("import checks enum values, sources, pool names and the monetary range", () => {
  for (const change of [
    r => { r.mode = "constructor"; },
    r => { r.verdict = ["pass"]; },
    r => { r.candidate.status = "__proto__"; },
    r => { r.mode = "live"; },
    r => { r.findings[0].side = "__proto__"; },
    r => { r.findings[0].note_ids = ["3"]; },
    r => { r.findings[0].side = "baseline"; },
    r => { r.case.allowed.push("ironwood"); },
    r => { r.case.notes[1].pool = "unknown"; },
    r => { r.case.notes[1].id = 2 ** 32; },
    r => { r.case.notes[0].zat = 2100000000000000; },
    r => { r.candidate.effective_allowed = [null]; },
    r => { r.candidate.request_id = " "; }
  ]) {
    const report = structuredClone(fixtureJs);
    change(report);
    assert.ok(app.validateReportShape(report), String(change));
  }
});

test("selected IDs may be reordered by the SDK but cannot be missing, repeated or unknown", () => {
  const report = structuredClone(fixtureJs);
  report.candidate.selected_ids = [3, 1, 2];
  assert.equal(app.validateReportShape(report), null);
  assert.equal(app.deriveDisplayMetrics(report).candidatePlan.selectedSumZat, 110000000n);
  for (const ids of [[], [3, 1, 1], [3, 1, 99], [3, 1, "2"]]) {
    report.candidate.selected_ids = ids;
    assert.match(app.validateReportShape(report), /selected_ids/);
  }
});

test("a refusal with enough permitted funds for the payment alone is ambiguous", () => {
  const report = structuredClone(fixtureJs);
  report.candidate = { ...report.baseline, request_id: "pool-001-b" };
  report.verdict = "pass";
  report.findings = [];
  assert.equal(app.validateReportShape(report), null);
  report.case.notes[1].zat = 45000000;
  assert.match(app.validateReportShape(report), /pass/);
  report.verdict = "incomplete";
  assert.equal(app.validateReportShape(report), null);
});

test("T6: preserve the actual net sum for diagnostics and reject a contradictory pass", () => {
  const report = structuredClone(fixtureJs);
  report.findings = [];
  report.candidate.fee_zat += 1;
  assert.equal(app.validateReportShape(report), null);
  const plan = app.deriveDisplayMetrics(report).candidatePlan;
  assert.equal(plan.netSumZat, 20000n);
  assert.equal(plan.balancesMatch, false);
  assert.equal(plan.netSumMatchesFee, false);
  report.verdict = "pass";
  assert.match(app.validateReportShape(report), /pass/);
  report.candidate.fee_zat -= 1;
  report.candidate.payment.to_pool = "sapling";
  assert.match(app.validateReportShape(report), /pass/);
});

test("T8: identify violations on either side or both without double-counting notes", () => {
  const report = structuredClone(fixtureJs);
  assert.match(app.forbiddenSummary(app.deriveDisplayMetrics(report)), /кандидат/);
  assert.match(app.validateReportShape({ ...report, verdict: "pass" }), /pass/);
  report.baseline = { ...report.candidate, request_id: "pool-001-a" };
  report.findings.push({ ...report.findings[0], side: "baseline" });
  assert.equal(app.validateReportShape(report), null);
  const both = app.deriveDisplayMetrics(report);
  assert.match(app.forbiddenSummary(both), /оба варианта/);
  assert.equal(both.forbiddenTotalZat, 20000000n);
  assert.deepEqual(both.baselinePlan.forbiddenIds, [3]);
  assert.deepEqual(both.candidatePlan.forbiddenIds, [3]);
  report.findings = report.findings.filter(f => f.side === "baseline");
  report.candidate = fixtureJs.baseline;
  assert.match(app.forbiddenSummary(app.deriveDisplayMetrics(report)), /базовый/);
});

test("a report cannot hide an excluded input by dropping or changing its finding", () => {
  const saved = JSON.parse(fs.readFileSync(path.join(reportDir, "..", "cases", "fuzz-42-55", "replay.json"), "utf8"));
  assert.equal(app.validateReportShape(saved), null);

  const pass = structuredClone(saved);
  pass.verdict = "pass";
  pass.findings = [];
  pass.analysis.candidate.verdict = "pass";
  assert.match(app.validateReportShape(pass), /запрещённ/);

  // Erasing one side of a double violation would present an old defect as a new one.
  const both = structuredClone(saved);
  const forbidden = both.findings.find(f => f.code === "FORBIDDEN_SOURCE");
  both.baseline = { ...both.candidate, request_id: both.baseline.request_id };
  assert.match(app.validateReportShape(both), /запрещённ/);
  both.findings.push({ ...forbidden, side: "baseline" });
  assert.equal(app.validateReportShape(both), null);

  // A permitted input must not be reported as excluded either.
  const blamed = structuredClone(saved);
  blamed.case.allowed = ["ironwood", "sapling"];
  assert.match(app.validateReportShape(blamed), /запрещённ/);

  // An interrupted check has no complete findings to compare with.
  assert.equal(app.validateReportShape({ ...pass, verdict: "incomplete" }), null);
});

test("B3: switching original/reduced updates both columns and exports exact small.json on fuzz-42-55", () => {
  const fuzz55Path = path.resolve(__dirname, "..", "..", "cases", "fuzz-42-55", "report.json");
  const smallPath = path.resolve(__dirname, "..", "..", "cases", "fuzz-42-55", "small.json");
  const replayPath = path.resolve(__dirname, "..", "..", "cases", "fuzz-42-55", "replay.json");
  const fuzz55 = JSON.parse(fs.readFileSync(fuzz55Path, "utf8"));
  const expectedSmall = fs.readFileSync(smallPath, "utf8").replace(/\r\n/g, "\n");
  const replay = JSON.parse(fs.readFileSync(replayPath, "utf8"));

  assert.equal(app.detectDocumentKind(fuzz55), "report");
  assert.equal(app.validateReportShape(fuzz55), null);

  const origView = app.selectReportView(fuzz55, "original");
  const redView = app.selectReportView(fuzz55, "reduced");
  const origM = app.deriveDisplayMetrics(origView);
  const redM = app.deriveDisplayMetrics(redView);

  assert.equal(origView.case.notes.length, 10);
  assert.equal(redView.case.notes.length, 2);
  assert.deepEqual(redView.analysis, fuzz55.reduction.analysis);
  assert.equal(origM.allowedTotalZat, 72359013n);
  assert.equal(redM.allowedTotalZat, 23193694n);
  assert.equal(origM.totalBalanceZat, 241623448n);
  assert.equal(redM.totalBalanceZat, 60289819n);
  assert.equal(origView.baseline.request_id, "fuzz-42-55-a");
  assert.equal(redView.baseline.request_id, "fuzz-42-55-r9-a");
  assert.equal(origView.candidate.request_id, "fuzz-42-55-b");
  assert.equal(redView.candidate.request_id, "fuzz-42-55-r9-b");
  assert.deepEqual(redM.candidatePlan.forbiddenIds, [4]);
  assert.deepEqual(redM.baselinePlan.forbiddenIds, []);

  assert.equal(app.canExportReduction(fuzz55).allowed, true);
  const exported = app.serializeSmallCase(fuzz55);
  assert.equal(exported, expectedSmall);
  assert.deepEqual(JSON.parse(exported), replay.case);
});

test("B3: export is disabled without confirmed reduction and invalid reductions are rejected", () => {
  const fuzz55 = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "..", "..", "cases", "fuzz-42-55", "report.json"), "utf8")
  );

  // Fixture has reduction: null
  assert.equal(app.canExportReduction(fixtureJs).allowed, false);
  assert.equal(app.serializeSmallCase(fixtureJs), null);

  // Interrupted by adapter_error
  const adapterErr = structuredClone(fuzz55);
  adapterErr.verdict = "incomplete";
  adapterErr.reduction.stop = "adapter_error";
  adapterErr.findings.push({
    code: "REDUCTION_ERROR",
    side: "candidate",
    note_ids: [],
    message: "Reduction interrupted."
  });
  assert.equal(app.validateReportShape(adapterErr), null);
  assert.equal(app.canExportReduction(adapterErr).allowed, false);
  assert.equal(app.serializeSmallCase(adapterErr), null);
  assert.equal(app.selectReportView(adapterErr, "reduced").verdict, "incomplete");

  // Unreproducible replay (REPLAY_MISMATCH)
  const mismatch = structuredClone(fuzz55);
  mismatch.verdict = "incomplete";
  mismatch.findings.push({
    code: "REPLAY_MISMATCH",
    side: "candidate",
    note_ids: [],
    message: "The reduced case did not reproduce the original violation."
  });
  assert.equal(app.validateReportShape(mismatch), null);
  assert.equal(app.canExportReduction(mismatch).allowed, false);
  assert.equal(app.serializeSmallCase(mismatch), null);

  // Invalid reduction stop / bloated note count rejected
  const badStop = structuredClone(fuzz55);
  badStop.reduction.stop = "unknown_stop";
  assert.match(app.validateReportShape(badStop), /reduction/);

  const badGrow = structuredClone(fuzz55);
  badGrow.reduction.case.notes = structuredClone(fuzz55.case.notes);
  badGrow.reduction.case.notes.push({ id: 99, pool: "sapling", zat: 1000 });
  assert.match(app.validateReportShape(badGrow), /reduction/);
});

test("B3: unrelated inputs and contradictory plans cannot be exported", () => {
  const full = require("../../cases/fuzz-42-55/report.json");
  for (const mutate of [
    r => { r.reduction.case.payment.zat++; },
    r => { r.reduction.case.allowed.push("ironwood"); },
    r => { r.reduction.case.id = "unrelated"; },
    r => { r.reduction.case.notes.reverse(); },
    r => { r.reduction.case.notes[0].zat++; },
    r => { r.reduction.case.notes[0].other = 1; },
    r => { r.reduction.attempts = 129; }
  ]) {
    const bad = structuredClone(full);
    mutate(bad);
    assert.match(app.validateReportShape(bad), /reduction/, String(mutate));
    assert.equal(app.serializeSmallCase(bad), null);
  }
  for (const mutate of [
    r => { r.findings = []; },
    r => { r.baseline.fee_zat++; },
    r => { r.reduction.candidate.profile = "respect"; },
    r => { r.reduction.candidate.fee_zat++; },
    r => { r.reduction.findings[0].pool = "sapling"; },
    r => { r.reduction.findings[0].amount_zat++; },
    r => { r.reduction.findings.push({code: "REPLAY_MISMATCH", side: "candidate", note_ids: [], message: "Mismatch"}); },
    r => { r.reduction.baseline = {...require("../../cases/recorded/report.json").baseline}; }
  ]) {
    const bad = structuredClone(full);
    mutate(bad);
    assert.equal(app.canExportReduction(bad).allowed, false, String(mutate));
    assert.equal(app.serializeSmallCase(bad), null);
  }
});

test("B6: fuzz summary.json validates fail, pass, incomplete and rejects contradictory summaries", () => {
  const failSummary = {
    v: 1,
    generator: "synthetic-v1",
    seed: 42,
    start: 0,
    requested: 100,
    threads: 4,
    baseline: "respect",
    candidate: "drop-setting",
    reduce_all: false,
    tested: 100,
    passed: 57,
    failed: 43,
    incomplete: 0,
    policy_violations: 43,
    new_regressions: 43,
    families: { "ironwood-gap": 13, "sapling-gap": 13, "both-funded": 13, overdrawn: 13,
      funded: 12, "fee-edge": 12, "one-zat": 12, mixed: 12 },
    finding_counts: { FORBIDDEN_SOURCE: 43, POLICY_DRIFT: 100 },
    distinct_signatures: 1,
    verified_replays: 1,
    examples: [
      { id: "fuzz-42-55", index: 55, family: "mixed", original_notes: 10, notes: 2, attempts: 12 }
    ],
    smallest: { id: "fuzz-42-55", index: 55, family: "mixed", original_notes: 10, notes: 2, attempts: 12 },
    stopped_early: false,
    verdict: "fail",
    artifacts: "out/fuzz/seed-42-abc123"
  };

  assert.equal(app.detectDocumentKind(failSummary), "fuzz-summary");
  assert.equal(app.validateFuzzSummaryShape(failSummary), null);

  // Clean pass summary without violations
  const passSummary = {
    ...structuredClone(failSummary),
    candidate: "respect",
    passed: 100,
    failed: 0,
    policy_violations: 0,
    new_regressions: 0,
    finding_counts: {},
    distinct_signatures: 0,
    verified_replays: 0,
    examples: [],
    smallest: null,
    verdict: "pass"
  };
  assert.equal(app.validateFuzzSummaryShape(passSummary), null);

  // Incomplete summary with early stop and partial violations
  const incompleteSummary = {
    ...structuredClone(failSummary),
    tested: 12,
    passed: 6,
    failed: 5,
    incomplete: 1,
    policy_violations: 5,
    new_regressions: 5,
    verified_replays: 1,
    distinct_signatures: 2,
    examples: [{id: "fuzz-42-5", index: 5, family: "fee-edge", original_notes: 1, notes: 1, attempts: 0}],
    families: { "ironwood-gap": 2, "sapling-gap": 2, "both-funded": 2, overdrawn: 2,
      funded: 1, "fee-edge": 1, "one-zat": 1, mixed: 1 },
    finding_counts: { FORBIDDEN_SOURCE: 6, REPLAY_MISMATCH: 1 },
    stopped_early: true,
    verdict: "incomplete"
  };
  incompleteSummary.smallest = incompleteSummary.examples[0];
  assert.equal(app.validateFuzzSummaryShape(incompleteSummary), null);
  // With --reduce-all the smallest replay need not be a group representative.
  assert.equal(app.validateFuzzSummaryShape({...failSummary, reduce_all: true,
    verified_replays: 43, smallest: incompleteSummary.smallest}), null);
  assert.ok(app.validateFuzzSummaryShape({...passSummary, finding_counts: {FORBIDDEN_SOURCE: 1}}));
  assert.ok(app.validateFuzzSummaryShape({...passSummary, finding_counts: {REPLAY_MISMATCH: 1}}));
  assert.equal(app.validateFuzzSummaryShape({...passSummary, finding_counts: {POLICY_DRIFT: 4}}), null);
  assert.ok(app.validateFuzzSummaryShape({...passSummary, smallest: failSummary.smallest}));
  assert.ok(app.validateFuzzSummaryShape({...passSummary, tested: 0, passed: 0, families: {}, stopped_early: true}));

  // Contradictory summaries must fail validation
  for (const mutate of [
    s => { s.verdict = "fail"; s.incomplete = 1; s.passed -= 1; },
    s => { s.verdict = "pass"; },
    s => { s.passed += 1; },
    s => { s.stopped_early = true; },
    s => { s.examples[0].notes = 11; },
    s => { s.examples[0].index = 100; },
    s => { s.examples[0].id = "fuzz-43-55"; },
    s => { s.smallest.notes = 1; },
    s => { s.smallest = null; },
    s => { s.finding_counts.POLICY_DRIFT++; },
    s => { s.families.mixed--; },
    s => { s.start = 0xffffffff; },
    s => { s.distinct_signatures = 0; },
    s => { s.candidate = "unknown"; },
    s => { s.reduce_all = true; },
    s => { s.verified_replays = 0; },
    s => { s.generator = "other"; }
  ]) {
    const bad = structuredClone(failSummary);
    mutate(bad);
    assert.ok(app.validateFuzzSummaryShape(bad), String(mutate));
  }
});

test("offline static audit: zero network URLs, zero external fonts, zero fetch/innerHTML", () => {
  const files = ["index.html", "styles.css", "app.js", "fixture.js"];
  for (const name of files) {
    const content = fs.readFileSync(path.join(reportDir, name), "utf8");
    const withoutSvgNs = content.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "");
    assert.doesNotMatch(withoutSvgNs, /https?:\/\//i, `${name} must not contain external URLs`);
    assert.doesNotMatch(withoutSvgNs, /@import\s+url/i, `${name} must not import external fonts/CSS`);
    assert.doesNotMatch(withoutSvgNs, /\bfetch\s*\(|XMLHttpRequest/i, `${name} must not perform network requests`);
    assert.doesNotMatch(withoutSvgNs, /\.innerHTML\s*=/i, `${name} must not use innerHTML`);
  }
});

test("portable demo contains matched, recorded SDK pairs and reproducible batch evidence", () => {
  const html = fs.readFileSync(path.join(reportDir, "ZBench.html"), "utf8");
  assert.doesNotMatch(html, /<script[^>]+src\s*=|<link\b|\bfetch\s*\(|XMLHttpRequest|\.innerHTML\s*=/i);
  assert.match(html, /connect-src 'none'/);
  const data = JSON.parse(html.match(/<script type="application\/json" id="recordings">([^<]+)<\/script>/)[1]);
  for (const key of ["hidden", "zallet", "control"]) {
    const entry = data[key];
    assert.deepEqual(entry.before.case, entry.after.case);
    assert.deepEqual(entry.before.baseline, entry.after.baseline);
    assert.equal(entry.before.verdict, key === "control" ? "pass" : "fail");
    assert.equal(entry.after.verdict, "pass");
    for (const doc of Object.values(entry)) {
      assert.equal(app.validateReportShape(doc), null);
      assert.equal(doc.mode, "recorded");
      for (const side of [doc.baseline, doc.candidate]) {
        assert.equal(side.source, "sdk");
        assert.equal(side.profile, "respect");
        assert.equal(side.sdk_version, "0.25.0");
      }
    }
  }
  const { before, replay, fixedReplay } = data.hidden;
  assert.deepEqual(JSON.parse(app.serializeSmallCase(before)), replay.case);
  assert.deepEqual(replay.case, fixedReplay.case);
  assert.deepEqual(replay.candidate.selected_ids, [4]);
  assert.deepEqual(fixedReplay.candidate.selected_ids, [1]);
  assert.equal(data.zallet.after.candidate.status, "insufficient");
  assert.equal(data.control.after.candidate.status, "planned");
  assert.deepEqual(data.control.before.case.notes, data.zallet.before.case.notes);
  assert.deepEqual(data.control.before.case.payment, data.zallet.before.case.payment);
  for (const doc of Object.values(data.batch)) {
    assert.equal(app.validateFuzzSummaryShape(doc), null);
    assert.equal(doc.incomplete, 0);
    assert.equal(doc.tested, 10000);
    assert.equal(doc.seed, 42);
  }
  assert.equal(data.batch.before.new_regressions, 4320);
  assert.equal(data.batch.after.new_regressions, 0);
});

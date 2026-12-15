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

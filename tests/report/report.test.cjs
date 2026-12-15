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

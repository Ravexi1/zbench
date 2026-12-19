"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../../report/app.js");
const report = require("../../cases/recorded/report.json");

test("a covered payment needs consistent core evidence for a fee or dust refusal", () => {
  const doc = structuredClone(report);
  doc.verdict = "pass";
  doc.findings = [];
  doc.case.notes = [{id: 1, pool: "ironwood", zat: 100013030}];
  doc.baseline.available_zat = doc.case.notes[0].zat;
  doc.baseline.required_zat = 100015000;
  doc.candidate = {...doc.baseline, request_id: "pool-001-b"};
  const evidence = {verdict: "pass", refusal_check: "dust_change", policy_fee_zat: 10000,
    min_change_zat: 5000, shortfall_zat: 1970};
  doc.analysis = {allowed_zat: 100013030, balance_zat: 100013030, new_regression: false,
    baseline: evidence, candidate: {...evidence}};
  assert.equal(app.validateReportShape(doc), null);
  assert.equal(app.deriveDisplayMetrics(doc).refusals.baseline.shortfall_zat, 1970);
  doc.candidate.effective_allowed = ["ironwood", "sapling"];
  assert.match(app.validateReportShape(doc), /pass/);
  doc.candidate.effective_allowed = ["ironwood"];
  doc.analysis.candidate.shortfall_zat++;
  assert.match(app.validateReportShape(doc), /pass/);
  delete doc.analysis.candidate;
  assert.match(app.validateReportShape(doc), /pass/);
  doc.case.notes[0].zat = doc.baseline.available_zat = doc.candidate.available_zat = 100009999;
  doc.analysis.allowed_zat = doc.analysis.balance_zat = 100009999;
  doc.baseline.required_zat = doc.candidate.required_zat = 100010000;
  doc.analysis.baseline = doc.analysis.candidate = {...evidence, refusal_check: "fee_shortfall", shortfall_zat: 1};
  assert.equal(app.validateReportShape(doc), null);
});

test("the reduced view and export preserve the reason for a refusal", () => {
  const doc = structuredClone(report);
  doc.case.notes = [{id: 1, pool: "ironwood", zat: 100013030}, {id: 3, pool: "sapling", zat: 110000000}];
  Object.assign(doc.baseline, {available_zat: 100013030, required_zat: 100015000});
  doc.analysis.baseline = {verdict: "pass", refusal_check: "dust_change",
    policy_fee_zat: 10000, min_change_zat: 5000, shortfall_zat: 1970};
  Object.assign(doc.analysis, {allowed_zat: 100013030, balance_zat: 210013030});
  doc.candidate.selected_ids = [3];
  doc.findings[0].amount_zat = doc.analysis.candidate.forbidden_zat = 110000000;
  doc.analysis.candidate.net_zat = {ironwood: -109980000, sapling: 110000000};
  const {analysis, baseline, candidate, findings, verdict} = doc;
  doc.reduction = structuredClone({analysis, baseline, candidate, findings, verdict,
    case: doc.case, stop: "fixed_point", attempts: 2});
  const reduced = app.selectReportView(doc, "reduced");
  assert.equal(app.deriveDisplayMetrics(reduced).refusals.baseline.shortfall_zat, 1970);
  assert.deepEqual(JSON.parse(app.serializeSmallCase(doc)), doc.case);
  delete doc.reduction.analysis.baseline.refusal_check;
  assert.equal(app.serializeSmallCase(doc), null);
  doc.reduction.case.notes.shift();
  doc.reduction.baseline.available_zat = 0;
  assert.equal(app.serializeSmallCase(doc), null);
});

test("fuzz report and replay show two valid plans with one forbidden source", () => {
  const original = require("../../cases/fuzz-42-55/report.json");
  const replay = require("../../cases/fuzz-42-55/replay.json");
  assert.equal(original.case.notes.length, 10);
  assert.equal(replay.case.notes.length, 2);
  assert.deepEqual(original.reduction.case, replay.case);
  for (const doc of [original, replay]) {
    assert.equal(app.validateReportShape(doc), null);
    const metrics = app.deriveDisplayMetrics(doc);
    assert.ok(metrics.baselinePlan.balancesMatch && metrics.candidatePlan.balancesMatch);
    assert.deepEqual(metrics.baselinePlan.forbiddenIds, []);
    assert.ok(metrics.candidatePlan.forbiddenIds.includes(4));
  }
});

test("viewer accepts the C++ capture and agrees on each signed net balance", () => {
  assert.equal(app.validateReportShape(report), null);
  assert.equal(report.mode, "recorded");
  const m = app.deriveDisplayMetrics(report);
  assert.equal(m.allowedTotalZat, BigInt(report.analysis.allowed_zat));
  assert.equal(m.totalBalanceZat, BigInt(report.analysis.balance_zat));
  assert.equal(m.candidatePlan.forbiddenSumZat, BigInt(report.analysis.candidate.forbidden_zat));
  for (const { pool, netZat } of m.candidatePlan.netBalances) {
    assert.equal(netZat, BigInt(report.analysis.candidate.net_zat[pool]));
  }
  assert.equal(m.candidatePlan.netSumZat, BigInt(report.candidate.fee_zat));
  assert.deepEqual(m.candidatePlan.forbiddenIds, [3]);
});

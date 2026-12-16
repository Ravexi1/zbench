"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../../report/app.js");
const report = require("../../cases/recorded/report.json");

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

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../../report/app.js");
const report = require("../../cases/recorded/report.json");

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

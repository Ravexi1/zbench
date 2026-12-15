(function (root) {
  "use strict";

  // Embedded copy of report/fixture-report.json so file:// opens offline without fetch/CORS.
  var ZBENCH_FIXTURE_REPORT = {
    v: 1,
    mode: "fixture",
    case: {
      v: 1,
      id: "pool-001",
      context: "nu63-main-3500000",
      allowed: ["ironwood"],
      payment: {
        to_pool: "ironwood",
        zat: 100000000
      },
      notes: [
        { id: 1, pool: "ironwood", zat: 55000000 },
        { id: 2, pool: "ironwood", zat: 35000000 },
        { id: 3, pool: "sapling", zat: 20000000 }
      ]
    },
    baseline: {
      v: 1,
      request_id: "pool-001-a",
      profile: "respect",
      source: "fixture",
      sdk_version: null,
      effective_allowed: ["ironwood"],
      status: "insufficient",
      reason: "insufficient_funds"
    },
    candidate: {
      v: 1,
      request_id: "pool-001-b",
      profile: "drop-setting",
      source: "fixture",
      sdk_version: null,
      effective_allowed: ["ironwood", "sapling"],
      status: "planned",
      selected_ids: [1, 2, 3],
      payment: {
        to_pool: "ironwood",
        zat: 100000000
      },
      change: [
        { pool: "ironwood", zat: 9980000 }
      ],
      fee_zat: 20000
    },
    verdict: "fail",
    findings: [
      {
        code: "FORBIDDEN_SOURCE",
        side: "candidate",
        note_ids: [3],
        message: "Выбрана запись #3 из запрещённого пула sapling при ограничении пользователя ironwood."
      },
      {
        code: "POLICY_DRIFT",
        side: "candidate",
        note_ids: [],
        message: "Фактическая политика SDK (ironwood, sapling) шире исходного ограничения пользователя (ironwood)."
      }
    ],
    reduction: null
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = ZBENCH_FIXTURE_REPORT;
  } else {
    root.ZBENCH_FIXTURE_REPORT = ZBENCH_FIXTURE_REPORT;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);

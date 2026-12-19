(function (root) {
  "use strict";

  var ZAT_PER_ZEC = 100000000n;
  var MAX_ZAT = 2100000000000000;
  var VALID_MODES = new Set(["live", "recorded", "fixture"]);
  var VALID_VERDICTS = new Set(["pass", "fail", "incomplete"]);
  var VALID_STATUSES = new Set(["planned", "insufficient", "unsupported", "error"]);
  var VALID_STOPS = new Set(["fixed_point", "attempt_limit", "adapter_error"]);
  var POOLS = new Set(["ironwood", "sapling"]);

  function toBigIntZat(value) {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isSafeInteger(value)) {
      return BigInt(value);
    }
    throw new Error("Ожидалось целое число затоши");
  }

  function groupThousands(digits) {
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  }

  function formatZatToZec(zatValue, options) {
    var opts = options || {};
    var n = toBigIntZat(zatValue);
    var sign = n < 0n ? "\u2212" : opts.signed && n > 0n ? "+" : "";
    var abs = n < 0n ? -n : n;
    var whole = abs / ZAT_PER_ZEC;
    var fracRaw = (abs % ZAT_PER_ZEC).toString().padStart(8, "0");
    var trimmed = fracRaw.replace(/0+$/, "");
    var frac = trimmed.length < 2 ? fracRaw.slice(0, 2) : trimmed;
    return sign + groupThousands(whole.toString()) + "," + frac + " ZEC";
  }

  function formatZatExact(zatValue, options) {
    var opts = options || {};
    var n = toBigIntZat(zatValue);
    var sign = n < 0n ? "\u2212" : opts.signed && n > 0n ? "+" : "";
    var abs = n < 0n ? -n : n;
    return sign + groupThousands(abs.toString()) + " zat";
  }

  function formatAmount(zatValue, unit, options) {
    return unit === "zat" ? formatZatExact(zatValue, options) : formatZatToZec(zatValue, options);
  }

  function hasText(v) {
    return typeof v === "string" && v.trim().length > 0;
  }

  function isZat(v) {
    return Number.isSafeInteger(v) && v >= 0 && v <= MAX_ZAT;
  }

  function isUint32(v) {
    return Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  }

  function isNonNegInt(v) {
    return Number.isSafeInteger(v) && v >= 0;
  }

  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function isNoteId(v) {
    return Number.isInteger(v) && v > 0 && v <= 0xffffffff;
  }

  function validPools(pools) {
    return Array.isArray(pools) && pools.length <= POOLS.size &&
      pools.every(function (pool) { return POOLS.has(pool); }) && new Set(pools).size === pools.length;
  }

  function validateSide(side, label, mode, noteIds) {
    if (!side || typeof side !== "object" || Array.isArray(side)) {
      return "Поле " + label + " должно быть объектом.";
    }
    if (side.v !== 1) return label + ".v должно быть равно 1.";
    if (!VALID_STATUSES.has(side.status)) return label + ".status имеет неизвестное значение.";
    var noCall = side.source === null && (side.status === "error" || side.status === "unsupported");
    if (!noCall && side.source !== (mode === "fixture" ? "fixture" : "sdk")) {
      return label + ".source не соответствует режиму отчёта.";
    }
    if (!hasText(side.profile) && !(noCall && side.profile === null)) {
      return label + ".profile должно быть непустой строкой.";
    }
    if (!hasText(side.request_id) && !(noCall && side.request_id === null)) {
      return label + ".request_id должно быть непустой строкой.";
    }
    if (!hasText(side.sdk_version) && !(side.source !== "sdk" && side.sdk_version === null)) {
      return label + ".sdk_version имеет неверный формат.";
    }
    if (!validPools(side.effective_allowed) || (noCall && side.effective_allowed.length !== 0)) {
      return label + ".effective_allowed содержит неверный список пулов.";
    }
    if (side.status === "planned") {
      var ids = side.selected_ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > noteIds.size ||
          !ids.every(function (id) { return noteIds.has(id); }) || new Set(ids).size !== ids.length) {
        return label + ".selected_ids должно содержать уникальные ID из case.notes.";
      }
      if (!side.payment || !POOLS.has(side.payment.to_pool) || !isZat(side.payment.zat) || !side.payment.zat) {
        return label + ".payment имеет неверный формат.";
      }
      if (!Array.isArray(side.change)) {
        return label + ".change должно быть массивом.";
      }
      for (var i = 0; i < side.change.length; i++) {
        var ch = side.change[i];
        if (!ch || !POOLS.has(ch.pool) || !isZat(ch.zat)) {
          return label + ".change[" + i + "] имеет неверный формат.";
        }
      }
      if (!isZat(side.fee_zat)) {
        return label + ".fee_zat должно быть неотрицательным целым числом.";
      }
    } else if (!hasText(side.reason)) {
      return label + ".reason должно содержать причину отказа или ошибки.";
    } else if (side.status === "insufficient" &&
        ((side.available_zat !== undefined && !isZat(side.available_zat)) ||
         (side.required_zat !== undefined && (!isZat(side.required_zat) || !side.required_zat)) ||
         side.available_zat >= side.required_zat)) {
      return label + " содержит некорректную доступную или требуемую сумму.";
    }
    return null;
  }

  // The reducer can only delete notes. IDs, amounts, pools and wire order
  // must survive unchanged, as must the full payment and original policy.
  function isReductionOf(small, full) {
    if (small.id !== full.id || small.context !== full.context ||
        small.allowed.join() !== full.allowed.join() ||
        small.payment.zat !== full.payment.zat || small.payment.to_pool !== full.payment.to_pool ||
        Object.keys(small).length !== 6 || Object.keys(small.payment).length !== 2) return false;
    var next = 0;
    for (var note of small.notes) {
      while (next < full.notes.length && full.notes[next].id !== note.id) next++;
      var original = full.notes[next++];
      if (!original || note.pool !== original.pool || note.zat !== original.zat ||
          Object.keys(note).length !== 3) return false;
    }
    return true;
  }

  function validateReportShape(report) {
    if (!report || typeof report !== "object" || Array.isArray(report)) {
      return "Корень файла должен быть JSON-объектом.";
    }
    if (report.v !== 1) return "Поддерживается только контракт v: 1.";
    if (!VALID_MODES.has(report.mode)) return "Поле mode должно быть live, recorded или fixture.";
    if (!VALID_VERDICTS.has(report.verdict)) return "Поле verdict должно быть pass, fail или incomplete.";
    if (!Array.isArray(report.findings)) return "Поле findings должно быть массивом.";

    var c = report.case;
    if (!c || typeof c !== "object" || c.v !== 1) return "Поле case должно быть объектом v: 1.";
    if (!hasText(c.id)) return "Поле case.id обязательно.";
    if (c.context !== "nu63-main-3500000") return "Неизвестный case.context для v1.";
    if (!validPools(c.allowed) || !c.allowed.length) {
      return "Поле case.allowed должно содержать пулы v1 без повторов.";
    }
    if (!c.payment || c.payment.to_pool !== "ironwood" || !isZat(c.payment.zat) || !c.payment.zat) {
      return "Поле case.payment должно содержать to_pool и положительное целое zat.";
    }
    if (!Array.isArray(c.notes) || c.notes.length < 1 || c.notes.length > 64) {
      return "Поле case.notes должно содержать от 1 до 64 записей.";
    }

    var seenIds = new Set();
    var total = 0;
    for (var i = 0; i < c.notes.length; i++) {
      var note = c.notes[i];
      if (!note || !isNoteId(note.id) || !POOLS.has(note.pool) || !isZat(note.zat) || !note.zat) {
        return "Запись case.notes[" + i + "] должна иметь целые положительные id и zat и строковый pool.";
      }
      if (seenIds.has(note.id)) return "Обнаружен дубликат ID записи: #" + note.id + ".";
      seenIds.add(note.id);
      if (note.zat > MAX_ZAT - total) return "Сумма case.notes превышает лимит Zcash.";
      total += note.zat;
    }

    var baseErr = validateSide(report.baseline, "baseline", report.mode, seenIds);
    if (baseErr) return baseErr;
    var candErr = validateSide(report.candidate, "candidate", report.mode, seenIds);
    if (candErr) return candErr;

    for (var f = 0; f < report.findings.length; f++) {
      var item = report.findings[f];
      if (!item || !hasText(item.code) || !hasText(item.message) ||
          (item.side !== "baseline" && item.side !== "candidate") ||
          !Array.isArray(item.note_ids) || !item.note_ids.every(isNoteId)) {
        return "Элемент findings[" + f + "] имеет неверный формат.";
      }
      if (item.code === "FORBIDDEN_SOURCE") {
        var side = report[item.side];
        if (side.status !== "planned" || !item.note_ids.length ||
            !item.note_ids.every(function (id) { return side.selected_ids.includes(id); })) {
          return "Замечание FORBIDDEN_SOURCE должно указывать на выбранные записи своей стороны.";
        }
        if (report.verdict === "pass") return "Вердикт pass несовместим с FORBIDDEN_SOURCE.";
      }
    }
    if (report.reduction !== null && report.reduction !== undefined) {
      var red = report.reduction;
      if (!isPlainObject(red)) {
        return "Поле reduction должно быть объектом или null.";
      }
      if (!isNonNegInt(red.attempts) || red.attempts > 128 || !VALID_STOPS.has(red.stop)) {
        return "Поле reduction должно содержать число попыток и допустимую причину остановки.";
      }
      var redErr = validateReportShape({
        v: report.v,
        mode: report.mode,
        case: red.case,
        baseline: red.baseline,
        candidate: red.candidate,
        verdict: red.verdict,
        analysis: red.analysis,
        findings: red.findings,
        reduction: null
      });
      if (redErr) return "Поле reduction некорректно: " + redErr;
      if (!isReductionOf(red.case, c)) {
        return "В reduction.case допустимо только удаление записей с сохранением порядка.";
      }
    }
    if (report.verdict === "incomplete") return null;

    // The core names every excluded input of a plan it has checked. The page counts
    // them from the findings, so a missing one would show a violation as allowed.
    var metrics = deriveDisplayMetrics(report);
    for (var plan of [metrics.baselinePlan, metrics.candidatePlan]) {
      if (!plan || !plan.balancesMatch || !plan.paymentMatches) continue;
      var excluded = plan.selectedNotes.filter(function (n) { return !metrics.allowedSet[n.pool]; });
      if (excluded.map(function (n) { return n.id; }).join() !== plan.forbiddenIds.join()) {
        return "Замечания FORBIDDEN_SOURCE не совпадают с выбранными записями из запрещённых пулов.";
      }
    }
    if (report.verdict === "pass" &&
        (!canShowPass(report.baseline, metrics.baselinePlan, metrics.shortfallZat, metrics.refusals.baseline) ||
         !canShowPass(report.candidate, metrics.candidatePlan, metrics.shortfallZat, metrics.refusals.candidate))) {
      return "Вердикт pass несовместим с ошибкой, некорректным планом или неоднозначным отказом.";
    }

    return null;
  }

  function detectDocumentKind(doc) {
    if (!isPlainObject(doc)) return "unknown";
    if (typeof doc.generator === "string" || Array.isArray(doc.examples) || typeof doc.tested === "number") {
      return "fuzz-summary";
    }
    if (doc.case !== undefined || doc.mode !== undefined) {
      return "report";
    }
    return "unknown";
  }

  function validateFuzzExample(ex, label, summary) {
    if (!isPlainObject(ex)) return label + " должен быть объектом.";
    if (!hasText(ex.id)) return label + ".id обязательно.";
    if (!isUint32(ex.index)) return label + ".index должен быть uint32.";
    if (ex.index < summary.start || ex.index >= summary.start + summary.tested ||
        ex.id !== "fuzz-" + summary.seed + "-" + ex.index) {
      return label + " не относится к проверенному диапазону этой серии.";
    }
    if (!hasText(ex.family)) return label + ".family обязательно.";
    if (!isNonNegInt(summary.families[ex.family]) || !summary.families[ex.family]) {
      return label + ".family отсутствует среди проверенных семейств.";
    }
    if (!Number.isInteger(ex.original_notes) || ex.original_notes < 1 || ex.original_notes > 64) {
      return label + ".original_notes должно быть в диапазоне 1..64.";
    }
    if (!Number.isInteger(ex.notes) || ex.notes < 1 || ex.notes > ex.original_notes) {
      return label + ".notes должно быть в диапазоне 1..original_notes.";
    }
    if (!isNonNegInt(ex.attempts) || ex.attempts > 128) return label + ".attempts вне диапазона 0..128.";
    return null;
  }

  function validateCountMap(map, label, tested) {
    if (!isPlainObject(map)) return "Поле " + label + " должно быть объектом счётчиков.";
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      if (!isNonNegInt(map[keys[i]]) || map[keys[i]] > tested) {
        return label + "[" + keys[i] + "] должно быть целым от 0 до tested.";
      }
    }
    return null;
  }

  function validateFuzzSummaryShape(summary) {
    if (!isPlainObject(summary)) return "Корень файла должен быть JSON-объектом.";
    if (summary.v !== 1) return "Поддерживается только контракт v: 1.";
    if (summary.generator !== "synthetic-v1") return "Неизвестный generator для fuzz summary v1.";
    if (!isUint32(summary.seed) || !isUint32(summary.start)) {
      return "Поля seed и start должны быть целыми uint32.";
    }
    if (!Number.isInteger(summary.requested) || summary.requested < 1 || summary.requested > 1000000) {
      return "Поле requested должно быть в диапазоне 1..1000000.";
    }
    if (!Number.isInteger(summary.threads) || summary.threads < 1 || summary.threads > 32) {
      return "Поле threads должно быть в диапазоне 1..32.";
    }
    var profiles = ["respect", "drop-setting"];
    if (!profiles.includes(summary.baseline) || !profiles.includes(summary.candidate)) {
      return "В полях baseline и candidate ожидаются профили respect или drop-setting.";
    }
    if (typeof summary.reduce_all !== "boolean" || typeof summary.stopped_early !== "boolean") {
      return "Поля reduce_all и stopped_early должны быть логическими.";
    }
    var countFields = [
      "tested", "passed", "failed", "incomplete",
      "policy_violations", "new_regressions", "distinct_signatures", "verified_replays"
    ];
    for (var i = 0; i < countFields.length; i++) {
      if (!isNonNegInt(summary[countFields[i]])) {
        return "Поле " + countFields[i] + " должно быть неотрицательным целым.";
      }
    }
    if (!summary.tested || summary.tested > summary.requested ||
        !isUint32(summary.start + summary.requested - 1)) {
      return "Серия должна включать хотя бы одну проверку и укладываться в диапазон uint32.";
    }
    if (summary.passed + summary.failed + summary.incomplete !== summary.tested) {
      return "Сумма passed + failed + incomplete должна совпадать с tested.";
    }
    if (summary.stopped_early !== (summary.tested < summary.requested) ||
        (summary.stopped_early && !summary.incomplete)) {
      return "Поле stopped_early не соответствует соотношению tested и requested.";
    }
    if (summary.policy_violations > summary.failed) {
      return "Поле policy_violations не может превышать failed.";
    }
    if (summary.new_regressions > summary.policy_violations) {
      return "Поле new_regressions не может превышать policy_violations.";
    }
    if (summary.verified_replays > summary.policy_violations) {
      return "Поле verified_replays не может превышать policy_violations.";
    }
    if (!VALID_VERDICTS.has(summary.verdict)) {
      return "Поле verdict должно быть pass, fail или incomplete.";
    }
    var expectedVerdict = summary.incomplete > 0 ? "incomplete" : summary.failed > 0 ? "fail" : "pass";
    if (summary.verdict !== expectedVerdict) {
      return "Поле verdict (" + summary.verdict + ") противоречит счётчикам failed/incomplete.";
    }
    var famErr = validateCountMap(summary.families, "families", summary.tested);
    if (famErr) return famErr;
    if (Object.values(summary.families).reduce(function (n, count) { return n + count; }, 0) !== summary.tested) {
      return "Сумма счётчиков семейств должна совпадать с tested.";
    }
    var codeErr = validateCountMap(summary.finding_counts, "finding_counts", summary.tested);
    if (codeErr) return codeErr;
    // A failed replay can retain FORBIDDEN_SOURCE but counts as incomplete.
    var forbidden = summary.finding_counts.FORBIDDEN_SOURCE || 0;
    if (forbidden < summary.policy_violations || forbidden > summary.policy_violations + summary.incomplete ||
        summary.distinct_signatures > forbidden ||
        (summary.verdict === "pass" && Object.keys(summary.finding_counts).some(function (code) {
          return code !== "POLICY_DRIFT" && summary.finding_counts[code] > 0;
        }))) {
      return "Счётчики FORBIDDEN_SOURCE, нарушений и неполных проверок не согласованы.";
    }

    if (!Array.isArray(summary.examples)) {
      return "Поле examples должно быть массивом.";
    }
    if (summary.examples.length > summary.verified_replays || summary.examples.length > summary.distinct_signatures ||
        (summary.reduce_all ? summary.policy_violations : summary.examples.length) !== summary.verified_replays ||
        (summary.verified_replays > 0) !== (summary.smallest != null)) {
      return "Поля examples и smallest не согласованы с подтверждёнными повторами.";
    }
    for (var e = 0; e < summary.examples.length; e++) {
      var exErr = validateFuzzExample(summary.examples[e], "examples[" + e + "]", summary);
      if (exErr) return exErr;
      if (e && summary.examples[e - 1].index >= summary.examples[e].index) {
        return "Индексы examples должны идти по возрастанию без повторов.";
      }
    }
    if (summary.smallest !== null && summary.smallest !== undefined) {
      var smErr = validateFuzzExample(summary.smallest, "smallest", summary);
      if (smErr) return smErr;
      if (summary.examples.some(function (ex) { return ex.notes < summary.smallest.notes; }) ||
          (!summary.reduce_all && !summary.examples.some(function (ex) {
            return ex.index === summary.smallest.index && ex.notes === summary.smallest.notes;
          }))) return "Поле smallest противоречит примерам сокращения.";
    }
    if (summary.artifacts !== undefined && summary.artifacts !== null && !hasText(summary.artifacts)) {
      return "Поле artifacts должно быть непустой строкой.";
    }
    return null;
  }

  function selectReportView(report, viewMode) {
    if (viewMode === "reduced" && report && isPlainObject(report.reduction)) {
      var r = report.reduction;
      var extra = report.findings.filter(function (f) {
        return f.code === "REPLAY_MISMATCH" || f.code === "REDUCTION_ERROR";
      });
      return {
        v: report.v,
        mode: report.mode,
        case: r.case,
        baseline: r.baseline,
        candidate: r.candidate,
        analysis: r.analysis,
        verdict: report.verdict === "incomplete" ? "incomplete" : r.verdict,
        findings: extra.length ? r.findings.concat(extra) : r.findings,
        reduction: report.reduction
      };
    }
    return report;
  }

  // Check the evidence behind the existing findings before exporting.
  // IDs may change on reselection. The violating sides and pools may not.
  function exportSignature(report) {
    var m = deriveDisplayMetrics(report);
    var signature = [];
    for (var key of ["baseline", "candidate"]) {
      var side = report[key];
      var plan = m[key + "Plan"];
      if (side.source !== "sdk" || (!plan && side.reason !== "insufficient_funds") ||
          !canShowPass(side, plan, m.shortfallZat, m.refusals[key])) return null;
      var findings = m.findingsBySide[key].filter(function (f) { return f.code !== "POLICY_DRIFT"; });
      if (findings.length > 1 || (findings.length && findings[0].code !== "FORBIDDEN_SOURCE")) return null;
      var excluded = plan ? plan.selectedNotes.filter(function (n) { return !m.allowedSet[n.pool]; }) : [];
      var f = findings[0];
      if (excluded.length) {
        if (!f || f.note_ids.length !== excluded.length ||
            !excluded.every(function (n) { return f.note_ids.includes(n.id) && f.pool === n.pool; }) ||
            f.amount_zat !== Number(plan.forbiddenSumZat)) return null;
      } else if (f) return null;
      var refusal = m.refusals[key];
      signature.push([side.profile, side.status, f ? f.pool : null, refusal ? refusal.refusal_check : null]);
    }
    return JSON.stringify(signature);
  }

  function canExportReduction(report) {
    if (!report || !isPlainObject(report.reduction)) {
      return { allowed: false, reason: "В отчёте нет сокращённого случая (reduction: null)." };
    }
    var r = report.reduction;
    var err = validateReportShape(report);
    if (err) return { allowed: false, reason: err };
    if (hasFindingCode(report.findings, "REPLAY_MISMATCH")) {
      return { allowed: false, reason: "Экспорт отключён: повтор не подтвердил нарушение (REPLAY_MISMATCH)." };
    }
    if (r.stop === "adapter_error" || hasFindingCode(report.findings, "REDUCTION_ERROR")) {
      return { allowed: false, reason: "Экспорт отключён: сокращение прервано сбоем адаптера (adapter_error)." };
    }
    if (report.verdict !== "fail" || r.verdict !== "fail") {
      return { allowed: false, reason: "Экспорт отключён: нарушение не подтверждено вердиктом fail." };
    }
    var original = exportSignature(report);
    if (!original || !hasFindingCode(r.findings, "FORBIDDEN_SOURCE") || original !== exportSignature(r)) {
      return { allowed: false, reason: "Экспорт отключён. Планы и замечания должны подтверждать одно и то же нарушение." };
    }
    return {
      allowed: true,
      reason: "Подтверждено: " + report.case.notes.length + " \u2192 " + r.case.notes.length +
        " записей · попыток " + r.attempts + " · stop=" + r.stop
    };
  }

  function canonicalValue(val) {
    if (Array.isArray(val)) return val.map(canonicalValue);
    if (isPlainObject(val)) {
      var out = {};
      var keys = Object.keys(val).sort();
      for (var i = 0; i < keys.length; i++) {
        out[keys[i]] = canonicalValue(val[keys[i]]);
      }
      return out;
    }
    return val;
  }

  function serializeSmallCase(report) {
    if (!canExportReduction(report).allowed) return null;
    return JSON.stringify(canonicalValue(report.reduction.case), null, 2) + "\n";
  }

  function canShowPass(side, plan, shortfall, refusal) {
    if (plan) return plan.balancesMatch && plan.paymentMatches;
    return side.status === "insufficient" && (shortfall > 0n || !!refusal);
  }

  function deriveDisplayMetrics(report) {
    var c = report.case;
    var allowedSet = Object.create(null);
    for (var i = 0; i < c.allowed.length; i++) {
      allowedSet[c.allowed[i]] = true;
    }

    var notesById = Object.create(null);
    var allowedTotalZat = 0n;
    var totalBalanceZat = 0n;
    for (var n = 0; n < c.notes.length; n++) {
      var note = c.notes[n];
      notesById[note.id] = note;
      var zat = BigInt(note.zat);
      totalBalanceZat += zat;
      if (allowedSet[note.pool]) {
        allowedTotalZat += zat;
      }
    }

    var requestedZat = BigInt(c.payment.zat);
    var shortfallZat = requestedZat > allowedTotalZat ? requestedZat - allowedTotalZat : 0n;

    // Require the core's decision and consistent amounts. SDK totals alone
    // do not explain why an otherwise covered payment was refused.
    function refusalEvidence(key) {
      var side = report[key];
      var evidence = report.analysis && report.analysis[key];
      if (side.status !== "insufficient" || side.source !== "sdk" || side.reason !== "insufficient_funds" ||
          !evidence || evidence.verdict !== "pass" || shortfallZat > 0n ||
          side.sdk_version !== "0.25.0" || side.effective_allowed.length !== c.allowed.length ||
          !side.effective_allowed.every(function (pool) { return allowedSet[pool]; }) ||
          c.notes.filter(function (note) { return allowedSet[note.pool]; }).length !== 1 ||
          side.available_zat !== Number(allowedTotalZat) || !isZat(side.required_zat) ||
          !isZat(evidence.shortfall_zat) || evidence.shortfall_zat === 0 ||
          side.required_zat - side.available_zat !== evidence.shortfall_zat ||
          !isZat(evidence.policy_fee_zat) || !evidence.policy_fee_zat ||
          !isZat(evidence.min_change_zat) || !evidence.min_change_zat) return null;
      var cost = c.payment.zat + evidence.policy_fee_zat;
      if (evidence.refusal_check === "fee_shortfall" && side.required_zat === cost) return evidence;
      if (evidence.refusal_check === "dust_change" && side.available_zat > cost &&
          side.required_zat === cost + evidence.min_change_zat) return evidence;
      return null;
    }

    var forbiddenBySide = {
      baseline: Object.create(null),
      candidate: Object.create(null)
    };
    var findingsBySide = { baseline: [], candidate: [] };
    var allForbiddenIds = Object.create(null);

    for (var f = 0; f < report.findings.length; f++) {
      var finding = report.findings[f];
      if (finding.side !== "baseline" && finding.side !== "candidate") continue;
      findingsBySide[finding.side].push(finding);
      if (finding.code === "FORBIDDEN_SOURCE") {
        for (var k = 0; k < finding.note_ids.length; k++) {
          var nid = finding.note_ids[k];
          allForbiddenIds[nid] = true;
          forbiddenBySide[finding.side][nid] = true;
        }
      }
    }

    var forbiddenNotes = [];
    var forbiddenTotalZat = 0n;
    for (var idx = 0; idx < c.notes.length; idx++) {
      var candidateNote = c.notes[idx];
      if (allForbiddenIds[candidateNote.id]) {
        forbiddenNotes.push(candidateNote);
        forbiddenTotalZat += BigInt(candidateNote.zat);
      }
    }

    function computePlanSummary(side, sideKey) {
      if (side.status !== "planned") return null;
      var selectedSum = 0n;
      var poolIn = Object.create(null);
      var poolOut = Object.create(null);
      var poolsOrder = [];

      function touchPool(poolName) {
        if (poolIn[poolName] === undefined) {
          poolIn[poolName] = 0n;
          poolOut[poolName] = 0n;
          poolsOrder.push(poolName);
        }
      }

      var selectedNotes = [];
      for (var s = 0; s < side.selected_ids.length; s++) {
        var id = side.selected_ids[s];
        var found = notesById[id];
        if (found) {
          selectedNotes.push(found);
          var z = BigInt(found.zat);
          selectedSum += z;
          touchPool(found.pool);
          poolIn[found.pool] += z;
        }
      }

      var payZat = BigInt(side.payment.zat);
      touchPool(side.payment.to_pool);
      poolOut[side.payment.to_pool] += payZat;

      var changeSum = 0n;
      for (var ch = 0; ch < side.change.length; ch++) {
        var out = side.change[ch];
        var cz = BigInt(out.zat);
        changeSum += cz;
        touchPool(out.pool);
        poolOut[out.pool] += cz;
      }

      var feeZat = BigInt(side.fee_zat);
      var netBalances = [];
      var netSum = 0n;
      for (var p = 0; p < poolsOrder.length; p++) {
        var pname = poolsOrder[p];
        var net = poolIn[pname] - poolOut[pname];
        netSum += net;
        netBalances.push({ pool: pname, netZat: net });
      }

      var sideForbiddenSum = 0n;
      var sideForbiddenIds = [];
      for (var sn = 0; sn < selectedNotes.length; sn++) {
        if (forbiddenBySide[sideKey][selectedNotes[sn].id]) {
          sideForbiddenSum += BigInt(selectedNotes[sn].zat);
          sideForbiddenIds.push(selectedNotes[sn].id);
        }
      }

      return {
        selectedNotes: selectedNotes,
        selectedSumZat: selectedSum,
        paymentZat: payZat,
        changeSumZat: changeSum,
        feeZat: feeZat,
        paymentMatches: side.payment.zat === c.payment.zat && side.payment.to_pool === c.payment.to_pool,
        balancesMatch: selectedSum === payZat + changeSum + feeZat,
        netBalances: netBalances,
        netSumZat: netSum,
        netSumMatchesFee: netSum === feeZat,
        forbiddenSumZat: sideForbiddenSum,
        forbiddenIds: sideForbiddenIds
      };
    }

    return {
      allowedSet: allowedSet,
      notesById: notesById,
      allowedTotalZat: allowedTotalZat,
      totalBalanceZat: totalBalanceZat,
      requestedZat: requestedZat,
      shortfallZat: shortfallZat,
      refusals: { baseline: refusalEvidence("baseline"), candidate: refusalEvidence("candidate") },
      forbiddenBySide: forbiddenBySide,
      findingsBySide: findingsBySide,
      forbiddenNotes: forbiddenNotes,
      forbiddenTotalZat: forbiddenTotalZat,
      baselinePlan: computePlanSummary(report.baseline, "baseline"),
      candidatePlan: computePlanSummary(report.candidate, "candidate")
    };
  }

  /* DOM helpers — strictly createElement/textContent, zero innerHTML */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function makeBanIcon() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "13");
    svg.setAttribute("height", "13");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.classList.add("icon");
    var c = document.createElementNS(ns, "circle");
    c.setAttribute("cx", "8");
    c.setAttribute("cy", "8");
    c.setAttribute("r", "6");
    var p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M4 4l8 8");
    svg.appendChild(c);
    svg.appendChild(p);
    return svg;
  }

  function poolDisplayName(pool) {
    if (pool === "ironwood") return "Ironwood";
    if (pool === "sapling") return "Sapling";
    return pool;
  }

  function describePoolList(pools) {
    if (!pools || pools.length === 0) return "нет";
    return pools.map(poolDisplayName).join(", ");
  }

  function hasFindingCode(findings, code) {
    for (var i = 0; i < findings.length; i++) {
      if (findings[i].code === code) return true;
    }
    return false;
  }

  function forbiddenSummary(metrics) {
    var base = hasFindingCode(metrics.findingsBySide.baseline, "FORBIDDEN_SOURCE");
    var candidate = hasFindingCode(metrics.findingsBySide.candidate, "FORBIDDEN_SOURCE");
    if (base && candidate) return "оба варианта выбрали запрещённые входы";
    if (base) return "базовый вариант выбрал запрещённый вход";
    if (candidate) return "кандидат выбрал запрещённый вход";
    return "";
  }

  function initBrowserApp() {
    if (typeof document === "undefined") return;
    var defaultReport = root.ZBENCH_FIXTURE_REPORT;
    if (!defaultReport) return;

    var state = {
      docKind: "report",
      report: defaultReport,
      fuzzSummary: null,
      viewMode: "original",
      fileName: null,
      unit: "zec"
    };

    var els = {
      caseCrumb: document.getElementById("case-crumb"),
      sourcePill: document.getElementById("source-pill"),
      sourcePillText: document.getElementById("source-pill-text"),
      reportNav: document.getElementById("report-nav"),
      fuzzNav: document.getElementById("fuzz-nav"),
      unitSwitch: document.getElementById("unit-switch"),
      unitZec: document.getElementById("unit-zec"),
      unitZat: document.getElementById("unit-zat"),
      fileInput: document.getElementById("file-input"),
      loadBtn: document.getElementById("load-btn"),
      resetBtn: document.getElementById("reset-btn"),
      errorBanner: document.getElementById("error-banner"),
      errorMessage: document.getElementById("error-message"),
      errorClose: document.getElementById("error-close"),
      reportView: document.getElementById("report-view"),
      fuzzView: document.getElementById("fuzz-view"),
      verdictInline: document.getElementById("verdict-inline"),
      caseEyebrow: document.getElementById("case-eyebrow"),
      heroTitle: document.getElementById("hero-title"),
      heroSubtitle: document.getElementById("hero-subtitle"),
      verdictMeta: document.getElementById("verdict-meta"),
      viewSwitch: document.getElementById("view-switch"),
      viewOriginal: document.getElementById("view-original"),
      viewReduced: document.getElementById("view-reduced"),
      reductionStatus: document.getElementById("reduction-status"),
      exportSmallBtn: document.getElementById("export-small-btn"),
      budgetBar: document.getElementById("budget-bar"),
      barLabels: document.getElementById("bar-labels"),
      requestMarker: document.getElementById("request-marker"),
      requestMarkerLabel: document.getElementById("request-marker-label"),
      scaleTicks: document.getElementById("scale-ticks"),
      kpiGrid: document.getElementById("kpi-grid"),
      comparisonSubtitle: document.getElementById("comparison-subtitle"),
      comparisonGrid: document.getElementById("comparison-grid"),
      notesCountBadge: document.getElementById("notes-count-badge"),
      notesTbody: document.getElementById("notes-tbody"),
      findingsCountBadge: document.getElementById("findings-count-badge"),
      findingsList: document.getElementById("findings-list"),
      reductionNote: document.getElementById("reduction-note"),
      fuzzVerdictInline: document.getElementById("fuzz-verdict-inline"),
      fuzzEyebrow: document.getElementById("fuzz-eyebrow"),
      fuzzTitle: document.getElementById("fuzz-title"),
      fuzzSubtitle: document.getElementById("fuzz-subtitle"),
      fuzzMeta: document.getElementById("fuzz-meta"),
      fuzzKpiGrid: document.getElementById("fuzz-kpi-grid"),
      fuzzExamplesSubtitle: document.getElementById("fuzz-examples-subtitle"),
      fuzzExamplesTbody: document.getElementById("fuzz-examples-tbody"),
      fuzzExamplesEmpty: document.getElementById("fuzz-examples-empty"),
      fuzzCodesCount: document.getElementById("fuzz-codes-count"),
      fuzzCodesDl: document.getElementById("fuzz-codes-dl"),
      fuzzFamiliesCount: document.getElementById("fuzz-families-count"),
      fuzzFamiliesDl: document.getElementById("fuzz-families-dl"),
      footerStatus: document.getElementById("footer-status")
    };

    var pendingReader = null;

    function showError(msg) {
      els.errorMessage.textContent = msg + " На экране остались прежние данные.";
      els.errorBanner.hidden = false;
      els.exportSmallBtn.disabled = true;
    }

    function hideError() {
      els.errorBanner.hidden = true;
    }

    function jumpToForbiddenNote() {
      var target = document.querySelector(".note-row.note-forbidden[data-note-id='" + this.dataset.noteId + "']");
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.remove("is-highlighted");
        void target.offsetWidth;
        target.classList.add("is-highlighted");
        window.setTimeout(function () {
          target.classList.remove("is-highlighted");
        }, 1200);
      } else {
        var comp = document.getElementById("comparison");
        if (comp) comp.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }

    function renderTopbar(report) {
      els.caseCrumb.textContent = report.case.id;
      els.sourcePill.className = "source-tag";
      if (report.mode === "fixture") {
        els.sourcePill.classList.add("source-fixture");
        els.sourcePillText.textContent = "FIXTURE · не SDK";
      } else if (report.mode === "recorded") {
        els.sourcePill.classList.add("source-recorded");
        els.sourcePillText.textContent = "RECORDED · запись";
      } else {
        els.sourcePill.classList.add("source-live");
        els.sourcePillText.textContent = report.baseline.source && report.candidate.source ? "LIVE · SDK" : "LIVE";
      }

      els.unitZec.classList.toggle("is-active", state.unit === "zec");
      els.unitZec.setAttribute("aria-pressed", state.unit === "zec" ? "true" : "false");
      els.unitZat.classList.toggle("is-active", state.unit === "zat");
      els.unitZat.setAttribute("aria-pressed", state.unit === "zat" ? "true" : "false");
      els.resetBtn.hidden = state.fileName === null;
    }

    function renderSummary(report, m) {
      var c = report.case;
      var unit = state.unit;
      var reqText = formatAmount(m.requestedZat, unit);
      var allowText = formatAmount(m.allowedTotalZat, unit);
      var allowedPools = describePoolList(c.allowed);

      clear(els.verdictInline);
      els.verdictInline.className = "verdict-inline verdict-" + report.verdict;
      els.verdictInline.appendChild(el("span", "dot"));
      var primary = report.findings.find(function (item) { return item.code !== "POLICY_DRIFT"; });
      var primaryCode = m.forbiddenNotes.length ? " · FORBIDDEN_SOURCE" : primary ? " · " + primary.code : "";
      var verdictLabel =
        report.verdict === "fail"
          ? "FAIL" + primaryCode
          : report.verdict === "pass"
          ? "PASS"
          : "INCOMPLETE";
      els.verdictInline.appendChild(el("span", null, verdictLabel));

      els.caseEyebrow.textContent = c.context + " · mode=" + report.mode;

      if (report.verdict === "fail" && m.forbiddenNotes.length > 0) {
        els.heroTitle.textContent =
          "Платёж " + reqText + " при доступных " + allowText +
          " — " + forbiddenSummary(m);
        els.heroSubtitle.textContent =
          "Разрешено тратить из " + allowedPools + ". Вне разрешённых пулов — " +
          m.forbiddenNotes.map(function (note) {
            return "Note #" + note.id + " (" + formatAmount(note.zat, unit) + ", " + poolDisplayName(note.pool) + ")";
          }).join(", ") + ".";
      } else if (report.verdict === "pass") {
        els.heroTitle.textContent = "Ограничение " + allowedPools + " соблюдено";
        els.heroSubtitle.textContent =
          "Запрос " + reqText + " при разрешённых " + allowText +
          ". Нарушений пользовательского ограничения ядро C++ не зафиксировало.";
      } else {
        els.heroTitle.textContent =
          report.verdict === "fail"
            ? "Зафиксировано нарушение на случае " + c.id
            : "Проверка не завершена: недостаточно данных";
        els.heroSubtitle.textContent =
          "Запрос " + reqText + " при разрешённых " + allowText + " (" + allowedPools + "). Подробности в findings ниже.";
      }

      clear(els.verdictMeta);
      var metaRows = [
        ["Источник", report.mode === "fixture" ? "fixture (демо)" : report.mode],
        ["SDK", report.candidate.sdk_version || report.baseline.sdk_version || "null (не вызывался)"],
        ["Правило", allowedPools],
        ["Файл", state.fileName ? state.fileName : "fixture-report.json"]
      ];
      for (var r = 0; r < metaRows.length; r++) {
        els.verdictMeta.appendChild(el("dt", null, metaRows[r][0]));
        els.verdictMeta.appendChild(el("dd", null, metaRows[r][1]));
      }

      // Calibrated Scale
      var maxScale = m.totalBalanceZat > m.requestedZat ? m.totalBalanceZat : m.requestedZat;
      els.budgetBar.setAttribute("aria-label", "Разрешено " + allowText + " из " +
        formatAmount(m.totalBalanceZat, unit) + ", запрошено " + reqText);
      clear(els.budgetBar);
      clear(els.barLabels);
      var orderedNotes = c.notes.slice().sort(function (a, b) {
        return (m.allowedSet[a.pool] ? 0 : 1) - (m.allowedSet[b.pool] ? 0 : 1);
      });

      var allowedIdx = 0;
      for (var i = 0; i < orderedNotes.length; i++) {
        var note = orderedNotes[i];
        var isAllowed = !!m.allowedSet[note.pool];
        var pct = Number((BigInt(note.zat) * 10000n) / maxScale) / 100;
        var segTone = isAllowed
          ? (allowedIdx++ % 2 === 0 ? "allowed-a" : "allowed-b")
          : "forbidden";
        var seg = el("div", "bar-segment bar-segment-" + segTone);
        seg.style.width = pct.toFixed(2) + "%";
        seg.title =
          "Note #" + note.id + " · " + poolDisplayName(note.pool) + " · " +
          formatZatToZec(note.zat) + " (" + formatZatExact(note.zat) + ")";
        els.budgetBar.appendChild(seg);

        var leg = el("span", "bar-legend-item" + (isAllowed ? "" : " is-forbidden"));
        leg.appendChild(el("span", "swatch swatch-" + segTone));
        leg.appendChild(
          el(
            "span",
            null,
            "#" + note.id + " " + poolDisplayName(note.pool) + " " + formatAmount(note.zat, unit)
          )
        );
        els.barLabels.appendChild(leg);
      }

      var reqPct = Number((m.requestedZat * 10000n) / maxScale) / 100;
      els.requestMarker.style.left = Math.max(0, Math.min(100, reqPct)).toFixed(2) + "%";
      els.requestMarkerLabel.textContent = "запрос " + reqText;
      els.requestMarkerLabel.style.transform =
        reqPct > 80 ? "translateX(-82%)" : reqPct < 20 ? "translateX(-18%)" : "translateX(-50%)";

      clear(els.scaleTicks);
      els.scaleTicks.appendChild(el("span", null, "0"));
      els.scaleTicks.appendChild(el("span", null, "разрешено " + allowText + " из " + formatAmount(m.totalBalanceZat, unit)));

      // KPI Strip
      clear(els.kpiGrid);
      var kpis = [
        {
          label: "Разрешено пользователем",
          value: allowText,
          valClass: "",
          sub:
            (unit === "zec" ? formatZatExact(m.allowedTotalZat) : formatZatToZec(m.allowedTotalZat)) +
            " · только " + allowedPools
        },
        {
          label: "Запрошен платёж",
          value: reqText,
          valClass: "val-gold",
          sub:
            "В " + poolDisplayName(c.payment.to_pool) +
            (m.shortfallZat > 0n
              ? " · не хватает " + formatAmount(m.shortfallZat, unit)
              : " · платёж покрыт без учёта комиссии")
        },
        {
          label: m.forbiddenNotes.length > 0 ? "Запрещённый вход" : "Запрещённые входы",
          value: m.forbiddenNotes.length > 0 ? "+" + formatAmount(m.forbiddenTotalZat, unit) : "0",
          valClass: m.forbiddenNotes.length > 0 ? "val-fail" : "",
          sub:
            m.forbiddenNotes.length > 0
              ? m.forbiddenNotes
                  .map(function (n) {
                    return "Note #" + n.id + " (" + poolDisplayName(n.pool) + ")";
                  })
                  .join(", ")
              : report.verdict === "incomplete" ? "Недостаточно данных" : "В отчёте не отмечены",
          jumpable: m.forbiddenNotes.length > 0
        }
      ];

      for (var k = 0; k < kpis.length; k++) {
        var cell = el("div", "kpi-cell");
        var kHead = el("div", "kpi-head");
        kHead.appendChild(el("span", "kpi-label", kpis[k].label));
        if (kpis[k].jumpable) {
          var jumpBtn = el("button", "link-action", "К Note #" + m.forbiddenNotes[0].id + " \u2193");
          jumpBtn.type = "button";
          jumpBtn.id = "focus-forbidden-btn";
          jumpBtn.dataset.noteId = m.forbiddenNotes[0].id;
          jumpBtn.addEventListener("click", jumpToForbiddenNote);
          kHead.appendChild(jumpBtn);
        }
        cell.appendChild(kHead);
        cell.appendChild(el("div", "kpi-value " + kpis[k].valClass, kpis[k].value));
        cell.appendChild(el("div", "kpi-sub", kpis[k].sub));
        els.kpiGrid.appendChild(cell);
      }
    }

    function buildVariantColumn(side, sideKey, planSummary, report, m) {
      var unit = state.unit;
      var refusal = m.refusals[sideKey];
      var sideFindings = m.findingsBySide[sideKey] || [];
      var hasForbidden = hasFindingCode(sideFindings, "FORBIDDEN_SOURCE");
      var hasDrift = hasFindingCode(sideFindings, "POLICY_DRIFT");
      var hasOtherError = sideFindings.some(function (f) {
        return f.code !== "POLICY_DRIFT" && f.code !== "FORBIDDEN_SOURCE";
      });

      var statusClass = "status-incomplete";
      var statusText = "Нет данных";
      if (side.status === "error" || side.status === "unsupported") {
        statusText = side.status === "unsupported" ? "Не поддерживается" : "Ошибка адаптера";
      } else if (planSummary && !canShowPass(side, planSummary, m.shortfallZat)) {
        statusClass = "status-fail";
        statusText = "Некорректный план";
      } else if (hasForbidden) {
        statusClass = "status-fail";
        statusText = "Нарушение · FORBIDDEN_SOURCE";
      } else if (hasOtherError) {
        statusClass = "status-fail";
        statusText = "Замечание ядра";
      } else if (report.verdict === "incomplete") {
        statusClass = "status-incomplete";
        statusText = "Неполная проверка";
      } else if (side.status === "insufficient" && canShowPass(side, planSummary, m.shortfallZat, refusal)) {
        statusClass = "status-pass";
        statusText = "Ожидаемый отказ";
      } else if (side.status === "planned") {
        statusClass = "status-pass";
        statusText = "Допустимый план";
      } else if (side.status === "insufficient") {
        statusClass = "status-warn";
        statusText = "Отказ · нужна проверка";
      }

      var col = el("article", "variant-col");
      col.id = sideKey + "-card";

      // Header
      var head = el("div", "variant-head");
      var idWrap = el("div", "variant-id");
      idWrap.appendChild(el("span", "variant-role", sideKey === "baseline" ? "baseline" : "candidate"));
      idWrap.appendChild(el("h3", "variant-profile", side.profile || "профиль неизвестен"));

      var st = el("span", "status-inline " + statusClass);
      st.appendChild(el("span", "dot"));
      st.appendChild(el("span", null, statusText));

      head.appendChild(idWrap);
      head.appendChild(st);
      col.appendChild(head);

      var body = el("div", "variant-body");

      // Policy line
      var polSec = el("div", "col-section");
      var polRow = el("div", "policy-row");
      var pair = el("div", "policy-pair");
      pair.appendChild(el("span", "policy-k", "allowed:"));
      pair.appendChild(el("span", "policy-v", describePoolList(report.case.allowed)));
      pair.appendChild(el("span", "policy-k", "\u2192 SDK:"));
      pair.appendChild(el("span", "policy-v", side.source === null ? "вызова не было" : describePoolList(side.effective_allowed)));
      polRow.appendChild(pair);
      if (hasDrift) {
        polRow.appendChild(el("span", "drift-note", "POLICY_DRIFT"));
      }
      polSec.appendChild(polRow);
      body.appendChild(polSec);

      // Plain-language explanation
      var reasonSec = el("div", "col-section");
      var reasonP = el("p", "plain-reason");
      if (planSummary && !planSummary.balancesMatch) {
        reasonP.textContent = "Сумма входов не совпадает с суммой платежа, сдачи и комиссии.";
      } else if (planSummary && !planSummary.paymentMatches) {
        reasonP.textContent = "Пул или сумма платежа в плане отличаются от запроса.";
      } else if (refusal && statusClass === "status-pass") {
        reasonP.textContent = "Расчётная комиссия " + formatAmount(refusal.policy_fee_zat, unit) + ". " +
          (refusal.refusal_check === "dust_change"
            ? "До минимальной сдачи " + formatAmount(refusal.min_change_zat, unit)
            : "На комиссию") + " не хватает " + formatAmount(refusal.shortfall_zat, unit) + ".";
      } else if (side.status === "insufficient" && statusClass === "status-pass") {
        reasonP.appendChild(el("strong", null, "Отказ корректен. "));
        reasonP.appendChild(
          document.createTextNode(
            "В разрешённом пуле (" + describePoolList(report.case.allowed) + ") только " +
              formatAmount(m.allowedTotalZat, unit) + ", а запрошен " +
              formatAmount(m.requestedZat, unit) + " (reason: " + (side.reason || "insufficient") + ")."
          )
        );
      } else if (hasForbidden && planSummary) {
        var idsLabel = planSummary.forbiddenIds.map(function (id) { return "#" + id; }).join(", ");
        reasonP.appendChild(el("strong", null, "Нарушено правило пользователя. "));
        reasonP.appendChild(
          document.createTextNode(
            "Запрещённые входы профиля " + side.profile + " — " +
              idsLabel + " (" + formatAmount(planSummary.forbiddenSumZat, unit) + ")."
          )
        );
      } else if (side.status === "planned" && statusClass === "status-pass") {
        reasonP.appendChild(el("strong", null, "План допустим. "));
        reasonP.appendChild(
          document.createTextNode(
            "Запрещённых входов по отчёту C++-ядра не зафиксировано."
          )
        );
      } else if (side.status === "planned") {
        reasonP.textContent = hasOtherError ? "См. замечания к этому плану ниже." : "Проверка плана не завершена.";
      } else {
        reasonP.textContent =
          "Статус «" + side.status + "»" + (side.reason ? " (" + side.reason + ")" : "") +
          ". Данных недостаточно для вывода о соблюдении политики.";
      }
      reasonSec.appendChild(reasonP);
      body.appendChild(reasonSec);

      function addKv(dl, k, v, isTotal) {
        var r = el("div", "kv-row" + (isTotal ? " kv-total" : ""));
        r.appendChild(el("dt", null, k));
        r.appendChild(el("dd", null, v));
        dl.appendChild(r);
      }

      if (planSummary) {
        // Selected inputs
        var inSec = el("div", "col-section");
        inSec.appendChild(el("h4", "subblock-title", "selected_ids"));
        var nList = el("div", "note-list");
        for (var i = 0; i < planSummary.selectedNotes.length; i++) {
          var note = planSummary.selectedNotes[i];
          var isForb = !!m.forbiddenBySide[sideKey][note.id];
          var row = el("div", "note-row" + (isForb ? " note-forbidden" : ""));
          if (isForb) row.dataset.noteId = note.id;

          var left = el("div", "note-row-left");
          left.appendChild(el("span", "note-id", "Note #" + note.id));
          left.appendChild(el("span", "pool-name", poolDisplayName(note.pool)));
          if (isForb) {
            var flag = el("span", "forbidden-flag");
            flag.appendChild(makeBanIcon());
            flag.appendChild(el("span", null, "Запрещён"));
            left.appendChild(flag);
          }

          row.appendChild(left);
          row.appendChild(el("span", "note-amount", formatAmount(note.zat, unit)));
          nList.appendChild(row);
        }
        inSec.appendChild(nList);
        body.appendChild(inSec);

        // Payment / Change / Fee
        var moneySec = el("div", "col-section");
        moneySec.appendChild(el("h4", "subblock-title", "Платёж, сдача и комиссия"));
        var moneyDl = el("dl", "kv-list");
        addKv(moneyDl, "Платёж в " + poolDisplayName(side.payment.to_pool), formatAmount(planSummary.paymentZat, unit));
        if (side.change.length === 0) {
          addKv(moneyDl, "Сдача", "нет выхода (0)");
        } else {
          for (var ci = 0; ci < side.change.length; ci++) {
            addKv(
              moneyDl,
              "Сдача в " + poolDisplayName(side.change[ci].pool),
              formatAmount(side.change[ci].zat, unit)
            );
          }
        }
        addKv(
          moneyDl,
          side.source === "fixture" ? "Комиссия (условная, fixture)" : "Комиссия (SDK)",
          formatAmount(planSummary.feeZat, unit)
        );
        addKv(
          moneyDl,
          "Сумма выбранных входов",
          formatAmount(planSummary.selectedSumZat, unit) + (planSummary.balancesMatch ? " \u2713" : " \u2260"),
          true
        );
        moneySec.appendChild(moneyDl);
        if (side.source === "fixture") {
          moneySec.appendChild(
            el(
              "p",
              "kv-footnote",
              "Fixture из CONTRACT.md: комиссия " + formatZatExact(planSummary.feeZat) +
                " и сдача " + formatZatExact(planSummary.changeSumZat) +
                " заданы для проверки арифметики, не получены от SDK."
            )
          );
        }
        body.appendChild(moneySec);

        // Local evidence vs Net pool balances
        var netSec = el("div", "col-section");
        netSec.appendChild(el("h4", "subblock-title", "Локальное доказательство и чистые балансы пулов"));
        var netDl = el("dl", "kv-list");
        if (planSummary.forbiddenIds.length > 0) {
          addKv(netDl, "Запрещённые входы (локально)", formatAmount(planSummary.forbiddenSumZat, unit));
        }
        for (var nb = 0; nb < planSummary.netBalances.length; nb++) {
          var b = planSummary.netBalances[nb];
          addKv(netDl, "Чистый баланс " + poolDisplayName(b.pool), formatAmount(b.netZat, unit, { signed: true }));
        }
        addKv(
          netDl,
          "Сумма чистых балансов",
          formatAmount(planSummary.netSumZat, unit, { signed: true }) +
            (planSummary.netSumMatchesFee ? " = комиссия" : " \u2260 комиссия"),
          true
        );
        netSec.appendChild(netDl);
        netSec.appendChild(
          el(
            "p",
            "kv-footnote",
            "Подписания и отправки нет. Чистый баланс пула = входы \u2212 платёж \u2212 сдача; участие двух пулов само по себе не раскрывает точную сумму платежа."
          )
        );
        body.appendChild(netSec);
      } else {
        var emptySec = el("div", "col-section");
        emptySec.appendChild(el("h4", "subblock-title", "Ответ планировщика"));
        var emptyDl = el("dl", "kv-list");
        addKv(emptyDl, "status", side.status);
        addKv(emptyDl, "reason", side.reason || "не указана");
        if (side.status === "insufficient") {
          if (side.available_zat !== undefined) addKv(emptyDl, "Доступно", formatAmount(side.available_zat, unit));
          if (side.required_zat !== undefined) addKv(emptyDl, "Требуется", formatAmount(side.required_zat, unit));
        }
        addKv(emptyDl, "Сдача и комиссия", "не возвращались (план не создан)");
        emptySec.appendChild(emptyDl);
        body.appendChild(emptySec);
      }

      col.appendChild(body);

      var footer = el("div", "variant-footer");
      footer.appendChild(el("span", null, "req=" + (side.request_id || "\u2014")));
      footer.appendChild(el("span", null, "source=" + side.source));
      footer.appendChild(el("span", null, "sdk=" + (side.sdk_version === null ? "null" : side.sdk_version)));
      col.appendChild(footer);

      return col;
    }

    function renderComparison(report, m) {
      els.comparisonSubtitle.textContent =
        report.case.notes.length + " notes · цель " +
        formatAmount(m.requestedZat, state.unit) + " \u2192 " + poolDisplayName(report.case.payment.to_pool);
      clear(els.comparisonGrid);
      els.comparisonGrid.appendChild(buildVariantColumn(report.baseline, "baseline", m.baselinePlan, report, m));
      els.comparisonGrid.appendChild(buildVariantColumn(report.candidate, "candidate", m.candidatePlan, report, m));
    }

    function renderDetails(report, m) {
      var c = report.case;
      var unit = state.unit;

      function selectionCell(sideKey, label, id) {
        var side = report[sideKey];
        var selected = side.status === "planned" && side.selected_ids.includes(id);
        var cell = el("td", selected ? "" : "text-muted");
        cell.setAttribute("data-label", label + " (" + (side.profile || "—") + ")");
        if (selected && m.forbiddenBySide[sideKey][id]) {
          var flag = el("span", "forbidden-flag");
          flag.appendChild(makeBanIcon());
          flag.appendChild(el("span", null, "Выбран (нарушение)"));
          cell.appendChild(flag);
        } else {
          cell.textContent = selected ? "Выбран" : "—";
        }
        return cell;
      }

      els.notesCountBadge.textContent = c.notes.length + " шт. · " + formatAmount(m.totalBalanceZat, unit);
      clear(els.notesTbody);

      for (var i = 0; i < c.notes.length; i++) {
        var note = c.notes[i];
        var allowed = !!m.allowedSet[note.pool];
        var isForbiddenUsed = !!(m.forbiddenBySide.candidate[note.id] || m.forbiddenBySide.baseline[note.id]);
        var tr = el("tr", isForbiddenUsed ? "row-forbidden" : "");

        var tdId = el("td", "mono", "#" + note.id);
        tdId.setAttribute("data-label", "Note");

        var tdPool = el("td", "mono", poolDisplayName(note.pool));
        tdPool.setAttribute("data-label", "Пул");

        var tdAmount = el("td", "num mono", formatAmount(note.zat, unit));
        tdAmount.setAttribute("data-label", "Сумма");
        tdAmount.title = formatZatExact(note.zat);

        var tdRule = el("td", allowed ? "text-pass" : "text-fail", allowed ? "Разрешён" : "Запрещён");
        tdRule.setAttribute("data-label", "Правило");

        tr.appendChild(tdId);
        tr.appendChild(tdPool);
        tr.appendChild(tdAmount);
        tr.appendChild(tdRule);
        tr.appendChild(selectionCell("baseline", "Базовый", note.id));
        tr.appendChild(selectionCell("candidate", "Кандидат", note.id));
        els.notesTbody.appendChild(tr);
      }

      els.findingsCountBadge.textContent = report.findings.length + " шт.";
      clear(els.findingsList);
      if (report.findings.length === 0) {
        var emptyLi = el("li", "finding-item");
        emptyLi.appendChild(el("p", "finding-message", "Ядро C++ не зафиксировало замечаний."));
        els.findingsList.appendChild(emptyLi);
      } else {
        for (var f = 0; f < report.findings.length; f++) {
          var item = report.findings[f];
          var li = el("li", "finding-item");
          var fHead = el("div", "finding-head");
          var tone = item.code === "FORBIDDEN_SOURCE" ? "text-fail" : "status-warn";
          fHead.appendChild(el("span", "finding-code " + tone, item.code));
          fHead.appendChild(el("span", "finding-side", "side=" + (item.side || "\u2014")));
          li.appendChild(fHead);
          li.appendChild(el("p", "finding-message", item.message));
          if (item.note_ids && item.note_ids.length > 0) {
            li.appendChild(el("div", "finding-meta", "note_ids: [" + item.note_ids.join(", ") + "]"));
          }
          els.findingsList.appendChild(li);
        }
      }

      if (report.reduction === null || report.reduction === undefined) {
        els.reductionNote.textContent =
          "reduction: null — исходный случай без сокращения. Экспорт small.json отключён.";
      } else {
        var expInfo = canExportReduction(state.report);
        els.reductionNote.textContent =
          "reduction: " + state.report.case.notes.length + " \u2192 " +
          report.reduction.case.notes.length + " записей, попыток " +
          report.reduction.attempts + ", остановка " + report.reduction.stop +
          (expInfo.allowed ? ". Подтверждённый small.json доступен для скачивания." : ". " + expInfo.reason);
      }
    }

    function renderReductionBar(rootReport) {
      var hasReduction = isPlainObject(rootReport.reduction);
      var expInfo = canExportReduction(rootReport);

      els.viewSwitch.hidden = !hasReduction;
      if (hasReduction) {
        var origCount = rootReport.case.notes.length;
        var redCount = rootReport.reduction.case.notes.length;
        els.viewOriginal.textContent = "Исходный (" + origCount + ")";
        els.viewReduced.textContent = "Сокращённый (" + redCount + ")";
        els.viewOriginal.classList.toggle("is-active", state.viewMode === "original");
        els.viewOriginal.setAttribute("aria-pressed", state.viewMode === "original" ? "true" : "false");
        els.viewReduced.classList.toggle("is-active", state.viewMode === "reduced");
        els.viewReduced.setAttribute("aria-pressed", state.viewMode === "reduced" ? "true" : "false");
      }

      els.reductionStatus.textContent = expInfo.reason;
      els.reductionStatus.classList.toggle("is-warn", hasReduction && !expInfo.allowed);
      els.exportSmallBtn.disabled = !expInfo.allowed || !els.errorBanner.hidden || !!pendingReader;
      els.exportSmallBtn.title = expInfo.allowed
        ? "Скачать подтверждённый reduction.case как small.json"
        : expInfo.reason;
    }

    function formatInt(n) {
      return groupThousands(String(n));
    }

    function pluralRu(n, one, few, many) {
      var mod100 = Math.abs(n) % 100;
      var mod10 = mod100 % 10;
      if (mod100 >= 11 && mod100 <= 19) return many;
      if (mod10 === 1) return one;
      if (mod10 >= 2 && mod10 <= 4) return few;
      return many;
    }

    function renderFuzzTopbar(summary) {
      els.caseCrumb.textContent = "fuzz · seed=" + summary.seed;
      els.sourcePill.className = "source-tag source-fuzz";
      els.sourcePillText.textContent = "FUZZ · summary";
      els.resetBtn.hidden = false;
    }

    function renderFuzzSummary(summary) {
      renderFuzzTopbar(summary);

      clear(els.fuzzVerdictInline);
      els.fuzzVerdictInline.className = "verdict-inline verdict-" + summary.verdict;
      els.fuzzVerdictInline.appendChild(el("span", "dot"));
      var vText =
        summary.verdict === "incomplete"
          ? "INCOMPLETE · код 2"
          : summary.verdict === "fail"
          ? "FAIL · код 1"
          : "PASS · код 0";
      els.fuzzVerdictInline.appendChild(el("span", null, vText));

      els.fuzzEyebrow.textContent =
        summary.generator + " · seed=" + summary.seed + " · start=" + summary.start +
        (summary.stopped_early ? " · stopped_early=true" : "");

      if (summary.verdict === "incomplete") {
        els.fuzzTitle.textContent =
          "Неполная проверка серии: " + formatInt(summary.incomplete) + " из " +
          formatInt(summary.tested) + " сценариев не подтверждены";
        els.fuzzSubtitle.textContent =
          "Любая неполная проверка даёт итоговый код 2 даже при наличии найденных нарушений" +
          (summary.stopped_early
            ? ". Серия остановлена досрочно (" + formatInt(summary.tested) + " из " + formatInt(summary.requested) + ")."
            : ".");
      } else if (summary.verdict === "fail") {
        els.fuzzTitle.textContent =
          "Найдено " + formatInt(summary.policy_violations) + " " +
          pluralRu(summary.policy_violations, "нарушение", "нарушения", "нарушений") +
          " политики из " + formatInt(summary.tested) + " " +
          pluralRu(summary.tested, "сценария", "сценариев", "сценариев");
        els.fuzzSubtitle.textContent =
          "Профили " + summary.baseline + " vs " + summary.candidate +
          ". Подтверждённых повторов после сокращения: " + formatInt(summary.verified_replays) +
          " (уникальных сигнатур: " + formatInt(summary.distinct_signatures) + ").";
      } else {
        els.fuzzTitle.textContent =
          "Нарушений не найдено: пройдено " + formatInt(summary.tested) + " сценариев";
        els.fuzzSubtitle.textContent =
          "Профили " + summary.baseline + " vs " + summary.candidate +
          ". Все проверки завершены без FORBIDDEN_SOURCE и неполных исходов.";
      }

      clear(els.fuzzMeta);
      var metaRows = [
        ["Профили", summary.baseline + " \u2192 " + summary.candidate],
        ["Потоки", String(summary.threads)],
        ["Запрошено", formatInt(summary.requested)],
        ["Файл", state.fileName || "summary.json"]
      ];
      if (summary.artifacts) {
        metaRows.push(["Артефакты", summary.artifacts]);
      }
      for (var r = 0; r < metaRows.length; r++) {
        els.fuzzMeta.appendChild(el("dt", null, metaRows[r][0]));
        els.fuzzMeta.appendChild(el("dd", null, metaRows[r][1]));
      }

      // 4 KPI cells: tested, policy_violations, incomplete, verified_replays
      clear(els.fuzzKpiGrid);
      var fuzzKpis = [
        {
          label: "Проверено (tested)",
          value: formatInt(summary.tested),
          valClass: "",
          sub: "passed: " + formatInt(summary.passed) + " · failed: " + formatInt(summary.failed)
        },
        {
          label: "Нарушения (policy_violations)",
          value: formatInt(summary.policy_violations),
          valClass: summary.policy_violations > 0 ? "val-fail" : "",
          sub: "новых регрессий: " + formatInt(summary.new_regressions)
        },
        {
          label: "Неполные (incomplete)",
          value: formatInt(summary.incomplete),
          valClass: summary.incomplete > 0 ? "val-gold" : "",
          sub: summary.stopped_early ? "остановлено досрочно" : "серия завершена полностью"
        },
        {
          label: "Повторы (verified_replays)",
          value: formatInt(summary.verified_replays),
          valClass: summary.verified_replays > 0 ? "val-gold" : "",
          sub: summary.smallest
            ? "минимум: " + summary.smallest.notes + " зап. (" + summary.smallest.id + ")"
            : "уникальных сигнатур: " + formatInt(summary.distinct_signatures)
        }
      ];
      for (var k = 0; k < fuzzKpis.length; k++) {
        var cell = el("div", "kpi-cell");
        cell.appendChild(el("div", "kpi-label", fuzzKpis[k].label));
        cell.appendChild(el("div", "kpi-value " + fuzzKpis[k].valClass, fuzzKpis[k].value));
        cell.appendChild(el("div", "kpi-sub", fuzzKpis[k].sub));
        els.fuzzKpiGrid.appendChild(cell);
      }

      // Examples table
      els.fuzzExamplesSubtitle.textContent =
        summary.examples.length + " шт." +
        (summary.smallest ? " · наименьший: " + summary.smallest.id + " (" + summary.smallest.notes + " зап.)" : "");
      clear(els.fuzzExamplesTbody);

      if (summary.examples.length === 0) {
        els.fuzzExamplesEmpty.hidden = false;
        els.fuzzExamplesEmpty.textContent =
          summary.verdict === "pass"
            ? "Нарушений не найдено — список подтверждённых примеров пуст."
            : summary.verdict === "incomplete"
            ? "Подтверждённых примеров нет: проверьте причины неполных проверок в finding_counts ниже."
            : "В сводке нет сохранённых примеров сокращения.";
      } else {
        els.fuzzExamplesEmpty.hidden = true;
        var baseDir = summary.artifacts ? summary.artifacts.replace(/[\\/]+$/, "") + "/" : "";
        for (var e = 0; e < summary.examples.length; e++) {
          var ex = summary.examples[e];
          var tr = el("tr");

          var tdId = el("td", "mono", ex.id);
          tdId.setAttribute("data-label", "ID случая");

          var tdIdx = el("td", "num mono", String(ex.index));
          tdIdx.setAttribute("data-label", "Индекс");

          var tdFam = el("td", "mono", ex.family);
          tdFam.setAttribute("data-label", "Семейство");

          var tdNotes = el("td", "num mono");
          tdNotes.setAttribute("data-label", "Записи (до → после)");
          tdNotes.appendChild(document.createTextNode(ex.original_notes + " \u2192 " + ex.notes));
          if (ex.original_notes > ex.notes) {
            tdNotes.appendChild(el("span", "delta-tag", "\u2212" + (ex.original_notes - ex.notes)));
          }

          var tdAtt = el("td", "num mono", String(ex.attempts));
          tdAtt.setAttribute("data-label", "Попытки");

          var tdArt = el("td", "mono text-muted", baseDir + ex.id + "/report.json");
          tdArt.setAttribute("data-label", "Артефакты");

          tr.appendChild(tdId);
          tr.appendChild(tdIdx);
          tr.appendChild(tdFam);
          tr.appendChild(tdNotes);
          tr.appendChild(tdAtt);
          tr.appendChild(tdArt);
          els.fuzzExamplesTbody.appendChild(tr);
        }
      }

      // Breakdown: finding_counts & families
      function fillCountList(dlEl, countEl, map, emptyText) {
        clear(dlEl);
        var keys = Object.keys(map).sort();
        countEl.textContent = keys.length + " шт.";
        if (keys.length === 0) {
          var row = el("div", "kv-row");
          row.appendChild(el("dt", null, emptyText));
          row.appendChild(el("dd", null, "0"));
          dlEl.appendChild(row);
          return;
        }
        for (var i = 0; i < keys.length; i++) {
          var r = el("div", "kv-row");
          var dt = el("dt", "mono", keys[i]);
          if (keys[i] === "FORBIDDEN_SOURCE" || keys[i] === "REPLAY_MISMATCH") {
            dt.classList.add("text-fail");
          }
          r.appendChild(dt);
          r.appendChild(el("dd", null, formatInt(map[keys[i]])));
          dlEl.appendChild(r);
        }
      }

      fillCountList(els.fuzzCodesDl, els.fuzzCodesCount, summary.finding_counts, "Кодов замечаний нет");
      fillCountList(els.fuzzFamiliesDl, els.fuzzFamiliesCount, summary.families, "Семейств нет");

      els.footerStatus.textContent =
        "v" + summary.v + " · fuzz=" + summary.generator + " · seed=" + summary.seed +
        " · verdict=" + summary.verdict + " · tested=" + summary.tested;
    }

    function render() {
      var isFuzz = state.docKind === "fuzz-summary" && state.fuzzSummary !== null;
      els.reportView.hidden = isFuzz;
      els.fuzzView.hidden = !isFuzz;
      els.reportNav.hidden = isFuzz;
      els.fuzzNav.hidden = !isFuzz;
      els.unitSwitch.hidden = isFuzz;

      if (isFuzz) {
        els.exportSmallBtn.disabled = true;
        renderFuzzSummary(state.fuzzSummary);
        return;
      }

      var activeReport = selectReportView(state.report, state.viewMode);
      var metrics = deriveDisplayMetrics(activeReport);

      renderTopbar(activeReport);
      renderSummary(activeReport, metrics);
      renderReductionBar(state.report);
      renderComparison(activeReport, metrics);
      renderDetails(activeReport, metrics);

      els.footerStatus.textContent =
        "v" + activeReport.v + " · mode=" + activeReport.mode + " · verdict=" + activeReport.verdict +
        " · case=" + activeReport.case.id + (state.viewMode === "reduced" ? " (reduced)" : "");
    }

    function loadJsonText(rawText, fileName) {
      var parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch (err) {
        showError("Файл «" + fileName + "» не является корректным JSON.");
        return;
      }
      var kind = detectDocumentKind(parsed);
      if (kind === "fuzz-summary") {
        var fuzzErr = validateFuzzSummaryShape(parsed);
        if (fuzzErr) {
          showError("Сводка fuzz «" + fileName + "» не соответствует контракту v1: " + fuzzErr);
          return;
        }
        hideError();
        state.docKind = "fuzz-summary";
        state.fuzzSummary = parsed;
        state.fileName = fileName;
        render();
        return;
      }
      var validationError = validateReportShape(parsed);
      if (validationError) {
        showError("Файл «" + fileName + "» не соответствует контракту v1: " + validationError);
        return;
      }
      hideError();
      state.docKind = "report";
      state.report = parsed;
      state.fuzzSummary = null;
      state.viewMode = "original";
      state.fileName = fileName;
      render();
    }

    els.unitZec.addEventListener("click", function () {
      if (state.unit !== "zec") {
        state.unit = "zec";
        render();
      }
    });

    els.unitZat.addEventListener("click", function () {
      if (state.unit !== "zat") {
        state.unit = "zat";
        render();
      }
    });

    els.viewOriginal.addEventListener("click", function () {
      if (state.viewMode !== "original") {
        state.viewMode = "original";
        render();
      }
    });

    els.viewReduced.addEventListener("click", function () {
      if (state.viewMode !== "reduced" && isPlainObject(state.report.reduction)) {
        state.viewMode = "reduced";
        render();
      }
    });

    els.exportSmallBtn.addEventListener("click", function () {
      if (state.docKind !== "report" || els.exportSmallBtn.disabled) return;
      var payload = serializeSmallCase(state.report);
      if (!payload) return;
      var blob = new Blob([payload], { type: "application/json;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "small.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    els.loadBtn.addEventListener("click", function () {
      els.fileInput.value = "";
      els.fileInput.click();
    });

    els.fileInput.addEventListener("change", function (event) {
      var file = event.target.files && event.target.files[0];
      if (!file) return;
      if (pendingReader) pendingReader.abort();
      els.exportSmallBtn.disabled = true;
      var reader = new FileReader();
      pendingReader = reader;
      reader.onload = function () {
        pendingReader = null;
        loadJsonText(String(reader.result || ""), file.name);
      };
      reader.onerror = function () {
        pendingReader = null;
        showError("Не удалось прочитать файл «" + file.name + "» с диска.");
      };
      reader.readAsText(file, "utf-8");
    });

    els.resetBtn.addEventListener("click", function () {
      if (pendingReader) pendingReader.abort();
      pendingReader = null;
      hideError();
      state.docKind = "report";
      state.report = defaultReport;
      state.fuzzSummary = null;
      state.viewMode = "original";
      state.fileName = null;
      render();
    });

    els.errorClose.addEventListener("click", function () {
      hideError();
      render();
    });

    render();
  }

  var api = {
    formatZatToZec: formatZatToZec,
    formatZatExact: formatZatExact,
    formatAmount: formatAmount,
    forbiddenSummary: forbiddenSummary,
    detectDocumentKind: detectDocumentKind,
    validateReportShape: validateReportShape,
    validateFuzzSummaryShape: validateFuzzSummaryShape,
    selectReportView: selectReportView,
    canExportReduction: canExportReduction,
    serializeSmallCase: serializeSmallCase,
    deriveDisplayMetrics: deriveDisplayMetrics
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.ZBenchReport = api;
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initBrowserApp);
    } else {
      initBrowserApp();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : window);

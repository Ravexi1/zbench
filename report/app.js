(function (root) {
  "use strict";

  var ZAT_PER_ZEC = 100000000n;
  var MAX_ZAT = 2100000000000000;
  var VALID_MODES = new Set(["live", "recorded", "fixture"]);
  var VALID_VERDICTS = new Set(["pass", "fail", "incomplete"]);
  var VALID_STATUSES = new Set(["planned", "insufficient", "unsupported", "error"]);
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
         (side.required_zat !== undefined && !isZat(side.required_zat)))) {
      return label + " содержит некорректную доступную или требуемую сумму.";
    }
    return null;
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
    if (report.reduction != null &&
        (!Number.isSafeInteger(report.reduction.attempts) || report.reduction.attempts < 0 ||
          !hasText(report.reduction.stop))) {
      return "Поле reduction должно содержать число попыток и причину остановки.";
    }
    if (report.verdict === "pass") {
      var metrics = deriveDisplayMetrics(report);
      if (!canShowPass(report.baseline, metrics.baselinePlan, metrics.shortfallZat, metrics.refusals.baseline) ||
          !canShowPass(report.candidate, metrics.candidatePlan, metrics.shortfallZat, metrics.refusals.candidate)) {
        return "Вердикт pass несовместим с ошибкой, некорректным планом или неоднозначным отказом.";
      }
    }

    return null;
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
      report: defaultReport,
      fileName: null,
      unit: "zec"
    };

    var els = {
      caseCrumb: document.getElementById("case-crumb"),
      sourcePill: document.getElementById("source-pill"),
      sourcePillText: document.getElementById("source-pill-text"),
      unitZec: document.getElementById("unit-zec"),
      unitZat: document.getElementById("unit-zat"),
      fileInput: document.getElementById("file-input"),
      loadBtn: document.getElementById("load-btn"),
      resetBtn: document.getElementById("reset-btn"),
      errorBanner: document.getElementById("error-banner"),
      errorMessage: document.getElementById("error-message"),
      errorClose: document.getElementById("error-close"),
      verdictInline: document.getElementById("verdict-inline"),
      caseEyebrow: document.getElementById("case-eyebrow"),
      heroTitle: document.getElementById("hero-title"),
      heroSubtitle: document.getElementById("hero-subtitle"),
      verdictMeta: document.getElementById("verdict-meta"),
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
      footerStatus: document.getElementById("footer-status")
    };

    function showError(msg) {
      els.errorMessage.textContent = msg;
      els.errorBanner.hidden = false;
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
          "reduction: null — исходный случай без сокращения (переключение и экспорт small.json относятся к этапу B3).";
      } else {
        els.reductionNote.textContent =
          "reduction: попыток " +
          (report.reduction.attempts !== undefined ? report.reduction.attempts : "\u2014") +
          ", остановка " + (report.reduction.stop || "\u2014") + ".";
      }
    }

    function render() {
      var report = state.report;
      var metrics = deriveDisplayMetrics(report);

      renderTopbar(report);
      renderSummary(report, metrics);
      renderComparison(report, metrics);
      renderDetails(report, metrics);

      els.footerStatus.textContent =
        "v" + report.v + " · mode=" + report.mode + " · verdict=" + report.verdict + " · case=" + report.case.id;
    }

    function loadJsonText(rawText, fileName) {
      var parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch (err) {
        showError("Файл «" + fileName + "» не является корректным JSON.");
        return;
      }
      var validationError = validateReportShape(parsed);
      if (validationError) {
        showError("Файл «" + fileName + "» не соответствует контракту v1: " + validationError);
        return;
      }
      hideError();
      state.report = parsed;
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

    els.loadBtn.addEventListener("click", function () {
      els.fileInput.value = "";
      els.fileInput.click();
    });

    els.fileInput.addEventListener("change", function (event) {
      var file = event.target.files && event.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        loadJsonText(String(reader.result || ""), file.name);
      };
      reader.onerror = function () {
        showError("Не удалось прочитать файл «" + file.name + "» с диска.");
      };
      reader.readAsText(file, "utf-8");
    });

    els.resetBtn.addEventListener("click", function () {
      hideError();
      state.report = defaultReport;
      state.fileName = null;
      render();
    });

    els.errorClose.addEventListener("click", hideError);

    render();
  }

  var api = {
    formatZatToZec: formatZatToZec,
    formatZatExact: formatZatExact,
    formatAmount: formatAmount,
    forbiddenSummary: forbiddenSummary,
    validateReportShape: validateReportShape,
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

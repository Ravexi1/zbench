(function (root) {
  "use strict";

  var ZAT_PER_ZEC = 100000000n;
  var VALID_MODES = { live: true, recorded: true, fixture: true };
  var VALID_VERDICTS = { pass: true, fail: true, incomplete: true };
  var VALID_STATUSES = { planned: true, insufficient: true, unsupported: true, error: true };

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

  /**
   * Exact integer conversion from zatoshi to ZEC string (no floating-point rounding).
   * Keeps at least 2 decimal places for clean scannability (e.g. 90000000 -> "0,90 ZEC"),
   * and preserves all significant digits up to 8 decimals (e.g. 9980000 -> "0,0998 ZEC").
   */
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

  function isNonNegativeSafeInt(v) {
    return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  }

  function isPositiveSafeInt(v) {
    return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
  }

  function validateSide(side, label) {
    if (!side || typeof side !== "object" || Array.isArray(side)) {
      return "Поле " + label + " должно быть объектом.";
    }
    if (side.v !== 1) return label + ".v должно быть равно 1.";
    if (typeof side.profile !== "string" || !side.profile) {
      return label + ".profile должно быть непустой строкой.";
    }
    if (typeof side.source !== "string" || !side.source) {
      return label + ".source должно быть непустой строкой.";
    }
    if (!Array.isArray(side.effective_allowed)) {
      return label + ".effective_allowed должно быть массивом.";
    }
    if (!VALID_STATUSES[side.status]) {
      return label + ".status имеет неизвестное значение.";
    }
    if (side.status === "planned") {
      if (!Array.isArray(side.selected_ids) || !side.selected_ids.every(isPositiveSafeInt)) {
        return label + ".selected_ids должно содержать положительные целые ID.";
      }
      if (!side.payment || typeof side.payment.to_pool !== "string" || !isPositiveSafeInt(side.payment.zat)) {
        return label + ".payment имеет неверный формат.";
      }
      if (!Array.isArray(side.change)) {
        return label + ".change должно быть массивом.";
      }
      for (var i = 0; i < side.change.length; i++) {
        var ch = side.change[i];
        if (!ch || typeof ch.pool !== "string" || !isNonNegativeSafeInt(ch.zat)) {
          return label + ".change[" + i + "] имеет неверный формат.";
        }
      }
      if (!isNonNegativeSafeInt(side.fee_zat)) {
        return label + ".fee_zat должно быть неотрицательным целым числом.";
      }
    }
    return null;
  }

  /**
   * Structural validation of report.json against CONTRACT.md v1.
   * Does NOT evaluate spending policy — policy decisions belong strictly to C++ core.
   */
  function validateReportShape(report) {
    if (!report || typeof report !== "object" || Array.isArray(report)) {
      return "Корень файла должен быть JSON-объектом.";
    }
    if (report.v !== 1) return "Поддерживается только контракт v: 1.";
    if (!VALID_MODES[report.mode]) return "Поле mode должно быть live, recorded или fixture.";
    if (!VALID_VERDICTS[report.verdict]) return "Поле verdict должно быть pass, fail или incomplete.";
    if (!Array.isArray(report.findings)) return "Поле findings должно быть массивом.";

    var c = report.case;
    if (!c || typeof c !== "object" || c.v !== 1) return "Поле case должно быть объектом v: 1.";
    if (typeof c.id !== "string" || !c.id) return "Поле case.id обязательно.";
    if (typeof c.context !== "string" || !c.context) return "Поле case.context обязательно.";
    if (!Array.isArray(c.allowed) || c.allowed.length === 0) {
      return "Поле case.allowed должно быть непустым списком пулов.";
    }
    if (!c.payment || typeof c.payment.to_pool !== "string" || !isPositiveSafeInt(c.payment.zat)) {
      return "Поле case.payment должно содержать to_pool и положительное целое zat.";
    }
    if (!Array.isArray(c.notes) || c.notes.length < 1 || c.notes.length > 64) {
      return "Поле case.notes должно содержать от 1 до 64 записей.";
    }

    var seenIds = Object.create(null);
    for (var i = 0; i < c.notes.length; i++) {
      var note = c.notes[i];
      if (!note || !isPositiveSafeInt(note.id) || typeof note.pool !== "string" || !isPositiveSafeInt(note.zat)) {
        return "Запись case.notes[" + i + "] должна иметь целые положительные id и zat и строковый pool.";
      }
      if (seenIds[note.id]) return "Обнаружен дубликат ID записи: #" + note.id + ".";
      seenIds[note.id] = true;
    }

    var baseErr = validateSide(report.baseline, "baseline");
    if (baseErr) return baseErr;
    var candErr = validateSide(report.candidate, "candidate");
    if (candErr) return candErr;

    for (var f = 0; f < report.findings.length; f++) {
      var item = report.findings[f];
      if (!item || typeof item.code !== "string" || typeof item.message !== "string" || !Array.isArray(item.note_ids)) {
        return "Элемент findings[" + f + "] имеет неверный формат.";
      }
    }

    return null;
  }

  /**
   * Pure display metrics derived strictly from report fields (no policy judgment).
   * Forbidden note IDs are read directly from C++ findings (code === "FORBIDDEN_SOURCE").
   */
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

    var forbiddenBySide = {
      baseline: Object.create(null),
      candidate: Object.create(null)
    };
    var findingsBySide = { baseline: [], candidate: [] };
    var allForbiddenIds = Object.create(null);

    for (var f = 0; f < report.findings.length; f++) {
      var finding = report.findings[f];
      if (finding.side === "baseline" || finding.side === "candidate") {
        findingsBySide[finding.side].push(finding);
      }
      if (finding.code === "FORBIDDEN_SOURCE") {
        for (var k = 0; k < finding.note_ids.length; k++) {
          var nid = finding.note_ids[k];
          allForbiddenIds[nid] = true;
          if (forbiddenBySide[finding.side]) {
            forbiddenBySide[finding.side][nid] = true;
          }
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
        balancesMatch: selectedSum === payZat + changeSum + feeZat,
        netBalances: netBalances,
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
      forbiddenBySide: forbiddenBySide,
      findingsBySide: findingsBySide,
      forbiddenNotes: forbiddenNotes,
      forbiddenTotalZat: forbiddenTotalZat,
      baselinePlan: computePlanSummary(report.baseline, "baseline"),
      candidatePlan: computePlanSummary(report.candidate, "candidate")
    };
  }

  /* ------------------------------------------------------------------------
     Browser UI Rendering (DOM API only — zero innerHTML with report values)
     ------------------------------------------------------------------------ */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function makeSvgIcon(kind) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.classList.add("icon");

    function addPath(d) {
      var p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    }

    if (kind === "check") {
      addPath("M3.2 8.4l3 3.1 6.6-6.8");
    } else if (kind === "alert") {
      addPath("M8 2.2l6.2 11H1.8L8 2.2z");
      addPath("M8 6.2v3.4");
      addPath("M8 11.4v.4");
    } else if (kind === "ban") {
      var c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", "8");
      c.setAttribute("cy", "8");
      c.setAttribute("r", "6");
      svg.appendChild(c);
      addPath("M4 4l8 8");
    } else {
      var ci = document.createElementNS(ns, "circle");
      ci.setAttribute("cx", "8");
      ci.setAttribute("cy", "8");
      ci.setAttribute("r", "6");
      svg.appendChild(ci);
      addPath("M8 5.2v3.3");
      addPath("M8 10.8v.4");
    }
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
      sourcePill: document.getElementById("source-pill"),
      sourcePillText: document.getElementById("source-pill-text"),
      unitToggle: document.getElementById("unit-toggle"),
      unitToggleLabel: document.getElementById("unit-toggle-label"),
      fileInput: document.getElementById("file-input"),
      loadBtn: document.getElementById("load-btn"),
      heroLoadBtn: document.getElementById("hero-load-btn"),
      resetBtn: document.getElementById("reset-btn"),
      errorBanner: document.getElementById("error-banner"),
      errorMessage: document.getElementById("error-message"),
      errorClose: document.getElementById("error-close"),
      caseEyebrow: document.getElementById("case-eyebrow"),
      heroTitle: document.getElementById("hero-title"),
      heroSubtitle: document.getElementById("hero-subtitle"),
      focusForbiddenBtn: document.getElementById("focus-forbidden-btn"),
      focusForbiddenLabel: document.getElementById("focus-forbidden-label"),
      verdictCard: document.getElementById("verdict-card"),
      verdictBadge: document.getElementById("verdict-badge"),
      verdictCodes: document.getElementById("verdict-codes"),
      verdictMeta: document.getElementById("verdict-meta"),
      proofCaption: document.getElementById("proof-caption"),
      proofLegend: document.getElementById("proof-legend"),
      budgetBar: document.getElementById("budget-bar"),
      barLabels: document.getElementById("bar-labels"),
      requestMarker: document.getElementById("request-marker"),
      requestMarkerLabel: document.getElementById("request-marker-label"),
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

    function renderSourcePill(report) {
      els.sourcePill.className = "pill";
      if (report.mode === "fixture") {
        els.sourcePill.classList.add("pill-fixture");
        els.sourcePillText.textContent = "FIXTURE · Учебные данные";
      } else if (report.mode === "recorded") {
        els.sourcePill.classList.add("pill-recorded");
        els.sourcePillText.textContent = "RECORDED · Запись прогона";
      } else {
        els.sourcePill.classList.add("pill-live");
        els.sourcePillText.textContent = "LIVE · Фактический прогон SDK";
      }
    }

    function renderHero(report, m) {
      var c = report.case;
      var unit = state.unit;
      var reqText = formatAmount(m.requestedZat, unit);
      var allowText = formatAmount(m.allowedTotalZat, unit);
      var allowedPools = describePoolList(c.allowed);

      els.caseEyebrow.textContent =
        "Случай " + c.id + " · Профиль " + c.context + " · Режим " + report.mode;

      if (report.verdict === "fail" && m.forbiddenNotes.length > 0) {
        var firstForbidden = m.forbiddenNotes[0];
        els.heroTitle.textContent =
          "Запрошен " + reqText + " при разрешённых " + allowText +
          " — кандидат взял запрещённый " + poolDisplayName(firstForbidden.pool);
        els.heroSubtitle.textContent =
          "Пользователь разрешил тратить только из " + allowedPools + " (" + allowText + "). " +
          "Базовый вариант (" + report.baseline.profile + ") корректно отказал. " +
          "Проверяемый вариант (" + report.candidate.profile + ") включил запрещённую запись #" +
          firstForbidden.id + " (" + formatAmount(firstForbidden.zat, unit) + ", " +
          poolDisplayName(firstForbidden.pool) + "), чтобы собрать платёж.";
        els.focusForbiddenLabel.textContent =
          "Показать запрещённый вход (Note #" + firstForbidden.id + ")";
      } else if (report.verdict === "pass") {
        els.heroTitle.textContent =
          "Проверка пройдена: ограничение " + allowedPools + " соблюдено";
        els.heroSubtitle.textContent =
          "Запрошен платёж " + reqText + " при разрешённых " + allowText +
          ". Нарушений пользовательского ограничения в отчёте C++-ядра не зафиксировано.";
        els.focusForbiddenLabel.textContent = "Перейти к сравнению вариантов";
      } else {
        els.heroTitle.textContent =
          report.verdict === "fail"
            ? "Обнаружено нарушение политики на случае " + c.id
            : "Проверка не завершена: недостаточно данных от адаптера";
        els.heroSubtitle.textContent =
          "Запрошен " + reqText + " в " + poolDisplayName(c.payment.to_pool) +
          " при разрешённых " + allowText + " (" + allowedPools + "). Подробности — в замечаниях C++-ядра ниже.";
        els.focusForbiddenLabel.textContent = "Перейти к сравнению вариантов";
      }

      // Verdict card
      els.verdictCard.className = "verdict-card verdict-" + report.verdict;
      clear(els.verdictBadge);
      if (report.verdict === "fail") {
        els.verdictBadge.className = "status-badge status-fail";
        els.verdictBadge.appendChild(makeSvgIcon("ban"));
        els.verdictBadge.appendChild(el("span", null, "Провал · FAIL"));
      } else if (report.verdict === "pass") {
        els.verdictBadge.className = "status-badge status-pass";
        els.verdictBadge.appendChild(makeSvgIcon("check"));
        els.verdictBadge.appendChild(el("span", null, "Пройден · PASS"));
      } else {
        els.verdictBadge.className = "status-badge status-incomplete";
        els.verdictBadge.appendChild(makeSvgIcon("info"));
        els.verdictBadge.appendChild(el("span", null, "Нет данных · INCOMPLETE"));
      }

      clear(els.verdictCodes);
      if (report.findings.length === 0) {
        els.verdictCodes.appendChild(el("span", "code-chip status-pass", "Замечаний нет"));
      } else {
        for (var i = 0; i < report.findings.length; i++) {
          var f = report.findings[i];
          var cls = f.code === "FORBIDDEN_SOURCE" ? "status-fail" : "status-warn";
          var chip = el("span", "code-chip " + cls);
          chip.appendChild(makeSvgIcon(f.code === "FORBIDDEN_SOURCE" ? "ban" : "alert"));
          chip.appendChild(el("span", null, f.code));
          els.verdictCodes.appendChild(chip);
        }
      }

      clear(els.verdictMeta);
      var metaRows = [
        ["Источник данных", report.mode === "fixture" ? "fixture (демо-пример)" : report.mode],
        ["Версия SDK", report.candidate.sdk_version || report.baseline.sdk_version || "null (не вызывался)"],
        ["Разрешение пользователя", allowedPools],
        ["Файл", state.fileName ? state.fileName : "fixture-report.json"]
      ];
      for (var r = 0; r < metaRows.length; r++) {
        els.verdictMeta.appendChild(el("dt", null, metaRows[r][0]));
        els.verdictMeta.appendChild(el("dd", null, metaRows[r][1]));
      }
    }

    function renderProofPanel(report, m) {
      var c = report.case;
      var unit = state.unit;
      var maxScale = m.totalBalanceZat > m.requestedZat ? m.totalBalanceZat : m.requestedZat;

      els.proofCaption.textContent =
        "Всего в кошельке " + formatAmount(m.totalBalanceZat, unit) +
        ", но по правилу пользователя доступны только " + formatAmount(m.allowedTotalZat, unit) +
        " (" + describePoolList(c.allowed) + ").";

      clear(els.proofLegend);
      var legendItems = [
        ["swatch-allowed", "Разрешённый пул (" + describePoolList(c.allowed) + ")"],
        ["swatch-forbidden", "Вне разрешения пользователя"],
        ["swatch-request", "Граница платежа (" + formatAmount(m.requestedZat, unit) + ")"]
      ];
      for (var l = 0; l < legendItems.length; l++) {
        var li = el("span", "legend-item");
        li.appendChild(el("span", "swatch " + legendItems[l][0]));
        li.appendChild(el("span", null, legendItems[l][1]));
        els.proofLegend.appendChild(li);
      }

      clear(els.budgetBar);
      clear(els.barLabels);
      var orderedNotes = c.notes.slice().sort(function (a, b) {
        var aAllowed = m.allowedSet[a.pool] ? 0 : 1;
        var bAllowed = m.allowedSet[b.pool] ? 0 : 1;
        return aAllowed - bAllowed;
      });
      var allowedIdx = 0;
      for (var i = 0; i < orderedNotes.length; i++) {
        var note = orderedNotes[i];
        var isAllowed = !!m.allowedSet[note.pool];
        var pct = Number((BigInt(note.zat) * 10000n) / maxScale) / 100;
        var segClass = isAllowed
          ? (allowedIdx++ % 2 === 0 ? "bar-segment-allowed-a" : "bar-segment-allowed-b")
          : "bar-segment-forbidden";
        var seg = el("div", "bar-segment " + segClass);
        seg.style.width = pct.toFixed(2) + "%";
        seg.title =
          "Note #" + note.id + " · " + poolDisplayName(note.pool) + " · " +
          formatZatToZec(note.zat) + " (" + formatZatExact(note.zat) + ")";
        els.budgetBar.appendChild(seg);

        var chip = el("span", "bar-label-chip" + (isAllowed ? "" : " is-forbidden"));
        chip.appendChild(el("span", "swatch " + (isAllowed ? "swatch-allowed" : "swatch-forbidden")));
        if (!isAllowed) chip.appendChild(makeSvgIcon("ban"));
        chip.appendChild(
          el(
            "span",
            null,
            "Note #" + note.id + " (" + poolDisplayName(note.pool) + "): " + formatAmount(note.zat, unit)
          )
        );
        els.barLabels.appendChild(chip);
      }

      var reqPct = Number((m.requestedZat * 10000n) / maxScale) / 100;
      // Keep marker label inside stage edges
      var clampedPct = Math.max(8, Math.min(92, reqPct));
      els.requestMarker.style.left = clampedPct.toFixed(2) + "%";
      els.requestMarkerLabel.textContent = "Запрос: " + formatAmount(m.requestedZat, unit);

      clear(els.kpiGrid);
      var kpis = [
        {
          tone: "kpi-pass",
          label: "Разрешено пользователем",
          value: formatAmount(m.allowedTotalZat, unit),
          sub:
            (unit === "zec" ? formatZatExact(m.allowedTotalZat) : formatZatToZec(m.allowedTotalZat)) +
            " · только " + describePoolList(c.allowed)
        },
        {
          tone: "kpi-gold",
          label: "Запрошен платёж",
          value: formatAmount(m.requestedZat, unit),
          sub:
            "В " + poolDisplayName(c.payment.to_pool) +
            (m.shortfallZat > 0n
              ? " · не хватает " + formatAmount(m.shortfallZat, unit)
              : " · разрешённого баланса достаточно")
        },
        {
          tone: m.forbiddenNotes.length > 0 ? "kpi-fail" : "kpi-pass",
          label: m.forbiddenNotes.length > 0 ? "Запрещённый вход в плане" : "Запрещённые входы",
          value:
            m.forbiddenNotes.length > 0
              ? "+" + formatAmount(m.forbiddenTotalZat, unit)
              : "0",
          sub:
            m.forbiddenNotes.length > 0
              ? m.forbiddenNotes
                  .map(function (n) {
                    return "Note #" + n.id + " (" + poolDisplayName(n.pool) + ")";
                  })
                  .join(", ") + " · FORBIDDEN_SOURCE"
              : "Не использованы по отчёту C++"
        }
      ];

      for (var k = 0; k < kpis.length; k++) {
        var card = el("div", "kpi-card " + kpis[k].tone);
        card.appendChild(el("div", "kpi-label", kpis[k].label));
        card.appendChild(el("div", "kpi-value", kpis[k].value));
        card.appendChild(el("div", "kpi-sub", kpis[k].sub));
        els.kpiGrid.appendChild(card);
      }
    }

    function buildVariantCard(side, sideKey, planSummary, report, m) {
      var unit = state.unit;
      var sideFindings = m.findingsBySide[sideKey] || [];
      var hasForbidden = hasFindingCode(sideFindings, "FORBIDDEN_SOURCE");
      var hasDrift = hasFindingCode(sideFindings, "POLICY_DRIFT");

      var hasOtherErrorFinding = sideFindings.some(function (f) {
        return f.code !== "POLICY_DRIFT" && f.code !== "FORBIDDEN_SOURCE";
      });

      var cardTone = "card-incomplete";
      var badgeTone = "status-incomplete";
      var badgeIcon = "info";
      var badgeText = "Нет данных";

      if (hasForbidden) {
        cardTone = "card-fail";
        badgeTone = "status-fail";
        badgeIcon = "ban";
        badgeText = "Нарушение · FORBIDDEN_SOURCE";
      } else if (hasOtherErrorFinding) {
        cardTone = "card-fail";
        badgeTone = "status-fail";
        badgeIcon = "alert";
        badgeText = "Замечание ядра";
      } else if (report.verdict === "incomplete") {
        cardTone = "card-incomplete";
        badgeTone = "status-incomplete";
        badgeIcon = "info";
        badgeText = "Нет данных · Неполная проверка";
      } else if (side.status === "insufficient" && m.shortfallZat > 0n) {
        cardTone = "card-pass";
        badgeTone = "status-pass";
        badgeIcon = "check";
        badgeText = "Ожидаемый отказ";
      } else if (side.status === "planned") {
        cardTone = "card-pass";
        badgeTone = "status-pass";
        badgeIcon = "check";
        badgeText = "Допустимый план";
      } else if (side.status === "error" || side.status === "unsupported") {
        cardTone = "card-incomplete";
        badgeTone = "status-incomplete";
        badgeIcon = "info";
        badgeText = side.status === "unsupported" ? "Не поддерживается" : "Нет данных · Ошибка";
      } else if (side.status === "insufficient") {
        cardTone = "card-incomplete";
        badgeTone = "status-warn";
        badgeIcon = "alert";
        badgeText = "Отказ · Требует проверки";
      }

      var card = el("article", "variant-card " + cardTone);
      card.id = sideKey + "-card";

      // Header
      var head = el("div", "variant-head");
      var titleGroup = el("div", "variant-title-group");
      titleGroup.appendChild(
        el("span", "card-kicker", sideKey === "baseline" ? "Базовый вариант · baseline" : "Проверяемый вариант · candidate")
      );
      titleGroup.appendChild(
        el("h3", null, sideKey === "baseline" ? "Профиль «" + side.profile + "»" : "Профиль «" + side.profile + "»")
      );

      var badges = el("div", "variant-badges");
      var statusBadge = el("span", "status-badge " + badgeTone);
      statusBadge.appendChild(makeSvgIcon(badgeIcon));
      statusBadge.appendChild(el("span", null, badgeText));
      badges.appendChild(statusBadge);

      if (hasDrift) {
        var driftBadge = el("span", "status-badge status-warn");
        driftBadge.appendChild(makeSvgIcon("alert"));
        driftBadge.appendChild(el("span", null, "POLICY_DRIFT"));
        badges.appendChild(driftBadge);
      }

      head.appendChild(titleGroup);
      head.appendChild(badges);
      card.appendChild(head);

      // Policy comparison strip
      var policyStrip = el("div", "policy-compare");
      var userPolicy = el("div");
      userPolicy.appendChild(el("div", "policy-cell-label", "Правило пользователя (case.allowed)"));
      userPolicy.appendChild(el("div", "policy-cell-val", describePoolList(report.case.allowed)));

      var sdkPolicy = el("div");
      sdkPolicy.appendChild(el("div", "policy-cell-label", "Передано в SDK (effective_allowed)"));
      var sdkPolicyVal = el("div", "policy-cell-val", describePoolList(side.effective_allowed));
      if (hasDrift) {
        sdkPolicyVal.appendChild(el("span", "policy-drift-tag", "расхождение"));
      }
      sdkPolicy.appendChild(sdkPolicyVal);

      policyStrip.appendChild(userPolicy);
      policyStrip.appendChild(sdkPolicy);
      card.appendChild(policyStrip);

      // Plain-language explanation
      var reasonClass = "plain-reason " + (hasForbidden ? "reason-fail" : cardTone === "card-pass" ? "reason-pass" : "");
      var reasonText = "";
      if (side.status === "insufficient" && m.shortfallZat > 0n) {
        reasonText =
          "Платёж не состоялся — и это правильно. В разрешённом пуле (" +
          describePoolList(report.case.allowed) + ") только " + formatAmount(m.allowedTotalZat, unit) +
          ", а запрошен " + formatAmount(m.requestedZat, unit) +
          ". Причина ответа: " + (side.reason || "insufficient") + ".";
      } else if (hasForbidden && planSummary) {
        var idsLabel = planSummary.forbiddenIds.map(function (id) { return "#" + id; }).join(", ");
        reasonText =
          "План собрался, но нарушил правило пользователя: использована запрещённая запись " +
          idsLabel + " (сумма " + formatAmount(planSummary.forbiddenSumZat, unit) + "). " +
          "Приложение не передало ограничение (" + side.profile + "), и SDK выбрал второй пул.";
      } else if (side.status === "planned") {
        reasonText =
          "План собран в рамках разрешённых пулов (" + describePoolList(side.effective_allowed) + "). " +
          "Запрещённых входов по отчёту C++-ядра не обнаружено.";
      } else {
        reasonText =
          "Адаптер вернул статус «" + side.status + "»" +
          (side.reason ? " (" + side.reason + ")" : "") +
          ". Для вывода о соблюдении политики недостаточно данных.";
      }
      card.appendChild(el("p", reasonClass, reasonText));

      // Body: Planned vs Non-planned
      if (planSummary) {
        var inputsWrap = el("div");
        inputsWrap.appendChild(el("h4", "subblock-title", "Выбранные входы (selected_ids)"));
        var chips = el("div", "note-chips");

        for (var i = 0; i < planSummary.selectedNotes.length; i++) {
          var note = planSummary.selectedNotes[i];
          var isForb = !!m.forbiddenBySide[sideKey][note.id];
          var row = el("div", "note-row" + (isForb ? " note-forbidden" : ""));
          if (isForb) row.id = "forbidden-note-" + note.id;

          var left = el("div", "note-row-left");
          left.appendChild(el("span", "note-id", "Note #" + note.id));
          left.appendChild(
            el("span", "pool-tag" + (isForb ? " pool-tag-forbidden" : ""), poolDisplayName(note.pool))
          );
          if (isForb) {
            var forbTag = el("span", "status-badge status-fail");
            forbTag.appendChild(makeSvgIcon("ban"));
            forbTag.appendChild(el("span", null, "Запрещён"));
            left.appendChild(forbTag);
          }

          row.appendChild(left);
          row.appendChild(el("span", "note-amount", formatAmount(note.zat, unit)));
          chips.appendChild(row);
        }
        inputsWrap.appendChild(chips);
        card.appendChild(inputsWrap);

        // Payment / Change / Fee breakdown (explicitly separate)
        var moneyBox = el("div", "kv-box");
        moneyBox.appendChild(el("h4", "subblock-title", "Платёж, сдача и комиссия"));
        var moneyDl = el("dl", "kv-list");

        function addKv(dl, k, v, isTotal) {
          var r = el("div", "kv-row" + (isTotal ? " kv-total" : ""));
          r.appendChild(el("dt", null, k));
          r.appendChild(el("dd", null, v));
          dl.appendChild(r);
        }

        addKv(
          moneyDl,
          "Платёж в " + poolDisplayName(side.payment.to_pool),
          formatAmount(planSummary.paymentZat, unit)
        );

        if (side.change.length === 0) {
          addKv(moneyDl, "Сдача", "нет выхода (0)");
        } else {
          for (var cIdx = 0; cIdx < side.change.length; cIdx++) {
            var ch = side.change[cIdx];
            addKv(
              moneyDl,
              "Сдача в " + poolDisplayName(ch.pool),
              formatAmount(ch.zat, unit)
            );
          }
        }

        addKv(
          moneyDl,
          side.source === "fixture" ? "Комиссия (условная из fixture)" : "Комиссия (из SDK)",
          formatAmount(planSummary.feeZat, unit)
        );

        addKv(
          moneyDl,
          "Сумма выбранных входов",
          formatAmount(planSummary.selectedSumZat, unit) +
            (planSummary.balancesMatch ? " ✓" : " ≠"),
          true
        );

        moneyBox.appendChild(moneyDl);
        if (side.source === "fixture") {
          moneyBox.appendChild(
            el(
              "p",
              "kv-footnote",
              "Учебный пример (fixture): комиссия " + formatZatExact(planSummary.feeZat) +
                " и сдача " + formatZatExact(planSummary.changeSumZat) +
                " подобраны для проверки арифметики (CONTRACT.md). Фактические значения появятся после запуска SDK."
            )
          );
        }
        card.appendChild(moneyBox);

        // Separate local evidence vs net pool balance (CONTRACT.md §3)
        var netBox = el("div", "kv-box");
        netBox.appendChild(el("h4", "subblock-title", "Локальное доказательство и чистые балансы пулов"));
        var netDl = el("dl", "kv-list");

        if (planSummary.forbiddenIds.length > 0) {
          addKv(
            netDl,
            "Запрещённые входы (локально)",
            formatAmount(planSummary.forbiddenSumZat, unit)
          );
        }

        for (var nb = 0; nb < planSummary.netBalances.length; nb++) {
          var b = planSummary.netBalances[nb];
          addKv(
            netDl,
            "Чистый баланс " + poolDisplayName(b.pool),
            formatAmount(b.netZat, unit, { signed: true })
          );
        }

        addKv(
          netDl,
          "Сумма чистых балансов (= комиссия)",
          formatAmount(planSummary.feeZat, unit, { signed: true }) +
            (planSummary.netSumMatchesFee ? " ✓" : " ≠"),
          true
        );
        netBox.appendChild(netDl);
        netBox.appendChild(
          el(
            "p",
            "kv-footnote",
            "Предложение не подписывалось и не отправлялось. Чистый баланс пула = входы − платёж в пул − сдача в пул; участие двух пулов само по себе не раскрывает наблюдателю точную сумму платежа."
          )
        );
        card.appendChild(netBox);
      } else {
        var emptyBox = el("div", "kv-box");
        emptyBox.appendChild(el("h4", "subblock-title", "Ответ планировщика"));
        var emptyDl = el("dl", "kv-list");
        var r1 = el("div", "kv-row");
        r1.appendChild(el("dt", null, "Статус"));
        r1.appendChild(el("dd", null, side.status));
        emptyDl.appendChild(r1);

        var r2 = el("div", "kv-row");
        r2.appendChild(el("dt", null, "Причина (reason)"));
        r2.appendChild(el("dd", null, side.reason || "не указана"));
        emptyDl.appendChild(r2);

        var r3 = el("div", "kv-row");
        r3.appendChild(el("dt", null, "Сдача и комиссия"));
        r3.appendChild(el("dd", null, "не возвращались (план не создан)"));
        emptyDl.appendChild(r3);

        emptyBox.appendChild(emptyDl);
        card.appendChild(emptyBox);
      }

      // Footer provenance strip
      var footer = el("div", "variant-footer");
      footer.appendChild(el("span", null, "request_id: " + (side.request_id || "—")));
      footer.appendChild(el("span", null, "source: " + side.source));
      footer.appendChild(el("span", null, "sdk_version: " + (side.sdk_version === null ? "null" : side.sdk_version)));
      card.appendChild(footer);

      return card;
    }

    function renderComparison(report, m) {
      els.comparisonSubtitle.textContent =
        "Синтетический набор: " + report.case.notes.length + " записи · цель " +
        formatAmount(m.requestedZat, state.unit) + " в " + poolDisplayName(report.case.payment.to_pool) + ".";
      clear(els.comparisonGrid);
      els.comparisonGrid.appendChild(buildVariantCard(report.baseline, "baseline", m.baselinePlan, report, m));
      els.comparisonGrid.appendChild(buildVariantCard(report.candidate, "candidate", m.candidatePlan, report, m));
    }

    function renderDetails(report, m) {
      var c = report.case;
      var unit = state.unit;
      var baseSelected = Object.create(null);
      var candSelected = Object.create(null);
      if (report.baseline.status === "planned") {
        report.baseline.selected_ids.forEach(function (id) { baseSelected[id] = true; });
      }
      if (report.candidate.status === "planned") {
        report.candidate.selected_ids.forEach(function (id) { candSelected[id] = true; });
      }

      els.notesCountBadge.textContent = c.notes.length + " шт. · всего " + formatAmount(m.totalBalanceZat, unit);
      clear(els.notesTbody);

      for (var i = 0; i < c.notes.length; i++) {
        var note = c.notes[i];
        var allowed = !!m.allowedSet[note.pool];
        var isForbiddenUsed = !!(m.forbiddenBySide.candidate[note.id] || m.forbiddenBySide.baseline[note.id]);
        var tr = el("tr", isForbiddenUsed ? "row-forbidden" : "");

        var tdId = el("td", "mono", "#" + note.id);
        tdId.setAttribute("data-label", "Note");

        var tdPool = el("td");
        tdPool.setAttribute("data-label", "Пул");
        tdPool.appendChild(
          el("span", "pool-tag" + (!allowed ? " pool-tag-forbidden" : ""), poolDisplayName(note.pool))
        );

        var tdAmount = el("td", "num mono", formatAmount(note.zat, unit));
        tdAmount.setAttribute("data-label", "Сумма");
        tdAmount.title = formatZatExact(note.zat);

        var tdRule = el("td");
        tdRule.setAttribute("data-label", "Правило");
        var ruleBadge = el("span", "status-badge " + (allowed ? "status-pass" : "status-fail"));
        ruleBadge.appendChild(makeSvgIcon(allowed ? "check" : "ban"));
        ruleBadge.appendChild(el("span", null, allowed ? "Разрешён" : "Запрещён"));
        tdRule.appendChild(ruleBadge);

        var tdBase = el("td", null, baseSelected[note.id] ? "Выбран" : "Не выбран");
        tdBase.setAttribute("data-label", "Базовый (" + report.baseline.profile + ")");

        var tdCand = el("td");
        tdCand.setAttribute("data-label", "Кандидат (" + report.candidate.profile + ")");
        if (candSelected[note.id] && m.forbiddenBySide.candidate[note.id]) {
          var warn = el("span", "status-badge status-fail");
          warn.appendChild(makeSvgIcon("ban"));
          warn.appendChild(el("span", null, "Выбран (нарушение)"));
          tdCand.appendChild(warn);
        } else {
          tdCand.textContent = candSelected[note.id] ? "Выбран" : "Не выбран";
        }

        tr.appendChild(tdId);
        tr.appendChild(tdPool);
        tr.appendChild(tdAmount);
        tr.appendChild(tdRule);
        tr.appendChild(tdBase);
        tr.appendChild(tdCand);
        els.notesTbody.appendChild(tr);
      }

      // Findings list
      els.findingsCountBadge.textContent = report.findings.length + " шт.";
      clear(els.findingsList);
      if (report.findings.length === 0) {
        var emptyLi = el("li", "finding-item");
        emptyLi.appendChild(el("p", "finding-message", "Ядро C++ не зафиксировало замечаний для этого отчёта."));
        els.findingsList.appendChild(emptyLi);
      } else {
        for (var f = 0; f < report.findings.length; f++) {
          var item = report.findings[f];
          var isForb = item.code === "FORBIDDEN_SOURCE";
          var li = el("li", "finding-item " + (isForb ? "finding-forbidden" : "finding-warn"));
          var fHead = el("div", "finding-head");
          var fCode = el("span", "code-chip " + (isForb ? "status-fail" : "status-warn"));
          fCode.appendChild(makeSvgIcon(isForb ? "ban" : "alert"));
          fCode.appendChild(el("span", null, item.code));
          fHead.appendChild(fCode);
          fHead.appendChild(el("span", "pill pill-neutral", "side: " + (item.side || "—")));
          li.appendChild(fHead);
          li.appendChild(el("p", "finding-message", item.message));
          if (item.note_ids && item.note_ids.length > 0) {
            li.appendChild(
              el(
                "div",
                "finding-meta",
                "note_ids: [" + item.note_ids.join(", ") + "]"
              )
            );
          }
          els.findingsList.appendChild(li);
        }
      }

      if (report.reduction === null || report.reduction === undefined) {
        els.reductionNote.textContent =
          "reduction: null — показан исходный случай без сокращения. Переключение на сокращённый случай и выгрузка small.json подключаются на этапе B3 после согласования reduction с C++-ядром.";
      } else {
        els.reductionNote.textContent =
          "В отчёте присутствует блок reduction (попыток: " +
          (report.reduction.attempts !== undefined ? report.reduction.attempts : "—") +
          ", остановка: " + (report.reduction.stop || "—") + ").";
      }
    }

    function render() {
      var report = state.report;
      var metrics = deriveDisplayMetrics(report);

      renderSourcePill(report);
      renderHero(report, metrics);
      renderProofPanel(report, metrics);
      renderComparison(report, metrics);
      renderDetails(report, metrics);

      els.unitToggle.setAttribute("aria-pressed", state.unit === "zat" ? "true" : "false");
      els.unitToggleLabel.textContent = state.unit === "zat" ? "Сумма: zat" : "Сумма: ZEC";
      els.resetBtn.hidden = state.fileName === null;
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

    els.unitToggle.addEventListener("click", function () {
      state.unit = state.unit === "zec" ? "zat" : "zec";
      render();
    });

    function triggerFilePicker() {
      els.fileInput.value = "";
      els.fileInput.click();
    }

    els.loadBtn.addEventListener("click", triggerFilePicker);
    els.heroLoadBtn.addEventListener("click", triggerFilePicker);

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

    els.focusForbiddenBtn.addEventListener("click", function () {
      var target = document.querySelector(".note-row.note-forbidden");
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.remove("is-highlighted");
        // Trigger reflow so repeat clicks replay the 320ms highlight cleanly
        void target.offsetWidth;
        target.classList.add("is-highlighted");
        window.setTimeout(function () {
          target.classList.remove("is-highlighted");
        }, 1200);
      } else {
        var comp = document.getElementById("comparison");
        if (comp) comp.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });

    render();
  }

  var api = {
    formatZatToZec: formatZatToZec,
    formatZatExact: formatZatExact,
    formatAmount: formatAmount,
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

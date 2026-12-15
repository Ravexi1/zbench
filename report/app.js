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
      var target = document.querySelector(".note-row.note-forbidden");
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
        els.sourcePillText.textContent = "LIVE · SDK";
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
      var primaryCode = report.findings.length > 0 ? " · " + report.findings[0].code : "";
      var verdictLabel =
        report.verdict === "fail"
          ? "FAIL" + primaryCode
          : report.verdict === "pass"
          ? "PASS"
          : "INCOMPLETE";
      els.verdictInline.appendChild(el("span", null, verdictLabel));

      els.caseEyebrow.textContent = c.context + " · mode=" + report.mode;

      if (report.verdict === "fail" && m.forbiddenNotes.length > 0) {
        var firstForb = m.forbiddenNotes[0];
        els.heroTitle.textContent =
          "Запрошен " + reqText + " при разрешённых " + allowText +
          " — кандидат взял запрещённый " + poolDisplayName(firstForb.pool);
        els.heroSubtitle.textContent =
          "Разрешён только " + allowedPools + " (" + allowText + "). Вариант " + report.baseline.profile +
          " отказал; вариант " + report.candidate.profile + " подтянул Note #" + firstForb.id +
          " (" + formatAmount(firstForb.zat, unit) + ", " + poolDisplayName(firstForb.pool) + ").";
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
              : " · средств в пуле достаточно")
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
              : "Не использованы",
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
      var sideFindings = m.findingsBySide[sideKey] || [];
      var hasForbidden = hasFindingCode(sideFindings, "FORBIDDEN_SOURCE");
      var hasDrift = hasFindingCode(sideFindings, "POLICY_DRIFT");
      var hasOtherError = sideFindings.some(function (f) {
        return f.code !== "POLICY_DRIFT" && f.code !== "FORBIDDEN_SOURCE";
      });

      var statusClass = "status-incomplete";
      var statusText = "Нет данных";
      if (hasForbidden) {
        statusClass = "status-fail";
        statusText = "Нарушение · FORBIDDEN_SOURCE";
      } else if (hasOtherError) {
        statusClass = "status-fail";
        statusText = "Замечание ядра";
      } else if (report.verdict === "incomplete") {
        statusClass = "status-incomplete";
        statusText = "Неполная проверка";
      } else if (side.status === "insufficient" && m.shortfallZat > 0n) {
        statusClass = "status-pass";
        statusText = "Ожидаемый отказ";
      } else if (side.status === "planned") {
        statusClass = "status-pass";
        statusText = "Допустимый план";
      } else if (side.status === "error" || side.status === "unsupported") {
        statusClass = "status-incomplete";
        statusText = side.status === "unsupported" ? "Не поддерживается" : "Ошибка адаптера";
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
      idWrap.appendChild(el("h3", "variant-profile", side.profile));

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
      pair.appendChild(el("span", "policy-v", describePoolList(side.effective_allowed)));
      polRow.appendChild(pair);
      if (hasDrift) {
        polRow.appendChild(el("span", "drift-note", "POLICY_DRIFT"));
      }
      polSec.appendChild(polRow);
      body.appendChild(polSec);

      // Plain-language explanation
      var reasonSec = el("div", "col-section");
      var reasonP = el("p", "plain-reason");
      if (side.status === "insufficient" && m.shortfallZat > 0n) {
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
            "Профиль " + side.profile + " не передал ограничение, и план включил запрещённую запись " +
              idsLabel + " (" + formatAmount(planSummary.forbiddenSumZat, unit) + ")."
          )
        );
      } else if (side.status === "planned") {
        reasonP.appendChild(el("strong", null, "План допустим. "));
        reasonP.appendChild(
          document.createTextNode(
            "Запрещённых входов по отчёту C++-ядра не зафиксировано."
          )
        );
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
          if (isForb) row.id = "forbidden-note-" + note.id;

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
          "Сумма чистых балансов (= комиссия)",
          formatAmount(planSummary.feeZat, unit, { signed: true }) + (planSummary.netSumMatchesFee ? " \u2713" : " \u2260"),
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
      var baseSelected = Object.create(null);
      var candSelected = Object.create(null);
      if (report.baseline.status === "planned") {
        report.baseline.selected_ids.forEach(function (id) { baseSelected[id] = true; });
      }
      if (report.candidate.status === "planned") {
        report.candidate.selected_ids.forEach(function (id) { candSelected[id] = true; });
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

        var tdBase = el("td", baseSelected[note.id] ? "" : "text-muted", baseSelected[note.id] ? "Выбран" : "\u2014");
        tdBase.setAttribute("data-label", "Базовый (" + report.baseline.profile + ")");

        var tdCand = el("td");
        tdCand.setAttribute("data-label", "Кандидат (" + report.candidate.profile + ")");
        if (candSelected[note.id] && m.forbiddenBySide.candidate[note.id]) {
          var flag = el("span", "forbidden-flag");
          flag.appendChild(makeBanIcon());
          flag.appendChild(el("span", null, "Выбран (нарушение)"));
          tdCand.appendChild(flag);
        } else if (candSelected[note.id]) {
          tdCand.textContent = "Выбран";
        } else {
          tdCand.className = "text-muted";
          tdCand.textContent = "\u2014";
        }

        tr.appendChild(tdId);
        tr.appendChild(tdPool);
        tr.appendChild(tdAmount);
        tr.appendChild(tdRule);
        tr.appendChild(tdBase);
        tr.appendChild(tdCand);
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

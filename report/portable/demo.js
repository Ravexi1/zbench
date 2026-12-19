(() => {
  "use strict";
  const api = window.ZBenchReport;
  const byId = id => document.getElementById(id);
  const examples = JSON.parse(byId("recordings").textContent);
  const state = { tab: "hidden", phase: "before", reduced: true, unit: "zat", lang: "en" };
  const t = (en, ru) => state.lang === "en" ? en : ru;
  const fmt = n => n.toLocaleString(t("en-US", "ru-RU"));
  const pool = s => s[0].toUpperCase() + s.slice(1);
  const pools = list => list.map(pool).join(" + ") || "—";
  const current = () => state.tab === "local" ? imported : examples[state.tab];
  let imported = null;
  let adding = false;
  let readId = 0;

  function amount(zat) {
    if (zat == null) return "—";
    if (state.unit === "zat") return fmt(zat) + " zat";
    const exact = api.formatZatToZec(zat);
    return state.lang === "en" ? exact.replace(",", ".") : exact;
  }

  function el(tag, cls, ...children) {
    const out = document.createElement(tag);
    if (cls) out.className = cls;
    out.append(...children);
    return out;
  }

  function button(id, label, action, cls = "") {
    const b = el("button", cls, label);
    b.id = id;
    b.onclick = action;
    return b;
  }

  function choices(id, items, key, select, cls = "switch") {
    const group = el("div", cls);
    for (const [value, label] of items) {
      const b = button(id + "-" + value, label, () => {
        const same = state[key] === value;
        state[key] = value;
        if (!same && select) select();
        byId("error").hidden = true;
        render();
        byId(b.id)?.focus({preventScroll: true});
      });
      b.setAttribute("aria-pressed", String(state[key] === value));
      group.append(b);
    }
    return group;
  }

  function save(name, text) {
    if (!text) return;
    const url = URL.createObjectURL(new Blob([text], {type: "application/json"}));
    const link = el("a");
    link.download = name;
    link.href = url;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function status(verdict) {
    return el("span", "badge " + verdict, {
      pass: t("✓ Pass", "✓ Пройдено"),
      fail: t("× Fail", "× Нарушение"),
      incomplete: t("? Incomplete", "? Нет вывода")
    }[verdict]);
  }

  function metric(label, value, cls = "") {
    return el("div", "metric " + cls, el("span", "", label), el("strong", "", value));
  }

  function hero(doc, headline, explanation, meta) {
    const local = state.tab === "local";
    const right = el("div", "actions");
    if (current().after) {
      right.append(choices("phase", [
        ["before", local ? t("First file", "Файл 1") : t("Before fix", "До исправления")],
        ["after", local ? t("Second file", "Файл 2") : t("After fix", "После исправления")]
      ], "phase", null, "switch phases"));
    }
    if (local) {
      right.append(button("compare", t("+ Compare JSON", "+ Сравнить JSON"), () => pick(true)));
    }
    return el("div", "hero",
      el("div", "", el("div", "eyebrow", status(doc.verdict), el("span", "meta", meta)),
        el("h1", "", headline), el("p", "", explanation)), right);
  }

  function heading(doc, metrics) {
    const before = state.phase === "before";
    const fee = amount(doc.candidate.fee_zat);
    const permitted = amount(metrics.allowedTotalZat);
    const local = state.tab === "local";
    const mode = local ? t("Imported", "Загружен") + " · " + doc.mode :
      t("Recorded SDK", "Запись SDK") + " " + doc.candidate.sdk_version;
    const meta = mode + "  /  " + (state.tab === "zallet" || state.tab === "control" ?
      t("Zallet #755 model", "Модель Zallet #755") : doc.case.id);
    if (state.tab === "hidden") {
      return before ? hero(doc,
        t("Both plans work. One breaks the rule.", "Два плана платежа. Один нарушает правило."),
        t("The fee drops to " + fee + ", but the wallet selects Ironwood #4. The user allowed only Sapling.",
          "Комиссия снизилась до " + fee + ", но кошелёк выбрал Ironwood №4. Пользователь разрешил только Sapling."), meta)
        : hero(doc, t("The payment stays within the rule.", "Теперь платёж соблюдает правило."),
          t("The same request now uses Sapling #1 in both builds. No excluded input is spent.",
            "Оба варианта выбирают Sapling №1 для того же платежа. Запрещённых входов нет."), meta);
    }
    if (state.tab === "zallet") {
      return hero(doc, before
        ? t("The wallet should have refused.", "Кошелёк должен был отказать.")
        : t("Both builds correctly refuse.", "Оба варианта правильно отказали."),
      t("Only " + permitted + " is eligible. " + (before ? "The candidate adds Sapling #2 to cover the gap." : "The fixed caller preserves the source restriction."),
        "Доступно только " + permitted + ". " + (before ? "Новый вариант добавил Sapling №2, чтобы покрыть недостачу." : "Исправленный код сохранил ограничение источника.")), meta);
    }
    if (state.tab === "control") {
      return hero(doc, t("Both pools are allowed this time.", "Теперь разрешены оба пула."),
        t("Same notes, same amount. The user also permits Sapling, so the payment can proceed.",
          "Те же записи и сумма. Пользователь также разрешил Sapling, поэтому платёж проходит."), meta);
    }
    return hero(doc, t("Wallet comparison", "Сравнение кошельков"),
      t("The verdict comes from your file. The viewer checks the report format and never runs an adapter.",
        "Вердикт взят из файла. Просмотрщик проверяет формат отчёта и не запускает адаптер."), meta);
  }

  function item(label, value) {
    return el("div", "line", el("span", "", label), el("strong", "", value));
  }

  function side(doc, m, key) {
    const r = doc[key];
    const summary = m[key + "Plan"];
    const findings = m.findingsBySide[key];
    const verdict = doc.analysis?.[key]?.verdict;
    const bad = summary && summary.forbiddenIds.length > 0;
    const title = key === "baseline" ? t("Baseline", "Исходная версия") : t("Candidate", "Новая версия");
    const corner = ["fail", "pass", "incomplete"].includes(verdict) ? status(verdict) : el("span", "meta", r.status);
    const style = bad || verdict === "fail" ? "bad" : verdict === "incomplete" || !["planned", "insufficient"].includes(r.status) ? "unknown" : "";
    const card = el("article", style,
      el("div", "card-title", el("h2", "", title), corner));
    const plan = {planned: t("Planned", "План готов"), insufficient: t("Refused", "Отказ"),
      error: t("Error", "Ошибка"), unsupported: t("Unsupported", "Не поддержано")};
    const sub = summary ? summary.selectedNotes.map(n => pool(n.pool) + " #" + n.id).join("  +  ") :
      r.status === "insufficient" ? t("Insufficient funds", "Недостаточно средств") : r.reason;
    card.append(el("div", "selection", el("strong", "", sub), el("span", "", plan[r.status])),
      item(t("Pools sent to SDK", "Пулы для SDK"), pools(r.effective_allowed || [])));
    if (summary) {
      card.append(item(t("Selected value", "Сумма входов"), amount(summary.selectedSumZat)),
        item(t("Payment fee", "Комиссия"), amount(summary.feeZat)),
        item(t("Change", "Сдача"), amount(summary.changeSumZat)));
    } else if (r.status === "insufficient") {
      card.append(item(t("Available", "Доступно"), amount(r.available_zat)),
        item(t("Required with fee", "Нужно с комиссией"), amount(r.required_zat)),
        item(t("Inputs selected", "Выбрано записей"), "0"));
    }
    const label = state.tab === "local" ? [r.source, r.sdk_version, r.profile].filter(Boolean).join(" · ") :
      state.tab === "control" ? t("Both pools enabled", "Оба пула разрешены") :
      key === "candidate" && state.phase === "before" ? t("Simulated policy loss", "Имитация потери настройки") : t("Policy preserved", "Настройка сохранена");
    card.append(el("div", "trail", label, el("span", "", findings.map(f => f.code).join(" · "))));
    return card;
  }

  function table(headers, rows) {
    const line = (values, tag) => el("tr", "", ...values.map((value, i) => {
      const cell = el(tag, "", value);
      if (tag === "td") cell.dataset.label = headers[i];
      return cell;
    }));
    return el("div", "scroll", el("table", "",
      el("thead", "", line(headers, "th")), el("tbody", "", ...rows.map(r => line(r, "td")))));
  }

  function ledger(doc, m) {
    const original = state.tab === "local" ? current()[state.phase] : current().before;
    const toolbar = el("div", "actions");
    if (original.reduction) {
      toolbar.append(choices("size", [
        [false, t("Original", "Исходный") + " · " + original.case.notes.length],
        [true, t("Reduced", "Сокращённый") + " · " + original.reduction.case.notes.length]
      ], "reduced"));
      if (api.canExportReduction(original).allowed) {
        toolbar.append(button("small", "↓  small.json", () => save("small.json", api.serializeSmallCase(original)), "dark"));
      }
    }
    const row = note => {
      const permitted = !!m.allowedSet[note.pool];
      function result(key) {
        if (doc[key].status !== "planned" || !doc[key].selected_ids.includes(note.id)) return "—";
        return el("span", permitted ? "ok" : "warn", permitted ? t("✓ Selected", "✓ Выбрана") : t("× Forbidden", "× Запрещена"));
      }
      return ["#" + note.id, pool(note.pool), amount(note.zat),
        permitted ? t("Allowed", "Разрешена") : t("Excluded", "Исключена"),
        result("baseline"), result("candidate")];
    };
    const box = el("section", "ledger",
      el("div", "section-title", el("h2", "", t("Input notes", "Входные записи")), toolbar),
      table(["ID", t("Pool", "Пул"), t("Value", "Сумма"), t("User rule", "Правило"),
        t("Baseline", "Исходная"), t("Candidate", "Новая")], doc.case.notes.map(row)));
    if (original.reduction) {
      const r = original.reduction;
      box.append(el("p", "caption", t("Reduction", "Сокращение") + " · " +
        original.case.notes.length + " → " + r.case.notes.length + "  /  " +
        r.attempts + t(" attempts", " попыток") + "  /  " + r.stop));
    }
    return box;
  }

  function report(entry) {
    const original = entry[state.phase];
    let doc = original;
    if (state.reduced) {
      const replay = state.phase === "before" ? entry.replay : entry.fixedReplay;
      doc = replay || api.selectReportView(original, "reduced");
    }
    const m = api.deriveDisplayMetrics(doc);
    const summary = el("div", "metrics",
      metric(t("Allowed pools", "Разрешённые пулы"), pools(doc.case.allowed)),
      metric(t("Eligible funds", "Доступно по правилу"), amount(m.allowedTotalZat)),
      metric(t("Payment to ", "Платёж в ") + pool(doc.case.payment.to_pool), amount(doc.case.payment.zat)),
      metric(t("Excluded inputs used", "Запрещённых входов"), amount(m.forbiddenTotalZat),
        m.forbiddenNotes.length ? "warn" : "ok"));
    const nodes = [heading(doc, m), summary,
      el("div", "pair", side(doc, m, "baseline"), side(doc, m, "candidate")), ledger(doc, m)];
    if (state.tab === "local" && doc.findings.length) {
      const list = el("details", "", el("summary", "", t("Findings", "Замечания") + " · " + doc.findings.length));
      for (const f of doc.findings) list.append(el("p", "", f.side + " / " + f.code + " · " + f.message));
      nodes.push(list);
    }
    return nodes;
  }

  function batch(doc) {
    const saved = state.tab === "batch";
    const tested = fmt(doc.tested);
    const info = t("Seed ", "Сид ") + doc.seed + "  /  " + doc.threads + t(" threads", " потоков");
    const header = hero(doc, fmt(doc.policy_violations) + t(" violations in ", " нарушений из ") +
      tested + t(" checks", " проверок"), saved
      ? t("The two runs use identical SDK builds. Only the candidate’s policy setting changes.",
          "Оба прогона используют одинаковые сборки SDK. Меняется только настройка нового варианта.")
      : t("Imported synthetic-v1 summary. Counts come from your file.", "Сводка synthetic-v1 из вашего файла."),
    (saved ? t("Recorded", "Запись") : t("Imported", "Загружено")) + "  /  " + info);
    const rows = [header, el("div", "metrics",
      metric(t("Passed", "Пройдено"), fmt(doc.passed), "ok"),
      metric(t("Failed", "С ошибкой"), fmt(doc.failed), doc.failed ? "warn" : ""),
      metric(t("Incomplete", "Без вывода"), fmt(doc.incomplete)),
      metric(t("Verified replays", "Подтверждено повтором"), fmt(doc.verified_replays)))];
    const data = saved ? [current().before, current().after] : [doc];
    const chart = el("article", "chart", el("h2", "", t("New regressions", "Новые нарушения")));
    for (const d of data) {
      const meter = el("meter", "", fmt(d.new_regressions));
      meter.max = d.tested;
      meter.value = d.new_regressions;
      meter.setAttribute("aria-label", d.candidate);
      chart.append(el("div", "bar-row", el("code", "", d.candidate), meter, el("strong", "",
        fmt(d.new_regressions) + " / " + fmt(d.tested))));
    }
    rows.push(chart, el("section", "ledger", el("div", "section-title", el("h2", "",
      t("Scenario families", "Группы сценариев"))), table([t("Family", "Группа"), t("Checked", "Проверено")],
        Object.entries(doc.families).map(([name, n]) => [name, fmt(n)]))));
    return rows;
  }

  function validate(doc) {
    const kind = api.detectDocumentKind(doc);
    if (kind === "fuzz-summary") return !api.validateFuzzSummaryShape(doc);
    return kind === "report" && !api.validateReportShape(doc);
  }

  function sameInput(first, second) {
    if (api.detectDocumentKind(first) !== api.detectDocumentKind(second)) return false;
    if (first.generator) return ["generator", "seed", "start", "requested", "tested"].every(k => first[k] === second[k]);
    // The wire order of notes matters to the SDK. JSON object key order does not.
    const signature = ({case: c}) => JSON.stringify([c.id, c.context, c.allowed.slice().sort(),
      c.payment.to_pool, c.payment.zat, c.notes.map(n => [n.id, n.pool, n.zat])]);
    return first.mode === second.mode && signature(first) === signature(second);
  }

  function pick(compare) {
    adding = compare;
    byId("file").click();
  }

  byId("open").onclick = () => pick(false);
  byId("file").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const task = ++readId;
    const compare = adding;
    adding = false;
    const invalid = t("Choose a valid v1 report or fuzz summary up to 4 MiB.",
      "Выберите корректный отчёт v1 или сводку fuzz до 4 МиБ.");
    try {
      if (file.size > 4 * 1024 * 1024) throw Error();
      const doc = JSON.parse(await file.text());
      if (task !== readId) return;
      if (!validate(doc)) throw Error();
      if (compare && !sameInput(imported.before, doc)) {
        showError(t("The inputs or report modes differ. Choose the same case and note order, or the same fuzz range.",
          "Не совпадают входы или режимы. Нужен тот же пример с тем же порядком записей или тот же диапазон fuzz."));
        return;
      }
      imported = compare ? {before: imported.before, after: doc} : {before: doc};
      Object.assign(state, {tab: "local", reduced: false, phase: compare ? "after" : "before"});
      byId("error").hidden = true;
      render();
    } catch {
      if (task === readId) showError(invalid);
    }
  };

  function showError(message) {
    byId("error").textContent = message;
    byId("error").hidden = false;
  }

  function render() {
    const entry = current();
    const doc = entry[state.phase];
    const isBatch = !!doc.generator;
    document.documentElement.lang = state.lang;
    byId("product").textContent = t("Zcash spend policy", "Правила трат Zcash");
    byId("offline").textContent = t("Offline", "Офлайн");
    byId("open").textContent = t("Open JSON", "Открыть JSON");
    byId("language").replaceChildren(choices("lang", [["en", "EN"], ["ru", "RU"]], "lang"));
    const tabs = [["hidden", t("Hidden input", "Скрытый вход")], ["zallet", "Zallet #755"],
      ["control", t("Positive control", "Контроль")], ["batch", fmt(examples.batch.before.tested) + t(" checks", " проверок")]];
    if (imported) tabs.push(["local", t("Your files", "Ваши файлы")]);
    byId("tabs").replaceChildren(choices("tab", tabs, "tab", () => {
      readId++;
      state.phase = "before";
      state.reduced = state.tab === "hidden";
    }, "tabs"));
    if (!isBatch) byId("tabs").append(choices("unit", [["zat", "zat"], ["ZEC", "ZEC"]], "unit"));
    byId("board").replaceChildren(...(isBatch ? batch(doc) : report(entry)));
    const note = [];
    if (state.tab === "zallet" || state.tab === "control") {
      note.push(t("A two-pool model of Zallet #755 and fix #756. No historical wallet binaries are run.",
        "Модель Zallet #755 и исправления #756 для двух пулов. Старые версии кошелька не запускались."));
    }
    note.push(state.tab === "local" ?
      t("Files stay in this tab. Reload to clear them.", "Файлы остаются во вкладке. Перезагрузка очистит их.") :
      t("Recorded SDK plans on synthetic notes. The caller change is simulated. No funds moved.",
        "Сохранённые планы SDK на вымышленных записях. Потеря настройки смоделирована. Переводов не было."));
    if (!isBatch) note.push(t("The viewer does not independently verify fees.", "Просмотрщик не проверяет комиссию независимо."));
    byId("note").replaceChildren(el("p", "", note.join(" ")),
      button("download", isBatch ? "↓  summary.json" : "↓  report.json", () => {
        const selected = state.reduced && entry.replay ? (state.phase === "before" ? entry.replay : entry.fixedReplay) : doc;
        save(isBatch ? "summary.json" : "report.json", JSON.stringify(selected, null, 2) + "\n");
      }));
  }

  render();
})();

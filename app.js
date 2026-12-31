(function () {
  "use strict";

  var SHEET_ID = "1ShHyseBI4PANomqr2oaHipg-GZYTsfbM4gBuggFmeZ4";
  var CAMPAIGN_SHEET_GID = "1396541044";
  var DATA_CACHE = "ujump-data-v1";
  var CALLBACK = "__ujumpGviz";
  var POLL_MS = 18000;
  var UPDATE_MS = 60000;
  var SHELL_VERSION = "ujump-shell-v42";
  var ATTACH_MAX_BYTES = 50 * 1024 * 1024;
  var ATTACH_ACCEPT = "image/*,application/pdf,video/*";
  var logic = window.UjumpLogic;

  var state = {
    filter: "ativas",
    query: "",
    expanded: Object.create(null),
    drafts: Object.create(null),
    model: null,
    offline: false,
    loading: false,
    savingId: "",
    signature: "",
    syncedAt: 0,
    chipScroll: 0,
    revealChip: false,
    updateReady: false,
    notice: "",
    noticeTone: "",
    push: "off",
    pushHint: "",
    pushEndpoint: "",
    urgency: "",
    listTail: "",
    campaignChart: "vendas",
    campaignDay: -1,
    calendarUndated: false,
    calendarScroll: "",
    activity: "",
    view: "",
    detailId: "",
    session: null,
    pendingLink: "",
    people: [],
    peopleReady: false,
    peopleLoading: false,
    loginName: "",
    loginPin: "",
    zeMessages: [],
    zePrimed: false,
    zeBusy: false,
  };

  var els = {};
  var inflight = null;
  var queued = null;
  var pollTimer = null;
  var updateTimer = null;
  var swRegistration = null;
  var ptrStart = null;
  var ptrDistance = 0;

  function $(id) {
    return document.getElementById(id);
  }

  function sheetUrl(name, options) {
    var url =
      "https://docs.google.com/spreadsheets/d/" +
      SHEET_ID +
      "/gviz/tq?tqx=" +
      encodeURIComponent("out:json;responseHandler:" + CALLBACK);
    if (name) url += "&sheet=" + encodeURIComponent(name);
    if (options && options.headers != null) url += "&headers=" + options.headers;
    url += "&t=" + Date.now();
    return url;
  }

  function tellWorker(message) {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(message);
    }
  }

  function loadSheet(name, options) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var script = document.createElement("script");
      var timer = setTimeout(function () {
        finish(new Error("A planilha demorou para responder."));
      }, 20000);

      function finish(error, table) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        script.onload = null;
        script.onerror = null;
        if (script.parentNode) script.parentNode.removeChild(script);
        try {
          delete window[CALLBACK];
        } catch (e) {
          window[CALLBACK] = undefined;
        }
        if (error) {
          tellWorker({ type: "discard-sheet", sheet: name || "" });
          reject(error);
        } else {
          tellWorker({ type: "commit-sheet", sheet: name || "" });
          resolve(table);
        }
      }

      window[CALLBACK] = function (payload) {
        if (!payload || payload.status !== "ok" || !payload.table) {
          finish(new Error("A planilha não retornou dados."));
          return;
        }
        finish(null, payload.table);
      };

      script.async = true;
      script.onerror = function () {
        finish(new Error("Sem conexão com a planilha."));
      };
      script.src = sheetUrl(name, options);
      document.head.appendChild(script);
    });
  }

  // Lê a aba Campanhas pela exportação CSV, que preserva números gravados como texto.
  // O gviz tipa Investimento, Cliques etc. como número e devolve vazio nessas células.
  function loadCampaignCsv() {
    if (typeof fetch !== "function") return Promise.reject(new Error("fetch indisponível"));
    var url =
      "https://docs.google.com/spreadsheets/d/" +
      SHEET_ID +
      "/export?format=csv&gid=" +
      CAMPAIGN_SHEET_GID +
      "&t=" +
      Date.now();
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, 20000);
    return fetch(url, { cache: "no-store", signal: controller ? controller.signal : undefined })
      .then(function (response) {
        if (!response.ok) throw new Error("A planilha não retornou as campanhas.");
        return response.text();
      })
      .then(function (text) {
        var table = logic.campaignTableFromCsv(text);
        if (!table) throw new Error("A aba Campanhas veio em formato inesperado.");
        return table;
      })
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function modelKey() {
    return new URL("offline-model.json", window.location.href).href;
  }

  function persistModel(model) {
    var json = JSON.stringify(model);
    try {
      localStorage.setItem("ujump-model", json);
    } catch (e) {
      /* armazenamento cheio ou bloqueado */
    }
    tellWorker({ type: "store-model", model: model });
    if (!("caches" in window)) return Promise.resolve();
    return caches.open(DATA_CACHE).then(function (cache) {
      return cache.put(
        modelKey(),
        new Response(json, { headers: { "Content-Type": "application/json" } })
      );
    }).catch(function () {
      return undefined;
    });
  }

  function readModel() {
    var fromCache = ("caches" in window)
      ? caches.open(DATA_CACHE).then(function (cache) {
          return cache.match(modelKey());
        }).then(function (response) {
          return response ? response.json() : null;
        }).catch(function () {
          return null;
        })
      : Promise.resolve(null);

    return fromCache.then(function (model) {
      if (model && model.items) return model;
      try {
        var raw = localStorage.getItem("ujump-model");
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    });
  }

  function prepareModel(model) {
    var items = logic.reclassify(model.items || [], logic.saoPauloToday());
    return {
      items: items,
      summary: model.summary || {},
      requests: model.requests || [],
      requestsReady: !!model.requestsReady,
      doneLog: model.doneLog || [],
      payments: model.payments || [],
      paymentsReady: !!model.paymentsReady,
      log: model.log || [],
      logReady: !!model.logReady,
      campaigns: model.campaigns || [],
      campaignsReady: !!model.campaignsReady,
      campaignsUpdated: model.campaignsUpdated || "",
      creatives: model.creatives || [],
      creativesReady: !!model.creativesReady,
      creditRate: model.creditRate != null ? model.creditRate : (model.summary && model.summary.creditRate != null ? model.summary.creditRate : null),
      updated: model.updated || (model.summary && model.summary.updated) || "",
      savedAt: model.savedAt || null,
      headerFound: model.headerFound !== false,
    };
  }

  function buildModel(summaryTable, demandTable) {
    var summary = summaryTable ? logic.parseSummary(summaryTable) : {};
    var parsed = logic.parseDemands(demandTable);
    if (!parsed.headerFound) {
      var error = new Error("Não encontrei as colunas da aba Acompanhamento.");
      error.code = "format";
      throw error;
    }
    return {
      items: parsed.items,
      requests: parsed.requests || [],
      requestsReady: !!parsed.requestsReady,
      doneLog: parsed.doneLog || [],
      summary: summary,
      updated: summary.updated || parsed.updated || "",
      savedAt: new Date().toISOString(),
      headerFound: true,
    };
  }

  function withRequests(model, requestTable) {
    var parsed = logic.parseRequests(requestTable);
    model.requests = parsed.items;
    model.requestsReady = parsed.headerFound;
    return model;
  }

  function withDoneLog(model, table) {
    var parsed = logic.parseRealizadas(table);
    model.doneLog = parsed.items;
    return model;
  }

  function withPayments(model, table) {
    var parsed = table ? logic.parsePayments(table) : { items: [], headerFound: false, rate: null };
    model.payments = parsed.headerFound ? parsed.items : [];
    model.paymentsReady = parsed.headerFound;
    if (parsed.rate != null) model.creditRate = parsed.rate;
    else if (model.summary && model.summary.creditRate != null) model.creditRate = model.summary.creditRate;
    return model;
  }

  async function fetchModel() {
    var summaryTable = null;
    try {
      summaryTable = await loadSheet("Resumo");
    } catch (e) {
      try {
        summaryTable = await loadSheet("");
      } catch (again) {
        summaryTable = null;
      }
    }
    var demandTable = await loadSheet("Acompanhamento");
    var requestTable = null;
    try {
      requestTable = await loadSheet("Solicitações");
    } catch (e) {
      requestTable = null;
    }
    var doneTable = null;
    try {
      doneTable = await loadSheet("Realizadas");
    } catch (e) {
      doneTable = null;
    }
    var paymentTable = null;
    try {
      paymentTable = await loadSheet("Pagamentos");
    } catch (e) {
      paymentTable = null;
    }
    var logTable = null;
    try {
      logTable = await loadSheet("Log", { headers: 0 });
    } catch (e) {
      logTable = null;
    }
    var campaignTable = null;
    try {
      campaignTable = await loadCampaignCsv();
    } catch (e) {
      campaignTable = null;
    }
    if (!campaignTable) {
      try {
        campaignTable = await loadSheet("Campanhas");
      } catch (e) {
        campaignTable = null;
      }
    }
    var creativeTable = null;
    try {
      creativeTable = await loadSheet("Criativos");
    } catch (e) {
      creativeTable = null;
    }
    return withCreatives(withCampaigns(withLog(withPayments(withDoneLog(withRequests(buildModel(summaryTable, demandTable), requestTable), doneTable), paymentTable), logTable), campaignTable), creativeTable);
  }

  function withCampaigns(model, table) {
    var parsed = table ? logic.parseCampaigns(table) : { items: [], headerFound: false, updated: "" };
    model.campaigns = parsed.headerFound ? parsed.items : [];
    model.campaignsReady = parsed.headerFound;
    model.campaignsUpdated = parsed.updated || "";
    return model;
  }

  function withCreatives(model, table) {
    var parsed = table ? logic.parseCreatives(table) : { items: [], headerFound: false };
    model.creatives = parsed.headerFound ? parsed.items : [];
    model.creativesReady = parsed.headerFound;
    return model;
  }

  function withLog(model, table) {
    var parsed = table ? logic.parseLog(table) : { items: [], headerFound: false };
    model.log = parsed.headerFound ? parsed.items : [];
    model.logReady = parsed.headerFound;
    return model;
  }

  function canPing() {
    if (navigator.onLine === false) return Promise.resolve(false);
    return fetch(sheetUrl("Resumo"), { mode: "no-cors", cache: "no-store" })
      .then(function (response) {
        return response.type === "opaque" || response.ok;
      })
      .catch(function () { return false; });
  }

  function setLoading(loading) {
    state.loading = loading;
    var button = els.refresh;
    button.disabled = loading;
    button.setAttribute("aria-busy", loading ? "true" : "false");
    button.setAttribute("aria-label", loading ? "Atualizando" : "Atualizar");
    button.classList.toggle("is-loading", loading);
  }

  function modelSignature(model) {
    function itemBits(item) {
      var due = item.due || {};
      return [item.id, item.title, item.status, item.dueRaw, item.next, item.registered, item.closed, due.kind, due.label];
    }
    return JSON.stringify({
      items: (model.items || []).map(itemBits),
      requests: model.requests || [],
      done: model.doneLog || [],
      payments: model.payments || [],
      log: model.log || [],
      campaigns: model.campaigns || [],
      creatives: model.creatives || [],
      summary: model.summary || {},
      creditRate: model.creditRate,
      offline: !!state.offline,
    });
  }

  function rememberChipScroll() {
    var bar = document.querySelector(".chips");
    if (bar) state.chipScroll = bar.scrollLeft;
  }

  async function doRefresh(options) {
    var quiet = !!(options && options.quiet && state.model);
    var scrollY = window.scrollY;
    rememberChipScroll();
    if (!quiet) setLoading(true);
    try {
      var model = await fetchModel();
      var prepared = prepareModel(model);
      state.offline = false;
      var nextSig = modelSignature(prepared);
      var changed = nextSig !== state.signature;
      state.model = prepared;
      state.signature = nextSig;
      state.syncedAt = Date.now();
      await persistModel(model);
      if (changed) {
        render();
        if (quiet) window.scrollTo(0, scrollY);
      }
      paintSyncLabel();
      primeZe();
      if (!quiet) announce("Demandas atualizadas.");
    } catch (error) {
      var cached = await readModel();
      if (!state.model && cached && cached.items) {
        state.model = prepareModel(cached);
        state.offline = true;
        state.signature = modelSignature(state.model);
        render();
        announce("Sem conexão. Mostrando a última leitura salva.");
      } else if (!state.model) {
        renderFatal(error);
        announce("Não foi possível ler a planilha.");
      } else if (!state.offline) {
        state.offline = true;
        state.signature = modelSignature(state.model);
        render();
        if (quiet) window.scrollTo(0, scrollY);
      }
      paintSyncLabel();
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  function requestRefresh(options) {
    if (!state.session) {
      clearTimeout(pollTimer);
      pollTimer = null;
      return Promise.resolve();
    }
    schedulePoll();
    if (inflight) {
      queued = options || queued || { quiet: true };
      return inflight;
    }
    inflight = doRefresh(options || {}).finally(function () {
      inflight = null;
      if (queued) {
        var next = queued;
        queued = null;
        requestRefresh(next);
      }
    });
    return inflight;
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = null;
    if (document.hidden) return;
    pollTimer = setTimeout(function () {
      pollTimer = null;
      if (document.hidden) return;
      requestRefresh({ quiet: true });
    }, POLL_MS);
  }

  function syncLabel() {
    if (state.offline) return "Sem conexão";
    if (!state.syncedAt) return "Lendo a planilha";
    var seconds = Math.max(0, Math.round((Date.now() - state.syncedAt) / 1000));
    if (seconds < 5) return "Atualizado agora";
    if (seconds < 60) return "Atualizado há " + seconds + " s";
    var minutes = Math.round(seconds / 60);
    if (minutes < 60) return minutes === 1 ? "Atualizado há 1 min" : "Atualizado há " + minutes + " min";
    var hours = Math.floor(minutes / 60);
    return hours === 1 ? "Atualizado há 1 h" : "Atualizado há " + hours + " h";
  }

  function paintSyncLabel() {
    if (!els || !els.updated) return;
    var text = syncLabel();
    if (state.filter === "campanhas" || state.filter === "calendario") {
      els.updated.hidden = true;
      var note = document.getElementById("resumo-sync");
      if (note && note.textContent !== text) note.textContent = text;
      return;
    }
    var compact = state.filter === "ativas" && state.listTail;
    els.updated.hidden = !!compact;
    if (compact) {
      var line = text + " · " + state.listTail;
      if (els.resultMeta && els.resultMeta.textContent !== line) els.resultMeta.textContent = line;
    } else if (els.updated.textContent !== text) {
      els.updated.textContent = text;
    }
    var note = document.getElementById("resumo-sync");
    if (note && note.textContent !== text) note.textContent = text;
  }

  function formatSavedAt(iso) {
    if (!iso) return null;
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    var dateText = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
    }).format(date);
    var timeText = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
    return { dateText: dateText, timeText: timeText };
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function statusTone(status) {
    var text = logic.fold(status);
    if (logic.isClosed(status)) return "done";
    if (text.indexOf("andamento") !== -1 || text.indexOf("progress") !== -1 || text.indexOf("revis") !== -1) {
      return "progress";
    }
    if (text.indexOf("fazer") !== -1 || text.indexOf("pend") !== -1 || text.indexOf("aberto") !== -1) {
      return "todo";
    }
    if (text.indexOf("paus") !== -1 || text.indexOf("aguard") !== -1 || text.indexOf("bloque") !== -1) {
      return "wait";
    }
    return "neutral";
  }

  function emptyState(title, text) {
    var box = el("div", "empty");
    var icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 48 48");
    icon.setAttribute("width", "48");
    icon.setAttribute("height", "48");
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = '<rect x="8" y="10" width="32" height="28" rx="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 22h16M16 28h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
    box.appendChild(icon);
    box.appendChild(el("p", "empty-title", title));
    if (text) box.appendChild(el("p", "", text));
    return box;
  }

  function iconRow(path) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = path;
    return svg;
  }

  function renderResumo() {
    var summary = state.model.summary || {};
    var totals = logic.counts(state.model.items || []);
    var pending = Number(summary.pending || totals.active);
    var done = totals.closed;
    var all = totals.all || pending + done;
    els.searchWrap.hidden = true;
    els.hint.hidden = true;
    els.resultMeta.hidden = true;
    els.list.replaceChildren();
    var head = el("header", "profile");
    head.appendChild(el("div", "mark", "U"));
    head.appendChild(el("p", "profile-name", "Demandas"));
    head.appendChild(el("p", "profile-sub", "Grupo Zetta"));
    head.appendChild(el("p", "profile-sync", syncLabel()));
    head.lastChild.id = "resumo-sync";
    var banner = el("article", "verify");
    var check = el("div", "verify-check");
    check.appendChild(iconRow('<path d="m8 12.5 2.5 2.5L16 9.5"/>'));
    var copy = el("div", "");
    copy.appendChild(el("strong", "", done + " de " + all + " concluídas"));
    copy.appendChild(el("span", "", summary.updated ? "Atualizado em " + summary.updated : "Lista de acompanhamento"));
    banner.appendChild(check);
    banner.appendChild(copy);
    var rows = el("div", "rows");
    function row(svg, label, value) {
      if (value == null || value === "") return;
      var line = el("div", "row");
      line.appendChild(iconRow(svg));
      line.appendChild(el("span", "", label));
      line.appendChild(el("b", "", String(value)));
      rows.appendChild(line);
    }
    row('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2 2"/>', "Pendências", summary.pending || totals.active);
    row('<path d="m8 12.5 2.5 2.5L16 9.5"/>', "Concluídas", totals.closed);
    row('<path d="M12 3v18M7 8h7a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h8"/>', "Créditos", summary.credits);
    row('<rect x="4" y="6" width="16" height="12" rx="2"/>', "Franquia", summary.franchise);
    row('<path d="M4 7h16M4 12h16M4 17h10"/>', "Consolidadas", summary.changes);
    row('<path d="M12 8v8M8 12h8"/>', "Correções", summary.fixes);
    rows.appendChild(sessionRow());
    rows.appendChild(notificationRow());
    rows.appendChild(tourReplayRow());
    els.list.appendChild(head);
    els.list.appendChild(banner);
    els.list.appendChild(rows);
    els.live.textContent = done + " de " + all + " concluídas";
  }

  function currentCreditRate() {
    if (state.model && state.model.creditRate != null) return state.model.creditRate;
    return logic.CREDIT_BRL;
  }

  function isApprover() {
    return !!(state.session && state.session.name && state.session.role === "aprovador");
  }

  function savedValue(stateKey, storageKey) {
    if (state[stateKey] != null) return state[stateKey];
    var stored = "";
    try { stored = localStorage.getItem(storageKey) || ""; } catch (e) { stored = ""; }
    state[stateKey] = stored;
    return stored;
  }

  function rememberValue(stateKey, storageKey, value) {
    state[stateKey] = value;
    try { localStorage.setItem(storageKey, value); } catch (e) { /* ignore */ }
  }

  function financeMonthChoice(months) {
    var stored = savedValue("financeMonth", "ujump-finance-month");
    if (stored === "todos") return "todos";
    if (stored && months.indexOf(stored) !== -1) return stored;
    var current = logic.currentMonthLabel();
    if (months.indexOf(current) !== -1) return current;
    return months.length ? months[months.length - 1] : "todos";
  }

  function demandMonthChoice(months) {
    var stored = savedValue("demandMonth", "ujump-demand-month");
    if (stored === "todos") return "todos";
    if (stored && months.indexOf(stored) !== -1) return stored;
    var current = logic.currentMonthLabel();
    if (months.indexOf(current) !== -1) return current;
    return months.length ? months[months.length - 1] : "todos";
  }

  function systemChoice() {
    var stored = savedValue("systemFilter", "ujump-system-filter");
    var allowed = ["todos", "Sem sistema"].concat(logic.SYSTEMS);
    if (stored && allowed.indexOf(stored) !== -1) return stored;
    return "todos";
  }

  var MONTH_SHORT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

  function shortMonth(label) {
    var match = /^(\d{2})\/(\d{4})$/.exec(label || "");
    if (!match) return label || "";
    var index = Number(match[1]) - 1;
    if (index < 0 || index > 11) return label;
    return MONTH_SHORT[index] + "/" + match[2];
  }

  function defaultMonth(months) {
    var current = logic.currentMonthLabel();
    if (months.indexOf(current) !== -1) return current;
    return months.length ? months[months.length - 1] : "todos";
  }

  function monthSelectOptions(months) {
    return [{ id: "todos", label: "Todos os meses" }].concat(months.map(function (label) {
      return { id: label, label: shortMonth(label) };
    }));
  }

  function systemSelectOptions() {
    return [{ id: "todos", label: "Todos sistemas" }].concat(logic.SYSTEMS.map(function (name) {
      return { id: name, label: name };
    })).concat([{ id: "Sem sistema", label: "Sem sistema" }]);
  }

  function prazoOptions() {
    return [
      { id: "", label: "Todos prazos" },
      { id: "overdue", label: "Atrasadas" },
      { id: "today", label: "Hoje" },
      { id: "tomorrow", label: "Amanhã" },
      { id: "soon", label: "Semana" },
      { id: "confirm", label: "Sem prazo" },
    ];
  }

  function filterSelect(aria, options, selected, active, onPick) {
    var wrap = document.createElement("label");
    wrap.className = "filter-select" + (active ? " is-on" : "");
    var select = document.createElement("select");
    select.setAttribute("aria-label", aria);
    options.forEach(function (option) {
      var node = document.createElement("option");
      node.value = option.id;
      node.textContent = option.label;
      if (option.id === selected) node.selected = true;
      select.appendChild(node);
    });
    select.addEventListener("change", function () { onPick(select.value); });
    wrap.appendChild(select);
    return wrap;
  }

  function filterBar(selects, prazo, showClear, onClear) {
    var bar = el("div", "filter-bar" + (prazo ? " has-prazo" : "") + (showClear ? " has-clear" : ""));
    selects.forEach(function (node) { bar.appendChild(node); });
    if (showClear) {
      var clear = document.createElement("button");
      clear.type = "button";
      clear.className = "filter-clear";
      clear.textContent = prazo ? "Limpar" : "Limpar filtros";
      clear.setAttribute("aria-label", "Limpar filtros");
      clear.addEventListener("click", onClear);
      bar.appendChild(clear);
    }
    return bar;
  }

  function monthsOf(items) {
    return logic.financeMonths((items || []).map(function (item) {
      var label = logic.listMonth(item);
      return { date: label ? "01/" + label : "" };
    }), []);
  }

  function rememberFinanceMonth(value) {
    state.financeMonth = value;
    try { localStorage.setItem("ujump-finance-month", value); } catch (e) { /* ignore */ }
  }

  function renderFinanceiro() {
    state.listTail = "";
    if (els.updated) els.updated.hidden = false;
    if (els.resultMeta) els.resultMeta.classList.remove("is-compact");
    var done = state.model.doneLog || [];
    var payments = state.model.payments || [];
    var months = [];
    var month = "todos";
    var books = null;
    var money = logic.formatBRL;
    els.searchWrap.hidden = true;
    els.hint.hidden = true;
    els.resultMeta.hidden = true;
    var system = systemChoice();
    var linked = done.map(function (item) {
      var copy = {};
      for (var key in item) copy[key] = item[key];
      if (!copy.system) {
        var source = (state.model.items || []).filter(function (demand) { return demand.id === item.id; })[0];
        copy.system = source ? source.system : "";
      }
      return copy;
    });
    if (system !== "todos") {
      linked = linked.filter(function (item) { return logic.matchesSystem(item, system); });
      payments = [];
    }
    months = logic.financeMonths(linked, payments);
    month = financeMonthChoice(months);
    books = logic.financeForMonth(linked, payments, currentCreditRate(), month);
    var monthTitle = month === "todos" ? "" : month;
    var monthCustom = month !== defaultMonth(months);
    var systemCustom = system !== "todos";
    els.list.replaceChildren();
    els.list.appendChild(filterBar([
      filterSelect("Mês", monthSelectOptions(months), month, monthCustom, function (value) {
        rememberFinanceMonth(value);
        renderFinanceiro();
      }),
      filterSelect("Sistema", systemSelectOptions(), system, systemCustom, function (value) {
        rememberValue("systemFilter", "ujump-system-filter", value);
        renderFinanceiro();
      }),
    ], false, monthCustom || systemCustom, function () {
      rememberFinanceMonth("");
      rememberValue("systemFilter", "ujump-system-filter", "todos");
      renderFinanceiro();
    }));
    if (system !== "todos") {
      els.list.appendChild(el("p", "finance-note", "Pagamentos não têm sistema. Eles aparecem só quando o filtro de sistema está em Todos sistemas."));
    }
    var hero = el("article", "card");
    hero.id = "finance-hero";
    var heroBody = el("div", "card-main");
    heroBody.appendChild(el("p", "field-label", monthTitle ? "Saldo de " + monthTitle : "Saldo a receber"));
    heroBody.appendChild(el("p", "finance-total", money(books.balance)));
    heroBody.appendChild(el("p", "meta", books.credits + (books.credits === 1 ? " crédito" : " créditos") + " × " + money(books.rate)));
    function stat(label, value) {
      var line = el("div", "stat-line");
      line.appendChild(el("span", "", label));
      line.appendChild(el("b", "", value));
      heroBody.appendChild(line);
    }
    stat("Demandas realizadas", String(books.demands));
    stat("Créditos", String(books.credits));
    stat("Valor total", money(books.due));
    stat("Total pago", money(books.paid));
    stat("Saldo a receber", money(books.balance));
    stat("Sem crédito definido", String(books.missing.length));
    hero.appendChild(heroBody);
    els.list.appendChild(hero);

    var pay = document.createElement("button");
    pay.type = "button";
    pay.id = "pay-open";
    pay.className = "btn-complete";
    pay.textContent = "Registrar pagamento";
    pay.addEventListener("click", function () { startPayment(); });
    els.list.appendChild(pay);

    if (monthTitle) {
      els.list.appendChild(el("h2", "group-label", "Demandas · " + monthTitle));
      if (!books.closed.length) {
        els.list.appendChild(emptyState("Nenhuma demanda concluída neste mês.", "O valor devido fica em zero até o primeiro registro."));
      } else {
        books.closed.forEach(function (item) {
          var card = el("article", "card");
          var body = el("div", "card-main");
          var top = el("div", "card-top");
          top.appendChild(el("p", "demand-id", item.id || "—"));
          top.appendChild(el("p", "badge" + (item.credits == null ? "" : " badge-done"), item.credits == null ? "Sem crédito definido" : String(item.credits) + (item.credits === 1 ? " crédito" : " créditos")));
          body.appendChild(top);
          body.appendChild(el("h2", "title", item.title || "Sem título"));
          if (item.date) body.appendChild(el("p", "meta", item.date));
          card.appendChild(body);
          els.list.appendChild(card);
        });
      }
    }

    if (!monthTitle && books.missing.length) {
      els.list.appendChild(el("h2", "group-label", "Sem crédito definido · " + books.missing.length));
      books.missing.forEach(function (item) {
        var card = el("article", "card");
        var body = el("div", "card-main");
        var top = el("div", "card-top");
        top.appendChild(el("p", "demand-id", item.id || "—"));
        top.appendChild(el("p", "badge", "Sem crédito definido"));
        body.appendChild(top);
        body.appendChild(el("h2", "title", item.title || "Sem título"));
        if (item.date) body.appendChild(el("p", "meta", item.date));
        card.appendChild(body);
        els.list.appendChild(card);
      });
    }

    if (system === "todos") {
    els.list.appendChild(el("h2", "group-label", monthTitle ? "Pagamentos · " + monthTitle : "Pagamentos"));
    if (!books.payments.length) {
      els.list.appendChild(emptyState("Nenhum pagamento registrado.", "O total pago fica em zero até o primeiro lançamento."));
    } else {
      books.payments.forEach(function (item) {
        var card = el("article", "card" + (item.voided ? " pay-void" : ""));
        var body = el("div", "card-main");
        var top = el("div", "card-top");
        top.appendChild(el("p", "demand-id", item.date || "Sem data"));
        top.appendChild(el("p", "badge" + (item.voided ? "" : " badge-done"), item.voided ? "Estornado" : item.id));
        body.appendChild(top);
        body.appendChild(el("h2", "title", money(item.amount)));
        var meta = [];
        if (item.person) meta.push(item.person);
        if (!item.voided && item.id) meta.push(item.id);
        if (meta.length) body.appendChild(el("p", "meta", meta.join(" · ")));
        if (item.note) body.appendChild(el("p", "detail", item.note));
        card.appendChild(body);
        if (!item.voided && isApprover()) {
          var undo = document.createElement("button");
          undo.type = "button";
          undo.className = "btn-quiet btn-complete";
          undo.textContent = "Estornar";
          undo.addEventListener("click", function () { startVoid(item); });
          card.appendChild(undo);
        }
        els.list.appendChild(card);
      });
    }
    }
    els.live.textContent = "Saldo " + money(books.balance) + ". " + books.missing.length + " sem crédito definido.";
  }

  function renderAtividade() {
    state.listTail = "";
    if (els.updated) els.updated.hidden = false;
    if (els.resultMeta) els.resultMeta.classList.remove("is-compact");
    els.searchWrap.hidden = true;
    els.hint.hidden = true;
    els.resultMeta.hidden = false;
    var entries = (state.model.log || []).slice();
    if (state.activity && state.activity !== "todas") {
      entries = entries.filter(function (entry) { return entry.action === state.activity; });
    }
    els.resultMeta.textContent = entries.length === 1 ? "1 registro" : entries.length + " registros";
    els.list.replaceChildren();
    var pills = el("div", "act-pills");
    [["", "Todas"], ["complete", "Conclusões"], ["not_done", "Não feitas"], ["payment", "Pagamentos"], ["reject", "Recusas"], ["approve", "Aprovações"], ["login", "Entradas"]].forEach(function (pair) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = state.activity === pair[0] ? "is-on" : "";
      button.textContent = pair[1];
      button.addEventListener("click", function () {
        state.activity = pair[0];
        rememberView();
        renderAtividade();
      });
      pills.appendChild(button);
    });
    els.list.appendChild(pills);
    if (!entries.length) {
      els.list.appendChild(emptyState("Nenhuma atividade ainda.", "As ações aparecem aqui quando o script registrar o log."));
      return;
    }
    var today = logic.saoPauloToday();
    function ymd(date) {
      return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    }
    var yesterday = new Date(today.getTime());
    yesterday.setDate(yesterday.getDate() - 1);
    var group = "";
    entries.forEach(function (entry) {
      var day = String(entry.at || "").slice(0, 10);
      var label = day === ymd(today) ? "Hoje" : day === ymd(yesterday) ? "Ontem" : (day.length >= 10 ? day.slice(8, 10) + "/" + day.slice(5, 7) : "Sem data");
      if (label !== group) {
        group = label;
        els.list.appendChild(el("h2", "group-label", label));
      }
      var row = document.createElement("button");
      row.type = "button";
      row.className = "act-row";
      var mark = el("span", "act-mark", initials(entry.user));
      var copy = el("div", "act-copy");
      copy.appendChild(el("strong", "", activityTitle(entry)));
      copy.appendChild(el("span", "", activityTime(entry.at)));
      var side = el("span", "act-side " + activityTone(entry.action), activitySide(entry));
      row.appendChild(mark);
      row.appendChild(copy);
      row.appendChild(side);
      row.addEventListener("click", function () { openActivity(entry); });
      els.list.appendChild(row);
    });
  }

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "·";
    return (parts[0].charAt(0) + (parts[1] ? parts[1].charAt(0) : "")).toUpperCase();
  }

  function activityTitle(entry) {
    var who = entry.user || "Alguém";
    var id = entry.id ? " " + entry.id : "";
    if (entry.action === "login") return who + " entrou";
    if (entry.action === "approve") return who + " aprovou" + id;
    if (entry.action === "reject") return who + " recusou" + id;
    if (entry.action === "complete") return who + " concluiu" + id;
    if (entry.action === "not_done") return who + " não realizou" + id;
    if (entry.action === "payment") return who + " registrou" + id;
    if (entry.action === "payment_void") return who + " estornou" + id;
    return who + " · " + (entry.action || "ação");
  }

  function activityTime(value) {
    var match = /T(\d{2}:\d{2})/.exec(String(value || ""));
    return match ? match[1] : String(value || "").slice(11, 16);
  }

  function activityTone(action) {
    if (action === "payment" || action === "complete" || action === "approve") return "good";
    if (action === "reject" || action === "payment_void" || action === "not_done") return "bad";
    return "";
  }

  function activitySide(entry) {
    if (entry.amount) return logic.formatBRL(entry.amount);
    if (entry.action === "complete") return "Concluída";
    if (entry.action === "reject") return "Recusada";
    if (entry.action === "payment_void") return "Estorno";
    if (entry.action === "not_done") return "Não realizada";
    if (entry.action === "approve") return "Aprovada";
    if (entry.action === "login") return entry.detail || "";
    return "";
  }

  function openActivity(entry) {
    var id = entry.id || "";
    if (/^P-/i.test(id)) {
      state.filter = entry.action === "complete" ? "concluidas" : "ativas";
      openDetail(id);
      return;
    }
    if (/^S-/i.test(id)) {
      selectFilter("aprovar");
      return;
    }
    if (/^PG-/i.test(id)) {
      selectFilter("financeiro");
      return;
    }
  }

  function startPayment() {
    if (!approvalsEnabled()) {
      showToast("O Apps Script ainda não foi ligado", "err");
      return;
    }
    if (!state.session || !state.session.name) {
      state.view = "login";
      render();
      showToast("Entre como aprovador para registrar", "err");
      return;
    }
    if (!isApprover()) {
      showToast("Só um aprovador registra pagamentos", "err");
      return;
    }
    openPayModal();
  }

  function startVoid(item) {
    if (!isApprover()) {
      showToast("Só um aprovador estorna pagamentos", "err");
      return;
    }
    openMoneySheet("void", item).then(function (form) {
      return saveMoney("payment_void", form, item);
    }).catch(function () { /* cancelado */ });
  }

  async function saveMoney(action, form, item) {
    if (state.savingId) return;
    state.savingId = item ? item.id : "payment";
    try {
      var result = await callApproval({
        action: action,
        id: item ? item.id : "payment",
        pin: form.pin,
        name: form.name,
        comment: form.comment || "",
        amount: form.amount,
        date: form.date,
      });
      if (result && result.code === "pin") {
        try { localStorage.removeItem("ujump-approval-pin"); } catch (e) { /* ignore */ }
        showToast("PIN incorreto. Tente de novo.", "err");
        state.savingId = "";
        return;
      }
      if (!result || result.ok === false) throw new Error((result && result.error) || "Não foi possível salvar.");
      if (action !== "payment") showToast(item.id + " estornado", "ok");
      state.savingId = "";
      await requestRefresh({ quiet: true });
      return true;
    } catch (error) {
      state.savingId = "";
      showToast(error && error.message ? error.message : "Não foi possível salvar.", "err");
      return false;
    }
  }

  function sessionRow() {
    var line = document.createElement("button");
    line.type = "button";
    line.id = "profile-logout";
    line.className = "row row-button";
    line.appendChild(iconRow('<circle cx="12" cy="8" r="3"/><path d="M5 19c1.2-3 3.4-4.5 7-4.5S17.8 16 19 19"/>'));
    if (state.session && state.session.name) {
      line.appendChild(el("span", "", state.session.name));
      line.appendChild(el("b", "", "Sair"));
      line.addEventListener("click", function () {
        state.session = null;
        state.model = null;
        state.signature = "";
        state.detailId = "";
        state.query = "";
        state.pendingLink = "";
        state.loginPin = "";
        state.view = "login";
        try { localStorage.removeItem("ujump-session"); } catch (e) { /* ignore */ }
        document.documentElement.classList.add("needs-login");
        clearTimeout(pollTimer);
        pollTimer = null;
        if (els.q) els.q.value = "";
        render();
      });
    } else {
      line.appendChild(el("span", "", "Entrar"));
      line.appendChild(el("b", "", "PIN"));
      line.addEventListener("click", function () {
        state.view = "login";
        render();
      });
    }
    return line;
  }

  function tourReplayRow() {
    var line = document.createElement("button");
    line.type = "button";
    line.className = "row row-button";
    line.id = "tour-replay";
    line.appendChild(iconRow('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>'));
    line.appendChild(el("span", "", "Ver tour novamente"));
    line.appendChild(el("b", "", "Zé"));
    line.addEventListener("click", function () { startTour(true); });
    return line;
  }

  function notificationLabel() {
    if (state.push === "on") return "Ativadas";
    if (state.push === "denied") return "Bloqueadas";
    if (state.push === "unsupported") return "Não suportado";
    return "Desativadas";
  }

  function notificationRow() {
    var wrap = el("div", "push-block");
    wrap.id = "notify-row";
    var line = document.createElement("button");
    line.type = "button";
    line.className = "row row-button";
    line.appendChild(iconRow('<path d="M6 16V10a6 6 0 1 1 12 0v6l1.5 2h-15Z"/><path d="M10 19a2 2 0 0 0 4 0"/>'));
    line.appendChild(el("span", "", "Notificações"));
    line.appendChild(el("b", "", notificationLabel()));
    line.addEventListener("click", function () { togglePush(); });
    wrap.appendChild(line);
    if (state.pushHint) wrap.appendChild(el("p", "push-hint", state.pushHint));
    if (state.push === "on") {
      var test = document.createElement("button");
      test.type = "button";
      test.className = "row row-button";
      test.appendChild(iconRow('<path d="M5 12h14M13 6l6 6-6 6"/>'));
      test.appendChild(el("span", "", "Enviar notificação de teste"));
      test.addEventListener("click", function () { sendTestPush(); });
      wrap.appendChild(test);
    }
    if (!pushConfig().url) wrap.appendChild(el("p", "push-hint", "O envio ainda não foi ligado"));
    return wrap;
  }

  function pushConfig() {
    var config = window.UJUMP_CONFIG || {};
    return { key: String(config.vapidPublicKey || ""), url: String(config.pushApiUrl || "").trim() };
  }

  function savedPushEndpoint() {
    try { return localStorage.getItem("ujump-push-saved") || ""; } catch (e) { return ""; }
  }

  function rememberPushEndpoint(endpoint) {
    try {
      if (endpoint) localStorage.setItem("ujump-push-saved", endpoint);
      else localStorage.removeItem("ujump-push-saved");
    } catch (e) { /* segue sem gravar */ }
  }

  function iosNeedsInstall() {
    var ua = navigator.userAgent || "";
    var ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    var standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
    return ios && !standalone;
  }

  function urlBase64ToUint8Array(value) {
    var padding = "=".repeat((4 - (value.length % 4)) % 4);
    var base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function postPush(body) {
    return fetch(pushConfig().url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (response) { return response.json(); }).catch(function () {
      return { ok: false, error: "Sem conexão com o serviço de aviso" };
    });
  }

  async function refreshPushState() {
    state.pushHint = "";
    if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator)) {
      state.push = "unsupported";
      if (iosNeedsInstall()) state.pushHint = "No iPhone, instale o app na Tela de Início para ativar notificações";
      return;
    }
    if (iosNeedsInstall()) state.pushHint = "No iPhone, instale o app na Tela de Início antes de ativar";
    if (Notification.permission === "denied") {
      state.push = "denied";
      state.pushEndpoint = "";
      return;
    }
    if (Notification.permission !== "granted") {
      state.push = "off";
      state.pushEndpoint = "";
      return;
    }
    var registration = await navigator.serviceWorker.ready;
    var subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      state.push = "off";
      state.pushEndpoint = "";
      rememberPushEndpoint("");
      return;
    }
    state.pushEndpoint = subscription.endpoint;
    if (savedPushEndpoint() === subscription.endpoint) {
      state.push = "on";
      return;
    }
    var config = pushConfig();
    if (!config.url) {
      state.push = "off";
      return;
    }
    var result = await postPush({
      action: "subscribe",
      subscription: subscription.toJSON(),
      person: storedName(),
    });
    if (result && result.ok !== false) {
      rememberPushEndpoint(subscription.endpoint);
      state.push = "on";
      return;
    }
    state.push = "off";
  }

  async function togglePush() {
    var config = pushConfig();
    if (state.push === "unsupported") return;
    if (!config.url || !config.key) {
      showToast("O endereço de notificações ainda não foi configurado", "err");
      return;
    }
    try {
      if (state.push === "on") {
        var current = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        if (current) {
          await postPush({ action: "unsubscribe", endpoint: current.endpoint });
          await current.unsubscribe();
        }
        state.push = "off";
        state.pushEndpoint = "";
        rememberPushEndpoint("");
        showToast("Notificações desativadas", "ok");
        render();
        return;
      }
      var permission = await Notification.requestPermission();
      if (permission !== "granted") {
        state.push = "denied";
        render();
        return;
      }
      var registration = await navigator.serviceWorker.ready;
      var subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.key),
      });
      var result = await postPush({ action: "subscribe", subscription: subscription.toJSON(), person: storedName() });
      if (!result || result.ok === false) throw new Error((result && result.error) || "Não inscreveu este aparelho");
      rememberPushEndpoint(subscription.endpoint);
      state.push = "on";
      state.pushEndpoint = subscription.endpoint;
      showToast("Notificações ativadas", "ok");
    } catch (error) {
      showToast(error && error.message ? error.message : "Não foi possível ativar", "err");
    }
    render();
  }

  async function sendTestPush() {
    if (!state.pushEndpoint) {
      showToast("Ative as notificações neste aparelho", "err");
      return;
    }
    var result = await postPush({ action: "test", endpoint: state.pushEndpoint });
    showToast(result && result.ok ? "Teste enviado" : ((result && result.error) || "Não enviou o teste"), result && result.ok ? "ok" : "err");
  }

  function renderDue(due, closed) {
    var node = el("p", "chip-due due-" + (due.kind || "empty"));
    var text = due.label || "Sem data";
    if (closed && due.label && due.kind !== "missing" && due.kind !== "empty" && due.kind !== "confirm") {
      node.className = "chip-due due-missing";
      node.textContent = "Concluída em " + due.label;
      return node;
    }
    if (due.kind === "today") text = "Hoje · " + due.label;
    else if (due.kind === "tomorrow") text = "Amanhã · " + due.label;
    else if (due.kind === "soon" || due.kind === "overdue") text = due.hint || due.label;
    node.textContent = text;
    return node;
  }

  function itemKey(item) {
    return (item.id || "sem-id") + "::" + item.order;
  }

  function renderCard(item) {
    var key = itemKey(item);
    var card = el("article", "card" + (item.closed ? "" : dueClass(item.due.kind)));
    var main = el("div", "card-main");
    var top = el("div", "card-top");
    var idLine = el("p", "demand-id", item.id || "—");
    if (mergedAttachments(item).length) idLine.appendChild(el("span", "attach-mark", " 📎"));
    top.appendChild(idLine);
    top.appendChild(el("p", "badge badge-system", logic.systemLabel(item)));
    if (item.lateCarry) top.appendChild(el("p", "badge", "Atrasada"));
    top.appendChild(el("p", "badge badge-" + statusTone(item.status), item.status));
    top.appendChild(renderDue(item.due, item.closed));
    main.appendChild(top);
    main.appendChild(el("h2", "title", item.title));
    main.addEventListener("click", function () { openDetail(item.id); });
    if (item.registered) main.appendChild(el("p", "meta", "Registro " + item.registered));
    card.appendChild(main);

    if (item.next) {
      var open = !!state.expanded[key];
      var button = document.createElement("button");
      button.type = "button";
      button.className = "next-toggle";
      button.setAttribute("aria-expanded", open ? "true" : "false");
      var label = el("span", "", "Próximo passo");
      var chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      chevron.setAttribute("viewBox", "0 0 20 20");
      chevron.setAttribute("aria-hidden", "true");
      chevron.classList.add("chevron");
      var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M5 7.5 10 12.5 15 7.5");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.8");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      chevron.appendChild(path);
      button.appendChild(label);
      button.appendChild(chevron);
      var panel = el("div", "next" + (open ? " is-open" : ""));
      var inner = el("div", "next-inner");
      inner.appendChild(el("p", "", item.next));
      panel.appendChild(inner);
      button.addEventListener("click", function () {
        state.expanded[key] = !state.expanded[key];
        var expanded = !!state.expanded[key];
        button.setAttribute("aria-expanded", expanded ? "true" : "false");
        panel.classList.toggle("is-open", expanded);
      });
      card.appendChild(button);
      card.appendChild(panel);
    }
    if (!item.closed) {
      var finish = document.createElement("button");
      finish.type = "button";
      finish.className = "btn-complete";
      finish.textContent = state.savingId === item.id ? "Salvando…" : "Concluir";
      finish.disabled = !approvalsEnabled() || state.savingId === item.id;
      finish.addEventListener("click", function () { decide("complete", item); });
      card.appendChild(finish);
    }
    return card;
  }

  function dueClass(kind) {
    if (kind === "overdue") return " is-overdue";
    if (kind === "today") return " is-today";
    if (kind === "tomorrow") return " is-tomorrow";
    if (kind === "soon") return " is-soon";
    return "";
  }

  function webAppUrl() {
    var config = window.UJUMP_CONFIG || {};
    return String(config.approvalWebAppUrl || "").trim();
  }

  function approvalsEnabled() {
    return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec\/?$/.test(webAppUrl());
  }

  function readSession() {
    try { return JSON.parse(localStorage.getItem("ujump-session") || "null"); } catch (e) { return null; }
  }

  function storedPin() {
    if (state.session && state.session.pin) return state.session.pin;
    try { return localStorage.getItem("ujump-approval-pin") || ""; } catch (e) { return ""; }
  }

  function storedName() {
    if (state.session && state.session.name) return state.session.name;
    try { return localStorage.getItem("ujump-approver-name") || ""; } catch (e) { return ""; }
  }

  function markCompleted(item) {
    var today = logic.saoPauloToday();
    var raw = String(today.getDate()).padStart(2, "0") + "/" + String(today.getMonth() + 1).padStart(2, "0") + "/" + today.getFullYear();
    item.closed = true;
    item.status = "Concluído";
    item.dueRaw = raw;
    item.due = logic.dueForItem(raw, true, today);
  }

  function showToast(message, tone) {
    var toast = $("toast");
    toast.hidden = false;
    toast.className = "toast " + (tone === "err" ? "err" : "ok");
    toast.textContent = message;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(function () { toast.hidden = true; }, 3400);
  }

  function closeSheet() {
    var sheet = $("sheet");
    sheet.classList.remove("is-open");
    sheet.hidden = true;
  }

  var VIEW_KEY = "ujump-view";

  function rememberView() {
    try {
      sessionStorage.setItem(VIEW_KEY, JSON.stringify({
        filter: state.filter,
        urgency: state.urgency,
        activity: state.activity,
        query: state.query,
        detailId: state.detailId,
      }));
    } catch (e) { /* ignore */ }
  }

  function restoreView() {
    try {
      var saved = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "null");
      if (!saved || typeof saved !== "object") return;
      var tabs = ["ativas", "aprovar", "concluidas", "calendario", "financeiro", "campanhas", "atividade", "resumo"];
      if (tabs.indexOf(saved.filter) !== -1) state.filter = saved.filter;
      if (typeof saved.urgency === "string") state.urgency = saved.urgency;
      if (typeof saved.activity === "string") state.activity = saved.activity;
      if (typeof saved.query === "string") state.query = saved.query;
      if (typeof saved.detailId === "string") state.detailId = saved.detailId;
    } catch (e) { /* ignore */ }
  }

  function syncTabs() {
    document.querySelectorAll("[data-filter]").forEach(function (button) {
      var selected = button.getAttribute("data-filter") === state.filter;
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
    });
    syncDock();
  }

  var UPDATE_GUARD = "ujump-update-try";
  var UPDATE_QUIET_MS = 8000;

  function readUpdateGuard() {
    try { return JSON.parse(sessionStorage.getItem(UPDATE_GUARD) || "null"); } catch (e) { return null; }
  }

  function writeUpdateGuard(guard) {
    try {
      if (!guard) sessionStorage.removeItem(UPDATE_GUARD);
      else sessionStorage.setItem(UPDATE_GUARD, JSON.stringify(guard));
    } catch (e) { /* ignore */ }
  }

  function stripUpdateParams() {
    try {
      var url = new URL(location.href);
      if (!url.searchParams.has("shell") && !url.searchParams.has("t") && !url.searchParams.has("v")) return;
      url.searchParams.delete("shell");
      url.searchParams.delete("t");
      url.searchParams.delete("v");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch (e) { /* ignore */ }
  }

  function arrivedVersion() {
    try { return new URLSearchParams(location.search).get("v") || ""; } catch (e) { return ""; }
  }

  function showUpdatePrompt() {
    var sheet = $("update-sheet");
    if (!sheet || sheet.hidden === false) return;
    if (state.applyingUpdate) return;
    if (Date.now() < (state.updateQuietUntil || 0)) return;
    sheet.hidden = false;
    state.promptVisible = true;
    var tour = $("tour");
    if (tour) tour.hidden = true;
  }

  function concealUpdatePrompt() {
    var sheet = $("update-sheet");
    if (sheet) sheet.hidden = true;
    state.promptVisible = false;
  }

  function hideUpdatePrompt() {
    concealUpdatePrompt();
    if (state.tour) {
      var tour = $("tour");
      if (tour) tour.hidden = false;
      placeTour();
    } else {
      maybeStartTour();
    }
  }

  function dismissUpdatePrompt() {
    state.updateDismissed = true;
    hideUpdatePrompt();
  }

  function ackShellUpdate() {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "shell-ack" });
    }
  }

  function noteRemoteVersion(version) {
    if (state.applyingUpdate) return;
    if (!version || version === SHELL_VERSION) {
      state.remoteVersion = "";
      if (version === SHELL_VERSION) concealUpdatePrompt();
      return;
    }
    if (Date.now() < (state.updateQuietUntil || 0)) return;
    var guard = readUpdateGuard();
    if (guard && guard.quietUntil && Date.now() < guard.quietUntil) return;
    state.remoteVersion = version;
    if (!state.updateDismissed && !state.promptVisible) showUpdatePrompt();
  }

  function hardReload(version) {
    if (state.reloading) return;
    state.reloading = true;
    state.applyingUpdate = true;
    var url = new URL(location.href);
    url.searchParams.delete("t");
    url.searchParams.delete("shell");
    url.searchParams.set("v", version || String(Date.now()));
    window.location.replace(url.toString());
  }

  function checkRemoteVersion() {
    var url = new URL("version.json", document.baseURI);
    url.searchParams.set("t", String(Date.now()));
    return fetch(url.toString(), { cache: "no-store", credentials: "same-origin" }).then(function (response) {
      if (!response.ok) return null;
      return response.json();
    }).then(function (data) {
      var remote = data && data.version;
      if (!remote || state.reloading) return;
      var guard = readUpdateGuard();
      if (remote === SHELL_VERSION) {
        if (state.arrivedWith) {
          state.updateQuietUntil = Date.now() + UPDATE_QUIET_MS;
          writeUpdateGuard({ version: remote, tries: 0, quietUntil: state.updateQuietUntil });
        }
        state.remoteVersion = "";
        concealUpdatePrompt();
        return;
      }
      if (state.applyingUpdate) return;
      var fromUpdate = state.arrivedWith || (guard && guard.version === remote);
      if (fromUpdate && guard && (guard.tries || 0) < 1) {
        guard.tries = 1;
        guard.version = remote;
        writeUpdateGuard(guard);
        hardReload(remote);
        return;
      }
      noteRemoteVersion(remote);
    }).catch(function () { /* sem rede */ });
  }

  function beginUpdateCheck() {
    state.updateDismissed = false;
    checkForAppUpdate();
    checkRemoteVersion();
  }

  function clearAllCaches() {
    if (!window.caches || !caches.keys) return Promise.resolve();
    return caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) { return caches.delete(key); }));
    }).catch(function () { return undefined; });
  }

  function applyPublishedUpdate() {
    if (state.applyingUpdate) return;
    state.applyingUpdate = true;
    var button = $("update-now");
    if (button) {
      button.disabled = true;
      button.textContent = "Atualizando…";
    }
    concealUpdatePrompt();
    showToast("Atualizando…");
    rememberView();
    ackShellUpdate();
    var target = state.remoteVersion || "";
    writeUpdateGuard({ version: target, tries: 0, quietUntil: 0 });
    var reloaded = false;
    function onceReload() {
      if (reloaded) return;
      reloaded = true;
      clearAllCaches().then(function () { hardReload(target); }, function () { hardReload(target); });
    }
    function watchWorker(worker) {
      if (!worker) return;
      var onState = function () {
        if (worker.state === "installed") worker.postMessage({ type: "SKIP_WAITING" });
        if (worker.state === "activated") onceReload();
      };
      worker.addEventListener("statechange", onState);
      onState();
    }
    var pending = Promise.resolve();
    if (swRegistration && swRegistration.update) pending = swRegistration.update().catch(function () { return undefined; });
    pending.then(function () {
      var reg = swRegistration;
      if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("controllerchange", onceReload);
      if (!reg) { onceReload(); return; }
      if (reg.installing) watchWorker(reg.installing);
      else if (reg.waiting) {
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
        watchWorker(reg.waiting);
      } else onceReload();
      setTimeout(onceReload, 3500);
    });
  }

  function watchInstallingWorker(registration) {
    if (!registration) return;
    registration.addEventListener("updatefound", function () {
      var worker = registration.installing;
      if (!worker || !navigator.serviceWorker.controller) return;
      worker.addEventListener("statechange", function () {
        if (worker.state !== "installed" && worker.state !== "activated") return;
        if (navigator.serviceWorker.controller) checkRemoteVersion();
      });
    });
  }

  function checkForAppUpdate() {
    if (!swRegistration || !swRegistration.update) return;
    swRegistration.update().catch(function () { /* sem rede */ });
  }

  function scheduleUpdateChecks() {
    clearInterval(updateTimer);
    updateTimer = null;
    if (document.hidden) return;
    updateTimer = setInterval(function () {
      if (document.hidden) return;
      beginUpdateCheck();
    }, UPDATE_MS);
  }

  function watchServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("message", function (event) {
      var data = event.data || {};
      if (data.type !== "shell-update") return;
      ackShellUpdate();
      if (!state.applyingUpdate) noteRemoteVersion(data.version);
    });
  }

  function openDecisionSheet(action, request) {
    return new Promise(function (resolve, reject) {
      var sheet = $("sheet");
      var form = $("sheet-form");
      var pinWrap = $("sheet-pin-wrap");
      var pinNote = $("sheet-pin-note");
      var pinInput = $("sheet-pin");
      var nameInput = $("sheet-name");
      var commentInput = $("sheet-comment");
      var hasPin = !!storedPin();
      sheet.hidden = false;
      $("sheet-amount-wrap").hidden = true;
      $("sheet-date-wrap").hidden = true;
      $("sheet-name-wrap").hidden = false;
      $("sheet-comment-wrap").hidden = false;
      $("sheet-comment-label").textContent = "Comentário";
      var sheetCopy = {
        approve: ["Aprovar ", "Confirmar aprovação", "btn-approve"],
        reject: ["Recusar ", "Confirmar recusa", "btn-reject"],
        complete: ["Concluir ", "Confirmar conclusão", "btn-approve"],
      }[action] || ["Decidir ", "Confirmar", "btn-approve"];
      $("sheet-title").textContent = sheetCopy[0] + (request.id || "pedido");
      $("sheet-demand").textContent = request.title || "";
      $("sheet-ok").textContent = sheetCopy[1];
      $("sheet-ok").className = sheetCopy[2];
      nameInput.value = storedName();
      commentInput.value = "";
      pinInput.value = "";
      pinWrap.hidden = hasPin;
      pinNote.hidden = !hasPin;
      pinInput.required = !hasPin;
      function finish(value) {
        closeSheet();
        form.onsubmit = null;
        $("sheet-cancel").onclick = null;
        $("sheet-backdrop").onclick = null;
        $("sheet-pin-change").onclick = null;
        if (value) resolve(value);
        else reject(new Error("cancelado"));
      }
      $("sheet-pin-change").onclick = function () {
        pinWrap.hidden = false;
        pinNote.hidden = true;
        pinInput.required = true;
        pinInput.focus();
      };
      form.onsubmit = function (event) {
        event.preventDefault();
        var pin = pinInput.value.trim() || storedPin();
        if (!pin) return;
        var name = nameInput.value.trim();
        try {
          localStorage.setItem("ujump-approval-pin", pin);
          if (name) localStorage.setItem("ujump-approver-name", name);
        } catch (e) { /* segue sem gravar */ }
        finish({ pin: pin, name: name, comment: commentInput.value.trim() });
      };
      $("sheet-cancel").onclick = function () { finish(null); };
      $("sheet-backdrop").onclick = function () { finish(null); };
      (hasPin ? nameInput : pinInput).focus();
    });
  }

  function brToday() {
    var today = logic.saoPauloToday();
    return String(today.getDate()).padStart(2, "0") + "/" + String(today.getMonth() + 1).padStart(2, "0") + "/" + today.getFullYear();
  }

  function openMoneySheet(kind, payment) {
    return new Promise(function (resolve, reject) {
      var sheet = $("sheet");
      var form = $("sheet-form");
      var amount = $("sheet-amount");
      var date = $("sheet-date");
      var comment = $("sheet-comment");
      var pinWrap = $("sheet-pin-wrap");
      var pinNote = $("sheet-pin-note");
      var pinInput = $("sheet-pin");
      var hasPin = !!storedPin();
      var voiding = kind === "void";
      sheet.hidden = false;
      $("sheet-amount-wrap").hidden = voiding;
      $("sheet-date-wrap").hidden = voiding;
      $("sheet-name-wrap").hidden = true;
      $("sheet-comment-wrap").hidden = voiding;
      $("sheet-comment-label").textContent = "Observação";
      $("sheet-title").textContent = voiding ? "Estornar pagamento" : "Registrar pagamento";
      $("sheet-demand").textContent = voiding
        ? payment.id + " · " + logic.formatBRL(payment.amount) + (payment.date ? " · " + payment.date : "")
        : "Entra no total pago e avisa o time.";
      $("sheet-ok").textContent = voiding ? "Estornar" : "Confirmar";
      $("sheet-ok").className = voiding ? "btn-reject" : "btn-approve";
      amount.value = "";
      amount.dataset.cents = "";
      date.value = brToday();
      comment.value = "";
      pinInput.value = "";
      pinWrap.hidden = hasPin;
      pinNote.hidden = !hasPin;
      pinInput.required = !hasPin;
      function finish(value) {
        closeSheet();
        form.onsubmit = null;
        $("sheet-cancel").onclick = null;
        $("sheet-backdrop").onclick = null;
        $("sheet-pin-change").onclick = null;
        if (value) resolve(value);
        else reject(new Error("cancelado"));
      }
      $("sheet-pin-change").onclick = function () {
        pinWrap.hidden = false;
        pinNote.hidden = true;
        pinInput.required = true;
        pinInput.focus();
      };
      form.onsubmit = function (event) {
        event.preventDefault();
        var pin = pinInput.value.trim() || storedPin();
        if (!pin) return;
        var cents = Number(amount.dataset.cents || 0);
        if (!voiding && cents <= 0) {
          showToast("Informe o valor pago", "err");
          return;
        }
        finish({
          pin: pin,
          name: storedName(),
          comment: comment.value.trim(),
          amount: cents / 100,
          date: date.value,
        });
      };
      $("sheet-cancel").onclick = function () { finish(null); };
      $("sheet-backdrop").onclick = function () { finish(null); };
      if (voiding) (hasPin ? $("sheet-ok") : pinInput).focus();
      else amount.focus();
    });
  }

  function postApproval(url, payload) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    }).then(function (response) {
      if (!response || response.type === "opaque") throw new Error("sem leitura");
      return response.text();
    }).then(function (text) {
      return JSON.parse(text);
    });
  }

  function jsonpApproval(url, payload) {
    return new Promise(function (resolve, reject) {
      var cb = "__ujumpApproval" + Math.random().toString(36).slice(2);
      var params = new URLSearchParams();
      params.set("action", payload.action);
      params.set("id", payload.id);
      params.set("pin", payload.pin || "");
      params.set("name", payload.name || "");
      params.set("comment", payload.comment || "");
      if (payload.amount != null) params.set("amount", String(payload.amount));
      if (payload.date) params.set("date", payload.date);
      if (payload.done != null) params.set("done", payload.done ? "true" : "false");
      if (payload.obs) params.set("obs", payload.obs);
      if (payload.attachment) params.set("attachment", payload.attachment);
      if (payload.attachmentName) params.set("attachmentName", payload.attachmentName);
      if (payload.attachmentType) params.set("attachmentType", payload.attachmentType);
      if (payload.system) params.set("system", payload.system);
      if (payload.title) params.set("title", payload.title);
      if (payload.detail) params.set("detail", payload.detail);
      params.set("callback", cb);
      var script = document.createElement("script");
      var timer = setTimeout(function () {
        cleanup();
        reject(new Error("O Apps Script demorou para responder."));
      }, 20000);
      function cleanup() {
        clearTimeout(timer);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
      }
      window[cb] = function (data) {
        cleanup();
        resolve(data);
      };
      script.onerror = function () {
        cleanup();
        reject(new Error("Não consegui falar com o Apps Script."));
      };
      script.src = url + (url.indexOf("?") === -1 ? "?" : "&") + params.toString();
      document.head.appendChild(script);
    });
  }

  function callApproval(payload) {
    var url = webAppUrl();
    return postApproval(url, payload).catch(function () {
      return jsonpApproval(url, payload);
    });
  }

  function resetKnob(knob) {
    knob.style.transition = "transform 180ms ease";
    knob.style.transform = "translateX(0)";
    knob.dataset.x = "0";
    knob.setAttribute("aria-valuenow", "0");
    setTimeout(function () { knob.style.transition = ""; }, 200);
  }

  function bindSwipe(pill, knob) {
    if (knob.dataset.bound) return;
    knob.dataset.bound = "1";
    var dragging = false;
    var startX = 0;
    var origin = 0;
    function maxTravel() {
      return Math.max(1, pill.clientWidth - knob.offsetWidth - 12);
    }
    function setX(x) {
      var max = maxTravel();
      var next = Math.max(0, Math.min(max, x));
      knob.style.transform = "translateX(" + next + "px)";
      knob.dataset.x = String(next);
      knob.setAttribute("aria-valuenow", String(Math.round(next / max * 100)));
    }
    knob.addEventListener("pointerdown", function (event) {
      if (pill.classList.contains("is-done")) return;
      dragging = true;
      startX = event.clientX;
      origin = Number(knob.dataset.x || 0);
      if (knob.setPointerCapture) knob.setPointerCapture(event.pointerId);
    });
    knob.addEventListener("pointermove", function (event) {
      if (!dragging) return;
      setX(origin + event.clientX - startX);
    });
    function finish() {
      if (!dragging) return;
      dragging = false;
      var max = maxTravel();
      var x = Number(knob.dataset.x || 0);
      if (x / max >= 0.85) {
        if (navigator.vibrate) navigator.vibrate(18);
        pill.classList.add("is-done");
        if (knob.onSwipe) knob.onSwipe();
      } else {
        resetKnob(knob);
      }
    }
    knob.addEventListener("pointerup", finish);
    knob.addEventListener("pointercancel", finish);
  }

  function openSwipe(options) {
    return new Promise(function (resolve, reject) {
      var layer = $("swipe-layer");
      var pill = $("swipe-pill");
      var knob = $("swipe-knob");
      pill.classList.remove("is-done");
      resetKnob(knob);
      $("receipt").hidden = true;
      $("swipe-id").textContent = options.id || "";
      $("swipe-heading").textContent = options.title || "";
      $("swipe-label").textContent = options.label;
      layer.hidden = false;
      var settled = false;
      function done(ok) {
        if (settled) return;
        settled = true;
        if (ok) resolve();
        else {
          layer.hidden = true;
          reject(new Error("cancelado"));
        }
      }
      bindSwipe(pill, knob);
      knob.onSwipe = function () { done(true); };
      $("swipe-fallback").onclick = function () {
        if (navigator.vibrate) navigator.vibrate(12);
        pill.classList.add("is-done");
        done(true);
      };
      $("swipe-close").onclick = function () { done(false); };
    });
  }

  function showReceipt(info) {
    return new Promise(function (resolve) {
      var receipt = $("receipt");
      $("receipt-id").textContent = info.id || "";
      $("receipt-line").textContent = info.line || "";
      $("receipt-meta").textContent = [info.who, info.when].filter(Boolean).join(" · ");
      receipt.hidden = false;
      $("receipt-ok").onclick = function () {
        $("swipe-layer").hidden = true;
        $("pay-modal").hidden = true;
        receipt.hidden = true;
        resolve();
      };
    });
  }

  function payCents() {
    return Number($("pay-amount").dataset.cents || 0);
  }

  function setPayCents(cents) {
    var next = Math.max(0, Math.min(99999999, cents));
    $("pay-amount").dataset.cents = String(next);
    $("pay-amount").textContent = logic.formatBRL(next / 100);
  }

  function openPayModal() {
    var modal = $("pay-modal");
    var pill = $("pay-pill");
    var knob = $("pay-knob");
    pill.classList.remove("is-done");
    resetKnob(knob);
    setPayCents(0);
    $("pay-note").value = "";
    modal.hidden = false;
    var pad = $("pay-pad");
    if (!pad.childElementCount) {
      ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].forEach(function (key) {
        var button = document.createElement("button");
        button.type = "button";
        if (!key) {
          button.tabIndex = -1;
          button.setAttribute("aria-hidden", "true");
        } else if (key === "del") {
          button.setAttribute("aria-label", "Apagar");
          button.textContent = "⌫";
          button.addEventListener("click", function () {
            setPayCents(Math.floor(payCents() / 10));
          });
        } else {
          button.textContent = key;
          button.addEventListener("click", function () {
            var digits = String(payCents()) + key;
            setPayCents(Number(digits.slice(0, 8)));
          });
        }
        pad.appendChild(button);
      });
    }
  }

  async function confirmPay() {
    if (state.payLock) return;
    state.payLock = true;
    var cents = payCents();
      if (!cents) {
      showToast("Informe o valor pago", "err");
      $("pay-pill").classList.remove("is-done");
      resetKnob($("pay-knob"));
      state.payLock = false;
      return;
    }
    var amount = cents / 100;
    try {
      var saved = await saveMoney("payment", {
        pin: storedPin(),
        name: storedName(),
        comment: $("pay-note").value.trim(),
        amount: amount,
        date: brToday(),
      });
      if (!saved) {
        $("pay-pill").classList.remove("is-done");
        resetKnob($("pay-knob"));
        state.payLock = false;
        return;
      }
      $("pay-modal").hidden = true;
      $("swipe-layer").hidden = false;
      $("swipe-pill").classList.add("is-done");
      $("swipe-id").textContent = "Pagamento";
      $("swipe-heading").textContent = logic.formatBRL(amount);
      $("swipe-label").textContent = "";
      await showReceipt({
        id: logic.formatBRL(amount),
        line: $("pay-note").value.trim() || "Pagamento registrado",
        who: storedName(),
        when: brToday(),
      });
      state.payLock = false;
    } catch (error) {
      $("pay-pill").classList.remove("is-done");
      resetKnob($("pay-knob"));
      state.payLock = false;
    }
  }

  async function confirmBySwipe(action, request) {
    try {
      await openSwipe({
        label: action === "complete" ? "Deslize para concluir" : "Deslize para aprovar",
        title: request.title || request.id,
        id: request.id,
      });
    } catch (error) {
      return;
    }
    state.savingId = request.id;
    try {
      var result = await callApproval({
        action: action,
        id: request.id,
        pin: storedPin(),
        name: storedName(),
        comment: "",
      });
      if (result && result.code === "pin") throw new Error("PIN incorreto. Entre de novo.");
      if (!result || result.ok === false) throw new Error((result && result.error) || "Não foi possível salvar.");
      if (action === "complete") markCompleted(request);
      await showReceipt({
        id: request.id,
        line: request.title || (result.itemId ? "Virou " + result.itemId : ""),
        who: storedName(),
        when: brToday(),
      });
      state.savingId = "";
      render();
      await requestRefresh({ quiet: true });
    } catch (error) {
      state.savingId = "";
      $("swipe-pill").classList.remove("is-done");
      resetKnob($("swipe-knob"));
      showToast(error && error.message ? error.message : "Não foi possível salvar.", "err");
    }
  }

  function markNotDone(item) {
    item.notDone = true;
    item.closed = false;
    item.status = "Não realizada";
  }

  function uploadApiUrl() {
    var config = window.UJUMP_CONFIG || {};
    return String(config.uploadApiUrl || "").trim();
  }

  function guessContentType(file) {
    var given = String(file && file.type || "").trim().toLowerCase();
    if (/^image\/[\w.+-]+$/.test(given) || given === "application/pdf" || /^video\/[\w.+-]+$/.test(given)) return given;
    var ext = (String(file && file.name || "").split(".").pop() || "").toLowerCase();
    var map = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      heic: "image/heic",
      webp: "image/webp",
      gif: "image/gif",
      pdf: "application/pdf",
      mp4: "video/mp4",
      mov: "video/quicktime",
      webm: "video/webm",
      "3gp": "video/3gpp",
    };
    return map[ext] || "";
  }

  function formatFileSize(bytes) {
    var size = Number(bytes) || 0;
    if (size < 1024) return size + " B";
    if (size < 1024 * 1024) return (size / 1024).toFixed(1).replace(".", ",") + " KB";
    return (size / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
  }

  function middleEllipsis(name) {
    var text = String(name || "");
    if (text.length <= 32) return text;
    return text.slice(0, 14) + "…" + text.slice(text.length - 14);
  }

  function postUpload(body) {
    return fetch(uploadApiUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (response) {
      return response.json().catch(function () {
        return { ok: false, error: "Resposta inválida do envio.", code: "error" };
      }).then(function (data) {
        if (data && data.status == null) data.status = response.status;
        return data;
      });
    });
  }

  function uploadFailure(data) {
    var error = new Error((data && data.error) || "Não consegui preparar o anexo.");
    error.code = (data && (data.status === 401 || data.code === "pin")) ? "pin" : ((data && data.code) || "error");
    return error;
  }

  function signAttachment(id, file, type) {
    return postUpload({
      action: "sign",
      name: storedName(),
      pin: storedPin(),
      id: id,
      fileName: file.name,
      contentType: type,
      size: file.size,
    }).then(function (data) {
      if (!data || data.ok === false) throw uploadFailure(data);
      return data;
    });
  }

  function forgetAttachment(path) {
    if (!path || !uploadApiUrl()) return;
    postUpload({ action: "remove", name: storedName(), pin: storedPin(), path: path }).catch(function () {});
  }

  function putFile(url, file, type, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-Type", type);
      xhr.setRequestHeader("x-upsert", "false");
      xhr.upload.onprogress = function (event) {
        if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
      };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(uploadHttpError(xhr));
      };
      xhr.onerror = function () { reject(new Error("Sem conexão para enviar o anexo.")); };
      xhr.ontimeout = function () { reject(new Error("O envio do anexo demorou demais.")); };
      xhr.timeout = 15 * 60 * 1000;
      xhr.send(file);
    });
  }

  function uploadHttpError(xhr) {
    var text = xhr.responseText || "";
    if (xhr.status === 413 || /payload too large/i.test(text)) return new Error("Arquivo maior que 50 MB.");
    if (/invalid_mime_type/i.test(text)) return new Error("Envie foto, PDF ou vídeo.");
    if (/KeyAlreadyExists/i.test(text)) {
      var again = new Error("O envio expirou. Tente anexar de novo.");
      again.code = "retry-sign";
      return again;
    }
    return new Error("Não consegui enviar o anexo.");
  }

  function sendAttachment(id, file, type, onProgress) {
    function once(signed) {
      return putFile(signed.uploadUrl, file, type, onProgress).then(function () { return signed; });
    }
    return signAttachment(id, file, type).then(function (signed) {
      return once(signed).catch(function (error) {
        if (error && error.code !== "retry-sign") throw error;
        return signAttachment(id, file, type).then(once);
      });
    });
  }

  function resetAttachUi() {
    var input = $("done-file");
    if (input) {
      input.value = "";
      input.accept = ATTACH_ACCEPT;
    }
    $("done-attach-info").hidden = true;
    $("done-attach-name").textContent = "";
    $("done-attach-size").textContent = "";
    $("done-attach-progress").hidden = true;
    $("done-attach-bar").style.width = "0%";
    $("done-attach-pct").textContent = "0%";
    $("done-attach-error").hidden = true;
    $("done-attach-error").textContent = "";
    $("done-attach-btn").disabled = false;
    $("done-attach-clear").disabled = false;
  }

  function showAttachError(message) {
    var node = $("done-attach-error");
    node.hidden = !message;
    node.textContent = message || "";
  }

  function setDoneBusy(on) {
    $("done-yes").disabled = on;
    $("done-no").disabled = on;
    $("done-cancel").disabled = on;
    $("done-attach-btn").disabled = on;
    $("done-attach-clear").disabled = on;
    $("done-backdrop").disabled = on;
  }

  function mergedAttachments(item) {
    var list = [];
    var seen = {};
    function add(file) {
      if (!file || !file.url || seen[file.url]) return;
      seen[file.url] = true;
      list.push(file);
    }
    (item.attachments || []).forEach(add);
    (state.model && state.model.doneLog || []).forEach(function (entry) {
      if (!entry || entry.id !== item.id) return;
      (entry.attachments || []).forEach(add);
    });
    return list;
  }

  function attachmentCard(files) {
    var card = el("article", "card attach-card");
    var body = el("div", "card-main");
    body.appendChild(el("p", "field-label", files.length === 1 ? "Anexo" : "Anexos (" + files.length + ")"));
    files.forEach(function (file) {
      if (file.kind === "image") {
        var image = document.createElement("img");
        image.className = "attach-preview";
        image.src = file.url;
        image.alt = file.name || "Anexo";
        image.loading = "lazy";
        image.addEventListener("click", function () { window.open(file.url, "_blank", "noopener"); });
        body.appendChild(image);
      } else if (file.kind === "video") {
        var video = document.createElement("video");
        video.className = "attach-video";
        video.src = file.url;
        video.controls = true;
        video.preload = "metadata";
        video.setAttribute("playsinline", "");
        body.appendChild(video);
      } else {
        body.appendChild(el("p", "attach-file", "📄 " + (file.name || "Arquivo")));
      }
      if (file.name && (file.kind === "image" || file.kind === "video")) body.appendChild(el("p", "meta", file.name));
      var link = document.createElement("a");
      link.className = "btn-complete btn-download";
      link.href = file.downloadUrl || file.url;
      link.target = "_blank";
      link.rel = "noopener";
      if (file.name) link.setAttribute("download", file.name);
      link.textContent = "Baixar anexo";
      body.appendChild(link);
    });
    card.appendChild(body);
    return card;
  }

  function openDoneSheet(request) {
    return new Promise(function (resolve, reject) {
      var sheet = $("done-sheet");
      var yes = $("done-yes");
      var no = $("done-no");
      var obs = $("done-obs");
      var input = $("done-file");
      var picked = null;
      $("done-title").textContent = "Concluir " + (request.id || "");
      $("done-demand").textContent = request.title || "";
      obs.value = "";
      resetAttachUi();
      setDoneBusy(false);
      yes.textContent = "Foi feita";
      no.textContent = "Não foi feita";
      sheet.hidden = false;
      var settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        sheet.hidden = true;
        yes.onclick = null;
        no.onclick = null;
        input.onchange = null;
        $("done-attach-btn").onclick = null;
        $("done-attach-clear").onclick = null;
        $("done-backdrop").onclick = null;
        $("done-cancel").onclick = null;
        if (value) resolve(value);
        else reject(new Error("cancelado"));
      }
      function paintPick() {
        var info = $("done-attach-info");
        if (!picked) {
          info.hidden = true;
          return;
        }
        $("done-attach-name").textContent = middleEllipsis(picked.file.name);
        $("done-attach-size").textContent = formatFileSize(picked.file.size);
        info.hidden = false;
      }
      input.onchange = function () {
        var file = input.files && input.files[0];
        showAttachError("");
        if (!file) {
          picked = null;
          paintPick();
          return;
        }
        var type = guessContentType(file);
        if (!type) {
          picked = null;
          input.value = "";
          paintPick();
          showAttachError("Envie foto, PDF ou vídeo.");
          return;
        }
        if (file.size > ATTACH_MAX_BYTES) {
          picked = null;
          input.value = "";
          paintPick();
          showAttachError("Arquivo maior que 50 MB. Grave o vídeo em qualidade menor ou envie um trecho.");
          return;
        }
        if (!file.size) {
          picked = null;
          input.value = "";
          paintPick();
          showAttachError("Arquivo vazio.");
          return;
        }
        picked = { file: file, type: type };
        paintPick();
      };
      $("done-attach-btn").onclick = function () { input.click(); };
      $("done-attach-clear").onclick = function () {
        picked = null;
        input.value = "";
        showAttachError("");
        paintPick();
      };
      function failAttach(error) {
        setDoneBusy(false);
        yes.textContent = "Foi feita";
        no.textContent = "Não foi feita";
        $("done-attach-progress").hidden = true;
        showAttachError(error && error.message ? error.message : "Não consegui enviar o anexo.");
        if (error && error.code === "pin") showToast("PIN incorreto. Entre de novo.", "err");
      }
      function choose(done) {
        if (settled) return;
        var obsText = obs.value.trim();
        if (!picked) {
          yes.disabled = true;
          no.disabled = true;
          yes.textContent = "Salvando…";
          no.textContent = "Salvando…";
          finish({ done: done, obs: obsText, file: null });
          return;
        }
        var chosen = done ? yes : no;
        setDoneBusy(true);
        showAttachError("");
        $("done-attach-progress").hidden = false;
        $("done-attach-bar").style.width = "0%";
        $("done-attach-pct").textContent = "0%";
        chosen.textContent = "Enviando anexo… 0%";
        sendAttachment(request.id, picked.file, picked.type, function (ratio) {
          var pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
          $("done-attach-bar").style.width = pct + "%";
          $("done-attach-pct").textContent = pct + "%";
          chosen.textContent = "Enviando anexo… " + pct + "%";
        }).then(function (signed) {
          chosen.textContent = "Salvando…";
          return callApproval({
            action: "complete",
            id: request.id,
            pin: storedPin(),
            name: storedName(),
            comment: obsText,
            obs: obsText,
            done: done,
            attachment: signed.downloadUrl,
            attachmentName: picked.file.name,
            attachmentType: picked.type,
          }).then(function (result) {
            if (result && result.code === "pin") {
              forgetAttachment(signed.path);
              var pinError = new Error("PIN incorreto. Entre de novo.");
              pinError.code = "pin";
              throw pinError;
            }
            if (!result || result.ok === false) {
              forgetAttachment(signed.path);
              var saveError = new Error((result && result.error) || "Não foi possível salvar.");
              saveError.code = result && result.code;
              throw saveError;
            }
            finish({
              done: done,
              obs: obsText,
              file: picked.file,
              saved: true,
              missed: result.attachment === undefined,
            });
          });
        }).catch(function (error) {
          if (settled) return;
          failAttach(error);
        });
      }
      yes.onclick = function () { choose(true); };
      no.onclick = function () { choose(false); };
      $("done-backdrop").onclick = function () { if (!$("done-cancel").disabled) finish(null); };
      $("done-cancel").onclick = function () { if (!$("done-cancel").disabled) finish(null); };
    });
  }

  async function confirmDone(request) {
    var form;
    try {
      form = await openDoneSheet(request);
    } catch (error) {
      return;
    }
    if (form.saved) {
      if (form.done) markCompleted(request);
      else markNotDone(request);
      if (form.missed) showToast("Demanda salva, mas o anexo não foi registrado na planilha. Avise o Adilson.", "err");
      else showToast(form.done ? request.id + " concluída." : request.id + " marcada como não realizada.", "ok");
      render();
      await requestRefresh({ quiet: true });
      return;
    }
    state.savingId = request.id;
    try {
      var result = await callApproval({
        action: "complete",
        id: request.id,
        pin: storedPin(),
        name: storedName(),
        comment: form.obs,
        obs: form.obs,
        done: form.done,
      });
      if (result && result.code === "pin") throw new Error("PIN incorreto. Entre de novo.");
      if (!result || result.ok === false) throw new Error((result && result.error) || "Não foi possível salvar.");
      if (form.done) markCompleted(request);
      else markNotDone(request);
      showToast(form.done ? request.id + " concluída." : request.id + " marcada como não realizada.", "ok");
      state.savingId = "";
      render();
      await requestRefresh({ quiet: true });
    } catch (error) {
      state.savingId = "";
      showToast(error && error.message ? error.message : "Não foi possível salvar.", "err");
      render();
    }
  }

  async function decide(action, request) {
    if (!approvalsEnabled() || state.savingId) return;
    if (action === "approve") {
      return confirmBySwipe(action, request);
    }
    if (action === "complete") {
      return confirmDone(request);
    }
    var form;
    try {
      form = await openDecisionSheet(action, request);
    } catch (error) {
      return;
    }
    state.savingId = request.id;
    renderList();
    try {
      var result = await callApproval({
        action: action,
        id: request.id,
        pin: form.pin,
        name: form.name,
        comment: form.comment,
      });
      if (result && result.code === "pin") {
        try { localStorage.removeItem("ujump-approval-pin"); } catch (e) { /* ignore */ }
        showToast("PIN incorreto. Tente de novo.", "err");
        state.savingId = "";
        renderList();
        return decide(action, request);
      }
      if (!result || result.ok === false) {
        throw new Error((result && result.error) || "Não foi possível salvar a decisão.");
      }
      if (action === "complete") markCompleted(request);
      showToast(action === "approve"
        ? request.id + " aprovado" + (result.itemId ? " · " + result.itemId : "")
        : action === "complete"
          ? request.id + " concluída."
          : request.id + " recusado.", "ok");
      state.savingId = "";
      render();
      await requestRefresh({ quiet: true });
    } catch (error) {
      state.savingId = "";
      showToast(error && error.message ? error.message : "Não foi possível salvar a decisão.", "err");
      renderList();
    }
  }

  function closeRequestSheet() {
    var sheet = $("request-sheet");
    if (sheet) sheet.hidden = true;
  }

  function openRequestSheet() {
    var sheet = $("request-sheet");
    var error = $("request-error");
    $("request-system").value = "";
    $("request-title").value = "";
    $("request-detail").value = "";
    $("request-save").disabled = false;
    $("request-save").textContent = "Enviar";
    error.hidden = true;
    error.textContent = "";
    sheet.hidden = false;
    $("request-system").focus();
  }

  async function submitRequest(event) {
    event.preventDefault();
    var system = logic.canonicalSystem($("request-system").value);
    var title = $("request-title").value.trim();
    var detail = $("request-detail").value.trim();
    var error = $("request-error");
    if (!system) {
      error.hidden = false;
      error.textContent = "Escolha o sistema.";
      return;
    }
    if (!title) {
      error.hidden = false;
      error.textContent = "Informe a demanda.";
      return;
    }
    var button = $("request-save");
    button.disabled = true;
    button.textContent = "Salvando…";
    error.hidden = true;
    try {
      var result = await callApproval({
        action: "request",
        id: "request",
        pin: storedPin(),
        name: storedName(),
        title: title,
        detail: detail,
        system: system,
        comment: "",
      });
      var message = (result && result.error) || "";
      if (result && (result.code === "unknown" || /desconhecid/i.test(message))) {
        error.hidden = false;
        error.textContent = "O script publicado ainda não grava o sistema. A solicitação não foi criada. Publique o Code_v14.";
        button.disabled = false;
        button.textContent = "Enviar";
        return;
      }
      if (result && result.code === "pin") {
        showToast("PIN incorreto. Entre de novo.", "err");
        button.disabled = false;
        button.textContent = "Enviar";
        return;
      }
      if (!result || result.ok === false) throw new Error(message || "Não foi possível criar a solicitação.");
      closeRequestSheet();
      showToast((result.id || "Pedido") + " enviado.", "ok");
      await requestRefresh({ quiet: true });
    } catch (err) {
      error.hidden = false;
      error.textContent = err && err.message ? err.message : "Não foi possível criar a solicitação.";
      button.disabled = false;
      button.textContent = "Enviar";
    }
  }

  function requestCard(request) {
    var card = el("article", "card");
    var main = el("div", "card-main");
    var top = el("div", "card-top");
    top.appendChild(el("p", "demand-id", request.id || "Novo"));
    top.appendChild(el("p", "badge badge-system", logic.systemLabel(request)));
    var tone = request.state === "approved" ? "done" : request.state === "rejected" ? "rejected" : "todo";
    top.appendChild(el("p", "badge badge-" + tone, request.status));
    main.appendChild(top);
    main.appendChild(el("h2", "title", request.title));
    var meta = [];
    if (request.person) meta.push(request.person);
    if (request.askedOn) meta.push("pedido em " + request.askedOn);
    if (meta.length) main.appendChild(el("p", "meta", meta.join(" · ")));
    if (request.detail) main.appendChild(el("p", "detail", request.detail));
    if (request.decidedBy || request.decidedOn || request.createdId) {
      var decision = [];
      if (request.decidedBy) decision.push(request.decidedBy);
      if (request.decidedOn) decision.push(request.decidedOn);
      var line = decision.join(" · ");
      if (request.createdId) line = (line ? line + " · " : "") + "item " + request.createdId;
      main.appendChild(el("p", "meta", line));
    }
    if (request.note) main.appendChild(el("p", "meta", request.note));
    card.appendChild(main);

    if (request.state === "pending") {
      var actions = el("div", "actions");
      var approve = document.createElement("button");
      approve.type = "button";
      approve.className = "btn-approve";
      approve.textContent = state.savingId === request.id ? "Salvando…" : "Aprovar";
      var reject = document.createElement("button");
      reject.type = "button";
      reject.className = "btn-reject";
      reject.textContent = "Recusar";
      var enabled = approvalsEnabled() && state.savingId !== request.id;
      approve.disabled = !enabled;
      reject.disabled = !enabled;
      approve.addEventListener("click", function () { decide("approve", request); });
      reject.addEventListener("click", function () { decide("reject", request); });
      actions.appendChild(approve);
      actions.appendChild(reject);
      card.appendChild(actions);
    }
    return card;
  }

  function renderApprovals() {
    state.listTail = "";
    if (els.updated) els.updated.hidden = false;
    if (els.resultMeta) els.resultMeta.classList.remove("is-compact");
    var requests = state.model.requests || [];
    var counts = logic.requestCounts(requests);
    document.querySelectorAll('[data-count="approval"]').forEach(function (node) {
      node.textContent = String(counts.pending);
      node.hidden = counts.pending === 0;
    });
    var queueButton = document.querySelector('[data-dock="demandas"]');
    if (queueButton) queueButton.classList.toggle("has-queue", counts.pending > 0);
    var requestMonths = monthsOf(requests);
    var month = demandMonthChoice(requestMonths);
    var system = systemChoice();
    var shown = logic.filterRequests(requests, state.query).filter(function (item) {
      return logic.inListMonth(item, month, logic.saoPauloToday()) && logic.matchesSystem(item, system);
    });
    var pending = shown.filter(function (item) { return item.state === "pending"; });
    var decided = shown.filter(function (item) { return item.state !== "pending"; });
    els.resultMeta.hidden = false;
    els.resultMeta.textContent = counts.pending === 1
      ? "1 pedido aguardando aprovação"
      : counts.pending + " pedidos aguardando aprovação";
    els.hint.hidden = true;
    els.q.placeholder = "ID ou pedido";
    els.searchWrap.hidden = false;
    var monthCustom = month !== defaultMonth(requestMonths);
    var systemCustom = system !== "todos";
    els.list.replaceChildren();
    els.list.appendChild(filterBar([
      filterSelect("Mês", monthSelectOptions(requestMonths), month, monthCustom, function (value) {
        rememberValue("demandMonth", "ujump-demand-month", value);
        renderApprovals();
      }),
      filterSelect("Sistema", systemSelectOptions(), system, systemCustom, function (value) {
        rememberValue("systemFilter", "ujump-system-filter", value);
        renderApprovals();
      }),
    ], false, monthCustom || systemCustom, function () {
      rememberValue("demandMonth", "ujump-demand-month", "");
      rememberValue("systemFilter", "ujump-system-filter", "todos");
      renderApprovals();
    }));
    var create = document.createElement("button");
    create.type = "button";
    create.className = "btn-complete";
    create.textContent = "Nova solicitação";
    create.addEventListener("click", openRequestSheet);
    els.list.appendChild(create);
    if (!approvalsEnabled()) {
      els.list.appendChild(el("p", "approve-note", "Os botões ficam desligados até o endereço /exec do Apps Script ser colado em config.js."));
    } else if (!storedPin()) {
      var pinNote = el("p", "approve-note", "Na primeira decisão, o app pede o PIN e guarda neste celular.");
      els.list.appendChild(pinNote);
    } else {
      var forget = document.createElement("button");
      forget.type = "button";
      forget.className = "linkish";
      forget.textContent = "Esquecer PIN deste celular";
      forget.addEventListener("click", function () {
        try { localStorage.removeItem("ujump-approval-pin"); } catch (e) { /* ignore */ }
        renderList();
      });
      els.list.appendChild(forget);
    }
    if (!state.model.requestsReady) {
      var missing = el("div", "empty");
      missing.appendChild(el("p", "empty-title", "A aba Solicitações ainda não está na planilha."));
      missing.appendChild(el("p", "", "No Apps Script, execute a função setupSolicitacoes."));
      els.list.appendChild(missing);
      return;
    }
    if (!shown.length) {
      var empty = el("div", "empty");
      empty.appendChild(el("p", "empty-title", state.query.trim() ? "Nenhum pedido encontrado." : "Nenhum pedido para aprovar."));
      els.list.appendChild(empty);
      return;
    }
    pending.forEach(function (item) { els.list.appendChild(requestCard(item)); });
    if (decided.length) {
      els.list.appendChild(el("p", "section-label", "Já decididas"));
      decided.forEach(function (item) { els.list.appendChild(requestCard(item)); });
    }
  }

  function dueGroups(items) {
    var order = [
      ["overdue", "Atrasadas"],
      ["today", "Hoje"],
      ["tomorrow", "Amanhã"],
      ["soon", "Esta semana"],
      ["later", "Depois"],
      ["confirm", "A confirmar"],
    ];
    var buckets = {};
    items.forEach(function (item) {
      var kind = (item.due && item.due.kind) || "confirm";
      if (kind === "missing" || kind === "empty" || kind === "text") kind = "confirm";
      if (!buckets[kind]) buckets[kind] = [];
      buckets[kind].push(item);
    });
    return order.filter(function (pair) { return buckets[pair[0]] && buckets[pair[0]].length; })
      .map(function (pair) { return { title: pair[1], items: buckets[pair[0]] }; });
  }

  function campaignPeriodChoice(months) {
    var stored = savedValue("campaignPeriod", "ujump-campaign-period");
    if (stored === "todos" || stored === "7" || stored === "30" || stored === "custom") return stored;
    if (stored && months.indexOf(stored) !== -1) return stored;
    return logic.defaultCampaignPeriod(months, logic.saoPauloToday());
  }

  function campaignAccountChoice(accounts) {
    var stored = savedValue("campaignAccount", "ujump-campaign-account");
    if (!stored || stored === "todos") return "todos";
    if (accounts.indexOf(stored) !== -1) return stored;
    return "todos";
  }

  function campaignTypeChoice() {
    var stored = savedValue("campaignType", "ujump-campaign-type");
    if (stored === "vendas" || stored === "mensagens" || stored === "engajamento" || stored === "todos") return stored;
    return "todos";
  }

  function campaignActiveOnlyChoice() {
    return savedValue("campaignActiveOnly", "ujump-campaign-active") === "1";
  }

  function formatCount(value) {
    return String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function moneyOrDash(value) {
    if (value == null || !isFinite(Number(value))) return "—";
    return logic.formatBRL(value);
  }

  function campaignKpis(pairs) {
    var row = el("div", "camp-kpis");
    pairs.forEach(function (pair) {
      var card = el("article", "camp-kpi");
      card.appendChild(el("p", "camp-kpi-label", pair[0]));
      card.appendChild(el("p", "camp-kpi-value", pair[1]));
      row.appendChild(card);
    });
    return row;
  }

  function campaignBlock(title, className, pairs) {
    var block = el("section", className);
    block.appendChild(el("h2", "group-label", title));
    block.appendChild(campaignKpis(pairs));
    return block;
  }

  function campaignDetail(day, mode) {
    if (!day) return "Toque numa barra para ver o dia.";
    var date = day.date.slice(0, 5);
    if (mode === "leads") {
      return date + " · Leads " + formatCount(day.mensagens.leads) + " · Investimento " + logic.formatBRL(day.mensagens.spend) + " · CPL " + moneyOrDash(day.cpl);
    }
    if (mode === "engajamento") {
      var reach = day.engajamento.reach > 0 ? day.engajamento.reach : day.engajamento.impressions;
      var reachLabel = day.engajamento.reach > 0 ? "Alcance " : "Impressões ";
      return date + " · Investimento " + logic.formatBRL(day.engajamento.spend) + " · Cliques " + formatCount(day.engajamento.clicks) + " · " + reachLabel + formatCount(reach) + " · CPC " + moneyOrDash(day.engageCpc);
    }
    if (mode === "geral") {
      return date + " · Vendas " + logic.formatBRL(day.vendas.spend) + " · Mensagens " + logic.formatBRL(day.mensagens.spend) + " · Engajamento " + logic.formatBRL(day.engajamento.spend);
    }
    return date + " · Vendas " + formatCount(day.vendas.sales) + " · Receita " + logic.formatBRL(day.vendas.revenue) + " · Investimento " + logic.formatBRL(day.vendas.spend) + " · ROAS " + logic.formatRatio(day.roas);
  }

  function mountCampaignChart(host, detail, days, mode) {
    host.replaceChildren();
    if (!days.length) {
      host.appendChild(el("p", "camp-empty", "Sem dias neste período."));
      detail.textContent = "";
      return;
    }
    var selected = state.campaignDay;
    if (selected < 0 || selected >= days.length) selected = days.length - 1;
    state.campaignDay = selected;
    detail.textContent = campaignDetail(days[selected], mode);
    var ns = "http://www.w3.org/2000/svg";
    var width = 360;
    var height = 188;
    var padL = 8;
    var padR = 8;
    var padT = 14;
    var padB = 28;
    var innerW = width - padL - padR;
    var innerH = height - padT - padB;
    var slot = innerW / days.length;
    var barW = Math.max(4, Math.min(16, slot * 0.55));
    function maxOf(pick) {
      var max = 0;
      days.forEach(function (day) { max = Math.max(max, pick(day) || 0); });
      return max || 1;
    }
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("class", "camp-chart");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Evolução diária das campanhas");
    var base = document.createElementNS(ns, "line");
    base.setAttribute("x1", String(padL));
    base.setAttribute("x2", String(width - padR));
    base.setAttribute("y1", String(padT + innerH));
    base.setAttribute("y2", String(padT + innerH));
    base.setAttribute("class", "camp-axis");
    svg.appendChild(base);
    var linePoints = [];
    days.forEach(function (day, index) {
      var cx = padL + slot * index + slot / 2;
      var x = cx - barW / 2;
      if (mode === "geral") {
        var max = maxOf(function (item) { return item.spend; });
        var parts = [["vendas", day.vendas.spend], ["mensagens", day.mensagens.spend], ["engajamento", day.engajamento.spend], ["outro", day.outro.spend]];
        var cursor = padT + innerH;
        parts.forEach(function (part) {
          var partH = (part[1] / max) * innerH;
          if (partH < 0.5) return;
          cursor -= partH;
          var rect = document.createElementNS(ns, "rect");
          rect.setAttribute("x", String(x));
          rect.setAttribute("y", String(cursor));
          rect.setAttribute("width", String(barW));
          rect.setAttribute("height", String(partH));
          rect.setAttribute("rx", "2");
          rect.setAttribute("class", "camp-bar is-" + part[0] + (index === selected ? " is-selected" : ""));
          svg.appendChild(rect);
        });
      } else {
        var bucket = mode === "leads" ? day.mensagens : mode === "engajamento" ? day.engajamento : day.vendas;
        var spend = bucket.spend;
        var extra = mode === "leads" ? bucket.leads : mode === "engajamento" ? bucket.clicks : bucket.revenue;
        var spendMax = maxOf(function (item) {
          if (mode === "leads") return item.mensagens.spend;
          if (mode === "engajamento") return item.engajamento.spend;
          return item.vendas.spend;
        });
        var extraMax = maxOf(function (item) {
          if (mode === "leads") return item.mensagens.leads;
          if (mode === "engajamento") return item.engajamento.clicks;
          return item.vendas.revenue;
        });
        var barH = (spend / spendMax) * innerH;
        var rect = document.createElementNS(ns, "rect");
        rect.setAttribute("x", String(x));
        rect.setAttribute("y", String(padT + innerH - barH));
        rect.setAttribute("width", String(barW));
        rect.setAttribute("height", String(Math.max(barH, 0)));
        rect.setAttribute("rx", "2");
        rect.setAttribute("class", "camp-bar " + (mode === "engajamento" ? "is-engajamento" : "is-spend") + (index === selected ? " is-selected" : ""));
        svg.appendChild(rect);
        var y = padT + innerH - (extra / extraMax) * innerH;
        linePoints.push(cx + "," + y);
        var dot = document.createElementNS(ns, "circle");
        dot.setAttribute("cx", String(cx));
        dot.setAttribute("cy", String(y));
        dot.setAttribute("r", index === selected ? "3.5" : "2.4");
        dot.setAttribute("class", "camp-dot" + (mode === "leads" ? " is-leads" : mode === "engajamento" ? " is-engage" : ""));
        svg.appendChild(dot);
      }
      var hit = document.createElementNS(ns, "rect");
      hit.setAttribute("x", String(padL + slot * index));
      hit.setAttribute("y", String(padT));
      hit.setAttribute("width", String(slot));
      hit.setAttribute("height", String(innerH));
      hit.setAttribute("class", "camp-hit");
      hit.addEventListener("click", function () {
        state.campaignDay = index;
        mountCampaignChart(host, detail, days, mode);
      });
      svg.appendChild(hit);
      var showLabel = days.length <= 8 || index === 0 || index === days.length - 1 || index % Math.ceil(days.length / 6) === 0;
      if (showLabel) {
        var label = document.createElementNS(ns, "text");
        label.setAttribute("x", String(cx));
        label.setAttribute("y", String(height - 8));
        label.setAttribute("text-anchor", "middle");
        label.setAttribute("class", "camp-label");
        label.textContent = day.date.slice(0, 5);
        svg.appendChild(label);
      }
    });
    if (linePoints.length) {
      var line = document.createElementNS(ns, "polyline");
      line.setAttribute("points", linePoints.join(" "));
      line.setAttribute("class", "camp-line" + (mode === "leads" ? " is-leads" : mode === "engajamento" ? " is-engage" : ""));
      svg.insertBefore(line, svg.querySelector(".camp-hit"));
    }
    host.appendChild(svg);
  }

  function campaignCard(group, showAccount) {
    var card = el("article", "card camp-card");
    var body = el("div", "card-main");
    var top = el("div", "card-top");
    if (showAccount && group.account) body.appendChild(el("p", "camp-account", group.account));
    top.appendChild(el("h2", "title camp-name", group.name));
    top.appendChild(el("p", "badge camp-type is-" + group.type, group.typeLabel));
    top.appendChild(el("p", "badge camp-status is-" + group.status, group.statusLabel));
    body.appendChild(top);
    var metrics = el("div", "camp-metrics");
    function add(label, value) {
      metrics.appendChild(el("span", "", label));
      metrics.appendChild(el("b", "", value));
    }
    add("Investimento", logic.formatBRL(group.spend));
    add("Cliques", formatCount(group.clicks));
    if (group.type === "vendas") {
      add("Vendas", formatCount(group.sales));
      add("Receita", logic.formatBRL(group.revenue));
      add("ROAS", logic.formatRatio(group.roas));
      add("CPA", moneyOrDash(group.cpa));
    } else if (group.type === "mensagens") {
      add("Leads WhatsApp", formatCount(group.leads));
      add("Custo por lead", moneyOrDash(group.cpl));
    } else {
      add("Alcance (soma dos dias)", formatCount(group.reach));
      add("CPC", moneyOrDash(group.cpc));
    }
    body.appendChild(metrics);
    if (group.status === "ativa") {
      var sets = logic.groupCreativeSets(logic.creativesForCampaign((state.model && state.model.creatives) || [], group.account, group.name), group.account, group.name);
      var hasSets = sets.some(function (set) { return (set.ads && set.ads.length) || set.name; });
      if (hasSets) body.appendChild(creativePreviewBlock(sets, group));
    }
    card.appendChild(body);
    return card;
  }

  function creativeSrc(url) {
    var file = logic.creativeAssetName(url);
    if (file && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
      return new URL("criativos/" + file, location.href).href;
    }
    return url;
  }

  function creativeKindLabel(kind) {
    if (kind === "video") return "Vídeo";
    if (kind === "carrossel") return "Carrossel";
    return "Imagem";
  }

  function cardMediaKind(card, adMedia) {
    if (card.media === "video" || card.media === "imagem") return card.media;
    if (adMedia === "video") return "video";
    var lower = String(card.mediaUrl || "").toLowerCase();
    if (/\.(mp4|webm|mov)(\?|#|$)/.test(lower)) return "video";
    return "imagem";
  }

  function closeCreativeLightbox() {
    var box = $("creative-lightbox");
    var media = $("creative-lightbox-media");
    if (!box || box.hidden) return;
    if (media) {
      media.querySelectorAll("video").forEach(function (video) {
        try { video.pause(); } catch (e) { /* ignore */ }
      });
      media.replaceChildren();
    }
    box.hidden = true;
  }

  function openCreativeLightbox(card, title) {
    var box = $("creative-lightbox");
    var media = $("creative-lightbox-media");
    var heading = $("creative-lightbox-title");
    if (!box || !media || !card) return;
    media.replaceChildren();
    if (heading) heading.textContent = title || card.ad || "Criativo";
    var kind = cardMediaKind(card, card.media);
    if (kind === "video") {
      var video = document.createElement("video");
      video.src = creativeSrc(card.mediaUrl);
      video.controls = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      video.preload = "metadata";
      if (card.coverUrl) video.poster = creativeSrc(card.coverUrl);
      media.appendChild(video);
    } else {
      var image = document.createElement("img");
      image.src = creativeSrc(card.mediaUrl);
      image.alt = title || card.ad || "Criativo";
      media.appendChild(image);
    }
    box.hidden = false;
    var close = $("creative-lightbox-close");
    if (close) close.focus();
  }

  function creativeMediaNode(card, adMedia, title) {
    var kind = cardMediaKind(card, adMedia);
    var frame = el("div", "camp-creative-frame is-" + kind);
    if (kind === "video") {
      var video = document.createElement("video");
      video.className = "camp-creative-video";
      video.src = creativeSrc(card.mediaUrl);
      video.controls = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      video.preload = "none";
      if (card.coverUrl) video.poster = creativeSrc(card.coverUrl);
      video.setAttribute("aria-label", title || "Vídeo do anúncio");
      frame.appendChild(video);
    } else {
      var image = document.createElement("img");
      image.className = "camp-creative-image";
      image.src = creativeSrc(card.mediaUrl);
      image.alt = title || "Imagem do anúncio";
      image.loading = "lazy";
      image.decoding = "async";
      frame.appendChild(image);
    }
    var expand = document.createElement("button");
    expand.type = "button";
    expand.className = "camp-creative-expand";
    expand.setAttribute("aria-label", "Abrir criativo maior");
    expand.textContent = "Ampliar";
    expand.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      openCreativeLightbox(card, title);
    });
    frame.appendChild(expand);
    if (kind !== "video") {
      frame.addEventListener("click", function () {
        openCreativeLightbox(card, title);
      });
    }
    return frame;
  }

  function creativePreviewBlock(sets, group) {
    var wrap = el("div", "camp-creatives");
    var grouped = (sets || []).some(function (set) { return set && set.name; });
    var adCount = 0;
    (sets || []).forEach(function (set) { adCount += (set.ads || []).length; });
    wrap.appendChild(el("p", "camp-creatives-label", adCount === 1 ? "Criativo" : "Criativos"));
    (sets || []).forEach(function (set) {
      if (!set) return;
      if ((!set.ads || !set.ads.length) && !set.name) return;
      var section = wrap;
      if (grouped) {
        section = el("div", "camp-creative-set" + (set.status === "pausada" ? " is-off" : ""));
        var setHead = el("div", "camp-creative-set-head");
        setHead.appendChild(el("p", "camp-creative-set-name", set.name || "Sem conjunto"));
        if (set.statusLabel) setHead.appendChild(el("p", "badge camp-status is-" + (set.status || "outro"), set.statusLabel));
        section.appendChild(setHead);
        wrap.appendChild(section);
      }
      if (!set.ads || !set.ads.length) {
        section.appendChild(el("p", "camp-creative-set-empty", "Nenhum criativo neste conjunto."));
        return;
      }
      set.ads.forEach(function (ad) {
        var block = el("div", "camp-creative");
        var head = el("div", "camp-creative-head");
        head.appendChild(el("p", "camp-creative-name", ad.ad || group.name));
        head.appendChild(el("p", "badge camp-creative-kind", creativeKindLabel(ad.media)));
        block.appendChild(head);
        var title = (ad.ad || group.name) + " · " + creativeKindLabel(ad.media);
        if (ad.media === "carrossel" || ad.cards.length > 1) {
          var rail = el("div", "camp-carousel");
          rail.setAttribute("role", "list");
          ad.cards.forEach(function (card, index) {
            var slide = el("div", "camp-carousel-card");
            slide.setAttribute("role", "listitem");
            slide.appendChild(creativeMediaNode(card, ad.media, title + " · " + (index + 1)));
            rail.appendChild(slide);
          });
          block.appendChild(rail);
        } else {
          block.appendChild(creativeMediaNode(ad.cards[0], ad.media, title));
        }
        section.appendChild(block);
      });
    });
    return wrap;
  }

  function renderCampanhas() {
    state.listTail = "";
    if (els.updated) els.updated.hidden = true;
    if (els.resultMeta) els.resultMeta.classList.remove("is-compact");
    els.hint.hidden = true;
    els.searchWrap.hidden = true;
    var all = (state.model && state.model.campaigns) || [];
    var months = logic.campaignMonths(all);
    var accounts = logic.campaignAccounts(all);
    var period = campaignPeriodChoice(months);
    var type = campaignTypeChoice();
    var account = campaignAccountChoice(accounts);
    var periodDefault = logic.defaultCampaignPeriod(months, logic.saoPauloToday());
    var periodCustom = period !== periodDefault;
    var typeCustom = type !== "todos";
    var accountCustom = account !== "todos";
    var activeOnly = campaignActiveOnlyChoice();
    if (period === "custom") {
      var defaults = logic.defaultCampaignRange(all, logic.saoPauloToday());
      if (!savedValue("campaignFrom", "ujump-campaign-from")) rememberValue("campaignFrom", "ujump-campaign-from", defaults.from);
      if (!savedValue("campaignTo", "ujump-campaign-to")) rememberValue("campaignTo", "ujump-campaign-to", defaults.to);
    }
    var from = savedValue("campaignFrom", "ujump-campaign-from");
    var to = savedValue("campaignTo", "ujump-campaign-to");
    var range = logic.campaignWindow(from, to);
    var stamp = logic.campaignStampLabel(state.model.campaignsUpdated || logic.campaignUpdated(all));
    els.resultMeta.hidden = false;
    els.resultMeta.textContent = stamp ? "Última atualização: " + stamp : "Sem atualização das campanhas";
    els.list.replaceChildren();
    els.list.appendChild(el("p", "camp-refresh-note", "Campanhas e criativos são atualizados todos os dias às 9h (horário de Brasília)."));
    var periodOptions = [{ id: "7", label: "Últimos 7 dias" }, { id: "30", label: "Últimos 30 dias" }].concat(months.map(function (label) {
      return { id: label, label: shortMonth(label) };
    })).concat([{ id: "custom", label: "Personalizado" }, { id: "todos", label: "Todos" }]);
    var selects = [
      filterSelect("Período", periodOptions, period, periodCustom, function (value) {
        rememberValue("campaignPeriod", "ujump-campaign-period", value);
        state.campaignDay = -1;
        renderCampanhas();
      }),
      filterSelect("Tipo", [
        { id: "todos", label: "Todos os tipos" },
        { id: "vendas", label: "Vendas (Site)" },
        { id: "mensagens", label: "Mensagens (WhatsApp)" },
        { id: "engajamento", label: "Engajamento" },
      ], type, typeCustom, function (value) {
        rememberValue("campaignType", "ujump-campaign-type", value);
        if (value === "vendas") state.campaignChart = "vendas";
        if (value === "mensagens") state.campaignChart = "leads";
        if (value === "engajamento") state.campaignChart = "engajamento";
        state.campaignDay = -1;
        renderCampanhas();
      }),
    ];
    if (accounts.length > 1) {
      selects.push(filterSelect("Conta", [{ id: "todos", label: "Todas as contas" }].concat(accounts.map(function (name) {
        return { id: name, label: name };
      })), account, accountCustom, function (value) {
        rememberValue("campaignAccount", "ujump-campaign-account", value);
        state.campaignDay = -1;
        renderCampanhas();
      }));
    }
    var bar = filterBar(selects, false, periodCustom || typeCustom || accountCustom || activeOnly, function () {
      rememberValue("campaignPeriod", "ujump-campaign-period", "");
      rememberValue("campaignType", "ujump-campaign-type", "todos");
      rememberValue("campaignAccount", "ujump-campaign-account", "todos");
      rememberValue("campaignFrom", "ujump-campaign-from", "");
      rememberValue("campaignTo", "ujump-campaign-to", "");
      rememberValue("campaignActiveOnly", "ujump-campaign-active", "");
      state.campaignDay = -1;
      renderCampanhas();
    });
    if (accounts.length > 1) bar.classList.add("has-account");
    if (period === "custom") {
      var dates = el("div", "camp-dates");
      function dateField(label, value, key, storage) {
        var field = document.createElement("label");
        field.appendChild(document.createTextNode(label));
        var input = document.createElement("input");
        input.type = "date";
        input.value = value || "";
        input.setAttribute("aria-label", label);
        input.addEventListener("change", function () {
          rememberValue(key, storage, input.value);
          state.campaignDay = -1;
          renderCampanhas();
        });
        field.appendChild(input);
        return field;
      }
      dates.appendChild(dateField("De", from, "campaignFrom", "ujump-campaign-from"));
      dates.appendChild(dateField("Até", to, "campaignTo", "ujump-campaign-to"));
      var clear = bar.querySelector(".filter-clear");
      if (clear) bar.insertBefore(dates, clear);
      else bar.appendChild(dates);
      if (range.swapped && range.start && range.end) {
        function brDate(date) {
          return String(date.getDate()).padStart(2, "0") + "/" + String(date.getMonth() + 1).padStart(2, "0") + "/" + date.getFullYear();
        }
        var note = el("p", "camp-range-note", "O início está depois do fim. Mostrando de " + brDate(range.start) + " a " + brDate(range.end) + ".");
        if (clear) bar.insertBefore(note, clear);
        else bar.appendChild(note);
      }
    }
    var activeToggle = document.createElement("button");
    activeToggle.type = "button";
    activeToggle.className = "camp-active-toggle" + (activeOnly ? " is-on" : "");
    activeToggle.textContent = "Só campanhas ativas";
    activeToggle.setAttribute("aria-pressed", activeOnly ? "true" : "false");
    activeToggle.addEventListener("click", function () {
      rememberValue("campaignActiveOnly", "ujump-campaign-active", activeOnly ? "" : "1");
      state.campaignDay = -1;
      renderCampanhas();
    });
    var clearFilters = bar.querySelector(".filter-clear");
    if (clearFilters) bar.insertBefore(activeToggle, clearFilters);
    else bar.appendChild(activeToggle);
    els.list.appendChild(bar);
    if (!state.model.campaignsReady) {
      els.list.appendChild(emptyState("A aba Campanhas ainda não está na planilha.", "Os números entram aqui quando a aba for publicada."));
      els.live.textContent = "Campanhas indisponíveis";
      return;
    }
    if (!all.length) {
      els.list.appendChild(emptyState("A aba Campanhas ainda está vazia.", "Quando houver dias lançados, o resumo e o gráfico aparecem aqui."));
      els.live.textContent = "Nenhuma campanha";
      return;
    }
    var rows = logic.filterCampaigns(all, period, type, logic.saoPauloToday(), { account: account, from: from, to: to });
    if (!rows.length) {
      els.list.appendChild(emptyState("Nenhuma campanha neste período.", "Troque o período ou o tipo."));
      els.live.textContent = "Nenhuma campanha no filtro";
      return;
    }
    if (activeOnly) {
      rows = logic.filterActiveCampaigns(rows);
      if (!rows.length) {
        els.list.appendChild(emptyState("Nenhuma campanha ativa neste período.", "Desligue o filtro de ativas ou troque o período."));
        els.live.textContent = "Nenhuma campanha ativa no filtro";
        return;
      }
      els.list.appendChild(el("p", "camp-active-note", "Resumo, gráfico e lista mostram só as campanhas ativas."));
    }
    var summary = logic.campaignSummary(rows);
    var audienceLabel = summary.reach > 0 ? "Alcance (soma dos dias)" : "Impressões";
    var audience = summary.reach > 0 ? summary.reach : summary.impressions;
    els.list.appendChild(campaignBlock("Resumo geral", "camp-block", [
      ["Investimento", logic.formatBRL(summary.spend)],
      ["Cliques", formatCount(summary.clicks)],
      [audienceLabel, formatCount(audience)],
    ]));
    function tone(id) {
      if (!type || type === "todos") return "camp-block";
      return "camp-block " + (type === id ? "is-on" : "is-dim");
    }
    var engageLabel = summary.engageReach > 0 ? "Alcance (soma dos dias)" : "Impressões";
    var engageAudience = summary.engageReach > 0 ? summary.engageReach : summary.engageImpressions;
    var split = el("div", "camp-split");
    split.appendChild(campaignBlock("Vendas (Site de compra)", tone("vendas"), [
      ["Vendas", formatCount(summary.sales)],
      ["Receita", logic.formatBRL(summary.revenue)],
      ["ROAS", logic.formatRatio(summary.roas)],
      ["CPA", moneyOrDash(summary.cpa)],
    ]));
    split.appendChild(campaignBlock("Mensagens / Leads (WhatsApp)", tone("mensagens"), [
      ["Leads", formatCount(summary.leads)],
      ["Investimento", logic.formatBRL(summary.messageSpend)],
      ["Custo por lead", moneyOrDash(summary.cpl)],
    ]));
    split.appendChild(campaignBlock("Engajamento", tone("engajamento"), [
      ["Investimento", logic.formatBRL(summary.engageSpend)],
      ["Cliques", formatCount(summary.engageClicks)],
      [engageLabel, formatCount(engageAudience)],
      ["CPC", moneyOrDash(summary.engageCpc)],
    ]));
    els.list.appendChild(split);

    var chartCard = el("section", "camp-chart-card");
    var switcher = el("div", "camp-switch");
    [["vendas", "Vendas (Site)"], ["leads", "Leads (WhatsApp)"], ["engajamento", "Engajamento"], ["geral", "Investimento Geral"]].forEach(function (pair) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = state.campaignChart === pair[0] ? "is-on" : "";
      button.textContent = pair[1];
      button.addEventListener("click", function () {
        state.campaignChart = pair[0];
        state.campaignDay = -1;
        renderCampanhas();
      });
      switcher.appendChild(button);
    });
    chartCard.appendChild(switcher);
    var legends = {
      leads: "Barras: investimento em mensagens. Linha: leads.",
      engajamento: "Barras: investimento em engajamento. Linha: cliques.",
      geral: "Verde: vendas. Azul: mensagens. Laranja: engajamento.",
      vendas: "Barras: investimento em vendas. Linha: receita.",
    };
    var legend = el("p", "camp-legend", legends[state.campaignChart] || legends.vendas);
    chartCard.appendChild(legend);
    var plot = el("div", "camp-plot");
    var detail = el("p", "camp-detail");
    chartCard.appendChild(plot);
    chartCard.appendChild(detail);
    els.list.appendChild(chartCard);
    mountCampaignChart(plot, detail, logic.campaignDays(rows), state.campaignChart);

    els.list.appendChild(el("h2", "group-label", "Desempenho por campanha"));
    logic.campaignGroups(rows).forEach(function (group) {
      els.list.appendChild(campaignCard(group, accounts.length > 1));
    });
    els.live.textContent = "Campanhas. Investimento " + logic.formatBRL(summary.spend) + ".";
  }

  var CAL_MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  var CAL_DAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
  var CAL_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  var CAL_HEADS = ["D", "S", "T", "Q", "Q", "S", "S"];

  function calendarModeChoice() {
    var stored = savedValue("calendarMode", "ujump-calendar-mode");
    if (stored === "semana" || stored === "dia" || stored === "mes") return stored;
    return "mes";
  }

  function calendarStatusChoice() {
    var stored = savedValue("calendarStatus", "ujump-calendar-status");
    if (stored === "executar" || stored === "executadas" || stored === "todas") return stored;
    return "todas";
  }

  function calendarSystemChoice() {
    var stored = savedValue("calendarSystem", "ujump-calendar-system");
    if (!stored || stored === "todos") return "todos";
    if (logic.SYSTEMS.indexOf(stored) !== -1) return stored;
    return "todos";
  }

  function parseIsoDay(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (!match) return null;
    var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return null;
    return date;
  }

  function isoDay(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }

  function calendarFocus() {
    return parseIsoDay(savedValue("calendarDay", "ujump-calendar-day")) || logic.saoPauloToday();
  }

  function rememberCalendarDay(date) {
    rememberValue("calendarDay", "ujump-calendar-day", isoDay(date));
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function startOfWeek(date) {
    var start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    start.setDate(start.getDate() - start.getDay());
    return start;
  }

  function shiftCalendar(date, mode, delta) {
    var next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (mode === "mes") next.setMonth(next.getMonth() + delta);
    else if (mode === "semana") next.setDate(next.getDate() + delta * 7);
    else next.setDate(next.getDate() + delta);
    return next;
  }

  function calendarHeading(date, mode) {
    if (mode === "dia") return CAL_DAYS[date.getDay()] + ", " + String(date.getDate()).padStart(2, "0") + "/" + String(date.getMonth() + 1).padStart(2, "0");
    if (mode === "semana") {
      var start = startOfWeek(date);
      var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
      return String(start.getDate()).padStart(2, "0") + "/" + String(start.getMonth() + 1).padStart(2, "0") + " – " + String(end.getDate()).padStart(2, "0") + "/" + String(end.getMonth() + 1).padStart(2, "0");
    }
    return CAL_MONTHS[date.getMonth()] + " " + date.getFullYear();
  }

  function calendarInView(entry, focus, mode) {
    var date = parseIsoDay(entry.dayKey);
    if (!date) return false;
    if (mode === "dia") return sameDay(date, focus);
    if (mode === "semana") {
      var start = startOfWeek(focus);
      var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      return date >= start && date < end;
    }
    return date.getFullYear() === focus.getFullYear() && date.getMonth() === focus.getMonth();
  }

  function calendarCard(entry) {
    var real = null;
    (state.model.items || []).forEach(function (item) {
      if (item.id && item.id === entry.id) real = item;
    });
    if (real) return renderCard(real);
    return renderCard({
      id: entry.id,
      title: entry.title,
      status: entry.status,
      closed: true,
      system: entry.system,
      dueRaw: entry.dueRaw,
      registered: entry.registered,
      next: entry.next,
      due: logic.dueForItem(entry.dueRaw || entry.date, true),
      attachments: [],
      order: 0,
    });
  }

  function calendarMarks(entries) {
    var todo = 0;
    var done = 0;
    entries.forEach(function (entry) {
      if (entry.closed) done += 1;
      else todo += 1;
    });
    var marks = el("span", "cal-dots");
    if (todo) {
      var open = el("span", "cal-mark is-todo");
      open.appendChild(el("i", ""));
      if (todo > 1) open.appendChild(el("b", "", String(todo)));
      marks.appendChild(open);
    }
    if (done) {
      var closed = el("span", "cal-mark is-done");
      closed.appendChild(el("i", ""));
      if (done > 1) closed.appendChild(el("b", "", String(done)));
      marks.appendChild(closed);
    }
    return marks;
  }

  function renderCalendario() {
    state.listTail = "";
    if (els.updated) els.updated.hidden = true;
    if (els.resultMeta) {
      els.resultMeta.classList.remove("is-compact");
      els.resultMeta.hidden = true;
    }
    els.hint.hidden = true;
    els.searchWrap.hidden = true;
    var focus = calendarFocus();
    var mode = calendarModeChoice();
    var status = calendarStatusChoice();
    var system = calendarSystemChoice();
    var today = logic.saoPauloToday();
    var entries = logic.calendarEntries(state.model.items || [], state.model.doneLog || []);
    var bySystem = entries.filter(function (entry) { return logic.matchesSystem(entry, system); });
    var visible = bySystem.filter(function (entry) {
      if (status === "executar") return !entry.closed;
      if (status === "executadas") return entry.closed;
      return true;
    });
    var inWindow = bySystem.filter(function (entry) { return calendarInView(entry, focus, mode); });
    var todoCount = inWindow.filter(function (entry) { return !entry.closed; }).length;
    var doneCount = inWindow.filter(function (entry) { return entry.closed; }).length;
    var shown = visible.filter(function (entry) { return calendarInView(entry, focus, mode); });
    var undated = visible.filter(function (entry) { return !entry.dayKey; });
    var byDay = {};
    shown.forEach(function (entry) {
      if (!byDay[entry.dayKey]) byDay[entry.dayKey] = [];
      byDay[entry.dayKey].push(entry);
    });

    els.list.replaceChildren();
    var modes = el("div", "cal-modes");
    [["mes", "Mês"], ["semana", "Semana"], ["dia", "Dia"]].forEach(function (pair) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = mode === pair[0] ? "is-on" : "";
      button.textContent = pair[1];
      button.addEventListener("click", function () {
        rememberValue("calendarMode", "ujump-calendar-mode", pair[0]);
        renderCalendario();
      });
      modes.appendChild(button);
    });
    els.list.appendChild(modes);

    var nav = el("div", "cal-nav");
    function step(delta) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "cal-step";
      button.setAttribute("aria-label", delta < 0 ? "Anterior" : "Próximo");
      button.textContent = delta < 0 ? "‹" : "›";
      button.addEventListener("click", function () {
        rememberCalendarDay(shiftCalendar(focus, mode, delta));
        renderCalendario();
      });
      return button;
    }
    nav.appendChild(step(-1));
    nav.appendChild(el("p", "cal-heading", calendarHeading(focus, mode)));
    nav.appendChild(step(1));
    var todayButton = document.createElement("button");
    todayButton.type = "button";
    todayButton.className = "cal-today" + (sameDay(focus, today) ? " is-on" : "");
    todayButton.textContent = "Hoje";
    todayButton.addEventListener("click", function () {
      rememberCalendarDay(today);
      renderCalendario();
    });
    nav.appendChild(todayButton);
    els.list.appendChild(nav);

    els.list.appendChild(filterBar([
      filterSelect("Status", [
        { id: "todas", label: "Todas" },
        { id: "executar", label: "A executar" },
        { id: "executadas", label: "Executadas" },
      ], status, status !== "todas", function (value) {
        rememberValue("calendarStatus", "ujump-calendar-status", value);
        renderCalendario();
      }),
      filterSelect("Sistema", [{ id: "todos", label: "Todos os sistemas" }].concat(logic.SYSTEMS.map(function (name) {
        return { id: name, label: name };
      })), system, system !== "todos", function (value) {
        rememberValue("calendarSystem", "ujump-calendar-system", value);
        renderCalendario();
      }),
    ], false, status !== "todas" || system !== "todos", function () {
      rememberValue("calendarStatus", "ujump-calendar-status", "todas");
      rememberValue("calendarSystem", "ujump-calendar-system", "todos");
      renderCalendario();
    }));

    var counts = el("div", "cal-counts");
    function countButton(id, label, className) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = className + (status === id ? " is-on" : "");
      button.textContent = label;
      button.addEventListener("click", function () {
        rememberValue("calendarStatus", "ujump-calendar-status", status === id ? "todas" : id);
        renderCalendario();
      });
      counts.appendChild(button);
    }
    countButton("executar", todoCount + " a executar", "is-todo");
    countButton("executadas", doneCount + " executadas", "is-done");
    els.list.appendChild(counts);

    function pickDay(date) {
      rememberCalendarDay(date);
      if (mode === "semana") state.calendarScroll = isoDay(date);
      renderCalendario();
    }

    if (mode === "mes") {
      var grid = el("div", "cal-grid");
      CAL_HEADS.forEach(function (label) { grid.appendChild(el("span", "cal-dow", label)); });
      var first = new Date(focus.getFullYear(), focus.getMonth(), 1);
      var cursor = startOfWeek(first);
      var weeks = 6;
      var lastWeek = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 35);
      if (lastWeek.getMonth() !== focus.getMonth()) weeks = 5;
      for (var i = 0; i < weeks * 7; i++) {
        var day = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + i);
        var key = isoDay(day);
        var button = document.createElement("button");
        button.type = "button";
        button.className = "cal-day" + (day.getMonth() !== focus.getMonth() ? " is-out" : "") + (sameDay(day, today) ? " is-today" : "") + (sameDay(day, focus) ? " is-selected" : "");
        button.appendChild(el("span", "cal-num", String(day.getDate())));
        button.appendChild(calendarMarks(byDay[key] || []));
        button.addEventListener("click", function (chosen) {
          return function () { pickDay(chosen); };
        }(day));
        grid.appendChild(button);
      }
      els.list.appendChild(grid);
      els.list.appendChild(el("h2", "group-label", CAL_DAYS[focus.getDay()] + ", " + String(focus.getDate()).padStart(2, "0") + "/" + String(focus.getMonth() + 1).padStart(2, "0")));
      var agenda = byDay[isoDay(focus)] || [];
      if (!agenda.length) els.list.appendChild(emptyState("Nenhuma demanda neste dia.", ""));
      else agenda.forEach(function (entry) { els.list.appendChild(calendarCard(entry)); });
    } else if (mode === "semana") {
      var weekStart = startOfWeek(focus);
      var strip = el("div", "cal-week");
      for (var w = 0; w < 7; w++) {
        var weekDay = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + w);
        var weekKey = isoDay(weekDay);
        var chip = document.createElement("button");
        chip.type = "button";
        chip.className = "cal-week-day" + (sameDay(weekDay, today) ? " is-today" : "") + (sameDay(weekDay, focus) ? " is-selected" : "");
        chip.appendChild(el("span", "cal-dow", CAL_SHORT[weekDay.getDay()]));
        chip.appendChild(el("span", "cal-num", String(weekDay.getDate())));
        chip.appendChild(calendarMarks(byDay[weekKey] || []));
        chip.addEventListener("click", function (chosen) {
          return function () { pickDay(chosen); };
        }(weekDay));
        strip.appendChild(chip);
      }
      els.list.appendChild(strip);
      for (var d = 0; d < 7; d++) {
        var listed = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + d);
        var listKey = isoDay(listed);
        var section = el("section", "cal-week-block");
        section.id = "cal-day-" + listKey;
        section.appendChild(el("h2", "group-label", CAL_SHORT[listed.getDay()] + " " + String(listed.getDate()).padStart(2, "0") + "/" + String(listed.getMonth() + 1).padStart(2, "0")));
        var dayItems = byDay[listKey] || [];
        if (!dayItems.length) section.appendChild(el("p", "cal-quiet", "Nenhuma demanda neste dia."));
        else dayItems.forEach(function (entry) { section.appendChild(calendarCard(entry)); });
        els.list.appendChild(section);
      }
    } else {
      var dayItems = byDay[isoDay(focus)] || [];
      if (!dayItems.length) els.list.appendChild(emptyState("Nenhuma demanda neste dia.", "Use as setas para ver o dia ao lado."));
      else dayItems.forEach(function (entry) { els.list.appendChild(calendarCard(entry)); });
    }

    if (undated.length) {
      var toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "cal-undated";
      toggle.textContent = "Sem data (" + undated.length + ")";
      toggle.setAttribute("aria-expanded", state.calendarUndated ? "true" : "false");
      toggle.addEventListener("click", function () {
        state.calendarUndated = !state.calendarUndated;
        renderCalendario();
      });
      els.list.appendChild(toggle);
      if (state.calendarUndated) undated.forEach(function (entry) { els.list.appendChild(calendarCard(entry)); });
    }

    if (state.calendarScroll) {
      var targetId = "cal-day-" + state.calendarScroll;
      state.calendarScroll = "";
      var target = document.getElementById(targetId);
      if (target && target.scrollIntoView) target.scrollIntoView({ block: "start" });
    }
    els.live.textContent = "Calendário. " + todoCount + " a executar e " + doneCount + " executadas.";
  }

  function visibleItems() {
    return logic.filterItems(state.model.items, state.filter, state.query);
  }

  function renderList() {
    var items = state.model.items;
    var totals = logic.counts(items);
    var approval = logic.requestCounts(state.model.requests || []);
    document.querySelectorAll("[data-count]").forEach(function (node) {
      var key = node.getAttribute("data-count");
      if (key === "approval") {
        node.textContent = String(approval.pending);
        node.hidden = approval.pending === 0;
      }
    });
    els.app.classList.toggle("is-resumo", state.filter === "resumo");
    els.app.classList.toggle("is-campanhas", state.filter === "campanhas");
    els.app.classList.toggle("is-calendario", state.filter === "calendario");
    if (state.filter === "resumo") {
      renderResumo();
      return;
    }
    if (state.filter === "financeiro") {
      renderFinanceiro();
      return;
    }
    if (state.filter === "campanhas") {
      renderCampanhas();
      return;
    }
    if (state.filter === "calendario") {
      renderCalendario();
      return;
    }
    if (state.filter === "atividade") {
      renderAtividade();
      return;
    }
    if (state.filter === "aprovar") {
      renderApprovals();
      els.live.textContent = els.resultMeta.textContent;
      return;
    }
    els.q.placeholder = "ID ou demanda";
    els.searchWrap.hidden = false;
    var pool = visibleItems();
    var months = monthsOf(pool);
    var month = demandMonthChoice(months);
    var system = systemChoice();
    var shown = pool.filter(function (item) {
      return logic.inListMonth(item, month, logic.saoPauloToday()) && logic.matchesSystem(item, system);
    }).map(function (item) {
      if (month === "todos" || logic.listMonth(item) === month || item.closed) return item;
      var copy = {};
      for (var key in item) copy[key] = item[key];
      copy.lateCarry = true;
      return copy;
    });
    if (state.filter === "ativas" && state.urgency) {
      shown = shown.filter(function (item) {
        var kind = item.due && item.due.kind;
        if (state.urgency === "confirm") return kind === "confirm" || kind === "empty" || kind === "missing";
        return kind === state.urgency;
      });
    }
    var filterLabel = state.filter === "ativas" ? "ativas" : state.filter === "concluidas" ? "concluídas" : "no total";
    var activeShown = shown.filter(function (item) { return !item.closed; });
    var overdueCount = activeShown.filter(function (item) { return item.due && item.due.kind === "overdue"; }).length;
    var todayCount = activeShown.filter(function (item) { return item.due && item.due.kind === "today"; }).length;
    var tomorrowCount = activeShown.filter(function (item) { return item.due && item.due.kind === "tomorrow"; }).length;
    els.hint.hidden = true;
    els.hint.textContent = "";
    els.resultMeta.classList.toggle("is-compact", state.filter === "ativas");
    if (state.filter === "ativas") {
      var tail = [];
      if (state.query.trim()) {
        tail.push(shown.length === 1 ? "1 resultado" : shown.length + " resultados");
      } else {
        if (overdueCount > 0) tail.push(overdueCount === 1 ? "1 atrasada" : overdueCount + " atrasadas");
        else if (todayCount > 0) tail.push(todayCount === 1 ? "1 hoje" : todayCount + " hoje");
        else if (tomorrowCount > 0) tail.push(tomorrowCount === 1 ? "1 amanhã" : tomorrowCount + " amanhã");
        tail.push(shown.length === 1 ? "1 ativa" : shown.length + " ativas");
      }
      state.listTail = tail.join(" · ");
      els.updated.hidden = true;
      els.resultMeta.hidden = false;
      els.resultMeta.textContent = syncLabel() + " · " + state.listTail;
    } else {
      state.listTail = "";
      els.updated.hidden = false;
      if (state.query.trim()) {
        els.resultMeta.textContent = shown.length === 1 ? "1 resultado" : shown.length + " resultados";
      } else if (state.filter === "concluidas") {
        els.resultMeta.textContent = shown.length === 1 ? "1 demanda concluída" : shown.length + " demandas concluídas";
      } else {
        els.resultMeta.textContent = shown.length === 1 ? "1 demanda" : shown.length + " demandas";
      }
      els.resultMeta.hidden = false;
    }

    var monthCustom = month !== defaultMonth(months);
    var systemCustom = system !== "todos";
    var prazoCustom = state.filter === "ativas" && !!state.urgency;
    els.list.replaceChildren();
    els.list.appendChild(filterBar([
      filterSelect("Mês", monthSelectOptions(months), month, monthCustom, function (value) {
        rememberValue("demandMonth", "ujump-demand-month", value);
        renderList();
      }),
      filterSelect("Sistema", systemSelectOptions(), system, systemCustom, function (value) {
        rememberValue("systemFilter", "ujump-system-filter", value);
        renderList();
      }),
    ].concat(state.filter === "ativas" ? [
      filterSelect("Prazo", prazoOptions(), state.urgency || "", prazoCustom, function (value) {
        state.urgency = value;
        rememberView();
        renderList();
      }),
    ] : []), state.filter === "ativas", monthCustom || systemCustom || prazoCustom, function () {
      rememberValue("demandMonth", "ujump-demand-month", "");
      rememberValue("systemFilter", "ujump-system-filter", "todos");
      state.urgency = "";
      rememberView();
      renderList();
    }));
    var fragment = document.createDocumentFragment();
    if (!shown.length) {
      els.list.appendChild(fragment);
      els.list.appendChild(emptyState(
        state.query.trim() ? "Nenhuma demanda encontrada." : "Nenhuma demanda nesta lista.",
        state.query.trim() ? "Tente outro termo ou limpe a busca." : ""
      ));
      return;
    }
    if (state.filter === "ativas") {
      dueGroups(shown).forEach(function (group) {
        fragment.appendChild(el("h2", "group-label", group.title));
        group.items.forEach(function (item) { fragment.appendChild(renderCard(item)); });
      });
    } else {
      shown.forEach(function (item) { fragment.appendChild(renderCard(item)); });
    }
    els.list.appendChild(fragment);
    els.live.textContent = els.resultMeta.textContent + " " + filterLabel;
  }

  function openDetail(id) {
    state.detailId = id;
    state.view = "";
    rememberView();
    render();
  }

  function paintPinDots() {
    var dots = document.getElementById("pin-dots");
    if (!dots) return;
    var marks = dots.querySelectorAll("i");
    if (marks.length !== 4) {
      dots.replaceChildren();
      for (var i = 0; i < 4; i++) dots.appendChild(document.createElement("i"));
      marks = dots.querySelectorAll("i");
    }
    for (var n = 0; n < marks.length; n++) {
      marks[n].className = n < state.loginPin.length ? "on" : "";
    }
  }

  function setLoginWaiting(on) {
    var dots = document.getElementById("pin-dots");
    var pad = document.querySelector(".gate .pad");
    var status = document.getElementById("login-status");
    if (dots) dots.classList.toggle("is-wait", on);
    if (pad) pad.classList.toggle("is-off", on);
    if (status) status.textContent = on ? "Entrando…" : "";
  }

  function warmLogin() {
    if (state.loginWarmed) return;
    state.loginWarmed = true;
    callApproval({ action: "health", id: "health", name: "", pin: "", comment: "" }).then(function (health) {
      state.scriptVersion = (health && health.version) || "";
    }).catch(function () { /* o próximo PIN tenta mesmo assim */ });
  }

  function shakePin(message) {
    var dots = document.getElementById("pin-dots");
    if (dots) {
      dots.classList.remove("is-wait");
      dots.classList.remove("is-shake");
      void dots.offsetWidth;
      dots.classList.add("is-shake");
    }
    setTimeout(function () {
      state.loginPin = "";
      paintPinDots();
    }, 420);
    showToast(message, "err");
  }

  function renderLogin() {
    els.app.classList.remove("is-resumo");
    els.app.classList.add("is-locked");
    els.searchWrap.hidden = true;
    els.progress.hidden = true;
    els.hint.hidden = true;
    els.resultMeta.hidden = true;
    els.list.replaceChildren();
    var gate = el("section", "gate");
    gate.appendChild(el("h1", "", "Demandas"));
    gate.appendChild(el("p", "sub", "Entre com o seu PIN"));
    var dots = el("div", "pin-dots");
    dots.id = "pin-dots";
    gate.appendChild(dots);
    gate.appendChild(el("p", "login-status", ""));
    gate.lastChild.id = "login-status";
    var pad = el("div", "pad");
    var startEvent = window.PointerEvent ? "pointerdown" : "touchstart";
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "ok"].forEach(function (key) {
      var button = document.createElement("button");
      button.type = "button";
      if (key === "del") {
        button.className = "pad-ghost";
        button.setAttribute("aria-label", "Apagar");
        button.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H8l-5-5 5-5z"/><path d="m11 11 4 4M15 11l-4 4"/></svg>';
      } else if (key === "ok") {
        button.className = "pad-ok";
        button.setAttribute("aria-label", "Entrar");
        button.textContent = "OK";
      } else {
        button.textContent = key;
      }
      button.addEventListener(startEvent, function (event) {
        event.preventDefault();
        button.classList.add("is-down");
        pressPin(key);
      });
      button.addEventListener("pointerup", function () { button.classList.remove("is-down"); });
      button.addEventListener("pointercancel", function () { button.classList.remove("is-down"); });
      button.addEventListener("pointerleave", function () { button.classList.remove("is-down"); });
      pad.appendChild(button);
    });
    gate.appendChild(pad);
    els.list.appendChild(gate);
    paintPinDots();
    warmLogin();
  }

  function pressPin(key) {
    if (state.loginBusy) return;
    if (key === "del") state.loginPin = state.loginPin.slice(0, -1);
    else if (key === "ok") {
      submitLogin(state.loginPin);
      return;
    } else if (state.loginPin.length < 4) {
      state.loginPin += key;
      paintPinDots();
      if (state.loginPin.length === 4) submitLogin(state.loginPin);
      return;
    }
    paintPinDots();
  }

  function nameRequired(result) {
    var code = result && result.code ? String(result.code) : "";
    if (code === "name" || code === "nome") return true;
    var message = (result && (result.error || result.message)) || "";
    return /informe o nome|nome obrigat|precisa do nome|pede o nome|falta o nome/i.test(message);
  }

  function loginMessage(result) {
    var message = (result && (result.error || result.message)) || "";
    if (nameRequired(result)) return "O script publicado ainda pede o nome. Atualize o Code.gs e publique de novo.";
    if ((result && result.code === "pin") || /pin incorreto/i.test(message)) return "PIN incorreto, digite novamente";
    if (!message && result && result.ok === false) return "PIN incorreto, digite novamente";
    return message || "Não entrou";
  }

  async function submitLogin(pin) {
    if (state.loginBusy) return;
    if (!pin) {
      shakePin("Informe o PIN");
      return;
    }
    state.loginBusy = true;
    state.loginAttempt = (state.loginAttempt || 0) + 1;
    var attempt = state.loginAttempt;
    setLoginWaiting(true);
    var timedOut = false;
    var timer = setTimeout(function () {
      if (attempt !== state.loginAttempt) return;
      timedOut = true;
      state.loginAttempt += 1;
      state.loginBusy = false;
      setLoginWaiting(false);
      shakePin("Sem resposta, tente de novo");
    }, 15000);
    try {
      var result = await callApproval({ action: "login", id: "login", name: "", pin: pin, comment: "" });
      if (timedOut || attempt !== state.loginAttempt) return;
      clearTimeout(timer);
      setLoginWaiting(false);
      if (!result || result.ok === false) {
        shakePin(loginMessage(result));
        return;
      }
      state.session = { name: result.name || "", pin: pin, role: result.role || "aprovador" };
      try { localStorage.setItem("ujump-session", JSON.stringify(state.session)); } catch (e) { /* ignore */ }
      state.loginPin = "";
      state.view = "";
      var pending = state.pendingLink || "";
      state.pendingLink = "";
      showToast("Olá, " + state.session.name, "ok");
      document.documentElement.classList.remove("needs-login");
      if (els.app) els.app.classList.remove("is-locked");
      showSkeleton();
      if (pending) openLinkedDemand(pending);
      await requestRefresh();
    } catch (error) {
      if (timedOut || attempt !== state.loginAttempt) return;
      clearTimeout(timer);
      setLoginWaiting(false);
      shakePin(loginMessage(error) || "Não entrou");
    } finally {
      if (!timedOut && attempt === state.loginAttempt) state.loginBusy = false;
    }
  }

  function renderDetail() {
    var item = null;
    (state.model.items || []).forEach(function (candidate) {
      if (candidate.id === state.detailId) item = candidate;
    });
    if (!item) {
      var extra = null;
      (state.model.doneLog || []).forEach(function (done) {
        if (done.id === state.detailId) extra = done;
      });
      if (!extra) {
        state.detailId = "";
        renderList();
        return;
      }
      item = {
        id: extra.id,
        title: extra.title || "Sem título",
        status: extra.status || "Concluído",
        closed: true,
        system: extra.system || "",
        dueRaw: extra.date || "",
        registered: "",
        next: "",
        due: logic.dueForItem(extra.date || "", true),
        attachments: extra.attachments || [],
        order: 0,
      };
    }
    els.app.classList.remove("is-resumo");
    els.searchWrap.hidden = true;
    els.progress.hidden = true;
    els.hint.hidden = true;
    els.resultMeta.hidden = true;
    els.title.textContent = item.id;
    els.sub.hidden = false;
    els.sub.textContent = item.title;
    els.list.replaceChildren();
    var back = document.createElement("button");
    back.type = "button";
    back.className = "back";
    back.textContent = "Voltar";
    back.addEventListener("click", function () {
      state.detailId = "";
      render();
    });
    els.list.appendChild(back);
    var facts = el("article", "card");
    var body = el("div", "card-main");
    body.appendChild(el("p", "field-label", "Situação"));
    body.appendChild(el("p", "title", item.status));
    if (item.notDone) body.appendChild(el("p", "badge badge-rejected", "Não realizada"));
    body.appendChild(el("p", "field-label", "Prazo"));
    body.appendChild(renderDue(item.due, item.closed));
    if (item.registered) {
      body.appendChild(el("p", "field-label", "Registro"));
      body.appendChild(el("p", "detail", item.registered));
    }
    if (item.next) {
      body.appendChild(el("p", "field-label", "Próximo passo"));
      body.appendChild(el("p", "detail", item.next));
    }
    facts.appendChild(body);
    els.list.appendChild(facts);
    var files = mergedAttachments(item);
    if (files.length) els.list.appendChild(attachmentCard(files));
    var timeline = el("div", "timeline");
    timeline.appendChild(el("h2", "group-label", "Histórico"));
    historyOf(item).forEach(function (event) {
      var step = el("article", "card");
      var inner = el("div", "card-main");
      inner.appendChild(el("p", "field-label", event.when || "Data não informada"));
      inner.appendChild(el("p", "detail", event.text));
      step.appendChild(inner);
      timeline.appendChild(step);
    });
    els.list.appendChild(timeline);
    if (!item.closed) {
      var finish = document.createElement("button");
      finish.type = "button";
      finish.className = "btn-complete";
      finish.textContent = "Concluir";
      finish.disabled = !approvalsEnabled();
      finish.addEventListener("click", function () { decide("complete", item); });
      els.list.appendChild(finish);
    }
  }

  function historyOf(item) {
    var events = [];
    if (item.registered) events.push({ when: item.registered, text: "Registrada em acompanhamento" });
    (state.model.requests || []).forEach(function (request) {
      if (request.createdId !== item.id && request.id !== item.id) return;
      if (request.person || request.askedOn) {
        events.push({ when: request.askedOn, text: "Pedida por " + (request.person || "alguém") });
      }
      if (request.decidedBy || request.decidedOn) {
        events.push({ when: request.decidedOn, text: (request.state === "rejected" ? "Recusada" : "Aprovada") + " por " + (request.decidedBy || "não informado") });
      }
      if (request.note) events.push({ when: request.decidedOn, text: request.note });
    });
    (state.model.doneLog || []).forEach(function (entry) {
      if (entry.id !== item.id) return;
      events.push({ when: entry.date, text: "Em Realizadas" + (entry.note ? ". " + entry.note : "") });
    });
    if (item.notDone) events.push({ when: item.due && item.due.label, text: "Marcada como não realizada" });
    else if (item.closed) events.push({ when: item.due && item.due.label, text: "Marcada como concluída" });
    return events;
  }

  function updatePushBanner() {
    var banner = $("push-banner");
    var text = $("push-banner-text");
    var action = $("push-banner-action");
    if (!banner || !text || !action) return;
    if (state.push === "on") {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    if (state.push === "unsupported" && iosNeedsInstall()) {
      text.textContent = "Instale o app na tela inicial para receber notificações";
      action.hidden = true;
      return;
    }
    if (state.push === "unsupported") {
      text.textContent = "Este navegador não recebe notificações";
      action.hidden = true;
      return;
    }
    if (state.push === "denied") {
      text.textContent = "Notificações bloqueadas. Nas configurações do navegador para este site, permita notificações de novo";
      action.hidden = true;
      return;
    }
    text.textContent = "Ative as notificações para saber de novas demandas e conclusões";
    action.hidden = false;
  }

  function tourKey() {
    var name = state.session && state.session.name ? String(state.session.name).trim().toLowerCase() : "";
    return "ujump-tour:" + name;
  }

  function tourSeen() {
    try { return localStorage.getItem(tourKey()) === "1"; } catch (e) { return false; }
  }

  function markTourSeen() {
    try { localStorage.setItem(tourKey(), "1"); } catch (e) { /* ignore */ }
  }

  function updateSheetOpen() {
    var sheet = $("update-sheet");
    return !!(sheet && !sheet.hidden);
  }

  function firstTourDemand() {
    var items = logic.filterItems(state.model.items || [], "ativas", "");
    for (var i = 0; i < items.length; i++) {
      if (!items[i].closed && !items[i].notDone) return items[i];
    }
    return null;
  }

  function tourCatalog() {
    var steps = [
      {
        title: "Oi, eu sou o Zé",
        text: "Vou te mostrar o Demandas, um passo de cada vez. Pode pular quando quiser.",
      },
      {
        tab: "ativas",
        title: "Demandas abertas",
        text: "Aqui ficam as demandas em andamento. As mais urgentes aparecem primeiro.",
        target: "#list",
      },
      {
        tab: "ativas",
        title: "Filtros de prazo",
        text: "Atrasadas já passou do dia. Hoje e Amanhã são o prazo. Semana é o que vem logo. A confirmar ainda não tem data.",
        target: ".chips",
        optional: true,
      },
      {
        tab: "ativas",
        title: "O card",
        text: "Cada card mostra o código, o título e o prazo. Toque nele para abrir o detalhe.",
        target: "#list .card",
        optional: true,
      },
      {
        tab: "ativas",
        detail: true,
        title: "O detalhe",
        text: "Situação, prazo, próximo passo e o histórico ficam nesta tela.",
        target: "#list .card",
        optional: true,
      },
      {
        tab: "ativas",
        detail: true,
        title: "Concluir",
        text: "Foi feita entra nas realizadas. O crédito fica em branco para preencher depois. Não foi feita não gera crédito e sai das listas. A observação é opcional. Você pode anexar uma foto, um PDF ou um vídeo de até 50 MB como comprovante.",
        target: "#list .btn-complete",
        optional: true,
      },
    ];
    if (isApprover()) {
      steps.push({
        tab: "aprovar",
        title: "Aprovações",
        text: "Pedidos novos esperam aqui. Aprovar vira uma demanda. Recusar devolve, com um comentário se quiser.",
        target: "[data-dock='demandas']",
      });
    }
    steps.push({
      tab: "financeiro",
      title: "Financeiro",
      text: "Os créditos das demandas feitas, vezes R$ 30, formam o total. O saldo desconta o que já foi pago. Sem crédito definido fica de fora dessa conta.",
      target: "#finance-hero",
    });
    steps.push({
      tab: "financeiro",
      title: "Registrar pagamento",
      text: isApprover()
        ? "Toque aqui para lançar um valor pago. O total pago e o saldo mudam na hora."
        : "Este botão lança um pagamento. Só um aprovador consegue registrar.",
      target: "#pay-open",
      optional: true,
    });
    steps.push({
      tab: "atividade",
      title: "Atividade",
      text: "O registro de quem entrou, aprovou, concluiu, recusou ou lançou um pagamento.",
      target: ".act-pills",
      optional: true,
    });
    steps.push({
      id: "push",
      title: "Notificações",
      text: "Ative para saber de demanda nova e de conclusão. Se o aviso estiver na tela, o botão Ativar liga agora.",
    });
    steps.push({
      tab: "ativas",
      title: "Atualização",
      text: "A lista se atualiza sozinha. Quando sair uma versão nova do app, aparece um aviso com o botão Atualizar.",
      target: "#updated",
    });
    steps.push({
      tab: "resumo",
      title: "Perfil e sair",
      text: "O resumo mostra o andamento. Sair volta para o PIN. Dá para ver este tour de novo por aqui.",
      target: "#profile-logout",
    });
    steps.push({
      title: "Pergunte ao Zé",
      text: "Eu aviso o que importa e respondo perguntas sobre as demandas. Toque neste botão quando quiser conversar.",
      target: "#ze-open",
    });
    return steps;
  }

  function maybeStartTour() {
    if (state.tour || state.tourHold) return;
    if (!state.session || !state.model || state.view === "login") return;
    if (updateSheetOpen() || tourSeen()) return;
    var splash = $("splash");
    if (splash && !splash.hidden) {
      setTimeout(maybeStartTour, 400);
      return;
    }
    startTour(false);
  }

  function startTour(replay) {
    if (!state.session || !state.model || updateSheetOpen()) return;
    state.tour = { index: 0, dir: 1, steps: tourCatalog(), replay: !!replay };
    showTourStep();
  }

  function finishTour() {
    markTourSeen();
    state.tour = null;
    var layer = $("tour");
    if (layer) layer.hidden = true;
    state.detailId = "";
    state.filter = "ativas";
    syncTabs();
    if (state.model) render();
  }

  function dropTourStep() {
    var tour = state.tour;
    if (!tour) return;
    tour.steps.splice(tour.index, 1);
    if (!tour.steps.length) {
      finishTour();
      return;
    }
    if (tour.index >= tour.steps.length) tour.index = tour.steps.length - 1;
    if (tour.dir < 0 && tour.index > 0) tour.index -= 1;
    showTourStep();
  }

  function showTourStep() {
    var tour = state.tour;
    if (!tour) return;
    var step = tour.steps[tour.index];
    if (!step) {
      finishTour();
      return;
    }
    state.tourHold = true;
    if (step.id === "push") {
      var banner = $("push-banner");
      if (banner && !banner.hidden) {
        step.target = "#push-banner";
      } else {
        step.tab = "resumo";
        step.target = "#notify-row";
      }
    }
    if (step.tab) {
      state.filter = step.tab;
      if (!step.detail) state.detailId = "";
      syncTabs();
    }
    if (step.detail) {
      var item = firstTourDemand();
      if (!item) {
        state.tourHold = false;
        dropTourStep();
        return;
      }
      state.filter = "ativas";
      state.detailId = item.id;
      syncTabs();
    }
    state.tourHold = false;
    render();
  }

  function moveTour(dir) {
    var tour = state.tour;
    if (!tour) return;
    tour.dir = dir;
    var next = tour.index + dir;
    if (next < 0) return;
    if (next >= tour.steps.length) {
      finishTour();
      return;
    }
    tour.index = next;
    showTourStep();
  }

  function targetVisible(node) {
    if (!node || node.hidden) return false;
    var rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function placeTour() {
    var tour = state.tour;
    var layer = $("tour");
    if (!tour || !layer || updateSheetOpen()) {
      if (layer && updateSheetOpen()) layer.hidden = true;
      return;
    }
    var step = tour.steps[tour.index];
    if (!step) return;
    var node = step.target ? document.querySelector(step.target) : null;
    if (step.target && !targetVisible(node)) {
      if (step.optional || step.detail) {
        dropTourStep();
        return;
      }
      node = null;
    }
    $("tour-count").textContent = (tour.index + 1) + "/" + tour.steps.length;
    $("tour-title").textContent = step.title;
    $("tour-text").textContent = step.text;
    $("tour-back").disabled = tour.index === 0;
    $("tour-next").textContent = tour.index === tour.steps.length - 1 ? "Concluir" : "Próximo";
    layer.hidden = false;
    layer.classList.toggle("is-spot", !!node);
    var ring = $("tour-ring");
    var bubble = $("tour-bubble");
    if (!node) {
      ring.hidden = true;
      bubble.style.top = "50%";
      bubble.style.bottom = "auto";
      bubble.style.transform = "translateY(-50%)";
      return;
    }
    if (!state.tourScrolling) {
      state.tourScrolling = true;
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
      setTimeout(function () { state.tourScrolling = false; }, 350);
    }
    var rect = node.getBoundingClientRect();
    var pad = 8;
    var top = Math.max(8, rect.top - pad);
    var height = Math.min(rect.height + pad * 2, Math.max(48, window.innerHeight - top - 150));
    var left = Math.max(8, rect.left - pad);
    var width = Math.min(rect.width + pad * 2, window.innerWidth - left - 8);
    ring.hidden = false;
    ring.style.top = top + "px";
    ring.style.left = left + "px";
    ring.style.width = width + "px";
    ring.style.height = height + "px";
    bubble.style.transform = "";
    bubble.style.bottom = "auto";
    if (top < window.innerHeight * 0.46) bubble.style.top = Math.min(top + height + 12, window.innerHeight - 230) + "px";
    else bubble.style.top = "16px";
  }

  function render() {
    var locked = !state.session;
    if (els.app) els.app.classList.toggle("is-locked", locked);
    updatePushBanner();
    syncZeButton();
    if (locked) {
      state.view = "login";
      state.tour = null;
      var tourLayer = $("tour");
      if (tourLayer) tourLayer.hidden = true;
      if (!document.getElementById("pin-dots")) renderLogin();
      return;
    }
    if (state.detailId) {
      renderDetail();
      finishRender();
      return;
    }
    var model = state.model;
    var saved = formatSavedAt(model.savedAt);
    if (state.offline) {
      els.banner.hidden = false;
      els.banner.textContent = saved
        ? "Sem conexão. Mostrando a leitura de " + saved.dateText + " às " + saved.timeText + "."
        : "Sem conexão. Mostrando a última leitura salva.";
    } else {
      els.banner.hidden = true;
      els.banner.textContent = "";
    }
    paintSyncLabel();
    var titles = {
      ativas: "Ativas",
      aprovar: "Aprovação",
      concluidas: "Concluídas",
      financeiro: "Financeiro",
      calendario: "Calendário",
      campanhas: "Campanhas",
      atividade: "Atividade",
      resumo: "Resumo",
    };
    var subs = {
      ativas: "Prazos das demandas em aberto",
      aprovar: "Pedidos que ainda precisam de uma decisão",
      concluidas: "Demandas já encerradas",
      financeiro: "Créditos e pagamentos",
      calendario: "Demandas por data",
      campanhas: "Meta Ads e tráfego pago",
      atividade: "O que cada pessoa fez",
      resumo: "",
    };
    els.title.textContent = titles[state.filter] || "Ativas";
    els.sub.textContent = subs[state.filter] || "";
    els.sub.hidden = !subs[state.filter];
    var totals = logic.counts(model.items || []);
    var ratio = totals.all ? totals.closed / totals.all : 0;
    els.progress.hidden = state.filter !== "ativas";
    els.progressLabel.textContent = totals.closed + " de " + totals.all;
    els.progressFill.style.width = Math.round(ratio * 100) + "%";
    renderList();
    finishRender();
  }

  function finishRender() {
    if (state.tourHold) return;
    if (state.tour) placeTour();
    else maybeStartTour();
  }

  function renderFatal(error) {
    els.updated.textContent = "Não foi possível ler a planilha";
    els.banner.hidden = true;
    els.hint.hidden = true;
    els.resultMeta.hidden = true;
    els.list.replaceChildren();
    var box = emptyState(error && error.message ? error.message : "Não foi possível ler a planilha.", "Confira a conexão e tente de novo.");
    var retry = document.createElement("button");
    retry.type = "button";
    retry.className = "retry";
    retry.textContent = "Tentar de novo";
    retry.addEventListener("click", function () { requestRefresh(); });
    box.appendChild(retry);
    els.list.appendChild(box);
  }

  function announce(text) {
    els.live.textContent = text;
  }

  function openLinkedDemand(search) {
    var query = String(search || "");
    if (!state.session) {
      if (query) state.pendingLink = query;
      state.view = "login";
      state.detailId = "";
      if (els && els.app) render();
      return;
    }
    var params = new URLSearchParams(query.replace(/^\?/, ""));
    var tab = params.get("tab");
    var id = params.get("id") || "";
    var tabs = ["ativas", "aprovar", "concluidas", "calendario", "financeiro", "campanhas", "atividade", "resumo"];
    if (tabs.indexOf(tab) !== -1) state.filter = tab;
    state.view = "";
    state.detailId = "";
    document.querySelectorAll("[data-filter]").forEach(function (button) {
      var selected = button.getAttribute("data-filter") === state.filter;
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
    });
    if (id) state.detailId = id;
    if (state.model) render();
  }

  function selectFilter(filter) {
    state.filter = filter;
    state.view = "";
    state.detailId = "";
    rememberView();
    document.querySelectorAll("[data-filter]").forEach(function (button) {
      var selected = button.getAttribute("data-filter") === filter;
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
    });
    closeDock();
    syncDock();
    if (state.model) render();
  }

  var DOCK_GROUPS = {
    demandas: ["ativas", "aprovar", "concluidas"],
    gestao: ["campanhas", "financeiro"],
    mais: ["atividade", "resumo"],
    calendario: ["calendario"],
  };
  var DOCK_BUBBLES = {
    demandas: [
      { id: "ativas", label: "Ativas", icon: "list" },
      { id: "aprovar", label: "Pedidos", icon: "clock", badge: true },
      { id: "concluidas", label: "Feitas", icon: "check" },
    ],
    gestao: [
      { id: "campanhas", label: "Campanhas", icon: "chart" },
      { id: "financeiro", label: "Finanças", icon: "card" },
    ],
    mais: [
      { id: "atividade", label: "Atividade", icon: "rows" },
      { id: "resumo", label: "Resumo", icon: "person" },
    ],
  };
  var dockOpen = "";
  var dockTimer = null;

  function dockIcon(name) {
    var paths = {
      list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
      clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>',
      check: '<circle cx="12" cy="12" r="8"/><path d="m8.5 12.2 2.5 2.5 4.7-5.2"/>',
      chart: '<path d="M4 19V5M4 19h16"/><path d="M8 16v-5M12 16V8M16 16v-3"/>',
      card: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.25"/>',
      rows: '<path d="M5 6h14M5 12h9M5 18h12"/>',
      person: '<circle cx="12" cy="8" r="3"/><path d="M5 19c1.2-3 3.4-4.5 7-4.5S17.8 16 19 19"/>',
    };
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || "") + "</svg>";
  }

  function syncDock() {
    var group = "";
    Object.keys(DOCK_GROUPS).forEach(function (key) {
      if (DOCK_GROUPS[key].indexOf(state.filter) !== -1) group = key;
    });
    document.querySelectorAll(".dock-btn").forEach(function (button) {
      var on = button.getAttribute("data-dock") === group;
      button.classList.toggle("is-on", on);
      if (!button.getAttribute("data-filter")) button.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".dock-bubble").forEach(function (button) {
      var on = button.getAttribute("data-filter") === state.filter;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-selected", on ? "true" : "false");
    });
  }

  function closeDock() {
    if (!dockOpen) return;
    var host = $("dock-bubbles");
    var backdrop = $("dock-backdrop");
    document.documentElement.classList.remove("dock-open");
    if (host) host.classList.remove("is-open");
    document.querySelectorAll("[data-dock][aria-expanded]").forEach(function (button) {
      button.setAttribute("aria-expanded", "false");
    });
    dockOpen = "";
    clearTimeout(dockTimer);
    dockTimer = setTimeout(function () {
      if (dockOpen) return;
      if (host) host.hidden = true;
      if (backdrop) backdrop.hidden = true;
    }, 220);
  }

  function openDock(group) {
    var host = $("dock-bubbles");
    var backdrop = $("dock-backdrop");
    var anchor = document.querySelector('[data-dock="' + group + '"]');
    if (!host || !anchor || !DOCK_BUBBLES[group]) return;
    clearTimeout(dockTimer);
    dockOpen = group;
    document.documentElement.classList.add("dock-open");
    document.querySelectorAll("[data-dock][aria-expanded]").forEach(function (button) {
      button.setAttribute("aria-expanded", button.getAttribute("data-dock") === group ? "true" : "false");
    });
    host.hidden = false;
    host.classList.remove("is-open");
    host.replaceChildren();
    if (backdrop) backdrop.hidden = false;
    var rect = anchor.getBoundingClientRect();
    var dockBox = (anchor.closest(".dock") || anchor).getBoundingClientRect();
    var stack = document.createElement("div");
    stack.className = "dock-stack";
    stack.style.left = (rect.left + rect.width / 2) + "px";
    stack.style.bottom = (window.innerHeight - dockBox.top + 16) + "px";
    host.appendChild(stack);
    var pending = document.querySelector('[data-count="approval"]');
    var pendingText = pending ? pending.textContent : "0";
    var pendingHidden = !pending || pending.hidden || pendingText === "0";
    DOCK_BUBBLES[group].forEach(function (item, index) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "dock-bubble" + (state.filter === item.id ? " is-on" : "");
      button.setAttribute("data-filter", item.id);
      button.style.transitionDelay = (index * 42) + "ms";
      var orb = document.createElement("span");
      orb.className = "dock-orb";
      orb.innerHTML = dockIcon(item.icon);
      if (item.badge) {
        var badge = document.createElement("em");
        badge.className = "badge-count";
        badge.setAttribute("data-count", "approval");
        badge.textContent = pendingText || "0";
        badge.hidden = pendingHidden;
        orb.appendChild(badge);
      }
      button.appendChild(orb);
      var caption = document.createElement("span");
      caption.className = "dock-caption";
      caption.textContent = item.label;
      button.appendChild(caption);
      button.addEventListener("click", function () { selectFilter(item.id); });
      stack.appendChild(button);
    });
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { if (dockOpen === group) host.classList.add("is-open"); });
    });
  }

  function toggleDock(group) {
    if (dockOpen === group) closeDock();
    else openDock(group);
  }

  function enableServiceWorker() {
    if (!("serviceWorker" in navigator)) return Promise.resolve();
    watchServiceWorker();
    return navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(function (registration) {
      swRegistration = registration;
      watchInstallingWorker(registration);
      beginUpdateCheck();
      scheduleUpdateChecks();
      return navigator.serviceWorker.ready;
    }).then(function () {
      if (navigator.serviceWorker.controller) return undefined;
      return new Promise(function (resolve) {
        var timer = setTimeout(resolve, 1500);
        navigator.serviceWorker.addEventListener("controllerchange", function () {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
    }).catch(function () {
      return undefined;
    });
  }

  function clearShownNotifications() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready.then(function (registration) {
      if (!registration.getNotifications) return [];
      return registration.getNotifications();
    }).then(function (list) {
      (list || []).forEach(function (note) { note.close(); });
    }).catch(function () {});
    var badge = navigator.clearAppBadge || navigator.setAppBadge;
    if (!badge) return;
    var done = navigator.clearAppBadge ? navigator.clearAppBadge() : navigator.setAppBadge(0);
    if (done && done.catch) done.catch(function () {});
  }

  function onReturn() {
    if (document.visibilityState && document.visibilityState !== "visible") {
      clearTimeout(pollTimer);
      pollTimer = null;
      clearInterval(updateTimer);
      updateTimer = null;
      return;
    }
    var pushBefore = state.push;
    refreshPushState().then(function () {
      updatePushBanner();
      if (state.push !== pushBefore && state.model && state.view !== "login" && !state.detailId) {
        var scrollY = window.scrollY;
        rememberChipScroll();
        render();
        window.scrollTo(0, scrollY);
      }
    });
    clearShownNotifications();
    if (state.session) requestRefresh({ quiet: true });
    beginUpdateCheck();
    scheduleUpdateChecks();
  }

  function bindPullToRefresh() {
    var threshold = 72;
    window.addEventListener("touchstart", function (event) {
      if (window.scrollY > 8 || !event.touches || event.touches.length !== 1) {
        ptrStart = null;
        return;
      }
      ptrStart = event.touches[0].clientY;
      ptrDistance = 0;
    }, { passive: true });

    window.addEventListener("touchmove", function (event) {
      if (ptrStart == null) return;
      var distance = event.touches[0].clientY - ptrStart;
      if (distance <= 0 || window.scrollY > 8) {
        els.ptr.classList.remove("show");
        return;
      }
      ptrDistance = Math.min(distance, 128);
      els.ptr.classList.add("show");
      els.ptr.style.transform = "translateY(" + Math.min(ptrDistance * 0.35, 36) + "px)";
      els.ptr.textContent = state.loading
        ? "Atualizando…"
        : ptrDistance > threshold
          ? "Solte para atualizar"
          : "Puxe para atualizar";
    }, { passive: true });

    function endPull() {
      var shouldRefresh = ptrStart != null && ptrDistance > threshold && !state.loading;
      ptrStart = null;
      ptrDistance = 0;
      els.ptr.classList.remove("show");
      els.ptr.style.transform = "";
      if (shouldRefresh) requestRefresh({ quiet: true });
    }

    window.addEventListener("touchend", endPull);
    window.addEventListener("touchcancel", endPull);
  }

  var ZE_HISTORY = "ujump-ze-chat";

  function syncZeButton() {
    var button = $("ze-open");
    if (!button) return;
    button.hidden = !state.session;
  }

  function readZeHistory() {
    try {
      var saved = JSON.parse(sessionStorage.getItem(ZE_HISTORY) || "[]");
      if (!Array.isArray(saved)) return [];
      return saved.filter(function (item) {
        return item && (item.role === "user" || item.role === "assistant") && item.content;
      }).slice(-20).map(function (item) {
        return { role: item.role, content: String(item.content).slice(0, 2000) };
      });
    } catch (e) {
      return [];
    }
  }

  function saveZeHistory() {
    state.zeMessages = state.zeMessages.slice(-20);
    try { sessionStorage.setItem(ZE_HISTORY, JSON.stringify(state.zeMessages)); } catch (e) { /* ignore */ }
  }

  function buildAiContext() {
    var model = state.model || {};
    var items = model.items || [];
    var activeSorted = logic.filterItems(items, "ativas", "");
    function count(kind) {
      var total = 0;
      for (var i = 0; i < activeSorted.length; i++) {
        if (activeSorted[i].due && activeSorted[i].due.kind === kind) total += 1;
      }
      return total;
    }
    var rate = model.creditRate != null ? model.creditRate : logic.CREDIT_BRL;
    var books = logic.finance(model.doneLog || [], model.payments || [], rate);
    var active = [];
    var context = {
      user: {
        name: state.session ? state.session.name : "",
        role: state.session ? state.session.role : "",
      },
      active: active,
      overdue: count("overdue"),
      dueToday: count("today"),
      dueTomorrow: count("tomorrow"),
      realizadasCount: (model.doneLog || []).length,
      credits: books.credits,
      financeiro: { total: books.due, paid: books.paid, balance: books.balance },
    };
    var limit = Math.min(60, activeSorted.length);
    for (var n = 0; n < limit; n++) {
      var item = activeSorted[n];
      active.push({
        id: item.id || "",
        title: String(item.title || "").slice(0, 140),
        due: (item.due && item.due.label) || item.dueRaw || "",
        status: item.status || "",
      });
      if (JSON.stringify(context).length > 19000) {
        active.pop();
        break;
      }
    }
    return context;
  }

  function zeErrorText(error) {
    var message = (error && error.message) || "";
    var status = error && error.status;
    if (status === 503 && message.indexOf("Assistente ainda não configurado") !== -1) {
      return "O Zé ainda está sendo configurado";
    }
    if (status === 429) return "O Zé precisa de um instante.";
    if (status === 413) return "A mensagem passou do limite.";
    if (status === 400) return "Não consegui entender.";
    if (status === 502 || status === 503) return "O Zé não respondeu agora.";
    return "Não consegui falar com o Zé agora.";
  }

  function postZe(body) {
    var url = String((window.UJUMP_CONFIG && window.UJUMP_CONFIG.aiApiUrl) || "").trim();
    if (!url) {
      var missing = new Error("Assistente ainda não configurado");
      missing.status = 503;
      return Promise.reject(missing);
    }
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var error = new Error((data && data.error) || "falha");
          error.status = response.status;
          throw error;
        }
        return data || {};
      });
    });
  }

  function renderZeLog(typing) {
    var log = $("ze-log");
    if (!log) return;
    log.replaceChildren();
    state.zeMessages.forEach(function (item) {
      log.appendChild(el("p", "ze-msg " + (item.role === "user" ? "user" : "assistant"), item.content));
    });
    if (typing) {
      var wait = el("div", "ze-typing");
      wait.appendChild(document.createElement("i"));
      wait.appendChild(document.createElement("i"));
      wait.appendChild(document.createElement("i"));
      log.appendChild(wait);
    }
    log.scrollTop = log.scrollHeight;
  }

  function pushZeMessage(role, content) {
    var text = String(content || "").trim().slice(0, 2000);
    if (!text) return;
    state.zeMessages.push({ role: role, content: text });
    if (state.zeMessages.length > 20) state.zeMessages = state.zeMessages.slice(-20);
    saveZeHistory();
  }

  function showZeTips(tips) {
    var log = $("ze-log");
    if (!log || !tips || !tips.length) return;
    var box = el("div", "ze-tips");
    tips.slice(0, 6).forEach(function (tip) {
      box.appendChild(el("span", "", String(tip).slice(0, 280)));
    });
    log.appendChild(box);
    log.scrollTop = log.scrollHeight;
  }

  function setZeBadge(count) {
    var badge = $("ze-badge");
    if (!badge) return;
    if (!count) {
      badge.hidden = true;
      badge.textContent = "";
      return;
    }
    badge.hidden = false;
    badge.textContent = String(count);
  }

  function primeZe() {
    if (!state.session || state.zePrimed || state.zeBusy) return;
    var sheet = $("ze-sheet");
    if (sheet && !sheet.hidden) return;
    state.zePrimed = true;
    postZe({ mode: "insight", context: buildAiContext() }).then(function (data) {
      var tips = (data && data.tips) || [];
      if (sheet && sheet.hidden) setZeBadge(tips.length);
    }).catch(function () { /* o selo fica quieto */ });
  }

  function openZe() {
    var sheet = $("ze-sheet");
    if (!sheet || !state.session) return;
    state.zeMessages = readZeHistory();
    sheet.hidden = false;
    setZeBadge(0);
    renderZeLog(true);
    state.zeBusy = true;
    postZe({ mode: "insight", context: buildAiContext() }).then(function (data) {
      var reply = data && data.reply;
      var last = state.zeMessages[state.zeMessages.length - 1];
      if (reply && (!last || last.content !== reply)) pushZeMessage("assistant", reply);
      renderZeLog(false);
      showZeTips(data && data.tips);
    }).catch(function (error) {
      renderZeLog(false);
      var log = $("ze-log");
      if (log) log.appendChild(el("p", "ze-msg note", zeErrorText(error)));
    }).then(function () {
      state.zeBusy = false;
    });
  }

  function closeZe() {
    var sheet = $("ze-sheet");
    if (sheet) sheet.hidden = true;
  }

  function sendZeQuestion(text) {
    var content = String(text || "").trim().slice(0, 2000);
    if (!content || state.zeBusy) return;
    pushZeMessage("user", content);
    renderZeLog(true);
    state.zeBusy = true;
    var messages = state.zeMessages.slice(-20).map(function (item) {
      return { role: item.role, content: String(item.content).slice(0, 2000) };
    });
    postZe({ mode: "chat", messages: messages, context: buildAiContext() }).then(function (data) {
      pushZeMessage("assistant", (data && data.reply) || "Não tenho uma resposta agora.");
      renderZeLog(false);
    }).catch(function (error) {
      renderZeLog(false);
      var log = $("ze-log");
      if (log) log.appendChild(el("p", "ze-msg note", zeErrorText(error)));
    }).then(function () {
      state.zeBusy = false;
    });
  }

  function bind() {
    els.refresh.addEventListener("click", function () { requestRefresh(); });
    bindSwipe($("pay-pill"), $("pay-knob"));
    $("pay-knob").onSwipe = confirmPay;
    $("pay-fallback").addEventListener("click", function () {
      $("pay-pill").classList.add("is-done");
      confirmPay();
    });
    $("pay-close").addEventListener("click", function () {
      $("pay-modal").hidden = true;
    });
    $("request-form").addEventListener("submit", submitRequest);
    $("request-cancel").addEventListener("click", closeRequestSheet);
    $("request-backdrop").addEventListener("click", closeRequestSheet);
    $("tour-back").addEventListener("click", function () { moveTour(-1); });
    $("tour-skip").addEventListener("click", finishTour);
    $("tour-next").addEventListener("click", function () { moveTour(1); });
    window.addEventListener("resize", function () {
      if (state.tour) placeTour();
    });
    window.addEventListener("scroll", function () {
      if (state.tour && !state.tourScrolling) placeTour();
    }, { passive: true });
    $("update-now").addEventListener("click", applyPublishedUpdate);
    $("update-later").addEventListener("click", dismissUpdatePrompt);
    $("update-backdrop").addEventListener("click", dismissUpdatePrompt);
    $("creative-lightbox-close").addEventListener("click", closeCreativeLightbox);
    $("creative-lightbox-backdrop").addEventListener("click", closeCreativeLightbox);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeCreativeLightbox();
    });
    document.querySelectorAll("#pay-modal .pay-pills [data-cents]").forEach(function (button) {
      button.addEventListener("click", function () {
        setPayCents(Number(button.getAttribute("data-cents")));
      });
    });
    $("pay-balance").addEventListener("click", function () {
      var rate = state.model && state.model.creditRate != null ? state.model.creditRate : logic.CREDIT_BRL;
      var books = logic.finance((state.model && state.model.doneLog) || [], (state.model && state.model.payments) || [], rate);
      setPayCents(Math.max(0, Math.round(books.balance * 100)));
    });
    $("ze-open").addEventListener("click", openZe);
    $("ze-backdrop").addEventListener("click", closeZe);
    $("ze-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("ze-input");
      sendZeQuestion(input.value);
      input.value = "";
    });
    $("push-banner-action").addEventListener("click", function () { togglePush(); });
    $("sheet-date").addEventListener("input", function (event) {
      var digits = String(event.target.value || "").replace(/\D/g, "").slice(0, 8);
      var text = digits;
      if (digits.length > 4) text = digits.slice(0, 2) + "/" + digits.slice(2, 4) + "/" + digits.slice(4);
      else if (digits.length > 2) text = digits.slice(0, 2) + "/" + digits.slice(2);
      event.target.value = text;
    });
    $("sheet-amount").addEventListener("input", function (event) {
      var field = event.target;
      var digits = String(field.value || "").replace(/\D/g, "").slice(0, 11);
      field.dataset.cents = digits;
      field.value = digits ? logic.formatBRL(Number(digits) / 100) : "";
    });
    els.q.addEventListener("input", function () {
      state.query = els.q.value;
      rememberView();
      if (state.model) renderList();
    });
    document.querySelectorAll(".dock-btn[data-filter]").forEach(function (button) {
      button.addEventListener("click", function () {
        selectFilter(button.getAttribute("data-filter"));
      });
    });
    document.querySelectorAll("[data-dock]").forEach(function (button) {
      var group = button.getAttribute("data-dock");
      if (!DOCK_BUBBLES[group]) return;
      button.addEventListener("click", function () { toggleDock(group); });
    });
    $("dock-backdrop").addEventListener("click", closeDock);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeDock();
    });
    els.tabs.addEventListener("keydown", function (event) {
      var buttons = Array.prototype.slice.call(els.tabs.querySelectorAll(".dock-btn"));
      var index = buttons.findIndex(function (button) { return button === document.activeElement; });
      if (index < 0) index = buttons.findIndex(function (button) { return button.classList.contains("is-on"); });
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      var next = event.key === "ArrowRight" ? index + 1 : index - 1;
      if (next < 0) next = buttons.length - 1;
      if (next >= buttons.length) next = 0;
      var filter = buttons[next].getAttribute("data-filter");
      if (filter) selectFilter(filter);
      buttons[next].focus();
    });
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", function (event) {
        var data = event.data || {};
        if (data.type !== "notification-open" || !data.url) return;
        var url;
        try { url = new URL(data.url, location.href); } catch (e) { return; }
        var base = location.pathname.replace(/[^/]*$/, "");
        if (url.origin !== location.origin || url.pathname.indexOf(base) !== 0) return;
        history.replaceState(null, "", url.pathname + url.search + url.hash);
        openLinkedDemand(url.search);
      });
    }
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", function (event) {
      if (event.persisted) onReturn();
    });
    window.addEventListener("online", function () { requestRefresh({ quiet: true }); });
    bindPullToRefresh();
  }

  function showSkeleton() {
    els.list.replaceChildren();
    for (var i = 0; i < 4; i++) {
      var card = el("article", "card skeleton");
      card.appendChild(el("div", "sk sk-line"));
      card.appendChild(el("div", "sk sk-title"));
      card.appendChild(el("div", "sk sk-short"));
      els.list.appendChild(card);
    }
  }

  function beginSplash() {
    var splash = $("splash");
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var seen = false;
    try { seen = sessionStorage.getItem("ujump-splash") === "1"; } catch (e) { seen = true; }
    if (!splash || reduce || seen) {
      document.documentElement.classList.remove("show-splash");
      if (splash) splash.hidden = true;
      try { sessionStorage.setItem("ujump-splash", "1"); } catch (err) { /* ignore */ }
      return;
    }
    try { sessionStorage.setItem("ujump-splash", "1"); } catch (err) { /* ignore */ }
    document.documentElement.classList.add("show-splash");
    splash.hidden = false;
    var done = false;
    function finish() {
      if (done) return;
      done = true;
      splash.classList.add("is-leaving");
      setTimeout(function () {
        splash.hidden = true;
        splash.classList.remove("is-leaving");
        document.documentElement.classList.remove("show-splash");
      }, 460);
    }
    splash.addEventListener("pointerdown", finish, { once: true });
    setTimeout(finish, 1500);
  }

  async function start() {
    state.session = readSession();
    state.arrivedWith = arrivedVersion();
    clearShownNotifications();
    if (state.session) restoreView();
    beginSplash();
    els = {
      refresh: $("refresh"),
      updated: $("updated"),
      title: $("screen-title"),
      sub: $("screen-sub"),
      app: document.querySelector(".app"),
      progress: $("progress"),
      progressLabel: $("progress-label"),
      progressFill: $("progress-fill"),
      list: $("list"),
      q: $("q"),
      searchWrap: $("search-wrap"),
      hint: $("hint"),
      banner: $("banner"),
      resultMeta: $("result-meta"),
      live: $("live"),
      ptr: $("ptr"),
      tabs: document.querySelector(".tabbar"),
    };
    bind();
    syncTabs();
    stripUpdateParams();
    if (els.q) els.q.value = state.query || "";
    checkRemoteVersion();
    syncZeButton();
    if (state.session) {
      var link = new URLSearchParams(location.search);
      if (link.get("tab") || link.get("id")) openLinkedDemand(location.search);
      showSkeleton();
    } else {
      state.pendingLink = location.search || "";
      state.view = "login";
      render();
    }
    await enableServiceWorker();
    if (state.session) {
      await refreshPushState();
      updatePushBanner();
    }
    setInterval(paintSyncLabel, 1000);
    if (state.session) await requestRefresh();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();

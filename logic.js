(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.UjumpLogic = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function fold(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function formatBR(date) {
    return pad(date.getDate()) + "/" + pad(date.getMonth() + 1) + "/" + date.getFullYear();
  }

  function formatShort(date, today) {
    var base = today || saoPauloToday();
    var text = pad(date.getDate()) + "/" + pad(date.getMonth() + 1);
    if (date.getFullYear() !== base.getFullYear()) text += "/" + date.getFullYear();
    return text;
  }

  function saoPauloToday(now) {
    var parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now || new Date());
    function pick(type) {
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type === type) return Number(parts[i].value);
      }
      return 0;
    }
    return new Date(pick("year"), pick("month") - 1, pick("day"));
  }

  function cellText(cell) {
    if (cell == null) return "";
    if (typeof cell === "string" || typeof cell === "number") return String(cell).trim();
    if (typeof cell !== "object") return "";
    if (cell.f != null && String(cell.f).trim() !== "") return String(cell.f).trim();
    var value = cell.v;
    if (value == null) return "";
    if (typeof value === "number") {
      if (value > 20000 && value < 80000) {
        var utc = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
        return formatBR(new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate()));
      }
      return String(value);
    }
    var match = /^Date\((-?\d+),(\d+),(\d+)/.exec(String(value));
    if (match) {
      return formatBR(new Date(Number(match[1]), Number(match[2]), Number(match[3])));
    }
    return String(value).trim();
  }

  function tableMatrix(table) {
    var cols = (table && table.cols) || [];
    var header = cols.map(function (col) {
      return col && col.label ? String(col.label).trim() : "";
    });
    var body = ((table && table.rows) || []).map(function (row) {
      var cells = (row && row.c) || [];
      return header.map(function (_, index) {
        return cellText(cells[index]);
      });
    });
    return [header].concat(body);
  }

  function isIdHeader(label) {
    return /(^|\s)id$/.test(fold(label));
  }

  function findHeaderIndex(matrix) {
    for (var i = 0; i < matrix.length; i++) {
      var labels = matrix[i].map(fold);
      var hasDemanda = labels.some(function (label) {
        return label === "demanda" || label.endsWith(" demanda");
      });
      var hasStatus = labels.some(function (label) {
        return label === "situacao" || label.indexOf("situacao") !== -1;
      });
      var hasDue = labels.some(function (label) {
        return label.indexOf("conclus") !== -1;
      });
      if (hasDemanda && (hasStatus || hasDue)) return i;
    }
    return -1;
  }

  function columnIndex(headers, test, options) {
    var allowLong = options && options.allowLong;
    var labels = headers.map(fold);
    var found = -1;
    for (var i = 0; i < labels.length; i++) {
      var label = labels[i];
      if (!label || !test(label, headers[i])) continue;
      // The merged title sits in the ID header and can mention other column names.
      if (!allowLong && (isIdHeader(label) || label.length > 48)) continue;
      if (found < 0 || label.length < labels[found].length) found = i;
    }
    return found;
  }

  function isNotDone(status) {
    var text = fold(status);
    return text.indexOf("nao realiz") !== -1 || text.indexOf("nao feita") !== -1;
  }

  function isClosed(status) {
    if (isNotDone(status)) return false;
    var text = fold(status);
    if (!text) return false;
    if (text.indexOf("parcial") !== -1) return false;
    if (text.indexOf("nao ") !== -1) return false;
    return (
      text.indexOf("conclu") !== -1 ||
      text.indexOf("finaliz") !== -1 ||
      text.indexOf("entreg") !== -1 ||
      text.indexOf("resolvid") !== -1 ||
      text.indexOf("encerrad") !== -1 ||
      text.indexOf("cancel") !== -1 ||
      text === "feito" ||
      text === "feita" ||
      text === "ok" ||
      text === "done"
    );
  }

  function validDate(year, month, day) {
    var date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }

  function parseBRDate(text, today) {
    var raw = String(text || "").trim();
    var iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    var match = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(raw);
    if (match) {
      var year = Number(match[3]);
      if (year < 100) year += 2000;
      return validDate(year, Number(match[2]), Number(match[1]));
    }
    var dayMonth = /^(\d{1,2})[\/\-.](\d{1,2})$/.exec(raw);
    if (dayMonth) {
      var base = today || saoPauloToday();
      return validDate(base.getFullYear(), Number(dayMonth[2]), Number(dayMonth[1]));
    }
    return null;
  }

  function classifyDue(text, today) {
    var raw = String(text || "").trim();
    var folded = fold(raw);
    if (!raw) return { kind: "empty", label: "Sem data", hint: "" };
    if (
      folded.indexOf("confirmar") !== -1 ||
      folded.indexOf("a combinar") !== -1 ||
      folded === "definir" ||
      folded === "tbd"
    ) {
      return { kind: "confirm", label: raw, hint: "" };
    }
    if (
      folded.indexOf("nao inform") !== -1 ||
      folded.indexOf("sem data") !== -1 ||
      folded.indexOf("indefin") !== -1
    ) {
      return { kind: "missing", label: raw, hint: "" };
    }
    var base = today || saoPauloToday();
    var date = parseBRDate(raw, base);
    if (!date) return { kind: "text", label: raw, hint: "" };
    var diff = Math.round((date.getTime() - base.getTime()) / 86400000);
    var label = formatShort(date, base);
    if (diff < 0) {
      return {
        kind: "overdue",
        label: label,
        hint: diff === -1 ? "Atrasada há 1 dia" : "Atrasada há " + -diff + " dias",
        diff: diff,
      };
    }
    if (diff === 0) return { kind: "today", label: label, hint: "Vence hoje", diff: diff };
    if (diff === 1) return { kind: "tomorrow", label: label, hint: "Vence amanhã", diff: diff };
    if (diff <= 7) return { kind: "soon", label: label, hint: "Vence em " + diff + " dias", diff: diff };
    return { kind: "later", label: label, hint: "", diff: diff };
  }

  function dueForItem(dueRaw, closed, today) {
    var due = classifyDue(dueRaw, today);
    if (String(dueRaw || "").trim() && due.kind !== "empty") return due;
    if (closed) return { kind: "missing", label: "Não informada", hint: "" };
    return { kind: "confirm", label: "A confirmar", hint: "" };
  }

  function extractUpdated(texts) {
    for (var i = 0; i < texts.length; i++) {
      var match = /atualizado em\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(String(texts[i] || ""));
      if (match) return match[1];
    }
    return "";
  }

  function parseDemands(table, options) {
    var matrix = tableMatrix(table);
    var headerIndex = findHeaderIndex(matrix);
    if (headerIndex < 0) {
      return { items: [], headerFound: false, updated: extractUpdated(matrix.flat ? matrix.flat() : flatten(matrix)) };
    }
    var headers = matrix[headerIndex];
    var demandaCol = columnIndex(headers, function (label) {
      return label === "demanda" || label.endsWith(" demanda");
    });
    var statusCol = columnIndex(headers, function (label) {
      return label === "situacao" || label.indexOf("situacao") !== -1;
    });
    var dueCol = columnIndex(headers, function (label) {
      return label.indexOf("conclus") !== -1;
    });
    var nextCol = columnIndex(headers, function (label) {
      return label.indexOf("proximo") !== -1;
    });
    var registeredCol = columnIndex(headers, function (label) {
      return label === "registro" || label.indexOf("registro") === 0;
    });
    if (dueCol < 0 && statusCol >= 0) dueCol = statusCol + 1;
    if (registeredCol < 0 && nextCol >= 0) registeredCol = nextCol + 1;
    var attachCol = columnIndex(headers, function (label) {
      return label === "anexo" || label === "anexos";
    });
    var systemCol = columnIndex(headers, function (label) { return label === "sistema"; });
    var idCol = columnIndex(headers, function (label) {
      return isIdHeader(label);
    }, { allowLong: true });
    if (idCol < 0 && demandaCol > 0) idCol = demandaCol - 1;
    var today = options && options.today;
    var items = [];
    for (var r = headerIndex + 1; r < matrix.length; r++) {
      var row = matrix[r];
      if (!row || row.every(function (cell) { return !String(cell || "").trim(); })) continue;
      var id = idCol >= 0 ? String(row[idCol] || "").trim() : "";
      var title = demandaCol >= 0 ? String(row[demandaCol] || "").trim() : "";
      var status = statusCol >= 0 ? String(row[statusCol] || "").trim() : "";
      if (!id && !title) continue;
      if (fold(title) === "demanda" || fold(id) === "id") continue;
      if (id.length > 40) continue;
      if (!title) continue;
      var dueRaw = dueCol >= 0 ? String(row[dueCol] || "").trim() : "";
      items.push({
        id: id,
        title: title,
        status: status || "Sem situação",
        dueRaw: dueRaw,
        due: dueForItem(dueRaw, isClosed(status), today),
        next: nextCol >= 0 ? String(row[nextCol] || "").trim() : "",
        registered: registeredCol >= 0 ? String(row[registeredCol] || "").trim() : "",
        closed: isClosed(status),
        notDone: isNotDone(status),
        attachments: attachCol >= 0 ? parseAttachments(row[attachCol]) : [],
        system: systemCol >= 0 ? readSystem(row[systemCol]) : "",
        order: items.length,
      });
    }
    return {
      items: items,
      headerFound: true,
      updated: extractUpdated(headers),
    };
  }

  function flatten(matrix) {
    var out = [];
    for (var i = 0; i < matrix.length; i++) out = out.concat(matrix[i]);
    return out;
  }

  function valueAfter(row, index) {
    for (var i = index + 1; i < row.length; i++) {
      if (String(row[i] || "").trim()) return String(row[i]).trim();
    }
    return "";
  }

  function parseSummary(table) {
    var matrix = tableMatrix(table);
    var specs = [
      ["updated", function (label) { return label === "atualizado em"; }],
      ["credits", function (label) { return label.indexOf("creditos estimados") !== -1; }],
      ["franchise", function (label) { return label.indexOf("franquia") !== -1; }],
      ["changes", function (label) { return label.indexOf("alteracoes consolidadas") !== -1; }],
      ["pending", function (label) { return label.indexOf("pendencias") !== -1; }],
      ["fixes", function (label) { return label.indexOf("correcoes") !== -1; }],
    ];
    var summary = {};
    for (var r = 0; r < matrix.length; r++) {
      var row = matrix[r];
      for (var c = 0; c < row.length; c++) {
        var label = fold(row[c]);
        if (!label) continue;
        for (var s = 0; s < specs.length; s++) {
          var key = specs[s][0];
          if (summary[key] || !specs[s][1](label)) continue;
          var value = valueAfter(row, c);
          if (value) summary[key] = value;
        }
      }
    }
    if (!summary.updated) summary.updated = extractUpdated(flatten(matrix));
    var rate = findCreditRate(matrix);
    if (rate != null) summary.creditRate = rate;
    return summary;
  }

  function urgency(item) {
    var due = item.due || { kind: "empty" };
    if (due.kind === "overdue") return [0, due.diff || 0];
    if (due.kind === "today") return [1, 0];
    if (due.kind === "tomorrow") return [2, 0];
    if (due.kind === "soon") return [3, due.diff || 0];
    if (due.kind === "later") return [4, due.diff || 0];
    if (due.kind === "confirm") return [5, 0];
    if (due.kind === "missing") return [6, 0];
    return [7, 0];
  }

  function sortActive(items) {
    return items
      .map(function (item, index) { return { item: item, index: index }; })
      .sort(function (a, b) {
        var ua = urgency(a.item);
        var ub = urgency(b.item);
        if (ua[0] !== ub[0]) return ua[0] - ub[0];
        if (ua[1] !== ub[1]) return ua[1] - ub[1];
        return a.item.order - b.item.order || a.index - b.index;
      })
      .map(function (entry) { return entry.item; });
  }

  function matchesQuery(item, query) {
    if (!query) return true;
    var haystack = fold([
      item.id,
      item.title,
      item.status,
      item.next,
      item.dueRaw,
      item.due && item.due.label,
      item.due && item.due.hint,
      item.registered,
    ].join(" "));
    return haystack.indexOf(query) !== -1;
  }

  function filterItems(items, filter, query) {
    var foldedQuery = fold(query || "");
    var list = items.filter(function (item) {
      if (item.notDone || isNotDone(item.status)) return false;
      if (filter === "ativas" && item.closed) return false;
      if (filter === "concluidas" && !item.closed) return false;
      return matchesQuery(item, foldedQuery);
    });
    if (filter === "concluidas") return list.slice();
    var open = [];
    var closed = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].closed) closed.push(list[i]);
      else open.push(list[i]);
    }
    return sortActive(open).concat(closed);
  }

  function counts(items) {
    var closed = 0;
    var counted = 0;
    for (var i = 0; i < items.length; i++) {
      if (items[i].notDone || isNotDone(items[i].status)) continue;
      counted += 1;
      if (items[i].closed) closed += 1;
    }
    return { active: counted - closed, closed: closed, all: counted };
  }

  function requestState(status) {
    var text = fold(status);
    if (!text || text.indexOf("aguard") !== -1 || text.indexOf("analise") !== -1 || text.indexOf("pendente") !== -1) {
      return "pending";
    }
    if (text.indexOf("recus") !== -1 || text.indexOf("rejeit") !== -1 || text.indexOf("negad") !== -1) {
      return "rejected";
    }
    if (text.indexOf("aprov") !== -1) return "approved";
    return "pending";
  }

  function parseRequests(table) {
    var matrix = tableMatrix(table || { cols: [], rows: [] });
    var headerIndex = -1;
    for (var i = 0; i < matrix.length; i++) {
      var labels = matrix[i].map(fold);
      var hasDemanda = labels.some(function (label) { return label === "demanda"; });
      var hasPerson = labels.some(function (label) { return label.indexOf("solicitante") !== -1; });
      var hasStatus = labels.some(function (label) { return label === "status" || label.indexOf("status ") === 0; });
      if (hasDemanda && (hasPerson || hasStatus)) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) return { items: [], headerFound: false };
    var headers = matrix[headerIndex];
    function col(test) {
      return columnIndex(headers, test);
    }
    var idCol = columnIndex(headers, function (label) { return label === "id" || /(^|\s)id$/.test(label); }, { allowLong: true });
    var askedCol = col(function (label) { return label.indexOf("data do pedido") !== -1 || label === "data"; });
    var personCol = col(function (label) { return label.indexOf("solicitante") !== -1; });
    var titleCol = col(function (label) { return label === "demanda"; });
    var detailCol = col(function (label) { return label.indexOf("descricao") !== -1; });
    var statusCol = col(function (label) { return label === "status" || label.indexOf("status ") === 0; });
    var byCol = col(function (label) { return label.indexOf("aprovado por") !== -1; });
    var decisionCol = col(function (label) { return label.indexOf("data da decisao") !== -1; });
    if (askedCol < 0 && idCol >= 0) askedCol = idCol + 1;
    if (decisionCol < 0 && byCol >= 0) decisionCol = byCol + 1;
    var noteCol = col(function (label) { return label.indexOf("observacao") !== -1; });
    var createdCol = col(function (label) { return label.indexOf("item criado") !== -1; });
    var systemCol = col(function (label) { return label === "sistema"; });
    var items = [];
    for (var r = headerIndex + 1; r < matrix.length; r++) {
      var row = matrix[r];
      if (!row || row.every(function (cell) { return !String(cell || "").trim(); })) continue;
      var pick = function (index) { return index >= 0 ? String(row[index] || "").trim() : ""; };
      var title = pick(titleCol);
      var person = pick(personCol);
      var id = pick(idCol);
      if (!title && !person && !id) continue;
      if (fold(title) === "demanda" || fold(id) === "id") continue;
      var status = pick(statusCol);
      items.push({
        id: id,
        askedOn: pick(askedCol),
        person: person,
        title: title || "Pedido sem título",
        detail: pick(detailCol),
        status: status || "Aguardando aprovação",
        state: requestState(status),
        decidedBy: pick(byCol),
        decidedOn: pick(decisionCol),
        note: pick(noteCol),
        createdId: pick(createdCol),
        system: systemCol >= 0 ? readSystem(pick(systemCol)) : "",
        order: items.length,
      });
    }
    return { items: items, headerFound: true };
  }

  function requestCounts(items) {
    var pending = 0;
    var approved = 0;
    var rejected = 0;
    for (var i = 0; i < items.length; i++) {
      if (items[i].state === "approved") approved += 1;
      else if (items[i].state === "rejected") rejected += 1;
      else pending += 1;
    }
    return { pending: pending, approved: approved, rejected: rejected, all: items.length };
  }

  function filterRequests(items, query) {
    var folded = fold(query || "");
    if (!folded) return items.slice();
    return items.filter(function (item) {
      return fold([
        item.id, item.person, item.title, item.detail, item.status, item.note, item.createdId, item.askedOn,
      ].join(" ")).indexOf(folded) !== -1;
    });
  }

  function reclassify(items, today) {
    return items.map(function (item) {
      var copy = {};
      for (var key in item) copy[key] = item[key];
      copy.notDone = isNotDone(item.status);
      copy.closed = isClosed(item.status);
      copy.due = dueForItem(item.dueRaw, copy.closed, today);
      return copy;
    });
  }

  var CREDIT_BRL = 30;

  function parseMoney(value) {
    if (value == null || value === "") return null;
    if (typeof value === "number" && isFinite(value)) return Math.round(value * 100) / 100;
    var cleaned = String(value).trim().replace(/r\$/ig, "").replace(/\s/g, "");
    if (!cleaned) return null;
    if (cleaned.indexOf(",") !== -1) cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
    var number = Number(cleaned);
    if (!isFinite(number)) return null;
    return Math.round(number * 100) / 100;
  }

  function formatBRL(value) {
    var cents = Math.round(Number(value) * 100);
    var negative = cents < 0;
    cents = Math.abs(cents);
    var whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    var frac = String(cents % 100).padStart(2, "0");
    return (negative ? "-" : "") + "R$ " + whole + "," + frac;
  }

  function parseCredits(value) {
    var raw = String(value || "").trim();
    if (!raw) return null;
    var label = fold(raw);
    if (label === "-" || label === "—" || label === "a confirmar" || label.indexOf("sem credito") !== -1) return null;
    return parseMoney(raw);
  }

  function isCreditRateLabel(label) {
    return label.indexOf("valor por credito") !== -1 || label.indexOf("valor do credito") !== -1 || label.indexOf("valor unitario") !== -1;
  }

  function findCreditRate(matrix) {
    if (!matrix) return null;
    for (var r = 0; r < matrix.length; r++) {
      var row = matrix[r];
      for (var c = 0; c < row.length; c++) {
        if (!isCreditRateLabel(fold(row[c]))) continue;
        for (var i = c + 1; i < row.length; i++) {
          if (!String(row[i] || "").trim()) continue;
          var parsed = parseMoney(row[i]);
          if (parsed != null && parsed >= 0) return parsed;
          break;
        }
      }
    }
    return null;
  }

  function creditColumn(headers, idCol) {
    // Realizadas is ID, Atualização, Explicação, Nível, Créditos (column F when ID is B).
    // gviz drops the header text of a numeric column, so the nearby label can be blank
    // while a repeated "Créditos estimados" further right stays as text.
    var end = Math.min(headers.length - 1, idCol + 6);
    for (var i = idCol; i <= end; i++) {
      if (fold(headers[i]).indexOf("credito") !== -1) return i;
    }
    return idCol + 4;
  }

  function safeDecode(text) {
    try { return decodeURIComponent(text); } catch (e) { return text; }
  }

  function parseAttachments(text) {
    return String(text || "").split(/\s+/).filter(function (part) {
      return /^https:\/\/[^\s]+\/storage\/v1\/object\/public\/ujump-anexos\//.test(part);
    }).map(function (part) {
      var base = part.split("?")[0];
      var match = /[?&]download=([^&]+)/.exec(part);
      var name = match ? safeDecode(match[1].replace(/\+/g, " ")) : safeDecode(base.split("/").pop());
      var ext = (name.split(".").pop() || "").toLowerCase();
      var kind = /^(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/.test(ext) ? "image"
        : ext === "pdf" ? "pdf"
        : /^(mp4|mov|webm|m4v|3gp|mkv|avi)$/.test(ext) ? "video" : "file";
      return {
        url: base,
        downloadUrl: part.indexOf("download=") === -1 ? base + "?download=" + encodeURIComponent(name) : part,
        name: name,
        kind: kind,
      };
    });
  }

  function parseRealizadas(table) {
    var matrix = tableMatrix(table || { cols: [], rows: [] });
    var headerIndex = -1;
    for (var i = 0; i < matrix.length; i++) {
      var labels = matrix[i].map(fold);
      if (labels.indexOf("id") !== -1 && labels.indexOf("atualizacao") !== -1) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) return { items: [], headerFound: false };
    var headers = matrix[headerIndex];
    var idCol = columnIndex(headers, function (label) { return label === "id"; }, { allowLong: true });
    if (idCol < 0) return { items: [], headerFound: false };
    var pointsCol = creditColumn(headers, idCol);
    var attachCol = columnIndex(headers, function (label) {
      return label === "anexo" || label === "anexos";
    }, { allowLong: true });
    var items = [];
    for (var r = headerIndex + 1; r < matrix.length; r++) {
      var row = matrix[r];
      var id = String(row[idCol] || "").trim();
      if (!id || fold(id) === "id" || fold(id) === "total estimado") continue;
      items.push({
        id: id,
        title: String(row[idCol + 1] || "").trim(),
        detail: String(row[idCol + 2] || "").trim(),
        level: String(row[idCol + 3] || "").trim(),
        credits: parseCredits(row[pointsCol]),
        system: String(row[idCol + 5] || "").trim(),
        date: String(row[idCol + 6] || "").trim(),
        status: String(row[idCol + 7] || "").trim(),
        note: String(row[idCol + 8] || "").trim(),
        attachments: attachCol >= 0 ? parseAttachments(row[attachCol]) : [],
      });
    }
    return { items: items, headerFound: true, creditColumn: pointsCol };
  }

  function paymentSeq(id) {
    var match = /^PG-(\d+)$/i.exec(String(id || "").trim());
    return match ? Number(match[1]) : 0;
  }

  function comparePayments(a, b) {
    var left = parseBRDate(a.date);
    var right = parseBRDate(b.date);
    var ta = left ? left.getTime() : 0;
    var tb = right ? right.getTime() : 0;
    if (ta !== tb) return tb - ta;
    return paymentSeq(b.id) - paymentSeq(a.id);
  }

  function parsePayments(table) {
    var matrix = tableMatrix(table || { cols: [], rows: [] });
    var rate = findCreditRate(matrix);
    var headerIndex = -1;
    for (var i = 0; i < matrix.length; i++) {
      var labels = matrix[i].map(fold);
      var hasId = labels.indexOf("id") !== -1;
      var hasPerson = labels.some(function (label) { return label.indexOf("lancado") !== -1; });
      if (hasId && hasPerson) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) return { items: [], headerFound: false, rate: rate };
    var headers = matrix[headerIndex];
    var idCol = columnIndex(headers, function (label) { return label === "id"; }, { allowLong: true });
    if (idCol < 0) return { items: [], headerFound: false, rate: rate };
    // gviz types Data as date and Valor as number, then drops those header
    // strings. The sheet layout stays ID, Data, Valor, Lançado por.
    var dateCol = columnIndex(headers, function (label) { return label === "data" || label.indexOf("data") === 0; });
    var amountCol = columnIndex(headers, function (label) { return label === "valor"; });
    if (dateCol < 0) dateCol = idCol + 1;
    if (amountCol < 0) amountCol = idCol + 2;
    var personCol = columnIndex(headers, function (label) { return label.indexOf("lancado") !== -1; });
    var noteCol = columnIndex(headers, function (label) { return label.indexOf("observ") !== -1; });
    var statusCol = columnIndex(headers, function (label) { return label === "status" || label.indexOf("status") === 0; });
    var competenceCol = columnIndex(headers, function (label) {
      return label === "competencia" || label.indexOf("competencia") === 0;
    });
    var items = [];
    for (var r = headerIndex + 1; r < matrix.length; r++) {
      var row = matrix[r];
      var pick = function (index) { return index >= 0 ? String(row[index] || "").trim() : ""; };
      var id = pick(idCol);
      if (!id || fold(id) === "id") continue;
      if (!/^PG-\d+$/i.test(id)) continue;
      var status = pick(statusCol);
      var voided = fold(status).indexOf("estorn") !== -1 || fold(status).indexOf("cancel") !== -1;
      items.push({
        id: id,
        date: pick(dateCol),
        amount: parseMoney(pick(amountCol)) || 0,
        person: pick(personCol),
        note: pick(noteCol),
        status: voided ? "Estornado" : (status || "Ativo"),
        voided: voided,
        competence: competenceCol >= 0 ? parseCompetence(pick(competenceCol)) : "",
      });
    }
    items.sort(comparePayments);
    return { items: items, headerFound: true, rate: rate };
  }

  function parseLog(table) {
    var matrix = tableMatrix(table || { cols: [], rows: [] });
    var headerIndex = -1;
    for (var i = 0; i < matrix.length; i++) {
      var labels = matrix[i].map(fold);
      var hasUser = labels.some(function (label) { return label.indexOf("usuario") !== -1; });
      var hasAction = labels.some(function (label) { return label === "acao" || label.indexOf("acao") === 0; });
      if (hasUser && hasAction) {
        headerIndex = i;
        break;
      }
    }
    if (headerIndex < 0) return { items: [], headerFound: false };
    var headers = matrix[headerIndex];
    var whenCol = columnIndex(headers, function (label) { return label.indexOf("data") !== -1; });
    var userCol = columnIndex(headers, function (label) { return label.indexOf("usuario") !== -1; });
    var actionCol = columnIndex(headers, function (label) { return label === "acao" || label.indexOf("acao") === 0; });
    var idCol = columnIndex(headers, function (label) { return label === "id"; }, { allowLong: true });
    var detailCol = columnIndex(headers, function (label) { return label.indexOf("detalhe") !== -1; });
    var amountCol = columnIndex(headers, function (label) { return label === "valor"; });
    if (whenCol < 0) whenCol = 0;
    if (amountCol < 0) amountCol = detailCol >= 0 ? detailCol + 1 : 5;
    var items = [];
    for (var r = headerIndex + 1; r < matrix.length; r++) {
      var row = matrix[r];
      var pick = function (index) { return index >= 0 ? String(row[index] || "").trim() : ""; };
      var action = pick(actionCol);
      var user = pick(userCol);
      if (!action && !user) continue;
      items.push({
        at: pick(whenCol),
        user: user,
        action: fold(action).replace(/\s+/g, "_"),
        id: pick(idCol),
        detail: pick(detailCol),
        amount: parseMoney(pick(amountCol)),
      });
    }
    items.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    return { items: items, headerFound: true };
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function parseCompetence(text) {
    var raw = String(text || "").trim();
    var monthYear = /^(\d{1,2})\s*[\/\-]\s*(\d{2,4})$/.exec(raw);
    if (monthYear) {
      var month = Number(monthYear[1]);
      var year = Number(monthYear[2]);
      if (year < 100) year += 2000;
      if (month >= 1 && month <= 12 && year >= 2000) return pad2(month) + "/" + year;
    }
    var yearMonth = /^(\d{4})\s*[\/\-]\s*(\d{1,2})$/.exec(raw);
    if (yearMonth) {
      var month2 = Number(yearMonth[2]);
      var year2 = Number(yearMonth[1]);
      if (month2 >= 1 && month2 <= 12) return pad2(month2) + "/" + year2;
    }
    return "";
  }

  function monthOfDate(text) {
    var date = parseBRDate(text);
    if (!date) return "";
    return pad2(date.getMonth() + 1) + "/" + date.getFullYear();
  }

  function paymentMonth(item) {
    return (item && item.competence) || monthOfDate(item && item.date) || "";
  }

  function demandMonth(item) {
    return monthOfDate(item && item.date) || "";
  }

  function listMonth(item) {
    if (!item) return "";
    return monthOfDate(item.dueRaw) || monthOfDate(item.registered) || monthOfDate(item.askedOn) || "";
  }

  function currentMonthLabel(today) {
    var now = today || saoPauloToday();
    return pad2(now.getMonth() + 1) + "/" + now.getFullYear();
  }

  function inListMonth(item, month, today) {
    if (!month || month === "todos") return true;
    if (listMonth(item) === month) return true;
    var current = currentMonthLabel(today);
    return month === current && !!(item && !item.closed && !isNotDone(item.status) && item.due && item.due.kind === "overdue");
  }

  var SYSTEMS = ["Ujump Ingresso", "Ujump Evento", "Ubox", "Uixi", "Tráfego Pago", "Sistema de Demandas"];

  function canonicalSystem(text) {
    var folded = fold(text);
    if (!folded) return "";
    for (var i = 0; i < SYSTEMS.length; i++) {
      if (fold(SYSTEMS[i]) === folded) return SYSTEMS[i];
    }
    return "";
  }

  function readSystem(text) {
    var canon = canonicalSystem(text);
    if (canon) return canon;
    return String(text || "").trim();
  }

  function systemLabel(item) {
    var canon = canonicalSystem(item && item.system);
    if (canon) return canon;
    var raw = String(item && item.system || "").trim();
    return raw || "Sem sistema";
  }

  function matchesSystem(item, filter) {
    if (!filter || filter === "todos") return true;
    return systemLabel(item) === filter;
  }

  function monthSortKey(label) {
    var match = /^(\d{2})\/(\d{4})$/.exec(label || "");
    return match ? match[2] + match[1] : "";
  }

  function financeMonths(demands, payments, today) {
    var found = {};
    function add(label) {
      if (monthSortKey(label) >= "202611") found[label] = true;
    }
    (demands || []).forEach(function (item) { add(demandMonth(item)); });
    (payments || []).forEach(function (item) { add(paymentMonth(item)); });
    var now = today || saoPauloToday();
    add(pad2(now.getMonth() + 1) + "/" + now.getFullYear());
    return Object.keys(found).sort(function (a, b) { return monthSortKey(a) < monthSortKey(b) ? -1 : 1; });
  }

  function financeForMonth(demands, payments, rate, month) {
    var items = demands || [];
    var rows = payments || [];
    if (month && month !== "todos") {
      items = items.filter(function (item) { return demandMonth(item) === month; });
      rows = rows.filter(function (item) { return paymentMonth(item) === month; });
    }
    var summary = finance(items, rows, rate);
    summary.month = month && month !== "todos" ? month : "";
    summary.closed = items.slice();
    return summary;
  }

  function finance(items, payments, rate) {
    var list = items || [];
    var credits = 0;
    var missing = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].credits == null) missing.push(list[i]);
      else credits += Number(list[i].credits) || 0;
    }
    var unit = rate == null || !isFinite(Number(rate)) ? CREDIT_BRL : Number(rate);
    var dueCents = Math.round(credits * unit * 100);
    var paidCents = 0;
    var rows = (payments || []).slice().sort(comparePayments);
    for (var p = 0; p < rows.length; p++) {
      if (rows[p].voided) continue;
      paidCents += Math.round((Number(rows[p].amount) || 0) * 100);
    }
    return {
      demands: list.length,
      credits: Math.round(credits * 100) / 100,
      missing: missing,
      rate: unit,
      due: dueCents / 100,
      paid: paidCents / 100,
      balance: (dueCents - paidCents) / 100,
      payments: rows,
    };
  }

  function rawNumber(cell) {
    if (cell == null || cell === "") return 0;
    if (typeof cell === "number" && isFinite(cell)) return Math.round(cell * 100) / 100;
    if (typeof cell !== "object") {
      var direct = parseMoney(cell);
      return direct == null ? 0 : direct;
    }
    if (typeof cell.v === "number" && isFinite(cell.v)) return Math.round(cell.v * 100) / 100;
    var text = cell.f != null && String(cell.f).trim() !== "" ? cell.f : cell.v;
    var parsed = parseMoney(text);
    return parsed == null ? 0 : parsed;
  }

  function campaignKind(text) {
    var folded = fold(text);
    if (!folded) return { id: "outro", label: "Outro" };
    if (folded.indexOf("venda") !== -1 || folded.indexOf("purchase") !== -1 || folded.indexOf("site") !== -1) {
      return { id: "vendas", label: "Vendas" };
    }
    if (folded.indexOf("mensage") !== -1 || folded.indexOf("whats") !== -1 || folded.indexOf("lead") !== -1) {
      return { id: "mensagens", label: "Mensagens" };
    }
    if (folded.indexOf("engaj") !== -1 || folded.indexOf("trafego") !== -1 || folded.indexOf("alcance") !== -1) {
      return { id: "engajamento", label: "Engajamento" };
    }
    return { id: "outro", label: String(text || "").trim() || "Outro" };
  }

  function campaignStatus(text) {
    var folded = fold(text);
    if (folded.indexOf("paus") !== -1) return { id: "pausada", label: "Pausada" };
    if (folded.indexOf("conclu") !== -1 || folded.indexOf("encerr") !== -1 || folded.indexOf("inativ") !== -1) {
      return { id: "concluida", label: "Concluída" };
    }
    if (folded.indexOf("ativ") !== -1 || folded === "on" || folded === "active") return { id: "ativa", label: "Ativa" };
    var raw = String(text || "").trim();
    return { id: raw ? "outro" : "ativa", label: raw || "Ativa" };
  }

  function campaignColumns(headers) {
    function find(test) {
      return columnIndex(headers, test);
    }
    var cols = {
      date: find(function (label) { return label === "data" || (label.indexOf("data") === 0 && label.length < 12); }),
      name: find(function (label) { return label === "campanha" || label.indexOf("campanha") === 0; }),
      type: find(function (label) { return label === "tipo"; }),
      status: find(function (label) { return label === "status"; }),
      spend: find(function (label) { return label.indexOf("investimento") !== -1; }),
      impressions: find(function (label) { return label.indexOf("impress") !== -1; }),
      reach: find(function (label) { return label.indexOf("alcance") !== -1; }),
      clicks: find(function (label) { return label.indexOf("clique") !== -1; }),
      sales: find(function (label) { return label === "vendas"; }),
      revenue: find(function (label) { return label.indexOf("receita") !== -1; }),
      leads: find(function (label) { return label.indexOf("lead") !== -1 || label.indexOf("whatsapp") !== -1; }),
      updated: find(function (label) { return label.indexOf("atualizado") !== -1; }),
      account: find(function (label) { return label === "conta"; }),
    };
    if (cols.name >= 0) {
      var offsets = { type: 1, status: 2, spend: 3, impressions: 4, reach: 5, clicks: 6, sales: 7, revenue: 8, leads: 9, updated: 10 };
      Object.keys(offsets).forEach(function (key) {
        if (cols[key] >= 0) return;
        var index = cols.name + offsets[key];
        if (index < 0 || index >= headers.length) return;
        if (fold(headers[index])) return;
        cols[key] = index;
      });
      if (cols.date < 0 && cols.name > 0) {
        var left = cols.name - 1;
        if (!fold(headers[left])) cols.date = left;
        else if (fold(headers[left]) === "conta" && left > 0 && !fold(headers[left - 1])) cols.date = left - 1;
      }
    }
    return cols;
  }

  function rawStamp(cell) {
    if (cell == null || cell === "") return "";
    if (typeof cell !== "object") return String(cell).trim();
    if (cell.f && /\d{1,2}:\d{2}/.test(String(cell.f))) return String(cell.f).trim();
    var match = /^Date\((-?\d+),(\d+),(\d+)(?:,(\d+),(\d+))?/.exec(String(cell.v == null ? "" : cell.v));
    if (match) {
      var date = new Date(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] || 0), Number(match[5] || 0));
      return formatBR(date) + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
    }
    return cellText(cell);
  }

  function stampValue(text) {
    var match = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(text || ""));
    if (!match) return 0;
    var year = Number(match[3]);
    if (year < 100) year += 2000;
    return new Date(year, Number(match[2]) - 1, Number(match[1]), Number(match[4] || 0), Number(match[5] || 0)).getTime();
  }

  function campaignStampLabel(text) {
    var match = /(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\s+(\d{1,2}):(\d{2})/.exec(String(text || ""));
    if (match) return pad(Number(match[1])) + "/" + pad(Number(match[2])) + " " + pad(Number(match[3])) + ":" + match[4];
    var dateOnly = /(\d{1,2})\/(\d{1,2})/.exec(String(text || ""));
    if (!dateOnly) return "";
    return pad(Number(dateOnly[1])) + "/" + pad(Number(dateOnly[2]));
  }

  // A exportação CSV da planilha mantém números gravados como texto ("10,62"),
  // que o gviz descarta por tipar as colunas de métricas como número.
  function parseCsvRows(text) {
    var rows = [];
    var row = [];
    var field = "";
    var quoted = false;
    var raw = String(text || "").replace(/^\uFEFF/, "");
    for (var i = 0; i < raw.length; i++) {
      var ch = raw.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (raw.charAt(i + 1) === '"') {
            field += '"';
            i++;
          } else {
            quoted = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"' && field === "") {
        quoted = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && raw.charAt(i + 1) === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
    if (field !== "" || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function campaignTableFromCsv(text) {
    var rows = parseCsvRows(text).filter(function (cells) {
      return cells.some(function (value) { return String(value).trim() !== ""; });
    });
    if (!rows.length) return null;
    var header = rows[0].map(function (label) { return String(label).trim(); });
    var folded = header.map(fold);
    if (folded.indexOf("campanha") === -1 || folded.indexOf("data") === -1) return null;
    return {
      cols: header.map(function (label) { return { label: label }; }),
      rows: rows.slice(1).map(function (cells) {
        return {
          c: header.map(function (_, index) {
            var value = cells[index];
            return value == null || value === "" ? null : { v: value };
          }),
        };
      }),
    };
  }

  function parseCampaigns(table) {
    var headers = ((table && table.cols) || []).map(function (col) {
      return col && col.label ? String(col.label).trim() : "";
    });
    var map = campaignColumns(headers);
    if (map.name < 0 && map.date < 0) return { items: [], headerFound: false, updated: "" };
    var items = [];
    ((table && table.rows) || []).forEach(function (row) {
      var cells = (row && row.c) || [];
      function at(index) { return index >= 0 ? cells[index] : null; }
      var when = parseBRDate(cellText(at(map.date)));
      var name = cellText(at(map.name));
      var kind = campaignKind(cellText(at(map.type)));
      var status = campaignStatus(cellText(at(map.status)));
      var spend = rawNumber(at(map.spend));
      var impressions = rawNumber(at(map.impressions));
      var reach = rawNumber(at(map.reach));
      var clicks = rawNumber(at(map.clicks));
      var sales = rawNumber(at(map.sales));
      var revenue = rawNumber(at(map.revenue));
      var leads = rawNumber(at(map.leads));
      if (!name && !when && !spend && !clicks && !sales && !leads && !impressions) return;
      if (fold(name) === "campanha") return;
      items.push({
        date: when ? formatBR(when) : "",
        month: when ? pad2(when.getMonth() + 1) + "/" + when.getFullYear() : "",
        name: canonicalCampaignName(map.account >= 0 ? cellText(at(map.account)) : "", name || "Sem nome"),
        account: map.account >= 0 ? cellText(at(map.account)) : "",
        type: kind.id,
        typeLabel: kind.label,
        status: status.id,
        statusLabel: status.label,
        spend: spend,
        impressions: impressions,
        reach: reach,
        clicks: clicks,
        sales: sales,
        revenue: revenue,
        leads: leads,
        updated: rawStamp(at(map.updated)),
      });
    });
    return { items: items, headerFound: true, updated: campaignUpdated(items) };
  }

  function campaignDate(item) {
    return parseBRDate(item && item.date);
  }

  function campaignWindow(from, to) {
    function asDate(value) {
      if (value instanceof Date && !isNaN(value.getTime())) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
      var iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
      if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      return parseBRDate(value);
    }
    var start = asDate(from);
    var end = asDate(to);
    var swapped = false;
    if (start && end && start.getTime() > end.getTime()) {
      var tmp = start;
      start = end;
      end = tmp;
      swapped = true;
    }
    return { start: start, end: end, swapped: swapped };
  }

  function filterCampaigns(items, period, type, today, options) {
    var now = today || saoPauloToday();
    var start = null;
    var end = null;
    var account = options && options.account && options.account !== "todos" ? options.account : "";
    if (period === "7" || period === "30") {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      start.setDate(start.getDate() - (period === "7" ? 6 : 29));
      end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    } else if (period === "custom") {
      var window = campaignWindow(options && options.from, options && options.to);
      start = window.start;
      end = window.end ? new Date(window.end.getFullYear(), window.end.getMonth(), window.end.getDate(), 23, 59, 59) : null;
    }
    return (items || []).filter(function (item) {
      if (account && item.account !== account) return false;
      if (type && type !== "todos" && item.type !== type) return false;
      if (!period || period === "todos") return true;
      var date = campaignDate(item);
      if (!date) return false;
      if (period === "custom" && (!start || !end)) return false;
      if (start) return date >= start && date <= end;
      return item.month === period;
    });
  }

  function campaignMonths(items) {
    var found = {};
    (items || []).forEach(function (item) {
      if (item.month) found[item.month] = true;
    });
    return Object.keys(found).sort(function (a, b) {
      return monthSortKey(a) < monthSortKey(b) ? -1 : 1;
    });
  }

  function campaignAccounts(items) {
    var found = {};
    (items || []).forEach(function (item) {
      if (item.account) found[item.account] = true;
    });
    return Object.keys(found).sort(function (a, b) { return a.localeCompare(b); });
  }

  function isoDate(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
  }

  function defaultCampaignRange(items, today) {
    var now = today || saoPauloToday();
    var end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var newest = null;
    (items || []).forEach(function (item) {
      var date = campaignDate(item);
      if (date && (!newest || date > newest)) newest = date;
    });
    if (newest && (newest.getFullYear() !== end.getFullYear() || newest.getMonth() !== end.getMonth())) end = newest;
    return { from: isoDate(new Date(end.getFullYear(), end.getMonth(), 1)), to: isoDate(end) };
  }

  function defaultCampaignPeriod(months, today) {
    var current = currentMonthLabel(today);
    if ((months || []).indexOf(current) !== -1) return current;
    return months && months.length ? months[months.length - 1] : "todos";
  }

  function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  function campaignSummary(items) {
    var acc = { spend: 0, clicks: 0, reach: 0, impressions: 0, salesSpend: 0, sales: 0, revenue: 0, messageSpend: 0, leads: 0, engageSpend: 0, engageClicks: 0, engageReach: 0, engageImpressions: 0 };
    (items || []).forEach(function (item) {
      acc.spend += item.spend || 0;
      acc.clicks += item.clicks || 0;
      acc.reach += item.reach || 0;
      acc.impressions += item.impressions || 0;
      if (item.type === "vendas") {
        acc.salesSpend += item.spend || 0;
        acc.sales += item.sales || 0;
        acc.revenue += item.revenue || 0;
      } else if (item.type === "mensagens") {
        acc.messageSpend += item.spend || 0;
        acc.leads += item.leads || 0;
      } else if (item.type === "engajamento") {
        acc.engageSpend += item.spend || 0;
        acc.engageClicks += item.clicks || 0;
        acc.engageReach += item.reach || 0;
        acc.engageImpressions += item.impressions || 0;
      }
    });
    acc.spend = roundMoney(acc.spend);
    acc.salesSpend = roundMoney(acc.salesSpend);
    acc.revenue = roundMoney(acc.revenue);
    acc.messageSpend = roundMoney(acc.messageSpend);
    acc.engageSpend = roundMoney(acc.engageSpend);
    acc.roas = acc.salesSpend > 0 ? acc.revenue / acc.salesSpend : null;
    acc.cpa = acc.sales > 0 ? acc.salesSpend / acc.sales : null;
    acc.cpl = acc.leads > 0 ? acc.messageSpend / acc.leads : null;
    acc.engageCpc = acc.engageClicks > 0 ? acc.engageSpend / acc.engageClicks : null;
    return acc;
  }

  function campaignDays(items) {
    var map = {};
    (items || []).forEach(function (item) {
      if (!item.date) return;
      if (!map[item.date]) {
        map[item.date] = {
          date: item.date,
          vendas: { spend: 0, revenue: 0, sales: 0 },
          mensagens: { spend: 0, leads: 0 },
          engajamento: { spend: 0, clicks: 0, reach: 0, impressions: 0 },
          outro: { spend: 0 },
          spend: 0,
        };
      }
      var day = map[item.date];
      var bucket = day[item.type] ? item.type : "outro";
      day.spend += item.spend || 0;
      day[bucket].spend += item.spend || 0;
      if (bucket === "vendas") {
        day.vendas.revenue += item.revenue || 0;
        day.vendas.sales += item.sales || 0;
      }
      if (bucket === "mensagens") day.mensagens.leads += item.leads || 0;
      if (bucket === "engajamento") {
        day.engajamento.clicks += item.clicks || 0;
        day.engajamento.reach += item.reach || 0;
        day.engajamento.impressions += item.impressions || 0;
      }
    });
    return Object.keys(map).map(function (key) {
      var day = map[key];
      day.spend = roundMoney(day.spend);
      day.vendas.spend = roundMoney(day.vendas.spend);
      day.vendas.revenue = roundMoney(day.vendas.revenue);
      day.mensagens.spend = roundMoney(day.mensagens.spend);
      day.engajamento.spend = roundMoney(day.engajamento.spend);
      day.roas = day.vendas.spend > 0 ? day.vendas.revenue / day.vendas.spend : null;
      day.cpl = day.mensagens.leads > 0 ? day.mensagens.spend / day.mensagens.leads : null;
      day.engageCpc = day.engajamento.clicks > 0 ? day.engajamento.spend / day.engajamento.clicks : null;
      return day;
    }).sort(function (a, b) { return stampValue(a.date) - stampValue(b.date); });
  }

  function campaignGroups(items) {
    var map = {};
    (items || []).forEach(function (item) {
      var account = item.account || "";
      var key = (account ? account + "\n" : "") + (item.name || "Sem nome");
      if (!map[key]) map[key] = [];
      map[key].push(item);
    });
    return Object.keys(map).map(function (key) {
      var rows = map[key].slice().sort(function (a, b) { return stampValue(a.date) - stampValue(b.date); });
      var last = rows[rows.length - 1];
      var spend = 0;
      var clicks = 0;
      var reach = 0;
      var impressions = 0;
      var sales = 0;
      var revenue = 0;
      var leads = 0;
      var vendasSpend = 0;
      var messageSpend = 0;
      var engageSpend = 0;
      var engageClicks = 0;
      var typeSpend = {};
      rows.forEach(function (item) {
        spend += item.spend || 0;
        clicks += item.clicks || 0;
        reach += item.reach || 0;
        impressions += item.impressions || 0;
        sales += item.sales || 0;
        revenue += item.revenue || 0;
        leads += item.leads || 0;
        if (item.type === "vendas") vendasSpend += item.spend || 0;
        if (item.type === "mensagens") messageSpend += item.spend || 0;
        if (item.type === "engajamento") {
          engageSpend += item.spend || 0;
          engageClicks += item.clicks || 0;
        }
        typeSpend[item.type] = (typeSpend[item.type] || 0) + (item.spend || 0);
      });
      var type = last.type;
      var bestSpend = -1;
      Object.keys(typeSpend).forEach(function (id) {
        if (typeSpend[id] > bestSpend) {
          bestSpend = typeSpend[id];
          type = id;
        }
      });
      var labels = { vendas: "Vendas", mensagens: "Mensagens", engajamento: "Engajamento" };
      return {
        name: last.name || "Sem nome",
        account: last.account || "",
        type: type,
        typeLabel: labels[type] || last.typeLabel || "Outro",
        status: last.status,
        statusLabel: last.statusLabel,
        spend: roundMoney(spend),
        clicks: clicks,
        reach: reach,
        impressions: impressions,
        sales: sales,
        revenue: roundMoney(revenue),
        leads: leads,
        roas: vendasSpend > 0 ? revenue / vendasSpend : null,
        cpa: sales > 0 ? vendasSpend / sales : null,
        cpl: leads > 0 ? messageSpend / leads : null,
        cpc: type === "engajamento" ? (engageClicks > 0 ? engageSpend / engageClicks : null) : (clicks > 0 ? spend / clicks : null),
      };
    }).sort(function (a, b) {
      return b.spend - a.spend || a.name.localeCompare(b.name);
    });
  }

  function campaignPairKey(item) {
    var account = (item && item.account) || "";
    var name = (item && item.name) || "Sem nome";
    return (account ? account + "\n" : "") + name;
  }

  function filterActiveCampaigns(items) {
    var keep = {};
    campaignGroups(items).forEach(function (group) {
      if (group.status === "ativa") keep[campaignPairKey(group)] = true;
    });
    return (items || []).filter(function (item) {
      return keep[campaignPairKey(item)];
    });
  }

  var CAMPAIGN_NAME_ALIASES = [
    {
      account: "CA - UjumpPark",
      display: "Passaporte Mensal e Semanal",
      names: [
        "Passaporte Semanal — 14 a 18/12",
        "Passaporte Semanal - 14 a 18/12",
        "Passaporte Mensal e Semanal",
      ],
      sets: {
        "passaporte semanal": { name: "Passaporte Semanal", id: "pausada", label: "Desativado" },
        "passaporte mensal completo": { name: "Passaporte Mensal Completo", id: "ativa", label: "Ativo" },
      },
    },
  ];

  function canonicalCampaignName(account, name) {
    var raw = String(name || "").trim() || "Sem nome";
    var wantedAccount = fold(account);
    var wantedName = fold(raw);
    for (var i = 0; i < CAMPAIGN_NAME_ALIASES.length; i++) {
      var alias = CAMPAIGN_NAME_ALIASES[i];
      if (fold(alias.account) !== wantedAccount) continue;
      for (var n = 0; n < alias.names.length; n++) {
        if (fold(alias.names[n]) === wantedName) return alias.display;
      }
    }
    return raw;
  }

  function campaignAlias(account, name) {
    var display = canonicalCampaignName(account, name);
    var wantedAccount = fold(account);
    for (var i = 0; i < CAMPAIGN_NAME_ALIASES.length; i++) {
      var alias = CAMPAIGN_NAME_ALIASES[i];
      if (fold(alias.account) === wantedAccount && fold(alias.display) === fold(display)) return alias;
    }
    return null;
  }

  function creativeSetStatus(account, campaign, conjunto, explicit) {
    var folded = fold(explicit);
    if (folded) {
      if (folded.indexOf("paus") !== -1 || folded.indexOf("desativ") !== -1 || folded.indexOf("inativ") !== -1) {
        return { id: "pausada", label: "Desativado" };
      }
      if (folded.indexOf("ativ") !== -1 || folded === "on" || folded === "active") {
        return { id: "ativa", label: "Ativo" };
      }
    }
    var alias = campaignAlias(account, campaign);
    var known = alias && alias.sets ? alias.sets[fold(conjunto)] : null;
    if (known) return { id: known.id, label: known.label };
    return { id: "", label: "" };
  }

  var CREATIVE_PAGES_BASE = "https://adilsonzetta.github.io/demandas-ujump-app/criativos/";

  function creativeAssetName(text) {
    var match = /(?:^|\/)((?:i|v|p)_[A-Za-z0-9]+\.(?:jpe?g|webp|mp4))(?:\?|#|$)/i.exec(String(text || "").trim());
    return match ? match[1] : "";
  }

  function pagesCreativeUrl(file) {
    return file ? CREATIVE_PAGES_BASE + file : "";
  }

  function publicMediaUrl(text) {
    var value = String(text || "").trim();
    if (!value) return "";
    var file = creativeAssetName(value);
    if (file) {
      if (/^https:\/\/adilsonzetta\.github\.io\/demandas-ujump-app\/criativos\//i.test(value)) {
        return pagesCreativeUrl(file);
      }
      if (/supabase\.co\/.+\/criativos-campanhas\//i.test(value) || /^criativos\//i.test(value) || /^[ivp]_/i.test(value)) {
        return pagesCreativeUrl(file);
      }
    }
    if (!/^https?:\/\//i.test(value)) return "";
    return value;
  }

  function creativeMediaKind(text, url) {
    var folded = fold(text);
    if (folded.indexOf("carross") !== -1) return "carrossel";
    if (folded.indexOf("video") !== -1) return "video";
    if (folded.indexOf("imag") !== -1) return "imagem";
    var lower = String(url || "").toLowerCase();
    if (/\.(mp4|webm|mov)(\?|#|$)/.test(lower)) return "video";
    return "imagem";
  }

  function creativeColumns(headers) {
    function find(test) {
      return columnIndex(headers, test);
    }
    var cols = {
      account: find(function (label) { return label === "conta"; }),
      campaign: find(function (label) { return label === "campanha" || label.indexOf("campanha") === 0; }),
      ad: find(function (label) { return label === "anuncio" || label.indexOf("anuncio") === 0; }),
      media: find(function (label) { return label === "tipo_midia" || label === "tipo midia" || label.indexOf("tipo_midia") !== -1 || label.indexOf("tipo midia") !== -1; }),
      mediaUrl: find(function (label) { return label === "url_midia" || label === "url midia" || label.indexOf("url_midia") !== -1 || label.indexOf("url midia") !== -1; }),
      coverUrl: find(function (label) { return label === "url_capa" || label === "url capa" || label.indexOf("url_capa") !== -1 || label.indexOf("url capa") !== -1; }),
      order: find(function (label) { return label === "ordem"; }),
      updated: find(function (label) { return label.indexOf("atualizado") !== -1; }),
      file: find(function (label) { return label === "arquivo"; }),
      adId: find(function (label) { return label === "anuncio_id" || label === "anuncio id" || label.indexOf("anuncio_id") !== -1; }),
      conjunto: find(function (label) { return label === "conjunto" || label.indexOf("conjunto") === 0; }),
      setStatus: find(function (label) {
        return label === "status_conjunto" || label === "status conjunto" || label.indexOf("status_conjunto") !== -1 || label.indexOf("status do conjunto") !== -1;
      }),
    };
    if (cols.campaign >= 0) {
      var offsets = { ad: 1, media: 2, mediaUrl: 3, coverUrl: 4, order: 5, updated: 6 };
      Object.keys(offsets).forEach(function (key) {
        if (cols[key] >= 0) return;
        var index = cols.campaign + offsets[key];
        if (index < 0 || index >= headers.length) return;
        if (fold(headers[index])) return;
        cols[key] = index;
      });
      if (cols.account < 0 && cols.campaign > 0 && !fold(headers[cols.campaign - 1])) cols.account = cols.campaign - 1;
    }
    return cols;
  }

  function parseCreatives(table) {
    var headers = ((table && table.cols) || []).map(function (col) {
      return col && col.label ? String(col.label).trim() : "";
    });
    var map = creativeColumns(headers);
    if (map.campaign < 0 || map.mediaUrl < 0) return { items: [], headerFound: false };
    var items = [];
    ((table && table.rows) || []).forEach(function (row, index) {
      var cells = (row && row.c) || [];
      function at(col) { return col >= 0 ? cells[col] : null; }
      var campaign = cellText(at(map.campaign));
      var mediaUrl = publicMediaUrl(cellText(at(map.mediaUrl)));
      if (!mediaUrl && map.file >= 0) mediaUrl = publicMediaUrl(cellText(at(map.file)));
      if (!campaign || fold(campaign) === "campanha") return;
      if (!mediaUrl) return;
      var media = creativeMediaKind(cellText(at(map.media)), mediaUrl);
      var order = map.order >= 0 ? rawNumber(at(map.order)) : 0;
      var coverUrl = publicMediaUrl(cellText(at(map.coverUrl)));
      if (!coverUrl && media === "video") {
        var videoFile = creativeAssetName(mediaUrl);
        if (/^v_/i.test(videoFile)) coverUrl = pagesCreativeUrl(videoFile.replace(/^v_/i, "p_").replace(/\.mp4$/i, ".jpg"));
      }
      var account = map.account >= 0 ? cellText(at(map.account)) : "";
      var canonical = canonicalCampaignName(account, campaign);
      var conjunto = map.conjunto >= 0 ? cellText(at(map.conjunto)) : "";
      var setStatus = creativeSetStatus(account, canonical, conjunto, map.setStatus >= 0 ? cellText(at(map.setStatus)) : "");
      items.push({
        account: account,
        campaign: canonical,
        ad: map.ad >= 0 ? cellText(at(map.ad)) : "",
        media: media,
        mediaUrl: mediaUrl,
        coverUrl: coverUrl,
        order: order > 0 ? order : index + 1,
        updated: map.updated >= 0 ? rawStamp(at(map.updated)) : "",
        adId: map.adId >= 0 ? cellText(at(map.adId)) : "",
        conjunto: conjunto,
        setStatus: setStatus.id,
        setStatusLabel: setStatus.label,
      });
    });
    return { items: items, headerFound: true };
  }

  function creativesForCampaign(items, account, name) {
    var wantedAccount = fold(account);
    var wantedName = fold(canonicalCampaignName(account, name));
    return (items || []).filter(function (item) {
      return item && fold(item.account) === wantedAccount && fold(canonicalCampaignName(item.account, item.campaign)) === wantedName;
    });
  }

  function groupCreativeAds(items) {
    var map = {};
    var keys = [];
    var seenFiles = {};
    (items || []).forEach(function (item, index) {
      if (!item) return;
      var carousel = item.media === "carrossel";
      var setKey = fold(item.conjunto);
      var fileKey = setKey + "\n" + fold(item.ad) + "\n" + String(item.mediaUrl || "");
      if (!carousel && item.mediaUrl && seenFiles[fileKey]) return;
      if (!carousel && item.mediaUrl) seenFiles[fileKey] = true;
      var key;
      if (carousel) key = "c:" + setKey + ":" + (item.adId || item.ad || ("#" + index));
      else if (item.adId) key = "a:" + setKey + ":" + item.adId;
      else key = "a:" + setKey + "\n" + (item.ad || "") + "\n" + (item.mediaUrl || "") + "\n" + index;
      if (!map[key]) {
        map[key] = { ad: item.ad || "", media: item.media, cards: [] };
        keys.push(key);
      }
      var already = map[key].cards.some(function (card) {
        return card.mediaUrl && card.mediaUrl === item.mediaUrl;
      });
      if (already) return;
      map[key].cards.push(item);
      if (carousel) map[key].media = "carrossel";
    });
    return keys.map(function (key) {
      var ad = map[key];
      ad.cards = ad.cards.slice().sort(function (a, b) {
        return (a.order || 0) - (b.order || 0);
      });
      if (ad.media !== "carrossel" && ad.cards.length === 1) ad.media = ad.cards[0].media;
      if (ad.media !== "carrossel" && ad.cards.length > 1) ad.media = "carrossel";
      return ad;
    });
  }

  function groupCreativeSets(items, account, campaign) {
    var list = items || [];
    var sample = list.filter(Boolean)[0] || {};
    var alias = campaignAlias(account || sample.account, campaign || sample.campaign);
    var hasConjunto = list.some(function (item) {
      return item && String(item.conjunto || "").trim();
    });
    if (!hasConjunto && !(alias && alias.sets)) {
      return [{ name: "", status: "", statusLabel: "", ads: groupCreativeAds(list) }];
    }
    var map = {};
    var keys = [];
    list.forEach(function (item) {
      if (!item) return;
      var name = String(item.conjunto || "").trim();
      var key = fold(name) || "__sem_conjunto__";
      if (!map[key]) {
        map[key] = {
          name: name,
          status: item.setStatus || "",
          statusLabel: item.setStatusLabel || "",
          items: [],
        };
        keys.push(key);
      }
      map[key].items.push(item);
      if (!map[key].status && item.setStatus) {
        map[key].status = item.setStatus;
        map[key].statusLabel = item.setStatusLabel || "";
      }
    });
    if (alias && alias.sets) {
      Object.keys(alias.sets).forEach(function (key) {
        if (map[key]) return;
        var known = alias.sets[key];
        map[key] = {
          name: known.name || key,
          status: known.id || "",
          statusLabel: known.label || "",
          items: [],
        };
        keys.push(key);
      });
    }
    return keys.map(function (key) {
      var set = map[key];
      return {
        name: set.name,
        status: set.status,
        statusLabel: set.statusLabel,
        ads: groupCreativeAds(set.items),
      };
    }).filter(function (set) {
      return set.name || (set.ads && set.ads.length);
    }).sort(function (a, b) {
      var rank = function (set) {
        if (set.status === "ativa") return 0;
        if (!set.status) return 1;
        return 2;
      };
      return rank(a) - rank(b) || String(a.name || "").localeCompare(String(b.name || ""));
    });
  }

  function campaignUpdated(items) {
    var best = "";
    var bestValue = 0;
    (items || []).forEach(function (item) {
      var value = stampValue(item.updated);
      if (value >= bestValue) {
        bestValue = value;
        best = item.updated || best;
      }
    });
    return best;
  }

  function calendarWhen(item) {
    var closed = !!(item && (item.closed || isClosed(item.status)));
    var due = parseBRDate(item && item.dueRaw);
    var registered = parseBRDate(item && (item.registered || item.date));
    if (closed) {
      if (due) return { date: due, source: "conclusao" };
      if (registered) return { date: registered, source: "registro" };
      return { date: null, source: "" };
    }
    if (due) return { date: due, source: "conclusao" };
    if (registered) return { date: registered, source: "registro" };
    return { date: null, source: "" };
  }

  function calendarEntries(items, doneLog) {
    var seen = {};
    var list = [];
    (items || []).forEach(function (item) {
      var id = String(item && item.id || "").trim();
      if (id) seen[id.toUpperCase()] = true;
      var when = calendarWhen(item);
      var closed = !!(item.closed || isClosed(item.status));
      list.push({
        id: id,
        title: item.title || "Sem título",
        status: item.status || (closed ? "Concluído" : "A fazer"),
        system: item.system || "",
        closed: closed,
        next: item.next || "",
        dueRaw: item.dueRaw || "",
        registered: item.registered || "",
        date: when.date ? formatBR(when.date) : "",
        dayKey: when.date ? isoDate(when.date) : "",
        source: when.source,
      });
    });
    (doneLog || []).forEach(function (done) {
      var id = String(done && done.id || "").trim();
      if (!id || seen[id.toUpperCase()]) return;
      var date = parseBRDate(done.date);
      list.push({
        id: id,
        title: done.title || "Sem título",
        status: done.status || "Concluído",
        system: done.system || "",
        closed: true,
        next: "",
        dueRaw: done.date || "",
        registered: "",
        date: date ? formatBR(date) : "",
        dayKey: date ? isoDate(date) : "",
        source: date ? "conclusao" : "",
      });
    });
    return list;
  }

  function formatRatio(value) {
    var number = Number(value);
    if (!isFinite(number) || number <= 0) return "—";
    return (Math.round(number * 10) / 10).toFixed(1).replace(".", ",") + "x";
  }

  return {
    fold: fold,
    cellText: cellText,
    parseDemands: parseDemands,
    parseSummary: parseSummary,
    parseRequests: parseRequests,
    parseRealizadas: parseRealizadas,
    parseAttachments: parseAttachments,
    parsePayments: parsePayments,
    parseCompetence: parseCompetence,
    monthOfDate: monthOfDate,
    paymentMonth: paymentMonth,
    demandMonth: demandMonth,
    listMonth: listMonth,
    currentMonthLabel: currentMonthLabel,
    inListMonth: inListMonth,
    SYSTEMS: SYSTEMS,
    canonicalSystem: canonicalSystem,
    systemLabel: systemLabel,
    matchesSystem: matchesSystem,
    financeMonths: financeMonths,
    financeForMonth: financeForMonth,
    parseLog: parseLog,
    parseMoney: parseMoney,
    formatBRL: formatBRL,
    formatRatio: formatRatio,
    parseCampaigns: parseCampaigns,
    campaignTableFromCsv: campaignTableFromCsv,
    parseCreatives: parseCreatives,
    creativeAssetName: creativeAssetName,
    pagesCreativeUrl: pagesCreativeUrl,
    canonicalCampaignName: canonicalCampaignName,
    creativesForCampaign: creativesForCampaign,
    groupCreativeAds: groupCreativeAds,
    groupCreativeSets: groupCreativeSets,
    filterCampaigns: filterCampaigns,
    campaignMonths: campaignMonths,
    campaignAccounts: campaignAccounts,
    campaignWindow: campaignWindow,
    defaultCampaignRange: defaultCampaignRange,
    defaultCampaignPeriod: defaultCampaignPeriod,
    campaignSummary: campaignSummary,
    campaignDays: campaignDays,
    campaignGroups: campaignGroups,
    filterActiveCampaigns: filterActiveCampaigns,
    campaignUpdated: campaignUpdated,
    campaignStampLabel: campaignStampLabel,
    calendarEntries: calendarEntries,
    finance: finance,
    CREDIT_BRL: CREDIT_BRL,
    classifyDue: classifyDue,
    dueForItem: dueForItem,
    isClosed: isClosed,
    isNotDone: isNotDone,
    filterItems: filterItems,
    filterRequests: filterRequests,
    requestCounts: requestCounts,
    counts: counts,
    reclassify: reclassify,
    saoPauloToday: saoPauloToday,
  };
});

/**
 * Aprovação das solicitações UJUMP.
 * Cole este arquivo no Apps Script ligado à planilha.
 * A função setupSolicitacoes cria a aba. O app da web grava aprovação e recusa.
 */
var REQUEST_SHEET = "Solicitações";
var TRACKING_SHEET = "Acompanhamento";
var DONE_SHEET = "Realizadas";
var PAYMENT_SHEET = "Pagamentos";
var STATUS_PENDING = "Aguardando aprovação";
var STATUS_APPROVED = "Aprovada";
var STATUS_REJECTED = "Recusada";
var STATUS_DONE = "Concluído";
var STATUS_PAYMENT = "Ativo";
var STATUS_VOID = "Estornado";
var CREDIT_BRL = 30;
var ACTIONS = ["health", "people", "login", "approve", "reject", "complete", "payment", "payment_void"];
var LOG_SHEET = "Log";
var SCRIPT_VERSION = "2026-11-28-nao-feita";
var NOT_DONE_SHEET = "Não realizadas";
var NOT_DONE_HEADERS = ["ID", "Demanda", "Data", "Quem", "Observação"];
var STATUS_NOT_DONE = "Não realizada";
var LOG_HEADERS = ["Data/hora", "Usuário", "Ação", "ID", "Detalhe", "Valor"];
var PAYMENT_HEADERS = ["ID", "Data", "Valor", "Lançado por", "Observação", "Status"];
var USERS_SHEET = "Usuários";
var REQUEST_HEADERS = [
  "ID",
  "Data do pedido",
  "Solicitante",
  "Demanda",
  "Descrição",
  "Status",
  "Aprovado por",
  "Data da decisão",
  "Observação",
  "Item criado",
];

function setupSolicitacoes() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(REQUEST_SHEET);
  if (!sheet) sheet = ss.insertSheet(REQUEST_SHEET);
  ensureRequestHeaders_(sheet);
  formatRequestSheet_(sheet);
  ensureExampleRequest_(sheet);
  SpreadsheetApp.flush();
  return "Aba " + REQUEST_SHEET + " pronta.";
}

function ensureExampleRequest_(sheet) {
  var map = requestMap_(sheet);
  var last = sheet.getLastRow();
  if (last >= 2) {
    var ids = sheet.getRange(2, map.id, last - 1, 1).getDisplayValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || "").trim()) return;
    }
  }
  var row = Math.max(last, 1) + 1;
  if (map.id) sheet.getRange(row, map.id).setValue("S-01");
  if (map.asked) sheet.getRange(row, map.asked).setValue(today_()).setNumberFormat("dd/MM/yyyy");
  if (map.person) sheet.getRange(row, map.person).setValue("Fred");
  if (map.title) sheet.getRange(row, map.title).setValue("Demanda de exemplo para teste");
  if (map.detail) sheet.getRange(row, map.detail).setValue("Pedido de exemplo para testar a aprovação no celular.");
  if (map.status) sheet.getRange(row, map.status).setValue(STATUS_PENDING);
}

function doGet(e) {
  return handle_((e && e.parameter) || {}, e && e.parameter && e.parameter.callback);
}

function doPost(e) {
  var data = {};
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (err) {
    data = {};
  }
  var params = (e && e.parameter) || {};
  Object.keys(params).forEach(function (key) {
    if (data[key] == null || data[key] === "") data[key] = params[key];
  });
  return handle_(data, data.callback || params.callback);
}

function handle_(data, callback) {
  var action = String((data && data.action) || "health");
  try {
    if (action === "health") {
      return respond_({
        ok: true,
        ready: pinConfigured_(),
        actions: ACTIONS,
        version: SCRIPT_VERSION,
        creditBrl: creditRate_(),
      }, callback);
    }
    if (action === "people") {
      return respond_({ ok: true, people: listPeople_() }, callback);
    }
    if (ACTIONS.indexOf(action) === -1) {
      return respond_({ ok: false, error: "Ação desconhecida.", actions: ACTIONS }, callback);
    }
    if (action === "login") {
      var signed = login_(data);
      logAction_(signed.name, "login", "", signed.role, "");
      return respond_({ ok: true, name: signed.name, role: signed.role }, callback);
    }
    var roles = action === "complete" ? ["aprovador", "executor"] : ["aprovador"];
    var user = actor_(data, roles);
    data.name = user.name;
    var result = action === "approve"
      ? approve_(data)
      : action === "reject"
        ? reject_(data)
        : action === "payment"
          ? payment_(data)
          : action === "payment_void"
            ? paymentVoid_(data)
            : complete_(data);
    return respond_(result, callback);
  } catch (err) {
    return respond_({
      ok: false,
      error: String((err && err.message) || err),
      code: (err && err.code) || "error",
    }, callback);
  }
}

function onEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  if (sheet.getName() !== REQUEST_SHEET) return;
  var start = e.range.getRow();
  var count = e.range.getNumRows();
  if (start === 1 && count === 1) return;
  for (var row = start; row < start + count; row++) {
    if (row > 1) fillNewRequestRow_(sheet, row);
  }
}

function approve_(data) {
  return withLock_(function () {
    var sheet = requestsSheet_();
    var map = requestMap_(sheet);
    var found = findRequestRow_(sheet, map, data.id);
    var comment = cleanText_(data.comment, 2000);
    var name = cleanText_(data.name, 80);
    var created = map.created ? String(sheet.getRange(found.row, map.created).getDisplayValue() || "").trim() : "";
    var status = fold_(sheet.getRange(found.row, map.status).getDisplayValue());
    if (status.indexOf("aprov") !== -1 && created) {
      return { ok: true, id: found.id, status: STATUS_APPROVED, itemId: created, already: true };
    }
    var itemId = created || appendTrackingItem_(found.values, comment);
    sheet.getRange(found.row, map.status).setValue(STATUS_APPROVED);
    if (map.by) sheet.getRange(found.row, map.by).setValue(name);
    if (map.decision) {
      sheet.getRange(found.row, map.decision).setValue(today_()).setNumberFormat("dd/MM/yyyy");
    }
    if (map.note && comment) {
      var previous = String(sheet.getRange(found.row, map.note).getDisplayValue() || "").trim();
      sheet.getRange(found.row, map.note).setValue(previous ? previous + "\n" + comment : comment);
    }
    if (map.created) sheet.getRange(found.row, map.created).setValue(itemId);
    notify_("Pedido aprovado", found.id + " virou " + itemId, "?tab=ativas&id=" + encodeURIComponent(itemId));
    logAction_(name, "approve", itemId || found.id, found.id, "");
    return { ok: true, id: found.id, status: STATUS_APPROVED, itemId: itemId };
  });
}

function reject_(data) {
  return withLock_(function () {
    var sheet = requestsSheet_();
    var map = requestMap_(sheet);
    var found = findRequestRow_(sheet, map, data.id);
    var status = fold_(sheet.getRange(found.row, map.status).getDisplayValue());
    var created = map.created ? String(sheet.getRange(found.row, map.created).getDisplayValue() || "").trim() : "";
    if (status.indexOf("aprov") !== -1 || created) {
      fail_("Este pedido já foi aprovado" + (created ? " e virou " + created : "") + ". Ajuste a planilha se precisar desfazer.", "already-approved");
    }
    var comment = cleanText_(data.comment, 2000);
    var name = cleanText_(data.name, 80);
    sheet.getRange(found.row, map.status).setValue(STATUS_REJECTED);
    if (map.by) sheet.getRange(found.row, map.by).setValue(name);
    if (map.decision) {
      sheet.getRange(found.row, map.decision).setValue(today_()).setNumberFormat("dd/MM/yyyy");
    }
    if (map.note && comment) {
      var previous = String(sheet.getRange(found.row, map.note).getDisplayValue() || "").trim();
      sheet.getRange(found.row, map.note).setValue(previous ? previous + "\n" + comment : comment);
    }
    notify_("Pedido recusado", found.id + (name ? " · " + name : ""), "?tab=aprovar");
    logAction_(name, "reject", found.id, comment, "");
    return { ok: true, id: found.id, status: STATUS_REJECTED };
  });
}

function complete_(data) {
  return withLock_(function () {
    var id = String(data.id || "").trim();
    if (!/^P-\d+$/i.test(id)) fail_("Informe um ID no formato P-01.", "id");
    var ss = SpreadsheetApp.getActive();
    var tracking = ss.getSheetByName(TRACKING_SHEET);
    if (!tracking) fail_("Não encontrei a aba Acompanhamento.", "sheet");
    var found = findTrackingItem_(tracking, id);
    var name = cleanText_(data.name, 80);
    var comment = cleanText_(data.obs || data.comment, 2000);
    var done = isDoneFlag_(data.done);
    if (!done) {
      if (found.statusCol) tracking.getRange(found.row, found.statusCol).setValue(STATUS_NOT_DONE);
      if (found.dueCol) tracking.getRange(found.row, found.dueCol).setValue(today_()).setNumberFormat("dd/MM/yyyy");
      appendNotDone_(ss, {
        id: found.id,
        title: found.title,
        name: name,
        comment: comment,
      });
      notify_(
        "Demanda não realizada",
        found.id + " · " + (found.title || "") + (name ? " · " + name : ""),
        "?tab=atividade"
      );
      logAction_(name, "not_done", found.id, comment || found.title, "");
      return { ok: true, id: found.id, status: STATUS_NOT_DONE, done: false };
    }
    var alreadyDone = fold_(found.status).indexOf("conclu") !== -1;
    if (found.statusCol) tracking.getRange(found.row, found.statusCol).setValue(STATUS_DONE);
    if (found.dueCol) tracking.getRange(found.row, found.dueCol).setValue(today_()).setNumberFormat("dd/MM/yyyy");
    var realizadasId = appendRealizadas_(ss, {
      id: found.id,
      title: found.title,
      detail: found.detail,
      name: name,
      comment: comment,
    });
    notify_(
      "Demanda concluída",
      found.id + " · " + (found.title || "") + (name ? " · " + name : ""),
      "?tab=concluidas&id=" + encodeURIComponent(found.id)
    );
    logAction_(name, "complete", found.id, comment || found.title, "");
    return {
      ok: true,
      id: found.id,
      status: STATUS_DONE,
      realizadasId: realizadasId,
      already: alreadyDone,
      done: true,
    };
  });
}

function isDoneFlag_(value) {
  if (value == null || value === "") return true;
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  var text = fold_(value);
  if (text === "false" || text === "0" || text === "nao" || text === "não") return false;
  return true;
}

function setupNaoRealizadas() {
  ensureNotDoneSheet_();
  SpreadsheetApp.flush();
  return "Aba Não realizadas pronta.";
}

function ensureNotDoneSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(NOT_DONE_SHEET);
  if (!sheet) sheet = ss.insertSheet(NOT_DONE_SHEET);
  var header = sheet.getLastColumn() ? fold_(sheet.getRange(1, 1).getDisplayValue()) : "";
  if (header !== "id") {
    sheet.getRange(1, 1, 1, NOT_DONE_HEADERS.length).setValues([NOT_DONE_HEADERS]);
  }
  sheet.getRange(1, 1, 1, NOT_DONE_HEADERS.length).setBackground("#000000").setFontColor("#ffffff").setFontWeight("bold");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 90);
  sheet.setColumnWidth(2, 280);
  sheet.setColumnWidth(3, 120);
  sheet.setColumnWidth(4, 160);
  sheet.setColumnWidth(5, 320);
  return sheet;
}

function appendNotDone_(ss, item) {
  var sheet = ensureNotDoneSheet_();
  var last = sheet.getLastRow();
  var row = 0;
  if (last >= 2) {
    var ids = sheet.getRange(2, 1, last - 1, 1).getDisplayValues();
    var wanted = String(item.id || "").trim().toUpperCase();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || "").trim().toUpperCase() === wanted) {
        row = i + 2;
        break;
      }
    }
  }
  if (!row) {
    row = Math.max(last, 1) + 1;
    sheet.getRange(row, 1).setValue(item.id);
    sheet.getRange(row, 2).setValue(item.title || item.id);
  }
  sheet.getRange(row, 3).setValue(today_()).setNumberFormat("dd/MM/yyyy");
  sheet.getRange(row, 4).setValue(item.name || "");
  var previous = String(sheet.getRange(row, 5).getDisplayValue() || "").trim();
  var note = item.comment || "";
  if (note) sheet.getRange(row, 5).setValue(previous ? previous + "\n" + note : note);
  return item.id;
}

function setupLog() {
  ensureLogSheet_();
  SpreadsheetApp.flush();
  return "Aba Log pronta.";
}

function ensureLogSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(LOG_SHEET);
  if (!sheet) sheet = ss.insertSheet(LOG_SHEET);
  var header = sheet.getLastColumn() ? fold_(sheet.getRange(1, 1).getDisplayValue()) : "";
  if (header.indexOf("data") === -1) {
    sheet.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);
  }
  sheet.getRange(1, 1, 1, LOG_HEADERS.length).setBackground("#000000").setFontColor("#ffffff").setFontWeight("bold");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 180);
  sheet.setColumnWidth(2, 140);
  sheet.setColumnWidth(3, 140);
  sheet.setColumnWidth(4, 110);
  sheet.setColumnWidth(5, 240);
  sheet.setColumnWidth(6, 120);
  return sheet;
}

function logAction_(user, action, id, detail, amount) {
  try {
    var sheet = ensureLogSheet_();
    var zone = Session.getScriptTimeZone() || "America/Sao_Paulo";
    var when = Utilities.formatDate(new Date(), zone, "yyyy-MM-dd'T'HH:mm:ss");
    var row = Math.max(sheet.getLastRow(), 1) + 1;
    var value = amount == null || amount === "" ? "" : amount;
    sheet.getRange(row, 1).setNumberFormat("@");
    sheet.getRange(row, 1, 1, 6).setValues([[when, user || "", action || "", id || "", detail || "", value]]);
  } catch (err) {
    // O registro não impede a ação.
  }
}

function setupPagamentos() {
  var sheet = ensurePaymentSheet_();
  SpreadsheetApp.flush();
  return "Aba " + sheet.getName() + " pronta. Valor por crédito: " + creditRate_() + ".";
}

function payment_(data) {
  return withLock_(function () {
    var amount = parseMoney_(data.amount);
    if (amount == null || amount <= 0) fail_("Informe o valor pago.", "amount");
    if (amount > 10000000) fail_("Valor acima do limite.", "amount");
    var when = parseInputDate_(data.date) || today_();
    var note = cleanText_(data.comment, 2000);
    var name = cleanText_(data.name, 80);
    var sheet = ensurePaymentSheet_();
    var map = paymentMap_(sheet);
    var id = nextPaymentId_(sheet, map);
    var row = Math.max(sheet.getLastRow(), map.headerRow) + 1;
    sheet.getRange(row, map.id).setValue(id);
    sheet.getRange(row, map.date).setValue(when).setNumberFormat("dd/MM/yyyy");
    sheet.getRange(row, map.amount).setValue(amount).setNumberFormat('"R$" #,##0.00');
    sheet.getRange(row, map.person).setValue(name);
    if (map.note) sheet.getRange(row, map.note).setValue(note);
    sheet.getRange(row, map.status).setValue(STATUS_PAYMENT);
    notify_(
      "Pagamento registrado: " + formatMoney_(amount),
      id + (name ? " · " + name : "") + (note ? " · " + note : ""),
      "?tab=financeiro"
    );
    logAction_(name, "payment", id, note, amount);
    return { ok: true, id: id, amount: amount, date: Utilities.formatDate(when, Session.getScriptTimeZone() || "America/Sao_Paulo", "dd/MM/yyyy"), status: STATUS_PAYMENT };
  });
}

function paymentVoid_(data) {
  return withLock_(function () {
    var id = String(data.id || "").trim();
    if (!/^PG-\d+$/i.test(id)) fail_("Informe um pagamento PG-01.", "id");
    var sheet = ensurePaymentSheet_();
    var map = paymentMap_(sheet);
    var found = findPaymentRow_(sheet, map, id);
    var status = fold_(sheet.getRange(found.row, map.status).getDisplayValue());
    if (status.indexOf("estorn") !== -1) {
      return { ok: true, id: found.id, status: STATUS_VOID, already: true };
    }
    sheet.getRange(found.row, map.status).setValue(STATUS_VOID);
    logAction_(cleanText_(data.name, 80), "payment_void", found.id, "", "");
    return { ok: true, id: found.id, status: STATUS_VOID };
  });
}

function ensurePaymentSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(PAYMENT_SHEET);
  if (!sheet) sheet = ss.insertSheet(PAYMENT_SHEET);
  var width = PAYMENT_HEADERS.length;
  var headers = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), width)).getDisplayValues()[0] : [];
  if (fold_(headers[0]) !== "id") {
    sheet.getRange(1, 1, 1, width).setValues([PAYMENT_HEADERS]);
  }
  sheet.getRange(1, 1, 1, width).setBackground("#000000").setFontColor("#ffffff").setFontWeight("bold");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 90);
  sheet.setColumnWidth(2, 120);
  sheet.setColumnWidth(3, 140);
  sheet.setColumnWidth(4, 160);
  sheet.setColumnWidth(5, 280);
  sheet.setColumnWidth(6, 120);
  var statusRule = SpreadsheetApp.newDataValidation().requireValueInList([STATUS_PAYMENT, STATUS_VOID], true).setAllowInvalid(false).build();
  sheet.getRange(2, 6, Math.max(sheet.getMaxRows() - 1, 1), 1).setDataValidation(statusRule);
  var rateLabel = String(sheet.getRange(1, 8).getDisplayValue() || "").trim();
  if (!rateLabel) sheet.getRange(1, 8).setValue("Valor por crédito");
  if (!String(sheet.getRange(1, 9).getDisplayValue() || "").trim()) {
    sheet.getRange(1, 9).setValue(creditRate_()).setNumberFormat('"R$" #,##0.00');
  }
  return sheet;
}

function paymentMap_(sheet) {
  var headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), PAYMENT_HEADERS.length)).getDisplayValues()[0];
  return {
    headerRow: 1,
    id: columnBy_(headers, function (label) { return label === "id"; }) || 1,
    date: columnBy_(headers, function (label) { return label === "data" || label.indexOf("data") === 0; }) || 2,
    amount: columnBy_(headers, function (label) { return label === "valor"; }) || 3,
    person: columnBy_(headers, function (label) { return label.indexOf("lancado") !== -1; }) || 4,
    note: columnBy_(headers, function (label) { return label.indexOf("observ") !== -1; }) || 5,
    status: columnBy_(headers, function (label) { return label === "status" || label.indexOf("status") === 0; }) || 6,
  };
}

function nextPaymentId_(sheet, map) {
  var last = sheet.getLastRow();
  var max = 0;
  if (last > map.headerRow) {
    var values = sheet.getRange(map.headerRow + 1, map.id, last - map.headerRow, 1).getDisplayValues();
    values.forEach(function (row) {
      var match = /^PG-(\d+)$/i.exec(String(row[0] || "").trim());
      if (match) max = Math.max(max, Number(match[1]));
    });
  }
  return formatCode_("PG", max + 1);
}

function findPaymentRow_(sheet, map, id) {
  var last = sheet.getLastRow();
  if (last <= map.headerRow) fail_("Não encontrei o pagamento " + id + ".", "missing");
  var values = sheet.getRange(map.headerRow + 1, map.id, last - map.headerRow, 1).getDisplayValues();
  var wanted = id.toUpperCase();
  for (var i = 0; i < values.length; i++) {
    var current = String(values[i][0] || "").trim();
    if (current.toUpperCase() === wanted) return { row: map.headerRow + 1 + i, id: current };
  }
  fail_("Não encontrei o pagamento " + id + ".", "missing");
}

function creditRate_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(PAYMENT_SHEET);
  if (sheet) {
    var label = fold_(sheet.getRange(1, 8).getDisplayValue());
    if (label.indexOf("valor por credito") !== -1 || label.indexOf("valor do credito") !== -1) {
      var fromCell = parseMoney_(sheet.getRange(1, 9).getValue());
      if (fromCell != null && fromCell >= 0) return fromCell;
    }
  }
  var prop = PropertiesService.getScriptProperties().getProperty("CREDIT_BRL");
  var fromProp = parseMoney_(prop);
  if (fromProp != null && fromProp >= 0) return fromProp;
  return CREDIT_BRL;
}

function parseMoney_(value) {
  if (typeof value === "number" && isFinite(value)) return Math.round(value * 100) / 100;
  var cleaned = String(value || "").trim().replace(/R\$/ig, "").replace(/\s/g, "");
  if (!cleaned) return null;
  if (cleaned.indexOf(",") !== -1) cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100) / 100;
}

function parseInputDate_(value) {
  var iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  return parseSheetDate_(value);
}

function formatMoney_(value) {
  var cents = Math.round(Number(value) * 100);
  var negative = cents < 0;
  cents = Math.abs(cents);
  var whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  var frac = ("0" + (cents % 100)).slice(-2);
  return (negative ? "-R$ " : "R$ ") + whole + "," + frac;
}

function findTrackingItem_(sheet, id) {
  var headerRow = findTrackingHeaderRow_(sheet);
  var width = Math.max(sheet.getLastColumn(), 7);
  var headers = sheet.getRange(headerRow, 1, 1, width).getDisplayValues()[0];
  var demandaCol = columnBy_(headers, function (label) { return label === "demanda" || endsWith_(label, " demanda"); });
  if (!demandaCol) fail_("Não encontrei a coluna Demanda em Acompanhamento.", "format");
  var idCol = findIdColumn_(headers, demandaCol);
  var statusCol = columnBy_(headers, function (label) { return label === "situacao" || label.indexOf("situacao") !== -1; });
  var dueCol = columnBy_(headers, function (label) { return label.indexOf("conclus") !== -1; });
  var nextCol = columnBy_(headers, function (label) { return label.indexOf("proximo") !== -1; });
  var last = Math.max(sheet.getLastRow(), headerRow);
  var values = sheet.getRange(headerRow + 1, 1, Math.max(last - headerRow, 1), width).getDisplayValues();
  var wanted = id.toUpperCase();
  for (var i = 0; i < values.length; i++) {
    var current = String(values[i][idCol - 1] || "").trim();
    if (current.toUpperCase() !== wanted) continue;
    return {
      row: headerRow + 1 + i,
      id: current,
      title: String(values[i][demandaCol - 1] || "").trim(),
      detail: nextCol ? String(values[i][nextCol - 1] || "").trim() : "",
      status: statusCol ? String(values[i][statusCol - 1] || "").trim() : "",
      statusCol: statusCol,
      dueCol: dueCol,
    };
  }
  fail_("Não encontrei a demanda " + id + " em Acompanhamento.", "missing");
}

function appendRealizadas_(ss, item) {
  var sheet = ss.getSheetByName(DONE_SHEET);
  if (!sheet) fail_("Não encontrei a aba Realizadas.", "sheet");
  var layout = realizadasLayout_(sheet);
  if (realizadasHasId_(sheet, layout, item.id)) {
    appendSheetNote_(sheet, layout.note, findRealizadasRow_(sheet, layout, item.id), item);
    return item.id;
  }
  var row = Math.max(sheet.getLastRow(), layout.headerRow) + 1;
  var width = Math.max(layout.note, sheet.getLastColumn(), 10);
  sheet.getRange(row, 1, 1, width).clearFormat().clearDataValidations();
  sheet.getRange(row, 1, 1, width).setFontWeight("normal").setFontColor("#1a2420").setBackground(null).setWrap(true);
  sheet.getRange(row, layout.id).setValue(item.id);
  sheet.getRange(row, layout.title).setValue(item.title || item.id);
  sheet.getRange(row, layout.explain).setValue(item.detail || item.title || "");
  sheet.getRange(row, layout.system).setValue("Eventos UJUMP");
  sheet.getRange(row, layout.date).setValue(today_()).setNumberFormat("dd/MM/yyyy");
  sheet.getRange(row, layout.status).setValue(STATUS_DONE);
  var notes = [];
  if (item.name) notes.push("Concluído por " + item.name + ".");
  else notes.push("Concluído no aplicativo.");
  if (item.comment) notes.push(item.comment);
  sheet.getRange(row, layout.note).setValue(notes.join("\n"));
  return item.id;
}

function realizadasLayout_(sheet) {
  var rows = Math.min(Math.max(sheet.getLastRow(), 1), 8);
  var cols = Math.max(sheet.getLastColumn(), 10);
  var values = sheet.getRange(1, 1, rows, cols).getDisplayValues();
  for (var r = 0; r < values.length; r++) {
    var idCol = 0;
    var titleCol = 0;
    for (var c = 0; c < values[r].length; c++) {
      var label = fold_(values[r][c]);
      if (label === "id") idCol = c + 1;
      if (label === "atualizacao") titleCol = c + 1;
    }
    if (idCol && titleCol) {
      return {
        headerRow: r + 1,
        id: idCol,
        title: idCol + 1,
        explain: idCol + 2,
        level: idCol + 3,
        points: idCol + 4,
        system: idCol + 5,
        date: idCol + 6,
        status: idCol + 7,
        note: idCol + 8,
      };
    }
  }
  return { headerRow: 3, id: 2, title: 3, explain: 4, level: 5, points: 6, system: 7, date: 8, status: 9, note: 10 };
}

function findRealizadasRow_(sheet, layout, id) {
  var last = sheet.getLastRow();
  if (last <= layout.headerRow) return 0;
  var values = sheet.getRange(layout.headerRow + 1, layout.id, last - layout.headerRow, 1).getDisplayValues();
  var wanted = String(id || "").trim().toUpperCase();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || "").trim().toUpperCase() === wanted) return layout.headerRow + 1 + i;
  }
  return 0;
}

function appendSheetNote_(sheet, column, row, item) {
  if (!row || !column) return;
  var previous = String(sheet.getRange(row, column).getDisplayValue() || "").trim();
  var extra = [];
  if (item.name) extra.push("Concluído por " + item.name + ".");
  if (item.comment) extra.push(item.comment);
  if (!extra.length) return;
  var text = extra.join(" ");
  sheet.getRange(row, column).setValue(previous ? previous + "\n" + text : text);
}

function realizadasHasId_(sheet, layout, id) {
  var last = sheet.getLastRow();
  if (last <= layout.headerRow) return false;
  var values = sheet.getRange(layout.headerRow + 1, layout.id, last - layout.headerRow, 1).getDisplayValues();
  var wanted = String(id || "").trim().toUpperCase();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || "").trim().toUpperCase() === wanted) return true;
  }
  return false;
}

function appendTrackingItem_(request, comment) {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(TRACKING_SHEET);
  if (!sheet) fail_("Não encontrei a aba Acompanhamento.", "sheet");
  var headerRow = findTrackingHeaderRow_(sheet);
  var headers = sheet.getRange(headerRow, 1, 1, Math.max(sheet.getLastColumn(), 7)).getDisplayValues()[0];
  var demandaCol = columnBy_(headers, function (label) { return label === "demanda" || endsWith_(label, " demanda"); });
  if (!demandaCol) fail_("Não encontrei a coluna Demanda em Acompanhamento.", "format");
  var idCol = findIdColumn_(headers, demandaCol);
  var statusCol = columnBy_(headers, function (label) { return label === "situacao" || label.indexOf("situacao") !== -1; });
  var dueCol = columnBy_(headers, function (label) { return label.indexOf("conclus") !== -1; });
  var nextCol = columnBy_(headers, function (label) { return label.indexOf("proximo") !== -1; });
  var registroCol = columnBy_(headers, function (label) { return label === "registro" || label.indexOf("registro") === 0; });
  var itemId = nextTrackingId_(sheet, idCol, headerRow);
  sheet.insertRowAfter(headerRow);
  var row = headerRow + 1;
  var width = Math.max(sheet.getLastColumn(), registroCol || 7, idCol);
  sheet.getRange(row, 1, 1, width).clearFormat().clearDataValidations();
  sheet.getRange(row, 1, 1, width).setFontWeight("normal").setFontColor("#1a2420").setBackground(null);
  if (idCol) sheet.getRange(row, idCol).setValue(itemId);
  if (demandaCol) sheet.getRange(row, demandaCol).setValue(request.title);
  if (statusCol) sheet.getRange(row, statusCol).setValue("A fazer");
  if (dueCol) sheet.getRange(row, dueCol).clearContent();
  if (nextCol) sheet.getRange(row, nextCol).setValue(nextStepText_(request, comment));
  if (registroCol) sheet.getRange(row, registroCol).setValue(today_()).setNumberFormat("dd/MM/yyyy");
  return itemId;
}

function nextStepText_(request, comment) {
  var lines = [];
  if (request.person) lines.push("Pedido de " + request.person + " (" + request.id + ").");
  else lines.push("Pedido " + request.id + ".");
  if (request.detail) lines.push(request.detail);
  if (comment) lines.push("Na aprovação: " + comment);
  return lines.join("\n");
}

function nextTrackingId_(sheet, idCol, headerRow) {
  var last = Math.max(sheet.getLastRow(), headerRow);
  var values = sheet.getRange(headerRow + 1, idCol, Math.max(last - headerRow, 1), 1).getDisplayValues();
  var max = 0;
  values.forEach(function (row) {
    var match = /^P-(\d+)$/i.exec(String(row[0] || "").trim());
    if (match) max = Math.max(max, Number(match[1]));
  });
  return formatCode_("P", max + 1);
}

function requestsSheet_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(REQUEST_SHEET);
  if (!sheet) fail_("A aba Solicitações não existe. Execute setupSolicitacoes.", "sheet");
  return sheet;
}

function ensureRequestHeaders_(sheet) {
  var width = Math.max(sheet.getLastColumn(), REQUEST_HEADERS.length);
  var current = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  var blank = current.join("").trim() === "";
  if (blank) {
    sheet.getRange(1, 1, 1, REQUEST_HEADERS.length).setValues([REQUEST_HEADERS]);
    return;
  }
  var have = {};
  current.forEach(function (value) { have[fold_(value)] = true; });
  REQUEST_HEADERS.forEach(function (header) {
    if (have[fold_(header)]) return;
    var col = sheet.getLastColumn() + 1;
    sheet.getRange(1, col).setValue(header);
    have[fold_(header)] = true;
  });
}

function requestMap_(sheet) {
  var headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), REQUEST_HEADERS.length)).getDisplayValues()[0];
  function col(test) {
    for (var i = 0; i < headers.length; i++) if (test(fold_(headers[i]))) return i + 1;
    return 0;
  }
  var map = {
    id: col(function (label) { return label === "id"; }),
    asked: col(function (label) { return label.indexOf("data do pedido") !== -1; }),
    person: col(function (label) { return label.indexOf("solicitante") !== -1; }),
    title: col(function (label) { return label === "demanda"; }),
    detail: col(function (label) { return label.indexOf("descricao") !== -1; }),
    status: col(function (label) { return label === "status"; }),
    by: col(function (label) { return label.indexOf("aprovado por") !== -1; }),
    decision: col(function (label) { return label.indexOf("data da decisao") !== -1; }),
    note: col(function (label) { return label.indexOf("observacao") !== -1; }),
    created: col(function (label) { return label.indexOf("item criado") !== -1; }),
  };
  if (!map.id || !map.title || !map.status) {
    fail_("A aba Solicitações não tem as colunas ID, Demanda e Status. Execute setupSolicitacoes.", "format");
  }
  return map;
}

function findRequestRow_(sheet, map, rawId) {
  var id = String(rawId || "").trim();
  if (!/^S-\d+$/i.test(id)) fail_("Informe um ID no formato S-01.", "id");
  var last = sheet.getLastRow();
  if (last < 2) fail_("Não há pedidos na aba Solicitações.", "missing");
  var values = sheet.getRange(2, 1, last - 1, Math.max(sheet.getLastColumn(), 1)).getDisplayValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][map.id - 1] || "").trim().toUpperCase() === id.toUpperCase()) {
      return {
        row: i + 2,
        id: String(values[i][map.id - 1]).trim(),
        values: {
          id: String(values[i][map.id - 1]).trim(),
          person: map.person ? String(values[i][map.person - 1] || "").trim() : "",
          title: map.title ? String(values[i][map.title - 1] || "").trim() : "",
          detail: map.detail ? String(values[i][map.detail - 1] || "").trim() : "",
        },
      };
    }
  }
  fail_("Não encontrei o pedido " + id + ".", "missing");
}

function fillNewRequestRow_(sheet, row) {
  var map;
  try { map = requestMap_(sheet); } catch (err) { return; }
  var title = map.title ? sheet.getRange(row, map.title).getDisplayValue() : "";
  var person = map.person ? sheet.getRange(row, map.person).getDisplayValue() : "";
  if (!String(title || "").trim() && !String(person || "").trim()) return;
  if (map.id && !String(sheet.getRange(row, map.id).getDisplayValue() || "").trim()) {
    sheet.getRange(row, map.id).setValue(nextRequestId_(sheet, map.id));
  }
  if (map.asked && !sheet.getRange(row, map.asked).getValue()) {
    sheet.getRange(row, map.asked).setValue(today_()).setNumberFormat("dd/MM/yyyy");
  }
  if (map.status && !String(sheet.getRange(row, map.status).getDisplayValue() || "").trim()) {
    sheet.getRange(row, map.status).setValue(STATUS_PENDING);
  }
}

function nextRequestId_(sheet, idCol) {
  var last = Math.max(sheet.getLastRow(), 1);
  var values = sheet.getRange(1, idCol, last, 1).getDisplayValues();
  var max = 0;
  values.forEach(function (row) {
    var match = /^S-(\d+)$/i.exec(String(row[0] || "").trim());
    if (match) max = Math.max(max, Number(match[1]));
  });
  return formatCode_("S", max + 1);
}

function formatRequestSheet_(sheet) {
  var map = requestMap_(sheet);
  var header = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), REQUEST_HEADERS.length));
  header.setBackground("#1b4332").setFontColor("#ffffff").setFontWeight("bold").setWrap(true);
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 32);
  var bodyRows = Math.max(1, Math.min(500, sheet.getMaxRows() - 1));
  if (map.asked) sheet.getRange(2, map.asked, bodyRows, 1).setNumberFormat("dd/MM/yyyy");
  if (map.decision) sheet.getRange(2, map.decision, bodyRows, 1).setNumberFormat("dd/MM/yyyy");
  [map.detail, map.note, map.title].forEach(function (col) {
    if (col) sheet.getRange(2, col, bodyRows, 1).setWrap(true);
  });
  var widths = {};
  widths[map.id] = 80;
  widths[map.asked] = 130;
  widths[map.person] = 150;
  widths[map.title] = 280;
  widths[map.detail] = 340;
  widths[map.status] = 190;
  widths[map.by] = 150;
  widths[map.decision] = 140;
  widths[map.note] = 280;
  widths[map.created] = 120;
  Object.keys(widths).forEach(function (col) {
    if (Number(col) > 0 && widths[col]) sheet.setColumnWidth(Number(col), widths[col]);
  });
  if (map.status) {
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList([STATUS_PENDING, STATUS_APPROVED, STATUS_REJECTED], true)
      .setAllowInvalid(true)
      .build();
    sheet.getRange(2, map.status, bodyRows, 1).setDataValidation(rule);
    applyStatusColors_(sheet, map.status, bodyRows);
  }
}

function applyStatusColors_(sheet, statusCol, bodyRows) {
  var range = sheet.getRange(2, statusCol, bodyRows, 1);
  var rules = sheet.getConditionalFormatRules().filter(function (rule) {
    var ranges = rule.getRanges();
    return !ranges.some(function (item) { return item.getColumn() === statusCol; });
  });
  function when(text, background, color) {
    return SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo(text)
      .setBackground(background)
      .setFontColor(color)
      .setRanges([range])
      .build();
  }
  rules.push(when(STATUS_PENDING, "#fff4e8", "#9a4d12"));
  rules.push(when(STATUS_APPROVED, "#e7f3ec", "#145c3a"));
  rules.push(when(STATUS_REJECTED, "#fdecec", "#9f1d1d"));
  sheet.setConditionalFormatRules(rules);
}

function findTrackingHeaderRow_(sheet) {
  var rows = Math.min(Math.max(sheet.getLastRow(), 1), 8);
  var cols = Math.max(sheet.getLastColumn(), 7);
  var values = sheet.getRange(1, 1, rows, cols).getDisplayValues();
  for (var r = 0; r < values.length; r++) {
    for (var c = 0; c < values[r].length; c++) {
      var label = fold_(values[r][c]);
      if (label === "demanda" || endsWith_(label, " demanda")) return r + 1;
    }
  }
  fail_("Não encontrei o cabeçalho de Acompanhamento.", "format");
}

function columnBy_(headers, test) {
  var found = 0;
  var best = 9999;
  for (var i = 0; i < headers.length; i++) {
    var label = fold_(headers[i]);
    if (!label || !test(label)) continue;
    if (isIdHeader_(label) || label.length > 48) continue;
    if (label.length < best) {
      best = label.length;
      found = i + 1;
    }
  }
  return found;
}

function findIdColumn_(headers, demandaCol) {
  var exact = 0;
  var suffix = 0;
  for (var i = 0; i < headers.length; i++) {
    var label = fold_(headers[i]);
    if (label === "id") exact = i + 1;
    else if (isIdHeader_(label)) suffix = i + 1;
  }
  if (exact) return exact;
  if (suffix) return suffix;
  return demandaCol > 1 ? demandaCol - 1 : 1;
}

function isIdHeader_(label) {
  return /(^|\s)id$/.test(label);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function notify_(title, body, url) {
  var props = PropertiesService.getScriptProperties();
  var api = props.getProperty("PUSH_API_URL");
  var secret = props.getProperty("PUSH_SEND_SECRET");
  if (!api || !secret) return;
  try {
    UrlFetchApp.fetch(api, {
      method: "post",
      contentType: "application/json",
      headers: { "x-push-secret": secret },
      payload: JSON.stringify({
        action: "send",
        title: title,
        body: body,
        url: url || "?tab=ativas",
        tag: "ujump",
      }),
      muteHttpExceptions: true,
    });
  } catch (err) {
    // Aviso é extra. A gravação da planilha não depende dele.
  }
}

function verificarNovidades() {
  withLock_(function () {
    notifyNewRequests_();
    notifyDailyDeadlines_();
  });
}

function instalarGatilhos() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === "verificarNovidades") ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger("verificarNovidades").timeBased().everyMinutes(10).create();
}

function notifyNewRequests_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(REQUEST_SHEET);
  if (!sheet) return;
  var map;
  try { map = requestMap_(sheet); } catch (err) { return; }
  var last = sheet.getLastRow();
  if (last < 2) return;
  var values = sheet.getRange(2, 1, last - 1, Math.max(sheet.getLastColumn(), map.status)).getDisplayValues();
  var props = PropertiesService.getScriptProperties();
  var known = [];
  try { known = JSON.parse(props.getProperty("NOTIFIED_REQUEST_IDS") || "[]"); } catch (err) { known = []; }
  var seen = {};
  known.forEach(function (id) { seen[String(id)] = true; });
  var fresh = [];
  for (var i = 0; i < values.length; i++) {
    var id = String(values[i][map.id - 1] || "").trim();
    var status = fold_(values[i][map.status - 1] || "");
    if (!id || seen[id]) continue;
    if (status.indexOf("aguard") === -1 && status !== "") continue;
    if (status.indexOf("aprov") !== -1 || status.indexOf("recus") !== -1) continue;
    var title = map.title ? String(values[i][map.title - 1] || "").trim() : id;
    fresh.push(id);
    notify_("Nova demanda para aprovar", id + " · " + title, "?tab=aprovar");
  }
  if (!fresh.length) return;
  var next = known.concat(fresh).slice(-200);
  props.setProperty("NOTIFIED_REQUEST_IDS", JSON.stringify(next));
}

function notifyDailyDeadlines_() {
  var zone = "America/Sao_Paulo";
  var stamp = Utilities.formatDate(new Date(), zone, "yyyy-MM-dd HH").split(" ");
  var day = stamp[0];
  var hour = Number(stamp[1]);
  if (hour < 8) return;
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("LAST_DAILY_NOTICE") === day) return;
  var sheet = SpreadsheetApp.getActive().getSheetByName(TRACKING_SHEET);
  if (!sheet) return;
  var counts = deadlineCounts_(sheet);
  props.setProperty("LAST_DAILY_NOTICE", day);
  if (!counts.overdue && !counts.tomorrow) return;
  var parts = [];
  if (counts.overdue) parts.push(counts.overdue + (counts.overdue === 1 ? " atrasada" : " atrasadas"));
  if (counts.tomorrow) parts.push(counts.tomorrow + (counts.tomorrow === 1 ? " vence amanhã" : " vencem amanhã"));
  notify_("Prazos de hoje", parts.join(" · "), "?tab=ativas");
}

function deadlineCounts_(sheet) {
  var headerRow = findTrackingHeaderRow_(sheet);
  var width = Math.max(sheet.getLastColumn(), 7);
  var headers = sheet.getRange(headerRow, 1, 1, width).getDisplayValues()[0];
  var demandaCol = columnBy_(headers, function (label) { return label === "demanda" || endsWith_(label, " demanda"); });
  var idCol = findIdColumn_(headers, demandaCol || 2);
  var statusCol = columnBy_(headers, function (label) { return label.indexOf("situacao") !== -1; });
  var dueCol = columnBy_(headers, function (label) { return label.indexOf("conclus") !== -1; });
  var last = Math.max(sheet.getLastRow(), headerRow);
  var values = sheet.getRange(headerRow + 1, 1, Math.max(last - headerRow, 1), width).getDisplayValues();
  var today = today_();
  var tomorrow = new Date(today.getTime());
  tomorrow.setDate(tomorrow.getDate() + 1);
  var overdue = 0;
  var dueTomorrow = 0;
  for (var i = 0; i < values.length; i++) {
    if (!String(values[i][idCol - 1] || "").trim()) continue;
    var status = statusCol ? fold_(values[i][statusCol - 1] || "") : "";
    if (status.indexOf("conclu") !== -1) continue;
    var date = parseSheetDate_(dueCol ? values[i][dueCol - 1] : "");
    if (!date) continue;
    if (date.getTime() < today.getTime()) overdue += 1;
    else if (date.getTime() === tomorrow.getTime()) dueTomorrow += 1;
  }
  return { overdue: overdue, tomorrow: dueTomorrow };
}

function parseSheetDate_(value) {
  var match = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(String(value || "").trim());
  if (!match) return null;
  var year = Number(match[3]);
  if (year < 100) year += 2000;
  return new Date(year, Number(match[2]) - 1, Number(match[1]));
}

function setupUsuarios() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(USERS_SHEET);
  if (!sheet) sheet = ss.insertSheet(USERS_SHEET);
  var headers = sheet.getLastRow() ? sheet.getRange(1, 1, 1, 4).getDisplayValues()[0] : ["", "", "", ""];
  if (fold_(headers[0]) !== "nome") {
    sheet.getRange(1, 1, 1, 4).setValues([["Nome", "PIN", "Papel", "Ativo"]]);
  }
  sheet.getRange(1, 1, 1, 4).setBackground("#000000").setFontColor("#ffffff").setFontWeight("bold");
  sheet.setFrozenRows(1);
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(["aprovador", "executor", "leitura"], true).setAllowInvalid(false).build();
  sheet.getRange(2, 3, Math.max(sheet.getMaxRows() - 1, 1), 1).setDataValidation(rule);
  sheet.setColumnWidth(1, 180);
  sheet.setColumnWidth(2, 100);
  sheet.setColumnWidth(3, 140);
  if (sheet.getLastRow() < 2) {
    var adilson = randomPin_();
    var fred = randomPin_();
    sheet.getRange(2, 1, 2, 4).setValues([
      ["Adilson", adilson, "aprovador", "Sim"],
      ["Fred", fred, "aprovador", "Sim"],
    ]);
    Logger.log("PIN Adilson: " + adilson);
    Logger.log("PIN Fred: " + fred);
  }
  var warning = duplicatePinWarning_(sheet);
  if (warning) {
    Logger.log(warning);
    return "Aba Usuários pronta. " + warning;
  }
  return "Aba Usuários pronta. Os PINs novos estão na coluna PIN e no registro desta execução.";
}

function randomPin_() {
  return String(1000 + Math.floor(Math.random() * 9000));
}

function listPeople_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(USERS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getDisplayValues();
  var people = [];
  for (var i = 0; i < values.length; i++) {
    var name = String(values[i][0] || "").trim();
    if (!name) continue;
    if (!isActive_(values[i][3])) continue;
    people.push({ name: name, role: fold_(values[i][2]) || "leitura" });
  }
  return people;
}

function findUsersByPin_(pin) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(USERS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getDisplayValues();
  var wanted = String(pin || "").trim();
  var found = [];
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][1] || "").trim() !== wanted) continue;
    if (!isActive_(values[i][3])) continue;
    var name = String(values[i][0] || "").trim();
    if (!name) continue;
    found.push({ name: name, role: fold_(values[i][2]) || "leitura" });
  }
  return found;
}

function duplicatePinWarning_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return "";
  var values = sheet.getRange(2, 1, last - 1, 4).getDisplayValues();
  var owners = {};
  for (var i = 0; i < values.length; i++) {
    if (!isActive_(values[i][3])) continue;
    var pin = String(values[i][1] || "").trim();
    var name = String(values[i][0] || "").trim();
    if (!pin || !name) continue;
    if (!owners[pin]) owners[pin] = [];
    owners[pin].push(name);
  }
  var groups = [];
  for (var key in owners) {
    if (owners[key].length > 1) groups.push(owners[key].join(" e "));
  }
  if (!groups.length) return "";
  return "Atenção: o mesmo PIN está em mais de uma pessoa ativa (" + groups.join("; ") + "). O login só com PIN recusa esses códigos.";
}

function readLoginFails_() {
  var cache = CacheService.getScriptCache();
  var now = Date.now();
  var data = { start: now, count: 0 };
  try {
    var raw = cache.get("ujump-login-fails");
    if (raw) data = JSON.parse(raw);
  } catch (err) {
    data = { start: now, count: 0 };
  }
  if (!data.start || now - Number(data.start) > 5 * 60 * 1000) data = { start: now, count: 0 };
  return data;
}

function writeLoginFails_(data) {
  CacheService.getScriptCache().put("ujump-login-fails", JSON.stringify(data), 300);
}

function assertLoginAllowed_() {
  if (readLoginFails_().count >= 10) {
    fail_("Muitas tentativas. Espere 5 minutos e tente de novo.", "lockout");
  }
}

function noteLoginFail_() {
  var data = readLoginFails_();
  data.count += 1;
  writeLoginFails_(data);
}

function clearLoginFails_() {
  CacheService.getScriptCache().remove("ujump-login-fails");
}

function login_(data) {
  assertLoginAllowed_();
  var pin = String(data.pin || "").trim();
  if (!pin) fail_("Informe o PIN.", "pin");
  var name = cleanText_(data.name, 80);
  var user = null;
  if (name) {
    user = findActiveUser_(name, pin);
  } else if (usersExist_()) {
    var matches = findUsersByPin_(pin);
    if (matches.length > 1) {
      fail_("Este PIN está em mais de uma pessoa ativa. Cada pessoa precisa de um PIN diferente.", "duplicate-pin");
    }
    if (matches.length === 1) user = matches[0];
  }
  if (!user && !usersExist_()) {
    var expected = PropertiesService.getScriptProperties().getProperty("APPROVAL_PIN");
    if (expected && pin === String(expected)) {
      user = { name: name || "Operador", role: "aprovador", legacy: true };
    } else if (!expected) {
      fail_("O PIN de aprovação ainda não foi configurado nas propriedades do script.", "pin-missing");
    }
  }
  if (!user) {
    noteLoginFail_();
    fail_("PIN incorreto.", "pin");
  }
  clearLoginFails_();
  return user;
}

function findActiveUser_(name, pin) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(USERS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getDisplayValues();
  var wanted = fold_(name);
  for (var i = 0; i < values.length; i++) {
    if (fold_(values[i][0]) !== wanted) continue;
    if (String(values[i][1] || "").trim() !== String(pin || "").trim()) return null;
    if (!isActive_(values[i][3])) fail_("Usuário inativo.", "auth");
    return { name: String(values[i][0]).trim(), role: fold_(values[i][2]) || "leitura" };
  }
  return null;
}

function usersExist_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(USERS_SHEET);
  return !!(sheet && sheet.getLastRow() >= 2);
}

function isActive_(value) {
  var text = fold_(value);
  return !text || text === "sim" || text === "ativo" || text === "true" || text === "1";
}

function actor_(data, roles) {
  var named = findActiveUser_(data.name, data.pin);
  if (named) {
    if (roles.indexOf(named.role) === -1) fail_("Seu papel não permite esta ação.", "role");
    return named;
  }
  if (usersExist_() && cleanText_(data.name, 80)) {
    fail_("PIN incorreto.", "pin");
  }
  var expected = PropertiesService.getScriptProperties().getProperty("APPROVAL_PIN");
  if (expected && String(data.pin || "") === String(expected)) {
    if (roles.indexOf("aprovador") === -1) fail_("Seu papel não permite esta ação.", "role");
    return { name: cleanText_(data.name, 80) || "Operador", role: "aprovador", legacy: true };
  }
  if (!expected && !usersExist_()) fail_("O PIN de aprovação ainda não foi configurado nas propriedades do script.", "pin-missing");
  fail_("PIN incorreto.", "pin");
}

function pinConfigured_() {
  return !!PropertiesService.getScriptProperties().getProperty("APPROVAL_PIN");
}

function assertPin_(pin) {
  var expected = PropertiesService.getScriptProperties().getProperty("APPROVAL_PIN");
  if (!expected) fail_("O PIN de aprovação ainda não foi configurado nas propriedades do script.", "pin-missing");
  if (String(pin || "") !== String(expected)) fail_("PIN incorreto.", "pin");
}

function today_() {
  var zone = Session.getScriptTimeZone() || "America/Sao_Paulo";
  var parts = Utilities.formatDate(new Date(), zone, "yyyy-MM-dd").split("-");
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function formatCode_(prefix, number) {
  var text = String(number);
  if (number < 100) text = ("0" + text).slice(-2);
  return prefix + "-" + text;
}

function cleanText_(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function fold_(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function endsWith_(text, suffix) {
  return text.length >= suffix.length && text.substring(text.length - suffix.length) === suffix;
}

function fail_(message, code) {
  var error = new Error(message);
  error.code = code || "error";
  throw error;
}

function respond_(payload, callback) {
  var body = JSON.stringify(payload);
  if (callback && /^[A-Za-z_$][\w$]*$/.test(String(callback))) {
    return ContentService.createTextOutput(callback + "(" + body + ");").setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Acrescentar ao Apps Script v13 já publicado. Não substitua o arquivo inteiro.
 *
 * O app envia action "request" com title, detail e system. No v13 essa ação não existe,
 * então o app mostra um aviso e não grava. Com este trecho, a solicitação nasce com Sistema
 * e, na aprovação, o sistema é copiado para a coluna Sistema do Acompanhamento.
 *
 * 1. No array ACTIONS, inclua "request".
 * 2. Em REQUEST_HEADERS, inclua "Sistema" no final (a coluna é criada se faltar).
 * 3. Em handle_, antes do bloco que escolhe approve/reject/complete, acrescente:
 *
 *    if (action === "request") {
 *      var requester = actor_(data, ["aprovador", "executor"]);
 *      data.name = requester.name;
 *      return respond_(createRequest_(data), callback);
 *    }
 *
 * 4. Em requestMap_, acrescente:
 *    system: col(function (label) { return label === "sistema"; }),
 *
 * 5. No fim de approve_, antes do return de sucesso, acrescente:
 *    writeTrackingSystem_(itemId, map.system ? sheet.getRange(found.row, map.system).getDisplayValue() : "");
 *
 * 6. Cole as funções abaixo no final do script e publique uma nova versão.
 */
var REQUEST_SYSTEMS_V14 = ["Ujump Ingresso", "Ujump Evento", "Ubox", "Uixi", "Tráfego Pago", "Sistema de Demandas"];

function canonicalSystem_(value) {
  var folded = fold_(value);
  if (!folded) return "";
  for (var i = 0; i < REQUEST_SYSTEMS_V14.length; i++) {
    if (fold_(REQUEST_SYSTEMS_V14[i]) === folded) return REQUEST_SYSTEMS_V14[i];
  }
  return "";
}

function ensureSistemaColumn_(sheet) {
  var width = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, Math.min(sheet.getLastRow() || 1, 12), width).getDisplayValues();
  for (var r = 0; r < headers.length; r++) {
    for (var c = 0; c < headers[r].length; c++) {
      if (fold_(headers[r][c]) === "sistema") return r + 1;
    }
  }
  var headerRow = 1;
  for (var i = 0; i < headers.length; i++) {
    if (headers[i].join(" ").toLowerCase().indexOf("demanda") !== -1) {
      headerRow = i + 1;
      break;
    }
  }
  var col = sheet.getLastColumn() + 1;
  sheet.getRange(headerRow, col).setValue("Sistema");
  return headerRow;
}

function createRequest_(data) {
  return withLock_(function () {
    var sheet = requestsSheet_();
    ensureSistemaColumn_(sheet);
    var map = requestMap_(sheet);
    var title = cleanText_(data.title || data.demand, 300);
    var detail = cleanText_(data.detail || data.description, 2000);
    var system = canonicalSystem_(data.system);
    if (!title) fail_("Informe a demanda.", "title");
    if (!system) fail_("Escolha o sistema.", "system");
    var row = Math.max(sheet.getLastRow(), 1) + 1;
    var id = nextRequestId_(sheet, map.id);
    if (map.id) sheet.getRange(row, map.id).setValue(id);
    if (map.asked) sheet.getRange(row, map.asked).setValue(today_()).setNumberFormat("dd/MM/yyyy");
    if (map.person) sheet.getRange(row, map.person).setValue(cleanText_(data.name, 80));
    if (map.title) sheet.getRange(row, map.title).setValue(title);
    if (map.detail && detail) sheet.getRange(row, map.detail).setValue(detail);
    if (map.status) sheet.getRange(row, map.status).setValue(STATUS_PENDING);
    if (map.system) sheet.getRange(row, map.system).setValue(system);
    logAction_(data.name, "request", id, system + " · " + title, "");
    notify_("Nova solicitação", id + " · " + system + " · " + title, "?tab=aprovar");
    return { ok: true, id: id, system: system };
  });
}

function writeTrackingSystem_(itemId, system) {
  system = canonicalSystem_(system);
  if (!itemId || !system) return;
  var sheet = SpreadsheetApp.getActive().getSheetByName(TRACKING_SHEET);
  if (!sheet) return;
  var width = Math.max(sheet.getLastColumn(), 1);
  var height = Math.min(sheet.getLastRow() || 1, 12);
  var headers = sheet.getRange(1, 1, height, width).getDisplayValues();
  var headerRow = 0;
  var idCol = 0;
  var systemCol = 0;
  for (var r = 0; r < headers.length; r++) {
    for (var c = 0; c < headers[r].length; c++) {
      var label = fold_(headers[r][c]);
      if (!headerRow && label === "id") {
        headerRow = r + 1;
        idCol = c + 1;
      }
      if (label === "sistema") systemCol = c + 1;
    }
  }
  if (!headerRow || !idCol) return;
  if (!systemCol) {
    systemCol = sheet.getLastColumn() + 1;
    sheet.getRange(headerRow, systemCol).setValue("Sistema");
  }
  var last = Math.max(sheet.getLastRow(), headerRow + 1);
  var ids = sheet.getRange(headerRow + 1, idCol, last - headerRow, 1).getDisplayValues();
  var wanted = String(itemId).trim().toUpperCase();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || "").trim().toUpperCase() === wanted) {
      sheet.getRange(headerRow + 1 + i, systemCol).setValue(system);
      return;
    }
  }
}

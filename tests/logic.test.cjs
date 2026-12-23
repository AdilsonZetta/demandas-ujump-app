const assert = require("assert");
const L = require("../logic.js");

const TODAY = new Date(2026, 10, 26);

function row(values) {
  return { c: values.map(function (value) { return value == null || value === "" ? null : { v: value }; }) };
}

function testClassify() {
  assert.strictEqual(L.classifyDue("A confirmar", TODAY).kind, "confirm");
  assert.strictEqual(L.classifyDue("Não informada", TODAY).kind, "missing");
  assert.strictEqual(L.classifyDue("", TODAY).kind, "empty");
  const overdue = L.classifyDue("23/11/2026", TODAY);
  assert.strictEqual(overdue.kind, "overdue");
  assert.strictEqual(overdue.hint, "Atrasada há 3 dias");
  assert.strictEqual(L.classifyDue("26/11/2026", TODAY).kind, "today");
  assert.strictEqual(L.classifyDue("27/11/2026", TODAY).hint, "Vence amanhã");
  assert.strictEqual(L.classifyDue("27/11/2026", TODAY).kind, "tomorrow");
  assert.strictEqual(L.classifyDue("27/11/2026", TODAY).label, "27/11");
  assert.strictEqual(L.classifyDue("26/11/2026", TODAY).label, "26/11");
  assert.strictEqual(L.classifyDue("30/11/2026", TODAY).label, "30/11");
  assert.strictEqual(L.classifyDue("30/11/2026", TODAY).hint, "Vence em 4 dias");
  assert.strictEqual(L.classifyDue("02/12/2026", TODAY).kind, "soon");
  assert.strictEqual(L.classifyDue("20/12/2026", TODAY).kind, "later");
  assert.strictEqual(L.classifyDue("20/12/2026", TODAY).label, "20/12");
  assert.strictEqual(L.dueForItem("", true, TODAY).label, "Não informada");
  assert.strictEqual(L.dueForItem("", false, TODAY).label, "A confirmar");
  const serial = Math.round((Date.UTC(2026, 10, 30) - Date.UTC(1899, 11, 30)) / 86400000);
  assert.strictEqual(L.cellText({ v: serial }), "30/11/2026");
  assert.strictEqual(L.cellText({ v: "Date(2026,10,26)" }), "26/11/2026");
  const reclassified = L.reclassify([{ id: "P-01", status: "Concluído", dueRaw: "", title: "Feito", order: 0 }], TODAY);
  assert.strictEqual(reclassified[0].due.label, "Não informada");
  assert.strictEqual(L.isClosed("Concluído"), true);
  assert.strictEqual(L.isClosed("A fazer"), false);
  assert.strictEqual(L.isClosed("Não concluído"), false);
  assert.strictEqual(L.isNotDone("Não realizada"), true);
  assert.strictEqual(L.isClosed("Não realizada"), false);
  const mixed = L.reclassify([
    { id: "P-1", status: "A fazer", dueRaw: "", title: "Aberta", order: 0 },
    { id: "P-2", status: "Não realizada", dueRaw: "28/11/2026", title: "Pulada", order: 1 },
    { id: "P-3", status: "Concluído", dueRaw: "28/11/2026", title: "Feita", order: 2 },
  ], TODAY);
  assert.strictEqual(mixed[1].notDone, true);
  assert.strictEqual(L.counts(mixed).all, 2);
  assert.strictEqual(L.counts(mixed).closed, 1);
  assert.strictEqual(L.filterItems(mixed, "ativas", "").length, 1);
  assert.strictEqual(L.filterItems(mixed, "concluidas", "").length, 1);
  assert.strictEqual(L.isClosed("Em andamento"), false);
  assert.strictEqual(L.cellText({ v: "Date(2026,10,26)", f: "26/11/2026" }), "26/11/2026");
}

function testHeaderAndBlanks() {
  const table = {
    cols: [
      { label: "" },
      { label: "Acompanhamento de demandas | Eventos UJUMP Atualizado em 26/11/2026 • As datas de conclusão ficam a confirmar. ID" },
      { label: "Demanda" },
      { label: "Situação" },
      { label: "Data de conclusão" },
      { label: "Próximo passo" },
      { label: "Registro" },
    ],
    rows: [
      row(["", "P-10", "Demanda atrasada", "A fazer", "20/11/2026", "Ligar", "26/11/2026"]),
      row(["", "", "", "", "", "", ""]),
      row(["", "P-11", "Demanda a confirmar", "Em andamento", "A confirmar", "Esperar", "26/11/2026"]),
      row(["", "ID", "Demanda", "Situação", "Data de conclusão", "Próximo passo", "Registro"]),
      row(["", "P-01", "Já feita", "Concluído", "Não informada", "", "25/11/2026"]),
    ],
  };
  const parsed = L.parseDemands(table, { today: TODAY });
  assert.strictEqual(parsed.headerFound, true);
  assert.strictEqual(parsed.updated, "26/11/2026");
  assert.strictEqual(parsed.items.length, 3);
  assert.strictEqual(parsed.items[0].id, "P-10");
  assert.strictEqual(parsed.items[0].due.kind, "overdue");
  assert.strictEqual(parsed.items[1].status, "Em andamento");
  assert.strictEqual(parsed.items[2].closed, true);
  const active = L.filterItems(parsed.items, "ativas", "");
  assert.deepStrictEqual(active.map(function (item) { return item.id; }), ["P-10", "P-11"]);
  const done = L.filterItems(parsed.items, "concluidas", "");
  assert.deepStrictEqual(done.map(function (item) { return item.id; }), ["P-01"]);
  const found = L.filterItems(parsed.items, "todas", "ligar");
  assert.strictEqual(found.length, 1);
  assert.strictEqual(found[0].id, "P-10");
}

function testTitleRowBeforeHeaders() {
  const table = {
    cols: [{ label: "" }, { label: "" }, { label: "" }, { label: "" }, { label: "" }, { label: "" }, { label: "" }],
    rows: [
      row(["", "Controle geral sem colunas", "", "", "", "", ""]),
      row(["", "ID", "Demanda", "Situação", "Data de conclusão", "Próximo passo", "Registro"]),
      row(["", "P-09", "Demanda real", "A fazer", "28/11/2026", "Fazer X", "26/11/2026"]),
    ],
  };
  const parsed = L.parseDemands(table, { today: TODAY });
  assert.strictEqual(parsed.items.length, 1);
  assert.strictEqual(parsed.items[0].id, "P-09");
  assert.strictEqual(parsed.items[0].due.kind, "soon");
  assert.strictEqual(parsed.items[0].due.hint, "Vence em 2 dias");
}

function testSummary() {
  const table = {
    cols: [{ label: "" }, { label: "" }, { label: "" }, { label: "" }, { label: "" }, { label: "" }, { label: "" }],
    rows: [
      row(["", "Controle de créditos UJUMP", "", "", "", "", ""]),
      row(["", "Grupo Zetta | Eventos UJUMP", "", "", "Atualizado em", "26/11/2026", ""]),
      row(["", "Créditos estimados por complexidade", "11", "", "Pequeno", "1", ""]),
      row(["", "Franquia por ciclo (referência)", "30", "", "", "", ""]),
      row(["", "", "", "", "Alterações consolidadas", "9", ""]),
      row(["", "", "", "", "Pendências em acompanhamento", "29", ""]),
      row(["", "", "", "", "Correções entre as realizadas", "3", ""]),
    ],
  };
  const summary = L.parseSummary(table);
  assert.strictEqual(summary.updated, "26/11/2026");
  assert.strictEqual(summary.credits, "11");
  assert.strictEqual(summary.franchise, "30");
  assert.strictEqual(summary.changes, "9");
  assert.strictEqual(summary.pending, "29");
  assert.strictEqual(summary.fixes, "3");
}

async function testLiveSheet() {
  const base = "https://docs.google.com/spreadsheets/d/1ShHyseBI4PANomqr2oaHipg-GZYTsfbM4gBuggFmeZ4/gviz/tq?tqx=out:json;responseHandler:cb&sheet=";
  async function load(name) {
    const response = await fetch(base + encodeURIComponent(name));
    const raw = await response.text();
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    return JSON.parse(raw.slice(start, end + 1)).table;
  }
  const [resumo, acomp] = await Promise.all([load("Resumo"), load("Acompanhamento")]);
  const summary = L.parseSummary(resumo);
  const parsed = L.parseDemands(acomp, { today: TODAY });
  assert.match(summary.pending, /^\d+$/);
  assert.match(summary.changes, /^\d+$/);
  assert.match(summary.updated, /^\d{2}\/\d{2}\/\d{4}$/);
  assert.strictEqual(parsed.headerFound, true);
  const totals = L.counts(parsed.items);
  assert.ok(totals.active > 0, "ativas na aba Acompanhamento");
  assert.ok(totals.closed > 0, "concluídas na aba Acompanhamento");
  assert.ok(parsed.items.some(function (item) { return item.id && item.title && item.next; }));
  parsed.items.filter(function (item) { return item.closed; }).forEach(function (item) {
    assert.ok(item.due.label === "Não informada" || /^\d{2}\/\d{2}$/.test(item.due.label), item.id + " " + item.due.label);
  });
  const open = L.filterItems(parsed.items, "ativas", "");
  assert.ok(open.length > 0);
  open.forEach(function (item) {
    assert.ok(["overdue", "today", "tomorrow", "soon", "later", "confirm", "missing", "empty"].indexOf(item.due.kind) !== -1, item.id + " " + item.due.kind);
  });
  assert.ok(L.filterItems(parsed.items, "ativas", "").length > 0);
  const missingSheet = L.parseRequests(resumo);
  assert.strictEqual(missingSheet.headerFound, false);
  const realizadas = L.parseRealizadas(await load("Realizadas"));
  assert.strictEqual(realizadas.headerFound, true);
  assert.ok(realizadas.items.length > 0, "Realizadas");
  assert.ok(realizadas.items.every(function (item) {
    return item.credits == null || typeof item.credits === "number";
  }));
  const books = L.finance(realizadas.items, [], null);
  assert.strictEqual(books.rate, 30);
  assert.ok(books.credits >= 11);
  assert.strictEqual(books.due, Math.round(books.credits * 30 * 100) / 100);
  const creativesLive = L.parseCreatives(await load("Criativos"));
  if (!creativesLive.headerFound) assert.deepStrictEqual(creativesLive.items, []);
  else {
    assert.ok(Array.isArray(creativesLive.items));
    const campaignsLive = L.parseCampaigns(await load("Campanhas"));
    const campaignKeys = {};
    L.campaignGroups(campaignsLive.items).forEach(function (group) {
      campaignKeys[L.fold(group.account) + "\n" + L.fold(group.name)] = true;
    });
    creativesLive.items.forEach(function (item) {
      const key = L.fold(item.account) + "\n" + L.fold(item.campaign);
      assert.ok(campaignKeys[key], "criativo sem campanha: " + item.account + " | " + item.campaign);
      const matched = L.creativesForCampaign(creativesLive.items, item.account, item.campaign);
      assert.ok(matched.indexOf(item) !== -1);
      matched.forEach(function (other) {
        assert.strictEqual(L.fold(other.account), L.fold(item.account));
        assert.strictEqual(L.fold(other.campaign), L.fold(item.campaign));
      });
    });
    const passaporte = L.campaignGroups(campaignsLive.items).filter(function (group) {
      return group.account === "CA - UjumpPark" && /passaporte (semanal|mensal)/i.test(group.name);
    });
    assert.ok(passaporte.length <= 1, "Passaporte antigo e novo viraram duas campanhas");
    if (passaporte.length) {
      assert.strictEqual(passaporte[0].name, "Passaporte Mensal e Semanal");
      assert.ok(L.creativesForCampaign(creativesLive.items, "CA - UjumpPark", "Passaporte Semanal — 14 a 18/12").length > 0);
      assert.strictEqual(
        L.creativesForCampaign(creativesLive.items, "CA - UjumpPark", "Passaporte Mensal e Semanal").length,
        L.creativesForCampaign(creativesLive.items, "CA - UjumpPark", "Passaporte Semanal — 14 a 18/12").length
      );
    }
    const mixedEvento = L.campaignGroups(campaignsLive.items).filter(function (group) {
      return L.fold(group.name) === "evento";
    });
    mixedEvento.forEach(function (group) {
      L.creativesForCampaign(creativesLive.items, group.account, group.name).forEach(function (item) {
        assert.strictEqual(item.account, group.account);
      });
    });
  }
  const pay = L.parsePayments(await load("Pagamentos"));
  assert.strictEqual(pay.headerFound, true);
  const pg = pay.items.filter(function (item) { return item.id === "PG-01"; })[0];
  const pg2 = pay.items.filter(function (item) { return item.id === "PG-02"; })[0];
  assert.ok(pg, "PG-01");
  assert.strictEqual(pg.amount, 1500);
  assert.strictEqual(pg.voided, false);
  assert.strictEqual(pg.competence, "11/2026");
  assert.ok(pg2, "PG-02");
  assert.strictEqual(pg2.amount, 2010);
  assert.strictEqual(pg2.competence, "11/2026");
  assert.strictEqual(L.paymentMonth(pg2), "11/2026");
  const fin = L.finance(realizadas.items, pay.items, pay.rate || 30);
  const paid = pay.items.reduce(function (sum, item) { return item.voided ? sum : sum + item.amount; }, 0);
  assert.strictEqual(fin.paid, Math.round(paid * 100) / 100);
  assert.strictEqual(fin.balance, Math.round((fin.due - fin.paid) * 100) / 100);
  const nov = L.financeForMonth(realizadas.items, pay.items, pay.rate || 30, "11/2026");
  assert.ok(nov.paid >= 3510);
  assert.ok(nov.credits > 0);
  const requests = L.parseRequests({
    cols: ["ID", "Data do pedido", "Solicitante", "Demanda", "Descrição", "Status", "Aprovado por", "Data da decisão", "Observação", "Item criado"].map(function (label) {
      return { label: label };
    }),
    rows: [
      row(["S-01", "26/11/2026", "Fred", "Relatório por operador", "Quer ver quem vendeu.", "Aguardando aprovação", "", "", "", ""]),
      row(["", "", "", "", "", "", "", "", "", ""]),
      row(["S-02", "25/11/2026", "Ana", "Bloqueio temporário", "", "Aprovada", "Adilson", "26/11/2026", "", "P-34"]),
    ],
  });
  assert.strictEqual(requests.headerFound, true);
  assert.strictEqual(requests.items.length, 2);
  assert.strictEqual(requests.items[0].state, "pending");
  assert.strictEqual(requests.items[1].createdId, "P-34");
  assert.strictEqual(L.requestCounts(requests.items).pending, 1);
}

function realizadasTable() {
  return {
    cols: ["", "", "", "", "", "", "", "", "", ""].map(function () { return { label: "" }; }),
    rows: [
      row(["", "Atualizações", "", "", "", "", "", "", "", ""]),
      row(["", "ID", "Atualização", "Explicação", "Nível sugerido", "Créditos estimados", "Sistema", "Data do registro", "Situação", "Observação"]),
      row(["", "NOV-001", "Chat interno", "Conversas", "Grande", "3", "Eventos UJUMP", "25/11/2026", "Concluído", ""]),
      row(["", "NOV-005", "Respostas rápidas", "Atalho", "Correção", "0", "Eventos UJUMP", "25/11/2026", "Concluído", ""]),
      row(["", "P-07", "Tempo de inatividade", "Três minutos", "", "", "Eventos UJUMP", "26/11/2026", "Concluído", "Concluído no aplicativo."]),
    ],
  };
}

function testLog() {
  const parsed = L.parseLog({
    cols: ["Data/hora", "Usuário", "Ação", "ID", "Detalhe", "Valor"].map(function (label) { return { label: label }; }),
    rows: [
      row(["2026-11-28T10:00:00", "Solano", "complete", "P-18", "Filtro", ""]),
      row(["2026-11-28T11:00:00", "Adilson", "payment", "PG-01", "Pix", "R$ 30,00"]),
    ],
  });
  assert.strictEqual(parsed.headerFound, true);
  assert.strictEqual(parsed.items[0].action, "payment");
  assert.strictEqual(parsed.items[0].amount, 30);
  assert.strictEqual(parsed.items[1].id, "P-18");
  assert.strictEqual(L.parseLog({ cols: [{ label: "Resumo" }], rows: [] }).headerFound, false);
  const wipedLog = L.parseLog({
    cols: ["", "", "", "", "", ""].map(function () { return { label: "" }; }),
    rows: [
      row(["Data/hora", "Usuário", "Ação", "ID", "Detalhe", null]),
      row(["2026-11-29T11:42:02", "Adilson", "payment", "PG-01", "", 1500]),
    ],
  });
  assert.strictEqual(wipedLog.headerFound, true);
  assert.strictEqual(wipedLog.items[0].amount, 1500);
  assert.strictEqual(wipedLog.items[0].id, "PG-01");
}

function testFinance() {
  const done = L.parseRealizadas(realizadasTable());
  assert.strictEqual(done.headerFound, true);
  assert.strictEqual(done.creditColumn, 5);
  const gviz = L.parseRealizadas({
    cols: new Array(12).fill(0).map(function (_, index) { return { label: index === 1 ? "titulo longo" : "" }; }),
    rows: [
      row(["", "ID", "Atualização", "Explicação", "Nível sugerido", "", "Sistema", "", "Situação", "Observação", "Nível sugerido", "Créditos estimados"]),
      row(["", "NOV-001", "Chat", "Texto", "Grande", 3, "Eventos UJUMP", "25/11/2026", "Concluído", ""]),
    ],
  });
  assert.strictEqual(gviz.creditColumn, 5);
  assert.strictEqual(gviz.items[0].credits, 3);
  assert.strictEqual(done.items[0].credits, 3);
  assert.strictEqual(done.items[1].credits, 0);
  assert.strictEqual(done.items[2].credits, null);
  const payments = L.parsePayments({
    cols: ["ID", "Data", "Valor", "Lançado por", "Observação", "Status", "", "Valor por crédito", "40"].map(function (label) {
      return { label: label };
    }),
    rows: [
      row(["PG-01", "26/11/2026", "R$ 60,00", "Adilson", "Primeiro", "Ativo"]),
      row(["PG-03", "28/11/2026", "R$ 30,00", "Fred", "", "Estornado"]),
      row(["PG-02", "27/11/2026", "90", "Adilson", "Pix", "Ativo"]),
    ],
  });
  assert.strictEqual(payments.headerFound, true);
  assert.strictEqual(payments.rate, 40);
  assert.deepStrictEqual(payments.items.map(function (item) { return item.id; }), ["PG-03", "PG-02", "PG-01"]);
  assert.strictEqual(payments.items[0].voided, true);
  const summary = L.finance(done.items, payments.items, payments.rate);
  assert.strictEqual(summary.demands, 3);
  assert.strictEqual(summary.credits, 3);
  assert.strictEqual(summary.missing.length, 1);
  assert.strictEqual(summary.missing[0].id, "P-07");
  assert.strictEqual(summary.rate, 40);
  assert.strictEqual(summary.due, 120);
  assert.strictEqual(summary.paid, 150);
  assert.strictEqual(summary.balance, -30);
  const wiped = L.parsePayments({
    cols: new Array(9).fill(0).map(function () { return { label: "" }; }),
    rows: [
      row(["ID", null, null, "Lançado por", "Observação", "Status", null, "Valor por crédito", 30]),
      row(["PG-01", "Date(2026,10,28)", 1500, "Adilson", "", "Ativo"]),
    ],
  });
  assert.strictEqual(wiped.headerFound, true);
  assert.strictEqual(wiped.rate, 30);
  assert.strictEqual(wiped.items.length, 1);
  assert.strictEqual(wiped.items[0].amount, 1500);
  assert.strictEqual(wiped.items[0].date, "28/11/2026");
  assert.strictEqual(wiped.items[0].voided, false);
  const liveShape = L.finance([{ id: "x", credits: 110 }], wiped.items, wiped.rate);
  assert.strictEqual(liveShape.paid, 1500);
  assert.strictEqual(liveShape.due, 3300);
  assert.strictEqual(liveShape.balance, 1800);
  assert.strictEqual(L.formatBRL(1234.5), "R$ 1.234,50");
  assert.strictEqual(L.parseMoney("R$ 1.500,00"), 1500);
  const fallback = L.finance(done.items, [], null);
  assert.strictEqual(fallback.rate, L.CREDIT_BRL);
  assert.strictEqual(fallback.due, 90);
  const missingSheet = L.parsePayments({ cols: [{ label: "Resumo" }], rows: [] });
  assert.strictEqual(missingSheet.headerFound, false);
}

function testAttachments() {
  const base = "https://ijjhtfryawtjoxvprjix.supabase.co/storage/v1/object/public/ujump-anexos/P-50/20261129-11111111-1111-1111-1111-111111111111/foto.jpg";
  const one = L.parseAttachments(base + "?download=foto.jpg");
  assert.strictEqual(one.length, 1);
  assert.strictEqual(one[0].name, "foto.jpg");
  assert.strictEqual(one[0].kind, "image");
  assert.strictEqual(one[0].url, base);
  const named = base.replace("foto.jpg", "video-final.mp4") + "?download=" + encodeURIComponent("Relatório final.mp4");
  const pdf = "https://ijjhtfryawtjoxvprjix.supabase.co/storage/v1/object/public/ujump-anexos/P-50/20261129-22222222-2222-2222-2222-222222222222/nota.pdf?download=nota.pdf";
  const two = L.parseAttachments(named + "\n" + pdf);
  assert.strictEqual(two.length, 2);
  assert.strictEqual(two[0].name, "Relatório final.mp4");
  assert.strictEqual(two[0].kind, "video");
  assert.strictEqual(two[1].kind, "pdf");
  const plain = L.parseAttachments(base);
  assert.strictEqual(plain[0].name, "foto.jpg");
  assert.strictEqual(plain[0].downloadUrl, base + "?download=" + encodeURIComponent("foto.jpg"));
  assert.deepStrictEqual(L.parseAttachments("https://example.com/foto.jpg"), []);
  assert.deepStrictEqual(L.parseAttachments(""), []);
  const withCol = L.parseDemands({
    cols: ["ID", "Demanda", "Situação", "Data de conclusão", "Próximo passo", "Registro", "Anexo"].map(function (label) { return { label: label }; }),
    rows: [row(["P-50", "Foto do evento", "A fazer", "30/11/2026", "Publicar", "26/11/2026", base + "?download=foto.jpg"])],
  }, { today: TODAY });
  assert.strictEqual(withCol.items[0].attachments.length, 1);
  assert.strictEqual(withCol.items[0].attachments[0].kind, "image");
  const withoutCol = L.parseDemands({
    cols: ["ID", "Demanda", "Situação", "Data de conclusão", "Próximo passo", "Registro"].map(function (label) { return { label: label }; }),
    rows: [row(["P-51", "Sem arquivo", "A fazer", "30/11/2026", "", "26/11/2026"])],
  }, { today: TODAY });
  assert.deepStrictEqual(withoutCol.items[0].attachments, []);
  const headers = ["", "ID", "Atualização", "Explicação", "Nível sugerido", "Créditos estimados", "Sistema", "Data do registro", "Situação", "Observação"];
  while (headers.length < 16) headers.push("");
  headers.push("Anexo");
  const done = L.parseRealizadas({
    cols: headers.map(function () { return { label: "" }; }),
    rows: [
      row(headers),
      row(["", "P-50", "Foto", "Texto", "Grande", "3", "Eventos UJUMP", "29/11/2026", "Concluído", "ok", "", "", "", "", "", "", pdf]),
    ],
  });
  assert.strictEqual(done.headerFound, true);
  assert.strictEqual(done.items[0].credits, 3);
  assert.strictEqual(done.items[0].attachments.length, 1);
  assert.strictEqual(done.items[0].attachments[0].kind, "pdf");
}

function testCompetence() {
  const payments = L.parsePayments({
    cols: ["ID", "Data", "Valor", "Lançado por", "Observação", "Status", "Competência"].map(function (label) {
      return { label: label };
    }),
    rows: [
      row(["PG-01", "28/11/2026", "1500", "Adilson", "", "Ativo", "11/2026"]),
      row(["PG-02", "07/12/2026", "2010", "Adilson", "Fechamento de novembro/2026", "Ativo", "11/2026"]),
      row(["PG-03", "10/12/2026", "30", "Adilson", "", "Ativo", ""]),
    ],
  });
  assert.strictEqual(payments.items.filter(function (item) { return item.id === "PG-01"; })[0].competence, "11/2026");
  assert.strictEqual(L.paymentMonth(payments.items.filter(function (item) { return item.id === "PG-02"; })[0]), "11/2026");
  assert.strictEqual(L.paymentMonth(payments.items.filter(function (item) { return item.id === "PG-03"; })[0]), "12/2026");
  assert.strictEqual(L.parseCompetence(""), "");
  assert.strictEqual(L.parseCompetence("11/26"), "11/2026");
  const done = [
    { id: "A", credits: 10, date: "25/11/2026" },
    { id: "B", credits: 2, date: "02/12/2026" },
    { id: "C", credits: null, date: "03/12/2026" },
  ];
  const nov = L.financeForMonth(done, payments.items, 30, "11/2026");
  assert.strictEqual(nov.credits, 10);
  assert.strictEqual(nov.due, 300);
  assert.strictEqual(nov.paid, 3510);
  assert.strictEqual(nov.balance, -3210);
  assert.strictEqual(nov.closed.length, 1);
  const dec = L.financeForMonth(done, payments.items, 30, "12/2026");
  assert.strictEqual(dec.credits, 2);
  assert.strictEqual(dec.missing.length, 1);
  assert.strictEqual(dec.paid, 30);
  const all = L.financeForMonth(done, payments.items, 30, "todos");
  assert.strictEqual(all.credits, 12);
  assert.strictEqual(all.paid, 3540);
  assert.deepStrictEqual(L.financeMonths(done, payments.items, new Date(2026, 11, 7)), ["11/2026", "12/2026"]);
  const missing = L.parsePayments({
    cols: ["ID", "Data", "Valor", "Lançado por", "Observação", "Status"].map(function (label) {
      return { label: label };
    }),
    rows: [row(["PG-09", "28/11/2026", "10", "Adilson", "", "Ativo"])],
  });
  assert.strictEqual(missing.items[0].competence, "");
  assert.strictEqual(L.paymentMonth(missing.items[0]), "11/2026");
}

function testListFilters() {
  const today = new Date(2026, 11, 10);
  const open = { id: "P-1", closed: false, status: "A fazer", dueRaw: "20/11/2026", registered: "01/12/2026", due: { kind: "overdue" } };
  assert.strictEqual(L.listMonth(open), "11/2026");
  assert.strictEqual(L.listMonth({ dueRaw: "", registered: "02/12/2026" }), "12/2026");
  assert.strictEqual(L.listMonth({ dueRaw: "", registered: "", askedOn: "07/12/2026" }), "12/2026");
  assert.strictEqual(L.listMonth({ dueRaw: "", registered: "" }), "");
  assert.strictEqual(L.inListMonth(open, "12/2026", today), true);
  assert.strictEqual(L.inListMonth(open, "11/2026", today), true);
  assert.strictEqual(L.inListMonth({ closed: false, dueRaw: "", registered: "", due: { kind: "confirm" } }, "12/2026", today), false);
  assert.strictEqual(L.inListMonth({ closed: true, dueRaw: "20/11/2026", due: { kind: "overdue" } }, "12/2026", today), false);
  assert.deepStrictEqual(L.SYSTEMS, ["Ujump Ingresso", "Ujump Evento", "Ubox", "Uixi", "Tráfego Pago", "Sistema de Demandas"]);
  assert.strictEqual(L.canonicalSystem("ubox"), "Ubox");
  assert.strictEqual(L.canonicalSystem("tráfego pago"), "Tráfego Pago");
  assert.strictEqual(L.canonicalSystem("sistema de demandas"), "Sistema de Demandas");
  assert.strictEqual(L.systemLabel({ system: "" }), "Sem sistema");
  assert.strictEqual(L.matchesSystem({ system: "Uixi" }, "Uixi"), true);
  assert.strictEqual(L.matchesSystem({ system: "" }, "Sem sistema"), true);
  assert.strictEqual(L.matchesSystem({ system: "Ubox" }, "todos"), true);
  const demands = L.parseDemands({
    cols: ["ID", "Demanda", "Situação", "Data de conclusão", "Próximo passo", "Registro", "Anexo", "Sistema"].map(function (label) {
      return { label: label };
    }),
    rows: [row(["P-70", "Ingressos", "A fazer", "15/12/2026", "Publicar", "01/12/2026", "", "Ujump Ingresso"])],
  }, { today: today });
  assert.strictEqual(demands.items[0].system, "Ujump Ingresso");
  assert.strictEqual(L.listMonth(demands.items[0]), "12/2026");
  const missingSystem = L.parseDemands({
    cols: ["ID", "Demanda", "Situação", "Data de conclusão"].map(function (label) { return { label: label }; }),
    rows: [row(["P-71", "Sem coluna", "A fazer", ""])],
  }, { today: today });
  assert.strictEqual(missingSystem.items[0].system, "");
  const requests = L.parseRequests({
    cols: ["ID", "Data do pedido", "Solicitante", "Demanda", "Descrição", "Status", "Aprovado por", "Data da decisão", "Observação", "Item criado", "Nível sugerido", "Créditos estimados", "Sistema"].map(function (label) {
      return { label: label };
    }),
    rows: [row(["S-09", "07/12/2026", "Fred", "Novo caixa", "Detalhe", "Aguardando aprovação", "", "", "", "", "", "", "Ubox"])],
  });
  assert.strictEqual(requests.items[0].system, "Ubox");
  assert.strictEqual(L.listMonth(requests.items[0]), "12/2026");
}

function campaignTable(headers, rows) {
  return {
    cols: headers.map(function (label) { return { label: label }; }),
    rows: rows,
  };
}

function testCampaigns() {
  const today = new Date(2026, 11, 12);
  const headers = ["Data", "Campanha", "Tipo", "Status", "Investimento", "Impressoes", "Alcance", "Cliques", "Vendas", "Receita", "Leads_WhatsApp", "Atualizado_em"];
  const parsed = L.parseCampaigns(campaignTable(headers, [
    row(["10/12/2026", "Site Black", "vendas", "Ativa", 100, 45000, 12000, 80, 2, 290, 0, "12/12/2026 09:10"]),
    row(["11/12/2026", "Zap Dezembro", "MENSAGENS", "pausada", 80, 9000, 4000, 30, 0, 0, 4, "12/12/2026 12:50"]),
    row(["06/12/2026", "Alcance Reels", "Engajamento", "Concluída", 40, 20000, 15000, 10, 0, 0, 0, "06/12/2026 18:00"]),
    row(["01/11/2026", "Site Novembro", "Vendas", "Ativa", 50, 1000, 800, 5, 1, 40, 0, "01/11/2026 08:00"]),
  ]));
  assert.strictEqual(parsed.headerFound, true);
  assert.strictEqual(parsed.items.length, 4);
  assert.strictEqual(parsed.items[0].impressions, 45000);
  assert.strictEqual(parsed.items[0].type, "vendas");
  assert.strictEqual(parsed.items[1].type, "mensagens");
  assert.strictEqual(parsed.items[1].status, "pausada");
  assert.strictEqual(parsed.items[2].type, "engajamento");
  assert.strictEqual(parsed.items[2].statusLabel, "Concluída");
  assert.strictEqual(L.campaignStampLabel(parsed.updated), "12/12 12:50");
  const december = L.filterCampaigns(parsed.items, "12/2026", "todos", today);
  assert.strictEqual(december.length, 3);
  const week = L.filterCampaigns(parsed.items, "7", "todos", today);
  assert.strictEqual(week.length, 3);
  const salesOnly = L.filterCampaigns(parsed.items, "12/2026", "vendas", today);
  assert.strictEqual(salesOnly.length, 1);
  const summary = L.campaignSummary(december);
  assert.strictEqual(summary.spend, 220);
  assert.strictEqual(summary.sales, 2);
  assert.strictEqual(summary.revenue, 290);
  assert.strictEqual(summary.leads, 4);
  assert.strictEqual(L.formatRatio(summary.roas), "2,9x");
  assert.strictEqual(summary.cpa, 50);
  assert.strictEqual(summary.cpl, 20);
  assert.strictEqual(L.formatRatio(0), "—");
  assert.strictEqual(L.formatRatio(null), "—");
  const groups = L.campaignGroups(december);
  assert.strictEqual(groups[0].name, "Site Black");
  assert.strictEqual(groups[1].name, "Zap Dezembro");
  assert.strictEqual(groups[0].roas, 2.9);
  assert.strictEqual(groups[1].cpl, 20);
  assert.strictEqual(groups[2].cpc, 4);
  const days = L.campaignDays(december);
  assert.strictEqual(days.length, 3);
  assert.strictEqual(days[2].date, "11/12/2026");
  assert.strictEqual(days[2].mensagens.leads, 4);
  const wiped = L.parseCampaigns(campaignTable(
    ["Data", "Campanha", "Tipo", "Status", "", "", "", "", "", "", "", "Atualizado_em"],
    [row(["10/12/2026", "Site Black", "Vendas", "Ativa", 100, 45000, 12000, 80, 2, 290, 0, "12/12/2026 09:10"])]
  ));
  assert.strictEqual(wiped.items[0].impressions, 45000);
  assert.strictEqual(wiped.items[0].revenue, 290);
  assert.strictEqual(wiped.items[0].leads, 0);
  assert.deepStrictEqual(L.campaignMonths(parsed.items), ["11/2026", "12/2026"]);
  assert.strictEqual(L.defaultCampaignPeriod(L.campaignMonths(parsed.items), today), "12/2026");
  assert.strictEqual(L.defaultCampaignPeriod(["11/2026"], today), "11/2026");
  assert.strictEqual(summary.engageClicks, 10);
  assert.strictEqual(summary.engageCpc, 4);
  assert.strictEqual(days[0].engajamento.clicks, 10);
  assert.strictEqual(L.parseCampaigns({ cols: [{ label: "Outra" }], rows: [] }).headerFound, false);
  const custom = L.filterCampaigns(parsed.items, "custom", "todos", today, { from: "2026-12-01", to: "2026-12-10" });
  assert.strictEqual(custom.length, 2);
  const flipped = L.campaignWindow("2026-12-10", "2026-12-01");
  assert.strictEqual(flipped.swapped, true);
  assert.strictEqual(L.filterCampaigns(parsed.items, "custom", "todos", today, { from: "2026-12-10", to: "2026-12-01" }).length, 2);
  assert.strictEqual(L.defaultCampaignRange(parsed.items, today).from, "2026-12-01");
  assert.strictEqual(L.defaultCampaignRange(parsed.items, today).to, "2026-12-12");
  const accounts = L.parseCampaigns(campaignTable(
    ["", "Conta", "Campanha", "Tipo", "Status", "", "", "", "", "", "", "", "Atualizado_em"],
    [
      row(["10/12/2026", "Ujump Ads", "Site Black", "Vendas", "Ativa", 100, 45000, 12000, 80, 2, 290, 0, "12/12/2026 09:10"]),
      row(["10/12/2026", "Ubox Ads", "Site Black", "Vendas", "Ativa", 40, 1000, 800, 10, 1, 80, 0, "12/12/2026 09:10"]),
    ]
  ));
  assert.strictEqual(accounts.items[0].account, "Ujump Ads");
  assert.strictEqual(accounts.items[0].date, "10/12/2026");
  assert.strictEqual(accounts.items[0].impressions, 45000);
  assert.deepStrictEqual(L.campaignAccounts(accounts.items), ["Ubox Ads", "Ujump Ads"]);
  const split = L.campaignGroups(accounts.items);
  assert.strictEqual(split.length, 2);
  assert.strictEqual(split[0].name, "Site Black");
  assert.strictEqual(split[0].account, "Ujump Ads");
  assert.strictEqual(split[1].account, "Ubox Ads");
  assert.strictEqual(L.filterCampaigns(accounts.items, "todos", "todos", today, { account: "Ubox Ads" }).length, 1);
  assert.strictEqual(parsed.items[0].account, "");
  const mixedStatus = L.parseCampaigns(campaignTable(
    ["Data", "Conta", "Campanha", "Tipo", "Status", "Investimento", "Impressoes", "Alcance", "Cliques", "Vendas", "Receita", "Leads_WhatsApp", "Atualizado_em"],
    [
      row(["10/12/2026", "Ujump Ads", "Site Black", "Vendas", "Pausada", 30, 100, 80, 4, 0, 0, 0, "12/12/2026 09:10"]),
      row(["11/12/2026", "Ujump Ads", "Site Black", "Vendas", "Ativa", 70, 200, 160, 8, 1, 90, 0, "12/12/2026 09:10"]),
      row(["11/12/2026", "Ujump Ads", "Zap Dezembro", "Mensagens", "Pausada", 80, 900, 400, 30, 0, 0, 4, "12/12/2026 09:10"]),
      row(["11/12/2026", "Ubox Ads", "Site Black", "Vendas", "Pausada", 40, 100, 80, 10, 1, 80, 0, "12/12/2026 09:10"]),
    ]
  ));
  const activeRows = L.filterActiveCampaigns(mixedStatus.items);
  assert.strictEqual(activeRows.length, 2);
  assert.strictEqual(activeRows[0].name, "Site Black");
  assert.strictEqual(activeRows[0].account, "Ujump Ads");
  assert.strictEqual(activeRows[1].status, "ativa");
  assert.strictEqual(L.campaignSummary(activeRows).spend, 100);
  assert.strictEqual(L.campaignGroups(activeRows).length, 1);
  assert.strictEqual(L.campaignGroups(activeRows)[0].status, "ativa");
}

function testCreatives() {
  const missing = L.parseCreatives({
    cols: [{ label: "Controle de créditos UJUMP" }, { label: "" }],
    rows: [row(["Resumo", "x"])],
  });
  assert.strictEqual(missing.headerFound, false);
  assert.deepStrictEqual(missing.items, []);
  const empty = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em"],
    []
  ));
  assert.strictEqual(empty.headerFound, true);
  assert.deepStrictEqual(empty.items, []);
  const parsed = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em"],
    [
      row(["CA - UjumpPark", "Férias Ujump — Carrossel", "Card 1", "carrossel", "https://cdn.example/a.jpg", "", 2, "22/12/2026 10:00"]),
      row(["CA - UjumpPark", "Férias Ujump — Carrossel", "Card 1", "carrossel", "https://cdn.example/b.jpg", "", 1, "22/12/2026 10:00"]),
      row(["CA - UjumpPark", "Clube Ujump — Vídeo Tutorial", "Tutorial", "video", "https://cdn.example/v.mp4", "https://cdn.example/v.jpg", 1, "22/12/2026 10:00"]),
      row(["CA - UjumpPark", "Passe Livre", "Feed", "imagem", "https://cdn.example/p.webp", "", 1, "22/12/2026 10:00"]),
      row(["CA5", "Evento", "Zap", "imagem", "javascript:alert(1)", "", 1, ""]),
      row(["CA - UjumpPark", "Vendas de ingressos", "Pausada", "imagem", "https://cdn.example/old.jpg", "", 1, ""]),
    ]
  ));
  assert.strictEqual(parsed.headerFound, true);
  assert.strictEqual(parsed.items.length, 5);
  const carousel = L.groupCreativeAds(L.creativesForCampaign(parsed.items, "CA - UjumpPark", "Férias Ujump — Carrossel"));
  assert.strictEqual(carousel.length, 1);
  assert.strictEqual(carousel[0].media, "carrossel");
  assert.deepStrictEqual(carousel[0].cards.map(function (card) { return card.mediaUrl; }), [
    "https://cdn.example/b.jpg",
    "https://cdn.example/a.jpg",
  ]);
  const video = L.creativesForCampaign(parsed.items, "CA - UjumpPark", "Clube Ujump — Vídeo Tutorial");
  assert.strictEqual(video.length, 1);
  assert.strictEqual(video[0].media, "video");
  assert.strictEqual(video[0].coverUrl, "https://cdn.example/v.jpg");
  assert.strictEqual(L.creativesForCampaign(parsed.items, "CA5", "Evento").length, 0);
  assert.strictEqual(L.creativesForCampaign(parsed.items, "CA - UjumpPark", "Evento").length, 0);
  assert.strictEqual(L.creativesForCampaign(parsed.items, "ca - ujumppark", "férias ujump — carrossel").length, 2);
  const sameName = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em", "Criativo_Id", "Anuncio_Id"],
    [
      row(["CA4", "Evento", "ADS 1", "video", "https://cdn.example/one.mp4", "https://cdn.example/one.jpg", 1, "22/12/2026 10:00", "1", "ad-1"]),
      row(["CA4", "Evento", "ADS 1", "video", "https://cdn.example/two.mp4", "https://cdn.example/two.jpg", 1, "22/12/2026 10:00", "2", "ad-2"]),
      row(["CA4", "Evento", "ADS 1", "video", "https://cdn.example/one.mp4", "https://cdn.example/one.jpg", 1, "22/12/2026 10:00", "3", "ad-3"]),
      row(["CA3 - Ujump", "Evento", "ADS 1", "video", "https://cdn.example/other.mp4", "https://cdn.example/other.jpg", 1, "22/12/2026 10:00", "4", "ad-4"]),
    ]
  ));
  const ca4 = L.groupCreativeAds(L.creativesForCampaign(sameName.items, "CA4", "Evento"));
  assert.strictEqual(L.creativesForCampaign(sameName.items, "CA4", "Evento").length, 3);
  assert.strictEqual(L.creativesForCampaign(sameName.items, "CA3 - Ujump", "Evento").length, 1);
  assert.strictEqual(ca4.length, 2);
  assert.deepStrictEqual(ca4.map(function (ad) { return ad.media; }), ["video", "video"]);
  assert.deepStrictEqual(ca4.map(function (ad) { return ad.cards[0].mediaUrl; }), [
    "https://cdn.example/one.mp4",
    "https://cdn.example/two.mp4",
  ]);
  const wiped = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "", "Atualizado_em"],
    [row(["CA - UjumpPark", "Passe Livre", "Feed", "imagem", "https://cdn.example/p.webp", "", 3, "22/12/2026 10:00"])]
  ));
  assert.strictEqual(wiped.items[0].order, 3);
  const hosted = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em", "Arquivo"],
    [row([
      "CA - UjumpPark",
      "Clube Ujump — Vídeo Tutorial",
      "Tutorial",
      "video",
      "https://ijjhtfryawtjoxvprjix.supabase.co/storage/v1/object/public/ujump-anexos/criativos-campanhas/v_b0eade052b0b.mp4",
      "https://ijjhtfryawtjoxvprjix.supabase.co/storage/v1/object/public/ujump-anexos/criativos-campanhas/p_b0eade052b0b.jpg",
      1,
      "22/12/2026 10:49",
      "v_b0eade052b0b.mp4",
    ])]
  ));
  assert.strictEqual(hosted.items[0].mediaUrl, "https://adilsonzetta.github.io/demandas-ujump-app/criativos/v_b0eade052b0b.mp4");
  assert.strictEqual(hosted.items[0].coverUrl, "https://adilsonzetta.github.io/demandas-ujump-app/criativos/p_b0eade052b0b.jpg");
  assert.strictEqual(L.canonicalCampaignName("CA - UjumpPark", "Passaporte Semanal — 14 a 18/12"), "Passaporte Mensal e Semanal");
  assert.strictEqual(L.canonicalCampaignName("CA - UjumpPark", "Passaporte Mensal e Semanal"), "Passaporte Mensal e Semanal");
  assert.strictEqual(L.canonicalCampaignName("CA4", "Passaporte Semanal — 14 a 18/12"), "Passaporte Semanal — 14 a 18/12");
  const renamed = L.parseCampaigns(campaignTable(
    ["Data", "Conta", "Campanha", "Tipo", "Status", "Investimento", "Impressoes", "Alcance", "Cliques", "Vendas", "Receita", "Leads_WhatsApp", "Atualizado_em"],
    [
      row(["14/12/2026", "CA - UjumpPark", "Passaporte Semanal — 14 a 18/12", "Vendas", "Ativa", 40, 100, 80, 10, 1, 80, 0, "23/12/2026 09:00"]),
      row(["15/12/2026", "CA - UjumpPark", "Passaporte Mensal e Semanal", "Vendas", "Ativa", 60, 120, 90, 12, 2, 160, 0, "23/12/2026 09:00"]),
    ]
  ));
  assert.strictEqual(renamed.items[0].name, "Passaporte Mensal e Semanal");
  assert.strictEqual(renamed.items[1].name, "Passaporte Mensal e Semanal");
  assert.strictEqual(L.campaignGroups(renamed.items).length, 1);
  assert.strictEqual(L.campaignGroups(renamed.items)[0].spend, 100);
  const conjuntos = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em", "Criativo_Id", "Anuncio_Id", "Arquivo", "Conjunto"],
    [
      row(["CA - UjumpPark", "Passaporte Semanal — 14 a 18/12", "MENSAL 1", "imagem", "https://cdn.example/m1.jpg", "", 1, "23/12/2026 09:00", "c1", "a1", "m1.jpg", "Passaporte Mensal Completo"]),
      row(["CA - UjumpPark", "Passaporte Mensal e Semanal", "SEMANAL 1", "imagem", "https://cdn.example/s1.jpg", "", 1, "23/12/2026 09:00", "c2", "a2", "s1.jpg", "Passaporte Semanal"]),
      row(["CA - UjumpPark", "Passaporte Mensal e Semanal", "MENSAL 2", "imagem", "https://cdn.example/m2.jpg", "", 1, "23/12/2026 09:00", "c3", "a3", "m2.jpg", "Passaporte Mensal Completo"]),
    ]
  ));
  const matchedPassaporte = L.creativesForCampaign(conjuntos.items, "CA - UjumpPark", "Passaporte Semanal — 14 a 18/12");
  assert.strictEqual(matchedPassaporte.length, 3);
  assert.ok(matchedPassaporte.every(function (item) { return item.campaign === "Passaporte Mensal e Semanal"; }));
  const sets = L.groupCreativeSets(matchedPassaporte);
  assert.strictEqual(sets.length, 2);
  assert.strictEqual(sets[0].name, "Passaporte Mensal Completo");
  assert.strictEqual(sets[0].status, "ativa");
  assert.strictEqual(sets[0].ads.length, 2);
  assert.strictEqual(sets[1].name, "Passaporte Semanal");
  assert.strictEqual(sets[1].status, "pausada");
  assert.strictEqual(sets[1].statusLabel, "Desativado");
  assert.strictEqual(sets[1].ads.length, 1);
  assert.strictEqual(sets[0].ads.some(function (ad) { return ad.cards[0].mediaUrl === "https://cdn.example/s1.jpg"; }), false);
  const monthlyOnly = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em", "Criativo_Id", "Anuncio_Id", "Arquivo", "Conjunto"],
    [
      row(["CA - UjumpPark", "Passaporte Mensal e Semanal", "MENSAL 1", "imagem", "https://cdn.example/m1.jpg", "", 1, "", "c1", "a1", "m1.jpg", "Passaporte Mensal Completo"]),
      row(["CA - UjumpPark", "Passaporte Mensal e Semanal", "MENSAL 2", "imagem", "https://cdn.example/m2.jpg", "", 1, "", "c2", "a2", "m2.jpg", "Passaporte Mensal Completo"]),
    ]
  ));
  const monthlySets = L.groupCreativeSets(monthlyOnly.items, "CA - UjumpPark", "Passaporte Mensal e Semanal");
  assert.strictEqual(monthlySets.length, 2);
  assert.strictEqual(monthlySets[0].name, "Passaporte Mensal Completo");
  assert.strictEqual(monthlySets[0].statusLabel, "Ativo");
  assert.strictEqual(monthlySets[0].ads.length, 2);
  assert.strictEqual(monthlySets[1].name, "Passaporte Semanal");
  assert.strictEqual(monthlySets[1].status, "pausada");
  assert.strictEqual(monthlySets[1].statusLabel, "Desativado");
  assert.strictEqual(monthlySets[1].ads.length, 0);
  assert.ok(monthlySets[0].ads.every(function (ad) { return /^MENSAL/.test(ad.ad); }));
  const noConjunto = L.groupCreativeSets(L.creativesForCampaign(parsed.items, "CA - UjumpPark", "Passe Livre"));
  assert.strictEqual(noConjunto.length, 1);
  assert.strictEqual(noConjunto[0].name, "");
  assert.strictEqual(noConjunto[0].ads.length, 1);
  const salaoSets = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em", "Criativo_Id", "Anuncio_Id", "Arquivo", "Conjunto"],
    [
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 1 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-1", "salao.mp4", "Salão Segmentado"]),
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 2 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-2", "salao.mp4", "Salão Segmentado"]),
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 3 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-3", "salao.mp4", "Salão Segmentado"]),
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 1 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-4", "salao.mp4", "Salão Segmentado — v2"]),
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 2 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-5", "salao.mp4", "Salão Segmentado — v2"]),
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 3 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-6", "salao.mp4", "Salão Segmentado — v2"]),
      row(["CA - UjumpPark", "[RESERVA DE EVENTOS] — WHATSAPP - Salão— v2", "Salão 1 — novo", "video", "https://cdn.example/salao.mp4", "https://cdn.example/salao.jpg", 1, "23/12/2026 09:12", "", "ad-7", "salao.mp4", "Salão Segmentado"]),
    ]
  ));
  const salaoGrouped = L.groupCreativeSets(salaoSets.items);
  assert.strictEqual(salaoGrouped.length, 2);
  assert.strictEqual(salaoGrouped[0].name, "Salão Segmentado");
  assert.strictEqual(salaoGrouped[1].name, "Salão Segmentado — v2");
  assert.deepStrictEqual(salaoGrouped[0].ads.map(function (ad) { return ad.ad; }), [
    "Salão 1 — novo",
    "Salão 2 — novo",
    "Salão 3 — novo",
  ]);
  assert.deepStrictEqual(salaoGrouped[1].ads.map(function (ad) { return ad.ad; }), [
    "Salão 1 — novo",
    "Salão 2 — novo",
    "Salão 3 — novo",
  ]);
  assert.strictEqual(salaoGrouped[0].ads.length + salaoGrouped[1].ads.length, 6);
  const mixedFlat = L.groupCreativeAds(salaoSets.items);
  assert.strictEqual(mixedFlat.length, 6);
  const emptyConjunto = L.parseCreatives(campaignTable(
    ["Conta", "Campanha", "Anuncio", "Tipo_Midia", "Url_Midia", "Url_Capa", "Ordem", "Atualizado_em", "Criativo_Id", "Anuncio_Id", "Arquivo", "Conjunto"],
    [
      row(["CA - UjumpPark", "Passe Livre", "Feed", "imagem", "https://cdn.example/p.jpg", "", 1, "", "", "same-1", "p.jpg", ""]),
      row(["CA - UjumpPark", "Passe Livre", "Feed", "imagem", "https://cdn.example/p.jpg", "", 1, "", "", "same-2", "p.jpg", ""]),
    ]
  ));
  assert.strictEqual(L.groupCreativeAds(emptyConjunto.items).length, 1);
  assert.strictEqual(L.groupCreativeSets(emptyConjunto.items)[0].name, "");
}

function testCalendar() {
  const entries = L.calendarEntries([
    { id: "P-1", title: "Feita", status: "Concluído", closed: true, dueRaw: "10/12/2026", registered: "01/12/2026", system: "Ubox" },
    { id: "P-2", title: "Sem conclusão", status: "Concluído", closed: true, dueRaw: "", registered: "08/12/2026", system: "Uixi" },
    { id: "P-3", title: "Aberta", status: "A fazer", closed: false, dueRaw: "12/12/2026", registered: "02/12/2026", system: "Ujump Evento" },
    { id: "P-4", title: "Confirmar", status: "Em andamento", closed: false, dueRaw: "A confirmar", registered: "05/12/2026", system: "" },
    { id: "P-5", title: "Solta", status: "A fazer", closed: false, dueRaw: "", registered: "", system: "" },
  ], [
    { id: "P-1", title: "Feita de novo", date: "11/12/2026" },
    { id: "NOV-9", title: "Só no log", date: "03/12/2026", system: "Ujump Ingresso" },
  ]);
  function byId(id) {
    return entries.filter(function (entry) { return entry.id === id; })[0];
  }
  assert.strictEqual(entries.length, 6);
  assert.strictEqual(byId("P-1").dayKey, "2026-12-10");
  assert.strictEqual(byId("P-2").dayKey, "2026-12-08");
  assert.strictEqual(byId("P-2").source, "registro");
  assert.strictEqual(byId("P-3").dayKey, "2026-12-12");
  assert.strictEqual(byId("P-3").closed, false);
  assert.strictEqual(byId("P-4").dayKey, "2026-12-05");
  assert.strictEqual(byId("P-5").dayKey, "");
  assert.strictEqual(byId("NOV-9").closed, true);
  assert.strictEqual(byId("NOV-9").dayKey, "2026-12-03");
}

(async function main() {
  testClassify();
  testHeaderAndBlanks();
  testAttachments();
  testCompetence();
  testListFilters();
  testCampaigns();
  testCreatives();
  testCalendar();
  testTitleRowBeforeHeaders();
  testSummary();
  testFinance();
  testLog();
  await testLiveSheet();
  console.log("logic tests ok");
})().catch(function (error) {
  console.error(error);
  process.exit(1);
});

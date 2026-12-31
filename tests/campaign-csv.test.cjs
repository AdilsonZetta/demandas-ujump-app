const assert = require("assert");
const L = require("../logic.js");

const csv = [
  "Data,Conta,Campanha,Tipo,Status,Investimento,Impressoes,Alcance,Cliques,Vendas,Receita,Leads_WhatsApp,Atualizado_em",
  '29/12/2026,CA - UjumpPark,Passe Livre — Day e Night,Vendas,Ativa,"12,72",1292,883,27,0,0,0,29/12/2026 09:22',
  '31/12/2026,CA - UjumpPark,Passe Livre — Day e Night,Vendas,Ativa,"12,19",1353,820,19,0,0,0,31/12/2026 09:18',
  '27/12/2026,CA - UjumpPark,Passe Livre — Day e Night,Vendas,Ativa,"10,62",1236,763,18,0,0,0,27/12/2026 09:38',
  '30/12/2026,CA - UjumpPark,"Nome, com vírgula",Mensagens,Ativa,"1,5",10,9,1,0,0,1,30/12/2026 09:26',
  "",
].join("\r\n");

const table = L.campaignTableFromCsv(csv);
assert.ok(table, "CSV da aba Campanhas deveria virar tabela");
const items = L.parseCampaigns(table).items;
assert.strictEqual(items.length, 4);
const december = L.filterCampaigns(items, "12/2026", "todos", new Date(2026, 11, 31), {});
const group = L.campaignGroups(december).find((g) => g.name === "Passe Livre — Day e Night");
assert.strictEqual(group.spend, 35.53);
assert.strictEqual(group.clicks, 64);
assert.strictEqual(group.statusLabel, "Ativa");
assert.ok(items.some((i) => i.name === "Nome, com vírgula"));
assert.strictEqual(L.campaignTableFromCsv("<!DOCTYPE html><html></html>"), null);
console.log("campaign csv tests ok");

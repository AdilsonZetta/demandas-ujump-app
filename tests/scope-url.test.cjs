const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync(require("path").join(__dirname, "../sw.js"), "utf8");
const start = source.indexOf("function scopedNotificationUrl");
const end = source.indexOf("self.addEventListener(\"push\"", start);
const scope = "https://adilsonzetta.github.io/demandas-ujump-app/";
const context = {
  self: {
    registration: { scope: scope },
    location: new URL(scope + "sw.js"),
  },
  URL: URL,
};
vm.runInNewContext(source.slice(start, end), context);

function link(raw) {
  return context.scopedNotificationUrl(raw);
}

assert.strictEqual(link("/?tab=ativas&id=P-18"), scope + "?tab=ativas&id=P-18");
assert.strictEqual(link("/?tab=aprovar"), scope + "?tab=aprovar");
assert.strictEqual(link("?tab=financeiro"), scope + "?tab=financeiro");
assert.strictEqual(link("./?tab=resumo"), scope + "?tab=resumo");
assert.strictEqual(link("https://adilsonzetta.github.io/?t=1"), scope + "?t=1");
assert.strictEqual(link("https://adilsonzetta.github.io/demandas-ujump-app/?tab=ativas"), scope + "?tab=ativas");
assert.strictEqual(link("/demandas-ujump-app/?tab=concluidas&id=P-07"), scope + "?tab=concluidas&id=P-07");
assert.strictEqual(link("https://evil.example/phish"), scope);
assert.strictEqual(link(""), scope);
console.log("scope url tests ok");

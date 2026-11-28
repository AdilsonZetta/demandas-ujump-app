// Web Push for Demandas UJUMP. Deploy with verify_jwt disabled.
// Secrets: VAPID_PRIVATE_KEY, VAPID_SUBJECT, PUSH_SEND_SECRET.
// Each one is read from the function environment first. If it is not set there,
// it is read from the private table public.push_config (key, value), which has RLS on and
// no policies, so only the service role can read it.
// VAPID_PUBLIC_KEY is optional; it defaults to the key published in config.js.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const DEFAULT_PUBLIC_KEY =
  "BKaUNrBNcqDtie6KpOn2E4EzanrSNWvmFY2XuNMAAV_iAWJ2Tdx24jH8o68zw8vlg_HwBT2ulDgvC-eDYyDkjN8";
const CONFIG_KEYS = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "PUSH_SEND_SECRET"];

const PAGES_ORIGIN = "https://adilsonzetta.github.io";
const testHits = new Map<string, number>();

function allowedOrigin(origin: string | null): string {
  if (!origin) return PAGES_ORIGIN;
  if (origin === PAGES_ORIGIN) return origin;
  if (origin.startsWith("http://127.0.0.1:") || origin.startsWith("http://localhost:")) return origin;
  return PAGES_ORIGIN;
}

function corsHeaders(origin: string | null): HeadersInit {
  return {
    "Access-Control-Allow-Origin": allowedOrigin(origin),
    "Access-Control-Allow-Headers": "authorization, content-type, x-push-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function json(origin: string | null, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

function client() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL ou SERVICE_ROLE ausente");
  return createClient(url, key, { auth: { persistSession: false } });
}

let settings: Record<string, string> = {};
let settingsLoadedAt = 0;

async function loadSettings(db: ReturnType<typeof client>) {
  if (Date.now() - settingsLoadedAt < 60_000) return;
  const next: Record<string, string> = {};
  const { data } = await db.from("push_config").select("key,value").in("key", CONFIG_KEYS);
  for (const row of (data || []) as { key: string; value: string }[]) next[row.key] = row.value;
  for (const key of CONFIG_KEYS) {
    const fromEnv = Deno.env.get(key);
    if (fromEnv) next[key] = fromEnv;
  }
  settings = next;
  settingsLoadedAt = Date.now();
}

function vapidReady(): boolean {
  return Boolean(settings.VAPID_PRIVATE_KEY && settings.VAPID_SUBJECT);
}

function configureVapid() {
  webpush.setVapidDetails(
    settings.VAPID_SUBJECT || "mailto:grupozettaoficial@gmail.com",
    settings.VAPID_PUBLIC_KEY || DEFAULT_PUBLIC_KEY,
    settings.VAPID_PRIVATE_KEY || "",
  );
}

type SubRow = { endpoint: string; p256dh: string; auth: string };

async function deliver(row: SubRow, payload: string): Promise<"sent" | "gone" | "failed"> {
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      payload,
    );
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    return "failed";
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (request.method !== "POST") return json(origin, { ok: false, error: "Use POST" }, 405);

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return json(origin, { ok: false, error: "JSON inválido" }, 400);
  }

  const action = String(body.action || "");
  const db = client();
  await loadSettings(db);

  if (action === "subscribe") {
    const subscription = body.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
    const endpoint = subscription?.endpoint || "";
    const p256dh = subscription?.keys?.p256dh || "";
    const auth = subscription?.keys?.auth || "";
    if (!endpoint || !p256dh || !auth) return json(origin, { ok: false, error: "Assinatura incompleta" }, 400);
    const { error } = await db.from("push_subscriptions").upsert({
      endpoint,
      p256dh,
      auth,
      person: String(body.person || "").slice(0, 80) || null,
      user_agent: request.headers.get("user-agent"),
      last_seen: new Date().toISOString(),
    }, { onConflict: "endpoint" });
    if (error) return json(origin, { ok: false, error: error.message }, 500);
    return json(origin, { ok: true });
  }

  if (action === "unsubscribe") {
    const endpoint = String(body.endpoint || "");
    if (!endpoint) return json(origin, { ok: false, error: "Endpoint ausente" }, 400);
    const { error } = await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
    if (error) return json(origin, { ok: false, error: error.message }, 500);
    return json(origin, { ok: true });
  }

  if (action === "test") {
    const endpoint = String(body.endpoint || "");
    if (!endpoint) return json(origin, { ok: false, error: "Endpoint ausente" }, 400);
    if (!vapidReady()) return json(origin, { ok: false, error: "VAPID ainda não configurado" }, 503);
    const previous = testHits.get(endpoint) || 0;
    if (Date.now() - previous < 60_000) return json(origin, { ok: false, error: "Espere um minuto para outro teste" }, 429);
    testHits.set(endpoint, Date.now());
    const { data, error } = await db.from("push_subscriptions").select("endpoint,p256dh,auth").eq("endpoint", endpoint).maybeSingle();
    if (error) return json(origin, { ok: false, error: error.message }, 500);
    if (!data) return json(origin, { ok: false, error: "Este aparelho não está inscrito" }, 404);
    configureVapid();
    const result = await deliver(data as SubRow, JSON.stringify({
      title: "Demandas UJUMP",
      body: "Notificação de teste",
      url: "/?tab=resumo",
      tag: "ujump-test",
    }));
    if (result === "gone") await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
    return json(origin, { ok: result === "sent" });
  }

  if (action === "send") {
    const secret = settings.PUSH_SEND_SECRET || "";
    if (!secret || request.headers.get("x-push-secret") !== secret) {
      return json(origin, { ok: false, error: "Não autorizado" }, 401);
    }
    if (!vapidReady()) return json(origin, { ok: false, error: "VAPID ainda não configurado" }, 503);
    const { data, error } = await db.from("push_subscriptions").select("endpoint,p256dh,auth");
    if (error) return json(origin, { ok: false, error: error.message }, 500);
    configureVapid();
    const payload = JSON.stringify({
      title: String(body.title || "Demandas UJUMP").slice(0, 80),
      body: String(body.body || "").slice(0, 180),
      url: String(body.url || "/?tab=ativas").slice(0, 200),
      tag: String(body.tag || "ujump").slice(0, 40),
    });
    let sent = 0;
    let failed = 0;
    let removed = 0;
    for (const row of (data || []) as SubRow[]) {
      const result = await deliver(row, payload);
      if (result === "sent") sent += 1;
      else if (result === "gone") {
        removed += 1;
        await db.from("push_subscriptions").delete().eq("endpoint", row.endpoint);
      } else failed += 1;
    }
    return json(origin, { ok: true, sent, failed, removed, total: (data || []).length });
  }

  return json(origin, { ok: false, error: "Ação desconhecida" }, 400);
});

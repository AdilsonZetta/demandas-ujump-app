// ujump-upload: anexos das demandas (foto, PDF, vídeo) no Storage do Supabase.
// Deploy com verify_jwt desligado. A autenticação é feita aqui: nome + PIN da sessão do app
// são conferidos no Apps Script (ação "verify"; se o script ainda não tiver essa ação, usa "login").
// O PIN só passa por esta função em memória; nunca é gravado.
//
// Ações (POST JSON):
//   sign   { name, pin, id: "P-50", fileName, contentType, size }
//          -> { ok, path, uploadUrl, token, publicUrl, downloadUrl, maxBytes, expiresIn }
//          O app envia o arquivo com PUT uploadUrl (corpo = arquivo, Content-Type = contentType).
//   remove { name, pin, path }  -> { ok }   (apaga um anexo enviado que não foi usado)
//   health {}                   -> { ok, bucket, maxBytes, allowed }

import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const BUCKET = "ujump-anexos";
const MAX_BYTES = 50 * 1024 * 1024; // limite global do plano Free do Supabase
const SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbyYriL9avePJkZiFG1MSoPScuQJKPeDmeWInfo2-JPwBzeqMCvmg7Y7K8GU57IK5vHn/exec";
const PAGES_ORIGIN = "https://adilsonzetta.github.io";
const ROLES = ["aprovador", "executor"];

const authCache = new Map<string, { name: string; role: string; at: number }>();
const hits = new Map<string, number[]>();
const AUTH_TTL = 10 * 60 * 1000;

function allowedOrigin(origin: string | null): string {
  if (!origin) return PAGES_ORIGIN;
  if (origin === PAGES_ORIGIN) return origin;
  if (origin.startsWith("http://127.0.0.1:") || origin.startsWith("http://localhost:")) return origin;
  return PAGES_ORIGIN;
}

function cors(origin: string | null): HeadersInit {
  return {
    "Access-Control-Allow-Origin": allowedOrigin(origin),
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function json(origin: string | null, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json" },
  });
}

function db() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL ou SERVICE_ROLE ausente");
  return createClient(url, key, { auth: { persistSession: false } });
}

function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function callScript(payload: Record<string, unknown>) {
  const res = await fetch(SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
    redirect: "follow",
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Resposta inválida do Apps Script");
  }
}

class HttpError extends Error {
  constructor(public status: number, message: string, public code = "error") {
    super(message);
  }
}

async function authenticate(name: unknown, pin: unknown) {
  const n = String(name || "").trim().slice(0, 80);
  const p = String(pin || "").trim();
  if (!p) throw new HttpError(401, "Entre com seu PIN de novo.", "pin");
  const key = await sha(n.toLowerCase() + "|" + p);
  const cached = authCache.get(key);
  if (cached && Date.now() - cached.at < AUTH_TTL) return cached;
  let out = await callScript({ action: "verify", name: n, pin: p });
  if (out && out.ok === false && /desconhecida/i.test(String(out.error || ""))) {
    out = await callScript({ action: "login", name: n, pin: p });
  }
  if (!out || !out.ok) {
    authCache.delete(key);
    const code = String((out && out.code) || "auth");
    const status = code === "lockout" ? 429 : 401;
    throw new HttpError(status, String((out && out.error) || "PIN incorreto."), code);
  }
  const role = String(out.role || "").toLowerCase();
  if (!ROLES.includes(role)) throw new HttpError(403, "Seu papel não permite anexar arquivos.", "role");
  const user = { name: String(out.name || n), role, at: Date.now() };
  authCache.set(key, user);
  return user;
}

function allowedType(type: string): boolean {
  return /^image\/[\w.+-]+$/.test(type) || type === "application/pdf" || /^video\/[\w.+-]+$/.test(type);
}

function safeName(name: string): string {
  const cleaned = name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w.\- ]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(-80);
  return cleaned || "anexo";
}

function stamp(): string {
  const d = new Date(Date.now() - 3 * 3600 * 1000); // horário de Brasília
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json(origin, { ok: false, error: "Use POST." }, 405);
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "anon";
  try {
    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      throw new HttpError(400, "JSON inválido.", "bad-request");
    }
    const action = String(body.action || "health");
    if (action === "health") {
      return json(origin, { ok: true, bucket: BUCKET, maxBytes: MAX_BYTES, allowed: ["image/*", "application/pdf", "video/*"] });
    }
    if (rateLimited(ip, 30, 10 * 60 * 1000)) throw new HttpError(429, "Muitas tentativas. Espere alguns minutos.", "rate");
    const user = await authenticate(body.name, body.pin);
    const storage = db().storage.from(BUCKET);

    if (action === "sign") {
      const id = String(body.id || "").trim().toUpperCase();
      if (!/^P-\d{1,5}$/.test(id)) throw new HttpError(400, "ID da demanda inválido.", "id");
      const type = String(body.contentType || "").trim().toLowerCase();
      if (!allowedType(type)) throw new HttpError(415, "Envie foto, PDF ou vídeo.", "type");
      const size = Number(body.size || 0);
      if (!size || size < 1) throw new HttpError(400, "Arquivo vazio.", "size");
      if (size > MAX_BYTES) throw new HttpError(413, "Arquivo maior que 50 MB.", "too-large");
      const fileName = String(body.fileName || "anexo").slice(0, 200);
      const path = `${id}/${stamp()}-${crypto.randomUUID()}/${safeName(fileName)}`;
      const { data, error } = await storage.createSignedUploadUrl(path);
      if (error || !data) throw new HttpError(500, "Não consegui preparar o envio.", "storage");
      const publicUrl = storage.getPublicUrl(path).data.publicUrl;
      const downloadUrl = storage.getPublicUrl(path, { download: fileName }).data.publicUrl;
      return json(origin, {
        ok: true,
        path,
        uploadUrl: data.signedUrl,
        token: data.token,
        publicUrl,
        downloadUrl,
        fileName,
        contentType: type,
        maxBytes: MAX_BYTES,
        expiresIn: 7200,
        by: user.name,
      });
    }

    if (action === "remove") {
      const path = String(body.path || "");
      if (!/^P-\d{1,5}\/\d{8}-[0-9a-f-]{36}\/[^/]+$/i.test(path)) throw new HttpError(400, "Caminho inválido.", "path");
      const { error } = await storage.remove([path]);
      if (error) throw new HttpError(500, "Não consegui apagar.", "storage");
      return json(origin, { ok: true });
    }

    throw new HttpError(400, "Ação desconhecida.", "action");
  } catch (err) {
    if (err instanceof HttpError) return json(origin, { ok: false, error: err.message, code: err.code }, err.status);
    console.error("ujump-upload", err);
    return json(origin, { ok: false, error: "Falha no servidor de anexos.", code: "error" }, 500);
  }
});

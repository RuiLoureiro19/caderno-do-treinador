// Caderno do Treinador · API (Cloudflare Pages Functions + D1 + R2)
// Faz o papel do armazenamento que a página usa dentro do Claude: documentos, ficheiros e utilizador.
//
// Variáveis de ambiente (Cloudflare → Pages → Settings → Variables):
//   OWNER_EMAIL         email(s) do dono, separados por vírgulas (administrador: define permissões dos adjuntos)
//   ACCESS_TEAM_DOMAIN  ex.: "omeuclube.cloudflareaccess.com" (Zero Trust → Settings → Custom pages / Team domain)
//   ACCESS_AUD          "Application Audience (AUD) Tag" da aplicação no Cloudflare Access
//   VIEWERS             (opcional) emails que só podem consultar, separados por vírgulas
//   DEV_EMAIL           (só para testes locais) email usado quando não há Cloudflare Access
// Ligações (bindings): DB → base de dados D1; FILES → bucket R2 (opcional).
// Sem R2, os ficheiros ficam na própria base de dados D1, partidos em pedaços de ~1 MB (tabela blob_parts).

import { handleAuth, userFromSession } from "./auth.js";

const MAX_DOC = 1_900_000;           // D1 aceita até ~2 MB por valor
const MAX_FILE = 20 * 1024 * 1024;   // 20 MB por ficheiro
const PART = 1_000_000;              // pedaço de ficheiro guardado no D1 (cada valor tem de ficar abaixo de 2 MB)

/* ---------- Ficheiros: R2 se existir, senão D1 ---------- */
async function putFile(env, id, buf, type){
  if (env.FILES){ await env.FILES.put(id, buf, { httpMetadata: { contentType: type } }); return; }
  const bytes = new Uint8Array(buf), stmts = [];
  for (let n = 0, off = 0; off < bytes.length || n === 0; n++, off += PART)
    stmts.push(env.DB.prepare("INSERT INTO blob_parts (id,n,data) VALUES (?1,?2,?3)").bind(id, n, bytes.slice(off, off + PART)));
  await env.DB.batch(stmts);
}
async function getFile(env, id){
  if (env.FILES){ const o = await env.FILES.get(id); return o ? { body: o.body, type: o.httpMetadata?.contentType } : null; }
  const meta = await env.DB.prepare("SELECT type FROM assets WHERE id=?1").bind(id).first();
  const parts = (await env.DB.prepare("SELECT data FROM blob_parts WHERE id=?1 ORDER BY n").bind(id).all()).results || [];
  if (!parts.length) return null;
  const chunks = parts.map(p => new Uint8Array(p.data)), len = chunks.reduce((a, c) => a + c.length, 0), out = new Uint8Array(len);
  let off = 0; for (const c of chunks){ out.set(c, off); off += c.length; }
  return { body: out, type: meta?.type };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

/* Ficheiros carregados: imagens, vídeo, áudio e PDF abrem no navegador; tudo o resto é descarregado.
   Nunca são tratados como página (evita que um ficheiro HTML/SVG carregado corra código com a sessão de quem o abre). */
const INLINE = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|video\/(mp4|webm|quicktime|ogg)|audio\/[a-z0-9.+-]+|application\/pdf)$/i;
function fileHeaders(type){
  const t = String(type || "").split(";")[0].trim().toLowerCase();
  const h = { "x-content-type-options": "nosniff", "cache-control": "private, max-age=31536000, immutable", "cross-origin-resource-policy": "same-origin" };
  if (INLINE.test(t)){ h["content-type"] = t; if (t !== "application/pdf") h["content-security-policy"] = "default-src 'none'; sandbox"; }
  else { h["content-type"] = "application/octet-stream"; h["content-disposition"] = "attachment"; h["content-security-policy"] = "default-src 'none'; sandbox"; }
  return h;
}
const fail = (status, code, message) => json({ error: { code, message } }, status);
const list = (s) => String(s || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
const enc = new TextEncoder();

async function sha(s){
  const h = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- Identificação (Cloudflare Access) ---------- */
let certCache = { at: 0, keys: [] };
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
export const isLocal = (request) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
async function accessEmail(request, env){
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token){
    if (env.DEV_EMAIL && !env.ACCESS_AUD && isLocal(request)) return env.DEV_EMAIL.toLowerCase();   // só em testes locais, nunca no endereço público
    return null;
  }
  const [h, p, sig] = token.split(".");
  if (!h || !p || !sig) return null;
  const header = JSON.parse(new TextDecoder().decode(b64u(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64u(p)));
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
  if (Date.now() - certCache.at > 3600_000 || !certCache.keys.length){
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    certCache = { at: Date.now(), keys: (await r.json()).keys || [] };
  }
  const jwk = certCache.keys.find(k => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(sig), enc.encode(`${h}.${p}`));
  return ok && payload.email ? String(payload.email).toLowerCase() : null;
}
async function getUser(request, env){
  // 1) entrada própria da app (email + palavra-passe, cookie de sessão)
  const su = await userFromSession(request, env);
  if (su){
    if (su.must_change) return null;                     // palavra-passe provisória: só pode ir a /conta mudá-la
    const id = "u_" + (await sha("caderno:" + su.email)).slice(0, 22);
    return { id, email: su.email, name: su.name, isOwner: su.role === "owner", canEdit: su.role !== "viewer" };
  }
  // 2) Cloudflare Access (se estiver configurado)
  const email = await accessEmail(request, env);
  if (!email) return null;
  const id = "u_" + (await sha("caderno:" + email)).slice(0, 22);
  const isOwner = list(env.OWNER_EMAIL).includes(email);
  const canEdit = isOwner || !list(env.VIEWERS).includes(email);
  return { id, email, isOwner, canEdit };
}

/* ---------- Regras de acesso (iguais às do caderno no Claude) ---------- */
function rule(user, coll, id, write){
  const parts = coll.split("/");
  if (parts[0] === "data" && parts[1] === "users") return parts[2] === user.id;            // diário privado: só o próprio
  if (coll === "acl") return write ? user.isOwner : true;                                    // permissões: só o dono altera
  if (coll === "seen") return write ? (user.isOwner || id === user.id) : user.isOwner;      // quem entrou: só o dono vê
  return write ? user.canEdit : true;                                                        // resto: editores escrevem, todos leem
}
const okColl = (c) => typeof c === "string" && /^[A-Za-z0-9_\-.~:@+]+(\/[A-Za-z0-9_\-.~:@+]+)*$/.test(c) && c.length < 300;
const okId = (i) => typeof i === "string" && /^[A-Za-z0-9_\-.~:@+]{1,200}$/.test(i);
const okField = (f) => typeof f === "string" && /^[A-Za-z0-9_]{1,64}$/.test(f);

/* ---------- Pedidos ---------- */
export async function onRequest(ctx){
  const { request, env, params } = ctx;
  const path = (params.path || []).join("/");
  const method = request.method;
  try {
    // Pedidos que alteram dados só podem vir das páginas da própria app (proteção contra pedidos forjados de outros sites)
    if (method !== "GET" && method !== "HEAD"){
      const origin = request.headers.get("origin");
      if (origin && origin !== new URL(request.url).origin) return fail(403, "permission_denied", "Pedido de outra origem recusado");
    }
    if (path.startsWith("auth/") || path === "users"){
      const r = await handleAuth(path, request, env);
      if (r) return r;
    }
    // ficheiros (imagens): servidos a quem tem acesso à app
    if (path.startsWith("blob/") && method === "GET"){
      const user = await getUser(request, env); if (!user) return fail(401, "unauthenticated", "Sem sessão");
      const id = path.slice(5); if (!/^[a-f0-9]{32}$/.test(id)) return new Response("Não encontrado", { status: 404 });
      const f = await getFile(env, id);
      if (!f) return new Response("Não encontrado", { status: 404 });
      return new Response(f.body, { headers: fileHeaders(f.type) });
    }
    const user = await getUser(request, env);
    if (!user) return fail(401, "unauthenticated", "Sessão terminada. Entre de novo.");

    if (path === "me"){
      await env.DB.prepare("INSERT INTO members (id,email,name,last) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET last=?4, email=?2, name=?3")
        .bind(user.id, user.email, user.name || user.email.split("@")[0], Date.now()).run();
      return json({ id: user.id, email: user.email, isOwner: user.isOwner, canEdit: user.canEdit });
    }
    if (path === "profiles" && method === "POST"){
      const { ids } = await request.json();
      const out = {};
      for (const id of (ids || []).slice(0, 64)){
        const r = await env.DB.prepare("SELECT name,email FROM members WHERE id=?1").bind(String(id)).first();
        if (r) out[id] = { name: r.name || r.email, email: r.email, guest: false };
      }
      return json(out);
    }
    if (path === "db/query" && method === "POST"){
      const { coll, where = [], since = 0 } = await request.json();
      if (!okColl(coll)) return fail(400, "invalid_argument", "Coleção inválida");
      if (!rule(user, coll, "", false)) return json({ docs: [], now: Date.now() });
      let sql = "SELECT id,data,updated,deleted FROM docs WHERE coll=?1", binds = [coll];
      if (since > 0){ sql += ` AND updated >= ?${binds.length + 1}`; binds.push(+since); }
      else sql += " AND deleted=0";
      for (const w of where){
        const [f, op, v] = w;
        if (!okField(f)) return fail(400, "invalid_argument", "Campo inválido");
        if (op === "==" || op === "eq"){ sql += ` AND json_extract(data,'$.${f}') = ?${binds.length + 1}`; binds.push(v); }
        else if (op === "in" && Array.isArray(v) && v.length && v.length <= 30){ sql += ` AND json_extract(data,'$.${f}') IN (${v.map((_, i) => "?" + (binds.length + 1 + i)).join(",")})`; binds.push(...v); }
        else return fail(400, "invalid_argument", "Operador não suportado: " + op);
      }
      const now = Date.now();
      let rows = (await env.DB.prepare(sql).bind(...binds).all()).results || [];
      if (coll === "seen" && !user.isOwner) rows = rows.filter(r => r.id === user.id);
      return json({ now, docs: rows.map(r => ({ id: r.id, data: r.deleted ? null : JSON.parse(r.data), updated: r.updated, deleted: !!r.deleted })) });
    }
    if (path === "db/doc"){
      const url = new URL(request.url);
      const coll = url.searchParams.get("coll"), id = url.searchParams.get("id");
      if (!okColl(coll) || !okId(id)) return fail(400, "invalid_argument", "Documento inválido");
      if (method === "GET"){
        if (!rule(user, coll, id, false)) return json({ exists: false });
        const r = await env.DB.prepare("SELECT data FROM docs WHERE coll=?1 AND id=?2 AND deleted=0").bind(coll, id).first();
        return json(r ? { exists: true, data: JSON.parse(r.data) } : { exists: false });
      }
      if (!rule(user, coll, id, true)) return fail(403, "invalid_argument", "Sem permissão para alterar");
      if (method === "PUT" || method === "PATCH"){
        const body = await request.text();
        if (body.length > MAX_DOC) return fail(413, "invalid_argument", "Registo demasiado grande");
        let data = JSON.parse(body);
        if (method === "PATCH"){
          const old = await env.DB.prepare("SELECT data FROM docs WHERE coll=?1 AND id=?2 AND deleted=0").bind(coll, id).first();
          data = { ...(old ? JSON.parse(old.data) : {}), ...data };
        }
        const now = Date.now();
        await env.DB.prepare("INSERT INTO docs (coll,id,data,updated,deleted) VALUES (?1,?2,?3,?4,0) ON CONFLICT(coll,id) DO UPDATE SET data=?3, updated=?4, deleted=0")
          .bind(coll, id, JSON.stringify(data), now).run();
        return json({ ok: true, updated: now });
      }
      if (method === "DELETE"){
        const now = Date.now();
        await env.DB.prepare("UPDATE docs SET deleted=1, updated=?3 WHERE coll=?1 AND id=?2").bind(coll, id, now).run();
        return json({ ok: true, updated: now });
      }
    }
    if (path === "assets" && method === "POST"){
      if (!user.canEdit) return fail(403, "invalid_argument", "Sem permissão para carregar ficheiros");
      const type = (request.headers.get("content-type") || "application/octet-stream").slice(0, 100);
      const buf = await request.arrayBuffer();
      if (buf.byteLength > MAX_FILE) return fail(413, "too_large", "Ficheiro com mais de 20 MB");
      const id = crypto.randomUUID().replace(/-/g, "");
      await putFile(env, id, buf, type);
      await env.DB.prepare("INSERT INTO assets (id,type,size,owner,created) VALUES (?1,?2,?3,?4,?5)").bind(id, type, buf.byteLength, user.id, Date.now()).run();
      return json({ id, url: "/api/blob/" + id, contentType: type, size: buf.byteLength });
    }
    return fail(404, "not_found", "Pedido desconhecido");
  } catch (e){
    console.error("api", path, e && e.stack || e);
    return fail(500, "internal", "Erro no servidor. Tente de novo.");
  }
}

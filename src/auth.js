// Caderno do Treinador · entrada com email e palavra-passe (sem Cloudflare Access)
// - O dono (OWNER_EMAIL) cria a sua palavra-passe na primeira vez, com o código secreto APP_SECRET.
// - Depois, o dono cria as contas dos adjuntos (email + palavra-passe provisória) em /conta.html.
// - A sessão fica num cookie assinado (HMAC com APP_SECRET), válido 30 dias.
const enc = new TextEncoder();
const ITER = 20000;                      // PBKDF2: rápido o suficiente para o limite de CPU do plano gratuito
const SESSION_DAYS = 30;
const MAX_FAILS = 5, LOCK_MIN = 15;

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const list = (s) => String(s || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
export const normEmail = (e) => String(e || "").trim().toLowerCase();
export const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length < 200;

function sameBytes(a, b){ if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }
export function sameText(a, b){ return sameBytes(enc.encode(String(a)), enc.encode(String(b))); }

async function hmacKey(env){
  if (!env.APP_SECRET || env.APP_SECRET.length < 12) throw new Error("Falta o segredo APP_SECRET (mínimo 12 caracteres) nas definições do Worker");
  return crypto.subtle.importKey("raw", enc.encode(env.APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
export async function hashPassword(password, saltHex){
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}
export const okPassword = (p) => typeof p === "string" && p.length >= 8 && p.length <= 200;

/* ---------- Esquema: acrescenta a coluna sv (versão das sessões) às bases criadas antes ---------- */
let schemaOk = false;
export async function ensureSchema(env){
  if (schemaOk) return;
  try { await env.DB.prepare("ALTER TABLE users ADD COLUMN sv INTEGER NOT NULL DEFAULT 0").run(); } catch {}   // já existe → ignora
  schemaOk = true;
}

/* ---------- Sessão (cookie assinado) ----------
   O cookie leva a versão de sessão (sv) da conta. Mudar a palavra-passe, o dono repor a conta de um adjunto
   ou "Terminar sessão em todos os aparelhos" sobe a versão e invalida todos os cookies antigos dessa conta. */
export async function makeCookie(env, email, sv = 0){
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const body = b64u(enc.encode(JSON.stringify({ e: email, x: exp, v: sv })));
  const sig = b64u(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(body)));
  return `ct_s=${body}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export const clearCookie = () => "ct_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
export async function sessionEmail(request, env){
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)ct_s=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)/);
  if (!m || !env.APP_SECRET) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(env), unb64u(m[2]), enc.encode(m[1]));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64u(m[1])));
    return p && p.x > Date.now() ? { email: normEmail(p.e), v: +p.v || 0 } : null;
  } catch { return null; }
}

/* ---------- Utilizador da sessão ---------- */
export async function userFromSession(request, env){
  const s = await sessionEmail(request, env);
  if (!s) return null;
  await ensureSchema(env);
  const u = await env.DB.prepare("SELECT email,name,role,must_change,sv FROM users WHERE email=?1").bind(s.email).first();
  if (!u) return null;                                   // conta apagada pelo dono: a sessão deixa de valer
  if ((u.sv || 0) !== s.v) return null;                  // sessão terminada (palavra-passe mudada, conta reposta, ou "sair em todos")
  return u;
}

/* ---------- Pedidos /api/auth/... e /api/users ---------- */
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const fail = (status, message) => json({ error: { code: status === 403 ? "permission_denied" : "invalid_argument", message } }, status);

export async function handleAuth(path, request, env){
  const method = request.method;
  await ensureSchema(env);
  const owners = list(env.OWNER_EMAIL);
  if (path === "auth/state"){
    const anyOwner = await env.DB.prepare("SELECT 1 FROM users WHERE role='owner' LIMIT 1").first();
    const u = await userFromSession(request, env);
    return json({ setupNeeded: !anyOwner, user: u ? { email: u.email, name: u.name, role: u.role, mustChange: !!u.must_change } : null });
  }
  if (path === "auth/setup" && method === "POST"){
    const { code, email, password, name } = await request.json();
    const e = normEmail(email);
    const anyOwner = await env.DB.prepare("SELECT 1 FROM users WHERE role='owner' LIMIT 1").first();
    if (anyOwner) return fail(403, "A conta do dono já foi criada. Entre com o email e a palavra-passe.");
    if (!owners.includes(e)) return fail(403, "Este email não é o do dono configurado na app.");
    if (!env.APP_SECRET || !sameText(code || "", env.APP_SECRET)) return fail(403, "Código de configuração errado.");
    if (!okPassword(password)) return fail(400, "A palavra-passe tem de ter pelo menos 8 caracteres.");
    const h = await hashPassword(password);
    await env.DB.prepare("INSERT INTO users (email,name,role,hash,salt,must_change,fails,lock_until,created) VALUES (?1,?2,'owner',?3,?4,0,0,0,?5)")
      .bind(e, String(name || e.split("@")[0]).slice(0, 80), h.hash, h.salt, Date.now()).run();
    return json({ ok: true }, 200, { "set-cookie": await makeCookie(env, e) });
  }
  if (path === "auth/login" && method === "POST"){
    const { email, password } = await request.json();
    const e = normEmail(email);
    const u = await env.DB.prepare("SELECT email,hash,salt,fails,lock_until,sv FROM users WHERE email=?1").bind(e).first();
    const now = Date.now();
    if (u && u.lock_until > now) return fail(429, `Demasiadas tentativas. Tente de novo dentro de ${Math.ceil((u.lock_until - now) / 60000)} min.`);
    const h = await hashPassword(String(password || ""), u ? u.salt : "00000000000000000000000000000000");
    if (!u || !sameText(h.hash, u.hash)){
      if (u){ const f = (u.fails || 0) + 1; await env.DB.prepare("UPDATE users SET fails=?2, lock_until=?3 WHERE email=?1").bind(e, f >= MAX_FAILS ? 0 : f, f >= MAX_FAILS ? now + LOCK_MIN * 60000 : 0).run(); }
      return fail(401, "Email ou palavra-passe errados.");
    }
    await env.DB.prepare("UPDATE users SET fails=0, lock_until=0 WHERE email=?1").bind(e).run();
    return json({ ok: true }, 200, { "set-cookie": await makeCookie(env, e, u.sv || 0) });
  }
  if (path === "auth/logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie() });

  // a partir daqui é preciso ter sessão
  const me = await userFromSession(request, env);
  if (!me) return fail(401, "Sessão terminada.");
  if (path === "auth/password" && method === "POST"){
    const { old, password } = await request.json();
    const u = await env.DB.prepare("SELECT hash,salt FROM users WHERE email=?1").bind(me.email).first();
    if (!sameText((await hashPassword(String(old || ""), u.salt)).hash, u.hash)) return fail(403, "A palavra-passe atual está errada.");
    if (!okPassword(password)) return fail(400, "A nova palavra-passe tem de ter pelo menos 8 caracteres.");
    if (sameText(old || "", password)) return fail(400, "A nova palavra-passe tem de ser diferente da atual.");
    const h = await hashPassword(password), sv = (me.sv || 0) + 1;
    await env.DB.prepare("UPDATE users SET hash=?2, salt=?3, must_change=0, sv=?4 WHERE email=?1").bind(me.email, h.hash, h.salt, sv).run();
    return json({ ok: true }, 200, { "set-cookie": await makeCookie(env, me.email, sv) });   // os outros aparelhos ficam com a sessão terminada
  }
  if (path === "auth/logout-all" && method === "POST"){
    await env.DB.prepare("UPDATE users SET sv=sv+1 WHERE email=?1").bind(me.email).run();
    return json({ ok: true }, 200, { "set-cookie": clearCookie() });
  }
  if (path === "users"){
    if (me.role !== "owner") return fail(403, "Só o dono gere as contas.");
    if (method === "GET"){
      const r = (await env.DB.prepare("SELECT email,name,role,must_change,created FROM users ORDER BY role='owner' DESC, name").all()).results || [];
      return json({ users: r });
    }
    if (method === "POST"){
      const { email, name, role, password } = await request.json();
      const e = normEmail(email), ro = role === "viewer" ? "viewer" : "editor";
      if (!okEmail(e)) return fail(400, "Email inválido.");
      const ex = await env.DB.prepare("SELECT role,name FROM users WHERE email=?1").bind(e).first();
      if (ex && ex.role === "owner") return fail(400, "Esse email é o do dono.");
      if (ex && !password){                               // conta que já existe, sem palavra-passe: muda só o nome e o acesso
        await env.DB.prepare("UPDATE users SET name=?2, role=?3 WHERE email=?1").bind(e, String(name || ex.name || e.split("@")[0]).slice(0, 80), ro).run();
        return json({ ok: true, updated: "role" });
      }
      if (!okPassword(password)) return fail(400, ex ? "Para dar uma nova palavra-passe provisória, use pelo menos 8 caracteres (ou deixe vazio para mudar só o acesso)." : "A palavra-passe provisória tem de ter pelo menos 8 caracteres.");
      const h = await hashPassword(password);
      await env.DB.prepare("INSERT INTO users (email,name,role,hash,salt,must_change,fails,lock_until,created) VALUES (?1,?2,?3,?4,?5,1,0,0,?6) ON CONFLICT(email) DO UPDATE SET name=?2, role=?3, hash=?4, salt=?5, must_change=1, fails=0, lock_until=0, sv=sv+1")
        .bind(e, String(name || e.split("@")[0]).slice(0, 80), ro, h.hash, h.salt, Date.now()).run();
      return json({ ok: true });
    }
    if (method === "DELETE"){
      const e = normEmail(new URL(request.url).searchParams.get("email"));
      if (e === me.email) return fail(400, "Não pode apagar a sua própria conta.");
      await env.DB.prepare("DELETE FROM users WHERE email=?1 AND role!='owner'").bind(e).run();
      return json({ ok: true });
    }
  }
  return null;
}

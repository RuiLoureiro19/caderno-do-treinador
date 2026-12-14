// Caderno do Treinador · ligação ao Cloudflare
// A página do caderno foi feita para correr dentro do Claude, onde usa window.claude.use("db" | "user" | "assets" | "downloads").
// Este ficheiro oferece as mesmas funções, mas guardando tudo na API da app (D1 + R2), para que a MESMA página corra aqui.
(() => {
  "use strict";
  const POLL_MS = 4000, POLL_HIDDEN_MS = 30000;
  const err = (code, message) => Object.assign(new Error(message || code), { code });
  async function api(path, opts = {}){
    let r;
    try { r = await fetch("/api/" + path, { credentials: "same-origin", ...opts }); }
    catch { throw err("unavailable", "Sem ligação ao servidor"); }
    if (r.status === 401){ location.replace("/entrar?volta=" + encodeURIComponent(location.pathname)); throw err("unauthenticated", "Sessão terminada"); }
    const txt = await r.text(); let body = null; try { body = txt ? JSON.parse(txt) : null; } catch {}
    if (!r.ok) throw err(body?.error?.code || (r.status === 403 ? "invalid_argument" : "unavailable"), body?.error?.message || txt);
    return body;
  }

  /* ---------- Base de dados: coleções, documentos e "ouvintes" (com atualização periódica) ---------- */
  const listeners = new Set();
  const pokeAll = () => setTimeout(() => listeners.forEach(l => l.poll()), 250);
  const mkDoc = (id, data) => ({ id, exists: data != null, data: () => data == null ? undefined : JSON.parse(JSON.stringify(data)) });
  const mkSnap = (map, changes) => {
    const docs = [...map.entries()].map(([id, d]) => mkDoc(id, d));
    return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f), docChanges: () => changes };
  };

  function query(coll, where){
    const run = (since) => api("db/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coll, where, since }) });
    return {
      where: (f, op, v) => query(coll, [...where, [f, op, v]]),
      async get(){ const r = await run(0); const m = new Map(r.docs.map(d => [d.id, d.data])); return mkSnap(m, [...m.entries()].map(([id, d]) => ({ type: "added", doc: mkDoc(id, d) }))); },
      onSnapshot(cb, onErr){
        const known = new Map(), raw = new Map(); let since = 0, stopped = false, timer = null, busy = false, fails = 0;
        const L = {
          async poll(){
            if (stopped || busy) return; busy = true;
            try {
              const r = await run(since); fails = 0;
              const changes = [];
              for (const d of r.docs){
                const s = d.deleted ? null : JSON.stringify(d.data);
                if (d.deleted){ if (known.has(d.id)){ known.delete(d.id); raw.delete(d.id); changes.push({ type: "removed", doc: mkDoc(d.id, null) }); } continue; }
                if (raw.get(d.id) === s) continue;
                const type = known.has(d.id) ? "modified" : "added";
                known.set(d.id, d.data); raw.set(d.id, s); changes.push({ type, doc: mkDoc(d.id, d.data) });
              }
              const first = since === 0; since = Math.max(since, r.now - 2000);   // margem para relógios e gravações simultâneas
              if (changes.length || first) cb(mkSnap(known, changes));
            } catch (e){ if (++fails === 1 && onErr) onErr(e); }
            finally { busy = false; }
          },
          schedule(){ if (stopped) return; clearTimeout(timer); timer = setTimeout(async () => { await L.poll(); L.schedule(); }, document.hidden ? POLL_HIDDEN_MS : POLL_MS); }
        };
        listeners.add(L);
        L.poll().then(() => L.schedule());
        return () => { stopped = true; clearTimeout(timer); listeners.delete(L); };
      }
    };
  }
  function collection(coll){
    const q = query(coll, []);
    return {
      ...q,
      doc(id){
        const p = `db/doc?coll=${encodeURIComponent(coll)}&id=${encodeURIComponent(id)}`;
        return {
          id,
          async get(){ const r = await api(p); return mkDoc(id, r.exists ? r.data : null); },
          async set(data, opts){ await api(p, { method: opts && opts.merge ? "PATCH" : "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); pokeAll(); },
          async update(data){ await api(p, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); pokeAll(); },
          async delete(){ await api(p, { method: "DELETE" }); pokeAll(); }
        };
      }
    };
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) listeners.forEach(l => { l.poll(); l.schedule(); }); });

  /* ---------- Utilizador ---------- */
  let mePromise = null;
  const me = () => (mePromise ||= api("me"));
  const user = {
    isOwner: async () => (await me()).isOwner,
    canEdit: async () => (await me()).canEdit,
    id: async () => (await me()).id,
    email: async () => (await me()).email,
    profiles: async (ids) => api("profiles", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) })
  };

  /* ---------- Ficheiros ---------- */
  const assets = {
    async upload(file, opts = {}){
      const type = opts.type || file.type || "application/octet-stream";
      return api("assets", { method: "POST", headers: { "content-type": type }, body: file });
    }
  };

  /* ---------- Descarregar ---------- */
  const downloads = {
    async save({ filename, data }){
      const blob = data instanceof Blob ? data : new Blob([data], { type: /\.json$/i.test(filename) ? "application/json" : /\.html?$/i.test(filename) ? "text/html" : "application/octet-stream" });
      const u = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = u; a.download = filename || "ficheiro"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 10000);
    }
  };

  /* ---------- Botões «Conta» e «Sair» no cabeçalho do caderno ---------- */
  function addAccountButtons(){
    const bar = document.querySelector(".season-bar"); if (!bar || document.getElementById("ctAccount")) return;
    const a = document.createElement("a"); a.id = "ctAccount"; a.className = "btn"; a.href = "/conta"; a.textContent = "👤 Conta"; a.title = "Palavra-passe e contas da equipa técnica";
    const b = document.createElement("button"); b.type = "button"; b.className = "btn ghost"; b.textContent = "Sair";
    b.addEventListener("click", async () => { try { await fetch("/api/auth/logout", { method: "POST" }); } catch {} location.replace("/entrar"); });
    bar.append(a, b);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addAccountButtons); else addAccountButtons();

  const services = { db: { collection }, user, assets, downloads };
  window.claude = {
    platform: "cloudflare",
    async use(name){
      if (name === "user"){ try { await me(); } catch { return null; } }
      return services[name] || null;
    }
  };
})();

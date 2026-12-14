// Caderno do Treinador · Worker
// - /api/...           → API (src/api.js), dados no D1
// - /entrar.html       → página de entrada (sempre acessível)
// - resto (o caderno)  → só com sessão iniciada; sem sessão vai para /entrar.html
import { onRequest } from "./api.js";
import { userFromSession } from "./auth.js";

const PUBLIC = new Set(["/entrar", "/entrar.html", "/favicon.ico", "/robots.txt"]);   // os static assets servem /entrar.html como /entrar

export default {
  async fetch(request, env, ctx){
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")){
      const path = url.pathname.slice(5).split("/").filter(Boolean);
      return onRequest({ request, env, ctx, params: { path } });
    }
    if (!PUBLIC.has(url.pathname)){
      const u = await userFromSession(request, env).catch(() => null);
      const dev = env.DEV_EMAIL && !env.ACCESS_AUD;                 // testes locais
      const access = request.headers.get("cf-access-jwt-assertion"); // Cloudflare Access (se for usado)
      if (!u && !dev && !access){
        const next = url.pathname + url.search;
        return Response.redirect(`${url.origin}/entrar${next && next !== "/" ? "?volta=" + encodeURIComponent(next) : ""}`, 302);
      }
      if (u && u.must_change && !["/conta", "/conta.html"].includes(url.pathname)) return Response.redirect(`${url.origin}/conta?primeira=1`, 302);
    }
    const res = await env.ASSETS.fetch(request);
    const h = new Headers(res.headers);
    h.set("cache-control", "no-store");
    h.set("x-frame-options", "DENY");
    h.set("referrer-policy", "same-origin");
    return new Response(res.body, { status: res.status, headers: h });
  }
};

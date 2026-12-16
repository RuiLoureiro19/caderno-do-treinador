// Caderno do Treinador · Worker
// - /api/...           → API (src/api.js), dados no D1
// - /entrar.html       → página de entrada (sempre acessível)
// - resto (o caderno)  → só com sessão iniciada; sem sessão vai para /entrar.html
import { onRequest, isLocal } from "./api.js";
import { userFromSession } from "./auth.js";

const PUBLIC = new Set(["/entrar", "/entrar.html", "/favicon.ico", "/favicon.png", "/robots.txt",
  "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]);   // o telemóvel lê o ícone e o manifesto sem sessão   // os static assets servem /entrar.html como /entrar

export default {
  async fetch(request, env, ctx){
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")){
      const path = url.pathname.slice(5).split("/").filter(Boolean);
      return secure(await onRequest({ request, env, ctx, params: { path } }), false);
    }
    if (!PUBLIC.has(url.pathname)){
      const u = await userFromSession(request, env).catch(() => null);
      const dev = env.DEV_EMAIL && !env.ACCESS_AUD && isLocal(request);   // só testes no próprio computador
      if (!u && !dev){
        const next = url.pathname + url.search;
        return Response.redirect(`${url.origin}/entrar${next && next !== "/" ? "?volta=" + encodeURIComponent(next) : ""}`, 302);
      }
      if (u && u.must_change && !["/conta", "/conta.html"].includes(url.pathname)) return Response.redirect(`${url.origin}/conta?primeira=1`, 302);
    }
    return secure(await env.ASSETS.fetch(request), true);
  }
};

function secure(res, page){
  const h = new Headers(res.headers);
  if (page) h.set("cache-control", "no-store");
  h.set("x-frame-options", "DENY");
  h.set("referrer-policy", "same-origin");
  h.set("x-content-type-options", "nosniff");
  h.set("strict-transport-security", "max-age=31536000");
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (page && !h.has("content-security-policy")) h.set("content-security-policy", "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

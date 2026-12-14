// Caderno do Treinador · Worker
// Os ficheiros de public/ (a página e a ligação claude-shim.js) são servidos como "static assets";
// os pedidos a /api/... passam pela API (src/api.js), que guarda tudo no D1.
import { onRequest } from "./api.js";

export default {
  async fetch(request, env, ctx){
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")){
      const path = url.pathname.slice(5).split("/").filter(Boolean);
      return onRequest({ request, env, ctx, params: { path } });
    }
    return env.ASSETS.fetch(request);
  }
};

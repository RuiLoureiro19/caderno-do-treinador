// Compatibilidade com Cloudflare Pages (a app corre como Worker; ver src/worker.js)
export { onRequest } from "../../src/api.js";

# Caderno do Treinador · versão Cloudflare

A mesma página do Caderno do Treinador que existe no Claude, a correr numa app própria no Cloudflare: um Worker com static assets e uma base de dados D1.

- **Página:** `public/index.html`. É gerada a partir da página do Claude por `tools/build.py`.
- **Ligação ao armazenamento:** `public/claude-shim.js`. Dá à página as mesmas funções que ela usa no Claude (dados, utilizador, ficheiros, descargas), mas guardando tudo no Cloudflare.
- **Worker:** `src/worker.js`. Serve a página e envia `/api/...` para `src/api.js`.
- **API:** `src/api.js`, ligada a:
  - **D1** (`DB`): documentos e também os ficheiros, em pedaços de ~1 MB;
  - **R2** (`FILES`, opcional): se existir, os ficheiros vão para lá.
- **Entrada:** email e palavra-passe da própria app (`src/auth.js`, `public/entrar.html`, `public/conta.html`). O dono cria as contas dos adjuntos. Não precisa de cartão nem do Cloudflare Access.

## Configuração (uma vez)

1. **Base de dados.** Crie a base D1 `caderno` e execute `schema.sql` na consola.
2. **`wrangler.toml`.** Preencha:
   - `database_id`, com o ID da base D1;
   - `OWNER_EMAIL`, com o email do dono.
3. **Worker.** Vá a *Workers & Pages → Create application → From Git repository → Connect GitHub* e escolha este repositório:
   - *Build command*: deixe vazio;
   - *Deploy command*: `npx wrangler deploy`.
4. **Segredo da app.** No Worker, vá a *Settings → Variables and Secrets → Add*, escolha o tipo **Secret** e crie `APP_SECRET` com uma frase longa só sua (mínimo 12 caracteres). Serve para assinar as sessões e é o código pedido na primeira entrada.
5. **Primeira entrada.** Abra a app, entre com o email do dono (`OWNER_EMAIL`) e o código `APP_SECRET`, e escolha a sua palavra-passe.
6. **Adjuntos.** Em **👤 Conta**, crie as contas da equipa técnica (email e palavra-passe provisória).

## Passar os dados do Claude para aqui

1. No caderno do Claude, use **Exportar cópia (JSON)**.
2. Na app, use **Importar cópia**.

## Atualizar a página quando o caderno do Claude muda

```
python3 tools/build.py caderno-do-treinador.html
```

O comando gera de novo `public/index.html`. Ao enviar a alteração para o GitHub, o Cloudflare publica-a sozinho.

## Testar no computador

```
npm install
npm run db:local
npx wrangler dev
```

Os testes locais usam o email definido em `.dev.vars` (`DEV_EMAIL`), porque não há Cloudflare Access.

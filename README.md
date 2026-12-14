# Caderno do Treinador · versão Cloudflare

A mesma página do Caderno do Treinador que existe no Claude, a correr numa app própria no Cloudflare.

- **Página:** `public/index.html`. É gerada a partir da página do Claude por `tools/build.py`.
- **Ligação ao armazenamento:** `public/claude-shim.js`. Dá à página as mesmas funções que ela usa no Claude (dados, utilizador, ficheiros, descargas), mas guardando tudo no Cloudflare.
- **API:** `functions/api/[[path]].js`. É uma Pages Function com:
  - **D1** (base de dados), com a ligação chamada `DB`. Sem R2, guarda também os ficheiros (imagens, PDF), em pedaços de ~1 MB;
  - **R2** (ficheiros, opcional), com a ligação chamada `FILES`. Pede um método de pagamento, mesmo dentro do plano gratuito.
- **Entrada:** Cloudflare Access. Só entram os emails autorizados, com um código enviado por email.

## Configuração no Cloudflare (uma vez)

1. **Base de dados.** Vá a *Storage & Databases → D1 → Create* e dê-lhe o nome `caderno`.
   Depois, em *Console*, cole o conteúdo de `schema.sql` e carregue em *Execute*.
2. **Ficheiros (opcional).** Só se quiser usar o R2: vá a *R2 → Create bucket* e dê-lhe o nome `caderno-ficheiros`. Sem R2, as imagens ficam no D1 e não é preciso associar cartão.
3. **App.** Vá a *Workers & Pages → Create → Pages → Connect to Git*, escolha este repositório e preencha:
   - *Build command*: deixe vazio;
   - *Build output directory*: `public`.
4. **Ligações.** No projeto, vá a *Settings → Bindings* e crie:
   - *D1 database* com o nome `DB`, a apontar para `caderno`;
   - *R2 bucket* com o nome `FILES`, a apontar para `caderno-ficheiros` (só se criou o R2).
5. **Entrada por email.** Vá a *Zero Trust → Access → Applications → Add → Self-hosted*:
   - domínio: o endereço da app (por exemplo `caderno-do-treinador.pages.dev`);
   - política: *Allow*, com *Emails* igual ao seu email e aos dos adjuntos.

   Copie o **Application Audience (AUD) Tag** da aplicação. Em *Zero Trust → Settings* veja o **Team domain**, que é do tipo `xxx.cloudflareaccess.com`.
6. **Variáveis.** No projeto Pages, vá a *Settings → Variables and Secrets* e crie:
   - `OWNER_EMAIL`: o seu email. O dono define as permissões dos adjuntos;
   - `ACCESS_TEAM_DOMAIN`: o Team domain do passo 5;
   - `ACCESS_AUD`: a AUD Tag do passo 5;
   - `VIEWERS` (opcional): emails que só podem consultar.
7. **Publicar.** Volte a publicar o projeto (*Deployments → Retry deployment*) para que as ligações e as variáveis passem a valer.

## Passar os dados do Claude para aqui

1. No caderno do Claude, use **Exportar cópia (JSON)**, no rodapé.
2. Na app do Cloudflare, use **Importar cópia** e escolha esse ficheiro.

## Atualizar a página quando o caderno do Claude muda

```
python3 tools/build.py caderno-do-treinador.html
```

O comando gera de novo `public/index.html`. Ao enviar a alteração para o GitHub, o Cloudflare publica-a sozinho.

## Testar no computador

```
npm install
npm run db:local
npx wrangler pages dev public
```

Em teste local não há Cloudflare Access: o email usado é o de `DEV_EMAIL`, definido em `wrangler.toml`.

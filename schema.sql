-- Caderno do Treinador · base de dados (Cloudflare D1)
-- Cada registo da app (épocas, treinos, jogos, atletas, biblioteca…) é um "documento" guardado como JSON.
CREATE TABLE IF NOT EXISTS docs (
  coll    TEXT    NOT NULL,           -- coleção, ex.: "items", "seasons", "acl", "data/users/u_…"
  id      TEXT    NOT NULL,           -- identificador do documento
  data    TEXT,                       -- conteúdo em JSON
  updated INTEGER NOT NULL,           -- última alteração (ms)
  deleted INTEGER NOT NULL DEFAULT 0, -- 1 = apagado (fica a marca para os outros aparelhos saberem)
  PRIMARY KEY (coll, id)
);
CREATE INDEX IF NOT EXISTS docs_by_update ON docs (coll, updated);

-- Quem já entrou na app (para a janela "Equipa técnica" mostrar nomes)
CREATE TABLE IF NOT EXISTS members (
  id    TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name  TEXT,
  last  INTEGER
);

-- Ficheiros carregados (fotografias, logótipos, imagens do ginásio); o conteúdo fica no R2
CREATE TABLE IF NOT EXISTS assets (
  id      TEXT PRIMARY KEY,
  type    TEXT,
  size    INTEGER,
  owner   TEXT,
  created INTEGER
);

-- Conteúdo dos ficheiros quando não se usa o R2 (plano gratuito sem cartão): pedaços de ~1 MB
CREATE TABLE IF NOT EXISTS blob_parts (
  id   TEXT    NOT NULL,
  n    INTEGER NOT NULL,
  data BLOB    NOT NULL,
  PRIMARY KEY (id, n)
);

-- Contas da app (entrada com email e palavra-passe)
CREATE TABLE IF NOT EXISTS users (
  email       TEXT PRIMARY KEY,
  name        TEXT,
  role        TEXT NOT NULL,          -- owner (dono) | editor (adjunto) | viewer (só consulta)
  hash        TEXT NOT NULL,          -- PBKDF2-SHA256
  salt        TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 0,
  fails       INTEGER NOT NULL DEFAULT 0,
  lock_until  INTEGER NOT NULL DEFAULT 0,
  created     INTEGER,
  sv          INTEGER NOT NULL DEFAULT 0  -- versão das sessões: sobe para terminar a sessão em todos os aparelhos
);

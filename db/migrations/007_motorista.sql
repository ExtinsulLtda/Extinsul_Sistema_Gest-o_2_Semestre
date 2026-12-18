-- ============================================================================
-- 007_motorista.sql  —  SOMENTE ESTRUTURA ADITIVA (sem DROP/DELETE)
-- Suporte completo às Etapas 1, 2 e 3 da Tela do Motorista:
--   1) motorista_pedidos_estado: decisão (Iniciar/Esperar), rota ativa (máx 15),
--      status padrão/personalizado, coleta confirmada e nota de conclusão
--   2) motorista_status_personalizados: status criados pelo motorista
--   3) motorista_visitas_clientes: registro de presença/visitas (máx 10/cliente)
--   4) motorista_comprovantes: comprovantes unificados (OS, envio, reserva avulsa)
--   5) rotas_geocodificacao_cache / rotas_trajetos_cache: cache de mapa no servidor
--   6) motorista_notificacoes_estado / gerente_notificacoes_motorista(_lidas)
-- Seguro para repetir: tudo usa IF NOT EXISTS. Compatível com SQLite / Turso.
-- ============================================================================

CREATE TABLE IF NOT EXISTS motorista_status_personalizados (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  motorista_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome         TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 1 AND 40),
  cor          TEXT NOT NULL DEFAULT 'azul',
  criado_em    TEXT NOT NULL,
  UNIQUE (motorista_id, nome)
);

CREATE TABLE IF NOT EXISTS motorista_pedidos_estado (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  motorista_id            INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  origem                  TEXT NOT NULL CHECK (origem IN ('envio', 'os')),
  origem_id               INTEGER NOT NULL,
  decisao                 TEXT NOT NULL DEFAULT 'pendente' CHECK (decisao IN ('pendente', 'iniciado', 'esperando')),
  em_rota_ativa           INTEGER NOT NULL DEFAULT 0 CHECK (em_rota_ativa IN (0, 1)),
  ordem_rota              INTEGER,
  status_codigo           TEXT NOT NULL DEFAULT 'nao_iniciado',
  status_personalizado_id INTEGER REFERENCES motorista_status_personalizados(id) ON DELETE SET NULL,
  coleta_confirmada_em    TEXT,
  coleta_observacao       TEXT,
  nota_conclusao          TEXT,
  concluido_em            TEXT,
  historico_json          TEXT,
  atualizado_em           TEXT NOT NULL,
  UNIQUE (motorista_id, origem, origem_id)
);

CREATE INDEX IF NOT EXISTS idx_mot_ped_mot
  ON motorista_pedidos_estado(motorista_id, origem, origem_id);

CREATE TABLE IF NOT EXISTS motorista_visitas_clientes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id   INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  motorista_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  origem       TEXT CHECK (origem IN ('envio', 'os')),
  origem_id    INTEGER,
  data         TEXT NOT NULL,
  hora         TEXT NOT NULL,
  motivo       TEXT NOT NULL,
  observacao   TEXT,
  criado_em    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mot_visitas_cli
  ON motorista_visitas_clientes(cliente_id, id DESC);

CREATE TABLE IF NOT EXISTS motorista_comprovantes (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo_origem           TEXT NOT NULL CHECK (tipo_origem IN ('os', 'envio', 'reserva')),
  origem_id             INTEGER,
  cliente_id            INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  cliente_nome          TEXT NOT NULL,
  endereco_texto        TEXT,
  servico               TEXT NOT NULL,
  numero_pedido         TEXT,
  numero_reserva        TEXT,
  prazo_devolucao       TEXT,
  recebedor             TEXT NOT NULL,
  cpf                   TEXT,
  cnpj                  TEXT,
  documento             TEXT,
  observacao            TEXT,
  data                  TEXT NOT NULL,
  hora                  TEXT,
  motorista_id          INTEGER NOT NULL REFERENCES usuarios(id),
  enviado_gerente_em    TEXT,
  gerente_confirmado_em TEXT,
  gerente_confirmado_por INTEGER REFERENCES usuarios(id),
  criado_em             TEXT NOT NULL,
  atualizado_em         TEXT
);

CREATE INDEX IF NOT EXISTS idx_mot_comp_mot
  ON motorista_comprovantes(motorista_id, id DESC);

CREATE TABLE IF NOT EXISTS rotas_geocodificacao_cache (
  endereco_chave    TEXT PRIMARY KEY,
  endereco_original TEXT NOT NULL,
  lat               REAL NOT NULL,
  lon               REAL NOT NULL,
  aproximado        INTEGER NOT NULL DEFAULT 0,
  provedor          TEXT NOT NULL,
  atualizado_em     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rotas_trajetos_cache (
  chave          TEXT PRIMARY KEY,
  origem_lat     REAL NOT NULL,
  origem_lon     REAL NOT NULL,
  destino_lat    REAL NOT NULL,
  destino_lon    REAL NOT NULL,
  distancia_m    REAL NOT NULL,
  duracao_s      REAL NOT NULL,
  geometria_json TEXT NOT NULL,
  provedor       TEXT NOT NULL,
  atualizado_em  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS motorista_notificacoes_estado (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  chave      TEXT NOT NULL,
  visto_em   TEXT NOT NULL,
  PRIMARY KEY (usuario_id, chave)
);

CREATE TABLE IF NOT EXISTS gerente_notificacoes_motorista (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo           TEXT NOT NULL CHECK (tipo IN ('reserva_emprestimo', 'comprovante')),
  referencia_id  INTEGER NOT NULL,
  motorista_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  cliente_id     INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  titulo         TEXT NOT NULL,
  detalhes       TEXT,
  criado_em      TEXT NOT NULL,
  confirmado_em  TEXT,
  confirmado_por INTEGER REFERENCES usuarios(id)
);

CREATE INDEX IF NOT EXISTS idx_ger_noti_mot_criado
  ON gerente_notificacoes_motorista(id DESC);

CREATE TABLE IF NOT EXISTS gerente_notificacoes_motorista_lidas (
  notificacao_id INTEGER NOT NULL REFERENCES gerente_notificacoes_motorista(id) ON DELETE CASCADE,
  usuario_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  lida_em        TEXT NOT NULL,
  PRIMARY KEY (notificacao_id, usuario_id)
);

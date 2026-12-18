-- Preferências de acessibilidade por usuário (todos os perfis)
-- Migração aditiva e idempotente para Turso/libSQL e SQLite local.

CREATE TABLE IF NOT EXISTS usuario_acessibilidade (
  usuario_id       INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  tamanho_fonte    INTEGER NOT NULL DEFAULT 100 CHECK (tamanho_fonte IN (100, 110, 120, 130, 140, 150)),
  escala           INTEGER NOT NULL DEFAULT 100 CHECK (escala IN (90, 100, 110, 120)),
  tipo_fonte       TEXT NOT NULL DEFAULT 'padrao' CHECK (tipo_fonte IN ('padrao', 'legivel', 'mono')),
  leitor_tela      INTEGER NOT NULL DEFAULT 0 CHECK (leitor_tela IN (0, 1)),
  velocidade_voz   REAL NOT NULL DEFAULT 1,
  alto_contraste   INTEGER NOT NULL DEFAULT 0 CHECK (alto_contraste IN (0, 1)),
  vlibras_pos_json TEXT,
  atualizado_em    TEXT
);

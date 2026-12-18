// Migração idempotente: atualiza o banco existente (inclusive no Turso) sem perder dados.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { hashPin, garantirSegredo } = require('./auth');
const { hojeISO, agoraLocalISO, somaDias, adicionarMesesISO, subtrairMesesISO } = require('./util');

async function colunasEmLote(tabelas) {
  const rs = await db.batch(tabelas.map((t) => `PRAGMA table_info(${t})`), 'read');
  const mapa = {};
  tabelas.forEach((t, i) => {
    mapa[t] = new Set((rs[i]?.rows || []).map((x) => x.name));
  });
  return mapa;
}

const contagem = async (t) => Number((await db.execute(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n);

let statusPecas = { ok: true, erro: null };
const obterStatusPecas = () => ({ ...statusPecas });

async function migrarPecas(opcoes = {}) {
  try {
    const pecasSql = opcoes.pecasSql || fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '005_pecas.sql'), 'utf8');
    await db.execute('PRAGMA foreign_keys = ON');
    await db.executeMultiple(pecasSql);

    const cols = await colunasEmLote(['pecas_catalogo', 'pecas_lancamentos', 'pecas_travas_lancamentos']);
    const alters = [];
    if (!cols.pecas_catalogo.has('ativo')) alters.push('ALTER TABLE pecas_catalogo ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1');
    if (!cols.pecas_lancamentos.has('atualizado_por')) alters.push('ALTER TABLE pecas_lancamentos ADD COLUMN atualizado_por INTEGER REFERENCES usuarios(id)');
    if (!cols.pecas_lancamentos.has('atualizado_em')) alters.push('ALTER TABLE pecas_lancamentos ADD COLUMN atualizado_em TEXT');
    if (!cols.pecas_travas_lancamentos.has('atualizado_por')) alters.push('ALTER TABLE pecas_travas_lancamentos ADD COLUMN atualizado_por INTEGER REFERENCES usuarios(id)');
    if (!cols.pecas_travas_lancamentos.has('atualizado_em')) alters.push('ALTER TABLE pecas_travas_lancamentos ADD COLUMN atualizado_em TEXT');
    if (alters.length) await db.batch(alters, 'write');

    // Garante registro retroativo em pecas_notificacoes para lançamentos existentes sem duplicar
    await db.batch([
      `INSERT OR IGNORE INTO pecas_notificacoes(tipo, lancamento_id, criado_em)
       SELECT 'peca', id, criado_em FROM pecas_lancamentos`,
      `INSERT OR IGNORE INTO pecas_notificacoes(tipo, lancamento_id, criado_em)
       SELECT 'trava_cordao', id, criado_em FROM pecas_travas_lancamentos`,
    ], 'write');
    statusPecas = { ok: true, erro: null };
  } catch (e) {
    // Falha na migração de Peças nunca pode impedir o login ou as outras abas do sistema
    statusPecas = {
      ok: false,
      erro: 'O módulo Peças está temporariamente indisponível enquanto o banco é preparado. As demais abas continuam funcionando normalmente.',
    };
    console.error('[migrate:pecas] Falha isolada ao preparar tabelas do módulo Peças:', e && e.message ? e.message : e);
  }
}

async function normalizarDatasExtintores() {
  const rs = await db.execute(
    'SELECT id, codigo, status, data_ultima_vistoria, data_vencimento, proxima_vistoria FROM extintores ORDER BY id ASC'
  );
  if (!rs.rows.length) return [];

  const hoje = hojeISO();
  const agora = agoraLocalISO();
  const alterados = [];
  const stmts = [];

  for (const row of rs.rows) {
    const vencAtual = row.data_vencimento ? String(row.data_vencimento).slice(0, 10) : null;
    const proxAtual = row.proxima_vistoria ? String(row.proxima_vistoria).slice(0, 10) : null;
    const ultAtual = row.data_ultima_vistoria ? String(row.data_ultima_vistoria).slice(0, 10) : null;

    const vencAlvo = vencAtual
      || (ultAtual ? adicionarMesesISO(ultAtual, 12) : null)
      || proxAtual;
    const proxAlvo = vencAlvo ? subtrairMesesISO(vencAlvo, 1) : null;
    const statusAlvo = row.status === 'inativo'
      ? 'inativo'
      : (vencAlvo ? (vencAlvo < hoje ? 'em_atraso' : 'em_dia') : row.status);

    if (vencAlvo !== vencAtual || proxAlvo !== proxAtual || statusAlvo !== row.status) {
      const antes = {
        data_ultima_vistoria: ultAtual,
        data_vencimento: vencAtual,
        proxima_vistoria: proxAtual,
        status: row.status,
      };
      const depois = {
        data_ultima_vistoria: ultAtual,
        data_vencimento: vencAlvo,
        proxima_vistoria: proxAlvo,
        status: statusAlvo,
      };
      alterados.push({ id: Number(row.id), codigo: row.codigo, antes, depois });
      stmts.push({
        sql: 'UPDATE extintores SET data_vencimento = ?, proxima_vistoria = ?, status = ? WHERE id = ?',
        args: [vencAlvo, proxAlvo, statusAlvo, row.id],
      });
      stmts.push({
        sql: `INSERT INTO extintores_historico(
                extintor_id, usuario_id, usuario_nome, usuario_perfil, usuario_codigo,
                acao, criado_em, dados_anteriores_json, dados_novos_json
              ) VALUES (?, NULL, 'Sistema', 'sistema', NULL, 'normalizacao_datas', ?, ?, ?)`,
        args: [row.id, agora, JSON.stringify(antes), JSON.stringify(depois)],
      });
    }
  }

  if (stmts.length) {
    await db.batch(stmts, 'write');
  }
  return alterados;
}

async function migrar(opcoes = {}) {
  await db.execute('PRAGMA foreign_keys = ON');

  /* ----- tabelas base e auxiliares em lote ----- */
  await db.batch([
    `CREATE TABLE IF NOT EXISTS usuarios (
       id       INTEGER PRIMARY KEY AUTOINCREMENT,
       nome     TEXT NOT NULL,
       perfil   TEXT NOT NULL CHECK (perfil IN ('gerente','operador','motorista')),
       pin_hash TEXT NOT NULL,
       ativo    INTEGER NOT NULL DEFAULT 1
     )`,
    `CREATE TABLE IF NOT EXISTS clientes (
       id   INTEGER PRIMARY KEY AUTOINCREMENT,
       nome TEXT NOT NULL UNIQUE
     )`,
    `CREATE TABLE IF NOT EXISTS extintores (
       id               INTEGER PRIMARY KEY AUTOINCREMENT,
       codigo           TEXT NOT NULL UNIQUE,
       cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
       tipo             TEXT NOT NULL CHECK (tipo IN ('PQS','CO2','Água')),
       status           TEXT NOT NULL DEFAULT 'em_dia' CHECK (status IN ('em_dia','em_atraso','inativo')),
       proxima_vistoria TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS ordens_servico (
       id           INTEGER PRIMARY KEY AUTOINCREMENT,
       numero       TEXT NOT NULL UNIQUE,
       cliente_id   INTEGER NOT NULL REFERENCES clientes(id),
       tipo         TEXT NOT NULL CHECK (tipo IN ('Recarga','Manutenção','Vistoria')),
       status       TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','em_andamento','concluida')),
       data         TEXT NOT NULL,
       hora_inicio  TEXT,
       hora_fim     TEXT,
       motorista_id INTEGER REFERENCES usuarios(id),
       ordem_rota   INTEGER
     )`,
    `CREATE TABLE IF NOT EXISTS vistorias (
       id          INTEGER PRIMARY KEY AUTOINCREMENT,
       data        TEXT NOT NULL,
       extintor_id INTEGER NOT NULL REFERENCES extintores(id),
       operador_id INTEGER REFERENCES usuarios(id),
       resultado   TEXT NOT NULL CHECK (resultado IN ('conforme','nao_conforme')),
       observacao  TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS vencimentos (
       id         INTEGER PRIMARY KEY AUTOINCREMENT,
       cliente_id INTEGER NOT NULL REFERENCES clientes(id),
       tipo       TEXT NOT NULL,
       data       TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS veiculos (
       id           INTEGER PRIMARY KEY AUTOINCREMENT,
       placa        TEXT NOT NULL UNIQUE,
       modelo       TEXT NOT NULL,
       ano          INTEGER,
       km_atual     INTEGER NOT NULL DEFAULT 0,
       status       TEXT NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel','em_uso','manutencao')),
       motorista_id INTEGER REFERENCES usuarios(id)
     )`,
    `CREATE TABLE IF NOT EXISTS manutencoes (
       id          INTEGER PRIMARY KEY AUTOINCREMENT,
       data        TEXT NOT NULL,
       extintor_id INTEGER NOT NULL REFERENCES extintores(id),
       operador_id INTEGER REFERENCES usuarios(id),
       tipo        TEXT NOT NULL,
       descricao   TEXT,
       custo       REAL
     )`,
    `CREATE TABLE IF NOT EXISTS fotos (
       id          INTEGER PRIMARY KEY AUTOINCREMENT,
       data        TEXT NOT NULL,
       extintor_id INTEGER REFERENCES extintores(id),
       os_id       INTEGER REFERENCES ordens_servico(id),
       operador_id INTEGER REFERENCES usuarios(id),
       descricao   TEXT,
       imagem      TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS comprovantes (
       id           INTEGER PRIMARY KEY AUTOINCREMENT,
       os_id        INTEGER NOT NULL UNIQUE REFERENCES ordens_servico(id),
       motorista_id INTEGER REFERENCES usuarios(id),
       data         TEXT NOT NULL,
       hora         TEXT,
       recebedor    TEXT NOT NULL,
       documento    TEXT,
       observacao   TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS configuracoes (
       chave TEXT PRIMARY KEY,
       valor TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS os_extintores (
       os_id       INTEGER NOT NULL REFERENCES ordens_servico(id),
       extintor_id INTEGER NOT NULL REFERENCES extintores(id),
       PRIMARY KEY (os_id, extintor_id)
     )`,
    `CREATE TABLE IF NOT EXISTS extintores_novidades (
       id               INTEGER PRIMARY KEY AUTOINCREMENT,
       extintor_id      INTEGER NOT NULL UNIQUE REFERENCES extintores(id) ON DELETE CASCADE,
       operador_id      INTEGER REFERENCES usuarios(id),
       criado_em        TEXT NOT NULL,
       status_aprovacao TEXT NOT NULL DEFAULT 'pendente' CHECK (status_aprovacao IN ('pendente','aprovado','recusado')),
       aprovado_por     INTEGER REFERENCES usuarios(id),
       aprovado_em      TEXT,
       motorista_id     INTEGER REFERENCES usuarios(id),
       enviado_em       TEXT,
       observacao       TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS extintores_historico (
       id                     INTEGER PRIMARY KEY AUTOINCREMENT,
       extintor_id            INTEGER NOT NULL REFERENCES extintores(id) ON DELETE CASCADE,
       usuario_id             INTEGER REFERENCES usuarios(id),
       usuario_nome           TEXT,
       usuario_perfil         TEXT,
       usuario_codigo         TEXT,
       acao                   TEXT NOT NULL,
       criado_em              TEXT NOT NULL,
       dados_anteriores_json  TEXT,
       dados_novos_json       TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS calendario_anotacoes (
       id              INTEGER PRIMARY KEY AUTOINCREMENT,
       data            TEXT NOT NULL,
       titulo          TEXT,
       texto           TEXT NOT NULL,
       criado_por      INTEGER REFERENCES usuarios(id),
       criado_por_nome TEXT,
       criado_em       TEXT NOT NULL,
       atualizado_em   TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS extintores_envios_motorista (
       id               INTEGER PRIMARY KEY AUTOINCREMENT,
       extintor_id      INTEGER NOT NULL REFERENCES extintores(id) ON DELETE CASCADE,
       motorista_id     INTEGER NOT NULL REFERENCES usuarios(id),
       enviado_por_id   INTEGER REFERENCES usuarios(id),
       enviado_por_nome TEXT,
       enviado_em       TEXT NOT NULL,
       lida_em          TEXT,
       observacao       TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS extintores_alertas_vistos (
       usuario_id      INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
       ultimo_visto_em TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS reservas_codigos (
       id         INTEGER PRIMARY KEY AUTOINCREMENT,
       codigo     TEXT NOT NULL UNIQUE,
       descricao  TEXT,
       ativo      INTEGER NOT NULL DEFAULT 1,
       criado_em  TEXT NOT NULL,
       criado_por INTEGER REFERENCES usuarios(id)
     )`,
  ], 'write');

  // Módulos SQL externos aplicados em uma única execução múltipla (economiza sub-requisições no Workers)
  const estoqueSql = opcoes.estoqueSql || fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '002_estoque.sql'), 'utf8');
  const loginSql = opcoes.loginSql || fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '003_login_seguranca.sql'), 'utf8');
  const reservasSql = opcoes.reservasSql || fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '004_reservas.sql'), 'utf8');
  const acessibilidadeSql = opcoes.acessibilidadeSql || fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '006_acessibilidade.sql'), 'utf8');
  const motoristaSql = opcoes.motoristaSql || fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '007_motorista.sql'), 'utf8');
  await db.executeMultiple([estoqueSql, loginSql, reservasSql, acessibilidadeSql, motoristaSql].join('\n;\n'));

  /* ----- inspeção e adição de colunas faltantes em lote único ----- */
  const cols = await colunasEmLote([
    'usuarios', 'clientes', 'extintores', 'ordens_servico',
    'auth_tentativas', 'reservas_linhas', 'reservas_emprestimos',
    'motorista_status_personalizados', 'motorista_pedidos_estado',
    'motorista_visitas_clientes', 'motorista_comprovantes',
    'rotas_geocodificacao_cache', 'rotas_trajetos_cache',
    'gerente_notificacoes_motorista', 'usuario_acessibilidade',
  ]);
  const alters = [];
  const addSeFalta = (tabela, col, def) => {
    if (!cols[tabela].has(col)) {
      alters.push(`ALTER TABLE ${tabela} ADD COLUMN ${col} ${def}`);
      cols[tabela].add(col);
      return true;
    }
    return false;
  };

  addSeFalta('usuarios', 'pin_cifrado', 'TEXT');
  addSeFalta('usuarios', 'token_version', 'INTEGER NOT NULL DEFAULT 1');
  addSeFalta('usuarios', 'codigo_apelido', 'TEXT');
  addSeFalta('usuarios', 'disponivel', 'INTEGER NOT NULL DEFAULT 1');
  addSeFalta('usuarios', 'gerente_master', 'INTEGER NOT NULL DEFAULT 0');
  addSeFalta('usuarios', 'permissoes_json', 'TEXT');

  const novoTel = addSeFalta('clientes', 'telefone', 'TEXT');
  addSeFalta('clientes', 'email', 'TEXT');
  addSeFalta('clientes', 'endereco', 'TEXT');
  addSeFalta('clientes', 'cidade', 'TEXT');
  const novoEnd = addSeFalta('clientes', 'cep', 'TEXT');
  for (const c of ['numero', 'complemento', 'bairro', 'uf']) addSeFalta('clientes', c, 'TEXT');
  addSeFalta('clientes', 'situacao_motorista', "TEXT NOT NULL DEFAULT 'pendente'");
  addSeFalta('clientes', 'arquivado_motorista', 'INTEGER NOT NULL DEFAULT 0');

  const novoEndExt = addSeFalta('extintores', 'cep', 'TEXT');
  for (const c of ['endereco', 'numero', 'complemento', 'bairro', 'cidade', 'uf']) addSeFalta('extintores', c, 'TEXT');
  const novaCap = addSeFalta('extintores', 'capacidade', 'TEXT');
  addSeFalta('extintores', 'local', 'TEXT');
  addSeFalta('extintores', 'empresa_ultima_vistoria', 'TEXT');
  addSeFalta('extintores', 'data_ultima_vistoria', 'TEXT');
  addSeFalta('extintores', 'situacao_procedimento', 'TEXT');
  addSeFalta('extintores', 'criado_em', 'TEXT');
  addSeFalta('extintores', 'criado_por_id', 'INTEGER REFERENCES usuarios(id)');
  addSeFalta('extintores', 'criado_por_perfil', 'TEXT');
  addSeFalta('extintores', 'criado_por_nome', 'TEXT');
  addSeFalta('extintores', 'criado_por_codigo', 'TEXT');
  addSeFalta('extintores', 'data_vencimento', 'TEXT');
  addSeFalta('extintores', 'verificado_envio', 'INTEGER NOT NULL DEFAULT 0');
  addSeFalta('extintores', 'verificado_por_id', 'INTEGER REFERENCES usuarios(id)');
  addSeFalta('extintores', 'verificado_em', 'TEXT');
  addSeFalta('extintores', 'enviado_motorista_id', 'INTEGER REFERENCES usuarios(id)');
  addSeFalta('extintores', 'enviado_em', 'TEXT');
  addSeFalta('extintores', 'enviado_por_id', 'INTEGER REFERENCES usuarios(id)');

  addSeFalta('ordens_servico', 'descricao', 'TEXT');
  addSeFalta('ordens_servico', 'veiculo_id', 'INTEGER REFERENCES veiculos(id)');
  addSeFalta('auth_tentativas', 'bloqueado_em', 'INTEGER');
  addSeFalta('reservas_linhas', 'cliente_id', 'INTEGER REFERENCES clientes(id)');
  addSeFalta('reservas_linhas', 'codigo_reserva', 'TEXT');
  addSeFalta('reservas_linhas', 'motivo_texto', 'TEXT');
  addSeFalta('reservas_emprestimos', 'codigo_reserva', 'TEXT');
  addSeFalta('reservas_emprestimos', 'lote', 'TEXT');

  // Colunas aditivas das tabelas do Motorista (para bancos persistentes com versão prévia)
  addSeFalta('motorista_status_personalizados', 'cor', "TEXT NOT NULL DEFAULT 'azul'");
  addSeFalta('motorista_status_personalizados', 'criado_em', "TEXT NOT NULL DEFAULT ''");

  addSeFalta('motorista_pedidos_estado', 'decisao', "TEXT NOT NULL DEFAULT 'pendente'");
  addSeFalta('motorista_pedidos_estado', 'em_rota_ativa', 'INTEGER NOT NULL DEFAULT 0');
  addSeFalta('motorista_pedidos_estado', 'ordem_rota', 'INTEGER');
  addSeFalta('motorista_pedidos_estado', 'status_codigo', "TEXT NOT NULL DEFAULT 'nao_iniciado'");
  addSeFalta('motorista_pedidos_estado', 'status_personalizado_id', 'INTEGER REFERENCES motorista_status_personalizados(id) ON DELETE SET NULL');
  addSeFalta('motorista_pedidos_estado', 'coleta_confirmada_em', 'TEXT');
  addSeFalta('motorista_pedidos_estado', 'coleta_observacao', 'TEXT');
  addSeFalta('motorista_pedidos_estado', 'nota_conclusao', 'TEXT');
  addSeFalta('motorista_pedidos_estado', 'concluido_em', 'TEXT');
  addSeFalta('motorista_pedidos_estado', 'historico_json', 'TEXT');
  addSeFalta('motorista_pedidos_estado', 'atualizado_em', "TEXT NOT NULL DEFAULT ''");

  addSeFalta('motorista_visitas_clientes', 'origem', 'TEXT');
  addSeFalta('motorista_visitas_clientes', 'origem_id', 'INTEGER');

  for (const c of ['tipo_origem', 'cliente_nome', 'endereco_texto', 'servico', 'numero_pedido', 'numero_reserva', 'prazo_devolucao', 'recebedor', 'cpf', 'cnpj', 'documento', 'observacao', 'enviado_gerente_em', 'gerente_confirmado_em', 'atualizado_em']) {
    addSeFalta('motorista_comprovantes', c, 'TEXT');
  }
  addSeFalta('motorista_comprovantes', 'origem_id', 'INTEGER');
  addSeFalta('motorista_comprovantes', 'cliente_id', 'INTEGER REFERENCES clientes(id) ON DELETE SET NULL');
  addSeFalta('motorista_comprovantes', 'gerente_confirmado_por', 'INTEGER REFERENCES usuarios(id)');

  const geoLonAdicionada = addSeFalta('rotas_geocodificacao_cache', 'lon', 'REAL NOT NULL DEFAULT 0');
  addSeFalta('rotas_geocodificacao_cache', 'aproximado', 'INTEGER NOT NULL DEFAULT 0');
  addSeFalta('rotas_geocodificacao_cache', 'provedor', "TEXT NOT NULL DEFAULT 'osm'");
  addSeFalta('rotas_geocodificacao_cache', 'atualizado_em', "TEXT NOT NULL DEFAULT ''");

  const origLonAdicionada = addSeFalta('rotas_trajetos_cache', 'origem_lon', 'REAL NOT NULL DEFAULT 0');
  const destLonAdicionada = addSeFalta('rotas_trajetos_cache', 'destino_lon', 'REAL NOT NULL DEFAULT 0');
  addSeFalta('rotas_trajetos_cache', 'provedor', "TEXT NOT NULL DEFAULT 'osm'");
  addSeFalta('rotas_trajetos_cache', 'atualizado_em', "TEXT NOT NULL DEFAULT ''");

  addSeFalta('gerente_notificacoes_motorista', 'confirmado_em', 'TEXT');
  addSeFalta('gerente_notificacoes_motorista', 'confirmado_por', 'INTEGER REFERENCES usuarios(id)');

  addSeFalta('usuario_acessibilidade', 'tipo_fonte', "TEXT NOT NULL DEFAULT 'padrao'");
  addSeFalta('usuario_acessibilidade', 'velocidade_voz', 'REAL NOT NULL DEFAULT 1');
  addSeFalta('usuario_acessibilidade', 'vlibras_pos_json', 'TEXT');

  if (alters.length) await db.batch(alters, 'write');

  if (geoLonAdicionada && cols.rotas_geocodificacao_cache.has('lng')) {
    await db.execute('UPDATE rotas_geocodificacao_cache SET lon = COALESCE(lng, 0) WHERE lon = 0 AND lng IS NOT NULL');
  }
  if (origLonAdicionada && cols.rotas_trajetos_cache.has('origem_lng')) {
    await db.execute('UPDATE rotas_trajetos_cache SET origem_lon = COALESCE(origem_lng, 0) WHERE origem_lon = 0 AND origem_lng IS NOT NULL');
  }
  if (destLonAdicionada && cols.rotas_trajetos_cache.has('destino_lng')) {
    await db.execute('UPDATE rotas_trajetos_cache SET destino_lon = COALESCE(destino_lng, 0) WHERE destino_lon = 0 AND destino_lng IS NOT NULL');
  }

  /* ----- dados iniciais de novas colunas legadas ----- */
  if (novoTel) {
    const dados = [
      ['Empresa ABC', '(11) 3333-1001', 'contato@empresaabc.com.br', 'Av. Brasil, 1200', 'São Paulo'],
      ['Posto Central', '(11) 3333-1002', 'gerencia@postocentral.com.br', 'Rua das Flores, 45', 'São Paulo'],
      ['Condomínio Vista Bela', '(11) 3333-1003', 'sindico@vistabela.com.br', 'Rua Vista Bela, 300', 'Guarulhos'],
      ['Indústria XYZ', '(11) 3333-1004', 'seguranca@xyz.ind.br', 'Rod. Anhanguera km 20', 'Osasco'],
      ['Escola Municipal', '(11) 3333-1005', 'direcao@escolamunicipal.edu.br', 'Praça da Escola, 10', 'Barueri'],
      ['Hospital São Lucas', '(11) 3333-1006', 'engenharia@saolucas.org.br', 'Av. da Saúde, 800', 'São Paulo'],
    ];
    await db.batch(
      dados.map((d) => ({ sql: 'UPDATE clientes SET telefone=?, email=?, endereco=?, cidade=? WHERE nome=?', args: [d[1], d[2], d[3], d[4], d[0]] })),
      'write'
    );
  }
  if (novoEnd) await db.execute("UPDATE clientes SET uf = 'SP' WHERE endereco IS NOT NULL AND uf IS NULL");
  if (novoEndExt) {
    await db.execute(`UPDATE extintores SET cep='13015-000', endereco='Rua das Acácias', numero='77', bairro='Jardim Primavera', cidade='Campinas', uf='SP'
                      WHERE codigo='EXT-001'`);
  }
  if (novaCap) {
    await db.execute(`UPDATE extintores SET
      capacidade = CASE tipo WHEN 'PQS' THEN '6 kg' WHEN 'CO2' THEN '6 kg' ELSE '10 L' END,
      local = CASE (id % 5) WHEN 0 THEN 'Recepção' WHEN 1 THEN 'Corredor principal' WHEN 2 THEN 'Almoxarifado' WHEN 3 THEN 'Cozinha' ELSE 'Garagem' END`);
  }

  const padrao = {
    empresa_nome: 'Extinsul Extintores Ltda.', empresa_telefone: '', empresa_email: '',
    dias_alerta: '7', intervalo_vistoria_dias: '180', email_mensal_destinatario: '',
  };
  await db.batch([
    ...Object.entries(padrao).map(([k, v]) => ({ sql: 'INSERT OR IGNORE INTO configuracoes(chave, valor) VALUES (?, ?)', args: [k, v] })),
    'CREATE INDEX IF NOT EXISTS idx_manut_ext ON manutencoes(extintor_id)',
    'CREATE INDEX IF NOT EXISTS idx_fotos_data ON fotos(data)',
    'CREATE INDEX IF NOT EXISTS idx_fotos_ext ON fotos(extintor_id)',
    'CREATE INDEX IF NOT EXISTS idx_os_motorista ON ordens_servico(motorista_id, data)',
    'CREATE INDEX IF NOT EXISTS idx_ext_hist_ext ON extintores_historico(extintor_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_cal_anot_data ON calendario_anotacoes(data)',
    'CREATE INDEX IF NOT EXISTS idx_env_mot_mot ON extintores_envios_motorista(motorista_id, enviado_em)',
  ], 'write');

  // Expande CHECK de reservas_linhas apenas se a tabela legada ainda tiver o CHECK antigo ('E','V')
  const rsvDef = await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='reservas_linhas'");
  const sqlRsv = rsvDef.rows[0]?.sql || '';
  if (sqlRsv && /IN\s*\(\s*'E'\s*,\s*'V'\s*\)/i.test(sqlRsv)) {
    await db.execute('PRAGMA foreign_keys = OFF');
    try {
      await db.batch([
        `CREATE TABLE reservas_linhas_nova (
           id            INTEGER PRIMARY KEY AUTOINCREMENT,
           tabela_id     INTEGER NOT NULL REFERENCES reservas_tabelas(id) ON DELETE CASCADE,
           ordem         INTEGER NOT NULL CHECK (ordem BETWEEN 1 AND 100),
           numero        INTEGER NOT NULL CHECK (numero BETWEEN 0 AND 999999999),
           codigo_reserva TEXT,
           motivo        TEXT CHECK (motivo IN ('E', 'V', 'P', 'O')),
           motivo_texto  TEXT,
           movimentacao  TEXT CHECK (movimentacao IN ('Vai', 'Retornou')),
           cliente_id    INTEGER REFERENCES clientes(id),
           UNIQUE (tabela_id, numero),
           UNIQUE (tabela_id, ordem)
         )`,
        `INSERT INTO reservas_linhas_nova(id, tabela_id, ordem, numero, motivo, movimentacao, cliente_id)
         SELECT id, tabela_id, ordem, numero, motivo, movimentacao, cliente_id FROM reservas_linhas`,
        'DROP TABLE reservas_linhas',
        'ALTER TABLE reservas_linhas_nova RENAME TO reservas_linhas',
        'CREATE INDEX IF NOT EXISTS idx_reservas_linhas_tabela ON reservas_linhas(tabela_id, ordem)',
        'CREATE INDEX IF NOT EXISTS idx_reservas_linhas_cliente ON reservas_linhas(cliente_id)',
      ], 'write');
    } finally {
      await db.execute('PRAGMA foreign_keys = ON');
    }
  }

  // Expande CHECK de auth_tentativas para aceitar escopos 'dev' e 'global' mantendo registros existentes
  const tentDef = await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='auth_tentativas'");
  const sqlTent = tentDef.rows[0]?.sql || '';
  if (sqlTent && !/global/i.test(sqlTent)) {
    await db.execute('PRAGMA foreign_keys = OFF');
    try {
      await db.batch([
        `CREATE TABLE auth_tentativas_nova (
           chave_escopo        TEXT PRIMARY KEY,
           tipo_escopo         TEXT NOT NULL CHECK (tipo_escopo IN ('ip', 'dev', 'user', 'global')),
           usuario_id          INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
           falhas_consecutivas INTEGER NOT NULL DEFAULT 0 CHECK (falhas_consecutivas >= 0),
           nivel_bloqueio      INTEGER NOT NULL DEFAULT 0 CHECK (nivel_bloqueio IN (0, 1, 2)),
           bloqueado_em        INTEGER,
           bloqueado_ate       INTEGER,
           ultima_tentativa_em INTEGER NOT NULL,
           atualizado_em       INTEGER NOT NULL
         )`,
        `INSERT INTO auth_tentativas_nova(chave_escopo, tipo_escopo, usuario_id, falhas_consecutivas, nivel_bloqueio, bloqueado_em, bloqueado_ate, ultima_tentativa_em, atualizado_em)
         SELECT chave_escopo, tipo_escopo, usuario_id, falhas_consecutivas, nivel_bloqueio, bloqueado_em, bloqueado_ate, ultima_tentativa_em, atualizado_em FROM auth_tentativas`,
        'DROP TABLE auth_tentativas',
        'ALTER TABLE auth_tentativas_nova RENAME TO auth_tentativas',
        'CREATE INDEX IF NOT EXISTS idx_auth_tentativas_usuario ON auth_tentativas(usuario_id)',
        'CREATE INDEX IF NOT EXISTS idx_auth_tentativas_bloq ON auth_tentativas(bloqueado_ate)',
      ], 'write');
    } finally {
      await db.execute('PRAGMA foreign_keys = ON');
    }
  }

  // Converte eventual PIN legado em texto puro para hash scrypt e remove cópias reversíveis de PIN em repouso
  const usrHashes = await db.execute('SELECT id, pin_hash, pin_cifrado FROM usuarios');
  const stmtsPin = [];
  for (const row of usrHashes.rows) {
    const rawHash = String(row.pin_hash || '').trim();
    if (/^\d{4,12}$/.test(rawHash)) {
      stmtsPin.push({ sql: 'UPDATE usuarios SET pin_hash = ?, pin_cifrado = NULL WHERE id = ?', args: [hashPin(rawHash), row.id] });
    } else if (row.pin_cifrado !== null && row.pin_cifrado !== undefined) {
      stmtsPin.push({ sql: 'UPDATE usuarios SET pin_cifrado = NULL WHERE id = ?', args: [row.id] });
    }
  }
  if (stmtsPin.length) await db.batch(stmtsPin, 'write');

  // Garante segredo compartilhado para assinatura entre instâncias caso SESSION_SECRET não exista no ambiente
  await garantirSegredo();

  if ((await contagem('usuarios')) === 0) {
    await seedInicial();
  }

  // Garante que o primeiro gerente cadastrado seja Gerente Master caso nenhum Master exista ainda
  const masters = Number((await db.execute("SELECT COUNT(*) AS n FROM usuarios WHERE perfil = 'gerente' AND gerente_master = 1")).rows[0].n);
  if (masters === 0) {
    const primGer = await db.execute("SELECT id FROM usuarios WHERE perfil = 'gerente' ORDER BY id ASC LIMIT 1");
    if (primGer.rows[0]) {
      await db.execute({ sql: 'UPDATE usuarios SET gerente_master = 1 WHERE id = ?', args: [primGer.rows[0].id] });
    }
  }

  // Normaliza cadastros existentes para garantir proxima_vistoria = data_vencimento - 1 mês
  await normalizarDatasExtintores();

  // Migração de Peças é isolada ao final: erro nela não derruba login nem as demais abas
  await migrarPecas(opcoes);
}

async function seedInicial() {
  const usuarios = [
    ['Carlos Silva', 'gerente', '111111', 1],
    ['João Pereira', 'operador', '222222', 0],
    ['Roberto Almeida', 'motorista', '333333', 0],
  ];
  await db.batch(
    usuarios.map(([nome, perfil, pin, master]) => ({
      sql: 'INSERT INTO usuarios(nome, perfil, pin_hash, pin_cifrado, ativo, gerente_master, disponivel, token_version) VALUES (?,?,?,NULL,1,?,1,1)',
      args: [nome, perfil, hashPin(pin), master],
    })),
    'write'
  );

  const [motRs, opRs] = await db.batch([
    "SELECT id FROM usuarios WHERE perfil = 'motorista' ORDER BY id LIMIT 1",
    "SELECT id FROM usuarios WHERE perfil = 'operador' ORDER BY id LIMIT 1",
  ], 'read');
  const motId = motRs.rows[0]?.id || null;
  const opId = opRs.rows[0]?.id || null;

  const clientesDados = [
    ['Empresa ABC', '(11) 3333-1001', 'contato@empresaabc.com.br', 'Av. Brasil', '1200', 'Centro', 'São Paulo', 'SP'],
    ['Posto Central', '(11) 3333-1002', 'gerencia@postocentral.com.br', 'Rua das Flores', '45', 'Centro', 'São Paulo', 'SP'],
    ['Condomínio Vista Bela', '(11) 3333-1003', 'sindico@vistabela.com.br', 'Rua Vista Bela', '300', 'Vila Nova', 'Guarulhos', 'SP'],
    ['Indústria XYZ', '(11) 3333-1004', 'seguranca@xyz.ind.br', 'Rod. Anhanguera', 'km 20', 'Distrito Industrial', 'Osasco', 'SP'],
    ['Escola Municipal', '(11) 3333-1005', 'direcao@escolamunicipal.edu.br', 'Praça da Escola', '10', 'Centro', 'Barueri', 'SP'],
    ['Hospital São Lucas', '(11) 3333-1006', 'engenharia@saolucas.org.br', 'Av. da Saúde', '800', 'Saúde', 'São Paulo', 'SP'],
  ];
  const cid = {};
  const cliRs = await db.batch(
    clientesDados.map(([nome, tel, email, end, num, bairro, cidade, uf]) => ({
      sql: 'INSERT INTO clientes(nome, telefone, email, endereco, numero, bairro, cidade, uf) VALUES (?,?,?,?,?,?,?,?)',
      args: [nome, tel, email, end, num, bairro, cidade, uf],
    })),
    'write'
  );
  clientesDados.forEach(([nome], idx) => { cid[nome] = Number(cliRs[idx].lastInsertRowid); });

  const tipos = ['PQS', 'CO2', 'Água'];
  const locais = ['Recepção', 'Corredor principal', 'Almoxarifado', 'Cozinha', 'Garagem'];
  const extStmts = [];
  for (let n = 1; n <= 30; n++) {
    const cli = clientesDados[n % clientesDados.length][0];
    const tp = tipos[n % tipos.length];
    const atrasado = n % 6 === 2;
    const status = atrasado ? 'em_atraso' : 'em_dia';
    const venc = atrasado ? somaDias(-(n % 20) - 1) : (n <= 10 ? somaDias((n % 7) + 1) : somaDias(30 + (n % 90)));
    const prox = subtrairMesesISO(venc, 1);
    const ult = subtrairMesesISO(venc, 12);
    const cap = tp === 'Água' ? '10 L' : '6 kg';
    const loc = locais[n % locais.length];
    if (n === 1) {
      const v1 = somaDias(3);
      extStmts.push({
        sql: `INSERT INTO extintores(codigo, cliente_id, tipo, status, capacidade, local, data_ultima_vistoria, data_vencimento, proxima_vistoria, cep, endereco, numero, bairro, cidade, uf)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: ['EXT-001', cid['Empresa ABC'], 'PQS', 'em_dia', '6 kg', 'Recepção', subtrairMesesISO(v1, 12), v1, subtrairMesesISO(v1, 1), '13015-000', 'Rua das Acácias', '77', 'Jardim Primavera', 'Campinas', 'SP'],
      });
    } else {
      extStmts.push({
        sql: 'INSERT INTO extintores(codigo, cliente_id, tipo, status, capacidade, local, data_ultima_vistoria, data_vencimento, proxima_vistoria) VALUES (?,?,?,?,?,?,?,?,?)',
        args: [`EXT-${String(n).padStart(3, '0')}`, cid[cli], tp, status, cap, loc, ult, venc, prox],
      });
    }
  }
  await db.batch(extStmts, 'write');

  if ((await contagem('veiculos')) === 0) {
    await db.batch([
      { sql: 'INSERT INTO veiculos(placa, modelo, ano, km_atual, status, motorista_id) VALUES (?,?,?,?,?,?)', args: ['ABC-1D23', 'Fiat Strada', 2022, 41200, 'em_uso', motId] },
      { sql: 'INSERT INTO veiculos(placa, modelo, ano, km_atual, status, motorista_id) VALUES (?,?,?,?,?,?)', args: ['DEF-4G56', 'Renault Master', 2020, 87650, 'disponivel', null] },
      { sql: 'INSERT INTO veiculos(placa, modelo, ano, km_atual, status, motorista_id) VALUES (?,?,?,?,?,?)', args: ['GHI-7J89', 'VW Delivery 9.170', 2019, 132400, 'manutencao', null] },
    ], 'write');
  }
  const veicId = (await db.execute('SELECT id FROM veiculos ORDER BY id LIMIT 1')).rows[0]?.id || null;

  const ordens = [
    ['OS-0048', 'Empresa ABC', 'Recarga', 'em_andamento', 0, '08:00', '09:00', 1],
    ['OS-0047', 'Posto Central', 'Manutenção', 'pendente', -1, '09:30', '10:30', 2],
    ['OS-0046', 'Condomínio Vista Bela', 'Vistoria', 'concluida', -2, '11:00', '12:00', 3],
    ['OS-0045', 'Indústria XYZ', 'Recarga', 'concluida', -4, '13:30', '15:00', 4],
    ['OS-0044', 'Escola Municipal', 'Manutenção', 'pendente', -6, '15:30', '16:30', 5],
  ];
  await db.batch(
    ordens.map(([num, cli, tp, st, off, hi, hf, ordem]) => ({
      sql: 'INSERT INTO ordens_servico(numero, cliente_id, tipo, status, data, hora_inicio, hora_fim, motorista_id, ordem_rota, veiculo_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      args: [num, cid[cli], tp, st, somaDias(off), hi, hf, motId, ordem, veicId],
    })),
    'write'
  );

  const vist = [
    [0, 'EXT-012', 'conforme', null],
    [-1, 'EXT-009', 'conforme', null],
    [-2, 'EXT-014', 'nao_conforme', 'Pressão abaixo do indicado'],
    [-3, 'EXT-017', 'conforme', null],
    [-4, 'EXT-006', 'conforme', null],
  ];
  const extCodRs = await db.execute("SELECT id, codigo FROM extintores WHERE codigo IN ('EXT-012','EXT-009','EXT-014','EXT-017','EXT-006')");
  const extIdMap = new Map(extCodRs.rows.map((x) => [x.codigo, x.id]));
  const vistStmts = vist
    .filter(([, cod]) => extIdMap.has(cod))
    .map(([off, cod, res, obs]) => ({
      sql: 'INSERT INTO vistorias(data, extintor_id, operador_id, resultado, observacao) VALUES (?,?,?,?,?)',
      args: [somaDias(off), extIdMap.get(cod), opId, res, obs],
    }));
  if (vistStmts.length) await db.batch(vistStmts, 'write');
}

module.exports = { migrar, migrarPecas, obterStatusPecas, normalizarDatasExtintores };

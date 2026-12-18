// Autenticação em duas etapas (PIN + confirmação do nome), cookie HttpOnly assinado, revogação real e bloqueio progressivo persistido
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const U = require('./util');
const { HttpErro, wrap, normalizarPermissoes } = U;

// Lido sob demanda (no Cloudflare Workers os secrets só existem depois que o Worker inicia)
let segredoAleatorio = null;
let segredoPersistido = null;
function segredo() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (segredoPersistido) return segredoPersistido;
  if (!segredoAleatorio) {
    segredoAleatorio = crypto.randomBytes(32).toString('hex');
    console.warn('[aviso] SESSION_SECRET não definido: configure SESSION_SECRET no ambiente externo.');
  }
  return segredoAleatorio;
}

// Quando SESSION_SECRET não foi definido externamente, persiste uma chave compartilhada no banco
// para evitar perda de desafio/sessão entre múltiplas instâncias ou Workers isolados.
async function garantirSegredo() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (segredoPersistido) return segredoPersistido;
  try {
    const r = await db.execute({ sql: "SELECT valor FROM configuracoes WHERE chave = 'auth_segredo_interno'", args: [] });
    if (r.rows[0]?.valor) {
      segredoPersistido = String(r.rows[0].valor);
      return segredoPersistido;
    }
    const novo = crypto.randomBytes(32).toString('hex');
    await db.execute({ sql: "INSERT OR IGNORE INTO configuracoes(chave, valor) VALUES ('auth_segredo_interno', ?)", args: [novo] });
    const r2 = await db.execute({ sql: "SELECT valor FROM configuracoes WHERE chave = 'auth_segredo_interno'", args: [] });
    segredoPersistido = String(r2.rows[0]?.valor || novo);
    return segredoPersistido;
  } catch {
    return segredo();
  }
}

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;   // 8 horas (sessão completa)
const DESAFIO_TTL_MS = 5 * 60 * 1000;      // 5 minutos (etapa intermediária)
const DISP_TTL_SEG = 30 * 24 * 60 * 60;    // 30 dias para marcador HMAC de dispositivo

const COOKIE_SESSAO = 'extinsul_token';
const COOKIE_DISP = 'extinsul_dev';

const MAX_FALHAS = 3;
const MAX_FALHAS_GLOBAL = 15;
const BLOQUEIO_1_MS = 2 * 60 * 1000;       // 1º bloqueio: 2 minutos
const BLOQUEIO_2_MS = 5 * 60 * 1000;       // 2º bloqueio: 5 minutos
const DECAIMENTO_MS = 60 * 60 * 1000;      // 1 hora sem falhas reinicia o nível progressivo
const MSG_BLOQUEIO = 'Você atingiu o limite de tentativas de acesso. Aguarde o tempo indicado antes de tentar novamente.';

const PIN_LOGIN_REGEX = /^\d{4,12}$/;
const PIN_NOVO_REGEX = /^\d{6,12}$/;
const PIN_REGEX = PIN_NOVO_REGEX;

/* ---------- Cookies HttpOnly seguros ---------- */
function lerCookies(req) {
  const out = {};
  const raw = req && req.headers && req.headers.cookie;
  if (!raw) return out;
  String(raw).split(';').forEach((par) => {
    const idx = par.indexOf('=');
    if (idx <= 0) return;
    const nome = par.slice(0, idx).trim();
    const val = par.slice(idx + 1).trim();
    if (!nome) return;
    try { out[nome] = decodeURIComponent(val); } catch { out[nome] = val; }
  });
  return out;
}

function ehRequisicaoHttps(req) {
  if (!req) return false;
  if (req.secure) return true;
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  const orig = String((req.headers && (req.headers.origin || req.headers.referer)) || '').toLowerCase();
  return orig.startsWith('https://');
}

function anexarSetCookie(res, cookieStr) {
  const atual = res.getHeader('Set-Cookie');
  if (!atual) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(atual)) {
    res.setHeader('Set-Cookie', [...atual, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [atual, cookieStr]);
  }
}

function atributosCookieSeguros(req, { maxAgeSeg = null } = {}) {
  const partes = ['Path=/', 'HttpOnly'];
  if (maxAgeSeg !== null && Number.isFinite(maxAgeSeg)) {
    partes.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeg))}`);
  }
  if (ehRequisicaoHttps(req)) {
    partes.push('Secure', 'SameSite=None');
  } else {
    partes.push('SameSite=Lax');
  }
  return partes.join('; ');
}

function definirCookieSessao(req, res, token, lembrar = false) {
  const attrs = atributosCookieSeguros(req, {
    maxAgeSeg: lembrar ? Math.floor(TOKEN_TTL_MS / 1000) : null,
  });
  anexarSetCookie(res, `${COOKIE_SESSAO}=${encodeURIComponent(token)}; ${attrs}`);
}

function limparCookieSessao(req, res) {
  const attrs = atributosCookieSeguros(req, { maxAgeSeg: 0 });
  anexarSetCookie(res, `${COOKIE_SESSAO}=; ${attrs}`);
}

/* ---------- PIN ---------- */
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pin), salt, 64, { N: 16384, r: 8, p: 1 });
  return salt.toString('hex') + ':' + h.toString('hex');
}

function verificaPin(pin, armazenado) {
  try {
    const raw = String(armazenado || '').trim();
    const pinStr = String(pin ?? '');
    if (!raw || !pinStr) return false;

    // Formato 1: scrypt (<saltHex>:<hashHex>)
    if (raw.includes(':')) {
      const partes = raw.split(':');
      if (partes.length !== 2) return false;
      const saltHex = partes[0].trim();
      const hashHex = partes[1].trim();
      if (!saltHex || !hashHex || !/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;
      const calc = crypto.scryptSync(pinStr, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
      const esperado = Buffer.from(hashHex, 'hex');
      return calc.length === esperado.length && crypto.timingSafeEqual(calc, esperado);
    }

    // Formato 2: PBKDF2-SHA256 (pbkdf2$<iter>$<saltHex>$<hashHex>, usado no Worker/WebCrypto)
    if (raw.startsWith('pbkdf2$')) {
      const partes = raw.split('$');
      if (partes.length !== 4) return false;
      const iter = Number(partes[1]);
      const saltHex = partes[2].trim();
      const hashHex = partes[3].trim();
      if (!Number.isInteger(iter) || iter < 1000 || iter > 1000000) return false;
      if (!saltHex || !hashHex || saltHex.length % 2 !== 0 || hashHex.length % 2 !== 0) return false;
      if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;
      const esperado = Buffer.from(hashHex, 'hex');
      const calc = crypto.pbkdf2Sync(pinStr, Buffer.from(saltHex, 'hex'), iter, esperado.length, 'sha256');
      return calc.length === esperado.length && crypto.timingSafeEqual(calc, esperado);
    }

    // Formato 3: legado em texto puro (convertido para hash no primeiro uso/migração)
    if (PIN_LOGIN_REGEX.test(raw) && PIN_LOGIN_REGEX.test(pinStr)) {
      const a = Buffer.from(pinStr, 'utf8');
      const b = Buffer.from(raw, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }

    return false;
  } catch {
    return false;
  }
}

// O login identifica o usuário pelo PIN; por isso ele precisa ser único.
async function pinEmUso(pin, ignorarId = null) {
  const r = await db.execute('SELECT id, pin_hash FROM usuarios');
  return r.rows.some((u) => Number(u.id) !== Number(ignorarId) && verificaPin(pin, u.pin_hash));
}

/* ---------- confirmação de nome (1º nome ou nome completo, sem diferenciar maiúsculas) ---------- */
function normalizarNome(txt) {
  return String(txt || '')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
function nomeConfere(informado, cadastrado) {
  const inf = normalizarNome(informado);
  const cad = normalizarNome(cadastrado);
  if (!inf || !cad) return false;
  const primeiro = cad.split(' ')[0];
  return inf === cad || inf === primeiro;
}

/* ---------- token ---------- */
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function assina(payload) {
  const corpo = b64(payload);
  const sig = crypto.createHmac('sha256', segredo()).update(corpo).digest('base64url');
  return corpo + '.' + sig;
}
function le(token) {
  const [corpo, sig] = String(token || '').split('.');
  if (!corpo || !sig) return null;
  const esp = crypto.createHmac('sha256', segredo()).update(corpo).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(esp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(corpo, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

function obterOuCriarDispositivo(req, res) {
  const cookies = lerCookies(req);
  const existente = cookies[COOKIE_DISP];
  if (existente) {
    const payload = le(existente);
    if (payload && payload.tipo === 'dev' && typeof payload.did === 'string' && payload.did.length >= 12) {
      return payload.did;
    }
  }
  const did = crypto.randomUUID();
  const tokDev = assina({
    tipo: 'dev',
    did,
    exp: Date.now() + DISP_TTL_SEG * 1000,
  });
  const attrs = atributosCookieSeguros(req, { maxAgeSeg: DISP_TTL_SEG });
  anexarSetCookie(res, `${COOKIE_DISP}=${encodeURIComponent(tokDev)}; ${attrs}`);
  return did;
}

async function montarUsuarioSessao(row, id) {
  let recebeAlertasPecas = null;
  if (row.perfil === 'gerente') {
    try {
      const pr = await db.execute({ sql: 'SELECT recebe_alertas FROM pecas_preferencias_usuario WHERE usuario_id = ?', args: [id] });
      if (pr.rows[0]) recebeAlertasPecas = Boolean(Number(pr.rows[0].recebe_alertas));
    } catch {
      recebeAlertasPecas = null;
    }
  }
  const gerente_master = row.perfil === 'gerente' && Number(row.gerente_master || 0) === 1;
  return {
    id: Number(id),
    nome: row.nome,
    perfil: row.perfil,
    codigo_apelido: row.codigo_apelido || null,
    disponivel: row.disponivel === undefined || row.disponivel === null ? true : Number(row.disponivel) === 1,
    gerente_master,
    permissoes: normalizarPermissoes(row.permissoes_json, {
      perfil: row.perfil,
      gerente_master,
      recebeAlertasPecas,
    }),
  };
}

async function revogarJti(jti, expiraEm) {
  if (!jti) return;
  await garantirTabelaTentativas();
  const agora = Date.now();
  await db.execute({
    sql: 'INSERT OR IGNORE INTO auth_tokens_revogados(jti, expira_em, revogado_em) VALUES (?, ?, ?)',
    args: [String(jti), Number(expiraEm || agora + TOKEN_TTL_MS), agora],
  });
  await db.execute({ sql: 'DELETE FROM auth_tokens_revogados WHERE expira_em < ?', args: [agora] }).catch(() => {});
}

// Middleware: exige sessão completa válida em cookie HttpOnly e verifica revogação + versão de sessão
function exige(...perfis) {
  return async (req, res, next) => {
    await garantirSegredo();
    const cookies = lerCookies(req);
    const token = cookies[COOKIE_SESSAO] || '';
    const u = le(token);
    if (!u || u.tipo !== 'sessao' || !u.jti) {
      return res.status(401).json({ erro: 'Sessão inválida ou expirada.' });
    }
    try {
      await garantirTabelaTentativas();
      const [revRs, r] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM auth_tokens_revogados WHERE jti = ?', args: [String(u.jti)] }),
        db.execute({
          sql: 'SELECT nome, perfil, ativo, codigo_apelido, disponivel, gerente_master, permissoes_json, COALESCE(token_version, 1) AS token_version FROM usuarios WHERE id = ?',
          args: [u.id],
        }),
      ]);
      if (revRs.rows.length) {
        return res.status(401).json({ erro: 'Sessão encerrada. Faça login novamente.' });
      }
      const x = r.rows[0];
      if (!x || !x.ativo) return res.status(401).json({ erro: 'Usuário inativo.' });
      if (Number(x.token_version || 1) !== Number(u.tv || 1)) {
        return res.status(401).json({ erro: 'Sessão encerrada. Faça login novamente.' });
      }
      req.user = await montarUsuarioSessao(x, u.id);
      req.authPayload = u;
      if (perfis.length && !perfis.includes(x.perfil)) return res.status(403).json({ erro: 'Sem permissão.' });
      next();
    } catch (e) {
      console.error(e);
      res.status(500).json({ erro: 'Erro ao validar a sessão.' });
    }
  };
}

function exigePermissao(chave, mensagem = 'Você não possui permissão para realizar esta ação.') {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ erro: 'Sessão inválida ou expirada.' });
    if (req.user.perfil !== 'gerente') return res.status(403).json({ erro: 'Sem permissão.' });
    if (!req.user.permissoes || req.user.permissoes[chave] !== true) {
      return res.status(403).json({ erro: mensagem });
    }
    next();
  };
}

function exigeMaster() {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ erro: 'Sessão inválida ou expirada.' });
    if (req.user.perfil !== 'gerente' || !req.user.gerente_master) {
      return res.status(403).json({ erro: 'Somente o Gerente Master pode configurar permissões.' });
    }
    next();
  };
}

/* ---------- controle persistido de tentativas e bloqueio progressivo ---------- */
function obterIp(req) {
  // No Cloudflare Workers, cf-connecting-ip é injetado pela borda confiável; fora dele, usa somente o endereço do socket TCP (nunca cabeçalhos forjáveis X-Forwarded-For).
  if (db.ehWorkers() && req.headers['cf-connecting-ip']) {
    return String(req.headers['cf-connecting-ip']).trim();
  }
  return String(req.socket?.remoteAddress || req.ip || 'desconhecido').trim();
}
const chaveIp = (ip) => `ip:${ip}`;
const chaveDev = (did) => `dev:${did}`;
const chaveUser = (id) => `user:${Number(id)}`;
const CHAVE_GLOBAL = 'global:login';

let tabelaGarantida = false;
async function garantirTabelaTentativas() {
  if (tabelaGarantida) return;
  await db.batch([
    `CREATE TABLE IF NOT EXISTS auth_tentativas (
      chave_escopo        TEXT PRIMARY KEY,
      tipo_escopo         TEXT NOT NULL CHECK (tipo_escopo IN ('ip','dev','user','global')),
      usuario_id          INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
      falhas_consecutivas INTEGER NOT NULL DEFAULT 0 CHECK (falhas_consecutivas >= 0),
      nivel_bloqueio      INTEGER NOT NULL DEFAULT 0 CHECK (nivel_bloqueio IN (0, 1, 2)),
      bloqueado_em        INTEGER,
      bloqueado_ate       INTEGER,
      ultima_tentativa_em INTEGER NOT NULL,
      atualizado_em       INTEGER NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_auth_tentativas_usuario ON auth_tentativas(usuario_id)',
    'CREATE INDEX IF NOT EXISTS idx_auth_tentativas_bloq ON auth_tentativas(bloqueado_ate)',
    `CREATE TABLE IF NOT EXISTS auth_logs (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      etapa          TEXT NOT NULL CHECK (etapa IN ('pin','nome')),
      resultado      TEXT NOT NULL CHECK (resultado IN ('sucesso','falha','bloqueado')),
      motivo_tecnico TEXT NOT NULL,
      origem         TEXT,
      criado_em      TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    'CREATE INDEX IF NOT EXISTS idx_auth_logs_usuario ON auth_logs(usuario_id, criado_em)',
    'CREATE INDEX IF NOT EXISTS idx_auth_logs_criado ON auth_logs(criado_em)',
    `CREATE TABLE IF NOT EXISTS auth_tokens_revogados (
      jti         TEXT PRIMARY KEY,
      expira_em   INTEGER NOT NULL,
      revogado_em INTEGER NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_auth_tokens_rev_exp ON auth_tokens_revogados(expira_em)',
  ], 'write');
  const cols = await db.execute('PRAGMA table_info(auth_tentativas)');
  if (!cols.rows.some((c) => c.name === 'bloqueado_em')) {
    await db.execute('ALTER TABLE auth_tentativas ADD COLUMN bloqueado_em INTEGER');
  }
  tabelaGarantida = true;
}

async function registrarLog({ usuarioId = null, etapa, resultado, motivo, origem = null }) {
  try {
    await garantirTabelaTentativas();
    await db.execute({
      sql: 'INSERT INTO auth_logs(usuario_id, etapa, resultado, motivo_tecnico, origem) VALUES (?, ?, ?, ?, ?)',
      args: [usuarioId != null ? Number(usuarioId) : null, etapa, resultado, motivo, origem ? String(origem).slice(0, 120) : null],
    });
  } catch (e) {
    console.error('[auth_logs] Falha ao registrar log:', e.message);
  }
}

async function lerEstado(chave, agora = Date.now()) {
  await garantirTabelaTentativas();
  const r = await db.execute({
    sql: 'SELECT falhas_consecutivas, nivel_bloqueio, bloqueado_em, bloqueado_ate, ultima_tentativa_em FROM auth_tentativas WHERE chave_escopo = ?',
    args: [chave],
  });
  const row = r.rows[0];
  if (!row) return { falhas: 0, nivel: 0, bloqueadoEm: null, bloqueadoAte: null, bloqueado: false, restanteSeg: 0 };

  const bloqueadoEm = row.bloqueado_em ? Number(row.bloqueado_em) : null;
  const bloqueadoAte = row.bloqueado_ate ? Number(row.bloqueado_ate) : null;
  let nivel = Number(row.nivel_bloqueio) || 0;
  let falhas = Number(row.falhas_consecutivas) || 0;

  if (bloqueadoAte && bloqueadoAte > agora) {
    return {
      falhas,
      nivel,
      bloqueadoEm,
      bloqueadoAte,
      bloqueado: true,
      restanteSeg: Math.max(1, Math.ceil((bloqueadoAte - agora) / 1000)),
    };
  }

  const refTempo = bloqueadoAte || Number(row.ultima_tentativa_em) || agora;
  if (agora - refTempo >= DECAIMENTO_MS) {
    nivel = 0;
    falhas = 0;
  }

  return { falhas, nivel, bloqueadoEm: null, bloqueadoAte: null, bloqueado: false, restanteSeg: 0 };
}

async function registrarFalha(chave, tipoEscopo, usuarioId = null, agora = Date.now(), limiteFalhas = MAX_FALHAS) {
  const atual = await lerEstado(chave, agora);
  if (atual.bloqueado) return atual;

  const novasFalhas = atual.falhas + 1;
  if (novasFalhas >= limiteFalhas) {
    const novoNivel = atual.nivel >= 1 ? 2 : 1;
    const duracao = novoNivel === 1 ? BLOQUEIO_1_MS : BLOQUEIO_2_MS;
    const bloqueadoAte = agora + duracao;
    await db.execute({
      sql: `INSERT INTO auth_tentativas(chave_escopo, tipo_escopo, usuario_id, falhas_consecutivas, nivel_bloqueio, bloqueado_em, bloqueado_ate, ultima_tentativa_em, atualizado_em)
            VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)
            ON CONFLICT(chave_escopo) DO UPDATE SET
              usuario_id = COALESCE(excluded.usuario_id, auth_tentativas.usuario_id),
              falhas_consecutivas = 0,
              nivel_bloqueio = excluded.nivel_bloqueio,
              bloqueado_em = excluded.bloqueado_em,
              bloqueado_ate = excluded.bloqueado_ate,
              ultima_tentativa_em = excluded.ultima_tentativa_em,
              atualizado_em = excluded.atualizado_em`,
      args: [chave, tipoEscopo, usuarioId, novoNivel, agora, bloqueadoAte, agora, agora],
    });
    return {
      falhas: 0,
      nivel: novoNivel,
      bloqueadoEm: agora,
      bloqueadoAte,
      bloqueado: true,
      restanteSeg: Math.ceil(duracao / 1000),
    };
  }

  await db.execute({
    sql: `INSERT INTO auth_tentativas(chave_escopo, tipo_escopo, usuario_id, falhas_consecutivas, nivel_bloqueio, bloqueado_em, bloqueado_ate, ultima_tentativa_em, atualizado_em)
          VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)
          ON CONFLICT(chave_escopo) DO UPDATE SET
            usuario_id = COALESCE(excluded.usuario_id, auth_tentativas.usuario_id),
            falhas_consecutivas = excluded.falhas_consecutivas,
            nivel_bloqueio = excluded.nivel_bloqueio,
            bloqueado_em = NULL,
            bloqueado_ate = NULL,
            ultima_tentativa_em = excluded.ultima_tentativa_em,
            atualizado_em = excluded.atualizado_em`,
    args: [chave, tipoEscopo, usuarioId, novasFalhas, atual.nivel, agora, agora],
  });
  return { falhas: novasFalhas, nivel: atual.nivel, bloqueadoEm: null, bloqueadoAte: null, bloqueado: false, restanteSeg: 0 };
}

async function limparTentativas(chaves) {
  await garantirTabelaTentativas();
  for (const ch of chaves) {
    if (!ch) continue;
    await db.execute({ sql: 'DELETE FROM auth_tentativas WHERE chave_escopo = ?', args: [ch] });
  }
}

function responderBloqueio(res, estado) {
  return res.status(429).json({
    erro: MSG_BLOQUEIO,
    bloqueado: true,
    restante_seg: estado.restanteSeg,
    nivel: estado.nivel,
    bloqueado_ate: estado.bloqueadoAte,
  });
}

function maiorBloqueio(...estados) {
  let vencedor = { bloqueado: false, restanteSeg: 0, nivel: 0, bloqueadoAte: null };
  for (const e of estados) {
    if (!e || !e.bloqueado) continue;
    if (!vencedor.bloqueado || e.restanteSeg > vencedor.restanteSeg) {
      vencedor = e;
    }
  }
  return vencedor;
}

async function registrarFalhaEscopos({ ip, devId, usuarioId = null, agora = Date.now() }) {
  const kIp = chaveIp(ip);
  const kDev = devId ? chaveDev(devId) : null;
  const tarefas = [
    registrarFalha(kIp, 'ip', usuarioId, agora, MAX_FALHAS),
    registrarFalha(CHAVE_GLOBAL, 'global', null, agora, MAX_FALHAS_GLOBAL),
  ];
  if (kDev) tarefas.push(registrarFalha(kDev, 'dev', usuarioId, agora, MAX_FALHAS));
  if (usuarioId != null) tarefas.push(registrarFalha(chaveUser(usuarioId), 'user', Number(usuarioId), agora, MAX_FALHAS));
  const resps = await Promise.all(tarefas);
  return maiorBloqueio(...resps);
}

async function verificarBloqueioAtivo({ ip, devId, usuarioId = null }) {
  const leituras = [
    lerEstado(chaveIp(ip)),
    lerEstado(CHAVE_GLOBAL),
  ];
  if (devId) leituras.push(lerEstado(chaveDev(devId)));
  if (usuarioId != null) leituras.push(lerEstado(chaveUser(usuarioId)));
  const resps = await Promise.all(leituras);
  return maiorBloqueio(...resps);
}

/* ---------- rotas ---------- */
const router = express.Router();

// Consulta o status de bloqueio persistido para o contexto do cliente atual
router.get('/login/status', wrap(async (req, res) => {
  await garantirSegredo();
  const devId = obterOuCriarDispositivo(req, res);
  const est = await verificarBloqueioAtivo({ ip: obterIp(req), devId });
  res.json({
    bloqueado: est.bloqueado,
    restante_seg: est.restanteSeg,
    nivel: est.nivel,
    bloqueado_ate: est.bloqueadoAte,
  });
}));

// Etapa 1: validação do PIN (não emite sessão final; retorna token de desafio da Etapa 2)
router.post('/login', wrap(async (req, res) => {
  await garantirSegredo();
  const ip = obterIp(req);
  const devId = obterOuCriarDispositivo(req, res);
  const est = await verificarBloqueioAtivo({ ip, devId });
  if (est.bloqueado) {
    await registrarLog({ etapa: 'pin', resultado: 'bloqueado', motivo: 'bloqueio_ativo', origem: ip });
    return responderBloqueio(res, est);
  }

  const pin = String((req.body && req.body.pin) || '').trim();
  if (!pin) throw new HttpErro(400, 'Informe seu PIN.');

  if (!PIN_LOGIN_REGEX.test(pin)) {
    const bloq = await registrarFalhaEscopos({ ip, devId });
    await registrarLog({
      etapa: 'pin',
      resultado: bloq.bloqueado ? 'bloqueado' : 'falha',
      motivo: bloq.bloqueado ? 'limite_tentativas_pin' : 'pin_formato_invalido',
      origem: ip,
    });
    if (bloq.bloqueado) return responderBloqueio(res, bloq);
    throw new HttpErro(401, 'PIN ou acesso inválido.');
  }

  const r = await db.execute('SELECT id, nome, perfil, ativo, pin_hash FROM usuarios');
  const u = r.rows.find((x) => verificaPin(pin, x.pin_hash));

  if (!u || !u.ativo) {
    const bloq = await registrarFalhaEscopos({ ip, devId, usuarioId: u ? u.id : null });
    await registrarLog({
      usuarioId: u ? u.id : null,
      etapa: 'pin',
      resultado: bloq.bloqueado ? 'bloqueado' : 'falha',
      motivo: bloq.bloqueado ? 'limite_tentativas_pin' : (u ? 'conta_inativa' : 'pin_invalido'),
      origem: ip,
    });
    if (bloq.bloqueado) return responderBloqueio(res, bloq);
    throw new HttpErro(401, 'PIN ou acesso inválido.');
  }

  const estUser = await lerEstado(chaveUser(u.id));
  if (estUser.bloqueado) {
    await registrarLog({ usuarioId: u.id, etapa: 'pin', resultado: 'bloqueado', motivo: 'bloqueio_usuario_ativo', origem: ip });
    return responderBloqueio(res, estUser);
  }

  // Converte eventual PIN legado em texto puro para hash scrypt
  if (PIN_LOGIN_REGEX.test(String(u.pin_hash || '').trim())) {
    await db.execute({ sql: 'UPDATE usuarios SET pin_hash = ?, pin_cifrado = NULL WHERE id = ?', args: [hashPin(pin), u.id] }).catch(() => {});
  }

  await registrarLog({ usuarioId: u.id, etapa: 'pin', resultado: 'sucesso', motivo: 'pin_ok_aguardando_nome', origem: ip });

  const desafio_token = assina({
    id: Number(u.id),
    tipo: 'desafio',
    exp: Date.now() + DESAFIO_TTL_MS,
  });

  res.json({ etapa: 2, desafio_token });
}));

// Etapa 2: confirmação do primeiro nome ou nome completo vinculado ao usuário da Etapa 1
router.post('/login/confirmar-nome', wrap(async (req, res) => {
  await garantirSegredo();
  const ip = obterIp(req);
  const devId = obterOuCriarDispositivo(req, res);
  const est = await verificarBloqueioAtivo({ ip, devId });
  if (est.bloqueado) {
    await registrarLog({ etapa: 'nome', resultado: 'bloqueado', motivo: 'bloqueio_ativo', origem: ip });
    return responderBloqueio(res, est);
  }

  const b = req.body || {};
  const desafio = le(b.desafio_token);
  if (!desafio || desafio.tipo !== 'desafio') {
    await registrarLog({ etapa: 'nome', resultado: 'falha', motivo: 'desafio_expirado', origem: ip });
    return res.status(401).json({
      erro: 'Sua validação inicial expirou. Informe seu PIN novamente.',
      desafio_expirado: true,
    });
  }

  const kUser = chaveUser(desafio.id);
  const estUser = await lerEstado(kUser);
  if (estUser.bloqueado) {
    await registrarLog({ usuarioId: desafio.id, etapa: 'nome', resultado: 'bloqueado', motivo: 'bloqueio_usuario_ativo', origem: ip });
    return responderBloqueio(res, estUser);
  }

  const nomeInformado = String(b.nome || '').trim();
  if (!nomeInformado) throw new HttpErro(400, 'Informe seu primeiro nome ou nome completo para confirmar.');

  const r = await db.execute({
    sql: 'SELECT id, nome, perfil, ativo, codigo_apelido, disponivel, gerente_master, permissoes_json, COALESCE(token_version, 1) AS token_version FROM usuarios WHERE id = ?',
    args: [desafio.id],
  });
  const u = r.rows[0];
  if (!u || !u.ativo) {
    await registrarLog({ usuarioId: desafio.id, etapa: 'nome', resultado: 'falha', motivo: 'conta_indisponivel', origem: ip });
    return res.status(401).json({
      erro: 'Acesso indisponível. Informe seu PIN novamente.',
      desafio_expirado: true,
    });
  }

  if (!nomeConfere(nomeInformado, u.nome)) {
    const bloq = await registrarFalhaEscopos({ ip, devId, usuarioId: u.id });
    await registrarLog({
      usuarioId: u.id,
      etapa: 'nome',
      resultado: bloq.bloqueado ? 'bloqueado' : 'falha',
      motivo: bloq.bloqueado ? 'limite_tentativas_nome' : 'nome_divergente',
      origem: ip,
    });
    if (bloq.bloqueado) return responderBloqueio(res, bloq);
    throw new HttpErro(401, 'Nome não confere com o cadastro deste acesso.');
  }

  await limparTentativas([chaveIp(ip), chaveDev(devId), kUser]);
  await registrarLog({ usuarioId: u.id, etapa: 'nome', resultado: 'sucesso', motivo: 'login_concluido', origem: ip });

  const token = assina({
    id: Number(u.id),
    tipo: 'sessao',
    jti: crypto.randomUUID(),
    tv: Number(u.token_version || 1),
    exp: Date.now() + TOKEN_TTL_MS,
  });
  definirCookieSessao(req, res, token, Boolean(b.lembrar));

  const [usuario, cfg, acessRs] = await Promise.all([
    montarUsuarioSessao(u, u.id),
    U.getConfig().catch(() => ({ ...U.CONFIG_PADRAO })),
    db.execute({
      sql: 'SELECT usuario_id, tamanho_fonte, escala, tipo_fonte, leitor_tela, velocidade_voz, alto_contraste, vlibras_pos_json, atualizado_em FROM usuario_acessibilidade WHERE usuario_id = ?',
      args: [u.id],
    }).catch(() => ({ rows: [] })),
  ]);
  res.json({
    usuario,
    empresa_nome: cfg.empresa_nome || 'Extinsul Extintores Ltda.',
    acessibilidade: U.formatarAcessibilidade(acessRs.rows[0], u.id),
  });
}));

// Encerramento real da sessão no servidor (revoga JTI + limpa cookie HttpOnly)
router.post('/logout', wrap(async (req, res) => {
  await garantirSegredo();
  const cookies = lerCookies(req);
  const token = cookies[COOKIE_SESSAO] || '';
  const payload = le(token);
  if (payload && payload.tipo === 'sessao' && payload.jti) {
    await revogarJti(payload.jti, payload.exp).catch(() => {});
  }
  limparCookieSessao(req, res);
  res.json({ ok: true });
}));

// Dados do usuário logado (usado pelas páginas para validar a sessão em cookie HttpOnly)
router.get('/eu', exige(), wrap(async (req, res) => {
  const cfg = await U.getConfig().catch(() => ({ ...U.CONFIG_PADRAO }));
  res.json({ usuario: req.user, empresa_nome: cfg.empresa_nome || 'Extinsul Extintores Ltda.' });
}));

// Acessibilidade por usuário (todos os perfis autenticados: Gerente, Operador e Motorista)
const COLS_ACESS = 'usuario_id, tamanho_fonte, escala, tipo_fonte, leitor_tela, velocidade_voz, alto_contraste, vlibras_pos_json, atualizado_em';

async function obterAcessibilidade(req, res) {
  const rs = await db.execute({
    sql: `SELECT ${COLS_ACESS} FROM usuario_acessibilidade WHERE usuario_id = ?`,
    args: [req.user.id],
  });
  res.json(U.formatarAcessibilidade(rs.rows[0], req.user.id));
}

async function salvarAcessibilidade(req, res) {
  const pref = U.validaAcessibilidade(req.body || {});
  const agora = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO usuario_acessibilidade (usuario_id, tamanho_fonte, escala, tipo_fonte, leitor_tela, velocidade_voz, alto_contraste, vlibras_pos_json, atualizado_em)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(usuario_id) DO UPDATE SET
            tamanho_fonte = excluded.tamanho_fonte,
            escala = excluded.escala,
            tipo_fonte = excluded.tipo_fonte,
            leitor_tela = excluded.leitor_tela,
            velocidade_voz = excluded.velocidade_voz,
            alto_contraste = excluded.alto_contraste,
            vlibras_pos_json = excluded.vlibras_pos_json,
            atualizado_em = excluded.atualizado_em`,
    args: [
      req.user.id,
      pref.tamanho_fonte,
      pref.escala,
      pref.tipo_fonte,
      pref.leitor_tela,
      pref.velocidade_voz,
      pref.alto_contraste,
      pref.vlibras_pos_json,
      agora,
    ],
  });
  const rs = await db.execute({
    sql: `SELECT ${COLS_ACESS} FROM usuario_acessibilidade WHERE usuario_id = ?`,
    args: [req.user.id],
  });
  res.json({ ok: true, preferencias: U.formatarAcessibilidade(rs.rows[0], req.user.id) });
}

router.get('/acessibilidade', exige(), wrap(obterAcessibilidade));
router.put('/acessibilidade', exige(), wrap(salvarAcessibilidade));

// Troca do próprio PIN: exige 6 a 12 números, invalida sessões anteriores via token_version e renova o cookie atual
router.put('/eu/pin', exige(), wrap(async (req, res) => {
  await garantirSegredo();
  const { atual, novo } = req.body || {};
  const novoPin = String(novo || '');
  if (!PIN_NOVO_REGEX.test(novoPin)) throw new HttpErro(400, 'O novo PIN deve ter de 6 a 12 números.');
  const r = await db.execute({ sql: 'SELECT pin_hash, COALESCE(token_version, 1) AS token_version FROM usuarios WHERE id = ?', args: [req.user.id] });
  if (!verificaPin(String(atual || ''), r.rows[0].pin_hash)) throw new HttpErro(400, 'PIN atual incorreto.');
  if (await pinEmUso(novoPin, req.user.id)) throw new HttpErro(409, 'Esse PIN já está em uso. Escolha outro.');
  const novaVersao = Number(r.rows[0].token_version || 1) + 1;
  await db.execute({
    sql: 'UPDATE usuarios SET pin_hash = ?, pin_cifrado = NULL, token_version = ? WHERE id = ?',
    args: [hashPin(novoPin), novaVersao, req.user.id],
  });
  if (req.authPayload && req.authPayload.jti) {
    await revogarJti(req.authPayload.jti, req.authPayload.exp).catch(() => {});
  }
  const novoToken = assina({
    id: Number(req.user.id),
    tipo: 'sessao',
    jti: crypto.randomUUID(),
    tv: novaVersao,
    exp: Date.now() + TOKEN_TTL_MS,
  });
  definirCookieSessao(req, res, novoToken, false);
  res.json({ ok: true });
}));

module.exports = {
  router,
  exige,
  exigePermissao,
  exigeMaster,
  garantirSegredo,
  obterAcessibilidade,
  salvarAcessibilidade,
  montarUsuarioSessao,
  hashPin,
  verificaPin,
  pinEmUso,
  PIN_REGEX,
  PIN_NOVO_REGEX,
  PIN_LOGIN_REGEX,
  nomeConfere,
  normalizarNome,
  COOKIE_SESSAO,
};

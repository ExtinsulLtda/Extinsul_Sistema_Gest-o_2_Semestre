// Utilidades compartilhadas pelas APIs
const db = require('./db');

class HttpErro extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

const TZ = 'America/Sao_Paulo';
const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const agoraLocalISO = () => {
  const d = new Date();
  const dataSP = d.toLocaleDateString('en-CA', { timeZone: TZ });
  const horaSP = d.toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false });
  return `${dataSP}T${horaSP}`;
};
function somaDias(n, base) {
  const d = new Date((base || hojeISO()) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function subtrairMesesISO(iso, meses = 1) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return null;
  const ano = Number(m[1]), mes = Number(m[2]), dia = Number(m[3]);
  const total = ano * 12 + (mes - 1) - meses;
  const novoAno = Math.floor(total / 12);
  const novoMesZero = ((total % 12) + 12) % 12;
  const ultimoDia = new Date(Date.UTC(novoAno, novoMesZero + 1, 0)).getUTCDate();
  const novoDia = Math.min(dia, ultimoDia);
  return `${String(novoAno).padStart(4, '0')}-${String(novoMesZero + 1).padStart(2, '0')}-${String(novoDia).padStart(2, '0')}`;
}
function adicionarMesesISO(iso, meses = 12) {
  return subtrairMesesISO(iso, -meses);
}

const PERMISSOES_CHAVES = Object.freeze([
  'mod_extintores',
  'mod_pecas',
  'cadastrar_extintor',
  'editar_extintor',
  'excluir_registros',
  'editar_clientes',
  'editar_funcionarios',
  'ver_exportar_relatorios',
  'enviar_motorista',
  'configurar_email',
]);

function todasPermissoes(valor = true) {
  const out = {};
  PERMISSOES_CHAVES.forEach((k) => { out[k] = Boolean(valor); });
  return out;
}

function normalizarPermissoes(raw, { perfil = 'gerente', gerente_master = 0, recebeAlertasPecas = null } = {}) {
  if (perfil !== 'gerente') return todasPermissoes(false);
  const ehMaster = Number(gerente_master) === 1 || gerente_master === true;
  let obj = null;
  if (typeof raw === 'string' && raw.trim()) {
    try { obj = JSON.parse(raw); } catch { obj = null; }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw;
  }
  const base = todasPermissoes(ehMaster && !obj);
  if (obj) {
    PERMISSOES_CHAVES.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(obj, k)) {
        base[k] = obj[k] === true || obj[k] === 1 || obj[k] === '1' || obj[k] === 'true';
      }
    });
  } else if (!ehMaster && recebeAlertasPecas !== null && recebeAlertasPecas !== undefined) {
    base.mod_pecas = Boolean(recebeAlertasPecas);
  }
  if (ehMaster) {
    base.editar_funcionarios = true;
  }
  return base;
}

const linhas = (r) => r.rows.map((x) => ({ ...x }));

// Envolve handlers async: trata erros e responde JSON
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    if (e instanceof HttpErro) return res.status(e.status).json({ erro: e.message });
    console.error(e);
    res.status(500).json({ erro: 'Erro interno ao acessar o banco de dados.' });
  });

/* ---------- validação ---------- */
function texto(v, { nome = 'Campo', max = 200, obrig = false } = {}) {
  const s = v == null ? '' : String(v).trim();
  if (!s) { if (obrig) throw new HttpErro(400, `${nome} é obrigatório.`); return null; }
  if (s.length > max) throw new HttpErro(400, `${nome} deve ter no máximo ${max} caracteres.`);
  return s;
}
function inteiro(v, { nome = 'Campo', obrig = false, min = -Infinity, max = Infinity } = {}) {
  if (v === null || v === undefined || v === '') {
    if (obrig) throw new HttpErro(400, `${nome} é obrigatório.`);
    return null;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpErro(400, `${nome} inválido.`);
  return n;
}
function decimal(v, { nome = 'Campo', obrig = false, min = 0, max = 1e9 } = {}) {
  if (v === null || v === undefined || v === '') {
    if (obrig) throw new HttpErro(400, `${nome} é obrigatório.`);
    return null;
  }
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpErro(400, `${nome} inválido.`);
  return n;
}
function data(v, { nome = 'Data', obrig = false } = {}) {
  const s = texto(v, { nome, obrig, max: 10 });
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new HttpErro(400, `${nome} inválida.`);
  return s;
}
function hora(v, { nome = 'Horário', obrig = false } = {}) {
  const s = texto(v, { nome, obrig, max: 5 });
  if (!s) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new HttpErro(400, `${nome} inválido.`);
  return s;
}
function opcao(v, lista, { nome = 'Campo', obrig = true, padrao = null } = {}) {
  if (v === null || v === undefined || v === '') {
    if (padrao !== null) return padrao;
    if (obrig) throw new HttpErro(400, `${nome} é obrigatório.`);
    return null;
  }
  if (!lista.includes(v)) throw new HttpErro(400, `${nome} inválido.`);
  return v;
}

/* ---------- paginação ---------- */
function paginacao(req, limitePadrao = 15) {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || limitePadrao));
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  return { page, limit, offset: (page - 1) * limit };
}
const resposta = (itens, total, p) => ({ itens, total, page: p.page, paginas: Math.max(1, Math.ceil(total / p.limit)) });

/* ---------- configurações ---------- */
const CONFIG_PADRAO = {
  empresa_nome: 'Extinsul Extintores Ltda.',
  empresa_telefone: '',
  empresa_email: '',
  dias_alerta: '7',
  intervalo_vistoria_dias: '180',
  email_mensal_destinatario: '',
};
async function getConfig() {
  const r = await db.execute('SELECT chave, valor FROM configuracoes');
  const cfg = { ...CONFIG_PADRAO };
  r.rows.forEach((x) => { cfg[x.chave] = x.valor; });
  return cfg;
}

// Extintor com vistoria vencida passa a "em atraso"
async function atualizaAtrasos() {
  await db.execute({
    sql: "UPDATE extintores SET status='em_atraso' WHERE status='em_dia' AND COALESCE(data_vencimento, proxima_vistoria) IS NOT NULL AND COALESCE(data_vencimento, proxima_vistoria) < ?",
    args: [hojeISO()],
  });
}

/* ---------- endereço ---------- */
// Valida/normaliza os campos de endereço de um corpo de requisição
function endereco(b) {
  let cep = texto(b.cep, { nome: 'CEP', max: 9 });
  if (cep) {
    const d = cep.replace(/\D/g, '');
    if (d.length !== 8) throw new HttpErro(400, 'CEP inválido (use 8 números).');
    cep = d.slice(0, 5) + '-' + d.slice(5);
  }
  const uf = texto(b.uf, { nome: 'UF', max: 2 });
  if (uf && !/^[A-Za-z]{2}$/.test(uf)) throw new HttpErro(400, 'UF inválida.');
  return {
    cep,
    endereco: texto(b.endereco, { nome: 'Logradouro', max: 150 }),
    numero: texto(b.numero, { nome: 'Número', max: 15 }),
    complemento: texto(b.complemento, { nome: 'Complemento', max: 60 }),
    bairro: texto(b.bairro, { nome: 'Bairro', max: 60 }),
    cidade: texto(b.cidade, { nome: 'Cidade', max: 60 }),
    uf: uf ? uf.toUpperCase() : null,
  };
}
// (serve para exibir e para buscar no mapa)
function enderecoTexto(o) {
  if (!o || !o.endereco) return '';
  const a = [[o.endereco, o.numero].filter(Boolean).join(', '), o.bairro].filter(Boolean).join(' - ');
  const b = [o.cidade, o.uf].filter(Boolean).join(' - ');
  return [a, b, o.cep].filter(Boolean).join(', ');
}
// Colunas do endereço do cliente, com prefixo c_, para juntar ao extintor/OS
const COLS_END_CLIENTE = 'c.cep AS c_cep, c.endereco AS c_endereco, c.numero AS c_numero, c.complemento AS c_complemento, c.bairro AS c_bairro, c.cidade AS c_cidade, c.uf AS c_uf';
const doCliente = (r) => (r && typeof r === 'object'
  ? { cep: r.c_cep, endereco: r.c_endereco, numero: r.c_numero, bairro: r.c_bairro, cidade: r.c_cidade, uf: r.c_uf }
  : {});
const limpaPrefixo = (r) => {
  if (!r || typeof r !== 'object') return r;
  Object.keys(r).forEach((k) => { if (k.startsWith('c_')) delete r[k]; });
  return r;
};
// Endereço efetivo do extintor: o próprio, ou (se não tiver) o fixo do cliente
function enderecoExtintor(r) {
  if (!r || typeof r !== 'object') return { endereco_proprio: false, endereco_texto: '' };
  const proprio = !!r.endereco;
  r.endereco_proprio = proprio;
  r.endereco_texto = enderecoTexto(proprio ? r : doCliente(r));
  return limpaPrefixo(r);
}

const like = (s) => `%${String(s).trim()}%`;

/* ---------- acessibilidade compartilhada (todos os perfis) ---------- */
const FONTES_ACESS = [100, 110, 120, 130, 140, 150];
const ESCALAS_ACESS = [90, 100, 110, 120];
const TIPOS_FONTE_ACESS = ['padrao', 'legivel', 'mono'];
const VELOCIDADES_VOZ_ACESS = [0.75, 1, 1.25, 1.5, 1.75, 2];

function lerBoolAcess(v, nome) {
  if (v === undefined || v === null || v === '') return 0;
  if (v === true || v === 1 || v === '1' || v === 'true') return 1;
  if (v === false || v === 0 || v === '0' || v === 'false') return 0;
  throw new HttpErro(400, `${nome} inválido.`);
}

function normalizarVlibrasPos(raw, lancar = false) {
  if (raw === undefined || raw === null || raw === '') return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch {
      if (lancar) throw new HttpErro(400, 'Posição do VLibras inválida.');
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    if (lancar) throw new HttpErro(400, 'Posição do VLibras inválida.');
    return null;
  }
  const x = Number(obj.x_pct);
  const y = Number(obj.y_pct);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) {
    if (lancar) throw new HttpErro(400, 'Posição do VLibras fora dos limites da tela.');
    return null;
  }
  return {
    x_pct: Math.round(x * 100) / 100,
    y_pct: Math.round(y * 100) / 100,
  };
}

function validaAcessibilidade(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    throw new HttpErro(400, 'Dados de acessibilidade inválidos.');
  }
  const fonteRaw = b.tamanho_fonte === undefined || b.tamanho_fonte === null || b.tamanho_fonte === '' ? 100 : Number(b.tamanho_fonte);
  if (!Number.isInteger(fonteRaw) || !FONTES_ACESS.includes(fonteRaw)) {
    throw new HttpErro(400, 'Tamanho da fonte inválido (use 100, 110, 120, 130, 140 ou 150).');
  }
  const escalaRaw = b.escala === undefined || b.escala === null || b.escala === '' ? 100 : Number(b.escala);
  if (!Number.isInteger(escalaRaw) || !ESCALAS_ACESS.includes(escalaRaw)) {
    throw new HttpErro(400, 'Espaçamento inválido (use 90, 100, 110 ou 120).');
  }
  const tipoRaw = b.tipo_fonte === undefined || b.tipo_fonte === null || b.tipo_fonte === '' ? 'padrao' : String(b.tipo_fonte).trim();
  if (!TIPOS_FONTE_ACESS.includes(tipoRaw)) {
    throw new HttpErro(400, 'Tipo de fonte inválido (use padrao, legivel ou mono).');
  }
  const velRaw = b.velocidade_voz === undefined || b.velocidade_voz === null || b.velocidade_voz === '' ? 1 : Number(b.velocidade_voz);
  if (!Number.isFinite(velRaw) || !VELOCIDADES_VOZ_ACESS.includes(velRaw)) {
    throw new HttpErro(400, 'Velocidade da voz inválida (use 0.75, 1, 1.25, 1.5, 1.75 ou 2).');
  }
  const vlibrasPos = normalizarVlibrasPos(b.vlibras_pos, true);
  return {
    tamanho_fonte: fonteRaw,
    escala: escalaRaw,
    tipo_fonte: tipoRaw,
    leitor_tela: lerBoolAcess(b.leitor_tela, 'Modo leitor de tela'),
    velocidade_voz: velRaw,
    alto_contraste: lerBoolAcess(b.alto_contraste, 'Modo alto contraste'),
    vlibras_pos_json: vlibrasPos ? JSON.stringify(vlibrasPos) : null,
    vlibras_pos: vlibrasPos,
  };
}

function formatarAcessibilidade(row, usuarioId) {
  if (!row) {
    return {
      usuario_id: usuarioId,
      tamanho_fonte: 100,
      escala: 100,
      tipo_fonte: 'padrao',
      leitor_tela: false,
      velocidade_voz: 1,
      alto_contraste: false,
      vlibras_pos: null,
      atualizado_em: null,
    };
  }
  const fonte = Number(row.tamanho_fonte || 100);
  const escala = Number(row.escala || 100);
  const tipo = String(row.tipo_fonte || 'padrao');
  const vel = Number(row.velocidade_voz || 1);
  return {
    usuario_id: Number(row.usuario_id || usuarioId),
    tamanho_fonte: FONTES_ACESS.includes(fonte) ? fonte : 100,
    escala: ESCALAS_ACESS.includes(escala) ? escala : 100,
    tipo_fonte: TIPOS_FONTE_ACESS.includes(tipo) ? tipo : 'padrao',
    leitor_tela: Boolean(Number(row.leitor_tela)),
    velocidade_voz: VELOCIDADES_VOZ_ACESS.includes(vel) ? vel : 1,
    alto_contraste: Boolean(Number(row.alto_contraste)),
    vlibras_pos: normalizarVlibrasPos(row.vlibras_pos_json, false),
    atualizado_em: row.atualizado_em || null,
  };
}

module.exports = {
  HttpErro, wrap, hojeISO, agoraLocalISO, somaDias, subtrairMesesISO, adicionarMesesISO,
  PERMISSOES_CHAVES, todasPermissoes, normalizarPermissoes,
  linhas, texto, inteiro, decimal, data, hora, opcao,
  endereco, enderecoTexto, enderecoExtintor, COLS_END_CLIENTE, doCliente, limpaPrefixo,
  paginacao, resposta, getConfig, CONFIG_PADRAO, atualizaAtrasos, like,
  validaAcessibilidade, formatarAcessibilidade,
};

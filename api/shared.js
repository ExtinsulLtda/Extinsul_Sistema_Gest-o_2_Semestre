// Consultas usadas por mais de um perfil (listagens e detalhes)
const db = require('./db');
const U = require('./util');
const { HttpErro, linhas, inteiro, texto, paginacao, resposta, like, atualizaAtrasos, enderecoTexto, enderecoExtintor, COLS_END_CLIENTE } = U;

const PROCEDIMENTOS_EXT = ['Recarga', 'Teste hidrostático', 'Manutenção', 'Garantia', 'Outros'];

function calcularSituacaoPrazo(status, proximaVistoria, hoje, limiteAlerta) {
  if (status === 'inativo') return 'inativo';
  if (status === 'em_atraso' || (proximaVistoria && proximaVistoria < hoje)) return 'vencida';
  if (proximaVistoria && proximaVistoria >= hoje && proximaVistoria <= limiteAlerta) return 'proximo';
  return 'em_dia';
}

async function listarExtintores(req, res) {
  await atualizaAtrasos();
  const p = paginacao(req);
  const onde = [], args = [];
  const { q, status, tipo, meses, incluir_vencidos, vencidos } = req.query;
  const hoje = U.hojeISO();
  if (q) { onde.push('(e.codigo LIKE ? OR c.nome LIKE ? OR e.local LIKE ? OR e.empresa_ultima_vistoria LIKE ?)'); args.push(like(q), like(q), like(q), like(q)); }
  if (status) { onde.push('e.status = ?'); args.push(status); }
  if (tipo) { onde.push('e.tipo = ?'); args.push(tipo); }
  if (req.query.cliente_id !== undefined && req.query.cliente_id !== '') {
    onde.push('e.cliente_id = ?');
    args.push(inteiro(req.query.cliente_id, { nome: 'Cliente', min: 1 }));
  }

  const listaMeses = String(meses || '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => /^\d{4}-\d{2}$/.test(m));
  const querVencidos = incluir_vencidos === '1' || incluir_vencidos === 'true' || vencidos === '1' || vencidos === 'true';

  if (listaMeses.length && querVencidos) {
    const ph = listaMeses.map(() => '?').join(',');
    onde.push(`(substr(COALESCE(e.data_vencimento, ''), 1, 7) IN (${ph}) OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (${ph}) OR (e.status != 'inativo' AND (e.status = 'em_atraso' OR COALESCE(e.data_vencimento, e.proxima_vistoria) < ?)))`);
    args.push(...listaMeses, ...listaMeses, hoje);
  } else if (listaMeses.length) {
    const ph = listaMeses.map(() => '?').join(',');
    onde.push(`(substr(COALESCE(e.data_vencimento, ''), 1, 7) IN (${ph}) OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (${ph}))`);
    args.push(...listaMeses, ...listaMeses);
  } else if (vencidos === '1' || vencidos === 'true') {
    onde.push("(e.status != 'inativo' AND (e.status = 'em_atraso' OR COALESCE(e.data_vencimento, e.proxima_vistoria) < ?))");
    args.push(hoje);
  }

  const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
  const base = `FROM extintores e JOIN clientes c ON c.id = e.cliente_id LEFT JOIN usuarios um ON um.id = e.enviado_motorista_id ${W}`;
  const cfg = await U.getConfig();
  const diasAlerta = Math.max(1, Number(cfg.dias_alerta || 7));
  const limiteAlerta = U.somaDias(diasAlerta, hoje);
  const [tot, r] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n ${base}`, args }),
    db.execute({
      sql: `SELECT e.id, e.codigo, e.tipo, e.status, e.capacidade, e.local, e.proxima_vistoria,
              COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
              e.empresa_ultima_vistoria, e.data_ultima_vistoria, e.situacao_procedimento,
              e.criado_em, e.criado_por_nome, e.criado_por_perfil, e.criado_por_codigo,
              e.verificado_envio, e.verificado_em, e.enviado_motorista_id, e.enviado_em, um.nome AS enviado_motorista_nome,
              e.cliente_id, c.nome AS cliente,
              e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, ${COLS_END_CLIENTE},
              (SELECT COUNT(*) FROM fotos f WHERE f.extintor_id = e.id) AS fotos
            ${base} ORDER BY e.codigo LIMIT ? OFFSET ?`,
      args: [...args, p.limit, p.offset],
    }),
  ]);
  const itens = linhas(r).map((row) => {
    const ext = enderecoExtintor(row);
    const venc = ext.data_vencimento || ext.proxima_vistoria || null;
    const prox = venc ? U.subtrairMesesISO(venc, 1) : (ext.proxima_vistoria || null);
    const dataRef = venc || prox;
    const verif = Number(ext.verificado_envio || 0) === 1;
    const envId = ext.enviado_motorista_id ? Number(ext.enviado_motorista_id) : null;
    return {
      ...ext,
      data_vencimento: venc,
      proxima_vistoria: prox,
      verificado_envio: verif,
      enviado_motorista_id: envId,
      envio_estado: envId ? 'enviado' : (verif ? 'verificado' : 'nao_verificado'),
      situacao_prazo: calcularSituacaoPrazo(ext.status, dataRef, hoje, limiteAlerta),
    };
  });
  res.json(resposta(itens, Number(tot.rows[0].n), p));
}

async function detalheExtintor(req, res) {
  const id = inteiro(req.params.id, { nome: 'Extintor', obrig: true });
  const e = await db.execute({
    sql: `SELECT e.*, c.nome AS cliente, um.nome AS enviado_motorista_nome, ${COLS_END_CLIENTE}
          FROM extintores e
          JOIN clientes c ON c.id = e.cliente_id
          LEFT JOIN usuarios um ON um.id = e.enviado_motorista_id
          WHERE e.id = ?`,
    args: [id],
  });
  if (!e.rows.length) throw new HttpErro(404, 'Extintor não encontrado.');
  const cfg = await U.getConfig();
  const hoje = U.hojeISO();
  const diasAlerta = Math.max(1, Number(cfg.dias_alerta || 7));
  const limiteAlerta = U.somaDias(diasAlerta, hoje);
  const [v, m, h] = await Promise.all([
    db.execute({
      sql: `SELECT v.data, v.resultado, v.observacao, u.nome AS operador FROM vistorias v
            LEFT JOIN usuarios u ON u.id = v.operador_id WHERE v.extintor_id = ? ORDER BY v.data DESC, v.id DESC LIMIT 10`,
      args: [id],
    }),
    db.execute({
      sql: `SELECT m.data, m.tipo, m.descricao, m.custo, u.nome AS operador FROM manutencoes m
            LEFT JOIN usuarios u ON u.id = m.operador_id WHERE m.extintor_id = ? ORDER BY m.data DESC, m.id DESC LIMIT 10`,
      args: [id],
    }),
    db.execute({
      sql: `SELECT id, usuario_nome, usuario_perfil, usuario_codigo, acao, criado_em, dados_anteriores_json, dados_novos_json
            FROM extintores_historico WHERE extintor_id = ? ORDER BY id DESC LIMIT 30`,
      args: [id],
    }),
  ]);
  const ext = enderecoExtintor({ ...e.rows[0] });
  ext.data_vencimento = ext.data_vencimento || ext.proxima_vistoria || null;
  ext.proxima_vistoria = ext.data_vencimento ? U.subtrairMesesISO(ext.data_vencimento, 1) : (ext.proxima_vistoria || null);
  ext.verificado_envio = Number(ext.verificado_envio || 0) === 1;
  ext.enviado_motorista_id = ext.enviado_motorista_id ? Number(ext.enviado_motorista_id) : null;
  ext.envio_estado = ext.enviado_motorista_id ? 'enviado' : (ext.verificado_envio ? 'verificado' : 'nao_verificado');
  ext.situacao_prazo = calcularSituacaoPrazo(ext.status, ext.data_vencimento || ext.proxima_vistoria, hoje, limiteAlerta);
  res.json({ extintor: ext, vistorias: linhas(v), manutencoes: linhas(m), historico: linhas(h), dias_alerta: diasAlerta });
}

async function listarClientes(req, res) {
  const p = paginacao(req);
  const onde = [], args = [];
  if (req.query.q) {
    onde.push('(c.nome LIKE ? OR c.cidade LIKE ? OR c.telefone LIKE ? OR c.email LIKE ?)');
    const l = like(req.query.q); args.push(l, l, l, l);
  }
  const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
  const [tot, r] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n FROM clientes c ${W}`, args }),
    db.execute({
      sql: `SELECT c.id, c.nome, c.telefone, c.email, c.cep, c.endereco, c.numero, c.complemento, c.bairro, c.cidade, c.uf,
              (SELECT COUNT(*) FROM extintores e WHERE e.cliente_id = c.id) AS extintores,
              (SELECT COUNT(*) FROM ordens_servico o WHERE o.cliente_id = c.id) AS os
            FROM clientes c ${W} ORDER BY c.nome LIMIT ? OFFSET ?`,
      args: [...args, p.limit, p.offset],
    }),
  ]);
  res.json(resposta(linhas(r).map((c) => ({ ...c, endereco_texto: enderecoTexto(c) })), Number(tot.rows[0].n), p));
}

async function detalheCliente(req, res) {
  const id = inteiro(req.params.id, { nome: 'Cliente', obrig: true });
  const c = await db.execute({ sql: 'SELECT * FROM clientes WHERE id = ?', args: [id] });
  if (!c.rows.length) throw new HttpErro(404, 'Cliente não encontrado.');
  const [e, o] = await Promise.all([
    db.execute({ sql: 'SELECT id, codigo, tipo, status, proxima_vistoria, data_vencimento FROM extintores WHERE cliente_id = ? ORDER BY codigo LIMIT 50', args: [id] }),
    db.execute({ sql: 'SELECT numero, tipo, status, data FROM ordens_servico WHERE cliente_id = ? ORDER BY data DESC, id DESC LIMIT 10', args: [id] }),
  ]);
  res.json({ cliente: { ...c.rows[0], endereco_texto: enderecoTexto(c.rows[0]) }, extintores: linhas(e), ordens: linhas(o) });
}

const SELECT_OS = `SELECT o.id, o.numero, o.cliente_id, c.nome AS cliente, o.tipo, o.status, o.data, o.hora_inicio, o.hora_fim,
    o.descricao, o.ordem_rota, o.motorista_id, m.nome AS motorista, o.veiculo_id, v.placa AS veiculo,
    (SELECT GROUP_CONCAT(x.codigo, ', ') FROM os_extintores oe JOIN extintores x ON x.id = oe.extintor_id WHERE oe.os_id = o.id) AS extintores_codigos
  FROM ordens_servico o
  JOIN clientes c ON c.id = o.cliente_id
  LEFT JOIN usuarios m ON m.id = o.motorista_id
  LEFT JOIN veiculos v ON v.id = o.veiculo_id`;

async function listarOS(req, res) {
  const p = paginacao(req);
  const onde = [], args = [];
  const { q, status, tipo, data } = req.query;
  if (q) { onde.push('(o.numero LIKE ? OR c.nome LIKE ?)'); args.push(like(q), like(q)); }
  if (status) { onde.push('o.status = ?'); args.push(status); }
  if (tipo) { onde.push('o.tipo = ?'); args.push(tipo); }
  if (data) { onde.push('o.data = ?'); args.push(data); }
  const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
  const [tot, r] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id ${W}`, args }),
    db.execute({ sql: `${SELECT_OS} ${W} ORDER BY o.data DESC, o.id DESC LIMIT ? OFFSET ?`, args: [...args, p.limit, p.offset] }),
  ]);
  res.json(resposta(linhas(r), Number(tot.rows[0].n), p));
}

async function opcoes(req, res) {
  const [c, m, v, cfg] = await Promise.all([
    db.execute('SELECT id, nome FROM clientes ORDER BY nome'),
    db.execute("SELECT id, nome, codigo_apelido, COALESCE(disponivel, 1) AS disponivel FROM usuarios WHERE perfil = 'motorista' AND ativo = 1 ORDER BY nome"),
    db.execute('SELECT id, placa, modelo FROM veiculos ORDER BY placa'),
    U.getConfig(),
  ]);
  res.json({
    clientes: linhas(c),
    motoristas: linhas(m).map((x) => ({
      id: x.id,
      nome: x.nome,
      codigo_apelido: x.codigo_apelido || null,
      disponivel: Number(x.disponivel ?? 1) === 1,
    })),
    veiculos: linhas(v),
    dias_alerta: Math.max(1, Number(cfg.dias_alerta || 7)),
    procedimentos: PROCEDIMENTOS_EXT,
  });
}

/* ================= localização (endereço) do extintor ================= */
// Valida local + endereço. Com usar_endereco_cliente, o extintor fica sem endereço próprio.
function validaLocalizacao(b) {
  const local = texto(b.local, { nome: 'Local', max: 80 });
  const usar = b.usar_endereco_cliente === true || b.usar_endereco_cliente === 'true' || b.usar_endereco_cliente === 1;
  const vazio = { cep: null, endereco: null, numero: null, complemento: null, bairro: null, cidade: null, uf: null };
  if (usar) return { local, ...vazio };
  const e = U.endereco(b);
  if (!e.endereco) throw new HttpErro(400, 'Informe o endereço do extintor ou marque “Usar o endereço fixo do cliente”.');
  if (!e.cidade) throw new HttpErro(400, 'Informe a cidade do endereço do extintor.');
  return { local, ...e };
}
const SQL_LOC = 'local=?, cep=?, endereco=?, numero=?, complemento=?, bairro=?, cidade=?, uf=?';
const argsLoc = (v) => [v.local, v.cep, v.endereco, v.numero, v.complemento, v.bairro, v.cidade, v.uf];

async function atualizarLocalizacao(req, res) {
  const id = inteiro(req.params.id, { nome: 'Extintor', obrig: true });
  if (!(await db.execute({ sql: 'SELECT 1 FROM extintores WHERE id = ?', args: [id] })).rows.length) throw new HttpErro(404, 'Extintor não encontrado.');
  const v = validaLocalizacao(req.body || {});
  await db.execute({ sql: `UPDATE extintores SET ${SQL_LOC} WHERE id = ?`, args: [...argsLoc(v), id] });
  res.json({ ok: true });
}

/* ================= fotos ================= */
function validaImagem(b) {
  const imagem = String((b && b.imagem) || '').trim();
  if (imagem.length > 720000) throw new HttpErro(400, 'Imagem muito grande (máx. 512 KB).');
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(imagem);
  if (!m) throw new HttpErro(400, 'Envie uma imagem JPG, PNG ou WebP válida.');
  const subtipo = m[1];
  const dadosB64 = m[2];
  if (dadosB64.length % 4 !== 0) throw new HttpErro(400, 'Conteúdo base64 da imagem inválido.');
  const buf = Buffer.from(dadosB64, 'base64');
  if (!buf.length || buf.length > 512 * 1024) {
    throw new HttpErro(400, 'Imagem muito grande ou vazia (máx. 512 KB).');
  }
  let assinaturaValida = false;
  if (subtipo === 'jpeg') {
    assinaturaValida = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  } else if (subtipo === 'png') {
    assinaturaValida = buf.length >= 8
      && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  } else if (subtipo === 'webp') {
    assinaturaValida = buf.length >= 12
      && buf.toString('ascii', 0, 4) === 'RIFF'
      && buf.toString('ascii', 8, 12) === 'WEBP';
  }
  if (!assinaturaValida) {
    throw new HttpErro(400, 'Arquivo de imagem inválido ou incompatível com o formato declarado.');
  }
  return `data:image/${subtipo};base64,${dadosB64}`;
}
async function fotosDoExtintor(req, res) {
  const id = inteiro(req.params.id, { nome: 'Extintor', obrig: true });
  const r = await db.execute({
    sql: `SELECT f.id, f.data, f.descricao, f.imagem, f.operador_id, u.nome AS operador FROM fotos f
          LEFT JOIN usuarios u ON u.id = f.operador_id WHERE f.extintor_id = ? ORDER BY f.id DESC LIMIT 24`,
    args: [id],
  });
  res.json({ itens: linhas(r) });
}
async function novaFotoExtintor(req, res) {
  const id = inteiro(req.params.id, { nome: 'Extintor', obrig: true });
  if (!(await db.execute({ sql: 'SELECT 1 FROM extintores WHERE id = ?', args: [id] })).rows.length) throw new HttpErro(404, 'Extintor não encontrado.');
  const imagem = validaImagem(req.body || {});
  const descricao = texto((req.body || {}).descricao, { nome: 'Descrição', max: 200 });
  await db.execute({
    sql: 'INSERT INTO fotos(data, extintor_id, operador_id, descricao, imagem) VALUES (?,?,?,?,?)',
    args: [U.hojeISO(), id, req.user.id, descricao, imagem],
  });
  res.status(201).json({ ok: true });
}
// Gerente apaga qualquer foto; operador só as que ele enviou
async function excluirFoto(req, res) {
  const id = inteiro(req.params.id, { nome: 'Foto', obrig: true });
  const f = await db.execute({ sql: 'SELECT operador_id FROM fotos WHERE id = ?', args: [id] });
  if (!f.rows.length) throw new HttpErro(404, 'Foto não encontrada.');
  if (req.user.perfil !== 'gerente' && f.rows[0].operador_id !== req.user.id) throw new HttpErro(403, 'Você só pode excluir fotos que você enviou.');
  await db.execute({ sql: 'DELETE FROM fotos WHERE id = ?', args: [id] });
  res.json({ ok: true });
}

/* ================= criar extintor (gerente e operador) ================= */
// Cadastra o extintor e, se vier "imagem", já grava a primeira foto na mesma operação (batch = tudo ou nada).
async function criarExtintor(req, res) {
  const b = req.body || {};
  const TIPOS = ['PQS', 'CO2', 'Água'], STATUS = ['em_dia', 'em_atraso', 'inativo'];
  const cliente_id = inteiro(b.cliente_id, { nome: 'Cliente', obrig: true });
  if (!(await db.execute({ sql: 'SELECT 1 FROM clientes WHERE id = ?', args: [cliente_id] })).rows.length) throw new HttpErro(400, 'Cliente não encontrado.');
  const tipo = U.opcao(b.tipo, TIPOS, { nome: 'Tipo' });
  const statusInformado = U.opcao(b.status, STATUS, { nome: 'Status', padrao: 'em_dia' });
  const capacidade = texto(b.capacidade, { nome: 'Capacidade', max: 30 });
  const empresa_ultima_vistoria = texto(b.empresa_ultima_vistoria, { nome: 'Empresa responsável pela última vistoria', max: 120 });
  const data_ultima_vistoria = U.data(b.data_ultima_vistoria, { nome: 'Data da última vistoria' });
  const data_vencimentoInformada = U.data(b.data_vencimento, { nome: 'Data de vencimento' });
  const proximaInformada = U.data(b.proxima_vistoria, { nome: 'Próxima vistoria' });
  const data_vencimento = data_vencimentoInformada
    || (data_ultima_vistoria ? U.adicionarMesesISO(data_ultima_vistoria, 12) : proximaInformada);
  const proxima = data_vencimento ? U.subtrairMesesISO(data_vencimento, 1) : null;
  const situacao_procedimento = U.opcao(b.situacao_procedimento, PROCEDIMENTOS_EXT, { nome: 'Situação do serviço ou procedimento', obrig: false, padrao: null });
  const dataRefPrazo = data_vencimento || proxima;
  // Situação do prazo: calcula automaticamente sem sobrescrever as datas registradas
  const status = statusInformado === 'inativo'
    ? 'inativo'
    : (dataRefPrazo ? (dataRefPrazo < U.hojeISO() ? 'em_atraso' : 'em_dia') : statusInformado);
  const loc = validaLocalizacao(b);
  const imagem = b.imagem ? validaImagem(b) : null;
  let codigo = texto(b.codigo, { nome: 'Código', max: 20 });
  if (codigo) {
    codigo = codigo.toUpperCase();
    if (!/^[A-Z0-9-]{3,20}$/.test(codigo)) throw new HttpErro(400, 'Código inválido (use letras, números e hífen).');
  } else {
    const n = Number((await db.execute("SELECT MAX(CAST(SUBSTR(codigo, 5) AS INTEGER)) AS n FROM extintores WHERE codigo LIKE 'EXT-%'")).rows[0].n || 0);
    codigo = 'EXT-' + String(n + 1).padStart(3, '0');
  }
  if ((await db.execute({ sql: 'SELECT 1 FROM extintores WHERE codigo = ?', args: [codigo] })).rows.length) throw new HttpErro(409, 'Já existe um extintor com esse código.');
  const criadoEm = U.agoraLocalISO();
  const criadoPorId = req.user && req.user.id ? req.user.id : null;
  const criadoPorPerfil = req.user && req.user.perfil ? req.user.perfil : null;
  const criadoPorNome = req.user && req.user.nome ? req.user.nome : null;
  const criadoPorCodigo = req.user && req.user.codigo_apelido ? req.user.codigo_apelido : null;
  const resumoNovo = {
    codigo, cliente_id, tipo, status, capacidade,
    data_ultima_vistoria, data_vencimento, proxima_vistoria: proxima,
    empresa_ultima_vistoria, situacao_procedimento, ...loc,
  };
  const stmts = [{
    sql: `INSERT INTO extintores(
            codigo, cliente_id, tipo, status, capacidade, proxima_vistoria, data_vencimento,
            empresa_ultima_vistoria, data_ultima_vistoria, situacao_procedimento,
            criado_em, criado_por_id, criado_por_perfil, criado_por_nome, criado_por_codigo,
            local, cep, endereco, numero, complemento, bairro, cidade, uf
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [
      codigo, cliente_id, tipo, status, capacidade, proxima, data_vencimento,
      empresa_ultima_vistoria, data_ultima_vistoria, situacao_procedimento,
      criadoEm, criadoPorId, criadoPorPerfil, criadoPorNome, criadoPorCodigo,
      ...argsLoc(loc),
    ],
  }, {
    sql: `INSERT INTO extintores_historico(
            extintor_id, usuario_id, usuario_nome, usuario_perfil, usuario_codigo,
            acao, criado_em, dados_anteriores_json, dados_novos_json
          ) VALUES ((SELECT id FROM extintores WHERE codigo = ?),?,?,?,?,?,?,NULL,?)`,
    args: [
      codigo, criadoPorId, criadoPorNome, criadoPorPerfil, criadoPorCodigo,
      'criacao', criadoEm, JSON.stringify(resumoNovo),
    ],
  }];
  if (imagem) stmts.push({
    sql: 'INSERT INTO fotos(data, extintor_id, operador_id, descricao, imagem) VALUES (?,(SELECT id FROM extintores WHERE codigo = ?),?,?,?)',
    args: [U.hojeISO(), codigo, req.user.id, texto(b.descricao_foto, { nome: 'Descrição', max: 200 }), imagem],
  });
  const rs = await db.batch(stmts, 'write');
  res.status(201).json({ id: Number(rs[0].lastInsertRowid), codigo, data_vencimento, proxima_vistoria: proxima });
}

/* ================= criar cliente (operador) ================= */
async function criarCliente(req, res) {
  const b = req.body || {};
  const nome = texto(b.nome, { nome: 'Nome', obrig: true, max: 100 });
  const email = texto(b.email, { nome: 'E-mail', max: 100 });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpErro(400, 'E-mail inválido.');
  if ((await db.execute({ sql: 'SELECT 1 FROM clientes WHERE LOWER(nome) = LOWER(?)', args: [nome] })).rows.length) throw new HttpErro(409, 'Já existe um cliente com esse nome.');
  const e = U.endereco(b);
  const x = await db.execute({
    sql: 'INSERT INTO clientes(nome, telefone, email, cep, endereco, numero, complemento, bairro, cidade, uf) VALUES (?,?,?,?,?,?,?,?,?,?)',
    args: [nome, texto(b.telefone, { nome: 'Telefone', max: 30 }), email, e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf],
  });
  res.status(201).json({ id: Number(x.lastInsertRowid), nome });
}

module.exports = {
  PROCEDIMENTOS_EXT,
  calcularSituacaoPrazo,
  criarCliente,
  criarExtintor,
  listarExtintores, detalheExtintor, listarClientes, detalheCliente, listarOS, opcoes, SELECT_OS,
  validaLocalizacao, SQL_LOC, argsLoc, atualizarLocalizacao, validaImagem, fotosDoExtintor, novaFotoExtintor, excluirFoto,
};

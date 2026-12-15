// API do OPERADOR: vistorias, manutenções, fotos e consulta de extintores, clientes e OS
const express = require('express');
const db = require('./db');
const U = require('./util');
const S = require('./shared');
const { exige } = require('./auth');

const { wrap, HttpErro, linhas, texto, inteiro, decimal, opcao, hojeISO, somaDias, paginacao, resposta, like } = U;
const r = express.Router();
r.use(exige('operador'));

const TIPOS_MANUT = ['Recarga', 'Manutenção', 'Teste hidrostático', 'Troca de peça'];
const FONTES_ACESS = [100, 110, 120, 130, 140, 150];
const ESCALAS_ACESS = [90, 100, 110, 120];
const contar = async (sql, args) => Number((await db.execute({ sql, args })).rows[0].n);

function lerBoolAcess(v, nome) {
  if (v === undefined || v === null || v === '') return 0;
  if (v === true || v === 1 || v === '1' || v === 'true') return 1;
  if (v === false || v === 0 || v === '0' || v === 'false') return 0;
  throw new HttpErro(400, `${nome} inválido.`);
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
    throw new HttpErro(400, 'Escala da interface inválida (use 90, 100, 110 ou 120).');
  }
  const leitor_tela = lerBoolAcess(b.leitor_tela, 'Modo leitor de tela');
  const alto_contraste = lerBoolAcess(b.alto_contraste, 'Modo alto contraste');
  return {
    tamanho_fonte: fonteRaw,
    escala: escalaRaw,
    leitor_tela,
    alto_contraste,
  };
}

function formatarAcessibilidade(row, usuarioId) {
  if (!row) {
    return {
      usuario_id: usuarioId,
      tamanho_fonte: 100,
      escala: 100,
      leitor_tela: false,
      alto_contraste: false,
      atualizado_em: null,
    };
  }
  return {
    usuario_id: Number(row.usuario_id || usuarioId),
    tamanho_fonte: Number(row.tamanho_fonte || 100),
    escala: Number(row.escala || 100),
    leitor_tela: Boolean(Number(row.leitor_tela)),
    alto_contraste: Boolean(Number(row.alto_contraste)),
    atualizado_em: row.atualizado_em || null,
  };
}

function situacaoPrazoExtintor(status, proximaVistoria, hoje, limiteAlerta, resultadoVistoria = null) {
  if (status === 'inativo') return 'inativo';
  if (status === 'em_atraso' || (proximaVistoria && proximaVistoria < hoje) || (resultadoVistoria === 'nao_conforme' && status !== 'em_dia')) {
    return 'vencida';
  }
  if (proximaVistoria && proximaVistoria >= hoje && proximaVistoria <= limiteAlerta) {
    return 'proximo';
  }
  return 'em_dia';
}

async function extintorPorCodigo(codigo) {
  const c = texto(codigo, { nome: 'Código do extintor', obrig: true, max: 20 }).toUpperCase();
  const e = await db.execute({ sql: "SELECT id, status FROM extintores WHERE codigo = ?", args: [c] });
  if (!e.rows.length) throw new HttpErro(404, `Extintor ${c} não encontrado.`);
  return { id: e.rows[0].id, status: e.rows[0].status, codigo: c };
}

/* ================= ACESSIBILIDADE POR USUÁRIO ================= */
r.get('/acessibilidade', wrap(async (req, res) => {
  const rs = await db.execute({
    sql: 'SELECT usuario_id, tamanho_fonte, escala, leitor_tela, alto_contraste, atualizado_em FROM usuario_acessibilidade WHERE usuario_id = ?',
    args: [req.user.id],
  });
  res.json(formatarAcessibilidade(rs.rows[0], req.user.id));
}));

r.put('/acessibilidade', wrap(async (req, res) => {
  const pref = validaAcessibilidade(req.body || {});
  const agora = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO usuario_acessibilidade (usuario_id, tamanho_fonte, escala, leitor_tela, alto_contraste, atualizado_em)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(usuario_id) DO UPDATE SET
            tamanho_fonte = excluded.tamanho_fonte,
            escala = excluded.escala,
            leitor_tela = excluded.leitor_tela,
            alto_contraste = excluded.alto_contraste,
            atualizado_em = excluded.atualizado_em`,
    args: [req.user.id, pref.tamanho_fonte, pref.escala, pref.leitor_tela, pref.alto_contraste, agora],
  });
  const rs = await db.execute({
    sql: 'SELECT usuario_id, tamanho_fonte, escala, leitor_tela, alto_contraste, atualizado_em FROM usuario_acessibilidade WHERE usuario_id = ?',
    args: [req.user.id],
  });
  res.json({ ok: true, preferencias: formatarAcessibilidade(rs.rows[0], req.user.id) });
}));

/* ================= PAINEL ================= */
r.get('/dashboard', wrap(async (req, res) => {
  await U.atualizaAtrasos();
  const hoje = hojeISO();
  const cfg = await U.getConfig();
  const diasAlerta = Math.max(1, Number(cfg.dias_alerta || 7));
  const limiteAlerta = somaDias(diasAlerta, hoje);

  const [ext, extVenc, vist, nc, k] = await Promise.all([
    db.execute(`SELECT e.id, e.codigo, c.nome AS cliente, e.tipo, e.status, e.proxima_vistoria FROM extintores e
                JOIN clientes c ON c.id = e.cliente_id WHERE e.status != 'inativo'
                ORDER BY e.proxima_vistoria ASC LIMIT 5`),
    db.execute({
      sql: `SELECT e.id, e.codigo, c.nome AS cliente, e.tipo, e.status, e.proxima_vistoria
            FROM extintores e JOIN clientes c ON c.id = e.cliente_id
            WHERE e.status != 'inativo'
            ORDER BY CASE
              WHEN e.status = 'em_atraso' THEN 0
              WHEN e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria <= ? THEN 1
              ELSE 2
            END, e.proxima_vistoria ASC, e.codigo ASC
            LIMIT 6`,
      args: [limiteAlerta],
    }),
    db.execute(`SELECT v.data, e.codigo, c.nome AS cliente, v.resultado FROM vistorias v
                JOIN extintores e ON e.id = v.extintor_id JOIN clientes c ON c.id = e.cliente_id
                ORDER BY v.data DESC, v.id DESC LIMIT 5`),
    db.execute(`SELECT e.codigo FROM vistorias v JOIN extintores e ON e.id = v.extintor_id
                WHERE v.resultado = 'nao_conforme' AND e.status != 'em_dia' ORDER BY v.data DESC, v.id DESC LIMIT 1`),
    Promise.all([
      contar("SELECT COUNT(*) AS n FROM extintores WHERE status = 'em_atraso'", []),
      contar('SELECT COUNT(*) AS n FROM vistorias WHERE data = ?', [hoje]),
      contar('SELECT COUNT(*) AS n FROM manutencoes WHERE data >= ?', [hoje.slice(0, 8) + '01']),
      contar("SELECT COUNT(*) AS n FROM ordens_servico WHERE status != 'concluida'", []),
      contar("SELECT COUNT(*) AS n FROM extintores WHERE status = 'em_dia' AND (proxima_vistoria IS NULL OR proxima_vistoria > ?)", [limiteAlerta]),
      contar("SELECT COUNT(*) AS n FROM extintores WHERE status = 'em_dia' AND proxima_vistoria IS NOT NULL AND proxima_vistoria >= ? AND proxima_vistoria <= ?", [hoje, limiteAlerta]),
      contar('SELECT COUNT(*) AS n FROM vistorias WHERE operador_id = ?', [req.user.id]),
    ]),
  ]);

  const mapVenc = (row) => ({
    ...row,
    situacao_prazo: situacaoPrazoExtintor(row.status, row.proxima_vistoria, hoje, limiteAlerta),
  });

  res.json({
    usuario_nome: req.user.nome,
    extintores: linhas(ext).map(mapVenc),
    extintores_vencimentos: linhas(extVenc).map(mapVenc),
    vistorias: linhas(vist),
    alerta: nc.rows[0] ? nc.rows[0].codigo : null,
    atrasados: k[0],
    vistorias_hoje: k[1],
    manutencoes_mes: k[2],
    os_abertas: k[3],
    em_dia: k[4],
    vencimento_proximo: k[5],
    minhas_vistorias: k[6],
    dias_alerta: diasAlerta,
    limite_alerta: limiteAlerta,
  });
}));

/* ================= CONSULTAS ================= */
r.get('/opcoes', wrap(S.opcoes));
r.get('/extintores', wrap(S.listarExtintores));
r.post('/extintores', wrap(S.criarExtintor));
r.get('/extintores/:id', wrap(S.detalheExtintor));
// O operador está em campo: ajusta onde o extintor está (local + endereço) e envia fotos dele
r.put('/extintores/:id/localizacao', wrap(S.atualizarLocalizacao));
r.get('/extintores/:id/fotos', wrap(S.fotosDoExtintor));
r.post('/extintores/:id/fotos', wrap(S.novaFotoExtintor));
r.get('/clientes', wrap(S.listarClientes));
r.post('/clientes', wrap(S.criarCliente));
r.get('/clientes/:id', wrap(S.detalheCliente));
r.get('/os', wrap(S.listarOS));
r.put('/os/:id/status', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'OS' });
  const status = opcao((req.body || {}).status, ['pendente', 'em_andamento', 'concluida'], { nome: 'Status' });
  if (!(await contar('SELECT COUNT(*) AS n FROM ordens_servico WHERE id = ?', [id]))) throw new HttpErro(404, 'Ordem de serviço não encontrada.');
  await db.execute({ sql: 'UPDATE ordens_servico SET status = ? WHERE id = ?', args: [status, id] });
  res.json({ ok: true });
}));

/* ================= VISTORIAS ================= */
r.get('/vistorias', wrap(async (req, res) => {
  await U.atualizaAtrasos();
  const p = paginacao(req);
  const hoje = hojeISO();
  const cfg = await U.getConfig();
  const diasAlerta = Math.max(1, Number(cfg.dias_alerta || 7));
  const limiteAlerta = somaDias(diasAlerta, hoje);

  const onde = [], args = [];
  if (req.query.q) { onde.push('(e.codigo LIKE ? OR c.nome LIKE ?)'); args.push(like(req.query.q), like(req.query.q)); }
  if (req.query.resultado) { onde.push('v.resultado = ?'); args.push(req.query.resultado); }
  if (req.query.mes) {
    const mes = String(req.query.mes).trim();
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new HttpErro(400, 'Mês inválido.');
    onde.push('substr(v.data, 1, 7) = ?');
    args.push(mes);
  }
  if (req.query.somente_minhas === '1' || req.query.somente_minhas === 'true') {
    onde.push('v.operador_id = ?');
    args.push(req.user.id);
  }
  if (req.query.situacao_prazo) {
    const sit = opcao(req.query.situacao_prazo, ['em_dia', 'proximo', 'vencida'], { nome: 'Situação do prazo' });
    if (sit === 'vencida') {
      onde.push("(e.status = 'em_atraso' OR (e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria < ?) OR (v.resultado = 'nao_conforme' AND e.status != 'em_dia'))");
      args.push(hoje);
    } else if (sit === 'proximo') {
      onde.push("e.status = 'em_dia' AND e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria >= ? AND e.proxima_vistoria <= ?");
      args.push(hoje, limiteAlerta);
    } else {
      onde.push("e.status = 'em_dia' AND (e.proxima_vistoria IS NULL OR e.proxima_vistoria > ?)");
      args.push(limiteAlerta);
    }
  }
  const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
  const base = `FROM vistorias v JOIN extintores e ON e.id = v.extintor_id JOIN clientes c ON c.id = e.cliente_id
                LEFT JOIN usuarios u ON u.id = v.operador_id ${W}`;
  const [tot, x, mesesRs] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n ${base}`, args }),
    db.execute({
      sql: `SELECT v.id, v.data, v.operador_id, e.codigo, e.tipo AS extintor_tipo, e.status AS extintor_status, e.proxima_vistoria,
                   c.nome AS cliente, u.nome AS operador, v.resultado, v.observacao ${base}
            ORDER BY v.data DESC, v.id DESC LIMIT ? OFFSET ?`,
      args: [...args, p.limit, p.offset],
    }),
    db.execute('SELECT DISTINCT substr(data, 1, 7) AS mes FROM vistorias WHERE data IS NOT NULL ORDER BY mes DESC LIMIT 24'),
  ]);

  const itens = linhas(x).map((row) => ({
    ...row,
    minha: Number(row.operador_id) === Number(req.user.id),
    situacao_prazo: situacaoPrazoExtintor(row.extintor_status, row.proxima_vistoria, hoje, limiteAlerta, row.resultado),
    mes_vistoria: row.data ? String(row.data).slice(0, 7) : '',
    mes_vencimento: row.proxima_vistoria ? String(row.proxima_vistoria).slice(0, 7) : '',
  }));

  res.json({
    ...resposta(itens, Number(tot.rows[0].n), p),
    meses: linhas(mesesRs).map((m) => m.mes).filter(Boolean),
    dias_alerta: diasAlerta,
  });
}));

r.get('/vistorias/vencimentos', wrap(async (req, res) => {
  await U.atualizaAtrasos();
  const p = paginacao(req, 20);
  const hoje = hojeISO();
  const cfg = await U.getConfig();
  const diasAlerta = Math.max(1, Number(cfg.dias_alerta || 7));
  const limiteAlerta = somaDias(diasAlerta, hoje);

  const onde = ["e.status != 'inativo'"], args = [];
  if (req.query.q) {
    onde.push('(e.codigo LIKE ? OR c.nome LIKE ? OR e.local LIKE ?)');
    args.push(like(req.query.q), like(req.query.q), like(req.query.q));
  }
  if (req.query.mes) {
    const mes = String(req.query.mes).trim();
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new HttpErro(400, 'Mês inválido.');
    onde.push('substr(e.proxima_vistoria, 1, 7) = ?');
    args.push(mes);
  }
  if (req.query.somente_meus === '1' || req.query.somente_meus === 'true') {
    onde.push('EXISTS (SELECT 1 FROM vistorias vm WHERE vm.extintor_id = e.id AND vm.operador_id = ?)');
    args.push(req.user.id);
  }
  if (req.query.situacao_prazo) {
    const sit = opcao(req.query.situacao_prazo, ['em_dia', 'proximo', 'vencida'], { nome: 'Situação do prazo' });
    if (sit === 'vencida') {
      onde.push("(e.status = 'em_atraso' OR (e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria < ?))");
      args.push(hoje);
    } else if (sit === 'proximo') {
      onde.push("e.status = 'em_dia' AND e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria >= ? AND e.proxima_vistoria <= ?");
      args.push(hoje, limiteAlerta);
    } else {
      onde.push("e.status = 'em_dia' AND (e.proxima_vistoria IS NULL OR e.proxima_vistoria > ?)");
      args.push(limiteAlerta);
    }
  }

  const W = 'WHERE ' + onde.join(' AND ');
  const base = `FROM extintores e JOIN clientes c ON c.id = e.cliente_id ${W}`;
  const [tot, x, mesesRs, cDia, cProx, cVenc, cMeus] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n ${base}`, args }),
    db.execute({
      sql: `SELECT e.id, e.codigo, c.nome AS cliente, e.tipo, e.status, e.local, e.proxima_vistoria,
                   (SELECT v1.data FROM vistorias v1 WHERE v1.extintor_id = e.id ORDER BY v1.data DESC, v1.id DESC LIMIT 1) AS ultima_vistoria,
                   (SELECT v2.resultado FROM vistorias v2 WHERE v2.extintor_id = e.id ORDER BY v2.data DESC, v2.id DESC LIMIT 1) AS ultimo_resultado,
                   EXISTS (SELECT 1 FROM vistorias v3 WHERE v3.extintor_id = e.id AND v3.operador_id = ?) AS meu_registro
            ${base}
            ORDER BY CASE
              WHEN e.status = 'em_atraso' OR (e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria < ?) THEN 0
              WHEN e.proxima_vistoria IS NOT NULL AND e.proxima_vistoria <= ? THEN 1
              ELSE 2
            END, COALESCE(e.proxima_vistoria, '9999-99-99') ASC, e.codigo ASC
            LIMIT ? OFFSET ?`,
      args: [req.user.id, ...args, hoje, limiteAlerta, p.limit, p.offset],
    }),
    db.execute("SELECT DISTINCT substr(proxima_vistoria, 1, 7) AS mes FROM extintores WHERE status != 'inativo' AND proxima_vistoria IS NOT NULL ORDER BY mes ASC LIMIT 24"),
    contar("SELECT COUNT(*) AS n FROM extintores WHERE status = 'em_dia' AND (proxima_vistoria IS NULL OR proxima_vistoria > ?)", [limiteAlerta]),
    contar("SELECT COUNT(*) AS n FROM extintores WHERE status = 'em_dia' AND proxima_vistoria IS NOT NULL AND proxima_vistoria >= ? AND proxima_vistoria <= ?", [hoje, limiteAlerta]),
    contar("SELECT COUNT(*) AS n FROM extintores WHERE status = 'em_atraso' OR (status = 'em_dia' AND proxima_vistoria IS NOT NULL AND proxima_vistoria < ?)", [hoje]),
    contar("SELECT COUNT(*) AS n FROM extintores e WHERE e.status != 'inativo' AND EXISTS (SELECT 1 FROM vistorias v WHERE v.extintor_id = e.id AND v.operador_id = ?)", [req.user.id]),
  ]);

  const itens = linhas(x).map((row) => ({
    ...row,
    meu_registro: Boolean(Number(row.meu_registro)),
    situacao_prazo: situacaoPrazoExtintor(row.status, row.proxima_vistoria, hoje, limiteAlerta),
    mes_vencimento: row.proxima_vistoria ? String(row.proxima_vistoria).slice(0, 7) : '',
  }));

  res.json({
    ...resposta(itens, Number(tot.rows[0].n), p),
    resumo: { em_dia: cDia, proximo: cProx, vencida: cVenc, meus: cMeus },
    meses: linhas(mesesRs).map((m) => m.mes).filter(Boolean),
    dias_alerta: diasAlerta,
  });
}));

r.post('/vistorias', wrap(async (req, res) => {
  const b = req.body || {};
  const e = await extintorPorCodigo(b.codigo);
  const resultado = opcao(b.resultado, ['conforme', 'nao_conforme'], { nome: 'Resultado' });
  const obs = texto(b.observacao, { nome: 'Observação', max: 300 });
  if (resultado === 'nao_conforme' && !obs) throw new HttpErro(400, 'Descreva o problema encontrado.');
  const cfg = await U.getConfig();
  const ok = resultado === 'conforme';
  await db.batch([
    { sql: 'INSERT INTO vistorias(data, extintor_id, operador_id, resultado, observacao) VALUES (?,?,?,?,?)', args: [hojeISO(), e.id, req.user.id, resultado, obs] },
    {
      sql: 'UPDATE extintores SET status = ?, proxima_vistoria = ? WHERE id = ? AND status != ?',
      args: [ok ? 'em_dia' : 'em_atraso', ok ? somaDias(Number(cfg.intervalo_vistoria_dias)) : hojeISO(), e.id, 'inativo'],
    },
  ], 'write');
  res.status(201).json({ ok: true });
}));

/* ================= MANUTENÇÕES ================= */
r.get('/manutencoes', wrap(async (req, res) => {
  const p = paginacao(req);
  const onde = [], args = [];
  if (req.query.q) { onde.push('(e.codigo LIKE ? OR c.nome LIKE ?)'); args.push(like(req.query.q), like(req.query.q)); }
  if (req.query.tipo) { onde.push('m.tipo = ?'); args.push(req.query.tipo); }
  const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
  const base = `FROM manutencoes m JOIN extintores e ON e.id = m.extintor_id JOIN clientes c ON c.id = e.cliente_id
                LEFT JOIN usuarios u ON u.id = m.operador_id ${W}`;
  const [tot, x] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n ${base}`, args }),
    db.execute({
      sql: `SELECT m.id, m.data, e.codigo, c.nome AS cliente, m.tipo, m.descricao, m.custo, u.nome AS operador ${base}
            ORDER BY m.data DESC, m.id DESC LIMIT ? OFFSET ?`,
      args: [...args, p.limit, p.offset],
    }),
  ]);
  res.json(resposta(linhas(x), Number(tot.rows[0].n), p));
}));
r.post('/manutencoes', wrap(async (req, res) => {
  const b = req.body || {};
  const e = await extintorPorCodigo(b.codigo);
  const tipo = opcao(b.tipo, TIPOS_MANUT, { nome: 'Tipo' });
  const descricao = texto(b.descricao, { nome: 'Descrição', max: 300 });
  const custo = decimal(b.custo, { nome: 'Custo', max: 1e6 });
  const cfg = await U.getConfig();
  await db.batch([
    { sql: 'INSERT INTO manutencoes(data, extintor_id, operador_id, tipo, descricao, custo) VALUES (?,?,?,?,?,?)', args: [hojeISO(), e.id, req.user.id, tipo, descricao, custo] },
    // extintor consertado/recarregado volta a ficar em dia
    { sql: "UPDATE extintores SET status = 'em_dia', proxima_vistoria = ? WHERE id = ? AND status != 'inativo'", args: [somaDias(Number(cfg.intervalo_vistoria_dias)), e.id] },
  ], 'write');
  res.status(201).json({ ok: true });
}));

/* ================= FOTOS ================= */
r.get('/fotos', wrap(async (req, res) => {
  const p = paginacao(req, 12);
  const [tot, x] = await Promise.all([
    db.execute('SELECT COUNT(*) AS n FROM fotos'),
    db.execute({
      sql: `SELECT f.id, f.data, f.descricao, f.imagem, f.operador_id, e.codigo, o.numero AS os, u.nome AS operador
            FROM fotos f LEFT JOIN extintores e ON e.id = f.extintor_id LEFT JOIN ordens_servico o ON o.id = f.os_id
            LEFT JOIN usuarios u ON u.id = f.operador_id ORDER BY f.id DESC LIMIT ? OFFSET ?`,
      args: [p.limit, p.offset],
    }),
  ]);
  res.json(resposta(linhas(x), Number(tot.rows[0].n), p));
}));
r.post('/fotos', wrap(async (req, res) => {
  const b = req.body || {};
  const imagem = S.validaImagem(b);
  const descricao = texto(b.descricao, { nome: 'Descrição', max: 200 });
  let extintor_id = null, os_id = null;
  if (b.codigo) extintor_id = (await extintorPorCodigo(b.codigo)).id;
  if (b.os) {
    const o = await db.execute({ sql: 'SELECT id FROM ordens_servico WHERE numero = ?', args: [String(b.os).toUpperCase()] });
    if (!o.rows.length) throw new HttpErro(404, 'Ordem de serviço não encontrada.');
    os_id = o.rows[0].id;
  }
  await db.execute({
    sql: 'INSERT INTO fotos(data, extintor_id, os_id, operador_id, descricao, imagem) VALUES (?,?,?,?,?,?)',
    args: [hojeISO(), extintor_id, os_id, req.user.id, descricao, imagem],
  });
  res.status(201).json({ ok: true });
}));
r.delete('/fotos/:id', wrap(S.excluirFoto));

/* ================= PEÇAS (Peças Global + Travas e Cordões) ================= */
const P = require('./pecas');
r.use('/pecas', P.rotasOperador());

r.validaAcessibilidade = validaAcessibilidade;
r.situacaoPrazoExtintor = situacaoPrazoExtintor;
module.exports = r;

// API do GERENTE: painel, cadastros completos, relatórios, funcionários, veículos e configurações
const express = require('express');
const db = require('./db');
const U = require('./util');
const S = require('./shared');
const R = require('./reservas');
const { exige, exigePermissao, hashPin, pinEmUso, PIN_REGEX } = require('./auth');
const P = require('./pecas');

const { wrap, HttpErro, linhas, texto, inteiro, decimal, data, hora, opcao, hojeISO, somaDias, paginacao, resposta, like } = U;
const r = express.Router();
r.use(exige('gerente'));

const TIPOS_EXT = ['PQS', 'CO2', 'Água'];
const STATUS_EXT = ['em_dia', 'em_atraso', 'inativo'];
const TIPOS_OS = ['Recarga', 'Manutenção', 'Vistoria'];
const STATUS_OS = ['pendente', 'em_andamento', 'concluida'];
const PERFIS = ['gerente', 'operador', 'motorista'];
const STATUS_VEIC = ['disponivel', 'em_uso', 'manutencao'];

const existe = async (tabela, id) => (await db.execute({ sql: `SELECT 1 FROM ${tabela} WHERE id = ?`, args: [id] })).rows.length > 0;
const contar = async (sql, args) => Number((await db.execute({ sql, args })).rows[0].n);

function estadoEnvio(row) {
  const verif = Number(row.verificado_envio || 0) === 1;
  const envId = row.enviado_motorista_id ? Number(row.enviado_motorista_id) : null;
  return envId ? 'enviado' : (verif ? 'verificado' : 'nao_verificado');
}

/* ================= PAINEL ================= */
r.get('/dashboard', wrap(async (req, res) => {
  await U.atualizaAtrasos();
  const cfg = await U.getConfig();
  const dias = Number(cfg.dias_alerta) || 7;
  const hoje = hojeISO(), ate = somaDias(dias);
  const temExt = Boolean(req.user.permissoes && req.user.permissoes.mod_extintores === true);

  const [osr, osab] = await Promise.all([
    db.execute(`${S.SELECT_OS} ORDER BY o.data DESC, o.id DESC LIMIT 5`),
    db.execute("SELECT COUNT(*) AS n FROM ordens_servico WHERE status != 'concluida'"),
  ]);

  let cont = { em_dia: 0, em_atraso: 0, inativo: 0 };
  let proxVistorias = 0;
  let vencimentos = [];
  let novidades = [];

  if (temExt) {
    const [tot, prox, venc, nov] = await Promise.all([
      db.execute('SELECT status, COUNT(*) AS n FROM extintores GROUP BY status'),
      db.execute({ sql: "SELECT COUNT(*) AS n FROM extintores WHERE status='em_dia' AND COALESCE(data_vencimento, proxima_vistoria) BETWEEN ? AND ?", args: [hoje, ate] }),
      db.execute({
        sql: `SELECT e.codigo, c.nome AS cliente, COALESCE(e.data_vencimento, e.proxima_vistoria) AS data FROM extintores e
              JOIN clientes c ON c.id = e.cliente_id
              WHERE e.status != 'inativo' AND COALESCE(e.data_vencimento, e.proxima_vistoria) BETWEEN ? AND ?
              ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria), e.codigo LIMIT 8`,
        args: [hoje, ate],
      }),
      db.execute({
        sql: `SELECT e.id, e.codigo, e.tipo, e.capacidade, e.local, e.status,
                     e.situacao_procedimento, e.cliente_id, c.nome AS cliente,
                     e.criado_em, e.criado_por_perfil,
                     COALESCE(e.criado_por_nome, u.nome) AS criado_por_nome,
                     COALESCE(e.criado_por_codigo, u.codigo_apelido) AS criado_por_codigo,
                     COALESCE(e.criado_por_nome, u.nome) AS operador_nome,
                     e.empresa_ultima_vistoria,
                     COALESCE(
                       e.data_ultima_vistoria,
                       (SELECT v.data FROM vistorias v WHERE v.extintor_id = e.id ORDER BY v.data DESC, v.id DESC LIMIT 1)
                     ) AS data_ultima_vistoria,
                     COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                     e.proxima_vistoria,
                     e.verificado_envio, e.enviado_motorista_id, um.nome AS enviado_motorista_nome,
                     e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, ${U.COLS_END_CLIENTE},
                     (SELECT f.imagem FROM fotos f WHERE f.extintor_id = e.id ORDER BY f.id DESC LIMIT 1) AS foto
              FROM extintores e
              JOIN clientes c ON c.id = e.cliente_id
              LEFT JOIN usuarios u ON u.id = e.criado_por_id
              LEFT JOIN usuarios um ON um.id = e.enviado_motorista_id
              LEFT JOIN extintores_novidades n ON n.extintor_id = e.id
              WHERE e.criado_em IS NOT NULL OR e.criado_por_id IS NOT NULL OR n.id IS NOT NULL
              ORDER BY COALESCE(e.criado_em, '') DESC, e.id DESC
              LIMIT 16`,
        args: [],
      }),
    ]);
    tot.rows.forEach((x) => { cont[x.status] = Number(x.n); });
    proxVistorias = Number(prox.rows[0].n);
    vencimentos = linhas(venc);
    const limiteNovo = somaDias(-7, hoje);
    const limiteAlerta = somaDias(dias, hoje);
    novidades = linhas(nov).map((item) => {
      const comEnd = U.enderecoExtintor({ ...item });
      const vencimento = comEnd.data_vencimento || comEnd.proxima_vistoria || null;
      const proxAnt = vencimento ? U.subtrairMesesISO(vencimento, 1) : (comEnd.proxima_vistoria || null);
      const criadoData = comEnd.criado_em ? String(comEnd.criado_em).slice(0, 10) : '';
      const ehNovo = Boolean(criadoData && criadoData >= limiteNovo);
      return {
        ...comEnd,
        data_vencimento: vencimento,
        proxima_vistoria: proxAnt,
        proxima_vistoria_antecipada: proxAnt,
        eh_novo: ehNovo,
        verificado_envio: Number(comEnd.verificado_envio || 0) === 1,
        enviado_motorista_id: comEnd.enviado_motorista_id ? Number(comEnd.enviado_motorista_id) : null,
        envio_estado: estadoEnvio(comEnd),
        situacao_prazo: S.calcularSituacaoPrazo(comEnd.status, vencimento || proxAnt, hoje, limiteAlerta),
      };
    });
  }

  res.json({
    usuario_nome: req.user.nome,
    codigo_apelido: req.user.codigo_apelido || null,
    gerente_master: Boolean(req.user.gerente_master),
    permissoes: req.user.permissoes,
    total: cont.em_dia + cont.em_atraso + cont.inativo, ...cont,
    proximas_vistorias: proxVistorias,
    os_abertas: Number(osab.rows[0].n),
    ordens_recentes: linhas(osr),
    vencimentos,
    dias,
    novidades,
  });
}));

r.get('/opcoes', wrap(S.opcoes));

/* ================= SINO UNIFICADO (EXTINTORES + PEÇAS + MOTORISTA) ================= */
r.get('/notificacoes', wrap(async (req, res) => {
  const temExt = Boolean(req.user.permissoes && req.user.permissoes.mod_extintores === true);
  const temPec = Boolean(req.user.permissoes && req.user.permissoes.mod_pecas === true);
  const temMot = Boolean(
    req.user.gerente_master
    || (req.user.permissoes && (req.user.permissoes.enviar_motorista === true || req.user.permissoes.mod_extintores === true))
  );

  let extDados = { autorizado: temExt, mostrar_ponto: false, novos: 0, este_mes: 0, proximo_mes: 0, itens: [] };
  if (temExt) {
    await U.atualizaAtrasos();
    const hoje = hojeISO();
    const mesAtual = hoje.slice(0, 7);
    const proxMes = U.adicionarMesesISO(`${mesAtual}-01`, 1).slice(0, 7);
    const [vistoRs, rs] = await Promise.all([
      db.execute({ sql: 'SELECT ultimo_visto_em FROM extintores_alertas_vistos WHERE usuario_id = ?', args: [req.user.id] }),
      db.execute({
        sql: `SELECT e.id, e.codigo, e.tipo, e.status, e.local, e.proxima_vistoria, e.criado_em,
                     COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                     c.nome AS cliente
              FROM extintores e
              JOIN clientes c ON c.id = e.cliente_id
              WHERE e.status != 'inativo'
                AND (
                  substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) IN (?, ?)
                  OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (?, ?)
                )
              ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria) ASC, e.codigo ASC
              LIMIT 60`,
        args: [mesAtual, proxMes, mesAtual, proxMes],
      }),
    ]);
    const ultimoVisto = vistoRs.rows[0]?.ultimo_visto_em ? String(vistoRs.rows[0].ultimo_visto_em) : '';
    const vistoNesteMes = ultimoVisto && ultimoVisto.slice(0, 7) >= mesAtual;
    const itens = linhas(rs).map((x) => {
      const dataVenc = x.data_vencimento || x.proxima_vistoria || '';
      const proxAnt = dataVenc ? U.subtrairMesesISO(dataVenc, 1) : (x.proxima_vistoria || '');
      const mesVenc = String(dataVenc).slice(0, 7);
      const mesProx = String(proxAnt || '').slice(0, 7);
      const categoria = (mesVenc <= mesAtual || (mesProx && mesProx <= mesAtual)) ? 'este_mes' : 'proximo_mes';
      const naoLido = !vistoNesteMes || (x.criado_em && String(x.criado_em) > ultimoVisto);
      return {
        ...x,
        data_vencimento: dataVenc,
        proxima_vistoria: proxAnt,
        proxima_vistoria_antecipada: proxAnt,
        categoria,
        nao_lido: Boolean(naoLido),
      };
    });
    const novos = itens.filter((x) => x.nao_lido).length;
    extDados = {
      autorizado: true,
      mostrar_ponto: novos > 0,
      novos,
      este_mes: itens.filter((x) => x.categoria === 'este_mes').length,
      proximo_mes: itens.filter((x) => x.categoria === 'proximo_mes').length,
      itens,
    };
  }

  let pecDados = { autorizado: temPec, mostrar_ponto: false, nao_conferidos: 0, novos: 0, itens: [] };
  if (temPec) {
    const pData = await P.listarNotificacoesGerente(req.user.id);
    pecDados = { autorizado: true, ...pData };
  }

  let motDados = { autorizado: temMot, mostrar_ponto: false, novos: 0, pendentes: 0, itens: [] };
  if (temMot) {
    const mRs = await db.execute({
      sql: `SELECT g.id, g.tipo, g.referencia_id, g.motorista_id, u.nome AS motorista_nome,
                   g.cliente_id, c.nome AS cliente_nome, g.titulo, g.detalhes,
                   g.criado_em, g.confirmado_em,
                   (gl.lida_em IS NOT NULL) AS lida
            FROM gerente_notificacoes_motorista g
            LEFT JOIN usuarios u ON u.id = g.motorista_id
            LEFT JOIN clientes c ON c.id = g.cliente_id
            LEFT JOIN gerente_notificacoes_motorista_lidas gl
              ON gl.notificacao_id = g.id AND gl.usuario_id = ?
            ORDER BY (g.confirmado_em IS NULL) DESC, g.id DESC
            LIMIT 40`,
      args: [req.user.id],
    });
    const mItens = linhas(mRs).map((x) => ({
      ...x,
      lida: Boolean(Number(x.lida)),
      confirmado: Boolean(x.confirmado_em),
    }));
    const novosMot = mItens.filter((x) => !x.lida).length;
    const pendentesMot = mItens.filter((x) => !x.confirmado).length;
    motDados = {
      autorizado: true,
      mostrar_ponto: novosMot > 0,
      novos: novosMot,
      pendentes: pendentesMot,
      itens: mItens,
    };
  }

  res.json({
    mostrar_ponto: Boolean(extDados.mostrar_ponto || pecDados.mostrar_ponto || motDados.mostrar_ponto),
    total_nao_lidas: Number(extDados.novos || 0) + Number(pecDados.novos || 0) + Number(motDados.novos || 0),
    extintores: extDados,
    pecas: pecDados,
    motorista: motDados,
  });
}));

r.post('/notificacoes/visto', wrap(async (req, res) => {
  const temExt = Boolean(req.user.permissoes && req.user.permissoes.mod_extintores === true);
  const temPec = Boolean(req.user.permissoes && req.user.permissoes.mod_pecas === true);
  const temMot = Boolean(
    req.user.gerente_master
    || (req.user.permissoes && (req.user.permissoes.enviar_motorista === true || req.user.permissoes.mod_extintores === true))
  );
  const escopo = (req.body && req.body.tipo) || 'todos';
  const agora = U.agoraLocalISO();

  if (temExt && (escopo === 'extintores' || escopo === 'todos')) {
    await db.execute({
      sql: `INSERT INTO extintores_alertas_vistos(usuario_id, ultimo_visto_em)
            VALUES (?, ?)
            ON CONFLICT(usuario_id) DO UPDATE SET ultimo_visto_em = excluded.ultimo_visto_em`,
      args: [req.user.id, agora],
    });
  }

  if (temPec && (escopo === 'pecas' || escopo === 'todos')) {
    const agoraIso = new Date().toISOString();
    await db.emTransacao(async (tx) => {
      await tx.execute({
        sql: `INSERT INTO pecas_preferencias_usuario(usuario_id, recebe_alertas, ultimo_visto_em, atualizado_em)
              VALUES (?, 1, ?, ?)
              ON CONFLICT(usuario_id) DO UPDATE SET
                ultimo_visto_em = excluded.ultimo_visto_em,
                atualizado_em = excluded.atualizado_em`,
        args: [req.user.id, agoraIso, agoraIso],
      });
      await tx.execute({
        sql: `INSERT OR IGNORE INTO pecas_notificacoes_lidas(notificacao_id, usuario_id, lida_em)
              SELECT id, ?, ? FROM pecas_notificacoes`,
        args: [req.user.id, agoraIso],
      });
    });
  }

  if (temMot && (escopo === 'motorista' || escopo === 'todos')) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO gerente_notificacoes_motorista_lidas(notificacao_id, usuario_id, lida_em)
            SELECT id, ?, ? FROM gerente_notificacoes_motorista`,
      args: [req.user.id, agora],
    });
  }

  res.json({ ok: true });
}));

r.post('/notificacoes/motorista/:id/confirmar', wrap(async (req, res) => {
  const temMot = Boolean(
    req.user.gerente_master
    || (req.user.permissoes && (req.user.permissoes.enviar_motorista === true || req.user.permissoes.mod_extintores === true))
  );
  if (!temMot) throw new HttpErro(403, 'Você não possui permissão para confirmar alertas de motorista.');
  const id = inteiro(req.params.id, { obrig: true, nome: 'Notificação', min: 1 });
  const nRs = await db.execute({ sql: 'SELECT * FROM gerente_notificacoes_motorista WHERE id = ?', args: [id] });
  if (!nRs.rows.length) throw new HttpErro(404, 'Notificação não encontrada.');
  const n = nRs.rows[0];
  const agora = U.agoraLocalISO();

  await db.execute({
    sql: 'UPDATE gerente_notificacoes_motorista SET confirmado_em = COALESCE(confirmado_em, ?), confirmado_por = COALESCE(confirmado_por, ?) WHERE id = ?',
    args: [agora, req.user.id, id],
  });
  await db.execute({
    sql: `INSERT OR IGNORE INTO gerente_notificacoes_motorista_lidas(notificacao_id, usuario_id, lida_em)
          VALUES (?, ?, ?)`,
    args: [id, req.user.id, agora],
  });

  if (n.tipo === 'reserva_emprestimo' && n.referencia_id) {
    await db.execute({
      sql: "UPDATE reservas_emprestimos SET devolvido_em = COALESCE(devolvido_em, datetime('now')) WHERE id = ?",
      args: [n.referencia_id],
    });
  } else if (n.tipo === 'comprovante' && n.referencia_id) {
    await db.execute({
      sql: 'UPDATE motorista_comprovantes SET gerente_confirmado_em = COALESCE(gerente_confirmado_em, ?), gerente_confirmado_por = COALESCE(gerente_confirmado_por, ?) WHERE id = ?',
      args: [agora, req.user.id, n.referencia_id],
    });
  }

  res.json({ ok: true, confirmado_em: agora });
}));

/* ================= CALENDÁRIO DE VENCIMENTOS E ANOTAÇÕES ================= */
r.get('/calendario', exigePermissao('mod_extintores', 'Você não possui permissão para acessar o módulo de Extintores.'), wrap(async (req, res) => {
  await U.atualizaAtrasos();
  const hoje = hojeISO();
  const anoAtual = Number(hoje.slice(0, 4));
  const mesAtualNum = Number(hoje.slice(5, 7));
  const ano = inteiro(req.query.ano ?? anoAtual, { nome: 'Ano', obrig: true, min: 1900, max: 9999 });
  const mes = inteiro(req.query.mes ?? mesAtualNum, { nome: 'Mês', obrig: true, min: 1, max: 12 });
  const ym = `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}`;
  const esteMes = hoje.slice(0, 7);
  const proxMes = U.adicionarMesesISO(`${esteMes}-01`, 1).slice(0, 7);

  const [extRs, anotRs, esteRs, proxRs] = await Promise.all([
    db.execute({
      sql: `SELECT e.id, e.codigo, e.tipo, e.capacidade, e.local, e.status,
                   COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.proxima_vistoria, e.verificado_envio, e.enviado_motorista_id,
                   um.nome AS enviado_motorista_nome,
                   e.cliente_id, c.nome AS cliente
            FROM extintores e
            JOIN clientes c ON c.id = e.cliente_id
            LEFT JOIN usuarios um ON um.id = e.enviado_motorista_id
            WHERE e.status != 'inativo'
              AND (
                substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) = ?
                OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) = ?
              )
            ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria) ASC, e.codigo ASC`,
      args: [ym, ym],
    }),
    db.execute({
      sql: `SELECT id, data, titulo, texto, texto AS anotacao, criado_por_nome, criado_em, atualizado_em
            FROM calendario_anotacoes
            WHERE substr(data, 1, 7) = ?
            ORDER BY data ASC, id ASC`,
      args: [ym],
    }),
    db.execute({
      sql: `SELECT e.id, e.codigo, e.tipo, e.status, c.nome AS cliente,
                   COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.proxima_vistoria
            FROM extintores e JOIN clientes c ON c.id = e.cliente_id
            WHERE e.status != 'inativo'
              AND (
                substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) = ?
                OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) = ?
              )
            ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria) ASC, e.codigo ASC`,
      args: [esteMes, esteMes],
    }),
    db.execute({
      sql: `SELECT e.id, e.codigo, e.tipo, e.status, c.nome AS cliente,
                   COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.proxima_vistoria
            FROM extintores e JOIN clientes c ON c.id = e.cliente_id
            WHERE e.status != 'inativo'
              AND (
                substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) = ?
                OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) = ?
              )
            ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria) ASC, e.codigo ASC`,
      args: [proxMes, proxMes],
    }),
  ]);

  const mapCalExt = (x) => {
    const venc = x.data_vencimento || x.proxima_vistoria || null;
    const proxAnt = venc ? U.subtrairMesesISO(venc, 1) : (x.proxima_vistoria || null);
    const bateVenc = String(venc || '').slice(0, 7) === ym;
    const bateVist = String(proxAnt || '').slice(0, 7) === ym;
    return {
      ...x,
      data_vencimento: venc,
      proxima_vistoria: proxAnt,
      proxima_vistoria_antecipada: proxAnt,
      tem_vencimento_no_mes: bateVenc,
      tem_vistoria_no_mes: bateVist,
      verificado_envio: Number(x.verificado_envio || 0) === 1,
      envio_estado: estadoEnvio(x),
    };
  };

  res.json({
    ano,
    mes,
    mes_iso: ym,
    hoje,
    este_mes_iso: esteMes,
    proximo_mes_iso: proxMes,
    extintores: linhas(extRs).map(mapCalExt),
    anotacoes: linhas(anotRs),
    este_mes: linhas(esteRs).map((x) => {
      const venc = x.data_vencimento || x.proxima_vistoria || null;
      return { ...x, data_vencimento: venc, proxima_vistoria: venc ? U.subtrairMesesISO(venc, 1) : x.proxima_vistoria };
    }),
    proximo_mes: linhas(proxRs).map((x) => {
      const venc = x.data_vencimento || x.proxima_vistoria || null;
      return { ...x, data_vencimento: venc, proxima_vistoria: venc ? U.subtrairMesesISO(venc, 1) : x.proxima_vistoria };
    }),
  });
}));

r.post('/calendario/anotacoes', exigePermissao('mod_extintores', 'Você não possui permissão para anotar no calendário.'), wrap(async (req, res) => {
  const b = req.body || {};
  const dt = data(b.data, { nome: 'Data', obrig: true });
  const titulo = texto(b.titulo, { nome: 'Título', max: 120 });
  const conteudo = texto(b.anotacao !== undefined ? b.anotacao : b.texto, { nome: 'Anotação', obrig: true, max: 600 });
  const agora = U.agoraLocalISO();
  const ins = await db.execute({
    sql: `INSERT INTO calendario_anotacoes(data, titulo, texto, criado_por, criado_por_nome, criado_em, atualizado_em)
          VALUES (?,?,?,?,?,?,?)`,
    args: [dt, titulo, conteudo, req.user.id, req.user.nome, agora, agora],
  });
  res.status(201).json({ id: Number(ins.lastInsertRowid) });
}));

r.put('/calendario/anotacoes/:id', exigePermissao('mod_extintores', 'Você não possui permissão para editar anotações do calendário.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Anotação', min: 1 });
  if (!(await existe('calendario_anotacoes', id))) throw new HttpErro(404, 'Anotação não encontrada.');
  const b = req.body || {};
  const titulo = texto(b.titulo, { nome: 'Título', max: 120 });
  const conteudo = texto(b.anotacao !== undefined ? b.anotacao : b.texto, { nome: 'Anotação', obrig: true, max: 600 });
  await db.execute({
    sql: 'UPDATE calendario_anotacoes SET titulo = ?, texto = ?, atualizado_em = ? WHERE id = ?',
    args: [titulo, conteudo, U.agoraLocalISO(), id],
  });
  res.json({ ok: true });
}));

r.delete('/calendario/anotacoes/:id', exigePermissao('mod_extintores'), exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Anotação', min: 1 });
  if (!(await existe('calendario_anotacoes', id))) throw new HttpErro(404, 'Anotação não encontrada.');
  await db.execute({ sql: 'DELETE FROM calendario_anotacoes WHERE id = ?', args: [id] });
  res.json({ ok: true });
}));

/* ================= EXTINTORES ================= */
async function validaExtintor(b, atual = null) {
  const cliente_id = inteiro(b.cliente_id, { nome: 'Cliente', obrig: true });
  if (!(await existe('clientes', cliente_id))) throw new HttpErro(400, 'Cliente não encontrado.');
  const statusInformado = opcao(b.status, STATUS_EXT, { nome: 'Status', padrao: 'em_dia' });
  const empresa_ultima_vistoria = b.empresa_ultima_vistoria !== undefined
    ? texto(b.empresa_ultima_vistoria, { nome: 'Empresa responsável pela última vistoria', max: 120 })
    : (atual ? atual.empresa_ultima_vistoria : null);
  const data_ultima_vistoria = b.data_ultima_vistoria !== undefined
    ? data(b.data_ultima_vistoria, { nome: 'Data da última vistoria' })
    : (atual ? atual.data_ultima_vistoria : null);
  const data_vencimentoInformada = b.data_vencimento !== undefined
    ? data(b.data_vencimento, { nome: 'Data de vencimento' })
    : (atual && b.data_ultima_vistoria === undefined && b.proxima_vistoria === undefined ? atual.data_vencimento : null);
  const proximaInformada = data(b.proxima_vistoria, { nome: 'Próxima vistoria' });

  const data_vencimento = data_vencimentoInformada
    || (data_ultima_vistoria ? U.adicionarMesesISO(data_ultima_vistoria, 12) : proximaInformada);
  const proxima_vistoria = data_vencimento ? U.subtrairMesesISO(data_vencimento, 1) : null;
  const situacao_procedimento = b.situacao_procedimento !== undefined
    ? opcao(b.situacao_procedimento, S.PROCEDIMENTOS_EXT, { nome: 'Situação do serviço ou procedimento', obrig: false, padrao: null })
    : (atual ? atual.situacao_procedimento : null);

  const dataRefPrazo = data_vencimento || proxima_vistoria;
  const status = statusInformado === 'inativo'
    ? 'inativo'
    : (dataRefPrazo ? (dataRefPrazo < hojeISO() ? 'em_atraso' : 'em_dia') : statusInformado);

  return {
    cliente_id,
    tipo: opcao(b.tipo, TIPOS_EXT, { nome: 'Tipo' }),
    status,
    capacidade: texto(b.capacidade, { nome: 'Capacidade', max: 30 }),
    empresa_ultima_vistoria,
    data_ultima_vistoria,
    data_vencimento,
    proxima_vistoria,
    situacao_procedimento,
    loc: S.validaLocalizacao(b),          // local + endereço do extintor
  };
}

r.get('/extintores', exigePermissao('mod_extintores', 'Você não possui permissão para visualizar extintores.'), wrap(S.listarExtintores));

r.put('/extintores/verificar', exigePermissao('enviar_motorista', 'Você não possui permissão para verificar ou enviar extintores ao motorista.'), wrap(async (req, res) => {
  const b = req.body || {};
  const rawIds = Array.isArray(b.ids) ? b.ids : [];
  const ids = [...new Set(rawIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) throw new HttpErro(400, 'Selecione ao menos um extintor.');
  if (ids.length > 200) throw new HttpErro(400, 'Selecione no máximo 200 extintores por operação.');
  const verificado = b.verificado === undefined ? true : Boolean(b.verificado);
  const agora = U.agoraLocalISO();
  const placeholders = ids.map(() => '?').join(',');
  if (verificado) {
    await db.execute({
      sql: `UPDATE extintores
            SET verificado_envio = 1, verificado_por_id = ?, verificado_em = ?
            WHERE id IN (${placeholders})`,
      args: [req.user.id, agora, ...ids],
    });
  } else {
    await db.execute({
      sql: `UPDATE extintores
            SET verificado_envio = 0, verificado_por_id = NULL, verificado_em = NULL
            WHERE id IN (${placeholders}) AND enviado_motorista_id IS NULL`,
      args: ids,
    });
  }
  res.json({ ok: true, atualizados: ids.length, verificado });
}));

r.post('/extintores/enviar-motorista', exigePermissao('enviar_motorista', 'Você não possui permissão para enviar extintores ao motorista.'), wrap(async (req, res) => {
  const b = req.body || {};
  const rawIds = Array.isArray(b.ids) ? b.ids : [];
  const ids = [...new Set(rawIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) throw new HttpErro(400, 'Selecione ao menos um extintor para enviar.');
  if (ids.length > 200) throw new HttpErro(400, 'Selecione no máximo 200 extintores por envio.');
  const motorista_id = inteiro(b.motorista_id, { nome: 'Motorista', obrig: true, min: 1 });
  const observacao = texto(b.observacao, { nome: 'Observação', max: 300 });

  const mRs = await db.execute({
    sql: "SELECT id, nome, ativo, COALESCE(disponivel, 1) AS disponivel FROM usuarios WHERE id = ? AND perfil = 'motorista'",
    args: [motorista_id],
  });
  const mot = mRs.rows[0];
  if (!mot || !mot.ativo) throw new HttpErro(400, 'Motorista não encontrado ou inativo.');
  if (Number(mot.disponivel ?? 1) !== 1) {
    throw new HttpErro(400, `O motorista ${mot.nome} está marcado como Indisponível no momento.`);
  }

  const placeholders = ids.map(() => '?').join(',');
  const extRs = await db.execute({ sql: `SELECT id FROM extintores WHERE id IN (${placeholders})`, args: ids });
  if (extRs.rows.length !== ids.length) {
    throw new HttpErro(400, 'Um ou mais extintores selecionados não foram encontrados.');
  }

  const agora = U.agoraLocalISO();
  const stmts = [
    {
      sql: `UPDATE extintores
            SET verificado_envio = 1,
                verificado_por_id = COALESCE(verificado_por_id, ?),
                verificado_em = COALESCE(verificado_em, ?),
                enviado_motorista_id = ?,
                enviado_em = ?,
                enviado_por_id = ?
            WHERE id IN (${placeholders})`,
      args: [req.user.id, agora, motorista_id, agora, req.user.id, ...ids],
    },
    ...ids.map((extId) => ({
      sql: `INSERT INTO extintores_envios_motorista(extintor_id, motorista_id, enviado_por_id, enviado_por_nome, enviado_em, observacao)
            VALUES (?,?,?,?,?,?)`,
      args: [extId, motorista_id, req.user.id, req.user.nome, agora, observacao],
    })),
  ];
  await db.batch(stmts, 'write');
  res.json({ ok: true, enviados: ids.length, motorista_id, motorista_nome: mot.nome, enviado_em: agora });
}));

r.get('/extintores/:id', exigePermissao('mod_extintores', 'Você não possui permissão para visualizar extintores.'), wrap(S.detalheExtintor));
r.put('/extintores/:id/localizacao', exigePermissao('editar_extintor', 'Você não possui permissão para editar extintores.'), wrap(S.atualizarLocalizacao));
r.get('/extintores/:id/fotos', exigePermissao('mod_extintores'), wrap(S.fotosDoExtintor));
r.post('/extintores/:id/fotos', exigePermissao('editar_extintor', 'Você não possui permissão para editar extintores.'), wrap(S.novaFotoExtintor));
r.delete('/fotos/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(S.excluirFoto));
r.post('/extintores', exigePermissao('cadastrar_extintor', 'Você não possui permissão para cadastrar extintores.'), wrap(S.criarExtintor));
r.put('/extintores/:id', exigePermissao('editar_extintor', 'Você não possui permissão para editar extintores.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Extintor' });
  const curRs = await db.execute({ sql: 'SELECT * FROM extintores WHERE id = ?', args: [id] });
  const cur = curRs.rows[0];
  if (!cur) throw new HttpErro(404, 'Extintor não encontrado.');
  const b = req.body || {};
  const v = await validaExtintor(b, cur);
  const agora = U.agoraLocalISO();

  const antes = {
    cliente_id: cur.cliente_id,
    tipo: cur.tipo,
    status: cur.status,
    capacidade: cur.capacidade,
    empresa_ultima_vistoria: cur.empresa_ultima_vistoria,
    data_ultima_vistoria: cur.data_ultima_vistoria,
    data_vencimento: cur.data_vencimento,
    proxima_vistoria: cur.proxima_vistoria,
    situacao_procedimento: cur.situacao_procedimento,
    local: cur.local,
    cep: cur.cep,
    endereco: cur.endereco,
    numero: cur.numero,
    complemento: cur.complemento,
    bairro: cur.bairro,
    cidade: cur.cidade,
    uf: cur.uf,
  };
  const depois = {
    cliente_id: v.cliente_id,
    tipo: v.tipo,
    status: v.status,
    capacidade: v.capacidade,
    empresa_ultima_vistoria: v.empresa_ultima_vistoria,
    data_ultima_vistoria: v.data_ultima_vistoria,
    data_vencimento: v.data_vencimento,
    proxima_vistoria: v.proxima_vistoria,
    situacao_procedimento: v.situacao_procedimento,
    ...v.loc,
  };

  await db.batch([
    {
      sql: `UPDATE extintores
            SET cliente_id=?, tipo=?, status=?, capacidade=?,
                empresa_ultima_vistoria=?, data_ultima_vistoria=?, data_vencimento=?,
                proxima_vistoria=?, situacao_procedimento=?, ${S.SQL_LOC}
            WHERE id=?`,
      args: [
        v.cliente_id, v.tipo, v.status, v.capacidade,
        v.empresa_ultima_vistoria, v.data_ultima_vistoria, v.data_vencimento,
        v.proxima_vistoria, v.situacao_procedimento, ...S.argsLoc(v.loc), id,
      ],
    },
    {
      sql: `INSERT INTO extintores_historico(
              extintor_id, usuario_id, usuario_nome, usuario_perfil, usuario_codigo,
              acao, criado_em, dados_anteriores_json, dados_novos_json
            ) VALUES (?,?,?,?,?,?,?,?,?)`,
      args: [
        id, req.user.id, req.user.nome, req.user.perfil, req.user.codigo_apelido || null,
        'edicao', agora, JSON.stringify(antes), JSON.stringify(depois),
      ],
    },
  ], 'write');
  res.json({ ok: true });
}));
r.delete('/extintores/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Extintor' });
  if (!(await existe('extintores', id))) throw new HttpErro(404, 'Extintor não encontrado.');
  // exclui o extintor e todo o histórico dele (tudo ou nada)
  await db.batch([
    { sql: 'DELETE FROM fotos WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM manutencoes WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM vistorias WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM os_extintores WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM extintores_novidades WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM extintores_historico WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM extintores_envios_motorista WHERE extintor_id = ?', args: [id] },
    { sql: 'DELETE FROM extintores WHERE id = ?', args: [id] },
  ], 'write');
  res.json({ ok: true });
}));

/* ================= CLIENTES ================= */
async function validaCliente(b, idAtual = null) {
  const nome = texto(b.nome, { nome: 'Nome', obrig: true, max: 100 });
  const email = texto(b.email, { nome: 'E-mail', max: 100 });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpErro(400, 'E-mail inválido.');
  const dup = await db.execute({ sql: 'SELECT id FROM clientes WHERE LOWER(nome) = LOWER(?)', args: [nome] });
  if (dup.rows.some((x) => x.id !== idAtual)) throw new HttpErro(409, 'Já existe um cliente com esse nome.');
  return { nome, email, telefone: texto(b.telefone, { nome: 'Telefone', max: 30 }), ...U.endereco(b) };
}
r.get('/clientes', wrap(S.listarClientes));
r.get('/clientes/:id', wrap(S.detalheCliente));
r.post('/clientes', exigePermissao('editar_clientes', 'Você não possui permissão para editar clientes.'), wrap(async (req, res) => {
  const v = await validaCliente(req.body || {});
  const x = await db.execute({
    sql: 'INSERT INTO clientes(nome, telefone, email, cep, endereco, numero, complemento, bairro, cidade, uf) VALUES (?,?,?,?,?,?,?,?,?,?)',
    args: [v.nome, v.telefone, v.email, v.cep, v.endereco, v.numero, v.complemento, v.bairro, v.cidade, v.uf],
  });
  res.status(201).json({ id: Number(x.lastInsertRowid) });
}));
r.put('/clientes/:id', exigePermissao('editar_clientes', 'Você não possui permissão para editar clientes.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Cliente' });
  if (!(await existe('clientes', id))) throw new HttpErro(404, 'Cliente não encontrado.');
  const v = await validaCliente(req.body || {}, id);
  await db.execute({
    sql: 'UPDATE clientes SET nome=?, telefone=?, email=?, cep=?, endereco=?, numero=?, complemento=?, bairro=?, cidade=?, uf=? WHERE id=?',
    args: [v.nome, v.telefone, v.email, v.cep, v.endereco, v.numero, v.complemento, v.bairro, v.cidade, v.uf, id],
  });
  res.json({ ok: true });
}));
r.delete('/clientes/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Cliente' });
  if (!(await existe('clientes', id))) throw new HttpErro(404, 'Cliente não encontrado.');
  // exclui o cliente com seus extintores (e históricos), ordens de serviço (e comprovantes) e vencimentos (tudo ou nada)
  const EXT = '(SELECT id FROM extintores WHERE cliente_id = ?)', OSS = '(SELECT id FROM ordens_servico WHERE cliente_id = ?)';
  await db.batch([
    { sql: `DELETE FROM fotos WHERE extintor_id IN ${EXT} OR os_id IN ${OSS}`, args: [id, id] },
    { sql: `DELETE FROM manutencoes WHERE extintor_id IN ${EXT}`, args: [id] },
    { sql: `DELETE FROM vistorias WHERE extintor_id IN ${EXT}`, args: [id] },
    { sql: `DELETE FROM os_extintores WHERE extintor_id IN ${EXT} OR os_id IN ${OSS}`, args: [id, id] },
    { sql: `DELETE FROM extintores_novidades WHERE extintor_id IN ${EXT}`, args: [id] },
    { sql: `DELETE FROM extintores_historico WHERE extintor_id IN ${EXT}`, args: [id] },
    { sql: `DELETE FROM extintores_envios_motorista WHERE extintor_id IN ${EXT}`, args: [id] },
    { sql: `DELETE FROM comprovantes WHERE os_id IN ${OSS}`, args: [id] },
    { sql: 'DELETE FROM ordens_servico WHERE cliente_id = ?', args: [id] },
    { sql: 'DELETE FROM extintores WHERE cliente_id = ?', args: [id] },
    { sql: 'DELETE FROM vencimentos WHERE cliente_id = ?', args: [id] },
    { sql: 'UPDATE reservas_linhas SET cliente_id = NULL WHERE cliente_id = ?', args: [id] },
    { sql: 'DELETE FROM reservas_emprestimos WHERE cliente_id = ?', args: [id] },
    { sql: 'DELETE FROM clientes WHERE id = ?', args: [id] },
  ], 'write');
  res.json({ ok: true });
}));

/* ================= ORDENS DE SERVIÇO ================= */
async function validaOS(b) {
  const cliente_id = inteiro(b.cliente_id, { nome: 'Cliente', obrig: true });
  if (!(await existe('clientes', cliente_id))) throw new HttpErro(400, 'Cliente não encontrado.');
  const motorista_id = inteiro(b.motorista_id, { nome: 'Motorista' });
  if (motorista_id && !(await contar("SELECT COUNT(*) AS n FROM usuarios WHERE id = ? AND perfil = 'motorista'", [motorista_id]))) {
    throw new HttpErro(400, 'Motorista não encontrado.');
  }
  const veiculo_id = inteiro(b.veiculo_id, { nome: 'Veículo' });
  if (veiculo_id && !(await existe('veiculos', veiculo_id))) throw new HttpErro(400, 'Veículo não encontrado.');
  const hora_inicio = hora(b.hora_inicio, { nome: 'Hora inicial' });
  const hora_fim = hora(b.hora_fim, { nome: 'Hora final' });
  if (hora_inicio && hora_fim && hora_fim < hora_inicio) throw new HttpErro(400, 'A hora final deve ser depois da inicial.');
  return {
    cliente_id, motorista_id, veiculo_id, hora_inicio, hora_fim,
    tipo: opcao(b.tipo, TIPOS_OS, { nome: 'Tipo' }),
    status: opcao(b.status, STATUS_OS, { nome: 'Status', padrao: 'pendente' }),
    data: data(b.data, { nome: 'Data', obrig: true }),
    descricao: texto(b.descricao, { nome: 'Descrição', max: 300 }),
    ordem_rota: inteiro(b.ordem_rota, { nome: 'Ordem na rota', min: 1, max: 99 }),
  };
}
// Extintores atendidos pela OS (códigos separados por vírgula). Devem ser do mesmo cliente da OS.
async function idsExtintores(valor, clienteId) {
  const codigos = [...new Set(String(valor || '').split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const ids = [];
  for (const c of codigos) {
    const x = await db.execute({ sql: 'SELECT id, cliente_id FROM extintores WHERE codigo = ?', args: [c] });
    if (!x.rows.length) throw new HttpErro(400, `Extintor ${c} não encontrado.`);
    if (x.rows[0].cliente_id !== clienteId) throw new HttpErro(400, `O extintor ${c} pertence a outro cliente.`);
    ids.push(x.rows[0].id);
  }
  return ids;
}
const vincula = (osId, ids) => db.batch([
  { sql: 'DELETE FROM os_extintores WHERE os_id = ?', args: [osId] },
  ...ids.map((e) => ({ sql: 'INSERT INTO os_extintores(os_id, extintor_id) VALUES (?, ?)', args: [osId, e] })),
], 'write');

r.get('/os', wrap(S.listarOS));
r.post('/os', wrap(async (req, res) => {
  const v = await validaOS(req.body || {});
  const ids = await idsExtintores((req.body || {}).extintores, v.cliente_id);
  const n = Number((await db.execute("SELECT MAX(CAST(SUBSTR(numero, 4) AS INTEGER)) AS n FROM ordens_servico WHERE numero LIKE 'OS-%'")).rows[0].n || 0);
  const numero = 'OS-' + String(n + 1).padStart(4, '0');
  if (!v.ordem_rota && v.motorista_id) {
    v.ordem_rota = (await contar('SELECT COUNT(*) AS n FROM ordens_servico WHERE motorista_id = ? AND data = ?', [v.motorista_id, v.data])) + 1;
  }
  const x = await db.execute({
    sql: `INSERT INTO ordens_servico(numero, cliente_id, tipo, status, data, hora_inicio, hora_fim, motorista_id, ordem_rota, descricao, veiculo_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    args: [numero, v.cliente_id, v.tipo, v.status, v.data, v.hora_inicio, v.hora_fim, v.motorista_id, v.ordem_rota, v.descricao, v.veiculo_id],
  });
  await vincula(Number(x.lastInsertRowid), ids);
  res.status(201).json({ id: Number(x.lastInsertRowid), numero });
}));
r.put('/os/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'OS' });
  if (!(await existe('ordens_servico', id))) throw new HttpErro(404, 'Ordem de serviço não encontrada.');
  const v = await validaOS(req.body || {});
  const ids = await idsExtintores((req.body || {}).extintores, v.cliente_id);
  await db.execute({
    sql: `UPDATE ordens_servico SET cliente_id=?, tipo=?, status=?, data=?, hora_inicio=?, hora_fim=?, motorista_id=?, ordem_rota=?, descricao=?, veiculo_id=? WHERE id=?`,
    args: [v.cliente_id, v.tipo, v.status, v.data, v.hora_inicio, v.hora_fim, v.motorista_id, v.ordem_rota, v.descricao, v.veiculo_id, id],
  });
  await vincula(id, ids);
  res.json({ ok: true });
}));
r.delete('/os/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'OS' });
  if (!(await existe('ordens_servico', id))) throw new HttpErro(404, 'Ordem de serviço não encontrada.');
  await db.batch([
    { sql: 'DELETE FROM comprovantes WHERE os_id = ?', args: [id] },
    { sql: 'DELETE FROM os_extintores WHERE os_id = ?', args: [id] },
    { sql: 'UPDATE fotos SET os_id = NULL WHERE os_id = ?', args: [id] },
    { sql: 'DELETE FROM ordens_servico WHERE id = ?', args: [id] },
  ], 'write');
  res.json({ ok: true });
}));

/* ================= RELATÓRIOS ================= */
const NOME_STATUS = { em_dia: 'Em dia', em_atraso: 'Em atraso', inativo: 'Inativo', pendente: 'Pendente', em_andamento: 'Em andamento', concluida: 'Concluída', conforme: 'Conforme', nao_conforme: 'Não conforme' };
const fd = (s) => (s ? s.split('-').reverse().join('/') : '');
const nm = (s) => NOME_STATUS[s] || s || '';

r.get('/relatorios/:tipo', exigePermissao('ver_exportar_relatorios', 'Você não possui permissão para ver e exportar relatórios.'), wrap(async (req, res) => {
  const hoje = hojeISO();
  const cfg = await U.getConfig();
  const empresa_nome = cfg.empresa_nome || 'Extinsul Extintores Ltda.';
  const de = data(req.query.de, { nome: 'Data inicial' }) || somaDias(-30);
  const ate = data(req.query.ate, { nome: 'Data final' }) || hoje;
  const tipo = req.params.tipo;
  const listaMeses = String(req.query.meses || '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => /^\d{4}-\d{2}$/.test(m));
  const incluirVencidos = req.query.incluir_vencidos === '1' || req.query.incluir_vencidos === 'true';

  let out;
  if (tipo === 'extintores') {
    await U.atualizaAtrasos();
    const args = []; const onde = [];
    if (req.query.status) { onde.push('e.status = ?'); args.push(req.query.status); }
    if (listaMeses.length && incluirVencidos) {
      const ph = listaMeses.map(() => '?').join(',');
      onde.push(`(substr(COALESCE(e.data_vencimento, ''), 1, 7) IN (${ph}) OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (${ph}) OR (e.status != 'inativo' AND (e.status = 'em_atraso' OR COALESCE(e.data_vencimento, e.proxima_vistoria) < ?)))`);
      args.push(...listaMeses, ...listaMeses, hoje);
    } else if (listaMeses.length) {
      const ph = listaMeses.map(() => '?').join(',');
      onde.push(`(substr(COALESCE(e.data_vencimento, ''), 1, 7) IN (${ph}) OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (${ph}))`);
      args.push(...listaMeses, ...listaMeses);
    } else if (incluirVencidos && !req.query.status) {
      onde.push("e.status != 'inativo'");
    }
    const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
    const x = linhas(await db.execute({
      sql: `SELECT e.id, e.codigo, c.nome AS cliente, e.tipo, e.capacidade, e.local, e.status,
              e.proxima_vistoria, COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
              e.verificado_envio, e.enviado_motorista_id, e.enviado_em, um.nome AS enviado_motorista_nome,
              e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, ${U.COLS_END_CLIENTE}
            FROM extintores e
            JOIN clientes c ON c.id = e.cliente_id
            LEFT JOIN usuarios um ON um.id = e.enviado_motorista_id
            ${W}
            ORDER BY c.nome, e.codigo`,
      args,
    })).map((e) => {
      const comEnd = U.enderecoExtintor(e);
      const venc = comEnd.data_vencimento || comEnd.proxima_vistoria || null;
      const proxAnt = venc ? U.subtrairMesesISO(venc, 1) : (comEnd.proxima_vistoria || null);
      return {
        ...comEnd,
        data_vencimento: venc,
        proxima_vistoria: proxAnt,
        verificado_envio: Number(comEnd.verificado_envio || 0) === 1,
        enviado_motorista_id: comEnd.enviado_motorista_id ? Number(comEnd.enviado_motorista_id) : null,
        envio_estado: estadoEnvio(comEnd),
      };
    });
    out = {
      titulo: listaMeses.length
        ? `Relatório de extintores (${listaMeses.join(', ')}${incluirVencidos ? ' + vencidos' : ''})`
        : 'Relatório de extintores',
      empresa_nome,
      colunas: ['Código', 'Cliente', 'Tipo', 'Capacidade', 'Local', 'Endereço', 'Status', 'Vencimento', 'Próx. vistoria'],
      linhas: x.map((e) => [e.codigo, e.cliente, e.tipo, e.capacidade || '', e.local || '', e.endereco_texto, nm(e.status), fd(e.data_vencimento), fd(e.proxima_vistoria)]),
      itens: x.map((e) => ({
        id: e.id,
        codigo: e.codigo,
        cliente: e.cliente,
        tipo: e.tipo,
        capacidade: e.capacidade || '',
        local: e.local || '',
        endereco_texto: e.endereco_texto,
        status: e.status,
        data_vencimento: e.data_vencimento,
        proxima_vistoria: e.proxima_vistoria,
        verificado_envio: e.verificado_envio,
        enviado_motorista_id: e.enviado_motorista_id,
        enviado_motorista_nome: e.enviado_motorista_nome || null,
        enviado_em: e.enviado_em || null,
        envio_estado: e.envio_estado,
      })),
      resumo: [{ rotulo: 'Total', valor: x.length }, { rotulo: 'Em dia', valor: x.filter((e) => e.status === 'em_dia').length }, { rotulo: 'Em atraso', valor: x.filter((e) => e.status === 'em_atraso').length }],
    };
  } else if (tipo === 'os') {
    const x = linhas(await db.execute({ sql: `${S.SELECT_OS} WHERE o.data BETWEEN ? AND ? ORDER BY o.data, o.numero`, args: [de, ate] }));
    out = {
      titulo: `Ordens de serviço de ${fd(de)} a ${fd(ate)}`,
      empresa_nome,
      colunas: ['Nº OS', 'Cliente', 'Tipo', 'Status', 'Data', 'Motorista'],
      linhas: x.map((o) => [o.numero, o.cliente, o.tipo, nm(o.status), fd(o.data), o.motorista || '']),
      resumo: [{ rotulo: 'Total', valor: x.length }, { rotulo: 'Pendentes', valor: x.filter((o) => o.status === 'pendente').length }, { rotulo: 'Em andamento', valor: x.filter((o) => o.status === 'em_andamento').length }, { rotulo: 'Concluídas', valor: x.filter((o) => o.status === 'concluida').length }],
    };
  } else if (tipo === 'vistorias') {
    const x = linhas(await db.execute({
      sql: `SELECT v.data, e.codigo, c.nome AS cliente, u.nome AS operador, v.resultado, v.observacao FROM vistorias v
            JOIN extintores e ON e.id = v.extintor_id JOIN clientes c ON c.id = e.cliente_id
            LEFT JOIN usuarios u ON u.id = v.operador_id WHERE v.data BETWEEN ? AND ? ORDER BY v.data, v.id`,
      args: [de, ate],
    }));
    const ok = x.filter((v) => v.resultado === 'conforme').length;
    out = {
      titulo: `Vistorias de ${fd(de)} a ${fd(ate)}`,
      empresa_nome,
      colunas: ['Data', 'Extintor', 'Cliente', 'Operador', 'Resultado', 'Observação'],
      linhas: x.map((v) => [fd(v.data), v.codigo, v.cliente, v.operador || '', nm(v.resultado), v.observacao || '']),
      resumo: [{ rotulo: 'Total', valor: x.length }, { rotulo: 'Conformes', valor: ok }, { rotulo: 'Não conformes', valor: x.length - ok }, { rotulo: 'Conformidade', valor: x.length ? Math.round((ok / x.length) * 100) + '%' : '—' }],
    };
  } else if (tipo === 'vencimentos') {
    await U.atualizaAtrasos();
    const args = [];
    const onde = ["e.status != 'inativo'"];
    let titulo = '';
    if (listaMeses.length && incluirVencidos) {
      const ph = listaMeses.map(() => '?').join(',');
      onde.push(`(substr(COALESCE(e.data_vencimento, ''), 1, 7) IN (${ph}) OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (${ph}) OR e.status = 'em_atraso' OR COALESCE(e.data_vencimento, e.proxima_vistoria) < ?)`);
      args.push(...listaMeses, ...listaMeses, hoje);
      titulo = `Vencimentos (${listaMeses.join(', ')} + vencidos)`;
    } else if (listaMeses.length) {
      const ph = listaMeses.map(() => '?').join(',');
      onde.push(`(substr(COALESCE(e.data_vencimento, ''), 1, 7) IN (${ph}) OR substr(COALESCE(e.proxima_vistoria, ''), 1, 7) IN (${ph}))`);
      args.push(...listaMeses, ...listaMeses);
      titulo = `Vencimentos (${listaMeses.join(', ')})`;
    } else {
      const ini = req.query.de ? de : hoje;
      const fim = req.query.ate ? ate : somaDias(30);
      if (incluirVencidos) {
        onde.push("(COALESCE(e.data_vencimento, e.proxima_vistoria) <= ? OR e.status = 'em_atraso')");
        args.push(fim);
        titulo = `Vencimentos até ${fd(fim)} (com vencidos)`;
      } else {
        onde.push('((COALESCE(e.data_vencimento, e.proxima_vistoria) BETWEEN ? AND ?) OR (e.proxima_vistoria BETWEEN ? AND ?))');
        args.push(ini, fim, ini, fim);
        titulo = `Vencimentos de ${fd(ini)} a ${fd(fim)}`;
      }
    }
    const x = linhas(await db.execute({
      sql: `SELECT e.id, e.codigo, c.nome AS cliente, e.tipo, e.capacidade, e.local, e.status,
                   e.proxima_vistoria, COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.verificado_envio, e.enviado_motorista_id, e.enviado_em, um.nome AS enviado_motorista_nome,
                   e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, ${U.COLS_END_CLIENTE}
            FROM extintores e
            JOIN clientes c ON c.id = e.cliente_id
            LEFT JOIN usuarios um ON um.id = e.enviado_motorista_id
            WHERE ${onde.join(' AND ')}
            ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria), e.codigo`,
      args,
    })).map((e) => {
      const comEnd = U.enderecoExtintor(e);
      const venc = comEnd.data_vencimento || comEnd.proxima_vistoria || null;
      const proxAnt = venc ? U.subtrairMesesISO(venc, 1) : (comEnd.proxima_vistoria || null);
      return {
        ...comEnd,
        data_vencimento: venc,
        proxima_vistoria: proxAnt,
        verificado_envio: Number(comEnd.verificado_envio || 0) === 1,
        enviado_motorista_id: comEnd.enviado_motorista_id ? Number(comEnd.enviado_motorista_id) : null,
        envio_estado: estadoEnvio(comEnd),
      };
    });
    out = {
      titulo,
      empresa_nome,
      colunas: ['Vencimento', 'Próx. vistoria', 'Extintor', 'Cliente', 'Tipo', 'Local', 'Status'],
      linhas: x.map((e) => [fd(e.data_vencimento), fd(e.proxima_vistoria), e.codigo, e.cliente, e.tipo, e.local || '', nm(e.status)]),
      itens: x.map((e) => ({
        id: e.id,
        codigo: e.codigo,
        cliente: e.cliente,
        tipo: e.tipo,
        capacidade: e.capacidade || '',
        local: e.local || '',
        endereco_texto: e.endereco_texto,
        status: e.status,
        data_vencimento: e.data_vencimento,
        proxima_vistoria: e.proxima_vistoria,
        verificado_envio: e.verificado_envio,
        enviado_motorista_id: e.enviado_motorista_id,
        enviado_motorista_nome: e.enviado_motorista_nome || null,
        enviado_em: e.enviado_em || null,
        envio_estado: e.envio_estado,
      })),
      resumo: [{ rotulo: 'Extintores a vencer', valor: x.length }],
    };
  } else if (tipo === 'manutencoes') {
    const x = linhas(await db.execute({
      sql: `SELECT m.data, e.codigo, c.nome AS cliente, m.tipo, m.descricao, m.custo, u.nome AS operador FROM manutencoes m
            JOIN extintores e ON e.id = m.extintor_id JOIN clientes c ON c.id = e.cliente_id
            LEFT JOIN usuarios u ON u.id = m.operador_id WHERE m.data BETWEEN ? AND ? ORDER BY m.data, m.id`,
      args: [de, ate],
    }));
    const total = x.reduce((s, m) => s + (m.custo || 0), 0);
    out = {
      titulo: `Manutenções de ${fd(de)} a ${fd(ate)}`,
      empresa_nome,
      colunas: ['Data', 'Extintor', 'Cliente', 'Tipo', 'Descrição', 'Custo (R$)', 'Operador'],
      linhas: x.map((m) => [fd(m.data), m.codigo, m.cliente, m.tipo, m.descricao || '', m.custo != null ? m.custo.toFixed(2).replace('.', ',') : '', m.operador || '']),
      resumo: [{ rotulo: 'Manutenções', valor: x.length }, { rotulo: 'Custo total', valor: 'R$ ' + total.toFixed(2).replace('.', ',') }],
    };
  } else if (tipo === 'clientes') {
    const x = linhas(await db.execute(`SELECT c.nome, c.cidade, c.telefone,
        (SELECT COUNT(*) FROM extintores e WHERE e.cliente_id = c.id AND e.status != 'inativo') AS ext,
        (SELECT COUNT(*) FROM extintores e WHERE e.cliente_id = c.id AND e.status = 'em_atraso') AS atraso
        FROM clientes c ORDER BY c.nome`));
    out = {
      titulo: 'Resumo por cliente',
      empresa_nome,
      colunas: ['Cliente', 'Cidade', 'Telefone', 'Extintores', 'Em atraso'],
      linhas: x.map((c) => [c.nome, c.cidade || '', c.telefone || '', c.ext, c.atraso]),
      resumo: [{ rotulo: 'Clientes', valor: x.length }],
    };
  } else {
    throw new HttpErro(404, 'Relatório não encontrado.');
  }
  res.json(out);
}));

/* ================= FUNCIONÁRIOS ================= */
async function syncPecasPreferenciaUsuario(usuarioId, ativo) {
  await db.execute({
    sql: `INSERT INTO pecas_preferencias_usuario(usuario_id, recebe_alertas, atualizado_em)
          VALUES (?, ?, ?)
          ON CONFLICT(usuario_id) DO UPDATE SET
            recebe_alertas = excluded.recebe_alertas,
            atualizado_em = excluded.atualizado_em`,
    args: [usuarioId, ativo ? 1 : 0, new Date().toISOString()],
  });
}

r.get('/funcionarios', wrap(async (req, res) => {
  if (!req.user.gerente_master && (!req.user.permissoes || req.user.permissoes.editar_funcionarios !== true)) {
    throw new HttpErro(403, 'Você não possui permissão para visualizar ou gerenciar funcionários.');
  }
  const args = []; let W = '';
  if (req.query.q) { W = 'WHERE (nome LIKE ? OR COALESCE(codigo_apelido, \'\') LIKE ?)'; args.push(like(req.query.q), like(req.query.q)); }
  const x = linhas(await db.execute({
    sql: `SELECT u.id, u.nome, u.perfil, u.ativo, u.codigo_apelido,
                 COALESCE(u.disponivel, 1) AS disponivel,
                 COALESCE(u.gerente_master, 0) AS gerente_master,
                 u.permissoes_json,
                 p.recebe_alertas AS pecas_alertas
          FROM usuarios u
          LEFT JOIN pecas_preferencias_usuario p ON p.usuario_id = u.id
          ${W ? W.replace(/\b(nome|codigo_apelido)\b/g, 'u.$1') : ''}
          ORDER BY u.ativo DESC, u.perfil, u.nome`,
    args,
  })).map((u) => {
    const ehMaster = u.perfil === 'gerente' && Number(u.gerente_master || 0) === 1;
    const perm = U.normalizarPermissoes(u.permissoes_json, {
      perfil: u.perfil,
      gerente_master: ehMaster,
      recebeAlertasPecas: u.pecas_alertas !== null && u.pecas_alertas !== undefined ? Number(u.pecas_alertas) === 1 : null,
    });
    return {
      id: u.id,
      nome: u.nome,
      perfil: u.perfil,
      ativo: u.ativo,
      codigo_apelido: u.codigo_apelido || null,
      disponivel: Number(u.disponivel ?? 1) === 1,
      gerente_master: ehMaster,
      permissoes: perm,
    };
  });
  res.json({ itens: x, total: x.length, page: 1, paginas: 1 });
}));
r.post('/funcionarios', exigePermissao('editar_funcionarios', 'Você não possui permissão para cadastrar ou editar funcionários.'), wrap(async (req, res) => {
  const b = req.body || {};
  const nome = texto(b.nome, { nome: 'Nome', obrig: true, max: 100 });
  const perfil = opcao(b.perfil, PERFIS, { nome: 'Perfil' });
  const pin = String(b.pin || '');
  if (!PIN_REGEX.test(pin)) throw new HttpErro(400, 'O novo PIN deve ter de 6 a 12 números.');
  if (await pinEmUso(pin)) throw new HttpErro(409, 'Esse PIN já está em uso. Escolha outro.');

  if (perfil === 'gerente' && !req.user.gerente_master) {
    throw new HttpErro(403, 'Somente o Gerente Master pode cadastrar contas de gerente.');
  }

  const codigoRaw = texto(b.codigo_apelido, { nome: 'Código ou apelido', max: 30 });
  const codigo_apelido = codigoRaw ? codigoRaw.toUpperCase() : null;
  const disponivel = perfil === 'motorista'
    ? (b.disponivel === false || b.disponivel === 0 || b.disponivel === '0' ? 0 : 1)
    : 1;

  const querMaster = b.gerente_master === true || b.gerente_master === 1 || b.gerente_master === '1';
  if ((querMaster || b.permissoes !== undefined) && !req.user.gerente_master) {
    throw new HttpErro(403, 'Somente o Gerente Master pode configurar permissões ou definir outro Master.');
  }
  const gerente_master = perfil === 'gerente' && querMaster ? 1 : 0;
  const permissoes = U.normalizarPermissoes(b.permissoes || {}, { perfil, gerente_master });

  const x = await db.execute({
    sql: `INSERT INTO usuarios(nome, perfil, pin_hash, pin_cifrado, ativo, codigo_apelido, disponivel, gerente_master, permissoes_json, token_version)
          VALUES (?,?,?,NULL,1,?,?,?,?,1)`,
    args: [nome, perfil, hashPin(pin), codigo_apelido, disponivel, gerente_master, JSON.stringify(permissoes)],
  });
  const novoId = Number(x.lastInsertRowid);
  if (perfil === 'gerente') {
    await syncPecasPreferenciaUsuario(novoId, permissoes.mod_pecas === true);
  }
  res.status(201).json({ id: novoId });
}));
r.put('/funcionarios/:id', exigePermissao('editar_funcionarios', 'Você não possui permissão para editar funcionários.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Funcionário' });
  const curRs = await db.execute({ sql: 'SELECT * FROM usuarios WHERE id = ?', args: [id] });
  const cur = curRs.rows[0];
  if (!cur) throw new HttpErro(404, 'Funcionário não encontrado.');
  const b = req.body || {};
  const nome = texto(b.nome, { nome: 'Nome', obrig: true, max: 100 });
  const perfil = opcao(b.perfil, PERFIS, { nome: 'Perfil' });
  const ativo = b.ativo === false || b.ativo === 0 || b.ativo === '0' ? 0 : 1;
  if (id === req.user.id && (perfil !== 'gerente' || !ativo)) throw new HttpErro(400, 'Você não pode remover seu próprio acesso de gerente.');

  const ehMasterAtual = Number(cur.gerente_master || 0) === 1;
  if (!req.user.gerente_master && (ehMasterAtual || cur.perfil === 'gerente' || perfil === 'gerente')) {
    throw new HttpErro(403, 'Somente o Gerente Master pode criar ou alterar contas de gerente.');
  }

  const codigo_apelido = b.codigo_apelido !== undefined
    ? (texto(b.codigo_apelido, { nome: 'Código ou apelido', max: 30 })?.toUpperCase() || null)
    : (cur.codigo_apelido || null);
  const disponivel = perfil === 'motorista'
    ? (b.disponivel !== undefined ? (b.disponivel === false || b.disponivel === 0 || b.disponivel === '0' ? 0 : 1) : Number(cur.disponivel ?? 1))
    : 1;

  let gerente_master = ehMasterAtual && perfil === 'gerente' ? 1 : 0;
  if (b.gerente_master !== undefined) {
    const querMaster = b.gerente_master === true || b.gerente_master === 1 || b.gerente_master === '1';
    if (querMaster !== ehMasterAtual) {
      if (!req.user.gerente_master) {
        throw new HttpErro(403, 'Somente o Gerente Master pode alterar o status de Master.');
      }
      gerente_master = perfil === 'gerente' && querMaster ? 1 : 0;
    }
  }
  if (ehMasterAtual && (!gerente_master || !ativo || perfil !== 'gerente')) {
    const totalMasters = await contar("SELECT COUNT(*) AS n FROM usuarios WHERE perfil = 'gerente' AND ativo = 1 AND gerente_master = 1", []);
    if (totalMasters <= 1) {
      throw new HttpErro(400, 'Não é possível remover ou inativar o único Gerente Master ativo do sistema.');
    }
  }

  let permissoesJson = cur.permissoes_json;
  let permNormalizada = U.normalizarPermissoes(cur.permissoes_json, { perfil, gerente_master });
  if (b.permissoes !== undefined) {
    const novaPerm = U.normalizarPermissoes(b.permissoes, { perfil, gerente_master });
    const mudou = JSON.stringify(novaPerm) !== JSON.stringify(permNormalizada);
    if (mudou && !req.user.gerente_master) {
      throw new HttpErro(403, 'Somente o Gerente Master pode configurar permissões.');
    }
    permNormalizada = novaPerm;
    permissoesJson = JSON.stringify(novaPerm);
  } else if (perfil !== cur.perfil || gerente_master !== (ehMasterAtual ? 1 : 0)) {
    permNormalizada = U.normalizarPermissoes(cur.permissoes_json, { perfil, gerente_master });
    permissoesJson = JSON.stringify(permNormalizada);
  }

  const args = [nome, perfil, ativo, codigo_apelido, disponivel, gerente_master, permissoesJson];
  let sets = 'nome=?, perfil=?, ativo=?, codigo_apelido=?, disponivel=?, gerente_master=?, permissoes_json=?';
  const deveRevogarSessao = Boolean(b.pin) || !ativo || perfil !== cur.perfil || gerente_master !== (ehMasterAtual ? 1 : 0);
  if (b.pin) {
    const pin = String(b.pin);
    if (!PIN_REGEX.test(pin)) throw new HttpErro(400, 'O novo PIN deve ter de 6 a 12 números.');
    if (await pinEmUso(pin, id)) throw new HttpErro(409, 'Esse PIN já está em uso. Escolha outro.');
    sets += ', pin_hash=?, pin_cifrado=NULL'; args.push(hashPin(pin));
  }
  if (deveRevogarSessao) {
    sets += ', token_version = COALESCE(token_version, 1) + 1';
  }
  args.push(id);
  await db.execute({ sql: `UPDATE usuarios SET ${sets} WHERE id=?`, args });
  if (perfil === 'gerente') {
    await syncPecasPreferenciaUsuario(id, permNormalizada.mod_pecas === true);
  }
  res.json({ ok: true });
}));
r.delete('/funcionarios/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Funcionário' });
  const curRs = await db.execute({ sql: 'SELECT id, perfil, ativo, gerente_master FROM usuarios WHERE id = ?', args: [id] });
  if (!curRs.rows.length) throw new HttpErro(404, 'Funcionário não encontrado.');
  if (id === req.user.id) throw new HttpErro(400, 'Você não pode excluir o seu próprio usuário.');
  const ehMasterAlvo = Number(curRs.rows[0].gerente_master || 0) === 1;
  if (!req.user.gerente_master && (ehMasterAlvo || curRs.rows[0].perfil === 'gerente')) {
    throw new HttpErro(403, 'Somente o Gerente Master pode excluir ou desativar contas de gerente.');
  }
  if (ehMasterAlvo && Number(curRs.rows[0].ativo || 0) === 1) {
    const totalMasters = await contar("SELECT COUNT(*) AS n FROM usuarios WHERE perfil = 'gerente' AND ativo = 1 AND gerente_master = 1", []);
    if (totalMasters <= 1) throw new HttpErro(400, 'Não é possível excluir o único Gerente Master ativo.');
  }
  const refs = (await contar('SELECT COUNT(*) AS n FROM vistorias WHERE operador_id = ?', [id]))
    + (await contar('SELECT COUNT(*) AS n FROM manutencoes WHERE operador_id = ?', [id]))
    + (await contar('SELECT COUNT(*) AS n FROM fotos WHERE operador_id = ?', [id]))
    + (await contar('SELECT COUNT(*) AS n FROM ordens_servico WHERE motorista_id = ?', [id]))
    + (await contar('SELECT COUNT(*) AS n FROM comprovantes WHERE motorista_id = ?', [id]))
    + (await contar('SELECT COUNT(*) AS n FROM reservas_emprestimos WHERE motorista_id = ?', [id]))
    + (await contar('SELECT COUNT(*) AS n FROM extintores_envios_motorista WHERE motorista_id = ? OR enviado_por_id = ?', [id, id]));
  await db.execute({ sql: 'UPDATE veiculos SET motorista_id = NULL WHERE motorista_id = ?', args: [id] });
  if (refs) {
    await db.execute({ sql: 'UPDATE usuarios SET ativo = 0, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?', args: [id] });
    return res.json({ ok: true, inativado: true });
  }
  await db.batch([
    { sql: 'UPDATE reservas_tabelas SET criado_por = NULL WHERE criado_por = ?', args: [id] },
    { sql: 'DELETE FROM pecas_preferencias_usuario WHERE usuario_id = ?', args: [id] },
    { sql: 'DELETE FROM pecas_notificacoes_lidas WHERE usuario_id = ?', args: [id] },
    { sql: 'DELETE FROM extintores_alertas_vistos WHERE usuario_id = ?', args: [id] },
    { sql: 'DELETE FROM usuarios WHERE id = ?', args: [id] },
  ], 'write');
  res.json({ ok: true, inativado: false });
}));

/* ================= VEÍCULOS ================= */
async function validaVeiculo(b, idAtual = null) {
  let placa = texto(b.placa, { nome: 'Placa', obrig: true, max: 8 }).toUpperCase();
  if (!/^[A-Z0-9-]{6,8}$/.test(placa)) throw new HttpErro(400, 'Placa inválida.');
  const dup = await db.execute({ sql: 'SELECT id FROM veiculos WHERE placa = ?', args: [placa] });
  if (dup.rows.some((x) => x.id !== idAtual)) throw new HttpErro(409, 'Já existe um veículo com essa placa.');
  const motorista_id = inteiro(b.motorista_id, { nome: 'Motorista' });
  if (motorista_id && !(await contar("SELECT COUNT(*) AS n FROM usuarios WHERE id = ? AND perfil = 'motorista'", [motorista_id]))) {
    throw new HttpErro(400, 'Motorista não encontrado.');
  }
  return {
    placa, motorista_id,
    modelo: texto(b.modelo, { nome: 'Modelo', obrig: true, max: 60 }),
    ano: inteiro(b.ano, { nome: 'Ano', min: 1980, max: 2100 }),
    km_atual: inteiro(b.km_atual, { nome: 'Quilometragem', min: 0, max: 5000000 }) ?? 0,
    status: opcao(b.status, STATUS_VEIC, { nome: 'Status', padrao: 'disponivel' }),
  };
}
r.get('/veiculos', wrap(async (req, res) => {
  const args = []; let W = '';
  if (req.query.q) { W = 'WHERE (v.placa LIKE ? OR v.modelo LIKE ?)'; args.push(like(req.query.q), like(req.query.q)); }
  const x = linhas(await db.execute({
    sql: `SELECT v.id, v.placa, v.modelo, v.ano, v.km_atual, v.status, v.motorista_id, u.nome AS motorista
          FROM veiculos v LEFT JOIN usuarios u ON u.id = v.motorista_id ${W} ORDER BY v.placa`, args,
  }));
  res.json({ itens: x, total: x.length, page: 1, paginas: 1 });
}));
r.post('/veiculos', wrap(async (req, res) => {
  const v = await validaVeiculo(req.body || {});
  if (v.motorista_id) await db.execute({ sql: 'UPDATE veiculos SET motorista_id = NULL WHERE motorista_id = ?', args: [v.motorista_id] });
  const x = await db.execute({
    sql: 'INSERT INTO veiculos(placa, modelo, ano, km_atual, status, motorista_id) VALUES (?,?,?,?,?,?)',
    args: [v.placa, v.modelo, v.ano, v.km_atual, v.status, v.motorista_id],
  });
  res.status(201).json({ id: Number(x.lastInsertRowid) });
}));
r.put('/veiculos/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Veículo' });
  if (!(await existe('veiculos', id))) throw new HttpErro(404, 'Veículo não encontrado.');
  const v = await validaVeiculo(req.body || {}, id);
  if (v.motorista_id) await db.execute({ sql: 'UPDATE veiculos SET motorista_id = NULL WHERE motorista_id = ? AND id != ?', args: [v.motorista_id, id] });
  await db.execute({
    sql: 'UPDATE veiculos SET placa=?, modelo=?, ano=?, km_atual=?, status=?, motorista_id=? WHERE id=?',
    args: [v.placa, v.modelo, v.ano, v.km_atual, v.status, v.motorista_id, id],
  });
  res.json({ ok: true });
}));
r.delete('/veiculos/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Veículo' });
  if (!(await existe('veiculos', id))) throw new HttpErro(404, 'Veículo não encontrado.');
  await db.batch([
    { sql: 'UPDATE ordens_servico SET veiculo_id = NULL WHERE veiculo_id = ?', args: [id] },
    { sql: 'DELETE FROM veiculos WHERE id = ?', args: [id] },
  ], 'write');
  res.json({ ok: true });
}));

/* ================= CONFIGURAÇÕES & E-MAIL MENSAL ================= */
r.get('/config', wrap(async (req, res) => res.json(await U.getConfig())));
r.put('/config', wrap(async (req, res) => {
  const b = req.body || {};
  const atual = await U.getConfig();
  if (b.email_mensal_destinatario !== undefined) {
    if (!req.user.permissoes || req.user.permissoes.configurar_email !== true) {
      throw new HttpErro(403, 'Você não possui permissão para configurar o envio mensal por e-mail.');
    }
  }
  const email = b.empresa_email !== undefined ? texto(b.empresa_email, { nome: 'E-mail', max: 100 }) : atual.empresa_email;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpErro(400, 'E-mail inválido.');

  const emailMensal = b.email_mensal_destinatario !== undefined
    ? texto(b.email_mensal_destinatario, { nome: 'E-mail para envio mensal', max: 120 })
    : atual.email_mensal_destinatario;
  if (emailMensal && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailMensal)) {
    throw new HttpErro(400, 'E-mail de envio mensal inválido.');
  }

  const v = {
    empresa_nome: b.empresa_nome !== undefined ? texto(b.empresa_nome, { nome: 'Nome da empresa', obrig: true, max: 100 }) : atual.empresa_nome,
    empresa_telefone: b.empresa_telefone !== undefined ? (texto(b.empresa_telefone, { nome: 'Telefone', max: 30 }) || '') : atual.empresa_telefone,
    empresa_email: email || '',
    dias_alerta: b.dias_alerta !== undefined ? String(inteiro(b.dias_alerta, { nome: 'Dias de alerta', obrig: true, min: 1, max: 60 })) : String(atual.dias_alerta),
    intervalo_vistoria_dias: b.intervalo_vistoria_dias !== undefined ? String(inteiro(b.intervalo_vistoria_dias, { nome: 'Intervalo de vistoria', obrig: true, min: 30, max: 730 })) : String(atual.intervalo_vistoria_dias),
    email_mensal_destinatario: emailMensal || '',
  };
  await db.batch(Object.entries(v).map(([k, val]) => ({
    sql: 'INSERT INTO configuracoes(chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor', args: [k, val],
  })), 'write');
  res.json({ ok: true, configuracoes: v });
}));

r.get('/email-mensal/previa', wrap(async (req, res) => {
  if (!req.user.permissoes || (req.user.permissoes.configurar_email !== true && req.user.permissoes.mod_extintores !== true)) {
    throw new HttpErro(403, 'Você não possui permissão para visualizar a prévia do envio mensal.');
  }
  await U.atualizaAtrasos();
  const cfg = await U.getConfig();
  const hoje = hojeISO();
  const esteMes = hoje.slice(0, 7);
  const proxMes = U.adicionarMesesISO(`${esteMes}-01`, 1).slice(0, 7);
  const rs = await db.execute({
    sql: `SELECT e.id, e.codigo, e.tipo, e.status, e.local,
                 COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                 e.proxima_vistoria, c.nome AS cliente
          FROM extintores e
          JOIN clientes c ON c.id = e.cliente_id
          WHERE e.status != 'inativo'
            AND (
              e.status = 'em_atraso'
              OR COALESCE(e.data_vencimento, e.proxima_vistoria) < ?
              OR substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) IN (?, ?)
            )
          ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria) ASC, e.codigo ASC
          LIMIT 200`,
    args: [hoje, esteMes, proxMes],
  });
  const itens = linhas(rs);
  const origem = process.env.APP_URL || req.headers.origin || `${req.protocol}://${req.get('host')}`;
  res.json({
    email_mensal_destinatario: cfg.email_mensal_destinatario || '',
    empresa_nome: cfg.empresa_nome || 'Extinsul Extintores Ltda.',
    login_url: `${String(origem).replace(/\/+$/, '')}/`,
    provedor_configurado: false,
    aviso_servico_externo: 'O envio automático mensal ainda não está ativo porque falta configurar um provedor de envio de e-mail (SMTP/API) e um agendador externo no servidor. O destinatário foi salvo com segurança.',
    resumo: {
      total: itens.length,
      vencidos: itens.filter((i) => i.status === 'em_atraso' || (i.data_vencimento && i.data_vencimento < hoje)).length,
      este_mes: itens.filter((i) => String(i.data_vencimento || '').slice(0, 7) === esteMes).length,
      proximo_mes: itens.filter((i) => String(i.data_vencimento || '').slice(0, 7) === proxMes).length,
    },
    itens,
  });
}));

/* ================= ESTOQUE (usado pelo app de terminal em C++) ================= */
// Quantidade só muda por movimentação (entrada/saída): o trigger do banco aplica o saldo e o CHECK impede negativo.
async function validaProduto(b, idAtual = null) {
  let codigo = texto(b.codigo, { nome: 'Código', max: 30 });
  if (codigo) {
    codigo = codigo.toUpperCase();
    const dup = await db.execute({ sql: 'SELECT id FROM produtos WHERE codigo = ?', args: [codigo] });
    if (dup.rows.some((x) => x.id !== idAtual)) throw new HttpErro(409, 'Já existe um produto com esse código.');
  }
  return {
    codigo: codigo || null,
    nome: texto(b.nome, { nome: 'Nome', obrig: true, max: 100 }),
    descricao: texto(b.descricao, { nome: 'Descrição', max: 300 }),
    unidade: texto(b.unidade, { nome: 'Unidade', max: 10 }) || 'un',
    valor_unitario: decimal(b.valor_unitario, { nome: 'Valor unitário', min: 0, max: 100000000 }) ?? 0,
  };
}
r.get('/estoque', wrap(async (req, res) => {
  const p = paginacao(req);
  const args = []; let W = '';
  if (req.query.q) { W = 'WHERE (nome LIKE ? OR codigo LIKE ?)'; args.push(like(req.query.q), like(req.query.q)); }
  const [tot, x] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n FROM produtos ${W}`, args }),
    db.execute({ sql: `SELECT id, codigo, nome, descricao, unidade, quantidade, valor_unitario, ativo, criado_em, atualizado_em FROM produtos ${W} ORDER BY nome LIMIT ? OFFSET ?`, args: [...args, p.limit, p.offset] }),
  ]);
  res.json(resposta(linhas(x), Number(tot.rows[0].n), p));
}));
r.get('/estoque/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Produto' });
  const x = await db.execute({ sql: 'SELECT id, codigo, nome, descricao, unidade, quantidade, valor_unitario, ativo, criado_em, atualizado_em FROM produtos WHERE id = ?', args: [id] });
  if (!x.rows.length) throw new HttpErro(404, 'Produto não encontrado.');
  const m = await db.execute({
    sql: `SELECT m.id, m.tipo, m.quantidade, m.observacao, m.criado_em, u.nome AS usuario FROM estoque_movimentacoes m
          LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.produto_id = ? ORDER BY m.id DESC LIMIT 50`, args: [id],
  });
  res.json({ produto: linhas(x)[0], movimentacoes: linhas(m) });
}));
r.post('/estoque', wrap(async (req, res) => {
  const v = await validaProduto(req.body || {});
  const inicial = inteiro((req.body || {}).quantidade_inicial, { nome: 'Quantidade inicial', min: 0, max: 100000000 }) || 0;
  const x = await db.execute({
    sql: 'INSERT INTO produtos(codigo, nome, descricao, unidade, valor_unitario) VALUES (?,?,?,?,?)',
    args: [v.codigo, v.nome, v.descricao, v.unidade, v.valor_unitario],
  });
  const id = Number(x.lastInsertRowid);
  if (inicial > 0) {
    await db.execute({ sql: "INSERT INTO estoque_movimentacoes(produto_id, tipo, quantidade, usuario_id, observacao) VALUES (?, 'entrada', ?, ?, 'Estoque inicial')", args: [id, inicial, req.user.id] });
  }
  res.status(201).json({ id });
}));
r.put('/estoque/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Produto' });
  if (!(await existe('produtos', id))) throw new HttpErro(404, 'Produto não encontrado.');
  const v = await validaProduto(req.body || {}, id);
  const ativo = (req.body || {}).ativo === false || (req.body || {}).ativo === 0 ? 0 : 1;
  await db.execute({ sql: 'UPDATE produtos SET codigo=?, nome=?, descricao=?, unidade=?, valor_unitario=?, ativo=? WHERE id=?', args: [v.codigo, v.nome, v.descricao, v.unidade, v.valor_unitario, ativo, id] });
  res.json({ ok: true });
}));
r.post('/estoque/:id/movimentos', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Produto' });
  const b = req.body || {};
  const tipo = opcao(b.tipo, ['entrada', 'saida'], { nome: 'Tipo' });
  const qtd = inteiro(b.quantidade, { obrig: true, nome: 'Quantidade', min: 1, max: 100000000 });
  const atual = await db.execute({ sql: 'SELECT quantidade FROM produtos WHERE id = ?', args: [id] });
  if (!atual.rows.length) throw new HttpErro(404, 'Produto não encontrado.');
  if (tipo === 'saida' && Number(atual.rows[0].quantidade) < qtd) throw new HttpErro(409, `Saldo insuficiente (disponível: ${atual.rows[0].quantidade}).`);
  try {
    await db.execute({ sql: 'INSERT INTO estoque_movimentacoes(produto_id, tipo, quantidade, usuario_id, observacao) VALUES (?,?,?,?,?)', args: [id, tipo, qtd, req.user.id, texto(b.observacao, { nome: 'Observação', max: 200 })] });
  } catch (e) {
    if (/CHECK/i.test(String(e.message))) throw new HttpErro(409, 'Saldo insuficiente.');   // outra saída chegou antes
    throw e;
  }
  const n = await db.execute({ sql: 'SELECT quantidade FROM produtos WHERE id = ?', args: [id] });
  res.status(201).json({ ok: true, quantidade: Number(n.rows[0].quantidade) });
}));

/* ================= RESERVAS (TABELAS E EMPRÉSTIMOS) ================= */
async function confereClientesReservas(lista) {
  const ids = [...new Set(lista.map((l) => l.cliente_id).filter((x) => x !== null))];
  if (!ids.length) return;
  const ach = await db.execute({
    sql: `SELECT id FROM clientes WHERE id IN (${ids.map(() => '?').join(',')})`,
    args: ids,
  });
  if (ach.rows.length !== ids.length) {
    throw new HttpErro(400, 'Um ou mais clientes informados nas linhas não foram encontrados.');
  }
}

async function carregaTabelaReservas(id) {
  const t = await db.execute({
    sql: 'SELECT id, nome, criado_em, data_criacao, horario_criacao, atualizado_em FROM reservas_tabelas WHERE id = ?',
    args: [id],
  });
  if (!t.rows.length) throw new HttpErro(404, 'Tabela de reservas não encontrada.');
  const ls = await db.execute({
    sql: `SELECT l.id, l.ordem, l.numero, l.codigo_reserva, l.motivo, l.motivo_texto, l.movimentacao, l.cliente_id, c.nome AS cliente
          FROM reservas_linhas l
          LEFT JOIN clientes c ON c.id = l.cliente_id
          WHERE l.tabela_id = ?
          ORDER BY l.ordem`,
    args: [id],
  });
  return { tabela: { ...t.rows[0] }, linhas: linhas(ls) };
}

r.get('/reservas-codigos', wrap(async (_req, res) => {
  const x = await db.execute('SELECT id, codigo, descricao, ativo, criado_em FROM reservas_codigos WHERE ativo = 1 ORDER BY codigo ASC');
  res.json({ itens: linhas(x) });
}));

r.post('/reservas-codigos', wrap(async (req, res) => {
  const b = req.body || {};
  const codigo = texto(b.codigo, { nome: 'Código do reserva', obrig: true, max: 40 }).toUpperCase();
  if (!/^[A-Z0-9._/-]{1,40}$/.test(codigo)) {
    throw new HttpErro(400, 'Código inválido (use letras, números, ponto, barra ou hífen).');
  }
  const descricao = texto(b.descricao, { nome: 'Descrição', max: 120 });
  const dup = await db.execute({ sql: 'SELECT id FROM reservas_codigos WHERE UPPER(codigo) = UPPER(?)', args: [codigo] });
  if (dup.rows.length) throw new HttpErro(409, `O código ${codigo} já está cadastrado.`);
  const ins = await db.execute({
    sql: 'INSERT INTO reservas_codigos(codigo, descricao, ativo, criado_em, criado_por) VALUES (?,?,1,?,?)',
    args: [codigo, descricao, U.agoraLocalISO(), req.user.id],
  });
  res.status(201).json({ id: Number(ins.lastInsertRowid), codigo, descricao });
}));

r.delete('/reservas-codigos/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Código', min: 1 });
  if (!(await existe('reservas_codigos', id))) throw new HttpErro(404, 'Código não encontrado.');
  await db.execute({ sql: 'DELETE FROM reservas_codigos WHERE id = ?', args: [id] });
  res.json({ ok: true });
}));

r.get('/reservas', wrap(async (_req, res) => {
  const x = await db.execute(`
    SELECT t.id, t.nome, t.criado_em, t.data_criacao, t.horario_criacao, t.atualizado_em,
           COUNT(l.id) AS reservas,
           SUM(CASE WHEN l.movimentacao = 'Vai' THEN 1 ELSE 0 END) AS indo,
           SUM(CASE WHEN l.movimentacao = 'Retornou' THEN 1 ELSE 0 END) AS retornados,
           SUM(CASE WHEN l.motivo = 'E' THEN 1 ELSE 0 END) AS estragados,
           SUM(CASE WHEN l.motivo = 'V' THEN 1 ELSE 0 END) AS vencidos,
           SUM(CASE WHEN l.motivo = 'P' THEN 1 ELSE 0 END) AS com_problema,
           SUM(CASE WHEN l.motivo = 'O' THEN 1 ELSE 0 END) AS outros
    FROM reservas_tabelas t
    LEFT JOIN reservas_linhas l ON l.tabela_id = t.id
    GROUP BY t.id
    ORDER BY t.criado_em DESC, t.id DESC`);
  const itens = linhas(x).map((row) => ({
    ...row,
    reservas: Number(row.reservas || 0),
    indo: Number(row.indo || 0),
    retornados: Number(row.retornados || 0),
    estragados: Number(row.estragados || 0),
    vencidos: Number(row.vencidos || 0),
    com_problema: Number(row.com_problema || 0),
    outros: Number(row.outros || 0),
  }));
  res.json({ itens });
}));

r.get('/reservas/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Tabela', min: 1 });
  res.json(await carregaTabelaReservas(id));
}));

r.post('/reservas', wrap(async (req, res) => {
  const v = R.validaTabelaReservas(req.body || {});
  await confereClientesReservas(v.linhas);
  const ts = R.agoraReservaSP();
  const ins = await db.execute({
    sql: `INSERT INTO reservas_tabelas(nome, criado_em, data_criacao, horario_criacao, criado_por)
          VALUES (?,?,?,?,?)`,
    args: [v.nome, ts.criado_em, ts.data_criacao, ts.horario_criacao, req.user.id],
  });
  const tabelaId = Number(ins.lastInsertRowid);
  if (v.linhas.length) {
    try {
      await db.batch([
        { sql: 'UPDATE reservas_tabelas SET atualizado_em = ? WHERE id = ?', args: [ts.criado_em, tabelaId] },
        ...v.linhas.map((l) => ({
          sql: 'INSERT INTO reservas_linhas(tabela_id, ordem, numero, codigo_reserva, motivo, motivo_texto, movimentacao, cliente_id) VALUES (?,?,?,?,?,?,?,?)',
          args: [tabelaId, l.ordem, l.numero, l.codigo_reserva || null, l.motivo, l.motivo_texto || null, l.movimentacao, l.cliente_id],
        })),
      ], 'write');
    } catch (e) {
      await db.execute({ sql: 'DELETE FROM reservas_tabelas WHERE id = ?', args: [tabelaId] }).catch(() => {});
      if (/UNIQUE/i.test(String(e.message))) throw new HttpErro(409, 'Há números de reserva repetidos na tabela.');
      throw e;
    }
  }
  res.status(201).json(await carregaTabelaReservas(tabelaId));
}));

r.put('/reservas/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Tabela', min: 1 });
  if (!(await existe('reservas_tabelas', id))) throw new HttpErro(404, 'Tabela de reservas não encontrada.');
  const v = R.validaTabelaReservas(req.body || {});
  await confereClientesReservas(v.linhas);
  const agora = new Date().toISOString();
  try {
    await db.batch([
      { sql: 'UPDATE reservas_tabelas SET nome = ?, atualizado_em = ? WHERE id = ?', args: [v.nome, agora, id] },
      { sql: 'DELETE FROM reservas_linhas WHERE tabela_id = ?', args: [id] },
      ...v.linhas.map((l) => ({
        sql: 'INSERT INTO reservas_linhas(tabela_id, ordem, numero, codigo_reserva, motivo, motivo_texto, movimentacao, cliente_id) VALUES (?,?,?,?,?,?,?,?)',
        args: [id, l.ordem, l.numero, l.codigo_reserva || null, l.motivo, l.motivo_texto || null, l.movimentacao, l.cliente_id],
      })),
    ], 'write');
  } catch (e) {
    if (/UNIQUE/i.test(String(e.message))) throw new HttpErro(409, 'Há números de reserva repetidos na tabela.');
    throw e;
  }
  res.json(await carregaTabelaReservas(id));
}));

r.delete('/reservas/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Tabela', min: 1 });
  if (!(await existe('reservas_tabelas', id))) throw new HttpErro(404, 'Tabela de reservas não encontrada.');
  await db.batch([
    { sql: 'DELETE FROM reservas_linhas WHERE tabela_id = ?', args: [id] },
    { sql: 'DELETE FROM reservas_tabelas WHERE id = ?', args: [id] },
  ], 'write');
  res.json({ ok: true });
}));

r.get('/reservas-emprestimos', wrap(async (req, res) => {
  const p = paginacao(req);
  const onde = [], args = [];
  if (req.query.status === 'aberto') onde.push('e.devolvido_em IS NULL');
  else if (req.query.status === 'devolvido') onde.push('e.devolvido_em IS NOT NULL');
  if (req.query.q) {
    const q = like(req.query.q);
    onde.push('(CAST(e.numero_reserva AS TEXT) LIKE ? OR COALESCE(e.codigo_reserva, \'\') LIKE ? OR c.nome LIKE ? OR u.nome LIKE ?)');
    args.push(q, q, q, q);
  }
  const W = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
  const base = `FROM reservas_emprestimos e
                JOIN clientes c ON c.id = e.cliente_id
                JOIN usuarios u ON u.id = e.motorista_id ${W}`;
  const [tot, x] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n ${base}`, args }),
    db.execute({
      sql: `SELECT e.id, e.numero_reserva, e.codigo_reserva, e.cliente_id, c.nome AS cliente,
                   e.motorista_id, u.nome AS motorista, e.criado_em, e.devolvido_em
            ${base}
            ORDER BY (e.devolvido_em IS NULL) DESC, e.id DESC
            LIMIT ? OFFSET ?`,
      args: [...args, p.limit, p.offset],
    }),
  ]);
  res.json(resposta(linhas(x), Number(tot.rows[0].n), p));
}));

r.put('/reservas-emprestimos/:id/devolver', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Empréstimo', min: 1 });
  const atual = await db.execute({
    sql: 'SELECT id, devolvido_em FROM reservas_emprestimos WHERE id = ?',
    args: [id],
  });
  if (!atual.rows.length) throw new HttpErro(404, 'Empréstimo não encontrado.');
  if (atual.rows[0].devolvido_em !== null) throw new HttpErro(409, 'Este empréstimo já foi devolvido.');
  const rUp = await db.execute({
    sql: "UPDATE reservas_emprestimos SET devolvido_em = datetime('now') WHERE id = ? AND devolvido_em IS NULL",
    args: [id],
  });
  if (!rUp.rowsAffected) throw new HttpErro(409, 'Este empréstimo já foi devolvido.');
  res.json({ ok: true });
}));

r.delete('/reservas-emprestimos/:id', exigePermissao('excluir_registros', 'Você não possui permissão para excluir registros.'), wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Empréstimo', min: 1 });
  if (!(await existe('reservas_emprestimos', id))) throw new HttpErro(404, 'Empréstimo não encontrado.');
  await db.execute({ sql: 'DELETE FROM reservas_emprestimos WHERE id = ?', args: [id] });
  res.json({ ok: true });
}));

/* ================= PEÇAS (Peças Global + Travas e Cordões + Alertas) ================= */
r.use('/pecas', P.rotasGerente());

module.exports = r;

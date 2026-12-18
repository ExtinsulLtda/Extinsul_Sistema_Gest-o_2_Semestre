// API do MOTORISTA (Etapas 1, 2 e 3):
// - Unificação de envios aprovados pelo gerente + OS antigas em Rota e Pedidos
// - Limite de 15 paradas ativas na rota + cache de rotas no servidor (OSM/OSRM + suporte Google Maps)
// - Visitas por ID de cliente (máx. 10, bloqueio na 11ª) e status personalizados
// - Comprovantes pós-conclusão + reservas avulsas + envio ao sino do gerente
// - Clientes com ID imutável, arquivamento e alertas mensais dia 1
// - Reservas por lote (até 3 por registro) com validação estrita de código do cliente
const express = require('express');
const db = require('./db');
const U = require('./util');
const R = require('./reservas');
const RotasSrv = require('./rotas');
const { exige } = require('./auth');

const { wrap, HttpErro, linhas, texto, inteiro, data, hora, opcao, hojeISO, agoraLocalISO, paginacao, resposta, like } = U;
const r = express.Router();
r.use(exige('motorista'));

const LIMITE_ROTAS_ATIVAS = 15;
const LIMITE_VISITAS_CLIENTE = 10;
const MOTIVOS_VISITA = ['Fechado', 'Sem responsável', 'Recusou coleta', 'Endereço errado', 'Outro'];

const contar = async (sql, args) => Number((await db.execute({ sql, args })).rows[0].n);
const hhmm = () => new Date().toLocaleTimeString('en-GB', { timeZone: U.TZ, hour: '2-digit', minute: '2-digit', hour12: false }).replace(/^24:/, '00:');

async function clienteVinculadoAoMotorista(motoristaId, clienteId) {
  const rs = await db.execute({
    sql: `SELECT 1 FROM clientes c
          WHERE c.id = ?
            AND (
              EXISTS (SELECT 1 FROM ordens_servico o WHERE o.cliente_id = c.id AND o.motorista_id = ?)
              OR EXISTS (SELECT 1 FROM extintores_envios_motorista ev JOIN extintores e ON e.id = ev.extintor_id WHERE e.cliente_id = c.id AND ev.motorista_id = ?)
              OR EXISTS (SELECT 1 FROM reservas_emprestimos re WHERE re.cliente_id = c.id AND re.motorista_id = ?)
              OR EXISTS (SELECT 1 FROM motorista_visitas_clientes mv WHERE mv.cliente_id = c.id AND mv.motorista_id = ?)
            )`,
    args: [clienteId, motoristaId, motoristaId, motoristaId, motoristaId],
  });
  return rs.rows.length > 0;
}

function brData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function lotePadraoHoje() {
  return `Lote ${brData(hojeISO())}`;
}

function parseHistorico(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function statusLegadoParaUnificado(statusOS) {
  if (statusOS === 'concluida') return 'concluido';
  if (statusOS === 'em_andamento') return 'em_andamento';
  return 'nao_iniciado';
}

function statusUnificadoParaOS(statusCodigo) {
  if (statusCodigo === 'concluido') return 'concluida';
  if (statusCodigo === 'em_andamento') return 'em_andamento';
  return 'pendente';
}

async function anexaDestinos(itens) {
  if (!itens.length) return itens;
  const ids = itens.map((o) => o.id);
  const res = await db.execute({
    sql: `SELECT oe.os_id, e.id AS extintor_id, e.codigo, e.situacao_procedimento, e.data_vencimento, e.proxima_vistoria,
                 e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, ${U.COLS_END_CLIENTE}
          FROM os_extintores oe
          JOIN extintores e ON e.id = oe.extintor_id
          JOIN clientes c ON c.id = e.cliente_id
          WHERE oe.os_id IN (${ids.map(() => '?').join(',')})
          ORDER BY e.codigo`,
    args: ids,
  });
  const porOS = new Map();
  linhas(res).forEach((x) => {
    const e = U.enderecoExtintor({ ...x });
    const bairroEfetivo = e.endereco_proprio ? (x.bairro || x.c_bairro || '') : (x.c_bairro || x.bairro || '');
    const lista = porOS.get(x.os_id) || [];
    lista.push({
      extintor_id: x.extintor_id,
      codigo: x.codigo,
      endereco_texto: e.endereco_texto || '',
      bairro: bairroEfetivo,
      vencimento: x.data_vencimento || x.proxima_vistoria || null,
      origem: e.endereco_proprio ? 'extintor' : 'cliente',
    });
    porOS.set(x.os_id, lista);
  });

  itens.forEach((o) => {
    const cliObj = U.doCliente(o);
    const doCliente = U.enderecoTexto(cliObj);
    const exts = porOS.get(o.id) || [];
    const destinosMap = new Map();
    exts.forEach((ex) => {
      if (!ex.endereco_texto) return;
      const cur = destinosMap.get(ex.endereco_texto);
      if (cur) cur.extintores.push(ex.codigo);
      else destinosMap.set(ex.endereco_texto, { endereco_texto: ex.endereco_texto, extintores: [ex.codigo], origem: ex.origem, bairro: ex.bairro });
    });
    const destinos = [...destinosMap.values()];
    if (!destinos.length && doCliente) {
      destinos.push({ endereco_texto: doCliente, extintores: [], origem: 'cliente', bairro: o.c_bairro || '' });
    }
    o.endereco_texto = (destinos[0] && destinos[0].endereco_texto) || doCliente || '';
    o.bairro = (destinos[0] && destinos[0].bairro) || o.c_bairro || '';
    o.destinos = destinos;
    o.extintor_vencimento = exts.map((x) => x.vencimento).filter(Boolean).sort()[0] || null;
    o.extintores_codigos = exts.map((x) => x.codigo);
    U.limpaPrefixo(o);
  });
  return itens;
}

async function veiculoDo(userId) {
  const v = await db.execute({ sql: 'SELECT id, placa, modelo, ano, km_atual, status FROM veiculos WHERE motorista_id = ? LIMIT 1', args: [userId] });
  return v.rows[0] ? { ...v.rows[0] } : null;
}

async function carregarStatusPersonalizados(motoristaId) {
  const rs = await db.execute({
    sql: 'SELECT id, nome, cor, criado_em FROM motorista_status_personalizados WHERE motorista_id = ? ORDER BY nome ASC',
    args: [motoristaId],
  });
  return linhas(rs);
}

async function carregarPedidosUnificados(motoristaId) {
  const [osRs, envRs, estadoRs, compRs, visitasRs, statusPers] = await Promise.all([
    db.execute({
      sql: `SELECT o.id, o.numero, o.cliente_id, c.nome AS cliente, c.telefone, ${U.COLS_END_CLIENTE},
                   o.tipo, o.status, o.data, o.hora_inicio, o.hora_fim, o.descricao, o.ordem_rota
            FROM ordens_servico o
            JOIN clientes c ON c.id = o.cliente_id
            WHERE o.motorista_id = ?
            ORDER BY o.data DESC, o.id DESC`,
      args: [motoristaId],
    }),
    db.execute({
      sql: `SELECT ev.id, ev.extintor_id, ev.enviado_por_nome, ev.observacao, ev.enviado_em, ev.lida_em,
                   e.codigo, e.tipo, e.capacidade, e.local, e.situacao_procedimento,
                   COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento, e.proxima_vistoria,
                   e.cliente_id, c.nome AS cliente, c.telefone,
                   e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf, ${U.COLS_END_CLIENTE}
            FROM extintores_envios_motorista ev
            JOIN extintores e ON e.id = ev.extintor_id
            JOIN clientes c ON c.id = e.cliente_id
            WHERE ev.motorista_id = ?
            ORDER BY ev.id DESC`,
      args: [motoristaId],
    }),
    db.execute({
      sql: 'SELECT * FROM motorista_pedidos_estado WHERE motorista_id = ?',
      args: [motoristaId],
    }),
    db.execute({
      sql: `SELECT id, tipo_origem, origem_id FROM motorista_comprovantes WHERE motorista_id = ? AND tipo_origem IN ('os', 'envio')
            UNION ALL
            SELECT id, 'os' AS tipo_origem, os_id AS origem_id FROM comprovantes WHERE motorista_id = ?`,
      args: [motoristaId, motoristaId],
    }),
    db.execute({
      sql: `SELECT v.id, v.cliente_id, v.origem, v.origem_id, v.data, v.hora, v.motivo, v.observacao, v.criado_em
            FROM motorista_visitas_clientes v
            WHERE v.motorista_id = ?
            ORDER BY v.id DESC`,
      args: [motoristaId],
    }),
    carregarStatusPersonalizados(motoristaId),
  ]);

  const osItens = await anexaDestinos(linhas(osRs));
  const estadoMap = new Map();
  linhas(estadoRs).forEach((pe) => estadoMap.set(`${pe.origem}:${pe.origem_id}`, pe));

  const compMap = new Map();
  linhas(compRs).forEach((cp) => {
    const k = `${cp.tipo_origem}:${cp.origem_id}`;
    if (!compMap.has(k)) compMap.set(k, Number(cp.id));
  });

  const visitasPorCliente = new Map();
  linhas(visitasRs).forEach((v) => {
    const arr = visitasPorCliente.get(v.cliente_id) || [];
    arr.push(v);
    visitasPorCliente.set(v.cliente_id, arr);
  });

  const statusPersMap = new Map(statusPers.map((s) => [Number(s.id), s]));

  const enderecosParaCache = [];
  const lista = [];

  for (const o of osItens) {
    const pe = estadoMap.get(`os:${o.id}`);
    const statusCodigo = pe ? pe.status_codigo : statusLegadoParaUnificado(o.status);
    const decisao = pe ? pe.decisao : (o.status === 'em_andamento' ? 'iniciado' : (o.status === 'concluida' ? 'iniciado' : 'pendente'));
    const emRotaAtiva = pe ? Number(pe.em_rota_ativa) === 1 : (o.status === 'em_andamento');
    const stPers = pe && pe.status_personalizado_id ? statusPersMap.get(Number(pe.status_personalizado_id)) : null;
    const visitasCli = visitasPorCliente.get(o.cliente_id) || [];
    if (o.endereco_texto) enderecosParaCache.push(o.endereco_texto);
    lista.push({
      chave: `os:${o.id}`,
      origem: 'os',
      origem_id: Number(o.id),
      codigo: o.numero,
      numero: o.numero,
      extintor_id: null,
      cliente_id: Number(o.cliente_id),
      cliente: o.cliente,
      telefone: o.telefone || null,
      bairro: o.bairro || '',
      endereco_texto: o.endereco_texto || '',
      destinos: o.destinos || [],
      servico: o.tipo,
      vencimento: o.extintor_vencimento || o.data || null,
      proxima_vistoria: null,
      data_os: o.data,
      hora_inicio: o.hora_inicio || null,
      hora_fim: o.hora_fim || null,
      liberado_em: o.data ? `${o.data}${o.hora_inicio ? 'T' + o.hora_inicio : ''}` : null,
      liberado_por: 'Gerente (OS)',
      observacao: o.descricao || null,
      decisao,
      em_rota_ativa: emRotaAtiva,
      ordem_rota: pe && pe.ordem_rota != null ? Number(pe.ordem_rota) : (o.ordem_rota != null ? Number(o.ordem_rota) : null),
      status_codigo: statusCodigo,
      status_rotulo: stPers ? stPers.nome : null,
      status_cor: stPers ? stPers.cor : null,
      status_personalizado_id: pe && pe.status_personalizado_id ? Number(pe.status_personalizado_id) : null,
      coleta_confirmada_em: pe ? pe.coleta_confirmada_em : null,
      coleta_observacao: pe ? pe.coleta_observacao : null,
      nota_conclusao: pe ? pe.nota_conclusao : null,
      concluido_em: pe ? pe.concluido_em : null,
      historico: parseHistorico(pe && pe.historico_json),
      comprovante_id: compMap.get(`os:${o.id}`) || null,
      visitas_total: visitasCli.length,
      visitas: visitasCli.slice(0, 10),
    });
  }

  for (const row of linhas(envRs)) {
    const bairroEf = row.endereco ? (row.bairro || row.c_bairro || '') : (row.c_bairro || row.bairro || '');
    const ev = U.enderecoExtintor({ ...row });
    const pe = estadoMap.get(`envio:${ev.id}`);
    const statusCodigo = pe ? pe.status_codigo : 'nao_iniciado';
    const decisao = pe ? pe.decisao : 'pendente';
    const emRotaAtiva = pe ? Number(pe.em_rota_ativa) === 1 : false;
    const stPers = pe && pe.status_personalizado_id ? statusPersMap.get(Number(pe.status_personalizado_id)) : null;
    const visitasCli = visitasPorCliente.get(ev.cliente_id) || [];
    if (ev.endereco_texto) enderecosParaCache.push(ev.endereco_texto);
    lista.push({
      chave: `envio:${ev.id}`,
      origem: 'envio',
      origem_id: Number(ev.id),
      codigo: ev.codigo,
      numero: ev.codigo,
      extintor_id: Number(ev.extintor_id),
      tipo_extintor: ev.tipo,
      capacidade: ev.capacidade || null,
      local: ev.local || null,
      cliente_id: Number(ev.cliente_id),
      cliente: ev.cliente,
      telefone: ev.telefone || null,
      bairro: bairroEf,
      endereco_texto: ev.endereco_texto || '',
      destinos: ev.endereco_texto ? [{ endereco_texto: ev.endereco_texto, extintores: [ev.codigo], origem: ev.endereco_proprio ? 'extintor' : 'cliente', bairro: bairroEf }] : [],
      servico: ev.situacao_procedimento || `${ev.tipo}${ev.capacidade ? ' · ' + ev.capacidade : ''} (Vistoria/Coleta)`,
      vencimento: ev.data_vencimento || ev.proxima_vistoria || null,
      proxima_vistoria: ev.proxima_vistoria || null,
      liberado_em: ev.enviado_em || null,
      liberado_por: ev.enviado_por_nome || 'Gerente',
      observacao: ev.observacao || null,
      lida_em: ev.lida_em || null,
      decisao,
      em_rota_ativa: emRotaAtiva,
      ordem_rota: pe && pe.ordem_rota != null ? Number(pe.ordem_rota) : null,
      status_codigo: statusCodigo,
      status_rotulo: stPers ? stPers.nome : null,
      status_cor: stPers ? stPers.cor : null,
      status_personalizado_id: pe && pe.status_personalizado_id ? Number(pe.status_personalizado_id) : null,
      coleta_confirmada_em: pe ? pe.coleta_confirmada_em : null,
      coleta_observacao: pe ? pe.coleta_observacao : null,
      nota_conclusao: pe ? pe.nota_conclusao : null,
      concluido_em: pe ? pe.concluido_em : null,
      historico: parseHistorico(pe && pe.historico_json),
      comprovante_id: compMap.get(`envio:${ev.id}`) || null,
      visitas_total: visitasCli.length,
      visitas: visitasCli.slice(0, 10),
    });
  }

  const coordsMap = await RotasSrv.buscarCoordsEmCache(enderecosParaCache);
  lista.forEach((p) => {
    const k = RotasSrv.normalizarEnderecoChave(p.endereco_texto);
    const c = k ? coordsMap.get(k) : null;
    p.coords = c ? c.pos : null;
    p.coords_aproximado = c ? c.aproximado : false;
  });

  return { lista, status_personalizados: statusPers };
}

async function obterPedidoMotorista(motoristaId, origem, id) {
  if (!['envio', 'os'].includes(origem)) {
    throw new HttpErro(400, 'Origem do pedido inválida.');
  }
  const { lista } = await carregarPedidosUnificados(motoristaId);
  const item = lista.find((p) => p.origem === origem && p.origem_id === id);
  if (!item) throw new HttpErro(404, 'Pedido não encontrado para este motorista.');
  return item;
}

async function salvarEstadoPedido(motoristaId, item, patch, eventoHist = null) {
  const curRs = await db.execute({
    sql: 'SELECT * FROM motorista_pedidos_estado WHERE motorista_id = ? AND origem = ? AND origem_id = ?',
    args: [motoristaId, item.origem, item.origem_id],
  });
  const cur = curRs.rows[0];
  const agora = agoraLocalISO();
  const hist = parseHistorico(cur ? cur.historico_json : null);
  if (eventoHist) hist.unshift({ em: agora, ...eventoHist });

  const decisao = patch.decisao !== undefined ? patch.decisao : (cur ? cur.decisao : item.decisao);
  const emRotaAtiva = patch.em_rota_ativa !== undefined ? (patch.em_rota_ativa ? 1 : 0) : (cur ? Number(cur.em_rota_ativa) : (item.em_rota_ativa ? 1 : 0));
  const ordemRota = patch.ordem_rota !== undefined ? patch.ordem_rota : (cur ? cur.ordem_rota : item.ordem_rota);
  const statusCodigo = patch.status_codigo !== undefined ? patch.status_codigo : (cur ? cur.status_codigo : item.status_codigo);
  const statusPersId = patch.status_personalizado_id !== undefined ? patch.status_personalizado_id : (cur ? cur.status_personalizado_id : item.status_personalizado_id);
  const coletaEm = patch.coleta_confirmada_em !== undefined ? patch.coleta_confirmada_em : (cur ? cur.coleta_confirmada_em : item.coleta_confirmada_em);
  const coletaObs = patch.coleta_observacao !== undefined ? patch.coleta_observacao : (cur ? cur.coleta_observacao : item.coleta_observacao);
  const notaConc = patch.nota_conclusao !== undefined ? patch.nota_conclusao : (cur ? cur.nota_conclusao : item.nota_conclusao);
  const concEm = patch.concluido_em !== undefined ? patch.concluido_em : (cur ? cur.concluido_em : item.concluido_em);

  await db.execute({
    sql: `INSERT INTO motorista_pedidos_estado(
            motorista_id, origem, origem_id, decisao, em_rota_ativa, ordem_rota,
            status_codigo, status_personalizado_id, coleta_confirmada_em, coleta_observacao,
            nota_conclusao, concluido_em, historico_json, atualizado_em
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(motorista_id, origem, origem_id) DO UPDATE SET
            decisao = excluded.decisao,
            em_rota_ativa = excluded.em_rota_ativa,
            ordem_rota = excluded.ordem_rota,
            status_codigo = excluded.status_codigo,
            status_personalizado_id = excluded.status_personalizado_id,
            coleta_confirmada_em = excluded.coleta_confirmada_em,
            coleta_observacao = excluded.coleta_observacao,
            nota_conclusao = excluded.nota_conclusao,
            concluido_em = excluded.concluido_em,
            historico_json = excluded.historico_json,
            atualizado_em = excluded.atualizado_em`,
    args: [
      motoristaId, item.origem, item.origem_id, decisao, emRotaAtiva, ordemRota,
      statusCodigo, statusPersId, coletaEm, coletaObs,
      notaConc, concEm, JSON.stringify(hist.slice(0, 40)), agora,
    ],
  });

  if (item.origem === 'os') {
    const osSt = statusUnificadoParaOS(statusCodigo);
    await db.execute({
      sql: 'UPDATE ordens_servico SET status = ?, hora_fim = CASE WHEN ? = \'concluida\' THEN COALESCE(hora_fim, ?) ELSE hora_fim END WHERE id = ? AND motorista_id = ?',
      args: [osSt, osSt, hhmm(), item.origem_id, motoristaId],
    });
  }
}

async function calcularNotificacoesMotorista(motoristaId) {
  const hoje = hojeISO();
  const mesAtual = hoje.slice(0, 7);
  const proxMes = U.adicionarMesesISO(`${mesAtual}-01`, 1).slice(0, 7);
  const horaSP = Number(hhmm().slice(0, 2));
  const turno = horaSP < 12 ? 'M' : 'T';
  const chaveMesVisto = `alerta_mensal:${mesAtual}`;
  const chaveTurnoVisto = `lembrete_turno:${hoje}:${turno}`;

  const [enviosRs, vencProxRs, estadosRs, confirmacoesRs] = await Promise.all([
    db.execute({
      sql: `SELECT ev.id, ev.extintor_id, ev.enviado_por_nome, ev.observacao, ev.enviado_em, ev.lida_em,
                   e.codigo, e.tipo, e.capacidade, e.local, COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.proxima_vistoria, c.nome AS cliente
            FROM extintores_envios_motorista ev
            JOIN extintores e ON e.id = ev.extintor_id
            JOIN clientes c ON c.id = e.cliente_id
            WHERE ev.motorista_id = ?
            ORDER BY (ev.lida_em IS NULL) DESC, ev.id DESC
            LIMIT 25`,
      args: [motoristaId],
    }),
    db.execute({
      sql: `SELECT DISTINCT e.id, e.codigo, e.tipo, e.capacidade, e.local,
                   COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.proxima_vistoria, c.id AS cliente_id, c.nome AS cliente
            FROM extintores_envios_motorista ev
            JOIN extintores e ON e.id = ev.extintor_id
            JOIN clientes c ON c.id = e.cliente_id
            WHERE ev.motorista_id = ?
              AND e.status != 'inativo'
              AND substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) = ?
            ORDER BY COALESCE(e.data_vencimento, e.proxima_vistoria) ASC`,
      args: [motoristaId, proxMes],
    }),
    db.execute({
      sql: 'SELECT chave, visto_em FROM motorista_notificacoes_estado WHERE usuario_id = ? AND chave IN (?, ?)',
      args: [motoristaId, chaveMesVisto, chaveTurnoVisto],
    }),
    db.execute({
      sql: `SELECT g.id, g.tipo, g.titulo, g.detalhes, g.confirmado_em, u.nome AS gerente_nome
            FROM gerente_notificacoes_motorista g
            LEFT JOIN usuarios u ON u.id = g.confirmado_por
            WHERE g.motorista_id = ? AND g.confirmado_em IS NOT NULL
            ORDER BY g.confirmado_em DESC
            LIMIT 20`,
      args: [motoristaId],
    }),
  ]);

  const envios = linhas(enviosRs);
  const novosEnvios = envios.filter((e) => !e.lida_em);
  const vencimentosProxMes = linhas(vencProxRs);
  const estMap = new Map(linhas(estadosRs).map((x) => [x.chave, x.visto_em]));
  const abertoNoMes = estMap.has(chaveMesVisto);
  const turnoConfirmado = estMap.has(chaveTurnoVisto);
  const lembreteAtivo = vencimentosProxMes.length > 0 && !abertoNoMes;
  const deveLembarAgora = lembreteAtivo && !turnoConfirmado;
  const confirmacoes = linhas(confirmacoesRs);
  const chaveConfVisto = `conf_gerente_visto`;
  const confEstadoRs = await db.execute({
    sql: 'SELECT visto_em FROM motorista_notificacoes_estado WHERE usuario_id = ? AND chave = ?',
    args: [motoristaId, chaveConfVisto],
  });
  const confVistoEm = confEstadoRs.rows[0]?.visto_em || '';
  const novasConf = confirmacoes.filter((c) => c.confirmado_em && c.confirmado_em > confVistoEm);

  return {
    mostrar_ponto: novosEnvios.length > 0 || lembreteAtivo || novasConf.length > 0,
    alerta_vermelho: lembreteAtivo,
    total_nao_lidas: novosEnvios.length + (lembreteAtivo ? vencimentosProxMes.length : 0) + novasConf.length,
    novos_extintores: envios,
    vencimentos_proximo_mes: {
      mes_referencia: proxMes,
      itens: vencimentosProxMes,
      aberto_no_mes: abertoNoMes,
      lembrete_ativo: lembreteAtivo,
      mostrar_lembrete_turno: deveLembarAgora,
      turno_atual: turno === 'M' ? 'Manhã' : 'Tarde',
      aviso_externo: 'Sem serviço externo de Web Push/cron, o lembrete 2x ao dia é exibido automaticamente enquanto o aplicativo estiver aberto.',
    },
    confirmacoes_gerente: confirmacoes,
  };
}

/* ================= DASHBOARD / INÍCIO ================= */
r.get('/dashboard', wrap(async (req, res) => {
  const hoje = hojeISO();
  const mesAtual = hoje.slice(0, 7);
  const [{ lista }, concluidasHoje, concluidasMes, reservasAbertas, veiculo, enviosRs, notificacoes] = await Promise.all([
    carregarPedidosUnificados(req.user.id),
    contar('SELECT COUNT(*) AS n FROM motorista_comprovantes WHERE motorista_id = ? AND data = ?', [req.user.id, hoje])
      .then(async (n) => n + await contar('SELECT COUNT(*) AS n FROM comprovantes WHERE motorista_id = ? AND data = ?', [req.user.id, hoje])),
    contar("SELECT COUNT(*) AS n FROM motorista_pedidos_estado WHERE motorista_id = ? AND status_codigo = 'concluido' AND substr(COALESCE(concluido_em, ''), 1, 7) = ?", [req.user.id, mesAtual]),
    contar('SELECT COUNT(*) AS n FROM reservas_emprestimos WHERE motorista_id = ? AND devolvido_em IS NULL', [req.user.id]),
    veiculoDo(req.user.id),
    db.execute({
      sql: `SELECT ev.id, ev.extintor_id, ev.enviado_por_nome, ev.observacao, ev.enviado_em, ev.lida_em,
                   e.codigo, e.tipo, e.capacidade, e.local, e.proxima_vistoria,
                   COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento,
                   e.cep, e.endereco, e.numero, e.complemento, e.bairro, e.cidade, e.uf,
                   c.nome AS cliente, ${U.COLS_END_CLIENTE}
            FROM extintores_envios_motorista ev
            JOIN extintores e ON e.id = ev.extintor_id
            JOIN clientes c ON c.id = e.cliente_id
            WHERE ev.motorista_id = ?
            ORDER BY (ev.lida_em IS NULL) DESC, ev.id DESC
            LIMIT 25`,
      args: [req.user.id],
    }),
    calcularNotificacoesMotorista(req.user.id),
  ]);

  const envios_extintores = linhas(enviosRs).map((row) => U.enderecoExtintor(row));
  const paradasAtivas = lista.filter((p) => p.em_rota_ativa && p.status_codigo !== 'concluido').slice(0, LIMITE_ROTAS_ATIVAS);
  const pendentes = lista.filter((p) => p.status_codigo === 'nao_iniciado').length;
  const emAndamento = lista.filter((p) => p.status_codigo === 'em_andamento').length;
  const concluidosTotal = lista.filter((p) => p.status_codigo === 'concluido').length;

  res.json({
    usuario_nome: req.user.nome,
    rota: paradasAtivas,
    paradas_ativas: paradasAtivas,
    pedidos_total: lista.length,
    clientes: new Set(lista.map((x) => x.cliente_id)).size,
    concluidas_hoje: concluidasHoje,
    concluidos_mes: concluidasMes,
    veiculo,
    envios_extintores,
    resumo: {
      total_pedidos: lista.length,
      pendentes,
      em_andamento: emAndamento,
      concluidos: concluidosTotal,
      concluidas_hoje: concluidasHoje,
      paradas_ativas: paradasAtivas.length,
      reservas_abertas: reservasAbertas,
    },
    notificacoes,
  });
}));

/* ================= NOTIFICAÇÕES DO MOTORISTA ================= */
r.get('/notificacoes', wrap(async (req, res) => {
  res.json(await calcularNotificacoesMotorista(req.user.id));
}));

r.post('/notificacoes/visto', wrap(async (req, res) => {
  const escopo = (req.body && req.body.tipo) || 'todos';
  const hoje = hojeISO();
  const mesAtual = hoje.slice(0, 7);
  const agora = agoraLocalISO();
  const horaSP = Number(hhmm().slice(0, 2));
  const turno = horaSP < 12 ? 'M' : 'T';

  const stmts = [];
  if (escopo === 'vencimentos' || escopo === 'todos') {
    stmts.push({
      sql: `INSERT INTO motorista_notificacoes_estado(usuario_id, chave, visto_em) VALUES (?, ?, ?)
            ON CONFLICT(usuario_id, chave) DO UPDATE SET visto_em = excluded.visto_em`,
      args: [req.user.id, `alerta_mensal:${mesAtual}`, agora],
    });
    stmts.push({
      sql: `INSERT INTO motorista_notificacoes_estado(usuario_id, chave, visto_em) VALUES (?, ?, ?)
            ON CONFLICT(usuario_id, chave) DO UPDATE SET visto_em = excluded.visto_em`,
      args: [req.user.id, `lembrete_turno:${hoje}:${turno}`, agora],
    });
  } else if (escopo === 'lembrete_turno') {
    stmts.push({
      sql: `INSERT INTO motorista_notificacoes_estado(usuario_id, chave, visto_em) VALUES (?, ?, ?)
            ON CONFLICT(usuario_id, chave) DO UPDATE SET visto_em = excluded.visto_em`,
      args: [req.user.id, `lembrete_turno:${hoje}:${turno}`, agora],
    });
  }
  if (escopo === 'confirmacoes' || escopo === 'todos') {
    stmts.push({
      sql: `INSERT INTO motorista_notificacoes_estado(usuario_id, chave, visto_em) VALUES (?, 'conf_gerente_visto', ?)
            ON CONFLICT(usuario_id, chave) DO UPDATE SET visto_em = excluded.visto_em`,
      args: [req.user.id, agora],
    });
  }
  if (escopo === 'envios' || escopo === 'todos') {
    stmts.push({
      sql: 'UPDATE extintores_envios_motorista SET lida_em = COALESCE(lida_em, ?) WHERE motorista_id = ?',
      args: [agora, req.user.id],
    });
  }
  if (stmts.length) await db.batch(stmts, 'write');
  res.json({ ok: true });
}));

r.put('/extintores-envios/:id/lida', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Envio', min: 1 });
  const rUp = await db.execute({
    sql: 'UPDATE extintores_envios_motorista SET lida_em = COALESCE(lida_em, ?) WHERE id = ? AND motorista_id = ?',
    args: [agoraLocalISO(), id, req.user.id],
  });
  if (!rUp.rowsAffected) throw new HttpErro(404, 'Notificação de envio não encontrada.');
  res.json({ ok: true });
}));

/* ================= ROTA E CACHE DE MAPA NO SERVIDOR ================= */
r.get('/rota', wrap(async (req, res) => {
  const { lista } = await carregarPedidosUnificados(req.user.id);
  const q = String(req.query.q || '').trim().toLowerCase();
  const clienteFiltro = String(req.query.cliente || '').trim().toLowerCase();
  const bairroFiltro = String(req.query.bairro || '').trim().toLowerCase();
  const clienteIdFiltro = req.query.cliente_id ? Number(req.query.cliente_id) : null;

  let itens = lista.filter((p) => p.status_codigo !== 'concluido');
  if (q) {
    itens = itens.filter((p) =>
      String(p.cliente || '').toLowerCase().includes(q)
      || String(p.bairro || '').toLowerCase().includes(q)
      || String(p.cliente_id) === q
      || String(p.codigo || '').toLowerCase().includes(q));
  }
  if (clienteFiltro) {
    itens = itens.filter((p) => String(p.cliente || '').toLowerCase().includes(clienteFiltro));
  }
  if (bairroFiltro) {
    itens = itens.filter((p) => String(p.bairro || '').toLowerCase().includes(bairroFiltro));
  }
  if (clienteIdFiltro && Number.isInteger(clienteIdFiltro)) {
    itens = itens.filter((p) => p.cliente_id === clienteIdFiltro);
  }

  const ativas = lista.filter((p) => p.em_rota_ativa && p.status_codigo !== 'concluido');
  res.json({
    data: hojeISO(),
    itens,
    ativas,
    total_ativas: ativas.length,
    limite_max: LIMITE_ROTAS_ATIVAS,
    bairros: [...new Set(lista.map((p) => p.bairro).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
  });
}));

r.put('/rota/ativar-lote', wrap(async (req, res) => {
  const b = req.body || {};
  const modo = b.modo || 'individual';
  const { lista } = await carregarPedidosUnificados(req.user.id);
  const abertos = lista.filter((p) => p.status_codigo !== 'concluido');
  const abertosMap = new Map(abertos.map((p) => [p.chave, p]));

  if (modo === 'limpar') {
    for (const item of abertos) {
      if (item.em_rota_ativa) {
        await salvarEstadoPedido(req.user.id, item, { em_rota_ativa: 0 }, { acao: 'rota_desativada', detalhe: 'Removida ao limpar rota' });
      }
    }
    return res.json({ ok: true, total_ativas: 0 });
  }

  if (modo === 'marcar_todas') {
    if (abertos.length > LIMITE_ROTAS_ATIVAS) {
      return res.status(409).json({
        erro: `Você atingiu o limite de ${LIMITE_ROTAS_ATIVAS} rotas. Quer seguir uma de cada vez ou escolher as mais importantes?`,
        codigo: 'LIMITE_15_ROTAS',
        limite: LIMITE_ROTAS_ATIVAS,
        total_disponivel: abertos.length,
      });
    }
    for (const item of abertos) {
      if (!item.em_rota_ativa || item.decisao !== 'iniciado') {
        await salvarEstadoPedido(req.user.id, item, { decisao: 'iniciado', em_rota_ativa: 1 }, { acao: 'rota_ativada', detalhe: 'Marcada em lote' });
      }
    }
    return res.json({ ok: true, total_ativas: abertos.length });
  }

  const entradas = Array.isArray(b.itens) ? b.itens : [];
  if (!entradas.length) throw new HttpErro(400, 'Nenhum item informado.');

  const estadoFuturo = new Map(abertos.map((p) => [p.chave, Boolean(p.em_rota_ativa)]));
  for (const ent of entradas) {
    const k = `${ent.origem}:${Number(ent.origem_id)}`;
    if (abertosMap.has(k)) estadoFuturo.set(k, Boolean(ent.ativa));
  }
  const totalFuturo = [...estadoFuturo.values()].filter(Boolean).length;
  if (totalFuturo > LIMITE_ROTAS_ATIVAS) {
    return res.status(409).json({
      erro: `Você atingiu o limite de ${LIMITE_ROTAS_ATIVAS} rotas. Quer seguir uma de cada vez ou escolher as mais importantes?`,
      codigo: 'LIMITE_15_ROTAS',
      limite: LIMITE_ROTAS_ATIVAS,
      ativas: abertos.filter((p) => p.em_rota_ativa).map((p) => ({ origem: p.origem, origem_id: p.origem_id, codigo: p.codigo, cliente: p.cliente })),
    });
  }

  for (const ent of entradas) {
    const k = `${ent.origem}:${Number(ent.origem_id)}`;
    const item = abertosMap.get(k);
    if (!item) continue;
    const ativa = Boolean(ent.ativa);
    await salvarEstadoPedido(
      req.user.id,
      item,
      {
        em_rota_ativa: ativa ? 1 : 0,
        ...(ativa && item.decisao === 'pendente' ? { decisao: 'iniciado' } : {}),
      },
      { acao: ativa ? 'rota_ativada' : 'rota_desativada' }
    );
  }
  res.json({ ok: true, total_ativas: totalFuturo });
}));

function pedidoContemDestino(lista, endereco, destinoCoords) {
  const chave = endereco ? RotasSrv.normalizarEnderecoChave(endereco) : '';
  const temCoords = Array.isArray(destinoCoords)
    && destinoCoords.length === 2
    && Number.isFinite(Number(destinoCoords[0]))
    && Number.isFinite(Number(destinoCoords[1]));
  const dLat = temCoords ? Number(destinoCoords[0]) : null;
  const dLon = temCoords ? Number(destinoCoords[1]) : null;

  return lista.some((p) => {
    if (chave) {
      if (RotasSrv.normalizarEnderecoChave(p.endereco_texto) === chave) return true;
      if (Array.isArray(p.destinos) && p.destinos.some((d) => RotasSrv.normalizarEnderecoChave(d.endereco_texto) === chave)) {
        return true;
      }
    }
    if (temCoords && Array.isArray(p.coords) && p.coords.length === 2) {
      if (Math.abs(Number(p.coords[0]) - dLat) < 0.002 && Math.abs(Number(p.coords[1]) - dLon) < 0.002) {
        return true;
      }
    }
    return false;
  });
}

r.post('/rotas/geocodificar', wrap(async (req, res) => {
  const endereco = texto((req.body || {}).endereco, { nome: 'Endereço', obrig: true, max: 300 });
  const { lista } = await carregarPedidosUnificados(req.user.id);
  if (!pedidoContemDestino(lista, endereco, null)) {
    throw new HttpErro(403, 'Endereço não vinculado aos seus pedidos.');
  }
  const resGeo = await RotasSrv.geocodificarEndereco(endereco);
  if (!resGeo) return res.json({ encontrado: false });
  res.json({ encontrado: true, ...resGeo });
}));

r.post('/rotas/trajeto', wrap(async (req, res) => {
  const b = req.body || {};
  const enderecoDestino = b.endereco ? texto(b.endereco, { nome: 'Endereço', max: 300 }) : null;
  const { lista } = await carregarPedidosUnificados(req.user.id);
  if (!pedidoContemDestino(lista, enderecoDestino, b.destino)) {
    throw new HttpErro(403, 'Destino não vinculado aos seus pedidos.');
  }
  const resultado = await RotasSrv.calcularTrajeto({
    origem: b.origem,
    destino: b.destino,
    enderecoDestino,
  });
  res.json(resultado);
}));

/* ================= PEDIDOS (UNIFICADO: ENVIOS + OS) ================= */
r.get('/pedidos', wrap(async (req, res) => {
  const { lista, status_personalizados } = await carregarPedidosUnificados(req.user.id);
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim();
  const origem = String(req.query.origem || '').trim();

  let itens = lista;
  if (q) {
    itens = itens.filter((p) =>
      String(p.cliente || '').toLowerCase().includes(q)
      || String(p.codigo || '').toLowerCase().includes(q)
      || String(p.bairro || '').toLowerCase().includes(q)
      || String(p.servico || '').toLowerCase().includes(q)
      || String(p.cliente_id) === q);
  }
  if (status) {
    itens = itens.filter((p) => p.status_codigo === status);
  }
  if (origem) {
    itens = itens.filter((p) => p.origem === origem);
  }

  // Concluídos vão sempre para o final da lista
  itens.sort((a, b) => {
    const ac = a.status_codigo === 'concluido' ? 1 : 0;
    const bc = b.status_codigo === 'concluido' ? 1 : 0;
    if (ac !== bc) return ac - bc;
    return String(b.liberado_em || '').localeCompare(String(a.liberado_em || ''));
  });

  res.json({ itens, status_personalizados, total: itens.length });
}));

r.put('/pedidos/:origem/:id/analisar', wrap(async (req, res) => {
  const origem = req.params.origem;
  const id = inteiro(req.params.id, { obrig: true, nome: 'Pedido', min: 1 });
  const b = req.body || {};
  const acao = opcao(b.acao, ['iniciar', 'esperar'], { nome: 'Decisão' });
  const item = await obterPedidoMotorista(req.user.id, origem, id);

  if (acao === 'esperar') {
    await salvarEstadoPedido(req.user.id, item, { decisao: 'esperando', em_rota_ativa: 0 }, { acao: 'esperar', detalhe: 'Marcado para esperar' });
    return res.json({ ok: true, decisao: 'esperando', em_rota_ativa: false });
  }

  const { lista } = await carregarPedidosUnificados(req.user.id);
  const ativasOutras = lista.filter((p) => p.em_rota_ativa && p.status_codigo !== 'concluido' && p.chave !== item.chave);

  if (ativasOutras.length >= LIMITE_ROTAS_ATIVAS) {
    if (b.seguir_uma_por_vez === true) {
      for (const outra of ativasOutras) {
        await salvarEstadoPedido(req.user.id, outra, { em_rota_ativa: 0 }, { acao: 'rota_pausada', detalhe: 'Seguir uma por vez' });
      }
    } else if (b.substituir_origem && b.substituir_id) {
      const alvoSub = ativasOutras.find((p) => p.origem === b.substituir_origem && p.origem_id === Number(b.substituir_id));
      if (!alvoSub) throw new HttpErro(400, 'Parada escolhida para substituição não está ativa.');
      await salvarEstadoPedido(req.user.id, alvoSub, { em_rota_ativa: 0 }, { acao: 'rota_substituida', detalhe: `Substituída por ${item.codigo}` });
    } else {
      return res.status(409).json({
        erro: `Você atingiu o limite de ${LIMITE_ROTAS_ATIVAS} rotas. Quer seguir uma de cada vez ou escolher as mais importantes?`,
        codigo: 'LIMITE_15_ROTAS',
        limite: LIMITE_ROTAS_ATIVAS,
        ativas: ativasOutras.map((p) => ({ origem: p.origem, origem_id: p.origem_id, codigo: p.codigo, cliente: p.cliente, bairro: p.bairro })),
      });
    }
  }

  const novoStatus = item.status_codigo === 'nao_iniciado' ? 'em_andamento' : item.status_codigo;
  await salvarEstadoPedido(
    req.user.id,
    item,
    { decisao: 'iniciado', em_rota_ativa: 1, status_codigo: novoStatus },
    { acao: 'iniciar_servico', detalhe: 'Serviço iniciado e enviado para o minimapa' }
  );
  if (origem === 'envio') {
    await db.execute({ sql: 'UPDATE extintores_envios_motorista SET lida_em = COALESCE(lida_em, ?) WHERE id = ? AND motorista_id = ?', args: [agoraLocalISO(), id, req.user.id] });
  }
  res.json({ ok: true, decisao: 'iniciado', em_rota_ativa: true, status_codigo: novoStatus });
}));

r.post('/pedidos/:origem/:id/cheguei', wrap(async (req, res) => {
  const origem = req.params.origem;
  const id = inteiro(req.params.id, { obrig: true, nome: 'Pedido', min: 1 });
  const item = await obterPedidoMotorista(req.user.id, origem, id);
  const obs = texto((req.body || {}).observacao, { nome: 'Observação da coleta', max: 250 });
  const agora = agoraLocalISO();
  await salvarEstadoPedido(
    req.user.id,
    item,
    { coleta_confirmada_em: agora, coleta_observacao: obs || item.coleta_observacao },
    { acao: 'cheguei_coleta', detalhe: obs || 'Chegada e coleta confirmadas' }
  );
  res.json({ ok: true, coleta_confirmada_em: agora });
}));

r.put('/pedidos/:origem/:id/status', wrap(async (req, res) => {
  const origem = req.params.origem;
  const id = inteiro(req.params.id, { obrig: true, nome: 'Pedido', min: 1 });
  const item = await obterPedidoMotorista(req.user.id, origem, id);
  const b = req.body || {};

  let statusCodigo = texto(b.status_codigo, { nome: 'Status', obrig: true, max: 40 });
  let statusPersId = inteiro(b.status_personalizado_id, { nome: 'Status personalizado', min: 1 });
  if (statusPersId) {
    const sp = await db.execute({
      sql: 'SELECT id, nome FROM motorista_status_personalizados WHERE id = ? AND motorista_id = ?',
      args: [statusPersId, req.user.id],
    });
    if (!sp.rows.length) throw new HttpErro(404, 'Status personalizado não encontrado.');
    statusCodigo = `custom:${sp.rows[0].id}`;
  } else if (!['nao_iniciado', 'em_andamento', 'concluido'].includes(statusCodigo)) {
    throw new HttpErro(400, 'Status inválido.');
  }

  const nota = b.nota_conclusao !== undefined
    ? texto(b.nota_conclusao, { nome: 'Nota de conclusão', max: 300 })
    : item.nota_conclusao;

  const ehConcluido = statusCodigo === 'concluido';
  const patch = {
    status_codigo: statusCodigo,
    status_personalizado_id: statusPersId || null,
    nota_conclusao: nota,
    concluido_em: ehConcluido ? (item.concluido_em || agoraLocalISO()) : null,
    ...(ehConcluido ? { em_rota_ativa: 0 } : {}),
    ...(statusCodigo === 'em_andamento' && item.decisao === 'pendente' ? { decisao: 'iniciado' } : {}),
  };

  await salvarEstadoPedido(req.user.id, item, patch, {
    acao: ehConcluido ? 'concluido' : 'status_alterado',
    detalhe: nota ? `${statusCodigo} · ${nota}` : statusCodigo,
  });

  res.json({ ok: true, status_codigo: statusCodigo, concluido_em: patch.concluido_em });
}));

r.post('/status-personalizados', wrap(async (req, res) => {
  const b = req.body || {};
  const nome = texto(b.nome, { nome: 'Nome do status', obrig: true, max: 40 });
  const cor = opcao(b.cor, ['azul', 'verde', 'amarelo', 'roxo', 'cinza', 'vermelho'], { nome: 'Cor', padrao: 'azul' });
  const dup = await db.execute({
    sql: 'SELECT id FROM motorista_status_personalizados WHERE motorista_id = ? AND LOWER(nome) = LOWER(?)',
    args: [req.user.id, nome],
  });
  if (dup.rows.length) throw new HttpErro(409, 'Você já cadastrou um status com esse nome.');
  const ins = await db.execute({
    sql: 'INSERT INTO motorista_status_personalizados(motorista_id, nome, cor, criado_em) VALUES (?,?,?,?)',
    args: [req.user.id, nome, cor, agoraLocalISO()],
  });
  res.status(201).json({ id: Number(ins.lastInsertRowid), nome, cor });
}));

r.delete('/status-personalizados/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Status', min: 1 });
  const rDel = await db.execute({
    sql: 'DELETE FROM motorista_status_personalizados WHERE id = ? AND motorista_id = ?',
    args: [id, req.user.id],
  });
  if (!rDel.rowsAffected) throw new HttpErro(404, 'Status personalizado não encontrado.');
  res.json({ ok: true });
}));

function normalizarMotivoVisita(body = {}) {
  const raw = texto(body.motivo, { nome: 'Motivo da visita', obrig: true, max: 160 });
  if (MOTIVOS_VISITA.includes(raw) && raw !== 'Outro') return raw;
  if (raw === 'Outro') {
    const outro = texto(body.motivo_outro, { nome: 'Outro motivo', obrig: true, max: 120 });
    return `Outro: ${outro}`;
  }
  if (/^Outro:\s*/i.test(raw)) {
    const desc = raw.replace(/^Outro:\s*/i, '').trim();
    if (!desc) throw new HttpErro(400, 'Descreva o motivo em "Outro".');
    return `Outro: ${desc}`.slice(0, 160);
  }
  throw new HttpErro(400, 'Selecione um motivo válido da lista.');
}

/* ================= VISITAS / CONFIRMAR PRESENÇA (MÁX 10 POR CLIENTE) ================= */
async function registrarVisitaCliente({ motoristaId, clienteId, origem = null, origemId = null, body }) {
  const cliRs = await db.execute({ sql: 'SELECT id, nome FROM clientes WHERE id = ?', args: [clienteId] });
  if (!cliRs.rows.length) throw new HttpErro(404, 'Cliente não encontrado.');

  const totalAtual = await contar('SELECT COUNT(*) AS n FROM motorista_visitas_clientes WHERE cliente_id = ? AND motorista_id = ?', [clienteId, motoristaId]);
  if (totalAtual >= LIMITE_VISITAS_CLIENTE) {
    throw new HttpErro(409, `Limite máximo de ${LIMITE_VISITAS_CLIENTE} visitas por cliente atingido (${cliRs.rows[0].nome}). Não é possível registrar a 11ª visita.`);
  }

  const dt = data(body.data, { nome: 'Data da visita', obrig: true });
  const hr = hora(body.hora, { nome: 'Hora da visita', obrig: true });
  const motivo = normalizarMotivoVisita(body);
  const observacao = texto(body.observacao, { nome: 'Anotação', max: 350 });

  const ins = await db.execute({
    sql: `INSERT INTO motorista_visitas_clientes(cliente_id, motorista_id, origem, origem_id, data, hora, motivo, observacao, criado_em)
          VALUES (?,?,?,?,?,?,?,?,?)`,
    args: [clienteId, motoristaId, origem, origemId, dt, hr, motivo, observacao, agoraLocalISO()],
  });
  return {
    id: Number(ins.lastInsertRowid),
    cliente_id: clienteId,
    data: dt,
    hora: hr,
    motivo,
    observacao,
    visitas_total: totalAtual + 1,
  };
}

r.post('/pedidos/:origem/:id/visitas', wrap(async (req, res) => {
  const origem = req.params.origem;
  const id = inteiro(req.params.id, { obrig: true, nome: 'Pedido', min: 1 });
  const item = await obterPedidoMotorista(req.user.id, origem, id);
  const visita = await registrarVisitaCliente({
    motoristaId: req.user.id,
    clienteId: item.cliente_id,
    origem,
    origemId: id,
    body: req.body || {},
  });
  await salvarEstadoPedido(req.user.id, item, {}, {
    acao: 'presenca_confirmada',
    detalhe: `${visita.data} ${visita.hora} · ${visita.motivo}`,
  });
  res.status(201).json(visita);
}));

r.post('/clientes/:id/visitas', wrap(async (req, res) => {
  const clienteId = inteiro(req.params.id, { obrig: true, nome: 'Cliente', min: 1 });
  if (!(await clienteVinculadoAoMotorista(req.user.id, clienteId))) {
    throw new HttpErro(403, 'Cliente não vinculado a este motorista.');
  }
  const visita = await registrarVisitaCliente({
    motoristaId: req.user.id,
    clienteId,
    body: req.body || {},
  });
  res.status(201).json(visita);
}));

/* ================= COMPROVANTE A PARTIR DO PEDIDO (SOMENTE APÓS CONCLUÍDO) ================= */
r.post('/pedidos/:origem/:id/comprovante', wrap(async (req, res) => {
  const origem = req.params.origem;
  const id = inteiro(req.params.id, { obrig: true, nome: 'Pedido', min: 1 });
  const item = await obterPedidoMotorista(req.user.id, origem, id);

  if (item.status_codigo !== 'concluido') {
    throw new HttpErro(409, 'O comprovante só pode ser gerado depois que o pedido for marcado como Concluído.');
  }

  const b = req.body || {};
  const recebedor = texto(b.recebedor, { nome: 'Nome de quem recebeu', obrig: true, max: 100 });
  const cpf = texto(b.cpf, { nome: 'CPF', max: 20 });
  const cnpj = texto(b.cnpj, { nome: 'CNPJ', max: 24 });
  const observacao = texto(b.observacao, { nome: 'Observação', max: 350 });
  const servico = texto(b.servico, { nome: 'Serviço', max: 100 }) || item.servico;
  const dt = hojeISO();
  const hr = hhmm();
  const agora = agoraLocalISO();

  const existente = await db.execute({
    sql: 'SELECT id FROM motorista_comprovantes WHERE motorista_id = ? AND tipo_origem = ? AND origem_id = ?',
    args: [req.user.id, origem, id],
  });
  if (existente.rows.length) {
    throw new HttpErro(409, 'Já existe um comprovante gerado para este pedido.');
  }

  const ins = await db.execute({
    sql: `INSERT INTO motorista_comprovantes(
            tipo_origem, origem_id, cliente_id, cliente_nome, endereco_texto, servico,
            numero_pedido, recebedor, cpf, cnpj, documento, observacao,
            data, hora, motorista_id, criado_em, atualizado_em
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [
      origem, id, item.cliente_id, item.cliente, item.endereco_texto || null, servico,
      item.codigo, recebedor, cpf, cnpj, cpf || cnpj || null, observacao,
      dt, hr, req.user.id, agora, agora,
    ],
  });

  if (origem === 'os') {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO comprovantes(os_id, motorista_id, data, hora, recebedor, documento, observacao) VALUES (?,?,?,?,?,?,?)',
      args: [id, req.user.id, dt, hr, recebedor, cpf || cnpj || null, observacao],
    });
  }

  await salvarEstadoPedido(req.user.id, item, {}, {
    acao: 'comprovante_gerado',
    detalhe: `Recebido por ${recebedor}`,
  });

  const novoId = Number(ins.lastInsertRowid);
  const criado = await db.execute({ sql: 'SELECT * FROM motorista_comprovantes WHERE id = ?', args: [novoId] });
  res.status(201).json({ comprovante: { ...criado.rows[0] } });
}));

/* ================= COMPATIBILIDADE COM ROTAS LEGADAS DE OS ================= */
r.get('/os', wrap(async (req, res) => {
  const p = paginacao(req);
  const onde = ['o.motorista_id = ?'], args = [req.user.id];
  if (req.query.status) { onde.push('o.status = ?'); args.push(req.query.status); }
  if (req.query.q) { onde.push('(o.numero LIKE ? OR c.nome LIKE ?)'); args.push(like(req.query.q), like(req.query.q)); }
  const W = 'WHERE ' + onde.join(' AND ');
  const baseSql = `SELECT o.id, o.numero, c.nome AS cliente, c.telefone, ${U.COLS_END_CLIENTE}, o.tipo, o.status, o.data,
    o.hora_inicio, o.hora_fim, o.descricao, o.ordem_rota,
    (SELECT cp.id FROM comprovantes cp WHERE cp.os_id = o.id) AS comprovante_id
    FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id`;
  const [tot, x] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS n FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id ${W}`, args }),
    db.execute({ sql: `${baseSql} ${W} ORDER BY o.data DESC, o.id DESC LIMIT ? OFFSET ?`, args: [...args, p.limit, p.offset] }),
  ]);
  res.json(resposta(await anexaDestinos(linhas(x)), Number(tot.rows[0].n), p));
}));

r.put('/os/:id/iniciar', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'OS' });
  const item = await obterPedidoMotorista(req.user.id, 'os', id);
  await salvarEstadoPedido(req.user.id, item, { decisao: 'iniciado', em_rota_ativa: 1, status_codigo: 'em_andamento' }, { acao: 'iniciar_os' });
  res.json({ ok: true });
}));

r.post('/os/:id/entregar', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'OS' });
  const item = await obterPedidoMotorista(req.user.id, 'os', id);
  const b = req.body || {};
  const recebedor = texto(b.recebedor, { nome: 'Nome de quem recebeu', obrig: true, max: 100 });
  const documento = texto(b.documento, { nome: 'Documento', max: 30 });
  const observacao = texto(b.observacao, { nome: 'Observação', max: 300 });
  const dt = hojeISO();
  const hr = hhmm();
  await salvarEstadoPedido(req.user.id, item, { status_codigo: 'concluido', em_rota_ativa: 0, concluido_em: agoraLocalISO() }, { acao: 'entregar_os', detalhe: recebedor });
  await db.batch([
    { sql: 'INSERT OR IGNORE INTO comprovantes(os_id, motorista_id, data, hora, recebedor, documento, observacao) VALUES (?,?,?,?,?,?,?)', args: [id, req.user.id, dt, hr, recebedor, documento, observacao] },
    {
      sql: `INSERT INTO motorista_comprovantes(tipo_origem, origem_id, cliente_id, cliente_nome, endereco_texto, servico, numero_pedido, recebedor, documento, observacao, data, hora, motorista_id, criado_em)
            VALUES ('os', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [id, item.cliente_id, item.cliente, item.endereco_texto || null, item.servico, item.codigo, recebedor, documento, observacao, dt, hr, req.user.id, agoraLocalISO()],
    },
  ], 'write');
  res.status(201).json({ ok: true });
}));

/* ================= COMPROVANTES ================= */
r.get('/comprovantes', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const [novosRs, legadosRs, empRs] = await Promise.all([
    db.execute({
      sql: `SELECT mc.*, c.bairro AS cliente_bairro
            FROM motorista_comprovantes mc
            LEFT JOIN clientes c ON c.id = mc.cliente_id
            WHERE mc.motorista_id = ?
            ORDER BY mc.id DESC`,
      args: [req.user.id],
    }),
    db.execute({
      sql: `SELECT cp.id, cp.os_id, cp.data, cp.hora, cp.recebedor, cp.documento, cp.observacao,
                   o.numero, o.tipo, o.cliente_id, c.nome AS cliente, ${U.COLS_END_CLIENTE}
            FROM comprovantes cp
            JOIN ordens_servico o ON o.id = cp.os_id
            JOIN clientes c ON c.id = o.cliente_id
            WHERE cp.motorista_id = ?
              AND NOT EXISTS (
                SELECT 1 FROM motorista_comprovantes mc
                WHERE mc.motorista_id = cp.motorista_id AND mc.tipo_origem = 'os' AND mc.origem_id = cp.os_id
              )
            ORDER BY cp.id DESC`,
      args: [req.user.id],
    }),
    db.execute({
      sql: `SELECT e.id, e.numero_reserva, e.cliente_id, c.nome AS cliente, e.lote, e.criado_em, e.devolvido_em
            FROM reservas_emprestimos e
            JOIN clientes c ON c.id = e.cliente_id
            WHERE e.motorista_id = ?
            ORDER BY e.id DESC
            LIMIT 40`,
      args: [req.user.id],
    }),
  ]);

  const itens = [
    ...linhas(novosRs).map((x) => ({
      ...x,
      numero: x.numero_pedido || (x.numero_reserva ? `RES-${x.numero_reserva}` : `#${x.id}`),
      cliente: x.cliente_nome,
      tipo: x.servico,
      eh_legado: false,
    })),
    ...linhas(legadosRs).map((c) => {
      const endTxt = U.enderecoTexto(U.doCliente(c));
      return {
        id: `legacy:${c.id}`,
        legacy_id: c.id,
        tipo_origem: 'os',
        origem_id: c.os_id,
        cliente_id: c.cliente_id,
        cliente_nome: c.cliente,
        cliente: c.cliente,
        endereco_texto: endTxt,
        servico: c.tipo,
        tipo: c.tipo,
        numero_pedido: c.numero,
        numero: c.numero,
        recebedor: c.recebedor,
        cpf: null,
        cnpj: null,
        documento: c.documento,
        observacao: c.observacao,
        data: c.data,
        hora: c.hora,
        enviado_gerente_em: null,
        gerente_confirmado_em: null,
        eh_legado: true,
      };
    }),
  ];

  const filtrados = q
    ? itens.filter((i) =>
      String(i.cliente || '').toLowerCase().includes(q)
      || String(i.servico || '').toLowerCase().includes(q)
      || String(i.recebedor || '').toLowerCase().includes(q)
      || String(i.numero || '').toLowerCase().includes(q)
      || String(i.numero_reserva || '').toLowerCase().includes(q))
    : itens;

  res.json({
    itens: filtrados,
    total: filtrados.length,
    historico_reservas: linhas(empRs),
  });
}));

r.post('/comprovantes/reserva', wrap(async (req, res) => {
  const b = req.body || {};
  const numero_reserva = texto(b.numero_reserva, { nome: 'Número da reserva', obrig: true, max: 30 });
  const clienteIdRaw = inteiro(b.cliente_id, { nome: 'Cliente', min: 1 });
  let clienteNome = texto(b.cliente_nome || b.cliente, { nome: 'Cliente', max: 120 });
  if (clienteIdRaw) {
    const cli = await db.execute({ sql: 'SELECT id, nome FROM clientes WHERE id = ?', args: [clienteIdRaw] });
    if (!cli.rows.length) throw new HttpErro(400, 'Cliente informado não existe.');
    clienteNome = cli.rows[0].nome;
  } else if (!clienteNome) {
    throw new HttpErro(400, 'Informe o nome do cliente para o comprovante da reserva.');
  }

  const dt = data(b.data, { nome: 'Data' }) || hojeISO();
  const prazo_devolucao = data(b.prazo_devolucao, { nome: 'Prazo de devolução' });
  const recebedor = texto(b.recebedor, { nome: 'Nome de quem recebeu', max: 100 }) || clienteNome;
  const cpf = texto(b.cpf, { nome: 'CPF', max: 20 });
  const cnpj = texto(b.cnpj, { nome: 'CNPJ', max: 24 });
  const observacao = texto(b.observacao, { nome: 'Observação', max: 350 });
  const enviarGerente = b.enviar_gerente === true || b.enviar_gerente === 1;
  const agora = agoraLocalISO();

  const ins = await db.execute({
    sql: `INSERT INTO motorista_comprovantes(
            tipo_origem, origem_id, cliente_id, cliente_nome, servico,
            numero_pedido, numero_reserva, prazo_devolucao, recebedor, cpf, cnpj, documento, observacao,
            data, hora, motorista_id, enviado_gerente_em, criado_em, atualizado_em
          ) VALUES ('reserva', NULL, ?, ?, 'Reserva', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      clienteIdRaw, clienteNome, `RES-${numero_reserva}`, numero_reserva, prazo_devolucao,
      recebedor, cpf, cnpj, cpf || cnpj || null, observacao,
      dt, hhmm(), req.user.id, enviarGerente ? agora : null, agora, agora,
    ],
  });
  const id = Number(ins.lastInsertRowid);

  if (enviarGerente) {
    await db.execute({
      sql: `INSERT INTO gerente_notificacoes_motorista(tipo, referencia_id, motorista_id, cliente_id, titulo, detalhes, criado_em)
            VALUES ('comprovante', ?, ?, ?, ?, ?, ?)`,
      args: [
        id, req.user.id, clienteIdRaw,
        `Comprovante de reserva enviado por ${req.user.nome} — ${clienteNome}`,
        `Reserva ${numero_reserva}${prazo_devolucao ? ` · Devolução prevista: ${brData(prazo_devolucao)}` : ''}`,
        agora,
      ],
    });
  }

  const criado = await db.execute({ sql: 'SELECT * FROM motorista_comprovantes WHERE id = ?', args: [id] });
  res.status(201).json({ comprovante: { ...criado.rows[0] } });
}));

r.put('/comprovantes/:id', wrap(async (req, res) => {
  const rawId = String(req.params.id || '');
  const b = req.body || {};
  const recebedor = texto(b.recebedor, { nome: 'Recebedor', obrig: true, max: 100 });
  const observacao = texto(b.observacao, { nome: 'Observação', max: 350 });

  if (rawId.startsWith('legacy:')) {
    const legId = inteiro(rawId.slice(7), { obrig: true, nome: 'Comprovante', min: 1 });
    const documento = texto(b.documento || b.cpf || b.cnpj, { nome: 'Documento', max: 30 });
    const rUp = await db.execute({
      sql: 'UPDATE comprovantes SET recebedor = ?, documento = ?, observacao = ? WHERE id = ? AND motorista_id = ?',
      args: [recebedor, documento, observacao, legId, req.user.id],
    });
    if (!rUp.rowsAffected) throw new HttpErro(404, 'Comprovante não encontrado.');
    return res.json({ ok: true });
  }

  const id = inteiro(rawId, { obrig: true, nome: 'Comprovante', min: 1 });
  const curRs = await db.execute({
    sql: 'SELECT * FROM motorista_comprovantes WHERE id = ? AND motorista_id = ?',
    args: [id, req.user.id],
  });
  if (!curRs.rows.length) throw new HttpErro(404, 'Comprovante não encontrado.');
  const cur = curRs.rows[0];
  const servico = texto(b.servico, { nome: 'Serviço', max: 100 }) || cur.servico;
  const cliente_nome = texto(b.cliente_nome, { nome: 'Cliente', max: 120 }) || cur.cliente_nome;
  const dt = b.data ? data(b.data, { nome: 'Data', obrig: true }) : cur.data;
  const cpf = b.cpf !== undefined ? texto(b.cpf, { nome: 'CPF', max: 20 }) : cur.cpf;
  const cnpj = b.cnpj !== undefined ? texto(b.cnpj, { nome: 'CNPJ', max: 24 }) : cur.cnpj;
  const numero_reserva = b.numero_reserva !== undefined ? texto(b.numero_reserva, { nome: 'Número da reserva', max: 30 }) : cur.numero_reserva;
  const prazo_devolucao = b.prazo_devolucao !== undefined ? data(b.prazo_devolucao, { nome: 'Prazo de devolução' }) : cur.prazo_devolucao;

  await db.execute({
    sql: `UPDATE motorista_comprovantes
          SET cliente_nome = ?, servico = ?, data = ?, recebedor = ?, cpf = ?, cnpj = ?,
              documento = ?, observacao = ?, numero_reserva = ?, prazo_devolucao = ?, atualizado_em = ?
          WHERE id = ? AND motorista_id = ?`,
    args: [
      cliente_nome, servico, dt, recebedor, cpf, cnpj, cpf || cnpj || null,
      observacao, numero_reserva, prazo_devolucao, agoraLocalISO(), id, req.user.id,
    ],
  });
  res.json({ ok: true });
}));

r.delete('/comprovantes/:id', wrap(async (req, res) => {
  const rawId = String(req.params.id || '');
  if (rawId.startsWith('legacy:')) {
    const legId = inteiro(rawId.slice(7), { obrig: true, nome: 'Comprovante', min: 1 });
    const rDel = await db.execute({
      sql: 'DELETE FROM comprovantes WHERE id = ? AND motorista_id = ?',
      args: [legId, req.user.id],
    });
    if (!rDel.rowsAffected) throw new HttpErro(404, 'Comprovante não encontrado.');
    return res.json({ ok: true });
  }
  const id = inteiro(rawId, { obrig: true, nome: 'Comprovante', min: 1 });
  const rDel = await db.execute({
    sql: 'DELETE FROM motorista_comprovantes WHERE id = ? AND motorista_id = ?',
    args: [id, req.user.id],
  });
  if (!rDel.rowsAffected) throw new HttpErro(404, 'Comprovante não encontrado.');
  res.json({ ok: true });
}));

r.post('/comprovantes/:id/enviar-gerente', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Comprovante', min: 1 });
  const cpRs = await db.execute({
    sql: 'SELECT * FROM motorista_comprovantes WHERE id = ? AND motorista_id = ?',
    args: [id, req.user.id],
  });
  if (!cpRs.rows.length) throw new HttpErro(404, 'Comprovante não encontrado.');
  const cp = cpRs.rows[0];
  const agora = agoraLocalISO();

  await db.execute({
    sql: 'UPDATE motorista_comprovantes SET enviado_gerente_em = ?, atualizado_em = ? WHERE id = ?',
    args: [agora, agora, id],
  });
  await db.execute({
    sql: `INSERT INTO gerente_notificacoes_motorista(tipo, referencia_id, motorista_id, cliente_id, titulo, detalhes, criado_em)
          VALUES ('comprovante', ?, ?, ?, ?, ?, ?)`,
    args: [
      id, req.user.id, cp.cliente_id || null,
      `Comprovante enviado por ${req.user.nome} — ${cp.cliente_nome}`,
      `${cp.servico}${cp.numero_reserva ? ` · Reserva ${cp.numero_reserva}` : ''} · Recebedor: ${cp.recebedor}`,
      agora,
    ],
  });

  res.json({ ok: true, enviado_gerente_em: agora });
}));

/* ================= CLIENTES ================= */
r.get('/clientes', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const incluirArquivados = req.query.incluir_arquivados === '1' || req.query.incluir_arquivados === 'true';
  const situacaoFiltro = String(req.query.situacao || '').trim();
  const proxMes = U.adicionarMesesISO(`${hojeISO().slice(0, 7)}-01`, 1).slice(0, 7);

  const [cliRs, visitasRs, extProxRs] = await Promise.all([
    db.execute({
      sql: `SELECT DISTINCT c.id, c.nome, c.telefone, c.email, c.cep, c.endereco, c.numero,
                   c.complemento, c.bairro, c.cidade, c.uf,
                   COALESCE(c.situacao_motorista, 'pendente') AS situacao_motorista,
                   COALESCE(c.arquivado_motorista, 0) AS arquivado_motorista,
                   (SELECT COUNT(*) FROM ordens_servico o WHERE o.cliente_id = c.id AND o.motorista_id = ?) AS os_total,
                   (SELECT COUNT(*) FROM ordens_servico o WHERE o.cliente_id = c.id AND o.motorista_id = ? AND o.status != 'concluida') AS os_abertas,
                   (SELECT COUNT(*) FROM extintores_envios_motorista ev JOIN extintores e ON e.id = ev.extintor_id WHERE e.cliente_id = c.id AND ev.motorista_id = ?) AS envios_total
            FROM clientes c
            WHERE EXISTS (SELECT 1 FROM ordens_servico o WHERE o.cliente_id = c.id AND o.motorista_id = ?)
               OR EXISTS (SELECT 1 FROM extintores_envios_motorista ev JOIN extintores e ON e.id = ev.extintor_id WHERE e.cliente_id = c.id AND ev.motorista_id = ?)
               OR EXISTS (SELECT 1 FROM reservas_emprestimos re WHERE re.cliente_id = c.id AND re.motorista_id = ?)
               OR EXISTS (SELECT 1 FROM motorista_visitas_clientes mv WHERE mv.cliente_id = c.id AND mv.motorista_id = ?)
            ORDER BY c.nome ASC`,
      args: [req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id],
    }),
    db.execute({
      sql: 'SELECT id, cliente_id, data, hora, motivo, observacao, criado_em FROM motorista_visitas_clientes WHERE motorista_id = ? ORDER BY id DESC',
      args: [req.user.id],
    }),
    db.execute({
      sql: `SELECT DISTINCT e.id, e.codigo, e.tipo, e.cliente_id, COALESCE(e.data_vencimento, e.proxima_vistoria) AS data_vencimento
            FROM extintores_envios_motorista ev
            JOIN extintores e ON e.id = ev.extintor_id
            WHERE ev.motorista_id = ?
              AND e.status != 'inativo'
              AND substr(COALESCE(e.data_vencimento, e.proxima_vistoria, ''), 1, 7) = ?`,
      args: [req.user.id, proxMes],
    }),
  ]);

  const visitasMap = new Map();
  linhas(visitasRs).forEach((v) => {
    const arr = visitasMap.get(v.cliente_id) || [];
    arr.push(v);
    visitasMap.set(v.cliente_id, arr);
  });

  const extProxMap = new Map();
  linhas(extProxRs).forEach((ex) => {
    const arr = extProxMap.get(ex.cliente_id) || [];
    arr.push(ex);
    extProxMap.set(ex.cliente_id, arr);
  });

  let itens = linhas(cliRs).map((c) => {
    const visitasCli = visitasMap.get(c.id) || [];
    const extsProx = extProxMap.get(c.id) || [];
    return {
      ...c,
      id: Number(c.id),
      arquivado_motorista: Number(c.arquivado_motorista) === 1,
      endereco_texto: U.enderecoTexto(c),
      visitas_total: visitasCli.length,
      visitas: visitasCli.slice(0, 10),
      extintores_proximo_mes: extsProx,
    };
  });

  if (!incluirArquivados) {
    itens = itens.filter((c) => !c.arquivado_motorista);
  }
  if (situacaoFiltro) {
    itens = itens.filter((c) => c.situacao_motorista === situacaoFiltro);
  }
  if (q) {
    itens = itens.filter((c) =>
      String(c.nome || '').toLowerCase().includes(q)
      || String(c.bairro || '').toLowerCase().includes(q)
      || String(c.cidade || '').toLowerCase().includes(q)
      || String(c.id) === q);
  }

  res.json({
    itens,
    total: itens.length,
    pode_excluir: Boolean(req.user.permissoes && req.user.permissoes.excluir_registros),
  });
}));

r.get('/clientes/busca-opcoes', wrap(async (req, res) => {
  const rs = await db.execute({
    sql: `SELECT c.id, c.nome, c.bairro, c.cidade
          FROM clientes c
          WHERE EXISTS (SELECT 1 FROM ordens_servico o WHERE o.cliente_id = c.id AND o.motorista_id = ?)
             OR EXISTS (SELECT 1 FROM extintores_envios_motorista ev JOIN extintores e ON e.id = ev.extintor_id WHERE e.cliente_id = c.id AND ev.motorista_id = ?)
             OR EXISTS (SELECT 1 FROM reservas_emprestimos re WHERE re.cliente_id = c.id AND re.motorista_id = ?)
             OR EXISTS (SELECT 1 FROM motorista_visitas_clientes mv WHERE mv.cliente_id = c.id AND mv.motorista_id = ?)
          ORDER BY c.nome ASC
          LIMIT 500`,
    args: [req.user.id, req.user.id, req.user.id, req.user.id],
  });
  res.json({ itens: linhas(rs) });
}));

r.put('/clientes/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Cliente', min: 1 });
  const curRs = await db.execute({ sql: 'SELECT * FROM clientes WHERE id = ?', args: [id] });
  if (!curRs.rows.length) throw new HttpErro(404, 'Cliente não encontrado.');
  if (!(await clienteVinculadoAoMotorista(req.user.id, id))) {
    throw new HttpErro(403, 'Cliente não vinculado a este motorista.');
  }
  const cur = curRs.rows[0];
  const b = req.body || {};

  const nome = b.nome !== undefined ? texto(b.nome, { nome: 'Nome', obrig: true, max: 100 }) : cur.nome;
  if (nome.toLowerCase() !== String(cur.nome).toLowerCase()) {
    const dup = await db.execute({ sql: 'SELECT id FROM clientes WHERE LOWER(nome) = LOWER(?) AND id != ?', args: [nome, id] });
    if (dup.rows.length) throw new HttpErro(409, 'Já existe outro cliente com esse nome.');
  }
  const telefone = b.telefone !== undefined ? texto(b.telefone, { nome: 'Telefone', max: 30 }) : cur.telefone;
  const email = b.email !== undefined ? texto(b.email, { nome: 'E-mail', max: 100 }) : cur.email;
  if (b.email !== undefined && email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new HttpErro(400, 'E-mail inválido.');
  }
  const end = (b.endereco !== undefined || b.cep !== undefined || b.bairro !== undefined || b.cidade !== undefined)
    ? U.endereco({
      cep: b.cep !== undefined ? b.cep : cur.cep,
      endereco: b.endereco !== undefined ? b.endereco : cur.endereco,
      numero: b.numero !== undefined ? b.numero : cur.numero,
      complemento: b.complemento !== undefined ? b.complemento : cur.complemento,
      bairro: b.bairro !== undefined ? b.bairro : cur.bairro,
      cidade: b.cidade !== undefined ? b.cidade : cur.cidade,
      uf: b.uf !== undefined ? b.uf : cur.uf,
    })
    : U.endereco(cur);

  const situacao_motorista = b.situacao_motorista !== undefined
    ? opcao(b.situacao_motorista, ['pendente', 'resolvido'], { nome: 'Situação' })
    : (cur.situacao_motorista || 'pendente');
  const arquivado_motorista = b.arquivado_motorista !== undefined
    ? (b.arquivado_motorista === true || b.arquivado_motorista === 1 || b.arquivado_motorista === '1' ? 1 : 0)
    : Number(cur.arquivado_motorista || 0);

  // Atualiza mantendo o ID imutável para preservar histórico de visitas e empréstimos
  await db.execute({
    sql: `UPDATE clientes
          SET nome=?, telefone=?, email=?, cep=?, endereco=?, numero=?, complemento=?, bairro=?, cidade=?, uf=?,
              situacao_motorista=?, arquivado_motorista=?
          WHERE id=?`,
    args: [nome, telefone, email, end.cep, end.endereco, end.numero, end.complemento, end.bairro, end.cidade, end.uf, situacao_motorista, arquivado_motorista, id],
  });
  res.json({ ok: true, id });
}));

r.delete('/clientes/:id', wrap(async (req, res) => {
  if (!req.user.permissoes || req.user.permissoes.excluir_registros !== true) {
    throw new HttpErro(403, 'Você não possui permissão para excluir clientes. Utilize a opção Arquivar.');
  }
  const id = inteiro(req.params.id, { obrig: true, nome: 'Cliente', min: 1 });
  const cur = await db.execute({ sql: 'SELECT id FROM clientes WHERE id = ?', args: [id] });
  if (!cur.rows.length) throw new HttpErro(404, 'Cliente não encontrado.');
  if (!(await clienteVinculadoAoMotorista(req.user.id, id))) {
    throw new HttpErro(403, 'Cliente não vinculado a este motorista.');
  }
  await db.execute({ sql: 'UPDATE clientes SET arquivado_motorista = 1 WHERE id = ?', args: [id] });
  res.json({ ok: true });
}));

/* ================= VEÍCULO ================= */
r.get('/veiculo', wrap(async (req, res) => res.json({ veiculo: await veiculoDo(req.user.id) })));
r.put('/veiculo', wrap(async (req, res) => {
  const v = await veiculoDo(req.user.id);
  if (!v) throw new HttpErro(404, 'Nenhum veículo está atribuído a você.');
  const km = inteiro((req.body || {}).km_atual, { nome: 'Quilometragem', obrig: true, min: 0, max: 5000000 });
  if (km < v.km_atual) throw new HttpErro(400, `A quilometragem não pode ser menor que a atual (${v.km_atual} km).`);
  const status = opcao((req.body || {}).status, ['disponivel', 'em_uso', 'manutencao'], { nome: 'Status' });
  await db.execute({ sql: 'UPDATE veiculos SET km_atual = ?, status = ? WHERE id = ?', args: [km, status, v.id] });
  res.json({ ok: true });
}));

/* ================= RESERVAS (BOTÃO VERMELHO — LOTES E ATÉ 3 RESERVAS) ================= */
r.get('/reservas', wrap(async (req, res) => {
  const onde = ['e.motorista_id = ?'], args = [req.user.id];
  if (req.query.status === 'aberto') onde.push('e.devolvido_em IS NULL');
  else if (req.query.status === 'devolvido') onde.push('e.devolvido_em IS NOT NULL');
  if (req.query.lote) {
    onde.push('COALESCE(e.lote, ?) = ?');
    args.push(lotePadraoHoje(), String(req.query.lote));
  }
  if (req.query.q) {
    const q = like(req.query.q);
    onde.push(`(CAST(e.numero_reserva AS TEXT) LIKE ? OR c.nome LIKE ? OR COALESCE(c.bairro, '') LIKE ? OR CAST(e.cliente_id AS TEXT) LIKE ? OR COALESCE(e.lote, '') LIKE ?)`);
    args.push(q, q, q, q, q);
  }
  const W = 'WHERE ' + onde.join(' AND ');
  const rs = await db.execute({
    sql: `SELECT e.id, e.numero_reserva, e.codigo_reserva, e.cliente_id, c.nome AS cliente,
                 c.bairro AS cliente_bairro, COALESCE(e.lote, '') AS lote, e.criado_em, e.devolvido_em
          FROM reservas_emprestimos e
          JOIN clientes c ON c.id = e.cliente_id
          ${W}
          ORDER BY (e.devolvido_em IS NULL) DESC, e.id DESC
          LIMIT 250`,
    args,
  });

  const itens = linhas(rs).map((row) => ({
    ...row,
    lote: row.lote || (row.criado_em ? `Lote ${brData(row.criado_em.slice(0, 10))}` : lotePadraoHoje()),
  }));

  const lotes = [...new Set(itens.map((i) => i.lote))];
  res.json({ itens, total: itens.length, lotes, lote_padrao: lotePadraoHoje() });
}));

r.post('/reservas', wrap(async (req, res) => {
  const b = req.body || {};

  // Aceita até 3 números de reserva por envio (ou numero_reserva avulso para compatibilidade)
  const brutos = Array.isArray(b.numeros) ? b.numeros : [b.numero_reserva];
  const filtrados = brutos
    .map((v) => (v === null || v === undefined ? '' : String(v).trim()))
    .filter((v) => v !== '');
  if (!filtrados.length) throw new HttpErro(400, 'Informe pelo menos 1 número de reserva.');
  if (filtrados.length > 3) throw new HttpErro(400, 'Você pode informar no máximo 3 números de reserva por envio.');

  const numeros = filtrados.map((v, idx) => R.validaNumeroReserva(v, `Reserva ${idx + 1}`, true));
  if (new Set(numeros).size !== numeros.length) {
    throw new HttpErro(400, 'Não repita o mesmo número de reserva no mesmo envio.');
  }

  // Regra estrita de Código do Cliente:
  // - Se preencher código_cliente: só aceita cliente existente no banco; código inexistente é recusado!
  // - Se não preencher código_cliente: aceita cliente_id selecionado ou nome digitado livremente.
  const codigoRaw = b.codigo_cliente !== undefined && b.codigo_cliente !== null
    ? String(b.codigo_cliente).trim().replace(/^#/, '')
    : '';

  let clienteId = null;
  let clienteNome = '';

  if (codigoRaw !== '') {
    if (!/^\d+$/.test(codigoRaw) || Number(codigoRaw) < 1) {
      throw new HttpErro(400, 'Código de cliente inválido ou inexistente. Confira o código cadastrado.');
    }
    const cliRs = await db.execute({ sql: 'SELECT id, nome FROM clientes WHERE id = ?', args: [Number(codigoRaw)] });
    if (!cliRs.rows.length) {
      throw new HttpErro(400, `Código de cliente #${codigoRaw} não encontrado no cadastro. Código inexistente recusado.`);
    }
    clienteId = Number(cliRs.rows[0].id);
    clienteNome = cliRs.rows[0].nome;
  } else if (b.cliente_id !== undefined && b.cliente_id !== null && String(b.cliente_id).trim() !== '') {
    const cid = inteiro(b.cliente_id, { nome: 'ID do cliente', obrig: true, min: 1 });
    const cliRs = await db.execute({ sql: 'SELECT id, nome FROM clientes WHERE id = ?', args: [cid] });
    if (!cliRs.rows.length) {
      throw new HttpErro(400, 'Cliente não encontrado. Confira o ID do cliente informado.');
    }
    clienteId = cid;
    clienteNome = cliRs.rows[0].nome;
  } else {
    const nomeLivre = texto(b.cliente_nome, { nome: 'Nome do cliente', obrig: true, max: 100 });
    const ach = await db.execute({ sql: 'SELECT id, nome FROM clientes WHERE LOWER(nome) = LOWER(?)', args: [nomeLivre] });
    if (ach.rows.length) {
      clienteId = Number(ach.rows[0].id);
      clienteNome = ach.rows[0].nome;
    } else {
      const novoCli = await db.execute({ sql: 'INSERT INTO clientes(nome) VALUES (?)', args: [nomeLivre] });
      clienteId = Number(novoCli.lastInsertRowid);
      clienteNome = nomeLivre;
    }
  }

  const lote = texto(b.lote, { nome: 'Lote', max: 60 }) || lotePadraoHoje();

  const abertos = await db.execute({
    sql: `SELECT numero_reserva FROM reservas_emprestimos WHERE numero_reserva IN (${numeros.map(() => '?').join(',')}) AND devolvido_em IS NULL`,
    args: numeros,
  });
  if (abertos.rows.length) {
    throw new HttpErro(409, `A reserva ${abertos.rows[0].numero_reserva} já possui um empréstimo em aberto.`);
  }

  const agora = agoraLocalISO();
  const criados = [];
  for (const numero_reserva of numeros) {
    let ins;
    try {
      ins = await db.execute({
        sql: "INSERT INTO reservas_emprestimos(numero_reserva, cliente_id, motorista_id, lote, criado_em) VALUES (?,?,?,?,datetime('now'))",
        args: [numero_reserva, clienteId, req.user.id, lote],
      });
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) {
        throw new HttpErro(409, `A reserva ${numero_reserva} já possui um empréstimo em aberto.`);
      }
      throw e;
    }
    const empId = Number(ins.lastInsertRowid);
    criados.push({ id: empId, numero_reserva, cliente_id: clienteId, cliente: clienteNome, lote });

    await db.execute({
      sql: `INSERT INTO gerente_notificacoes_motorista(tipo, referencia_id, motorista_id, cliente_id, titulo, detalhes, criado_em)
            VALUES ('reserva_emprestimo', ?, ?, ?, ?, ?, ?)`,
      args: [
        empId, req.user.id, clienteId,
        `Reserva ${numero_reserva} emprestada para o cliente ${clienteNome}`,
        `Motorista: ${req.user.nome} · ${lote}`,
        agora,
      ],
    });
  }

  res.status(201).json({
    ...criados[0],
    itens: criados,
    total_criados: criados.length,
    lote,
  });
}));

r.put('/reservas/:id/devolver', wrap(async (req, res) => {
  const id = inteiro(req.params.id, { obrig: true, nome: 'Empréstimo', min: 1 });
  const atual = await db.execute({
    sql: `SELECT e.id, e.numero_reserva, e.cliente_id, c.nome AS cliente, e.devolvido_em
          FROM reservas_emprestimos e
          JOIN clientes c ON c.id = e.cliente_id
          WHERE e.id = ? AND e.motorista_id = ?`,
    args: [id, req.user.id],
  });
  if (!atual.rows.length) throw new HttpErro(404, 'Empréstimo não encontrado para você.');
  if (atual.rows[0].devolvido_em !== null) throw new HttpErro(409, 'Este empréstimo já foi devolvido.');
  const row = atual.rows[0];

  const b = req.body || {};
  const rUp = await db.execute({
    sql: "UPDATE reservas_emprestimos SET devolvido_em = datetime('now') WHERE id = ? AND motorista_id = ? AND devolvido_em IS NULL",
    args: [id, req.user.id],
  });
  if (!rUp.rowsAffected) throw new HttpErro(409, 'Este empréstimo já foi devolvido.');

  const agora = agoraLocalISO();
  let comprovante = null;
  if (b.gerar_comprovante !== false && (b.recebedor || b.anexar_comprovante)) {
    const recebedor = texto(b.recebedor, { nome: 'Nome de quem recebeu', max: 100 }) || row.cliente;
    const cpf = texto(b.cpf, { nome: 'CPF', max: 20 });
    const cnpj = texto(b.cnpj, { nome: 'CNPJ', max: 24 });
    const obs = texto(b.observacao, { nome: 'Observação', max: 350 }) || `Devolução da reserva ${row.numero_reserva}`;
    const insCp = await db.execute({
      sql: `INSERT INTO motorista_comprovantes(
              tipo_origem, origem_id, cliente_id, cliente_nome, servico,
              numero_pedido, numero_reserva, recebedor, cpf, cnpj, documento, observacao,
              data, hora, motorista_id, enviado_gerente_em, criado_em, atualizado_em
            ) VALUES ('reserva', ?, ?, ?, 'Devolução de Reserva', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id, row.cliente_id, row.cliente, `RES-${row.numero_reserva}`, String(row.numero_reserva),
        recebedor, cpf, cnpj, cpf || cnpj || null, obs, hojeISO(), hhmm(), req.user.id, agora, agora, agora,
      ],
    });
    const cpId = Number(insCp.lastInsertRowid);
    const cpRs = await db.execute({ sql: 'SELECT * FROM motorista_comprovantes WHERE id = ?', args: [cpId] });
    comprovante = cpRs.rows[0] ? { ...cpRs.rows[0] } : null;

    await db.execute({
      sql: `INSERT INTO gerente_notificacoes_motorista(tipo, referencia_id, motorista_id, cliente_id, titulo, detalhes, criado_em)
            VALUES ('comprovante', ?, ?, ?, ?, ?, ?)`,
      args: [
        cpId, req.user.id, row.cliente_id,
        `Comprovante de devolução enviado por ${req.user.nome} — ${row.cliente}`,
        `Reserva ${row.numero_reserva} · Recebedor: ${recebedor}`,
        agora,
      ],
    });
  }

  res.json({ ok: true, comprovante });
}));

module.exports = r;

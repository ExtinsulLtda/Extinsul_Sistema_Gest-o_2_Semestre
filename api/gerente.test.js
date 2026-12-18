const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const U = require('./util');

test('subtrairMesesISO calcula 1 mes antes do vencimento com ajuste seguro de fim de mes', () => {
  assert.equal(U.subtrairMesesISO('2027-05-01', 1), '2027-04-01');
  assert.equal(U.subtrairMesesISO('2027-01-15', 1), '2026-12-15');
  assert.equal(U.subtrairMesesISO('2027-03-31', 1), '2027-02-28');
  assert.equal(U.subtrairMesesISO('2024-03-31', 1), '2024-02-29');
  assert.equal(U.subtrairMesesISO(null, 1), null);
});

test('dashboard do gerente traz novidades reais ordenadas do mais recente ao mais antigo e regra de 1 mes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extinsul-ger-'));
  const dbPath = path.join(tmpDir, 'teste.db');
  const prevUrl = process.env.TURSO_DATABASE_URL;
  const prevToken = process.env.TURSO_AUTH_TOKEN;

  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + dbPath;

  for (const mod of ['./db', './util', './migrate', './auth', './shared', './pecas', './reservas', './operador', './gerente', './motorista', '../src/app']) {
    const resolved = require.resolve(mod);
    delete require.cache[resolved];
  }

  const db = require('./db');
  const { migrar } = require('./migrate');
  const app = require('../src/app');

  await migrar();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  function guardarCookies(res, jar) {
    const lista = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of lista) {
      const [par] = String(sc).split(';');
      const idx = par.indexOf('=');
      if (idx > 0) jar.set(par.slice(0, idx).trim(), par.slice(idx + 1).trim());
    }
  }

  async function reqJson(caminho, { method = 'GET', token: jar, body } = {}) {
    const cookieStr = jar instanceof Map && jar.size
      ? [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      : '';
    const res = await fetch(baseUrl + caminho, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ExtinsulFetch',
        ...(cookieStr ? { Cookie: cookieStr } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (jar instanceof Map) guardarCookies(res, jar);
    const json = await res.json();
    return { status: res.status, json };
  }

  async function autenticar(nome, pin) {
    const jar = new Map();
    const p1 = await reqJson('/api/login', { method: 'POST', token: jar, body: { pin } });
    assert.equal(p1.status, 200);
    const p2 = await reqJson('/api/login/confirmar-nome', {
      method: 'POST',
      token: jar,
      body: { desafio_token: p1.json.desafio_token, nome },
    });
    assert.equal(p2.status, 200);
    return jar;
  }

  try {
    // Tabela preparada extintores_novidades existe no banco
    const tab = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='extintores_novidades'");
    assert.equal(tab.rows.length, 1);

    const tokenGer = await autenticar('Carlos Silva', '111111');
    const tokenOp = await autenticar('João Pereira', '222222');

    // Sem cadastros novos de operador, novidades inicia vazio (sem exemplos fixos)
    const dashIni = await reqJson('/api/gerente/dashboard', { token: tokenGer });
    assert.equal(dashIni.status, 200);
    assert.equal(dashIni.json.usuario_nome, 'Carlos Silva');
    assert.deepEqual(dashIni.json.novidades, []);
    assert.ok(dashIni.json.total >= 30);

    // Ordens de servico continuam preservadas
    const osList = await reqJson('/api/gerente/os', { token: tokenGer });
    assert.equal(osList.status, 200);
    assert.ok(osList.json.itens.length >= 1);

    // Operador cadastra 1º extintor (sem foto, com concorrente e vencimento 01/05/2027)
    const opExt1 = await reqJson('/api/operador/extintores', {
      method: 'POST',
      token: tokenOp,
      body: {
        cliente_id: 1,
        codigo: 'EXT-NOV-01',
        tipo: 'PQS',
        capacidade: '6 kg',
        local: 'Hall',
        usar_endereco_cliente: true,
        empresa_ultima_vistoria: 'Concorrente Alfa',
        data_ultima_vistoria: '2026-05-01',
        proxima_vistoria: '2027-05-01',
        situacao_procedimento: 'Recarga',
      },
    });
    assert.equal(opExt1.status, 201);

    // Aguarda 1s para garantir ordem cronologica distinta caso mesmo segundo
    await new Promise((r) => setTimeout(r, 1050));

    // Operador cadastra 2º extintor (com foto)
    const imgPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const opExt2 = await reqJson('/api/operador/extintores', {
      method: 'POST',
      token: tokenOp,
      body: {
        cliente_id: 2,
        codigo: 'EXT-NOV-02',
        tipo: 'CO2',
        capacidade: '6 kg',
        local: 'Subsolo',
        usar_endereco_cliente: true,
        proxima_vistoria: '2027-08-15',
        imagem: imgPng,
      },
    });
    assert.equal(opExt2.status, 201);

    // Gerente cadastra um extintor proprio — tambem aparece nas novidades com quem cadastrou
    await new Promise((r) => setTimeout(r, 1050));
    const gerExt = await reqJson('/api/gerente/extintores', {
      method: 'POST',
      token: tokenGer,
      body: {
        cliente_id: 1,
        codigo: 'EXT-GER-01',
        tipo: 'Água',
        usar_endereco_cliente: true,
        data_ultima_vistoria: '2026-09-10',
      },
    });
    assert.equal(gerExt.status, 201);
    assert.equal(gerExt.json.data_vencimento, '2027-09-10');
    assert.equal(gerExt.json.proxima_vistoria, '2027-08-10');

    const dashDepois = await reqJson('/api/gerente/dashboard', { token: tokenGer });
    assert.equal(dashDepois.status, 200);
    assert.equal(dashDepois.json.novidades.length, 3);

    // Mais recente primeiro
    const [prim, seg, terc] = dashDepois.json.novidades;
    assert.equal(prim.codigo, 'EXT-GER-01');
    assert.equal(prim.criado_por_nome, 'Carlos Silva');
    assert.equal(prim.criado_por_perfil, 'gerente');
    assert.equal(prim.data_vencimento, '2027-09-10');
    assert.equal(prim.proxima_vistoria_antecipada, '2027-08-10');

    assert.equal(seg.codigo, 'EXT-NOV-02');
    assert.equal(seg.criado_por_nome, 'João Pereira');
    assert.equal(seg.criado_por_perfil, 'operador');
    assert.equal(seg.data_vencimento, '2027-08-15');
    assert.equal(seg.proxima_vistoria_antecipada, '2027-07-15');
    assert.equal(seg.foto, imgPng);

    assert.equal(terc.codigo, 'EXT-NOV-01');
    assert.equal(terc.empresa_ultima_vistoria, 'Concorrente Alfa');
    assert.equal(terc.data_ultima_vistoria, '2026-05-01');
    assert.equal(terc.data_vencimento, '2027-05-01');
    assert.equal(terc.proxima_vistoria_antecipada, '2027-04-01');
    assert.equal(terc.foto, null);

    // Edicao de extintor grava historico imutavel preservando estado anterior
    const edGer = await reqJson(`/api/gerente/extintores/${gerExt.json.id}`, {
      method: 'PUT',
      token: tokenGer,
      body: {
        cliente_id: 1,
        tipo: 'Água',
        local: 'Portaria Central',
        status: 'em_dia',
        usar_endereco_cliente: true,
        data_ultima_vistoria: '2026-09-10',
        data_vencimento: '2027-09-10',
        proxima_vistoria: '2027-08-10',
      },
    });
    assert.equal(edGer.status, 200);
    const detGer = await reqJson(`/api/gerente/extintores/${gerExt.json.id}`, { token: tokenGer });
    assert.equal(detGer.status, 200);
    assert.ok(detGer.json.historico.length >= 2);
    assert.equal(detGer.json.historico[0].acao, 'edicao');
    assert.equal(detGer.json.historico[0].usuario_nome, 'Carlos Silva');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevUrl === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = prevUrl;
    if (prevToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = prevToken;
  }
});

test('etapas 2, 3 e 4: RBAC Master/restrito, calendario, notificacoes unificadas, email mensal, envio a motorista e reservas P/O', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extinsul-etapas-'));
  const dbPath = path.join(tmpDir, 'teste.db');
  const prevUrl = process.env.TURSO_DATABASE_URL;
  const prevToken = process.env.TURSO_AUTH_TOKEN;

  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + dbPath;

  for (const mod of ['./db', './util', './migrate', './auth', './shared', './pecas', './reservas', './operador', './gerente', './motorista', '../src/app']) {
    const resolved = require.resolve(mod);
    delete require.cache[resolved];
  }

  const db = require('./db');
  const { migrar } = require('./migrate');
  const app = require('../src/app');
  await migrar();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  function guardarCookies(res, jar) {
    const lista = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of lista) {
      const [par] = String(sc).split(';');
      const idx = par.indexOf('=');
      if (idx > 0) jar.set(par.slice(0, idx).trim(), par.slice(idx + 1).trim());
    }
  }

  async function reqJson(caminho, { method = 'GET', token: jar, body } = {}) {
    const cookieStr = jar instanceof Map && jar.size
      ? [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      : '';
    const res = await fetch(baseUrl + caminho, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ExtinsulFetch',
        ...(cookieStr ? { Cookie: cookieStr } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (jar instanceof Map) guardarCookies(res, jar);
    const json = await res.json();
    return { status: res.status, json };
  }

  async function autenticar(nome, pin) {
    const jar = new Map();
    const p1 = await reqJson('/api/login', { method: 'POST', token: jar, body: { pin } });
    assert.equal(p1.status, 200);
    const p2 = await reqJson('/api/login/confirmar-nome', {
      method: 'POST',
      token: jar,
      body: { desafio_token: p1.json.desafio_token, nome },
    });
    assert.equal(p2.status, 200);
    return { token: jar, usuario: p2.json.usuario };
  }

  try {
    const loginMaster = await autenticar('Carlos Silva', '111111');
    const tokenMaster = loginMaster.token;
    assert.equal(loginMaster.usuario.gerente_master, true);

    const tokenOp = (await autenticar('João Pereira', '222222')).token;

    // 1. Nao pode remover o unico Gerente Master ativo
    const remMaster = await reqJson(`/api/gerente/funcionarios/${loginMaster.usuario.id}`, {
      method: 'PUT',
      token: tokenMaster,
      body: {
        nome: 'Carlos Silva',
        perfil: 'gerente',
        ativo: 1,
        gerente_master: false,
      },
    });
    assert.equal(remMaster.status, 400);

    // 2. Criar gerente restrito com APENAS mod_pecas e motorista indisponivel (novos PINs exigem 6+ dígitos)
    const criaRestrito = await reqJson('/api/gerente/funcionarios', {
      method: 'POST',
      token: tokenMaster,
      body: {
        nome: 'Gerente Pecas',
        perfil: 'gerente',
        pin: '777777',
        codigo_apelido: 'GP01',
        gerente_master: false,
        permissoes: {
          mod_extintores: false,
          mod_pecas: true,
          cadastrar_extintor: false,
          editar_extintor: false,
          excluir_registros: false,
          editar_clientes: false,
          editar_funcionarios: false,
          ver_exportar_relatorios: false,
          enviar_motorista: false,
          configurar_email: false,
        },
      },
    });
    assert.equal(criaRestrito.status, 201);

    const criaMotIndisp = await reqJson('/api/gerente/funcionarios', {
      method: 'POST',
      token: tokenMaster,
      body: {
        nome: 'Motorista Folga',
        perfil: 'motorista',
        pin: '888888',
        codigo_apelido: 'MF01',
        disponivel: false,
      },
    });
    assert.equal(criaMotIndisp.status, 201);

    const tokenRestrito = (await autenticar('Gerente Pecas', '777777')).token;
    const tokenMotRoberto = (await autenticar('Roberto Almeida', '333333')).token;

    // Gerente restrito nao pode cadastrar extintor, acessar calendario, configurar email ou alterar permissoes
    const blockExt = await reqJson('/api/gerente/extintores', {
      method: 'POST',
      token: tokenRestrito,
      body: { cliente_id: 1, tipo: 'PQS', usar_endereco_cliente: true, data_ultima_vistoria: '2026-06-01' },
    });
    assert.equal(blockExt.status, 403);
    assert.equal((await reqJson('/api/gerente/calendario?ano=2026&mes=12', { token: tokenRestrito })).status, 403);
    assert.equal((await reqJson('/api/gerente/relatorios/extintores', { token: tokenRestrito })).status, 403);
    assert.equal((await reqJson('/api/gerente/config', { method: 'PUT', token: tokenRestrito, body: { email_mensal_destinatario: 'a@b.com' } })).status, 403);

    // Gerente com mod_pecas abre uma tabela global de pecas e operador lanca uma peca -> salva no banco e notifica
    const novaTabPecas = await reqJson('/api/gerente/pecas/tabelas', {
      method: 'POST',
      token: tokenRestrito,
      body: { nome: 'Tabela Pecas Teste' },
    });
    assert.equal(novaTabPecas.status, 201);

    const pecOpcoes = await reqJson('/api/operador/pecas/resumo', { token: tokenOp });
    assert.equal(pecOpcoes.status, 200);
    assert.ok(pecOpcoes.json.tabelas_pecas_abertas.length >= 1);
    assert.ok(pecOpcoes.json.catalogo.length >= 1);
    const opPeca = await reqJson('/api/operador/pecas', {
      method: 'POST',
      token: tokenOp,
      body: {
        tabela_id: novaTabPecas.json.tabela.id,
        catalogo_id: pecOpcoes.json.catalogo[0].id,
        sequencia: 1,
        os: '1001',
        numero_peca: 'PC-99',
      },
    });
    assert.equal(opPeca.status, 201);

    const meusPecas = await reqJson('/api/operador/pecas/meus', { token: tokenOp });
    assert.equal(meusPecas.status, 200);
    assert.ok(meusPecas.json.pecas.some((p) => p.numero_peca === 'PC-99'));

    const notiRestrito = await reqJson('/api/gerente/notificacoes', { token: tokenRestrito });
    assert.equal(notiRestrito.status, 200);
    assert.equal(notiRestrito.json.extintores.autorizado, false);
    assert.equal(notiRestrito.json.extintores.itens.length, 0);
    assert.equal(notiRestrito.json.pecas.autorizado, true);
    assert.ok(notiRestrito.json.pecas.itens.some((p) => p.numero_peca === 'PC-99'));

    const dashRestrito = await reqJson('/api/gerente/dashboard', { token: tokenRestrito });
    assert.equal(dashRestrito.status, 200);
    assert.deepEqual(dashRestrito.json.novidades, []);

    // Notificacoes do Master contem extintores (este mes / proximo mes) + pecas
    const hoje = U.hojeISO();
    const esteMes = hoje.slice(0, 7);
    const proxMes = U.adicionarMesesISO(`${esteMes}-01`, 1).slice(0, 7);
    const extAlerta = await reqJson('/api/gerente/extintores', {
      method: 'POST',
      token: tokenMaster,
      body: {
        cliente_id: 1,
        codigo: 'EXT-ALERTA-1',
        tipo: 'CO2',
        usar_endereco_cliente: true,
        data_ultima_vistoria: U.subtrairMesesISO(`${proxMes}-10`, 12),
        data_vencimento: `${proxMes}-10`,
        proxima_vistoria: `${esteMes}-10`,
      },
    });
    assert.equal(extAlerta.status, 201);
    const notiMaster = await reqJson('/api/gerente/notificacoes', { token: tokenMaster });
    assert.equal(notiMaster.status, 200);
    assert.ok(notiMaster.json.extintores.itens.some((x) => x.codigo === 'EXT-ALERTA-1'));
    assert.ok(notiMaster.json.pecas.itens.some((p) => p.numero_peca === 'PC-99'));

    // 3. Calendario + Anotacoes sem limite de ano
    const [anoProx, mesProx] = proxMes.split('-');
    const cal = await reqJson(`/api/gerente/calendario?ano=${anoProx}&mes=${Number(mesProx)}`, { token: tokenMaster });
    assert.equal(cal.status, 200);
    assert.ok(cal.json.extintores.some((e) => e.codigo === 'EXT-ALERTA-1'));

    const criaAnot = await reqJson('/api/gerente/calendario/anotacoes', {
      method: 'POST',
      token: tokenMaster,
      body: { data: '2035-08-15', titulo: 'Vistoria futura', anotacao: 'Conferir renovação em 2035' },
    });
    assert.equal(criaAnot.status, 201);
    const cal2035 = await reqJson('/api/gerente/calendario?ano=2035&mes=8', { token: tokenMaster });
    assert.equal(cal2035.status, 200);
    assert.equal(cal2035.json.anotacoes.length, 1);

    // 4. Configuracao de e-mail mensal + previa sem simular envio SMTP
    const cfgPut = await reqJson('/api/gerente/config', {
      method: 'PUT',
      token: tokenMaster,
      body: { email_mensal_destinatario: 'gestao@extinsul.com.br' },
    });
    assert.equal(cfgPut.status, 200);
    const previa = await reqJson('/api/gerente/email-mensal/previa', { token: tokenMaster });
    assert.equal(previa.status, 200);
    assert.equal(previa.json.email_mensal_destinatario, 'gestao@extinsul.com.br');
    assert.equal(previa.json.provedor_configurado, false);
    assert.match(previa.json.aviso_servico_externo, /SMTP|externo/i);

    // 5. Relatorios multi-mes + Fluxo Vermelho -> Amarelo -> Verde -> Motorista le
    const rel = await reqJson(`/api/gerente/relatorios/extintores?meses=${encodeURIComponent(proxMes)}&incluir_vencidos=1`, {
      token: tokenMaster,
    });
    assert.equal(rel.status, 200);
    const itemRel = rel.json.itens.find((i) => i.id === extAlerta.json.id);
    assert.ok(itemRel);
    assert.equal(itemRel.envio_estado, 'nao_verificado');

    // Verificar -> Amarelo
    const verif = await reqJson('/api/gerente/extintores/verificar', {
      method: 'PUT',
      token: tokenMaster,
      body: { ids: [extAlerta.json.id], verificado: true },
    });
    assert.equal(verif.status, 200);

    // Rejeita envio para motorista indisponivel
    const motList = await reqJson('/api/gerente/opcoes', { token: tokenMaster });
    assert.equal(motList.status, 200);
    const motRoberto = motList.json.motoristas.find((m) => m.nome === 'Roberto Almeida');
    const motFolga = motList.json.motoristas.find((m) => m.nome === 'Motorista Folga');
    assert.equal(motRoberto.disponivel, true);
    assert.equal(motFolga.disponivel, false);

    const envioIndisp = await reqJson('/api/gerente/extintores/enviar-motorista', {
      method: 'POST',
      token: tokenMaster,
      body: { ids: [extAlerta.json.id], motorista_id: motFolga.id },
    });
    assert.equal(envioIndisp.status, 400);

    // Envia para motorista disponivel -> Verde
    const envioOk = await reqJson('/api/gerente/extintores/enviar-motorista', {
      method: 'POST',
      token: tokenMaster,
      body: { ids: [extAlerta.json.id], motorista_id: motRoberto.id, observacao: 'Retirar pela manhã' },
    });
    assert.equal(envioOk.status, 200);

    const relDepois = await reqJson(`/api/gerente/relatorios/extintores?meses=${encodeURIComponent(proxMes)}`, {
      token: tokenMaster,
    });
    const itemVerde = relDepois.json.itens.find((i) => i.id === extAlerta.json.id);
    assert.equal(itemVerde.envio_estado, 'enviado');
    assert.equal(itemVerde.enviado_motorista_nome, 'Roberto Almeida');

    // Motorista recebe no dashboard e marca como lida
    const dashMot = await reqJson('/api/motorista/dashboard', { token: tokenMotRoberto });
    assert.equal(dashMot.status, 200);
    const envioMot = dashMot.json.envios_extintores.find((ev) => ev.extintor_id === extAlerta.json.id);
    assert.ok(envioMot);
    assert.equal(envioMot.lida_em, null);
    assert.equal(envioMot.observacao, 'Retirar pela manhã');

    const lerMot = await reqJson(`/api/motorista/extintores-envios/${envioMot.id}/lida`, {
      method: 'PUT',
      token: tokenMotRoberto,
    });
    assert.equal(lerMot.status, 200);

    // 6. Reservas: adicionar novo codigo e salvar tabela com motivos P e O (+ motivo_texto)
    const codNovo = await reqJson('/api/gerente/reservas-codigos', {
      method: 'POST',
      token: tokenMaster,
      body: { codigo: 'RSV-EXT-99', descricao: 'PQS Reserva 6kg' },
    });
    assert.equal(codNovo.status, 201);

    const tabRes = await reqJson('/api/gerente/reservas', {
      method: 'POST',
      token: tokenMaster,
      body: {
        nome: 'Controle Completo P e O',
        linhas: [
          { numero: 901, codigo_reserva: 'RSV-EXT-99', motivo: 'P', movimentacao: 'Vai', cliente_id: 1 },
          { numero: 902, motivo: 'O', motivo_texto: 'Etiqueta danificada', movimentacao: 'Retornou', cliente_id: 2 },
        ],
      },
    });
    assert.equal(tabRes.status, 201);
    assert.equal(tabRes.json.linhas.length, 2);
    assert.equal(tabRes.json.linhas[0].codigo_reserva, 'RSV-EXT-99');
    assert.equal(tabRes.json.linhas[0].motivo, 'P');
    assert.equal(tabRes.json.linhas[1].motivo, 'O');
    assert.equal(tabRes.json.linhas[1].motivo_texto, 'Etiqueta danificada');

    // 7. Normalizacao automatica corrige cadastros com datas incoerentes e registra historico
    const { normalizarDatasExtintores } = require('./migrate');
    await db.execute({
      sql: 'UPDATE extintores SET data_vencimento = ?, proxima_vistoria = ? WHERE id = ?',
      args: ['2027-12-15', '2027-02-15', extAlerta.json.id],
    });
    const corrigidos = await normalizarDatasExtintores();
    const corr = corrigidos.find((c) => c.id === extAlerta.json.id);
    assert.ok(corr);
    assert.equal(corr.antes.proxima_vistoria, '2027-02-15');
    assert.equal(corr.depois.proxima_vistoria, '2027-11-15');

    const detNorm = await reqJson(`/api/gerente/extintores/${extAlerta.json.id}`, { token: tokenMaster });
    assert.equal(detNorm.status, 200);
    assert.equal(detNorm.json.extintor.proxima_vistoria, '2027-11-15');
    assert.ok(detNorm.json.historico.some((h) => h.acao === 'normalizacao_datas'));

    // 8. Nome da empresa salvo em Configuracoes aparece em /api/eu
    const cfgEmpresa = await reqJson('/api/gerente/config', {
      method: 'PUT',
      token: tokenMaster,
      body: { empresa_nome: 'Extinsul Extintores Ltda' },
    });
    assert.equal(cfgEmpresa.status, 200);
    const euAtual = await reqJson('/api/eu', { token: tokenMaster });
    assert.equal(euAtual.status, 200);
    assert.equal(euAtual.json.empresa_nome, 'Extinsul Extintores Ltda');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevUrl === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = prevUrl;
    if (prevToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = prevToken;
  }
});

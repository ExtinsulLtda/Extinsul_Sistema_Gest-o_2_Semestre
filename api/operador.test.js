const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const operadorRouter = require('./operador');

test('006_acessibilidade.sql usa CREATE TABLE IF NOT EXISTS sem ALTER/DROP', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '006_acessibilidade.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS usuario_acessibilidade/i);
  assert.equal(/ALTER\s+TABLE|DROP\s+TABLE/i.test(sql), false);
});

test('validaAcessibilidade aceita faixas validas e rejeita valores fora da faixa', () => {
  assert.deepEqual(
    operadorRouter.validaAcessibilidade({
      tamanho_fonte: 140,
      escala: 110,
      tipo_fonte: 'legivel',
      leitor_tela: true,
      velocidade_voz: 1.5,
      alto_contraste: 1,
      vlibras_pos: { x_pct: 25, y_pct: 40 },
    }),
    {
      tamanho_fonte: 140,
      escala: 110,
      tipo_fonte: 'legivel',
      leitor_tela: 1,
      velocidade_voz: 1.5,
      alto_contraste: 1,
      vlibras_pos_json: '{"x_pct":25,"y_pct":40}',
      vlibras_pos: { x_pct: 25, y_pct: 40 },
    },
  );

  assert.deepEqual(
    operadorRouter.validaAcessibilidade({}),
    {
      tamanho_fonte: 100,
      escala: 100,
      tipo_fonte: 'padrao',
      leitor_tela: 0,
      velocidade_voz: 1,
      alto_contraste: 0,
      vlibras_pos_json: null,
      vlibras_pos: null,
    },
  );

  assert.throws(() => operadorRouter.validaAcessibilidade({ tamanho_fonte: 160 }), /Tamanho da fonte inválido/);
  assert.throws(() => operadorRouter.validaAcessibilidade({ tamanho_fonte: 105 }), /Tamanho da fonte inválido/);
  assert.throws(() => operadorRouter.validaAcessibilidade({ escala: 150 }), /Espaçamento inválido/);
  assert.throws(() => operadorRouter.validaAcessibilidade({ tipo_fonte: 'comic' }), /Tipo de fonte inválido/);
  assert.throws(() => operadorRouter.validaAcessibilidade({ velocidade_voz: 5 }), /Velocidade da voz inválida/);
  assert.throws(() => operadorRouter.validaAcessibilidade({ leitor_tela: 'talvez' }), /Modo leitor de tela inválido/);
});

test('situacaoPrazoExtintor classifica em_dia, proximo e vencida corretamente', () => {
  const hoje = '2026-12-14';
  const limite = '2026-12-21';
  assert.equal(operadorRouter.situacaoPrazoExtintor('em_dia', '2027-02-01', hoje, limite), 'em_dia');
  assert.equal(operadorRouter.situacaoPrazoExtintor('em_dia', '2026-12-18', hoje, limite), 'proximo');
  assert.equal(operadorRouter.situacaoPrazoExtintor('em_atraso', '2026-12-01', hoje, limite), 'vencida');
  assert.equal(operadorRouter.situacaoPrazoExtintor('em_dia', '2026-12-10', hoje, limite), 'vencida');
  assert.equal(operadorRouter.situacaoPrazoExtintor('inativo', '2026-12-10', hoje, limite), 'inativo');
});

test('fluxo integrado de acessibilidade por usuario, dashboard, vistorias e manutencoes em banco isolado', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extinsul-op-'));
  const dbPath = path.join(tmpDir, 'teste.db');
  const prevUrl = process.env.TURSO_DATABASE_URL;
  const prevToken = process.env.TURSO_AUTH_TOKEN;

  // Isola o singleton de banco usando sub-processo? Como node:test roda este arquivo em processo próprio,
  // configuramos TURSO_DATABASE_URL antes de carregar ./db via require limpo se ainda não carregado.
  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + dbPath;

  // Limpa cache caso algum módulo já tenha carregado antes
  for (const mod of ['./db', './migrate', './auth', './operador', './gerente', './motorista', '../src/app']) {
    const resolved = require.resolve(mod);
    delete require.cache[resolved];
  }

  const db = require('./db');
  const { migrar } = require('./migrate');
  const { hashPin } = require('./auth');
  const app = require('../src/app');

  await migrar();

  // Cria segundo operador com PIN legado de 4 dígitos para validar compatibilidade de contas existentes
  const insOpB = await db.execute({
    sql: 'INSERT INTO usuarios(nome, perfil, pin_hash, pin_cifrado, ativo) VALUES (?,?,?,NULL,1)',
    args: ['Maria Operadora', 'operador', hashPin('4444')],
  });
  const opBId = Number(insOpB.lastInsertRowid);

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
    assert.equal(p2.json.token, undefined);
    assert.ok(jar.get('extinsul_token'));
    return jar;
  }

  try {
    const tokenA = await autenticar('João Pereira', '222222');
    const tokenB = await autenticar('Maria Operadora', '4444');

    // 1. Preferências padrão para Operador A
    const padraoA = await reqJson('/api/operador/acessibilidade', { token: tokenA });
    assert.equal(padraoA.status, 200);
    assert.equal(padraoA.json.tamanho_fonte, 100);
    assert.equal(padraoA.json.alto_contraste, false);

    // 2. Operador A altera preferências (tentativa de enviar usuario_id de outro deve ser ignorada)
    const salvoA = await reqJson('/api/operador/acessibilidade', {
      method: 'PUT',
      token: tokenA,
      body: { usuario_id: opBId, tamanho_fonte: 140, escala: 110, leitor_tela: true, alto_contraste: true },
    });
    assert.equal(salvoA.status, 200);
    assert.equal(salvoA.json.preferencias.tamanho_fonte, 140);
    assert.equal(salvoA.json.preferencias.escala, 110);
    assert.equal(salvoA.json.preferencias.leitor_tela, true);
    assert.equal(salvoA.json.preferencias.alto_contraste, true);
    assert.notEqual(salvoA.json.preferencias.usuario_id, opBId);

    // 3. Operador B mantém suas próprias preferências independentes
    const prefB = await reqJson('/api/operador/acessibilidade', { token: tokenB });
    assert.equal(prefB.status, 200);
    assert.equal(prefB.json.tamanho_fonte, 100);
    assert.equal(prefB.json.alto_contraste, false);

    // 4. Novo login do Operador A recupera exatamente as preferências salvas no banco
    const novoTokenA = await autenticar('João Pereira', '222222');
    const recupA = await reqJson('/api/operador/acessibilidade', { token: novoTokenA });
    assert.equal(recupA.status, 200);
    assert.equal(recupA.json.tamanho_fonte, 140);
    assert.equal(recupA.json.escala, 110);
    assert.equal(recupA.json.leitor_tela, true);
    assert.equal(recupA.json.alto_contraste, true);

    // 5. Dashboard retorna nome dinâmico e contadores de vencimentos
    const dash = await reqJson('/api/operador/dashboard', { token: novoTokenA });
    assert.equal(dash.status, 200);
    assert.equal(dash.json.usuario_nome, 'João Pereira');
    assert.equal(typeof dash.json.em_dia, 'number');
    assert.equal(typeof dash.json.vencimento_proximo, 'number');
    assert.equal(typeof dash.json.atrasados, 'number');
    assert.equal(typeof dash.json.minhas_vistorias, 'number');
    assert.ok(Array.isArray(dash.json.extintores_vencimentos));

    // 6. Vencimentos e filtro de autoria
    const vencA = await reqJson('/api/operador/vistorias/vencimentos?somente_meus=1', { token: novoTokenA });
    const vencB = await reqJson('/api/operador/vistorias/vencimentos?somente_meus=1', { token: tokenB });
    assert.equal(vencA.status, 200);
    assert.ok(vencA.json.itens.length > 0);
    assert.equal(vencB.json.itens.length, 0);

    // 7. Cadastro de extintor com geração automática EXT-### e novos campos de vistoria/empresa/procedimento
    const opcoesRes = await reqJson('/api/operador/opcoes', { token: novoTokenA });
    assert.equal(opcoesRes.status, 200);
    assert.equal(typeof opcoesRes.json.dias_alerta, 'number');
    assert.ok(Array.isArray(opcoesRes.json.procedimentos));
    assert.ok(opcoesRes.json.procedimentos.includes('Recarga'));

    const cli = await reqJson('/api/operador/clientes', { token: novoTokenA });
    const cliId = cli.json.itens[0].id;
    const novoExt = await reqJson('/api/operador/extintores', {
      method: 'POST',
      token: novoTokenA,
      body: {
        cliente_id: cliId,
        tipo: 'PQS',
        status: 'em_dia',
        empresa_ultima_vistoria: 'Concorrente Alfa Ltda.',
        data_ultima_vistoria: '2025-11-10',
        proxima_vistoria: '2025-12-01',
        situacao_procedimento: 'Recarga',
        usar_endereco_cliente: true,
      },
    });
    assert.equal(novoExt.status, 201);
    assert.match(novoExt.json.codigo, /^EXT-\d{3}$/);
    assert.equal(novoExt.json.data_vencimento, '2026-11-10');
    assert.equal(novoExt.json.proxima_vistoria, '2026-10-10');

    // Detalhe preserva empresa, procedimento e calcula proxima_vistoria = data_vencimento - 1 mês automaticamente
    const detExt = await reqJson(`/api/operador/extintores/${novoExt.json.id}`, { token: novoTokenA });
    assert.equal(detExt.status, 200);
    assert.equal(detExt.json.extintor.empresa_ultima_vistoria, 'Concorrente Alfa Ltda.');
    assert.equal(detExt.json.extintor.data_ultima_vistoria, '2025-11-10');
    assert.equal(detExt.json.extintor.data_vencimento, '2026-11-10');
    assert.equal(detExt.json.extintor.proxima_vistoria, '2026-10-10');
    assert.equal(detExt.json.extintor.situacao_procedimento, 'Recarga');
    assert.equal(detExt.json.extintor.status, 'em_atraso');
    assert.equal(detExt.json.extintor.situacao_prazo, 'vencida');

    // Rejeita procedimento inválido
    const invalProc = await reqJson('/api/operador/extintores', {
      method: 'POST',
      token: novoTokenA,
      body: { cliente_id: cliId, tipo: 'PQS', status: 'em_dia', situacao_procedimento: 'Vencido', usar_endereco_cliente: true },
    });
    assert.equal(invalProc.status, 400);

    // 8. Gerente e Motorista também persistem acessibilidade na rota universal /api/acessibilidade e recebem empresa_nome em /api/eu
    const tokenG = await autenticar('Carlos Silva', '111111');
    const tokenM = await autenticar('Roberto Almeida', '333333');

    const euGer = await reqJson('/api/eu', { token: tokenG });
    assert.equal(euGer.status, 200);
    assert.match(euGer.json.empresa_nome, /Extinsul/i);

    const acessGerPut = await reqJson('/api/acessibilidade', {
      method: 'PUT',
      token: tokenG,
      body: { tamanho_fonte: 130, escala: 110, leitor_tela: true, alto_contraste: false },
    });
    assert.equal(acessGerPut.status, 200);
    assert.equal(acessGerPut.json.preferencias.tamanho_fonte, 130);
    assert.equal(acessGerPut.json.preferencias.leitor_tela, true);

    const acessMotPut = await reqJson('/api/acessibilidade', {
      method: 'PUT',
      token: tokenM,
      body: { tamanho_fonte: 150, escala: 120, leitor_tela: false, alto_contraste: true },
    });
    assert.equal(acessMotPut.status, 200);
    assert.equal(acessMotPut.json.preferencias.alto_contraste, true);

    const acessGerGet = await reqJson('/api/acessibilidade', { token: tokenG });
    assert.equal(acessGerGet.status, 200);
    assert.equal(acessGerGet.json.tamanho_fonte, 130);
    assert.equal(acessGerGet.json.alto_contraste, false);

    // 9. Gerente continua acessando OS normalmente (dados preservados)
    const osGerente = await reqJson('/api/gerente/os', { token: tokenG });
    assert.equal(osGerente.status, 200);
    assert.ok(osGerente.json.itens.length >= 5);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevUrl === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = prevUrl;
    if (prevToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = prevToken;
  }
});

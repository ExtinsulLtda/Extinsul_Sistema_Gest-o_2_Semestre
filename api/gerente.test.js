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

  for (const mod of ['./db', './util', './migrate', './auth', './shared', './operador', './gerente', './motorista', '../src/app']) {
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

  async function reqJson(caminho, { method = 'GET', token, body } = {}) {
    const res = await fetch(baseUrl + caminho, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  async function autenticar(nome, pin) {
    const p1 = await reqJson('/api/login', { method: 'POST', body: { pin } });
    assert.equal(p1.status, 200);
    const p2 = await reqJson('/api/login/confirmar-nome', {
      method: 'POST',
      body: { desafio_token: p1.json.desafio_token, nome },
    });
    assert.equal(p2.status, 200);
    return p2.json.token;
  }

  try {
    // Tabela preparada extintores_novidades existe no banco
    const tab = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='extintores_novidades'");
    assert.equal(tab.rows.length, 1);

    const tokenGer = await autenticar('Carlos Silva', '1111');
    const tokenOp = await autenticar('João Pereira', '2222');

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

    // Gerente cadastra um extintor proprio — nao entra na fila de novidades de operadores
    const gerExt = await reqJson('/api/gerente/extintores', {
      method: 'POST',
      token: tokenGer,
      body: {
        cliente_id: 1,
        codigo: 'EXT-GER-01',
        tipo: 'Água',
        usar_endereco_cliente: true,
        proxima_vistoria: '2027-09-10',
      },
    });
    assert.equal(gerExt.status, 201);

    const dashDepois = await reqJson('/api/gerente/dashboard', { token: tokenGer });
    assert.equal(dashDepois.status, 200);
    assert.equal(dashDepois.json.novidades.length, 2);

    // Mais recente primeiro
    const [prim, seg] = dashDepois.json.novidades;
    assert.equal(prim.codigo, 'EXT-NOV-02');
    assert.equal(prim.data_vencimento, '2027-08-15');
    assert.equal(prim.proxima_vistoria_antecipada, '2027-07-15');
    assert.equal(prim.foto, imgPng);

    assert.equal(seg.codigo, 'EXT-NOV-01');
    assert.equal(seg.empresa_ultima_vistoria, 'Concorrente Alfa');
    assert.equal(seg.data_ultima_vistoria, '2026-05-01');
    assert.equal(seg.data_vencimento, '2027-05-01');
    assert.equal(seg.proxima_vistoria_antecipada, '2027-04-01');
    assert.equal(seg.foto, null);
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

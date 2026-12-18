const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

function limparModulos() {
  for (const mod of ['./db', './util', './migrate', './rotas', './auth', './shared', './pecas', './reservas', './operador', './gerente', './motorista', '../src/app']) {
    try {
      delete require.cache[require.resolve(mod)];
    } catch { /* ignora */ }
  }
}

test('Suite de seguranca: cookies HttpOnly, logout JTI, CSRF, PIN 6+, lockout, RBAC, IDOR, uploads, limites e cabecalhos', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extinsul-sec-'));
  const dbPath = path.join(tmpDir, 'teste.db');
  const prevUrl = process.env.TURSO_DATABASE_URL;
  const prevToken = process.env.TURSO_AUTH_TOKEN;

  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + dbPath;
  limparModulos();

  const db = require('./db');
  const { migrar } = require('./migrate');
  const { hashPin } = require('./auth');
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
    return lista;
  }

  async function reqRaw(caminho, { method = 'GET', jar, headers = {}, body } = {}) {
    const cookieStr = jar instanceof Map && jar.size
      ? [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      : '';
    const res = await fetch(baseUrl + caminho, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ExtinsulFetch',
        ...(cookieStr ? { Cookie: cookieStr } : {}),
        ...headers,
      },
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    const setCookies = jar instanceof Map ? guardarCookies(res, jar) : [];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* não json */ }
    return { status: res.status, headers: res.headers, setCookies, json, text };
  }

  async function autenticar(nome, pin) {
    const jar = new Map();
    const p1 = await reqRaw('/api/login', { method: 'POST', jar, body: { pin } });
    assert.equal(p1.status, 200);
    const p2 = await reqRaw('/api/login/confirmar-nome', {
      method: 'POST',
      jar,
      body: { desafio_token: p1.json.desafio_token, nome },
    });
    assert.equal(p2.status, 200);
    return { jar, setCookies: p2.setCookies, usuario: p2.json.usuario, body: p2.json };
  }

  try {
    // 1. Cabeçalhos de segurança + CSP sem 'unsafe-inline' em script-src
    const statusResp = await reqRaw('/api/login/status');
    assert.equal(statusResp.status, 200);
    assert.equal(statusResp.headers.get('x-powered-by'), null);
    assert.equal(statusResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(statusResp.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const csp = statusResp.headers.get('content-security-policy') || '';
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) || '';
    assert.ok(scriptSrc.includes("'self'"));
    assert.equal(scriptSrc.includes("'unsafe-inline'"), false);

    // 2. Bloqueio de acesso sem login e rejeição de Authorization Bearer
    for (const rotaPrivada of ['/api/eu', '/api/acessibilidade', '/api/gerente/dashboard', '/api/operador/dashboard', '/api/motorista/dashboard']) {
      const semAuth = await reqRaw(rotaPrivada);
      assert.equal(semAuth.status, 401);
    }

    // 3. Sessão em cookie HttpOnly (nunca no JSON) + logout real com revogação JTI
    const loginGer = await autenticar('Carlos Silva', '111111');
    assert.equal(loginGer.body.token, undefined);
    const cookieSessao = loginGer.setCookies.find((c) => c.startsWith('extinsul_token='));
    assert.ok(cookieSessao);
    assert.match(cookieSessao, /HttpOnly/i);
    assert.match(cookieSessao, /SameSite=Lax/i);

    const tokenCapturado = loginGer.jar.get('extinsul_token');
    assert.ok(tokenCapturado);

    // Header Bearer não é mais aceito
    const comBearer = await reqRaw('/api/eu', {
      headers: { Authorization: `Bearer ${tokenCapturado}` },
    });
    assert.equal(comBearer.status, 401);

    // Logout revoga JTI no banco — mesmo reutilizando o cookie antigo após logout, retorna 401
    const jarReplay = new Map([['extinsul_token', tokenCapturado]]);
    const out = await reqRaw('/api/logout', { method: 'POST', jar: loginGer.jar });
    assert.equal(out.status, 200);
    const aposLogout = await reqRaw('/api/eu', { jar: jarReplay });
    assert.equal(aposLogout.status, 401);

    // 4. Proteção CSRF (cabeçalho customizado + origem)
    const loginGer2 = await autenticar('Carlos Silva', '111111');
    const csrfSemCab = await fetch(baseUrl + '/api/gerente/clientes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `extinsul_token=${loginGer2.jar.get('extinsul_token')}`,
      },
      body: JSON.stringify({ nome: 'Teste CSRF' }),
    });
    assert.equal(csrfSemCab.status, 403);

    const csrfOrigemRuim = await reqRaw('/api/gerente/clientes', {
      method: 'POST',
      jar: loginGer2.jar,
      headers: { Origin: 'https://evil.example' },
      body: { nome: 'Teste CSRF Origem' },
    });
    assert.equal(csrfOrigemRuim.status, 403);

    // 5. Política de PIN (aceita legado 4 dígitos em contas existentes, exige 6..12 dígitos em novos e troca; troca invalida sessão anterior via token_version)
    await db.execute({
      sql: "INSERT INTO usuarios(nome, perfil, pin_hash, pin_cifrado, ativo) VALUES ('Operador Legado', 'operador', ?, NULL, 1)",
      args: [hashPin('4444')],
    });
    const loginLegado = await autenticar('Operador Legado', '4444');
    assert.equal(loginLegado.usuario.nome, 'Operador Legado');

    const criaPinCurto = await reqRaw('/api/gerente/funcionarios', {
      method: 'POST',
      jar: loginGer2.jar,
      body: { nome: 'Operador Curto', perfil: 'operador', pin: '4321' },
    });
    assert.equal(criaPinCurto.status, 400);

    const criaOpNovo = await reqRaw('/api/gerente/funcionarios', {
      method: 'POST',
      jar: loginGer2.jar,
      body: { nome: 'Operador Novo 6', perfil: 'operador', pin: '654321' },
    });
    assert.equal(criaOpNovo.status, 201);

    // Endpoint de revelar PIN removido + pin_cifrado nulled
    const pinReveal = await reqRaw(`/api/gerente/funcionarios/${criaOpNovo.json.id}/pin`, { jar: loginGer2.jar });
    assert.equal(pinReveal.status, 404);
    const uRow = (await db.execute({ sql: 'SELECT pin_cifrado FROM usuarios WHERE id = ?', args: [criaOpNovo.json.id] })).rows[0];
    assert.equal(uRow.pin_cifrado, null);

    // Troca de PIN do próprio usuário invalida cookie antigo por token_version
    const sessOpA = await autenticar('Operador Novo 6', '654321');
    const tokenOpAntigo = new Map([['extinsul_token', sessOpA.jar.get('extinsul_token')]]);
    const trocaCurta = await reqRaw('/api/eu/pin', {
      method: 'PUT',
      jar: sessOpA.jar,
      body: { atual: '654321', novo: '1234' },
    });
    assert.equal(trocaCurta.status, 400);

    const trocaOk = await reqRaw('/api/eu/pin', {
      method: 'PUT',
      jar: sessOpA.jar,
      body: { atual: '654321', novo: '987654' },
    });
    assert.equal(trocaOk.status, 200);
    // Novo cookie segue funcionando; cookie anterior foi invalidado por token_version
    assert.equal((await reqRaw('/api/eu', { jar: sessOpA.jar })).status, 200);
    assert.equal((await reqRaw('/api/eu', { jar: tokenOpAntigo })).status, 401);

    // 6. RBAC e prevenção de escalação de privilégio
    const criaGerRestrito = await reqRaw('/api/gerente/funcionarios', {
      method: 'POST',
      jar: loginGer2.jar,
      body: {
        nome: 'Gerente Restrito Sec',
        perfil: 'gerente',
        pin: '777788',
        gerente_master: false,
        permissoes: { editar_funcionarios: true, mod_extintores: true },
      },
    });
    assert.equal(criaGerRestrito.status, 201);
    const sessRestrito = await autenticar('Gerente Restrito Sec', '777788');

    // Não-master não pode criar gerente, nem editar master, nem se promover a master
    const escalar1 = await reqRaw('/api/gerente/funcionarios', {
      method: 'POST',
      jar: sessRestrito.jar,
      body: { nome: 'Novo Gerente', perfil: 'gerente', pin: '888899' },
    });
    assert.equal(escalar1.status, 403);

    const escalar2 = await reqRaw(`/api/gerente/funcionarios/${loginGer2.usuario.id}`, {
      method: 'PUT',
      jar: sessRestrito.jar,
      body: { nome: 'Hack Master', perfil: 'operador', ativo: 1 },
    });
    assert.equal(escalar2.status, 403);

    const escalar3 = await reqRaw(`/api/gerente/funcionarios/${criaGerRestrito.json.id}`, {
      method: 'PUT',
      jar: sessRestrito.jar,
      body: { nome: 'Gerente Restrito Sec', perfil: 'gerente', ativo: 1, gerente_master: true },
    });
    assert.equal(escalar3.status, 403);

    // 7. IDOR no Motorista: Motorista B não acessa pedidos/visitas/trajetos de Motorista A
    const criaMotB = await reqRaw('/api/gerente/funcionarios', {
      method: 'POST',
      jar: loginGer2.jar,
      body: { nome: 'Motorista B', perfil: 'motorista', pin: '555666', disponivel: true },
    });
    assert.equal(criaMotB.status, 201);
    const sessMotA = await autenticar('Roberto Almeida', '333333');
    const sessMotB = await autenticar('Motorista B', '555666');

    // Cria extintor + verifica + envia APENAS para Motorista A (Roberto)
    const extIdor = await reqRaw('/api/gerente/extintores', {
      method: 'POST',
      jar: loginGer2.jar,
      body: { cliente_id: 1, codigo: 'SEC-IDOR-01', tipo: 'PQS', usar_endereco_cliente: true, data_ultima_vistoria: '2026-07-01' },
    });
    assert.equal(extIdor.status, 201);
    await reqRaw('/api/gerente/extintores/verificar', {
      method: 'PUT',
      jar: loginGer2.jar,
      body: { ids: [extIdor.json.id], verificado: true },
    });
    const opcoesG = await reqRaw('/api/gerente/opcoes', { jar: loginGer2.jar });
    const motA = opcoesG.json.motoristas.find((m) => m.nome === 'Roberto Almeida');
    await reqRaw('/api/gerente/extintores/enviar-motorista', {
      method: 'POST',
      jar: loginGer2.jar,
      body: { ids: [extIdor.json.id], motorista_id: motA.id },
    });

    const pedsMotA = await reqRaw('/api/motorista/pedidos', { jar: sessMotA.jar });
    const envioA = pedsMotA.json.itens.find((p) => p.origem === 'envio' && p.codigo === 'SEC-IDOR-01');
    assert.ok(envioA);

    // Motorista B tenta analisar/registrar visita no envio de Motorista A -> 404/403
    const idorAnalisar = await reqRaw(`/api/motorista/pedidos/envio/${envioA.origem_id}/analisar`, {
      method: 'PUT',
      jar: sessMotB.jar,
      body: { acao: 'iniciar' },
    });
    assert.equal(idorAnalisar.status, 404);

    // Motorista B tenta traçar trajeto para coordenada arbitrária não vinculada a seus pedidos -> 403
    const idorRota = await reqRaw('/api/motorista/rotas/trajeto', {
      method: 'POST',
      jar: sessMotB.jar,
      body: { origem: [-21.55, -45.43], destino: [-23.55, -46.63], endereco: 'Av Paulista, 1000' },
    });
    assert.equal(idorRota.status, 403);

    // 8. Validações de limites, lotes e magic bytes de upload
    const loteGigante = await reqRaw('/api/gerente/extintores/verificar', {
      method: 'PUT',
      jar: loginGer2.jar,
      body: { ids: Array.from({ length: 201 }, (_, i) => i + 1), verificado: true },
    });
    assert.equal(loteGigante.status, 400);

    const sessOp = await autenticar('João Pereira', '222222');
    const fotoForjada = await reqRaw('/api/operador/fotos', {
      method: 'POST',
      jar: sessOp.jar,
      body: {
        imagem: 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64'),
        descricao: 'Tentativa SVG/HTML disfarçado',
      },
    });
    assert.equal(fotoForjada.status, 400);

    const fotoGrande = await reqRaw('/api/operador/fotos', {
      method: 'POST',
      jar: sessOp.jar,
      body: {
        imagem: 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(520 * 1024)]).toString('base64'),
        descricao: 'Grande demais',
      },
    });
    assert.equal(fotoGrande.status, 400);

    // 9. Lockout progressivo após 3 falhas (MAX_FALHAS = 3) ignora X-Forwarded-For falso e bloqueia mesmo sem cookie do dispositivo
    const jarAtacante = new Map();
    for (let t = 1; t <= 2; t += 1) {
      const f = await reqRaw('/api/login', {
        method: 'POST',
        jar: jarAtacante,
        headers: { 'X-Forwarded-For': `198.51.100.${t}` },
        body: { pin: '000000' },
      });
      assert.equal(f.status, 401);
      assert.equal(f.json.erro, 'PIN ou acesso inválido.');
    }
    const f3 = await reqRaw('/api/login', {
      method: 'POST',
      jar: jarAtacante,
      headers: { 'X-Forwarded-For': '198.51.100.99' },
      body: { pin: '000000' },
    });
    assert.equal(f3.status, 429);
    assert.ok(f3.json.bloqueado);
    // Mesmo sem cookie do atacante, o IP real 127.0.0.1 está bloqueado temporariamente (XFF ignorado)
    const f4SemCookie = await reqRaw('/api/login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '203.0.113.55' },
      body: { pin: '111111' },
    });
    assert.equal(f4SemCookie.status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.close?.();
    if (prevUrl === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = prevUrl;
    if (prevToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = prevToken;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    limparModulos();
  }
});

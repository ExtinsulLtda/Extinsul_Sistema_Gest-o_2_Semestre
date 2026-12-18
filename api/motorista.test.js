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

function montarLinkGoogleMapsRota(paradas) {
  const destinos = (paradas || []).map((p) => String(p.endereco_texto || '').trim()).filter(Boolean);
  if (!destinos.length) return '';
  const base = 'https://www.google.com/maps/dir/?api=1&travelmode=driving';
  const destFinal = encodeURIComponent(destinos[destinos.length - 1]);
  if (destinos.length === 1) return `${base}&destination=${destFinal}`;
  const waypoints = destinos.slice(0, -1).map((d) => encodeURIComponent(d)).join('%7C');
  return `${base}&destination=${destFinal}&waypoints=${waypoints}`;
}

test('Motorista Etapas 1-3: envios+OS, minimapa, limite 15 rotas, visitas máx 10, comprovante, reservas e notificações bidirecionais', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extinsul-mot-'));
  const dbPath = path.join(tmpDir, 'teste.db');
  const prevUrl = process.env.TURSO_DATABASE_URL;
  const prevToken = process.env.TURSO_AUTH_TOKEN;

  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + dbPath;
  limparModulos();

  const db = require('./db');
  const { migrar } = require('./migrate');
  const RotasSrv = require('./rotas');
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
    const tokenGer = await autenticar('Carlos Silva', '111111');
    const tokenMot = await autenticar('Roberto Almeida', '333333');

    const opcoes = await reqJson('/api/gerente/opcoes', { token: tokenGer });
    assert.equal(opcoes.status, 200);
    const motRoberto = opcoes.json.motoristas.find((m) => m.nome === 'Roberto Almeida');
    assert.ok(motRoberto);

    // Prepara vencimento para o próximo mês para testar alerta vermelho no sino do motorista
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const dProx = new Date(hoje.slice(0, 7) + '-15T12:00:00Z');
    dProx.setUTCMonth(dProx.getUTCMonth() + 1);
    const dataProxMes = dProx.toISOString().slice(0, 10);

    // Cria 16 extintores e envia todos ao motorista Roberto
    const extIds = [];
    for (let i = 1; i <= 16; i += 1) {
      const cliId = ((i - 1) % 3) + 1;
      const ex = await reqJson('/api/gerente/extintores', {
        method: 'POST',
        token: tokenGer,
        body: {
          cliente_id: cliId,
          codigo: `MOT-EXT-${String(i).padStart(2, '0')}`,
          tipo: 'PQS',
          capacidade: '6 kg',
          local: `Setor ${i}`,
          usar_endereco_cliente: true,
          proxima_vistoria: i === 1 ? dataProxMes : '2027-08-20',
          situacao_procedimento: 'Recarga',
        },
      });
      assert.equal(ex.status, 201);
      extIds.push(ex.json.id);
    }

    const verif = await reqJson('/api/gerente/extintores/verificar', {
      method: 'PUT',
      token: tokenGer,
      body: { ids: extIds, verificado: true },
    });
    assert.equal(verif.status, 200);

    const enviar = await reqJson('/api/gerente/extintores/enviar-motorista', {
      method: 'POST',
      token: tokenGer,
      body: { ids: extIds, motorista_id: motRoberto.id, observacao: 'Lote de teste Motorista' },
    });
    assert.equal(enviar.status, 200);
    assert.equal(enviar.json.enviados, 16);

    // TESTE 1: Pedido enviado pelo gerente aparece em Rota e Pedidos junto às OS antigas
    const rotaRes = await reqJson('/api/motorista/rota', { token: tokenMot });
    assert.equal(rotaRes.status, 200);
    const pedRes = await reqJson('/api/motorista/pedidos', { token: tokenMot });
    assert.equal(pedRes.status, 200);

    const enviosRota = rotaRes.json.itens.filter((p) => p.origem === 'envio');
    const osRota = pedRes.json.itens.filter((p) => p.origem === 'os');
    assert.equal(enviosRota.length, 16);
    assert.ok(osRota.length >= 1, 'OS legadas continuam aparecendo em Pedidos');

    const primeiroEnvio = enviosRota.find((p) => p.codigo === 'MOT-EXT-01');
    assert.ok(primeiroEnvio);
    assert.ok(pedRes.json.itens.some((p) => p.origem === 'envio' && p.origem_id === primeiroEnvio.origem_id));

    // Garante rota limpa inicialmente para o teste determinístico das 15 paradas
    const limparIni = await reqJson('/api/motorista/rota/ativar-lote', {
      method: 'PUT',
      token: tokenMot,
      body: { modo: 'limpar' },
    });
    assert.equal(limparIni.status, 200);

    // TESTE 2: Analisar -> Iniciar serviço envia parada ao minimapa (em_rota_ativa: true)
    const ini1 = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/analisar`, {
      method: 'PUT',
      token: tokenMot,
      body: { acao: 'iniciar' },
    });
    assert.equal(ini1.status, 200);
    assert.equal(ini1.json.em_rota_ativa, true);

    const rotaPosIni = await reqJson('/api/motorista/rota', { token: tokenMot });
    assert.equal(rotaPosIni.json.total_ativas, 1);
    assert.equal(rotaPosIni.json.ativas[0].origem_id, primeiroEnvio.origem_id);

    // TESTE 3: Ativar até 15 paradas OK, 16ª bloqueia com HTTP 409 LIMITE_15_ROTAS
    const outrosEnvios = enviosRota.filter((p) => p.origem_id !== primeiroEnvio.origem_id);
    for (let i = 0; i < 14; i += 1) {
      const rOk = await reqJson(`/api/motorista/pedidos/envio/${outrosEnvios[i].origem_id}/analisar`, {
        method: 'PUT',
        token: tokenMot,
        body: { acao: 'iniciar' },
      });
      assert.equal(rOk.status, 200);
    }

    const decimoSexto = outrosEnvios[14];
    const r16 = await reqJson(`/api/motorista/pedidos/envio/${decimoSexto.origem_id}/analisar`, {
      method: 'PUT',
      token: tokenMot,
      body: { acao: 'iniciar' },
    });
    assert.equal(r16.status, 409);
    assert.equal(r16.json.codigo, 'LIMITE_15_ROTAS');
    assert.match(r16.json.erro, /limite de 15 rotas/i);

    // Escolhendo substituir 1 parada funciona normalmente
    const rSub = await reqJson(`/api/motorista/pedidos/envio/${decimoSexto.origem_id}/analisar`, {
      method: 'PUT',
      token: tokenMot,
      body: { acao: 'iniciar', substituir_origem: 'envio', substituir_id: outrosEnvios[0].origem_id },
    });
    assert.equal(rSub.status, 200);
    assert.equal(rSub.json.em_rota_ativa, true);

    // TESTE 4: Link de Google Maps multi-paradas + cache persistente de rota no servidor
    const rotaAtivaAgora = await reqJson('/api/motorista/rota', { token: tokenMot });
    const linkMaps = montarLinkGoogleMapsRota(rotaAtivaAgora.json.ativas);
    assert.match(linkMaps, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&travelmode=driving&destination=/);
    assert.match(linkMaps, /&waypoints=/);

    await db.execute({
      sql: `INSERT INTO rotas_trajetos_cache(chave, origem_lat, origem_lon, destino_lat, destino_lon, distancia_m, duracao_s, geometria_json, provedor, atualizado_em)
            VALUES (?,?,?,?,?,?,?,?,?,?)`,
      args: [
        `osm:-21.5513,-45.4303->-21.5550,-45.4350`,
        -21.5513, -45.4303, -21.555, -45.435,
        1850, 320, JSON.stringify({ type: 'LineString', coordinates: [[-45.4303, -21.5513], [-45.435, -21.555]] }),
        'osrm', new Date().toISOString(),
      ],
    });
    const trajetoCache = await reqJson('/api/motorista/rotas/trajeto', {
      method: 'POST',
      token: tokenMot,
      body: { origem: [-21.5513, -45.4303], destino: [-21.555, -45.435], endereco: primeiroEnvio.endereco_texto },
    });
    assert.equal(trajetoCache.status, 200);
    assert.equal(trajetoCache.json.encontrado, true);
    assert.equal(trajetoCache.json.cache, true);
    assert.equal(trajetoCache.json.distancia_m, 1850);

    // TESTE 5: Valida motivo da visita (lista fixa + Outro obrigatório), salva até 10 visitas por ID e bloqueia 11ª (HTTP 409)
    //          e editar cliente preserva o mesmo ID numérico e as 10 visitas!
    const cliTargetId = primeiroEnvio.cliente_id;
    const rvInvalido = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/visitas`, {
      method: 'POST',
      token: tokenMot,
      body: { data: hoje, hora: '10:00', motivo: 'Motivo inventado' },
    });
    assert.equal(rvInvalido.status, 400);

    const rvOutroSemTxt = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/visitas`, {
      method: 'POST',
      token: tokenMot,
      body: { data: hoje, hora: '10:05', motivo: 'Outro' },
    });
    assert.equal(rvOutroSemTxt.status, 400);

    for (let v = 1; v <= 10; v += 1) {
      const payloadVisita = v === 10
        ? { data: hoje, hora: '10:15', motivo: 'Outro', motivo_outro: 'Portão em manutenção', observacao: 'Teste limite' }
        : { data: hoje, hora: '10:15', motivo: 'Fechado', observacao: `Tentativa ${v}` };
      const rv = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/visitas`, {
        method: 'POST',
        token: tokenMot,
        body: payloadVisita,
      });
      assert.equal(rv.status, 201);
      assert.equal(rv.json.visitas_total, v);
      if (v === 10) assert.equal(rv.json.motivo, 'Outro: Portão em manutenção');
    }
    const rv11 = await reqJson(`/api/motorista/clientes/${cliTargetId}/visitas`, {
      method: 'POST',
      token: tokenMot,
      body: { data: hoje, hora: '11:00', motivo: 'Sem responsável' },
    });
    assert.equal(rv11.status, 409);
    assert.match(rv11.json.erro, /10 visitas/i);

    const edCli = await reqJson(`/api/motorista/clientes/${cliTargetId}`, {
      method: 'PUT',
      token: tokenMot,
      body: { nome: 'Cliente Editado Preservando ID', situacao_motorista: 'resolvido' },
    });
    assert.equal(edCli.status, 200);
    assert.equal(edCli.json.id, cliTargetId);
    const cliPosEd = await reqJson('/api/motorista/clientes', { token: tokenMot });
    const cliAch = cliPosEd.json.itens.find((c) => c.id === cliTargetId);
    assert.equal(cliAch.nome, 'Cliente Editado Preservando ID');
    assert.equal(cliAch.visitas_total, 10);

    // Sino do motorista traz alerta vermelho de vencimento do próximo mês
    const sinoMot = await reqJson('/api/motorista/notificacoes', { token: tokenMot });
    assert.equal(sinoMot.status, 200);
    assert.equal(sinoMot.json.alerta_vermelho, true);
    assert.ok(sinoMot.json.vencimentos_proximo_mes.itens.some((x) => x.codigo === 'MOT-EXT-01'));

    // TESTE 6: Comprovante bloqueado antes de Concluído e liberado após Concluído + reserva avulsa
    const compBloq = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/comprovante`, {
      method: 'POST',
      token: tokenMot,
      body: { recebedor: 'Marcos Silva' },
    });
    assert.equal(compBloq.status, 409);

    const concluir = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/status`, {
      method: 'PUT',
      token: tokenMot,
      body: { status_codigo: 'concluido', nota_conclusao: 'Cliente aceitou e coletado' },
    });
    assert.equal(concluir.status, 200);

    const compOk = await reqJson(`/api/motorista/pedidos/envio/${primeiroEnvio.origem_id}/comprovante`, {
      method: 'POST',
      token: tokenMot,
      body: { recebedor: 'Marcos Silva', cpf: '123.456.789-00', observacao: 'Portaria' },
    });
    assert.equal(compOk.status, 201);
    assert.equal(compOk.json.comprovante.recebedor, 'Marcos Silva');

    const compResAvulsa = await reqJson('/api/motorista/comprovantes/reserva', {
      method: 'POST',
      token: tokenMot,
      body: {
        numero_reserva: '99887',
        cliente_nome: 'Cliente Reserva Avulsa',
        prazo_devolucao: '2027-02-10',
        enviar_gerente: true,
      },
    });
    assert.equal(compResAvulsa.status, 201);
    assert.equal(compResAvulsa.json.comprovante.numero_reserva, '99887');

    // TESTE 7: Código de cliente inexistente em Reservas é recusado (HTTP 400)
    const resCodInvalido = await reqJson('/api/motorista/reservas', {
      method: 'POST',
      token: tokenMot,
      body: { numeros: ['730'], codigo_cliente: '999999', lote: 'Lote Teste' },
    });
    assert.equal(resCodInvalido.status, 400);
    assert.match(resCodInvalido.json.erro, /não encontrado|inexistente/i);

    // TESTE 8: Empréstimo com até 3 reservas + lote cria notificação no sino do Gerente
    const resOk = await reqJson('/api/motorista/reservas', {
      method: 'POST',
      token: tokenMot,
      body: { numeros: ['730', '731'], codigo_cliente: String(cliTargetId), lote: 'Lote Tarde Teste' },
    });
    assert.equal(resOk.status, 201);
    assert.equal(resOk.json.total_criados, 2);

    const notiGer = await reqJson('/api/gerente/notificacoes', { token: tokenGer });
    assert.equal(notiGer.status, 200);
    assert.equal(notiGer.json.motorista.autorizado, true);
    const alertaRes730 = notiGer.json.motorista.itens.find((n) => n.titulo.includes('Reserva 730 emprestada para o cliente'));
    assert.ok(alertaRes730, 'Notificação da reserva 730 apareceu no sino do gerente');

    // Gerente confirma/dá baixa na notificação e motorista recebe a confirmação
    const confGer = await reqJson(`/api/gerente/notificacoes/motorista/${alertaRes730.id}/confirmar`, {
      method: 'POST',
      token: tokenGer,
    });
    assert.equal(confGer.status, 200);

    const notiMotPosConf = await reqJson('/api/motorista/notificacoes', { token: tokenMot });
    assert.ok(notiMotPosConf.json.confirmacoes_gerente.some((c) => c.id === alertaRes730.id));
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

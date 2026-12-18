/* ==========================================================
   Painel do MOTORISTA (Etapas 1, 2 e 3)
   Menu: Início · Rota · Pedidos · Clientes · Comprovantes · Veículos · Reservas
   - Zero chamadas externas do navegador ao Nominatim/OSRM (tudo via servidor com cache)
   - Atualizações dinâmicas sem recarregar a página
   ========================================================== */
(function () {
  'use strict';
  const { esc, fmtData, badge } = Ex;
  const api = Ex.apiDe('motorista');

  const VARGINHA = [-21.5513, -45.4303];
  const STATUS_PADRAO = {
    nao_iniciado: { rotulo: 'Não iniciado', cor: 'cinza' },
    em_andamento: { rotulo: 'Em andamento', cor: 'azul' },
    concluido: { rotulo: 'Concluído', cor: 'verde' },
  };

  function agoraBR() {
    const d = new Date();
    const data = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const hora = d.toLocaleTimeString('en-GB', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).replace(/^24:/, '00:');
    return { data, hora };
  }

  function fmtDataHoraBR(iso) {
    if (!iso) return '—';
    if (Ex.fmtDataHora) return Ex.fmtDataHora(iso);
    const d = new Date(/Z|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso.replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return esc(iso);
    return d.toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function haversineKm(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return Infinity;
    const R = 6371;
    const rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(Number(b[0]) - Number(a[0]));
    const dLon = rad(Number(b[1]) - Number(a[1]));
    const h = Math.sin(dLat / 2) ** 2
      + Math.cos(rad(Number(a[0]))) * Math.cos(rad(Number(b[0]))) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function posicaoAtualAparelho() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (p) => resolve([p.coords.latitude, p.coords.longitude]),
        () => resolve(null),
        { timeout: 8000, maximumAge: 60000 }
      );
    });
  }

  function montarLinkGoogleMapsRota(paradas) {
    const destinos = (paradas || [])
      .map((p) => String(p.endereco_texto || '').trim())
      .filter(Boolean);
    if (!destinos.length) return '';
    const base = 'https://www.google.com/maps/dir/?api=1&travelmode=driving';
    const destFinal = encodeURIComponent(destinos[destinos.length - 1]);
    if (destinos.length === 1) {
      return `${base}&destination=${destFinal}`;
    }
    const waypoints = destinos.slice(0, -1).map((d) => encodeURIComponent(d)).join('%7C');
    return `${base}&destination=${destFinal}&waypoints=${waypoints}`;
  }

  async function copiarTexto(textoCopiar, rotulo = 'Texto copiado.') {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textoCopiar);
        Ex.toast(rotulo);
        return true;
      }
    } catch { /* fallback abaixo */ }
    Ex.modal({
      titulo: 'Copiar manualmente',
      corpo: `<p class="mudo" style="margin-bottom:8px">Copie o conteúdo abaixo:</p>
        <textarea readonly class="entrada" style="width:100%;min-height:90px">${esc(textoCopiar)}</textarea>`,
      botoes: [{ texto: 'Fechar', aoClicar: (m) => m.fechar() }],
    });
    return false;
  }

  function statusBadgePedido(p) {
    if (p.status_rotulo) {
      return `<span class="mot-status-badge mot-st-${esc(p.status_cor || 'azul')}">${esc(p.status_rotulo)}</span>`;
    }
    const st = STATUS_PADRAO[p.status_codigo] || { rotulo: p.status_codigo, cor: 'cinza' };
    return `<span class="mot-status-badge mot-st-${esc(st.cor)}">${esc(st.rotulo)}</span>`;
  }

  function imprimirComprovante(c) {
    const doc = [c.cpf ? `CPF: ${c.cpf}` : '', c.cnpj ? `CNPJ: ${c.cnpj}` : '', !c.cpf && !c.cnpj && c.documento ? c.documento : '']
      .filter(Boolean)
      .join(' · ');
    Ex.imprimir(`Comprovante ${c.numero || ''}`, `<h1>${esc(Ex.obterNomeEmpresa())}</h1><h2>Comprovante de atendimento / entrega</h2>
      <div class="linha"><span><strong>Código:</strong> ${esc(c.numero || c.numero_pedido || '')}</span><span><strong>Serviço:</strong> ${esc(c.servico || c.tipo || '')}</span></div>
      <div class="linha"><span><strong>Cliente:</strong> ${esc(c.cliente || c.cliente_nome || '')}</span></div>
      <div class="linha"><span><strong>Endereço:</strong> ${esc(c.endereco_texto || '—')}</span></div>
      ${c.numero_reserva ? `<div class="linha"><span><strong>Reserva:</strong> ${esc(c.numero_reserva)}</span>${c.prazo_devolucao ? `<span><strong>Devolução prevista:</strong> ${fmtData(c.prazo_devolucao)}</span>` : ''}</div>` : ''}
      <div class="linha"><span><strong>Data/hora:</strong> ${fmtData(c.data)} ${esc(c.hora || '')}</span></div>
      <div class="linha"><span><strong>Recebido por:</strong> ${esc(c.recebedor)}</span><span><strong>CPF / CNPJ:</strong> ${esc(doc || '—')}</span></div>
      ${c.observacao ? `<div class="linha"><span><strong>Observações:</strong> ${esc(c.observacao)}</span></div>` : ''}
      <div class="assin"><div>Assinatura de quem recebeu</div><div>Assinatura do motorista</div></div>`);
  }

  function abrirModalAcoesComprovante(cp, aoAtualizar) {
    const pdf = Ex.gerarComprovantePDF ? Ex.gerarComprovantePDF(cp) : null;
    const m = Ex.modal({
      titulo: `Comprovante · ${cp.numero || cp.numero_pedido || cp.cliente}`,
      corpo: `<div class="detalhe-grid">
          <div><span>Cliente</span>${esc(cp.cliente || cp.cliente_nome)}</div>
          <div><span>Serviço</span>${esc(cp.servico || cp.tipo)}</div>
          <div><span>Recebedor</span>${esc(cp.recebedor)}</div>
          <div><span>Data / Hora</span>${fmtData(cp.data)} ${esc(cp.hora || '')}</div>
          ${cp.cpf ? `<div><span>CPF</span>${esc(cp.cpf)}</div>` : ''}
          ${cp.cnpj ? `<div><span>CNPJ</span>${esc(cp.cnpj)}</div>` : ''}
          ${cp.numero_reserva ? `<div><span>Reserva</span>${esc(cp.numero_reserva)}</div>` : ''}
          ${cp.prazo_devolucao ? `<div><span>Devolução prevista</span>${fmtData(cp.prazo_devolucao)}</div>` : ''}
        </div>
        <div class="mot-mini-acoes" style="margin-top:12px">
          ${pdf ? '<button type="button" class="btn btn-primario" id="cp-baixar-pdf">⬇ Baixar PDF real</button>' : ''}
          <button type="button" class="btn" id="cp-imprimir">🖨 Imprimir</button>
          ${pdf ? '<button type="button" class="btn btn-verde" id="cp-compartilhar">↗ Compartilhar PDF</button>' : ''}
          ${!cp.eh_legado ? '<button type="button" class="btn" id="cp-enviar-gerente">✉ Enviar ao gerente</button>' : ''}
        </div>`,
      botoes: [{ texto: 'Fechar', aoClicar: (mm) => mm.fechar() }],
    });
    const bPdf = m.corpo.querySelector('#cp-baixar-pdf');
    if (bPdf && pdf) bPdf.onclick = () => { pdf.baixar(); Ex.toast(`Arquivo ${pdf.filename} baixado.`); };
    const bImp = m.corpo.querySelector('#cp-imprimir');
    if (bImp) bImp.onclick = () => imprimirComprovante(cp);
    const bShare = m.corpo.querySelector('#cp-compartilhar');
    if (bShare && pdf) bShare.onclick = () => pdf.compartilhar();
    const bGer = m.corpo.querySelector('#cp-enviar-gerente');
    if (bGer) {
      bGer.onclick = async () => {
        bGer.disabled = true;
        try {
          await api(`/comprovantes/${cp.id}/enviar-gerente`, { method: 'POST' });
          Ex.toast('Comprovante enviado para as notificações do gerente.');
          m.fechar();
          if (aoAtualizar) await aoAtualizar();
        } catch (err) {
          bGer.disabled = false;
          Ex.toast(err.message, true);
        }
      };
    }
  }

  /* =========================================================
     SINO DE NOTIFICAÇÕES DO MOTORISTA (topo direito)
     ========================================================= */
  const sinoMotorista = (() => {
    let wrap = null;
    let aberto = false;
    let dados = null;
    let lembreteExibido = '';

    function iniciarPolling() {
      setInterval(() => {
        if (document.visibilityState !== 'hidden') atualizar().catch(() => {});
      }, 30000);
    }

    async function atualizar() {
      try {
        dados = await api('/notificacoes');
        desenhar();
        verificarLembreteTurno();
      } catch { /* silencia falha temporária */ }
    }

    function verificarLembreteTurno() {
      const vp = dados && dados.vencimentos_proximo_mes;
      if (!vp || !vp.mostrar_lembrete_turno || !vp.itens.length) return;
      const chaveDiaTurno = `${Ex.hoje()}:${vp.turno_atual}`;
      if (lembreteExibido === chaveDiaTurno) return;
      lembreteExibido = chaveDiaTurno;
      Ex.toast(`Alerta vermelho (${vp.turno_atual}): ${vp.itens.length} extintor(es) vence(m) no próximo mês.`, true);
    }

    function desenhar() {
      const barra = document.querySelector('.barra');
      if (!barra) return;
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'pec-sino-wrap';
        barra.appendChild(wrap);
        document.addEventListener('click', (ev) => {
          if (aberto && wrap && !wrap.contains(ev.target)) {
            aberto = false;
            desenhar();
          }
        });
      }
      const d = dados || {
        mostrar_ponto: false,
        alerta_vermelho: false,
        total_nao_lidas: 0,
        novos_extintores: [],
        vencimentos_proximo_mes: { itens: [], lembrete_ativo: false, mes_referencia: '' },
        confirmacoes_gerente: [],
      };
      wrap.classList.toggle('mot-sino-alerta-vermelho', Boolean(d.alerta_vermelho));

      const novos = d.novos_extintores || [];
      const vencs = (d.vencimentos_proximo_mes && d.vencimentos_proximo_mes.itens) || [];
      const confs = d.confirmacoes_gerente || [];

      wrap.innerHTML = `
        <button type="button" class="pec-sino-btn" id="mot-sino-btn" aria-label="Notificações" aria-expanded="${aberto ? 'true' : 'false'}" title="Notificações">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          </svg>
          ${d.mostrar_ponto ? `<span class="pec-sino-ponto ${d.alerta_vermelho ? 'mot-sino-ponto-vermelho' : ''}"></span>` : ''}
        </button>
        ${aberto ? `
          <div class="pec-sino-painel">
            <div class="pec-sino-cab">
              <strong>Notificações (${d.total_nao_lidas})</strong>
              <button type="button" class="btn btn-sm" id="mot-sino-visto-tudo">Marcar vistas</button>
            </div>
            <div class="pec-sino-lista">
              <div class="ger-noti-sec">
                <div class="ger-noti-sec-cab">
                  <strong>Vencimentos do próximo mês (${vencs.length})</strong>
                  <button type="button" class="link" id="mot-sino-clientes">Abrir Clientes</button>
                </div>
                ${vencs.length ? `
                  <div class="mudo" style="font-size:11px;margin-bottom:6px">${esc(d.vencimentos_proximo_mes.aviso_externo || '')}</div>
                  ${vencs.map((v) => `
                    <div class="pec-noti-item ger-noti-ext-mes">
                      <div class="pec-noti-topo">
                        <span class="pec-badge pec-badge-em_analise">Alerta vermelho</span>
                        <span class="pec-noti-meta">${fmtData(v.data_vencimento)}</span>
                      </div>
                      <div><strong>${esc(v.codigo)}</strong> — ${esc(v.cliente)}</div>
                      <div class="pec-noti-meta">${esc(v.tipo || '')}${v.local ? ` · ${esc(v.local)}` : ''}</div>
                    </div>`).join('')}`
                  : '<div class="aviso-vazio" style="padding:8px">Nenhum extintor vencendo no próximo mês.</div>'}
              </div>

              <div class="ger-noti-sec">
                <div class="ger-noti-sec-cab">
                  <strong>Novos extintores (${novos.length})</strong>
                  <button type="button" class="link" id="mot-sino-rota">Abrir Rota</button>
                </div>
                ${novos.length ? novos.slice(0, 8).map((n) => `
                  <div class="pec-noti-item ${n.lida_em ? 'ger-noti-mot-ok' : 'ger-noti-mot'}">
                    <div class="pec-noti-topo">
                      <span class="pec-badge ${n.lida_em ? 'pec-badge-conferido' : 'pec-badge-trava'}">${n.lida_em ? 'Lida' : 'Novo envio'}</span>
                      <span class="pec-noti-meta">${fmtDataHoraBR(n.enviado_em)}</span>
                    </div>
                    <div><strong>${esc(n.codigo)}</strong> — ${esc(n.cliente)}</div>
                    <div class="pec-noti-meta">${esc(n.tipo)}${n.data_vencimento ? ` · Venc.: ${fmtData(n.data_vencimento)}` : ''}</div>
                  </div>`).join('') : '<div class="aviso-vazio" style="padding:8px">Nenhum envio do gerente.</div>'}
              </div>

              <div class="ger-noti-sec">
                <div class="ger-noti-sec-cab"><strong>Confirmações do gerente (${confs.length})</strong></div>
                ${confs.length ? confs.slice(0, 6).map((c) => `
                  <div class="pec-noti-item ger-noti-mot-ok">
                    <div class="pec-noti-topo">
                      <span class="pec-badge pec-badge-conferido">Confirmado</span>
                      <span class="pec-noti-meta">${fmtDataHoraBR(c.confirmado_em)}</span>
                    </div>
                    <div>${esc(c.titulo)}</div>
                    <div class="pec-noti-meta">${esc(c.gerente_nome || 'Gerente')}${c.detalhes ? ` · ${esc(c.detalhes)}` : ''}</div>
                  </div>`).join('') : '<div class="aviso-vazio" style="padding:8px">Sem confirmações recentes.</div>'}
              </div>
            </div>
          </div>` : ''}`;

      wrap.querySelector('#mot-sino-btn').onclick = async (ev) => {
        ev.stopPropagation();
        aberto = !aberto;
        desenhar();
        if (aberto) {
          await atualizar();
          await api('/notificacoes/visto', { method: 'POST', body: { tipo: 'vencimentos' } }).catch(() => {});
          await api('/notificacoes/visto', { method: 'POST', body: { tipo: 'confirmacoes' } }).catch(() => {});
          await atualizar();
        }
      };
      const btnTudo = wrap.querySelector('#mot-sino-visto-tudo');
      if (btnTudo) {
        btnTudo.onclick = async (ev) => {
          ev.stopPropagation();
          await api('/notificacoes/visto', { method: 'POST', body: { tipo: 'todos' } });
          Ex.toast('Notificações marcadas como vistas.');
          await atualizar();
        };
      }
      const btnCli = wrap.querySelector('#mot-sino-clientes');
      if (btnCli) btnCli.onclick = () => { aberto = false; desenhar(); location.hash = '#clientes'; };
      const btnRota = wrap.querySelector('#mot-sino-rota');
      if (btnRota) btnRota.onclick = () => { aberto = false; desenhar(); location.hash = '#rotas'; };
    }

    return {
      iniciar() {
        desenhar();
        atualizar();
        iniciarPolling();
      },
      atualizar,
    };
  })();

  /* =========================================================
     MODAIS REUTILIZÁVEIS (Analisar, Presença, Comprovante)
     ========================================================= */
  async function abrirModalAnalisar(p, aoConcluir) {
    const m = Ex.modal({
      titulo: `Analisar parada · ${p.codigo}`,
      largo: true,
      corpo: `<div class="detalhe-grid">
          <div><span>Cliente</span><strong>${esc(p.cliente)} (#${p.cliente_id})</strong></div>
          <div><span>Serviço</span><strong>${esc(p.servico)}</strong></div>
          <div><span>Vencimento</span><strong>${fmtData(p.vencimento) || '—'}</strong></div>
          <div><span>Liberado em</span>${fmtDataHoraBR(p.liberado_em)}</div>
          <div><span>Bairro</span>${esc(p.bairro || '—')}</div>
          <div><span>Telefone</span>${p.telefone ? `<a class="link" href="tel:${esc(p.telefone.replace(/[^\d+]/g, ''))}">${esc(p.telefone)}</a>` : '—'}</div>
          <div style="grid-column:1/-1"><span>Endereço</span>${esc(p.endereco_texto || 'Não informado')}</div>
          ${p.observacao ? `<div style="grid-column:1/-1"><span>Observação do gerente</span>${esc(p.observacao)}</div>` : ''}
        </div>
        <div class="mot-decisao-botoes">
          <button type="button" class="btn mot-btn-iniciar" id="mot-dec-iniciar">✓ Iniciar serviço</button>
          <button type="button" class="btn mot-btn-esperar" id="mot-dec-esperar">⏸ Esperar</button>
        </div>
        <p class="mudo" style="margin-top:8px;font-size:12px">Não há prazo para decidir. Ao iniciar serviço, o pedido entra na rota ativa e aparece no minimapa.</p>`,
      botoes: [{ texto: 'Fechar', aoClicar: (mm) => mm.fechar() }],
    });

    async function enviarDecisao(payload) {
      const resp = await api(`/pedidos/${p.origem}/${p.origem_id}/analisar`, { method: 'PUT', body: payload });
      m.fechar();
      Ex.toast(payload.acao === 'iniciar' ? `${p.codigo} adicionado à rota ativa no minimapa.` : `${p.codigo} mantido em espera.`);
      await sinoMotorista.atualizar();
      if (aoConcluir) await aoConcluir(resp);
    }

    m.corpo.querySelector('#mot-dec-esperar').onclick = async () => {
      try { await enviarDecisao({ acao: 'esperar' }); }
      catch (err) { Ex.toast(err.message, true); }
    };

    m.corpo.querySelector('#mot-dec-iniciar').onclick = async () => {
      try {
        await enviarDecisao({ acao: 'iniciar' });
      } catch (err) {
        if (err.status === 409 && err.dados && err.dados.codigo === 'LIMITE_15_ROTAS') {
          m.fechar();
          abrirModalLimite15(err.dados, p, aoConcluir);
        } else {
          Ex.toast(err.message, true);
        }
      }
    };
  }

  function abrirModalLimite15(dados409, paradaAlvo, aoConcluir) {
    const ativas = dados409.ativas || [];
    const corpo = document.createElement('div');
    corpo.innerHTML = `
      <div class="mot-alerta-banner">
        <div>
          <strong>Limite de 15 rotas ativas atingido</strong>
          <p>${esc(dados409.erro || 'Você atingiu o limite de 15 rotas. Quer seguir uma de cada vez ou escolher as mais importantes?')}</p>
        </div>
      </div>
      ${paradaAlvo ? `
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
          <button type="button" class="btn btn-primario" id="mot-lim-uma">Seguir uma de cada vez (deixar só ${esc(paradaAlvo.codigo)})</button>
        </div>` : ''}
      ${ativas.length && paradaAlvo ? `
        <p style="font-weight:700;margin-bottom:6px">Ou escolha qual parada ativa substituir por ${esc(paradaAlvo.codigo)}:</p>
        <div style="max-height:240px;overflow:auto;display:flex;flex-direction:column;gap:6px">
          ${ativas.map((a) => `
            <button type="button" class="btn" style="justify-content:space-between" data-sub-orig="${esc(a.origem)}" data-sub-id="${a.origem_id}">
              <span><strong>${esc(a.codigo)}</strong> · ${esc(a.cliente)}${a.bairro ? ` (${esc(a.bairro)})` : ''}</span>
              <span>Substituir</span>
            </button>`).join('')}
        </div>` : ''}`;

    const m = Ex.modal({
      titulo: 'Escolher rotas prioritárias',
      corpo,
      largo: true,
      botoes: [{ texto: 'Fechar e gerenciar na lista', aoClicar: (mm) => mm.fechar() }],
    });

    const btnUma = corpo.querySelector('#mot-lim-uma');
    if (btnUma && paradaAlvo) {
      btnUma.onclick = async () => {
        try {
          await api(`/pedidos/${paradaAlvo.origem}/${paradaAlvo.origem_id}/analisar`, {
            method: 'PUT',
            body: { acao: 'iniciar', seguir_uma_por_vez: true },
          });
          Ex.toast(`Agora seguindo apenas ${paradaAlvo.codigo} na rota.`);
          m.fechar();
          if (aoConcluir) await aoConcluir();
        } catch (err) { Ex.toast(err.message, true); }
      };
    }

    corpo.querySelectorAll('[data-sub-id]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/pedidos/${paradaAlvo.origem}/${paradaAlvo.origem_id}/analisar`, {
            method: 'PUT',
            body: { acao: 'iniciar', substituir_origem: btn.dataset.subOrig, substituir_id: Number(btn.dataset.subId) },
          });
          Ex.toast(`${paradaAlvo.codigo} entrou no lugar da parada escolhida.`);
          m.fechar();
          if (aoConcluir) await aoConcluir();
        } catch (err) { Ex.toast(err.message, true); }
      };
    });
  }

  async function acionarCheguei(p, aoConcluir) {
    let obs = '';
    const ok = await Ex.formModal({
      titulo: `Cheguei / Confirmar coleta · ${p.codigo}`,
      textoSalvar: 'Confirmar chegada / coleta',
      introHTML: `<p class="mudo" style="margin-bottom:10px">Cliente: <strong>${esc(p.cliente)}</strong>${p.endereco_texto ? `<br>${esc(p.endereco_texto)}` : ''}</p>`,
      campos: [
        { nome: 'observacao', rotulo: 'Observação da coleta (opcional)', tipo: 'textarea', max: 250, largura: 'cheio', placeholder: 'Ex.: Extintor recolhido na portaria' },
      ],
      salvar: (v) => api(`/pedidos/${p.origem}/${p.origem_id}/cheguei`, { method: 'POST', body: v }).then((r) => { obs = r; return r; }),
    });
    if (ok) {
      Ex.toast(`Chegada confirmada para ${p.codigo}.`);
      if (aoConcluir) await aoConcluir(obs);
    }
  }

  const MOTIVOS_PRESENCA = [
    'Fechado',
    'Sem responsável',
    'Recusou coleta',
    'Endereço errado',
    'Outro',
  ];

  async function abrirConfirmarPresenca({ clienteId, clienteNome, origem = null, origemId = null, visitasTotal = 0 }, aoConcluir) {
    if (visitasTotal >= 10) {
      Ex.toast('Este cliente já atingiu o limite máximo de 10 visitas registradas.', true);
      return;
    }
    const ag = agoraBR();
    let dadosPreenchidos = null;
    const ok = await Ex.formModal({
      titulo: `Confirmar presença · ${clienteNome}`,
      textoSalvar: 'Continuar',
      validarNativo: false,
      introHTML: `<p class="mudo" style="margin-bottom:10px">Histórico de visitas: <strong>${visitasTotal}/10</strong>. Data e hora vêm preenchidas automaticamente e podem ser editadas.</p>`,
      valores: {
        cliente_nome: clienteNome,
        cliente_id_exibicao: `#${clienteId}`,
        data: ag.data,
        hora: ag.hora,
        motivo: '',
        motivo_outro: '',
        observacao: '',
      },
      campos: [
        { nome: 'cliente_nome', rotulo: 'Cliente', leitura: true },
        { nome: 'cliente_id_exibicao', rotulo: 'ID do cliente', leitura: true },
        { nome: 'data', rotulo: 'Data da visita', tipo: 'date', obrig: true },
        { nome: 'hora', rotulo: 'Hora da visita', tipo: 'time', obrig: true },
        {
          nome: 'motivo',
          rotulo: 'Motivo de não ter conseguido buscar o extintor',
          tipo: 'select',
          obrig: true,
          largura: 'cheio',
          opcoes: MOTIVOS_PRESENCA.map((t) => ({ v: t, t })),
        },
        {
          nome: 'motivo_outro',
          rotulo: 'Descreva o motivo (Outro)',
          max: 120,
          largura: 'cheio',
          placeholder: 'Informe o motivo observado no local',
        },
        { nome: 'observacao', rotulo: 'Anotação (opcional)', tipo: 'textarea', max: 350, largura: 'cheio', placeholder: 'Detalhes opcionais sobre a tentativa de coleta...' },
      ],
      aoMontar: (form) => {
        const selMotivo = form.elements.motivo;
        const wrapOutro = form.querySelector('[data-campo="motivo_outro"]');
        const inpOutro = form.elements.motivo_outro;
        const alternarOutro = (focar = false) => {
          const ehOutro = selMotivo && selMotivo.value === 'Outro';
          if (wrapOutro) wrapOutro.style.display = ehOutro ? '' : 'none';
          if (!ehOutro && inpOutro) inpOutro.value = '';
          if (ehOutro && focar && inpOutro) inpOutro.focus();
        };
        if (selMotivo) {
          selMotivo.addEventListener('change', () => alternarOutro(true));
        }
        alternarOutro(false);
      },
      validar: (v, form) => {
        if (!v.data || !/^\d{4}-\d{2}-\d{2}$/.test(v.data)) {
          if (form.elements.data) form.elements.data.focus();
          return 'Informe uma data válida para a visita.';
        }
        if (!v.hora || !/^\d{2}:\d{2}$/.test(v.hora)) {
          if (form.elements.hora) form.elements.hora.focus();
          return 'Informe uma hora válida para a visita.';
        }
        if (!v.motivo) {
          if (form.elements.motivo) form.elements.motivo.focus();
          return 'Selecione o motivo de não ter conseguido buscar o extintor.';
        }
        if (v.motivo === 'Outro' && !v.motivo_outro) {
          const wrapOutro = form.querySelector('[data-campo="motivo_outro"]');
          if (wrapOutro) wrapOutro.style.display = '';
          if (form.elements.motivo_outro) form.elements.motivo_outro.focus();
          return 'Descreva o motivo no campo "Outro".';
        }
        return '';
      },
      salvar: (v) => {
        dadosPreenchidos = {
          data: v.data,
          hora: v.hora,
          motivo: v.motivo,
          ...(v.motivo === 'Outro' ? { motivo_outro: v.motivo_outro } : {}),
          observacao: v.observacao || '',
        };
        return Promise.resolve(true);
      },
    });
    if (!ok || !dadosPreenchidos) return;

    const conf = await Ex.confirmar('Confirmar registro?', {
      titulo: 'Confirmar presença',
      textoOk: 'Sim',
    });
    if (!conf) return;

    try {
      const endpoint = origem && origemId ? `/pedidos/${origem}/${origemId}/visitas` : `/clientes/${clienteId}/visitas`;
      const res = await api(endpoint, { method: 'POST', body: dadosPreenchidos });
      Ex.toast('Presença registrada');
      if (aoConcluir) await aoConcluir(res);
    } catch (err) {
      Ex.toast(err.message, true);
    }
  }

  async function abrirModalGerarComprovantePedido(p, aoConcluir) {
    if (p.status_codigo !== 'concluido') {
      Ex.toast('Marque o pedido como Concluído antes de gerar o comprovante.', true);
      return;
    }
    let gerado = null;
    const ok = await Ex.formModal({
      titulo: `Gerar comprovante · ${p.codigo}`,
      textoSalvar: 'Gerar comprovante',
      introHTML: `<p class="mudo" style="margin-bottom:10px">Cliente: <strong>${esc(p.cliente)}</strong> · Serviço: ${esc(p.servico)}.<br>Se cancelar ou fechar sem salvar, o pedido permanece como <strong>Concluído</strong>.</p>`,
      campos: [
        { nome: 'recebedor', rotulo: 'Nome de quem recebeu', obrig: true, max: 100, largura: 'cheio' },
        { nome: 'cpf', rotulo: 'CPF (opcional)', max: 20 },
        { nome: 'cnpj', rotulo: 'CNPJ (opcional)', max: 24 },
        { nome: 'observacao', rotulo: 'Observação (opcional)', tipo: 'textarea', max: 350, largura: 'cheio' },
      ],
      salvar: (v) => api(`/pedidos/${p.origem}/${p.origem_id}/comprovante`, { method: 'POST', body: v }).then((r) => {
        gerado = r.comprovante;
        return r;
      }),
    });
    if (ok && gerado) {
      Ex.toast('Comprovante gerado com sucesso.');
      abrirModalAcoesComprovante({
        ...gerado,
        cliente: gerado.cliente_nome,
        numero: gerado.numero_pedido,
        tipo: gerado.servico,
      }, aoConcluir);
      if (aoConcluir) await aoConcluir();
    }
  }

  /* =========================================================
     1. INÍCIO (Tela inicial do Motorista)
     ========================================================= */
  async function inicio(cont) {
    const d = await api('/dashboard');
    const sessao = Ex.sessao() || {};
    const nome = d.usuario_nome || sessao.nome || 'Motorista';
    const dt = Ex.dataExtensa();

    const paradasAtivas = d.paradas_ativas || d.rota || [];
    const envios = d.envios_extintores || [];
    const resumo = d.resumo || {
      total_pedidos: 0,
      pendentes: 0,
      em_andamento: 0,
      concluidos: 0,
      concluidas_hoje: 0,
      paradas_ativas: paradasAtivas.length,
      reservas_abertas: 0,
    };

    const vp = d.notificacoes && d.notificacoes.vencimentos_proximo_mes;
    const alertaBanner = vp && vp.lembrete_ativo ? `
      <div class="mot-alerta-banner">
        <div>
          <strong>Alerta vermelho: ${vp.itens.length} extintor(es) vence(m) no próximo mês</strong>
          <p>Toque no sino ou abra Clientes para visualizar a lista completa. ${esc(vp.aviso_externo || '')}</p>
        </div>
        <button type="button" class="btn btn-perigo cheio" data-ir="clientes">Ver em Clientes</button>
      </div>` : '';

    const botoesHome = [
      { pagina: 'rotas', cor: 'op-bloco-azul', titulo: 'Rota', desc: `${resumo.paradas_ativas} parada(s) ativa(s) no minimapa`, ico: '<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>' },
      { pagina: 'pedidos', cor: 'op-bloco-laranja', titulo: 'Pedidos', desc: `${resumo.total_pedidos} pedido(s) e OS`, ico: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="14" x2="14" y2="14"/>' },
      { pagina: 'clientes', cor: 'op-bloco-petroleo', titulo: 'Clientes', desc: `${d.clientes} cliente(s) e visitas`, ico: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/>' },
      { pagina: 'comprovantes', cor: 'op-bloco-roxo', titulo: 'Comprovantes', desc: 'PDF real e envios ao gerente', ico: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/>' },
      { pagina: 'veiculo', cor: 'op-bloco-cinza', titulo: 'Veículos', desc: d.veiculo ? `${d.veiculo.placa} · ${Number(d.veiculo.km_atual).toLocaleString('pt-BR')} km` : 'Km e situação do veículo', ico: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>' },
      { pagina: 'reservas', cor: 'op-bloco-vermelho', titulo: 'Reservas', desc: `${resumo.reservas_abertas} empréstimo(s) em aberto`, ico: '<path d="M8 2h8"/><path d="M12 2v4"/><rect x="7" y="6" width="10" height="15" rx="4"/>' },
    ];

    const totalBase = Math.max(1, resumo.total_pedidos, resumo.reservas_abertas);
    const pct = (v) => Math.min(100, Math.round((v / totalBase) * 100));

    cont.innerHTML = `
      <div class="op-boas-vindas">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
          <div>
            <h2>Olá, ${esc(nome)}!</h2>
            <div class="op-perfil-rotulo mot-rotulo-perfil">Perfil: Motorista</div>
          </div>
          <div class="mudo" style="font-size:13px;text-align:right"><strong>${esc(dt.dia)}</strong><br>${esc(dt.semana)}</div>
        </div>
      </div>

      ${alertaBanner}

      <section class="op-acoes-secao" aria-label="Atalhos principais">
        <div class="op-acoes-grid">
          ${botoesHome.map((b) => `
            <button type="button" class="op-bloco ${b.cor}" data-ir="${b.pagina}">
              <span class="op-bloco-ico"><svg viewBox="0 0 24 24" aria-hidden="true">${b.ico}</svg></span>
              <span class="op-bloco-txt"><strong>${esc(b.titulo)}</strong><span>${esc(b.desc)}</span></span>
            </button>`).join('')}
        </div>
      </section>

      <div class="box">
        <div class="boxTitulo">
          <span>→ &nbsp; Rota de hoje (${paradasAtivas.length} parada${paradasAtivas.length === 1 ? '' : 's'} ativa${paradasAtivas.length === 1 ? '' : 's'})</span>
          <button type="button" class="link" data-ir="rotas">Abrir Rota completa</button>
        </div>
        ${paradasAtivas.length ? `
          <div class="mot-novos-grid">
            ${paradasAtivas.map((p, idx) => `
              <div class="mot-mini-card mot-parada-ativa">
                <div class="mot-mini-topo">
                  <h3>${idx + 1}. ${esc(p.cliente)}</h3>
                  ${statusBadgePedido(p)}
                </div>
                <div class="mot-mini-sub">
                  <strong>${esc(p.codigo)}</strong> · ${esc(p.servico)}<br>
                  ${p.bairro ? `Bairro: ${esc(p.bairro)} · ` : ''}${esc(p.endereco_texto || 'Sem endereço')}
                </div>
                <div class="mot-mini-acoes">
                  <button type="button" class="btn btn-sm btn-verde" data-cheguei="${p.origem}:${p.origem_id}">
                    ${p.coleta_confirmada_em ? '✓ Coleta confirmada' : 'Cheguei / Confirmar coleta'}
                  </button>
                  <button type="button" class="btn btn-sm" data-ir="rotas">Ver no mapa</button>
                </div>
              </div>`).join('')}
          </div>`
          : '<div class="aviso-vazio" style="padding:16px">Nenhuma parada ativa no momento. Abra <strong>Rota</strong> para analisar e iniciar serviços.</div>'}
      </div>

      <div class="box mot-envios-box">
        <div class="boxTitulo">
          <span>Novos extintores aprovados pelo gerente (${envios.length})</span>
          <button type="button" class="link" data-ir="rotas">Analisar em Rota</button>
        </div>
        ${envios.length ? `
          <div class="mot-novos-grid">
            ${envios.map((ev) => `
              <div class="mot-mini-card ${ev.lida_em ? '' : 'mot-novo'}">
                <div class="mot-mini-topo">
                  <h3>${esc(ev.cliente)}</h3>
                  <span class="mot-envio-cod">${esc(ev.codigo)}</span>
                </div>
                <div class="mot-mini-sub">
                  ${esc(ev.tipo)}${ev.capacidade ? ` · ${esc(ev.capacidade)}` : ''}<br>
                  ${ev.data_vencimento ? `Venc.: <strong>${fmtData(ev.data_vencimento)}</strong> · ` : ''}
                  ${ev.bairro ? esc(ev.bairro) : ''}
                </div>
                ${ev.observacao ? `<div class="mudo" style="font-size:12px">${esc(ev.observacao)}</div>` : ''}
                <div class="mot-mini-acoes">
                  ${ev.lida_em
                    ? `<span class="status verde">Lida</span>`
                    : `<button type="button" class="btn btn-sm btn-primario" data-ler-envio="${ev.id}">Marcar como lida</button>`}
                  <button type="button" class="btn btn-sm" data-analisar-envio="${ev.id}">Analisar</button>
                </div>
              </div>`).join('')}
          </div>`
          : '<div class="aviso-vazio" style="padding:16px">Nenhum extintor novo enviado pelo gerente no momento.</div>'}
      </div>

      <div class="box">
        <div class="boxTitulo">Gráficos e resumos</div>
        <div class="cards quatro" style="margin-bottom:14px">
          <div class="card"><div class="cardTitulo">Paradas ativas</div><div class="cardNumero">${resumo.paradas_ativas}</div></div>
          <div class="card"><div class="cardTitulo">Em andamento</div><div class="cardNumero">${resumo.em_andamento}</div></div>
          <div class="card"><div class="cardTitulo">Concluídos no total</div><div class="cardNumero">${resumo.concluidos}</div></div>
          <div class="card"><div class="cardTitulo">Reservas em aberto</div><div class="cardNumero">${resumo.reservas_abertas}</div></div>
        </div>
        <div class="mot-grafico-box">
          <div class="mot-barra-item">
            <div class="mot-barra-cab"><span>Pedidos não iniciados</span><span>${resumo.pendentes}</span></div>
            <div class="mot-barra-trilha"><div class="mot-barra-fill" style="width:${pct(resumo.pendentes)}%;background:#f59e0b"></div></div>
          </div>
          <div class="mot-barra-item">
            <div class="mot-barra-cab"><span>Em andamento</span><span>${resumo.em_andamento}</span></div>
            <div class="mot-barra-trilha"><div class="mot-barra-fill" style="width:${pct(resumo.em_andamento)}%;background:#0b5ed7"></div></div>
          </div>
          <div class="mot-barra-item">
            <div class="mot-barra-cab"><span>Concluídos</span><span>${resumo.concluidos}</span></div>
            <div class="mot-barra-trilha"><div class="mot-barra-fill" style="width:${pct(resumo.concluidos)}%;background:#16a36d"></div></div>
          </div>
          <div class="mot-barra-item">
            <div class="mot-barra-cab"><span>Reservas em aberto</span><span>${resumo.reservas_abertas}</span></div>
            <div class="mot-barra-trilha"><div class="mot-barra-fill" style="width:${pct(resumo.reservas_abertas)}%;background:#dc2626"></div></div>
          </div>
        </div>
      </div>`;

    cont.onclick = async (e) => {
      const ir = e.target.closest('[data-ir]');
      if (ir) {
        location.hash = '#' + ir.dataset.ir;
        return;
      }
      const btnLer = e.target.closest('[data-ler-envio]');
      if (btnLer) {
        const id = Number(btnLer.dataset.lerEnvio);
        btnLer.disabled = true;
        try {
          await api(`/extintores-envios/${id}/lida`, { method: 'PUT' });
          Ex.toast('Marcado como lido.');
          await sinoMotorista.atualizar();
          await inicio(cont);
        } catch (err) {
          btnLer.disabled = false;
          Ex.toast(err.message, true);
        }
        return;
      }
      const btnAn = e.target.closest('[data-analisar-envio]');
      if (btnAn) {
        const envioId = Number(btnAn.dataset.analisarEnvio);
        try {
          const rotaData = await api('/rota');
          const pedido = (rotaData.itens || []).find((x) => x.origem === 'envio' && x.origem_id === envioId);
          if (pedido) await abrirModalAnalisar(pedido, () => inicio(cont));
          else location.hash = '#rotas';
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }
      const btnCh = e.target.closest('[data-cheguei]');
      if (btnCh) {
        const [origem, idStr] = btnCh.dataset.cheguei.split(':');
        const p = paradasAtivas.find((x) => x.origem === origem && x.origem_id === Number(idStr));
        if (p) await acionarCheguei(p, () => inicio(cont));
      }
    };
  }

  /* =========================================================
     2. ROTA (Minimapa à esquerda/topo + Analisar + Limite 15 + Cache servidor)
     ========================================================= */
  async function rotas(cont, ctx) {
    const cliInicial = ctx && ctx.query ? (ctx.query.get('cliente_id') || '') : '';
    cont.innerHTML = `
      <div class="titulo">
        <div>
          <h2>Rota do Motorista</h2>
          <p class="sub">Analise os pedidos enviados pelo gerente ou OS, ative no minimapa (máx. 15) e trace trajetos sob demanda.</p>
        </div>
      </div>

      <div class="toolbar">
        <input type="search" id="rt-q" placeholder="Nome do cliente ou código">
        <input type="text" id="rt-bairro" placeholder="Filtrar por bairro">
        <input type="number" id="rt-cli-id" min="1" placeholder="ID do cliente" value="${esc(cliInicial)}" style="width:130px">
        <button type="button" class="btn" id="rt-ordenar">Ordenar: Mais próximo</button>
      </div>

      <div class="mot-rota-layout">
        <div class="mot-mapa-col box">
          <div class="boxTitulo">
            <span>Minimapa de Rota</span>
            <span class="mudo" id="rt-cont-ativas">0/15 ativas</span>
          </div>
          <div class="mot-mapa-caixa" id="rt-mapa"></div>
          <div id="rt-mapa-info" class="mudo" style="margin-top:8px;font-size:13px">Toque em “Ver trajeto” em uma parada ativa para calcular o percurso no servidor.</div>
          <div class="mot-mini-acoes" style="margin-top:10px">
            <button type="button" class="btn btn-primario" id="rt-copiar">Copiar rota (Google Maps)</button>
            <button type="button" class="btn" id="rt-folha">Gerar folha da rota</button>
          </div>
        </div>

        <div>
          <div class="box">
            <div class="mot-rota-acoes-topo">
              <button type="button" class="btn btn-verde" id="rt-marcar-todas">Marcar todas (até 15)</button>
              <button type="button" class="btn" id="rt-limpar">Limpar seleção</button>
              <span class="espaco"></span>
              <span class="contagem" id="rt-total-txt"></span>
            </div>
            <div class="mot-rota-lista" id="rt-lista"></div>
          </div>
        </div>
      </div>`;

    const elLista = cont.querySelector('#rt-lista');
    const elInfo = cont.querySelector('#rt-mapa-info');
    const elCont = cont.querySelector('#rt-cont-ativas');
    const elTotal = cont.querySelector('#rt-total-txt');
    const btnOrdenar = cont.querySelector('#rt-ordenar');

    let dados = { itens: [], ativas: [] };
    let ordenacao = 'proximo'; // 'proximo' | 'alfabetica'
    let posMotorista = null;
    let mapa = null;
    let camadaMarcadores = null;
    let camadaRota = null;

    function inicializarMapa() {
      const caixa = cont.querySelector('#rt-mapa');
      if (!caixa || !window.L || mapa) return;
      mapa = L.map(caixa).setView(VARGINHA, 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
      camadaMarcadores = L.layerGroup().addTo(mapa);
      camadaRota = L.layerGroup().addTo(mapa);
      setTimeout(() => mapa && mapa.invalidateSize(), 150);
    }

    function ordenarItens(lista) {
      const copia = [...lista];
      if (ordenacao === 'alfabetica') {
        return copia.sort((a, b) => String(a.cliente || '').localeCompare(String(b.cliente || ''), 'pt-BR'));
      }
      const ref = posMotorista || VARGINHA;
      return copia.sort((a, b) => {
        const da = a.coords ? haversineKm(ref, a.coords) : 99999;
        const db = b.coords ? haversineKm(ref, b.coords) : 99999;
        if (Math.abs(da - db) > 0.05) return da - db;
        return String(a.cliente || '').localeCompare(String(b.cliente || ''), 'pt-BR');
      });
    }

    function renderizarMarcadores() {
      if (!mapa || !camadaMarcadores) return;
      camadaMarcadores.clearLayers();
      const ativas = ordenarItens(dados.ativas || []);
      const pontos = [];
      if (posMotorista) {
        L.circleMarker(posMotorista, { radius: 8, color: '#0b5ed7', fillOpacity: 0.9 }).addTo(camadaMarcadores).bindPopup('Sua localização atual');
        pontos.push(posMotorista);
      }
      ativas.forEach((p, idx) => {
        if (!p.coords) return;
        pontos.push(p.coords);
        const mk = L.marker(p.coords).addTo(camadaMarcadores);
        mk.bindPopup(`<strong>${idx + 1}. ${esc(p.cliente)}</strong><br>${esc(p.codigo)} · ${esc(p.servico)}`);
        mk.on('click', () => tracarTrajetoSobDemanda(p));
      });
      if (pontos.length > 1) {
        mapa.fitBounds(L.latLngBounds(pontos).pad(0.18));
      } else if (pontos.length === 1) {
        mapa.setView(pontos[0], 14);
      }
    }

    async function tracarTrajetoSobDemanda(p) {
      inicializarMapa();
      if (elInfo) elInfo.innerHTML = Ex.carregando({ tamanho: 'sm', inline: true, texto: `Calculando trajeto até ${esc(p.cliente)}…` });
      try {
        const pos = await posicaoAtualAparelho();
        if (pos) posMotorista = pos;
        const origem = posMotorista || VARGINHA;
        const res = await api('/rotas/trajeto', {
          method: 'POST',
          body: { origem, destino: p.coords || undefined, endereco: p.endereco_texto },
        });
        if (Array.isArray(res.destino)) p.coords = res.destino;
        else if (res.destino && res.destino.pos) p.coords = res.destino.pos;
        renderizarMarcadores();
        if (camadaRota) {
          camadaRota.clearLayers();
          if (res.geometria) {
            const g = L.geoJSON(res.geometria, { style: { color: '#dc2626', weight: 5 } }).addTo(camadaRota);
            mapa.fitBounds(g.getBounds().pad(0.16));
          } else if (res.sem_percurso && p.coords) {
            const ln = L.polyline([origem, p.coords], { color: '#dc2626', weight: 4, dashArray: '6 6' }).addTo(camadaRota);
            mapa.fitBounds(ln.getBounds().pad(0.18));
          }
        }
        if (elInfo) {
          if (res.encontrado && !res.sem_percurso) {
            const km = (Number(res.distancia_m || 0) / 1000).toFixed(1).replace('.', ',');
            const min = Math.max(1, Math.round(Number(res.duracao_s || 0) / 60));
            elInfo.innerHTML = `<strong>${esc(p.cliente)}</strong> (${esc(p.codigo)}): <strong>${km} km</strong> · ~<strong>${min} min</strong> ${res.cache ? '· cache servidor' : ''}`;
          } else if (res.encontrado && res.sem_percurso) {
            const distKm = p.coords ? haversineKm(origem, p.coords).toFixed(1).replace('.', ',') : '—';
            elInfo.innerHTML = `<strong>${esc(p.cliente)}</strong> (${esc(p.codigo)}): destino localizado (~${distKm} km em linha reta). Trajeto rodoviário indisponível no momento.`;
          } else {
            elInfo.textContent = res.aviso || 'Não foi possível localizar o endereço exato.';
          }
        }
      } catch (err) {
        if (elInfo) elInfo.textContent = err.message;
        Ex.toast(err.message, true);
      }
    }

    function desenharLista() {
      const ordenados = ordenarItens(dados.itens || []);
      const ativas = ordenarItens(dados.ativas || []);
      elCont.textContent = `${ativas.length}/15 ativas`;
      elTotal.textContent = `${ordenados.length} pedido(s) exibido(s)`;
      renderizarMarcadores();

      if (!ordenados.length) {
        elLista.innerHTML = '<div class="aviso-vazio">Nenhum pedido encontrado com esses filtros.</div>';
        return;
      }

      elLista.innerHTML = ordenados.map((p) => {
        const dist = posMotorista && p.coords ? `${haversineKm(posMotorista, p.coords).toFixed(1).replace('.', ',')} km` : '';
        return `
          <div class="mot-mini-card ${p.em_rota_ativa ? 'mot-parada-ativa' : ''}">
            <div class="mot-mini-topo">
              <div>
                <h3>${esc(p.cliente)} <span class="mudo" style="font-weight:400;font-size:13px">#${p.cliente_id}</span></h3>
                <div class="mudo" style="font-size:12.5px"><strong>${esc(p.codigo)}</strong> · ${esc(p.servico)}</div>
              </div>
              <label class="mot-switch">
                <input type="checkbox" data-switch-chave="${esc(p.chave)}" ${p.em_rota_ativa ? 'checked' : ''}>
                <span>${p.em_rota_ativa ? 'Na rota' : 'Fora'}</span>
              </label>
            </div>
            <div class="mot-mini-sub">
              ${p.bairro ? `<strong>Bairro:</strong> ${esc(p.bairro)} · ` : ''}
              <strong>Vencimento:</strong> ${fmtData(p.vencimento) || '—'}
              ${dist ? ` · <strong>Distância:</strong> ~${dist}` : ''}<br>
              <span>${esc(p.endereco_texto || 'Endereço não informado')}</span>
            </div>
            <div class="mot-mini-chips">
              ${statusBadgePedido(p)}
              ${p.decisao === 'esperando' ? '<span class="status vermelhoStatus">Em espera</span>' : ''}
              ${p.coleta_confirmada_em ? `<span class="status verde">Coleta confirmada</span>` : ''}
            </div>
            <div class="mot-mini-acoes">
              <button type="button" class="btn btn-primario btn-sm" data-analisar="${esc(p.chave)}">Analisar</button>
              ${p.em_rota_ativa ? `<button type="button" class="btn btn-sm" data-trajeto="${esc(p.chave)}">Ver trajeto</button>` : ''}
              <button type="button" class="btn btn-verde btn-sm" data-cheguei="${esc(p.chave)}">Cheguei / Confirmar coleta</button>
            </div>
          </div>`;
      }).join('');
    }

    async function carregar() {
      elLista.innerHTML = Ex.carregando({ texto: 'Carregando paradas…' });
      const params = {
        q: cont.querySelector('#rt-q').value.trim(),
        bairro: cont.querySelector('#rt-bairro').value.trim(),
        cliente_id: cont.querySelector('#rt-cli-id').value.trim(),
      };
      dados = await api('/rota', { params });
      inicializarMapa();
      desenharLista();
    }

    btnOrdenar.onclick = async () => {
      if (ordenacao === 'proximo') {
        ordenacao = 'alfabetica';
        btnOrdenar.textContent = 'Ordenar: A–Z';
      } else {
        ordenacao = 'proximo';
        btnOrdenar.textContent = 'Ordenar: Mais próximo';
        const pos = await posicaoAtualAparelho();
        if (pos) posMotorista = pos;
      }
      desenharLista();
    };

    cont.querySelector('#rt-marcar-todas').onclick = async () => {
      try {
        await api('/rota/ativar-lote', { method: 'PUT', body: { modo: 'marcar_todas' } });
        Ex.toast('Paradas marcadas na rota.');
        await carregar();
      } catch (err) {
        if (err.status === 409 && err.dados && err.dados.codigo === 'LIMITE_15_ROTAS') {
          abrirModalLimite15(err.dados, null, carregar);
        } else {
          Ex.toast(err.message, true);
        }
      }
    };

    cont.querySelector('#rt-limpar').onclick = async () => {
      try {
        await api('/rota/ativar-lote', { method: 'PUT', body: { modo: 'limpar' } });
        Ex.toast('Rota limpa.');
        await carregar();
      } catch (err) { Ex.toast(err.message, true); }
    };

    cont.querySelector('#rt-copiar').onclick = () => {
      const ativas = ordenarItens(dados.ativas || []);
      const link = montarLinkGoogleMapsRota(ativas);
      if (!link) {
        Ex.toast('Ative pelo menos 1 parada com endereço para copiar a rota.', true);
        return;
      }
      copiarTexto(link, `Link do Google Maps com ${ativas.length} parada(s) copiado.`);
    };

    cont.querySelector('#rt-folha').onclick = () => {
      const ativas = ordenarItens(dados.ativas || []);
      if (!ativas.length) {
        Ex.toast('Nenhuma parada ativa para gerar folha da rota.', true);
        return;
      }
      const blocos = ativas.map((p, idx) => `
        <div style="border:1px solid #94a3b8;border-radius:6px;padding:10px;margin-bottom:10px;page-break-inside:avoid">
          <div style="font-size:13px;font-weight:bold;margin-bottom:4px">${idx + 1}. ${esc(p.cliente)} (#${p.cliente_id}) — ${esc(p.codigo)}</div>
          <div><strong>Serviço:</strong> ${esc(p.servico)} · <strong>Vencimento:</strong> ${fmtData(p.vencimento) || '—'}</div>
          <div><strong>Endereço:</strong> ${esc(p.endereco_texto || '—')} ${p.telefone ? `· <strong>Tel.:</strong> ${esc(p.telefone)}` : ''}</div>
          ${p.observacao ? `<div><strong>Obs.:</strong> ${esc(p.observacao)}</div>` : ''}
        </div>`).join('');
      Ex.imprimirA4('Folha da Rota do Motorista', null, blocos);
    };

    let timerFiltro = null;
    ['#rt-q', '#rt-bairro', '#rt-cli-id'].forEach((sel) => {
      cont.querySelector(sel).addEventListener('input', () => {
        clearTimeout(timerFiltro);
        timerFiltro = setTimeout(() => carregar().catch((e) => Ex.toast(e.message, true)), 260);
      });
    });

    elLista.addEventListener('change', async (ev) => {
      const sw = ev.target.closest('[data-switch-chave]');
      if (!sw) return;
      const p = (dados.itens || []).find((x) => x.chave === sw.dataset.switchChave);
      if (!p) return;
      const ativa = sw.checked;
      try {
        await api('/rota/ativar-lote', {
          method: 'PUT',
          body: { modo: 'individual', itens: [{ origem: p.origem, origem_id: p.origem_id, ativa }] },
        });
        Ex.toast(ativa ? `${p.codigo} incluído na rota.` : `${p.codigo} removido da rota.`);
        await carregar();
      } catch (err) {
        sw.checked = !ativa;
        if (err.status === 409 && err.dados && err.dados.codigo === 'LIMITE_15_ROTAS') {
          abrirModalLimite15(err.dados, p, carregar);
        } else {
          Ex.toast(err.message, true);
        }
      }
    });

    elLista.addEventListener('click', async (ev) => {
      const bAn = ev.target.closest('[data-analisar]');
      if (bAn) {
        const p = (dados.itens || []).find((x) => x.chave === bAn.dataset.analisar);
        if (p) await abrirModalAnalisar(p, carregar);
        return;
      }
      const bTr = ev.target.closest('[data-trajeto]');
      if (bTr) {
        const p = (dados.itens || []).find((x) => x.chave === bTr.dataset.trajeto);
        if (p) await tracarTrajetoSobDemanda(p);
        return;
      }
      const bCh = ev.target.closest('[data-cheguei]');
      if (bCh) {
        const p = (dados.itens || []).find((x) => x.chave === bCh.dataset.cheguei);
        if (p) await acionarCheguei(p, carregar);
      }
    });

    await carregar();
  }

  /* =========================================================
     3. PEDIDOS (OS + Envios unificados, Visitas, Status, Comprovante)
     ========================================================= */
  async function pedidos(cont) {
    cont.innerHTML = `
      <div class="titulo">
        <div>
          <h2>Pedidos</h2>
          <p class="sub">Envios de extintores do gerente e ordens de serviço em uma lista única. Concluídos ficam no fim e podem ser editados.</p>
        </div>
        <button type="button" class="btn btn-primario" id="ped-novo-status">+ Novo status</button>
      </div>

      <div class="toolbar">
        <input type="search" id="ped-q" placeholder="Cliente, código, bairro ou serviço">
        <select id="ped-origem">
          <option value="">Todas as origens</option>
          <option value="envio">Envios do gerente</option>
          <option value="os">Ordens de serviço</option>
        </select>
        <select id="ped-status">
          <option value="">Todos os status</option>
          <option value="nao_iniciado">Não iniciado</option>
          <option value="em_andamento">Em andamento</option>
          <option value="concluido">Concluído</option>
        </select>
        <span class="contagem" id="ped-total"></span>
      </div>

      <div id="ped-lista"></div>`;

    const elLista = cont.querySelector('#ped-lista');
    const elTotal = cont.querySelector('#ped-total');
    const selStatusFiltro = cont.querySelector('#ped-status');
    let dados = { itens: [], status_personalizados: [] };
    const expandidos = new Set();

    function preencherFiltroStatus() {
      const val = selStatusFiltro.value;
      const custom = (dados.status_personalizados || [])
        .map((s) => `<option value="custom:${s.id}">${esc(s.nome)}</option>`)
        .join('');
      selStatusFiltro.innerHTML = `
        <option value="">Todos os status</option>
        <option value="nao_iniciado">Não iniciado</option>
        <option value="em_andamento">Em andamento</option>
        <option value="concluido">Concluído</option>
        ${custom}`;
      selStatusFiltro.value = val;
    }

    function desenharLista() {
      const itens = dados.itens || [];
      elTotal.textContent = `${itens.length} pedido(s)`;
      if (!itens.length) {
        elLista.innerHTML = '<div class="box"><div class="aviso-vazio">Nenhum pedido encontrado.</div></div>';
        return;
      }

      const opsCustom = (dados.status_personalizados || [])
        .map((s) => `<option value="custom:${s.id}">${esc(s.nome)}</option>`)
        .join('');

      elLista.innerHTML = itens.map((p) => {
        const abertoLer = expandidos.has(p.chave);
        const ehConcluido = p.status_codigo === 'concluido';
        const selAtual = p.status_personalizado_id ? `custom:${p.status_personalizado_id}` : p.status_codigo;
        const visitas = p.visitas || [];
        return `
          <div class="mot-mini-card ${ehConcluido ? 'mot-concluido' : ''}" style="margin-bottom:10px">
            <div class="mot-mini-topo">
              <div>
                <h3>${esc(p.cliente)} <span class="mudo" style="font-weight:400;font-size:13px">#${p.cliente_id}</span></h3>
                <div class="mudo" style="font-size:13px">
                  <strong>${esc(p.codigo)}</strong> · ${esc(p.servico)} · ${p.origem === 'envio' ? 'Envio do gerente' : 'OS'}
                </div>
              </div>
              <div class="mot-mini-chips">
                ${statusBadgePedido(p)}
                <button type="button" class="btn btn-sm" data-ped-rota="${p.cliente_id}">Rota</button>
              </div>
            </div>

            <div class="mot-mini-sub">
              <strong>Vencimento:</strong> ${fmtData(p.vencimento) || '—'} ·
              <strong>Liberado pelo gerente:</strong> ${fmtDataHoraBR(p.liberado_em)}<br>
              ${p.bairro ? `<strong>Bairro:</strong> ${esc(p.bairro)} · ` : ''}${esc(p.endereco_texto || 'Sem endereço')}
              ${p.nota_conclusao ? `<br><strong>Nota de conclusão:</strong> ${esc(p.nota_conclusao)}` : ''}
            </div>

            <div class="mot-mini-acoes" style="align-items:center">
              <select class="entrada" data-ped-status="${esc(p.chave)}" aria-label="Alterar status" style="min-height:40px">
                <option value="nao_iniciado"${selAtual === 'nao_iniciado' ? ' selected' : ''}>Não iniciado</option>
                <option value="em_andamento"${selAtual === 'em_andamento' ? ' selected' : ''}>Em andamento</option>
                <option value="concluido"${selAtual === 'concluido' ? ' selected' : ''}>Concluído</option>
                ${opsCustom.replace(`value="${selAtual}"`, `value="${selAtual}" selected`)}
              </select>

              <button type="button" class="btn btn-primario mot-btn-presenca" data-ped-presenca="${esc(p.chave)}">
                Confirmar presença (${p.visitas_total}/10)
              </button>

              ${p.comprovante_id
                ? `<button type="button" class="btn btn-verde" data-ped-ver-comp="${esc(p.chave)}">Ver comprovante</button>`
                : `<button type="button" class="btn btn-verde" data-ped-comp="${esc(p.chave)}" ${ehConcluido ? '' : 'disabled title="Conclua o pedido antes de gerar o comprovante"'}>Gerar comprovante</button>`}

              <button type="button" class="btn" data-ped-ler="${esc(p.chave)}">${abertoLer ? 'Ocultar detalhes' : `Ler mais (${visitas.length})`}</button>
            </div>

            ${abertoLer ? `
              <div class="mot-ler-mais-caixa">
                <strong>Histórico de visitas ao cliente #${p.cliente_id} (${p.visitas_total}/10):</strong>
                ${visitas.length ? visitas.map((v) => `
                  <div class="mot-visita-item">
                    <strong>${fmtData(v.data)} ${esc(v.hora)}</strong> — ${esc(v.motivo)}
                    ${v.observacao ? `<div class="mudo">${esc(v.observacao)}</div>` : ''}
                  </div>`).join('') : '<div class="mudo" style="margin-top:4px">Nenhuma visita registrada ainda.</div>'}
                ${(p.historico && p.historico.length) ? `
                  <div style="margin-top:10px">
                    <strong>Registro de ações:</strong>
                    ${p.historico.slice(0, 6).map((h) => `<div class="mudo">• ${fmtDataHoraBR(h.em)} — ${esc(h.acao)}${h.detalhe ? `: ${esc(h.detalhe)}` : ''}</div>`).join('')}
                  </div>` : ''}
              </div>` : ''}
          </div>`;
      }).join('');
    }

    async function carregar() {
      elLista.innerHTML = Ex.carregando({ texto: 'Carregando pedidos…' });
      dados = await api('/pedidos', {
        params: {
          q: cont.querySelector('#ped-q').value.trim(),
          origem: cont.querySelector('#ped-origem').value,
          status: selStatusFiltro.value,
        },
      });
      preencherFiltroStatus();
      desenharLista();
    }

    cont.querySelector('#ped-novo-status').onclick = async () => {
      const customAtual = dados.status_personalizados || [];
      const listaHtml = customAtual.length
        ? `<div style="margin-bottom:12px">
            <strong style="display:block;margin-bottom:6px">Status cadastrados:</strong>
            ${customAtual.map((s) => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0">
                <span class="mot-status-badge mot-st-${esc(s.cor)}">${esc(s.nome)}</span>
                <button type="button" class="btn btn-sm btn-perigo" data-del-st="${s.id}">Remover</button>
              </div>`).join('')}
          </div>`
        : '';

      await Ex.formModal({
        titulo: 'Status personalizados',
        textoSalvar: 'Adicionar status',
        introHTML: listaHtml,
        campos: [
          { nome: 'nome', rotulo: 'Nome do novo status', obrig: true, max: 40, placeholder: 'Ex.: Aguardando portaria' },
          {
            nome: 'cor',
            rotulo: 'Cor do selo',
            tipo: 'select',
            padrao: 'azul',
            opcoes: [
              { v: 'azul', t: 'Azul' },
              { v: 'verde', t: 'Verde' },
              { v: 'amarelo', t: 'Amarelo' },
              { v: 'roxo', t: 'Roxo' },
              { v: 'vermelho', t: 'Vermelho' },
              { v: 'cinza', t: 'Cinza' },
            ],
          },
        ],
        aoMontar: (m) => {
          m.corpo.addEventListener('click', async (ev) => {
            const del = ev.target.closest('[data-del-st]');
            if (!del) return;
            try {
              await api(`/status-personalizados/${del.dataset.delSt}`, { method: 'DELETE' });
              Ex.toast('Status removido.');
              m.fechar();
              await carregar();
            } catch (err) { Ex.toast(err.message, true); }
          });
        },
        salvar: (v) => api('/status-personalizados', { method: 'POST', body: v }).then(() => {
          Ex.toast('Novo status cadastrado.');
        }),
      });
      await carregar();
    };

    let timerPed = null;
    cont.querySelector('#ped-q').addEventListener('input', () => {
      clearTimeout(timerPed);
      timerPed = setTimeout(() => carregar().catch((e) => Ex.toast(e.message, true)), 260);
    });
    cont.querySelector('#ped-origem').addEventListener('change', () => carregar());
    selStatusFiltro.addEventListener('change', () => carregar());

    elLista.addEventListener('change', async (ev) => {
      const sel = ev.target.closest('[data-ped-status]');
      if (!sel) return;
      const p = (dados.itens || []).find((x) => x.chave === sel.dataset.pedStatus);
      if (!p) return;
      const novo = sel.value;

      if (novo === 'concluido') {
        let salvou = false;
        await Ex.formModal({
          titulo: `Concluir pedido · ${p.codigo}`,
          textoSalvar: 'Confirmar conclusão',
          valores: { nota_conclusao: p.nota_conclusao || '' },
          campos: [
            { nome: 'nota_conclusao', rotulo: 'Nota de conclusão (ex.: cliente aceitou, coletado, entregue)', max: 300, largura: 'cheio', placeholder: 'Descreva o desfecho do atendimento' },
          ],
          salvar: async (v) => {
            await api(`/pedidos/${p.origem}/${p.origem_id}/status`, {
              method: 'PUT',
              body: { status_codigo: 'concluido', nota_conclusao: v.nota_conclusao },
            });
            salvou = true;
          },
        });
        if (salvou) Ex.toast(`${p.codigo} marcado como Concluído.`);
        await carregar();
        return;
      }

      try {
        const body = novo.startsWith('custom:')
          ? { status_codigo: novo, status_personalizado_id: Number(novo.slice(7)) }
          : { status_codigo: novo };
        await api(`/pedidos/${p.origem}/${p.origem_id}/status`, { method: 'PUT', body });
        Ex.toast('Status atualizado.');
        await carregar();
      } catch (err) {
        Ex.toast(err.message, true);
        await carregar();
      }
    });

    elLista.addEventListener('click', async (ev) => {
      const bRota = ev.target.closest('[data-ped-rota]');
      if (bRota) {
        location.hash = `#rotas?cliente_id=${bRota.dataset.pedRota}`;
        return;
      }
      const bLer = ev.target.closest('[data-ped-ler]');
      if (bLer) {
        const k = bLer.dataset.pedLer;
        if (expandidos.has(k)) expandidos.delete(k);
        else expandidos.add(k);
        desenharLista();
        return;
      }
      const bPres = ev.target.closest('[data-ped-presenca]');
      if (bPres) {
        const p = (dados.itens || []).find((x) => x.chave === bPres.dataset.pedPresenca);
        if (p) {
          await abrirConfirmarPresenca({
            clienteId: p.cliente_id,
            clienteNome: p.cliente,
            origem: p.origem,
            origemId: p.origem_id,
            visitasTotal: p.visitas_total,
          }, carregar);
        }
        return;
      }
      const bComp = ev.target.closest('[data-ped-comp]');
      if (bComp) {
        const p = (dados.itens || []).find((x) => x.chave === bComp.dataset.pedComp);
        if (p) await abrirModalGerarComprovantePedido(p, carregar);
        return;
      }
      const bVer = ev.target.closest('[data-ped-ver-comp]');
      if (bVer) {
        location.hash = '#comprovantes';
      }
    });

    await carregar();
  }

  /* =========================================================
     4. CLIENTES (ID imutável, Resolvido, Arquivar, Visitas e Alerta Dia 1)
     ========================================================= */
  async function clientes(cont) {
    cont.innerHTML = `
      <div class="titulo">
        <div>
          <h2>Clientes</h2>
          <p class="sub">Edição mantendo o mesmo ID de cliente, cópia rápida de dados, arquivamento e visitas registradas.</p>
        </div>
      </div>

      <div id="cli-alerta-wrap"></div>

      <div class="toolbar">
        <input type="search" id="cli-q" placeholder="Nome, bairro ou ID do cliente">
        <select id="cli-sit">
          <option value="">Todas as situações</option>
          <option value="pendente">Pendente</option>
          <option value="resolvido">Resolvido</option>
        </select>
        <label class="op-check-filtro"><input type="checkbox" id="cli-arq"> Mostrar arquivados</label>
        <span class="contagem" id="cli-total"></span>
      </div>

      <div id="cli-lista"></div>`;

    const elAlerta = cont.querySelector('#cli-alerta-wrap');
    const elLista = cont.querySelector('#cli-lista');
    const elTotal = cont.querySelector('#cli-total');
    const expandidos = new Set();
    let dados = { itens: [], pode_excluir: false };

    async function atualizarAlertaMensal() {
      const not = await api('/notificacoes').catch(() => null);
      const vp = not && not.vencimentos_proximo_mes;
      if (vp && vp.itens && vp.itens.length) {
        await api('/notificacoes/visto', { method: 'POST', body: { tipo: 'vencimentos' } }).catch(() => {});
        await sinoMotorista.atualizar();
        elAlerta.innerHTML = `
          <div class="mot-alerta-banner">
            <div>
              <strong>Extintores vencendo no próximo mês (${esc(vp.mes_referencia)})</strong>
              <p>${vp.itens.map((x) => `${esc(x.codigo)} (${esc(x.cliente)} · ${fmtData(x.data_vencimento)})`).join(' | ')}</p>
            </div>
          </div>`;
      } else {
        elAlerta.innerHTML = '';
      }
    }

    function desenharLista() {
      const itens = dados.itens || [];
      elTotal.textContent = `${itens.length} cliente(s)`;
      if (!itens.length) {
        elLista.innerHTML = '<div class="box"><div class="aviso-vazio">Nenhum cliente encontrado com esses filtros.</div></div>';
        return;
      }

      elLista.innerHTML = itens.map((c) => {
        const aberto = expandidos.has(c.id);
        const visitas = c.visitas || [];
        return `
          <div class="mot-mini-card" style="margin-bottom:10px">
            <div class="mot-mini-topo">
              <div>
                <h3>${esc(c.nome)} <span class="mot-status-badge mot-st-cinza">#${c.id}</span></h3>
                <div class="mudo" style="font-size:13px">
                  ${c.telefone ? `Tel.: <a class="link" href="tel:${esc(c.telefone.replace(/[^\d+]/g, ''))}">${esc(c.telefone)}</a> · ` : ''}
                  ${c.bairro ? `Bairro: ${esc(c.bairro)}` : ''}
                </div>
              </div>
              <div class="mot-mini-chips">
                <span class="mot-status-badge ${c.situacao_motorista === 'resolvido' ? 'mot-st-verde' : 'mot-st-amarelo'}">
                  ${c.situacao_motorista === 'resolvido' ? 'Resolvido' : 'Pendente'}
                </span>
                ${c.arquivado_motorista ? '<span class="mot-status-badge mot-st-cinza">Arquivado</span>' : ''}
              </div>
            </div>

            <div class="mot-mini-sub">
              <strong>Endereço:</strong> ${esc(c.endereco_texto || 'Não informado')}
              ${(c.extintores_proximo_mes && c.extintores_proximo_mes.length)
                ? `<div style="margin-top:4px;color:#b91c1c;font-weight:700">⚠ Vence no próximo mês: ${c.extintores_proximo_mes.map((x) => `${esc(x.codigo)} (${fmtData(x.data_vencimento)})`).join(', ')}</div>`
                : ''}
            </div>

            <div class="mot-mini-acoes">
              ${c.telefone ? `<button type="button" class="btn btn-sm" data-cli-copiar-tel="${c.id}">Copiar telefone</button>` : ''}
              ${c.endereco_texto ? `<button type="button" class="btn btn-sm" data-cli-copiar-end="${c.id}">Copiar endereço</button>` : ''}
              <button type="button" class="btn btn-sm btn-primario" data-cli-editar="${c.id}">Editar</button>
              <button type="button" class="btn btn-sm btn-verde" data-cli-sit="${c.id}">
                ${c.situacao_motorista === 'resolvido' ? 'Reabrir (Pendente)' : 'Marcar Resolvido'}
              </button>
              <button type="button" class="btn btn-sm" data-cli-presenca="${c.id}">
                Presença (${c.visitas_total}/10)
              </button>
              <button type="button" class="btn btn-sm" data-cli-arq="${c.id}">
                ${c.arquivado_motorista ? 'Desarquivar' : 'Arquivar'}
              </button>
              ${dados.pode_excluir ? `<button type="button" class="btn btn-sm btn-perigo" data-cli-del="${c.id}">Excluir</button>` : ''}
              <button type="button" class="btn btn-sm" data-cli-ler="${c.id}">${aberto ? 'Ocultar visitas' : `Ler mais (${visitas.length})`}</button>
            </div>

            ${aberto ? `
              <div class="mot-ler-mais-caixa">
                <strong>Visitas registradas neste ID (#${c.id}) — ${c.visitas_total}/10:</strong>
                ${visitas.length ? visitas.map((v) => `
                  <div class="mot-visita-item">
                    <strong>${fmtData(v.data)} ${esc(v.hora)}</strong> — ${esc(v.motivo)}
                    ${v.observacao ? `<div class="mudo">${esc(v.observacao)}</div>` : ''}
                  </div>`).join('') : '<div class="mudo">Nenhuma visita registrada ainda.</div>'}
              </div>` : ''}
          </div>`;
      }).join('');
    }

    async function carregar() {
      elLista.innerHTML = Ex.carregando({ texto: 'Carregando clientes…' });
      dados = await api('/clientes', {
        params: {
          q: cont.querySelector('#cli-q').value.trim(),
          situacao: cont.querySelector('#cli-sit').value,
          incluir_arquivados: cont.querySelector('#cli-arq').checked ? '1' : '',
        },
      });
      desenharLista();
    }

    let timerCli = null;
    cont.querySelector('#cli-q').addEventListener('input', () => {
      clearTimeout(timerCli);
      timerCli = setTimeout(() => carregar().catch((e) => Ex.toast(e.message, true)), 260);
    });
    cont.querySelector('#cli-sit').addEventListener('change', () => carregar());
    cont.querySelector('#cli-arq').addEventListener('change', () => carregar());

    elLista.addEventListener('click', async (ev) => {
      const findCli = (attr) => {
        const b = ev.target.closest(`[${attr}]`);
        if (!b) return null;
        return (dados.itens || []).find((x) => x.id === Number(b.getAttribute(attr))) || null;
      };

      const cTel = findCli('data-cli-copiar-tel');
      if (cTel) { copiarTexto(cTel.telefone, 'Telefone copiado.'); return; }

      const cEnd = findCli('data-cli-copiar-end');
      if (cEnd) { copiarTexto(cEnd.endereco_texto, 'Endereço copiado.'); return; }

      const cLer = findCli('data-cli-ler');
      if (cLer) {
        if (expandidos.has(cLer.id)) expandidos.delete(cLer.id);
        else expandidos.add(cLer.id);
        desenharLista();
        return;
      }

      const cPres = findCli('data-cli-presenca');
      if (cPres) {
        await abrirConfirmarPresenca({ clienteId: cPres.id, clienteNome: cPres.nome, visitasTotal: cPres.visitas_total }, carregar);
        return;
      }

      const cSit = findCli('data-cli-sit');
      if (cSit) {
        const nova = cSit.situacao_motorista === 'resolvido' ? 'pendente' : 'resolvido';
        try {
          await api(`/clientes/${cSit.id}`, { method: 'PUT', body: { situacao_motorista: nova } });
          Ex.toast(`Cliente marcado como ${nova === 'resolvido' ? 'Resolvido' : 'Pendente'}.`);
          await carregar();
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }

      const cArq = findCli('data-cli-arq');
      if (cArq) {
        const novoArq = !cArq.arquivado_motorista;
        try {
          await api(`/clientes/${cArq.id}`, { method: 'PUT', body: { arquivado_motorista: novoArq } });
          Ex.toast(novoArq ? 'Cliente arquivado (histórico preservado).' : 'Cliente desarquivado.');
          await carregar();
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }

      const cDel = findCli('data-cli-del');
      if (cDel) {
        const ok1 = await Ex.confirmar(`Deseja excluir/arquivar definitivamente o cliente #${cDel.id} (${cDel.nome})?`, { perigo: true, textoOk: 'Continuar' });
        if (!ok1) return;
        const ok2 = await Ex.confirmar('Confirmação dupla: essa ação removerá o cliente da sua lista ativa.', { titulo: 'Confirmar exclusão', perigo: true, textoOk: 'Excluir agora' });
        if (!ok2) return;
        try {
          await api(`/clientes/${cDel.id}`, { method: 'DELETE' });
          Ex.toast('Cliente excluído da listagem ativa.');
          await carregar();
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }

      const cEd = findCli('data-cli-editar');
      if (cEd) {
        const salvo = await Ex.formModal({
          titulo: `Editar cliente #${cEd.id} (ID preservado)`,
          largo: true,
          valores: cEd,
          campos: [
            { nome: 'nome', rotulo: 'Nome do cliente', obrig: true, max: 100, largura: 'cheio' },
            { nome: 'telefone', rotulo: 'Telefone', max: 30 },
            { nome: 'email', rotulo: 'E-mail', max: 100 },
            { nome: 'cep', rotulo: 'CEP', max: 12 },
            { nome: 'endereco', rotulo: 'Logradouro', max: 120 },
            { nome: 'numero', rotulo: 'Número', max: 20 },
            { nome: 'complemento', rotulo: 'Complemento', max: 60 },
            { nome: 'bairro', rotulo: 'Bairro', max: 60 },
            { nome: 'cidade', rotulo: 'Cidade', max: 60 },
            { nome: 'uf', rotulo: 'UF', max: 2, maiusculas: true },
          ],
          salvar: (v) => api(`/clientes/${cEd.id}`, { method: 'PUT', body: v }),
        });
        if (salvo) {
          Ex.toast(`Cliente #${cEd.id} atualizado mantendo todo o histórico.`);
          await carregar();
        }
      }
    });

    await Promise.all([atualizarAlertaMensal(), carregar()]);
  }

  /* =========================================================
     5. COMPROVANTES (Mini cards + PDF real + Reservas + Enviar ao gerente)
     ========================================================= */
  async function comprovantes(cont) {
    cont.innerHTML = `
      <div class="titulo">
        <div>
          <h2>Comprovantes</h2>
          <p class="sub">Gere arquivos PDF reais, imprima, compartilhe, edite ou envie ao sino do gerente.</p>
        </div>
        <button type="button" class="btn btn-primario" id="cp-add-reserva">+ Adicionar comprovante de reserva</button>
      </div>

      <div class="toolbar">
        <input type="search" id="cp-q" placeholder="Cliente, serviço, nº pedido ou nº reserva">
        <span class="contagem" id="cp-total"></span>
      </div>

      <div class="mot-novos-grid" id="cp-lista"></div>

      <div class="box" style="margin-top:16px">
        <div class="boxTitulo">Histórico resumido de reservas emprestadas</div>
        <div id="cp-hist-reservas"></div>
      </div>`;

    const elLista = cont.querySelector('#cp-lista');
    const elTotal = cont.querySelector('#cp-total');
    const elHist = cont.querySelector('#cp-hist-reservas');
    let dados = { itens: [], historico_reservas: [] };

    function desenhar() {
      const itens = dados.itens || [];
      elTotal.textContent = `${itens.length} comprovante(s)`;

      elLista.innerHTML = itens.length ? itens.map((c) => `
        <div class="mot-mini-card">
          <div class="mot-mini-topo">
            <div>
              <h3>${esc(c.cliente || c.cliente_nome)}</h3>
              <div class="mudo" style="font-size:13px">${esc(c.servico || c.tipo)} · ${esc(c.numero || '')}</div>
            </div>
            <span class="mot-status-badge ${c.gerente_confirmado_em ? 'mot-st-verde' : c.enviado_gerente_em ? 'mot-st-azul' : 'mot-st-cinza'}">
              ${c.gerente_confirmado_em ? 'Confirmado' : c.enviado_gerente_em ? 'Enviado ao gerente' : fmtData(c.data)}
            </span>
          </div>
          <div class="mot-mini-sub">
            <strong>Data:</strong> ${fmtData(c.data)} ${esc(c.hora || '')}<br>
            <strong>Recebedor:</strong> ${esc(c.recebedor)}
            ${c.prazo_devolucao ? `<br><strong>Devolução prevista:</strong> ${fmtData(c.prazo_devolucao)}` : ''}
          </div>
          <div class="mot-mini-acoes">
            <button type="button" class="btn btn-sm btn-primario" data-cp-pdf="${esc(c.id)}">Baixar PDF</button>
            <button type="button" class="btn btn-sm" data-cp-imp="${esc(c.id)}">Imprimir</button>
            <button type="button" class="btn btn-sm btn-verde" data-cp-share="${esc(c.id)}">Compartilhar</button>
            <button type="button" class="btn btn-sm" data-cp-ed="${esc(c.id)}">Editar</button>
            ${!c.eh_legado ? `<button type="button" class="btn btn-sm" data-cp-env="${esc(c.id)}">Enviar ao gerente</button>` : ''}
            <button type="button" class="btn btn-sm btn-perigo" data-cp-del="${esc(c.id)}">Excluir</button>
          </div>
        </div>`).join('')
        : '<div class="box" style="grid-column:1/-1"><div class="aviso-vazio">Nenhum comprovante encontrado.</div></div>';

      const hist = dados.historico_reservas || [];
      elHist.innerHTML = hist.length ? hist.map((h) => `
        <div class="mot-visita-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <strong>Reserva ${esc(h.numero_reserva)}</strong> emprestada para o cliente <strong>${esc(h.cliente)}</strong>
            <span class="mudo">(${esc(h.lote || fmtDataBR(h.criado_em))})</span>
          </div>
          <span class="status ${h.devolvido_em ? 'verde' : 'amarelo'}">${h.devolvido_em ? 'Devolvida' : 'Em aberto'}</span>
        </div>`).join('')
        : '<div class="aviso-vazio" style="padding:12px">Nenhuma reserva emprestada recentemente.</div>';
    }

    async function carregar() {
      elLista.innerHTML = Ex.carregando({ texto: 'Carregando comprovantes…' });
      dados = await api('/comprovantes', { params: { q: cont.querySelector('#cp-q').value.trim() } });
      desenhar();
    }

    cont.querySelector('#cp-add-reserva').onclick = async () => {
      const cliOps = await api('/clientes/busca-opcoes').catch(() => ({ itens: [] }));
      let criado = null;
      const ok = await Ex.formModal({
        titulo: 'Adicionar comprovante de reserva',
        textoSalvar: 'Salvar comprovante',
        introHTML: '<p class="mudo" style="margin-bottom:10px">Aceita qualquer número de reserva, mesmo que ainda não esteja cadastrado no sistema.</p>',
        valores: { data: Ex.hoje(), enviar_gerente: true },
        campos: [
          { nome: 'numero_reserva', rotulo: 'Número da reserva', obrig: true, max: 30, placeholder: 'Ex.: 730' },
          { nome: 'data', rotulo: 'Data', tipo: 'date', obrig: true },
          { nome: 'cliente_id', rotulo: 'Cliente cadastrado (opcional)', tipo: 'select', vazio: 'Digitar nome abaixo…', opcoes: (cliOps.itens || []).map((x) => ({ v: x.id, t: `#${x.id} · ${x.nome}` })) },
          { nome: 'cliente_nome', rotulo: 'Ou nome do cliente', max: 120, placeholder: 'Obrigatório se não selecionar acima' },
          { nome: 'prazo_devolucao', rotulo: 'Prazo de devolução (opcional)', tipo: 'date' },
          { nome: 'recebedor', rotulo: 'Nome de quem recebeu', max: 100 },
          { nome: 'cpf', rotulo: 'CPF (opcional)', max: 20 },
          { nome: 'cnpj', rotulo: 'CNPJ (opcional)', max: 24 },
          { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 350, largura: 'cheio' },
          { nome: 'enviar_gerente', rotulo: 'Enviar notificação para o sino do gerente', tipo: 'checkbox', largura: 'cheio' },
        ],
        salvar: (v) => api('/comprovantes/reserva', { method: 'POST', body: v }).then((r) => { criado = r.comprovante; }),
      });
      if (ok && criado) {
        Ex.toast('Comprovante de reserva salvo.');
        await carregar();
        abrirModalAcoesComprovante({ ...criado, cliente: criado.cliente_nome, tipo: criado.servico, numero: criado.numero_pedido }, carregar);
      }
    };

    let timerCp = null;
    cont.querySelector('#cp-q').addEventListener('input', () => {
      clearTimeout(timerCp);
      timerCp = setTimeout(() => carregar().catch((e) => Ex.toast(e.message, true)), 260);
    });

    elLista.addEventListener('click', async (ev) => {
      const findCp = (attr) => {
        const b = ev.target.closest(`[${attr}]`);
        if (!b) return null;
        return (dados.itens || []).find((x) => String(x.id) === b.getAttribute(attr)) || null;
      };

      const cPdf = findCp('data-cp-pdf');
      if (cPdf && Ex.gerarComprovantePDF) {
        const pdf = Ex.gerarComprovantePDF(cPdf);
        pdf.baixar();
        Ex.toast(`PDF ${pdf.filename} baixado.`);
        return;
      }
      const cImp = findCp('data-cp-imp');
      if (cImp) { imprimirComprovante(cImp); return; }

      const cSh = findCp('data-cp-share');
      if (cSh && Ex.gerarComprovantePDF) {
        await Ex.gerarComprovantePDF(cSh).compartilhar();
        return;
      }
      const cEnv = findCp('data-cp-env');
      if (cEnv) {
        try {
          await api(`/comprovantes/${cEnv.id}/enviar-gerente`, { method: 'POST' });
          Ex.toast('Comprovante enviado ao sino do gerente.');
          await carregar();
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }
      const cDel = findCp('data-cp-del');
      if (cDel) {
        if (!(await Ex.confirmar(`Excluir o comprovante de ${cDel.cliente}?`, { perigo: true, textoOk: 'Excluir' }))) return;
        try {
          await api(`/comprovantes/${cDel.id}`, { method: 'DELETE' });
          Ex.toast('Comprovante excluído.');
          await carregar();
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }
      const cEd = findCp('data-cp-ed');
      if (cEd) {
        const ok = await Ex.formModal({
          titulo: `Editar comprovante · ${cEd.numero || cEd.cliente}`,
          valores: cEd,
          campos: [
            ...(!cEd.eh_legado ? [
              { nome: 'cliente_nome', rotulo: 'Cliente', obrig: true, max: 120 },
              { nome: 'servico', rotulo: 'Serviço', obrig: true, max: 100 },
              { nome: 'data', rotulo: 'Data', tipo: 'date', obrig: true },
              { nome: 'numero_reserva', rotulo: 'Nº Reserva (se houver)', max: 30 },
              { nome: 'prazo_devolucao', rotulo: 'Prazo de devolução', tipo: 'date' },
            ] : []),
            { nome: 'recebedor', rotulo: 'Recebido por', obrig: true, max: 100 },
            { nome: 'cpf', rotulo: 'CPF', max: 20 },
            { nome: 'cnpj', rotulo: 'CNPJ', max: 24 },
            { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 350, largura: 'cheio' },
          ],
          salvar: (v) => api(`/comprovantes/${cEd.id}`, { method: 'PUT', body: v }),
        });
        if (ok) {
          Ex.toast('Comprovante atualizado.');
          await carregar();
        }
      }
    });

    await carregar();
  }

  /* =========================================================
     6. VEÍCULOS (mantido como está + atualização dinâmica)
     ========================================================= */
  async function veiculo(cont) {
    const { veiculo: v } = await api('/veiculo');
    if (!v) {
      cont.innerHTML = '<div class="titulo"><h2>Veículos</h2></div><div class="box"><div class="aviso-vazio">Nenhum veículo está atribuído a você. Peça ao gerente para vincular um veículo.</div></div>';
      return;
    }
    cont.innerHTML = `<div class="titulo"><div><h2>Meu veículo</h2><p class="sub">Atualize a quilometragem e a situação ao iniciar e finalizar o dia.</p></div></div>
      <div class="grade-2">
        <div class="box"><div class="boxTitulo">Dados do veículo</div>
          <div class="detalhe-grid"><div><span>Placa</span>${esc(v.placa)}</div><div><span>Modelo</span>${esc(v.modelo)}</div>
            <div><span>Ano</span>${v.ano || '—'}</div><div><span>Situação</span>${badge('veic', v.status)}</div>
            <div><span>Quilometragem atual</span>${Number(v.km_atual).toLocaleString('pt-BR')} km</div></div></div>
        <div class="box"><div class="boxTitulo">Atualizar</div>
          <form id="f-veic" class="form-grid">
            <div><label>Quilometragem (km) *</label><input name="km_atual" type="number" min="${v.km_atual}" required value="${v.km_atual}"></div>
            <div><label>Situação *</label><select name="status" required>${Ex.opcoesDe('veic').map((o) => `<option value="${o.v}"${o.v === v.status ? ' selected' : ''}>${esc(o.t)}</option>`).join('')}</select></div>
            <div class="cheio"><div class="form-erro" style="display:none"></div><button class="btn btn-primario" type="submit">Salvar</button></div>
          </form></div>
      </div>`;
    const form = cont.querySelector('#f-veic');
    const erro = form.querySelector('.form-erro');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      erro.style.display = 'none';
      try {
        await api('/veiculo', { method: 'PUT', body: Object.fromEntries(new FormData(form)) });
        Ex.toast('Veículo atualizado.');
        Ex.recarregarPagina();
      } catch (err) {
        erro.textContent = err.message;
        erro.style.display = 'block';
      }
    });
  }

  /* =========================================================
     7. RESERVAS (Botão vermelho — Lotes + até 3 reservas + Validação código cliente)
     ========================================================= */
  async function reservas(cont) {
    const cliOps = await api('/clientes/busca-opcoes').catch(() => ({ itens: [] }));
    const loteHoje = `Lote ${fmtData(Ex.hoje())}`;

    cont.innerHTML = `
      <div class="titulo"><div><h2>Reservas</h2><p class="sub">Empréstimos separados por lote diário. Ao preencher o código do cliente, somente IDs existentes são aceitos.</p></div></div>
      <div class="box" style="margin-bottom:14px">
        <div class="boxTitulo">Registrar novo empréstimo (até 3 reservas por envio)</div>
        <form id="f-emp" class="form-grid">
          <div>
            <label for="emp-num-1">Nº Reserva 1 *</label>
            <input id="emp-num-1" name="num1" type="text" inputmode="numeric" maxlength="9" required placeholder="Ex.: 730">
          </div>
          <div>
            <label for="emp-num-2">Nº Reserva 2 (opcional)</label>
            <input id="emp-num-2" name="num2" type="text" inputmode="numeric" maxlength="9" placeholder="Opcional">
          </div>
          <div>
            <label for="emp-num-3">Nº Reserva 3 (opcional)</label>
            <input id="emp-num-3" name="num3" type="text" inputmode="numeric" maxlength="9" placeholder="Opcional">
          </div>
          <div>
            <label for="emp-lote">Lote</label>
            <input id="emp-lote" name="lote" type="text" maxlength="60" value="${esc(loteHoje)}" placeholder="Ex.: ${esc(loteHoje)}">
          </div>
          <div>
            <label for="emp-cod-cli">Código do cliente (opcional)</label>
            <input id="emp-cod-cli" name="codigo_cliente" type="text" inputmode="numeric" maxlength="10" placeholder="Ex.: 12 (só aceita cadastrado)">
            <div class="ajuda">Se preencher, precisa ser um código existente.</div>
          </div>
          <div>
            <label for="emp-cli-sel">Ou escolher cliente cadastrado</label>
            <select id="emp-cli-sel" name="cliente_id">
              <option value="">Selecionar cliente…</option>
              ${(cliOps.itens || []).map((c) => `<option value="${c.id}">#${c.id} · ${esc(c.nome)}${c.bairro ? ` (${esc(c.bairro)})` : ''}</option>`).join('')}
            </select>
          </div>
          <div class="cheio">
            <label for="emp-cli-nome">Ou digitar nome do cliente (quando não houver código)</label>
            <input id="emp-cli-nome" name="cliente_nome" type="text" maxlength="100" placeholder="Ex.: Mercado Central">
          </div>
          <div class="cheio">
            <div class="form-erro" style="display:none"></div>
            <button class="btn btn-primario" type="submit">Registrar empréstimo e notificar gerente</button>
          </div>
        </form>
      </div>

      <div class="toolbar">
        <input type="search" id="res-q" placeholder="Nº reserva, nome, bairro ou ID do cliente">
        <select id="res-status">
          <option value="">Todas as situações</option>
          <option value="aberto">Em aberto</option>
          <option value="devolvido">Devolvido</option>
        </select>
        <select id="res-lote">
          <option value="">Todos os lotes</option>
        </select>
        <span class="contagem" id="res-total"></span>
      </div>

      <div id="emp-lotes"></div>`;

    const form = cont.querySelector('#f-emp');
    const erro = form.querySelector('.form-erro');
    const btnSub = form.querySelector('button[type=submit]');
    const elLotes = cont.querySelector('#emp-lotes');
    const selLote = cont.querySelector('#res-lote');
    const elTotal = cont.querySelector('#res-total');
    let dados = { itens: [], lotes: [] };

    ['#emp-num-1', '#emp-num-2', '#emp-num-3'].forEach((id) => {
      const inp = cont.querySelector(id);
      inp.addEventListener('input', () => {
        const limpo = inp.value.replace(/\D/g, '').slice(0, 9);
        if (limpo !== inp.value) inp.value = limpo;
      });
    });

    function desenharTabelaLotes() {
      const valLote = selLote.value;
      selLote.innerHTML = `<option value="">Todos os lotes</option>${(dados.lotes || []).map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('')}`;
      selLote.value = valLote;

      const itens = dados.itens || [];
      elTotal.textContent = `${itens.length} registro(s)`;
      if (!itens.length) {
        elLotes.innerHTML = '<div class="box"><div class="aviso-vazio">Nenhum empréstimo registrado com esses filtros.</div></div>';
        return;
      }

      const grupos = new Map();
      itens.forEach((it) => {
        const k = it.lote || loteHoje;
        const arr = grupos.get(k) || [];
        arr.push(it);
        grupos.set(k, arr);
      });

      elLotes.innerHTML = [...grupos.entries()].map(([loteNome, lista]) => `
        <div class="mot-lote-bloco">
          <div class="mot-lote-cab">
            <span>${esc(loteNome)}</span>
            <span class="mudo">${lista.length} reserva(s)</span>
          </div>
          <div class="tabela-scroll">
            <table>
              <thead>
                <tr>
                  <th>Nº Reserva</th>
                  <th>Cliente</th>
                  <th>Registrado em</th>
                  <th>Devolvido em</th>
                  <th>Situação</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                ${lista.map((l) => `
                  <tr>
                    <td><strong>${esc(l.numero_reserva)}</strong></td>
                    <td>${esc(l.cliente)} <span class="mudo">(#${l.cliente_id}${l.cliente_bairro ? ` · ${esc(l.cliente_bairro)}` : ''})</span></td>
                    <td class="nowrap">${fmtDataHoraBR(l.criado_em)}</td>
                    <td class="nowrap">${fmtDataHoraBR(l.devolvido_em)}</td>
                    <td>${l.devolvido_em ? '<span class="status verde">Devolvido</span>' : '<span class="status amarelo">Em aberto</span>'}</td>
                    <td>
                      ${l.devolvido_em
                        ? '—'
                        : `<button type="button" class="btn btn-sm btn-verde" data-devolver-res="${l.id}">Devolver</button>`}
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`).join('');
    }

    async function carregar() {
      elLotes.innerHTML = Ex.carregando({ texto: 'Carregando lotes de reservas…' });
      dados = await api('/reservas', {
        params: {
          q: cont.querySelector('#res-q').value.trim(),
          status: cont.querySelector('#res-status').value,
          lote: selLote.value,
        },
      });
      desenharTabelaLotes();
    }

    let timerRes = null;
    cont.querySelector('#res-q').addEventListener('input', () => {
      clearTimeout(timerRes);
      timerRes = setTimeout(() => carregar().catch((e) => Ex.toast(e.message, true)), 260);
    });
    cont.querySelector('#res-status').addEventListener('change', () => carregar());
    selLote.addEventListener('change', () => carregar());

    elLotes.addEventListener('click', async (ev) => {
      const bDev = ev.target.closest('[data-devolver-res]');
      if (!bDev) return;
      const item = (dados.itens || []).find((x) => x.id === Number(bDev.dataset.devolverRes));
      if (!item) return;

      let compGerado = null;
      const ok = await Ex.formModal({
        titulo: `Devolver reserva ${item.numero_reserva} · ${item.cliente}`,
        textoSalvar: 'Confirmar devolução',
        valores: { anexar_comprovante: true, recebedor: item.cliente },
        campos: [
          { nome: 'anexar_comprovante', rotulo: 'Anexar e enviar comprovante de devolução ao gerente', tipo: 'checkbox', largura: 'cheio' },
          { nome: 'recebedor', rotulo: 'Nome de quem recebeu', max: 100 },
          { nome: 'cpf', rotulo: 'CPF (opcional)', max: 20 },
          { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 350, largura: 'cheio' },
        ],
        salvar: (v) => api(`/reservas/${item.id}/devolver`, { method: 'PUT', body: v }).then((r) => { compGerado = r.comprovante; }),
      });

      if (ok) {
        Ex.toast(`Reserva ${item.numero_reserva} devolvida.`);
        await carregar();
        if (compGerado) {
          abrirModalAcoesComprovante({ ...compGerado, cliente: compGerado.cliente_nome, tipo: compGerado.servico, numero: compGerado.numero_pedido }, carregar);
        }
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      erro.style.display = 'none';
      btnSub.disabled = true;
      btnSub.innerHTML = Ex.carregando({ tamanho: 'sm', inline: true, texto: 'Registrando…' });
      try {
        const fd = new FormData(form);
        const numeros = [fd.get('num1'), fd.get('num2'), fd.get('num3')]
          .map((x) => String(x || '').trim())
          .filter(Boolean);
        const body = {
          numeros,
          lote: String(fd.get('lote') || '').trim(),
          codigo_cliente: String(fd.get('codigo_cliente') || '').trim(),
          cliente_id: String(fd.get('cliente_id') || '').trim(),
          cliente_nome: String(fd.get('cliente_nome') || '').trim(),
        };
        const r = await api('/reservas', { method: 'POST', body });
        Ex.toast(`${r.total_criados || 1} reserva(s) registrada(s) para ${r.cliente} e notificação enviada ao gerente.`);
        form.reset();
        cont.querySelector('#emp-lote').value = loteHoje;
        await carregar();
      } catch (err) {
        erro.textContent = err.message;
        erro.style.display = 'block';
      } finally {
        btnSub.disabled = false;
        btnSub.textContent = 'Registrar empréstimo e notificar gerente';
      }
    });

    await carregar();
  }

  Ex._motoristaHelper = { montarLinkGoogleMapsRota };
  Ex.app({
    perfil: 'motorista',
    paginas: { inicio, rotas, pedidos, os: pedidos, clientes, comprovantes, veiculo, reservas },
  });
  sinoMotorista.iniciar();
})();

/* ==========================================================
   Painel do GERENTE - todas as abas
   Menu: Início · Extintores · Clientes · Calendário ·
         Relatórios · Funcionários · Veículos · Reservas ·
         Peças · Configurações
   ========================================================== */
(function () {
  'use strict';
  const { esc, fmtData, badge } = Ex;
  const opcoesCliente = (op) => op.clientes.map((c) => ({ v: c.id, t: c.nome }));

  const salvou = (msg, recarregar) => { Ex.toast(msg); if (recarregar) recarregar(); };
  const verbo = (editar) => (editar ? 'atualizado' : 'cadastrado');

  const ICONES_ATALHO = {
    extintores: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6v3H9z"/><path d="M12 6v2"/><rect x="7" y="8" width="10" height="13" rx="3"/><path d="M17 10h2a2 2 0 0 1 2 2v4"/></svg>',
    clientes: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    calendario: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    relatorios: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
    funcionarios: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    reservas: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="10" x2="9" y2="20"/></svg>',
    pecas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
    adicionar: '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    config: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };

  const ICONE_CLIENTE_NOV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  const ICONE_EXTINTOR_MINI = '<svg viewBox="0 0 28 36" aria-hidden="true">'
    + '<rect x="11" y="2" width="6" height="3" rx="1" fill="#475569"/>'
    + '<path d="M14 5v3M14 6.2h4" stroke="#334155" stroke-width="1.8" stroke-linecap="round"/>'
    + '<path d="M18 6.2l4.5-1.5v4.2L18 7.4z" fill="#1e293b"/>'
    + '<rect x="8.5" y="8" width="11" height="23" rx="4.5" fill="#dc2626"/>'
    + '<text x="14" y="18" text-anchor="middle" font-size="4.2" font-weight="700" fill="#ffffff" font-family="Arial,sans-serif">CO2</text>'
    + '</svg>';
  const ICONE_ALERTA_MINI = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
  const MSG_VISTORIA_ANTECIPADA = 'Vistoria antecipada em 1 mês em relação ao vencimento';

  const MESES_NOMES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
  ];

  function acessoNegadoHTML(titulo, mensagem) {
    return `
      <div class="titulo"><div><h2>${esc(titulo)}</h2></div></div>
      <div class="box">
        <div class="pec-alerta-bloqueado"><strong>Acesso restrito.</strong> ${esc(mensagem)}</div>
      </div>`;
  }

  async function abrirModalEnvioMotorista(api, ids, aoConcluir) {
    if (!ids.length) {
      Ex.toast('Selecione ao menos um extintor.', true);
      return;
    }
    const op = await api('/opcoes');
    const motoristas = Array.isArray(op.motoristas) ? op.motoristas : [];
    if (!motoristas.length) {
      Ex.toast('Nenhum motorista ativo cadastrado.', true);
      return;
    }

    const corpo = document.createElement('form');
    corpo.className = 'form-grid';
    corpo.innerHTML = `
      <div class="cheio">
        <p class="mudo" style="margin:0 0 6px">Você selecionou <strong>${ids.length}</strong> extintor${ids.length === 1 ? '' : 'es'} para envio.</p>
      </div>
      <div class="cheio">
        <label for="env-mot">Motorista disponível *</label>
        <select id="env-mot" name="motorista_id" required>
          <option value="">Selecione um motorista…</option>
          ${motoristas.map((m) => {
            const rot = [m.nome, m.codigo_apelido ? `(${m.codigo_apelido})` : '', m.disponivel ? '' : '— Indisponível'].filter(Boolean).join(' ');
            return `<option value="${m.id}"${m.disponivel ? '' : ' disabled'}>${esc(rot)}</option>`;
          }).join('')}
        </select>
        <div class="ajuda">Motoristas marcados como Indisponíveis não podem receber novos envios.</div>
      </div>
      <div class="cheio">
        <label for="env-obs">Observação ao motorista (opcional)</label>
        <textarea id="env-obs" name="observacao" maxlength="300" placeholder="Ex.: Coletar extintores na portaria ou confirmar horário..."></textarea>
      </div>
      <div class="cheio form-erro" style="display:none"></div>`;

    const erroEl = corpo.querySelector('.form-erro');
    const m = Ex.modal({
      titulo: 'Enviar extintores para motorista',
      corpo,
      botoes: [
        { texto: 'Cancelar', aoClicar: (mm) => mm.fechar() },
        {
          texto: 'Enviar para motorista',
          classe: 'btn-verde',
          aoClicar: async (mm, btn) => {
            const motorista_id = Number(corpo.elements.motorista_id.value || 0);
            const observacao = corpo.elements.observacao.value.trim();
            if (!motorista_id) {
              erroEl.textContent = 'Selecione um motorista disponível.';
              erroEl.style.display = 'block';
              return;
            }
            erroEl.style.display = 'none';
            btn.disabled = true;
            try {
              const resp = await api('/extintores/enviar-motorista', {
                method: 'POST',
                body: { ids, motorista_id, observacao: observacao || undefined },
              });
              Ex.toast(`${resp.enviados} extintor${resp.enviados === 1 ? '' : 'es'} enviado(s) para ${resp.motorista_nome}.`);
              mm.fechar();
              if (aoConcluir) await aoConcluir();
            } catch (err) {
              erroEl.textContent = err.message;
              erroEl.style.display = 'block';
              btn.disabled = false;
            }
          },
        },
      ],
    });
    return m;
  }

  /* ---------------------------------------------------------
     INÍCIO
  --------------------------------------------------------- */
  async function inicio(cont, { sessao, api }) {
    const d = await api('/dashboard');
    const dt = Ex.dataExtensa();
    const nomeUsuario = d.usuario_nome || (sessao && sessao.nome) || 'Gerente';
    const novidades = Array.isArray(d.novidades) ? d.novidades : [];
    const temExt = Ex.temPermissao('mod_extintores');
    const temPecas = Ex.temPermissao('mod_pecas');
    const podeCadExt = Ex.temPermissao('cadastrar_extintor');
    const podeRel = Ex.temPermissao('ver_exportar_relatorios');
    const podeFunc = Ex.ehMaster() || Ex.temPermissao('editar_funcionarios');
    const podeCli = Ex.temPermissao('editar_clientes');

    const a = d.total ? (d.em_dia / d.total) * 100 : 0;
    const b = d.total ? ((d.em_dia + d.em_atraso) / d.total) * 100 : 0;

    const blocoNovidades = novidades.length
      ? `<div class="ger-novidades-grid">
          ${novidades.map((n) => {
            const detalhes = [n.capacidade, n.local, n.situacao_procedimento].filter(Boolean).join(' · ');
            const ultimaVist = n.data_ultima_vistoria ? fmtData(n.data_ultima_vistoria) : 'Não informada';
            const ultimaTxt = n.empresa_ultima_vistoria ? `${ultimaVist} (${n.empresa_ultima_vistoria})` : ultimaVist;
            const vencTxt = fmtData(n.data_vencimento) || 'Não informado';
            const proxTxt = fmtData(n.proxima_vistoria_antecipada || n.proxima_vistoria) || 'Não informada';
            const autorTxt = n.criado_por_nome
              ? `${n.criado_por_nome}${n.criado_por_perfil ? ` (${Ex.rotulo('perfil', n.criado_por_perfil)})` : ''}${n.criado_por_codigo ? ` · ${n.criado_por_codigo}` : ''}`
              : 'Sistema';
            const nomeExt = `${n.codigo}${n.tipo ? ` · ${n.tipo}` : ''}`;
            return `
              <article class="ger-nov-card" role="button" tabindex="0" data-ver-extintor="${Number(n.id)}" aria-label="Abrir prévia de ${esc(n.codigo)} - ${esc(n.cliente)}">
                <div class="ger-nov-topo">
                  <div class="ger-nov-info">
                    <div class="ger-nov-selos">
                      ${n.eh_novo ? '<span class="ger-nov-novo-selo">Novo</span>' : ''}
                      <span class="ger-nov-alerta-wrap">
                        <button type="button" class="ger-nov-alerta-btn" data-nov-alerta aria-expanded="false" aria-label="${esc(MSG_VISTORIA_ANTECIPADA)}" title="${esc(MSG_VISTORIA_ANTECIPADA)}">
                          ${ICONE_ALERTA_MINI}
                        </button>
                        <span class="ger-nov-alerta-tip" role="tooltip">${esc(MSG_VISTORIA_ANTECIPADA)}</span>
                      </span>
                    </div>
                    <strong class="ger-nov-cliente">${esc(n.cliente)}</strong>
                    <div class="ger-nov-nome">${esc(nomeExt)}</div>
                    <div class="ger-nov-venc">Vencimento: <strong>${esc(vencTxt)}</strong></div>
                  </div>
                  <div class="ger-nov-foto-mini">
                    ${n.foto
                      ? `<img src="${esc(n.foto)}" alt="Foto de ${esc(n.codigo)}" referrerpolicy="no-referrer">`
                      : `<span class="ger-nov-ico-padrao" aria-hidden="true">${ICONE_EXTINTOR_MINI}</span>`}
                  </div>
                </div>
                <div class="ger-nov-extra" hidden>
                  <div><span>Próxima vistoria:</span> <strong>${esc(proxTxt)}</strong> (1 mês antes)</div>
                  <div><span>Última vistoria:</span> <strong>${esc(ultimaTxt)}</strong></div>
                  ${detalhes ? `<div><span>Detalhes:</span> ${esc(detalhes)}</div>` : ''}
                  <div><span>Cadastrado por:</span> ${esc(autorTxt)}${n.criado_em ? ` · ${esc(fmtData(n.criado_em))}` : ''}</div>
                </div>
                <div class="ger-nov-acoes">
                  <button type="button" class="ger-nov-toggle" data-nov-toggle aria-expanded="false">Exibir mais</button>
                </div>
              </article>`;
          }).join('')}
        </div>`
      : '<div class="box ger-novidades-vazio">Nenhuma novidade no momento</div>';

    const atalhos = [
      temExt && { ir: 'extintores', cls: 'ger-bloco-vermelho', ico: ICONES_ATALHO.extintores, tit: 'Extintores', desc: 'Cadastro, prazos e envios' },
      { ir: 'clientes', cls: 'ger-bloco-verde-azulado', ico: ICONES_ATALHO.clientes, tit: 'Clientes', desc: 'Empresas, contatos e endereços' },
      temExt && { ir: 'calendario', cls: 'ger-bloco-azul', ico: ICONES_ATALHO.calendario, tit: 'Calendário', desc: 'Vencimentos e anotações' },
      podeRel && { ir: 'relatorios', cls: 'ger-bloco-roxo', ico: ICONES_ATALHO.relatorios, tit: 'Relatórios', desc: 'Vencimentos, vistorias e exportações' },
      podeFunc && { ir: 'funcionarios', cls: 'ger-bloco-verde', ico: ICONES_ATALHO.funcionarios, tit: 'Funcionários', desc: 'Equipe, PINs e permissões' },
      { ir: 'reservas', cls: 'ger-bloco-azul-marinho', ico: ICONES_ATALHO.reservas, tit: 'Reservas', desc: 'Tabelas, códigos e empréstimos' },
      temPecas && { ir: 'pecas', cls: 'ger-bloco-laranja', ico: ICONES_ATALHO.pecas, tit: 'Peças', desc: 'Peças global e travas e cordões' },
      podeCadExt && { acao: 'novo-extintor', cls: 'ger-bloco-turquesa-vivo', ico: ICONES_ATALHO.adicionar, tit: 'Adicionar Extintor', desc: 'Novo cadastro com foto e datas' },
      { ir: 'config', cls: 'ger-bloco-cinza-escuro', ico: ICONES_ATALHO.config, tit: 'Configurações', desc: 'Empresa, e-mail mensal e PIN' },
    ].filter(Boolean);

    cont.innerHTML = `
      <section class="ger-boas-vindas" aria-label="Boas-vindas ao painel do gerente">
        <div class="ger-boas-vindas-txt">
          <h2>Olá, ${esc(nomeUsuario)}!</h2>
          <p class="ger-perfil-rotulo">Perfil: Gerente${d.gerente_master ? ' Master' : ''}${d.codigo_apelido ? ` · ${esc(d.codigo_apelido)}` : ''}</p>
        </div>
        <div class="ger-boas-vindas-data">${dt.dia}<br>${dt.semana}</div>
      </section>

      <section class="ger-acoes-secao" aria-label="Atalhos do gerente">
        <div class="op-acoes-grid ger-acoes-grid">
          ${atalhos.map((bt) => `
            <button type="button" class="op-bloco ${bt.cls}" ${bt.ir ? `data-ir="${bt.ir}"` : `data-acao-inicio="${bt.acao}"`}>
              <span class="op-bloco-ico">${bt.ico}</span>
              <span class="op-bloco-txt">
                <strong>${esc(bt.tit)}</strong>
                <span>${esc(bt.desc)}</span>
              </span>
            </button>`).join('')}
        </div>
      </section>

      ${temExt ? `
        <section class="ger-novidades-secao" aria-label="Novidades">
          <div class="ger-novidades-cabecalho">
            <h3>Novidades</h3>
          </div>
          ${blocoNovidades}
        </section>

        <div class="cards quatro">
          <div data-ir="extintores" class="link-card">${Ex.card({ icone: '▣', cor: 'vermelho', titulo: 'Total de Extintores', valor: d.total, info: 'Em todas as unidades' })}</div>
          <div data-ir="extintores">${Ex.card({ icone: '✓', cor: 'verde', titulo: 'Em Dia', valor: d.em_dia, info: Ex.pct(d.em_dia, d.total) + ' do total' })}</div>
          <div data-ir="extintores">${Ex.card({ icone: '⚠', cor: 'amarelo', titulo: 'Em Atraso', valor: d.em_atraso, info: Ex.pct(d.em_atraso, d.total) + ' do total' })}</div>
          <div data-ir="${podeRel ? 'relatorios' : 'calendario'}">${Ex.card({ icone: '▣', cor: 'azul', titulo: 'Próximas Vistorias', valor: d.proximas_vistorias, info: `Nos próximos ${d.dias} dias` })}</div>
        </div>
        <div class="grade-2">
          <div class="box">
            <div class="boxTitulo">Status dos Extintores</div>
            <div class="grafico">
              <div class="donut" style="background:conic-gradient(#16a36d 0 ${a}%, #f5aa16 ${a}% ${b}%, #68778a ${b}% 100%)">
                <div class="donutTexto"><span>${d.total}</span><span>Total</span></div>
              </div>
              <div class="legenda">
                <div><span class="bola" style="background:#16a36d"></span>Em dia &nbsp; ${d.em_dia} (${Ex.pct(d.em_dia, d.total)})</div>
                <div><span class="bola" style="background:#f5aa16"></span>Em atraso &nbsp; ${d.em_atraso} (${Ex.pct(d.em_atraso, d.total)})</div>
                <div><span class="bola" style="background:#68778a"></span>Inativo &nbsp; ${d.inativo} (${Ex.pct(d.inativo, d.total)})</div>
              </div>
            </div>
          </div>
          <div class="box">
            <div class="boxTitulo">Vencimentos (próximos ${d.dias} dias) ${podeRel ? '<span class="verTodos link" data-ir="relatorios">Ver relatório</span>' : ''}</div>
            ${Ex.tabelaSimples(['Extintor', 'Cliente', 'Data'], d.vencimentos.map((v) => [esc(v.codigo), esc(v.cliente), fmtData(v.data)]), 'Nenhum vencimento no período.')}
          </div>
        </div>` : ''}

      <div class="botoesInferiores">
        ${podeCli ? '<div class="botaoInferior" data-ir="clientes?novo"><span>♟</span>Novo Cliente<br><small>Cadastrar um cliente</small></div>' : '<div class="botaoInferior" data-ir="clientes"><span>♟</span>Clientes<br><small>Consultar clientes</small></div>'}
        ${temExt ? '<div class="botaoInferior" data-ir="calendario"><span>▣</span>Calendário<br><small>Vencimentos por mês</small></div>' : '<div class="botaoInferior" data-ir="reservas"><span>☰</span>Reservas<br><small>Tabelas e empréstimos</small></div>'}
        ${podeRel ? '<div class="botaoInferior" data-ir="relatorios"><span>▤</span>Relatórios<br><small>Gerar relatórios</small></div>' : '<div class="botaoInferior" data-ir="config"><span>⚙</span>Configurações<br><small>Preferências da conta</small></div>'}
      </div>`;

    cont.addEventListener('click', async (e) => {
      const btnAlerta = e.target.closest('[data-nov-alerta]');
      if (btnAlerta) {
        e.stopPropagation();
        const wrap = btnAlerta.closest('.ger-nov-alerta-wrap');
        const ativo = wrap.classList.toggle('aberto');
        btnAlerta.setAttribute('aria-expanded', String(ativo));
        cont.querySelectorAll('.ger-nov-alerta-wrap.aberto').forEach((w) => {
          if (w !== wrap) {
            w.classList.remove('aberto');
            const b = w.querySelector('[data-nov-alerta]');
            if (b) b.setAttribute('aria-expanded', 'false');
          }
        });
        return;
      }

      const btnToggle = e.target.closest('[data-nov-toggle]');
      if (btnToggle) {
        e.stopPropagation();
        const card = btnToggle.closest('.ger-nov-card');
        const extra = card && card.querySelector('.ger-nov-extra');
        if (card && extra) {
          const abrir = extra.hidden;
          extra.hidden = !abrir;
          card.classList.toggle('expandido', abrir);
          btnToggle.textContent = abrir ? 'Minimizar' : 'Exibir mais';
          btnToggle.setAttribute('aria-expanded', String(abrir));
        }
        return;
      }

      const btnAdd = e.target.closest('[data-acao-inicio="novo-extintor"]');
      if (btnAdd) {
        await Ex.formExtintor({
          perfil: 'gerente',
          api,
          onSalvo: () => {
            Ex.toast('Extintor cadastrado.');
            Ex.recarregarPagina();
          },
        });
        return;
      }
      const cardExt = e.target.closest('[data-ver-extintor]');
      if (cardExt) {
        const idExt = Number(cardExt.dataset.verExtintor);
        if (idExt) {
          Ex.verExtintorPrevia('gerente', idExt, {
            onAtualizado: () => Ex.recarregarPagina(),
          });
        }
        return;
      }
      const alvo = e.target.closest('[data-ir]');
      if (alvo) location.hash = '#' + alvo.dataset.ir;
    });

    cont.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const cardExt = e.target.closest('[data-ver-extintor]');
      if (!cardExt || e.target.closest('button')) return;
      e.preventDefault();
      const idExt = Number(cardExt.dataset.verExtintor);
      if (idExt) {
        Ex.verExtintorPrevia('gerente', idExt, {
          onAtualizado: () => Ex.recarregarPagina(),
        });
      }
    });
  }

  /* ---------------------------------------------------------
     CALENDÁRIO (Etapa 3)
  --------------------------------------------------------- */
  async function calendario(cont, { api }) {
    if (!Ex.temPermissao('mod_extintores')) {
      cont.innerHTML = acessoNegadoHTML('Calendário', 'Você não possui permissão para acessar o módulo de Extintores.');
      return;
    }

    const hoje = Ex.hoje();
    let anoAtual = Number(hoje.slice(0, 4));
    let mesAtual = Number(hoje.slice(5, 7));
    let dados = null;

    function extrairLinhasExport() {
      const cols = ['Tipo', 'Data', 'Código / Título', 'Cliente / Responsável', 'Detalhes / Texto'];
      const linhas = [];
      (dados.extintores || []).forEach((e) => {
        linhas.push([
          'Extintor',
          fmtData(e.data_vencimento || e.proxima_vistoria),
          e.codigo,
          e.cliente,
          [e.tipo, e.capacidade, e.local, Ex.rotulo('ext', e.status)].filter(Boolean).join(' · '),
        ]);
      });
      (dados.anotacoes || []).forEach((a) => {
        linhas.push([
          'Anotação',
          fmtData(a.data),
          a.titulo || 'Anotação do gerente',
          a.criado_por_nome || 'Gerente',
          a.texto || a.anotacao || '',
        ]);
      });
      return { cols, linhas };
    }

    async function abrirDia(iso) {
      const extDia = (dados.extintores || []).filter((e) => (e.data_vencimento || e.proxima_vistoria) === iso);
      const anotDia = (dados.anotacoes || []).filter((a) => a.data === iso);
      const podeExcluir = Ex.temPermissao('excluir_registros');

      const box = document.createElement('div');
      box.innerHTML = `
        <h4>Extintores com vencimento ou vistoria antecipada em ${esc(fmtData(iso))} (${extDia.length})</h4>
        ${extDia.length
          ? `<div class="cal-dia-lista">${extDia.map((e) => `
              <div class="cal-dia-item">
                <div>
                  <strong>${esc(e.codigo)}</strong> · ${esc(e.cliente)}
                  <div class="mudo" style="font-size:11px">
                    ${esc(e.tipo)}${e.local ? ' · ' + esc(e.local) : ''}
                    · Venc.: <strong>${esc(fmtData(e.data_vencimento) || '—')}</strong>
                    · Próx. vistoria: <strong title="${esc(MSG_VISTORIA_ANTECIPADA)}">${esc(fmtData(e.proxima_vistoria) || '—')}</strong> (1 mês antes)
                    · ${Ex.estadoEnvioBadge(e)}
                  </div>
                </div>
                <button type="button" class="btn btn-sm" data-cal-ver="${e.id}">Ver detalhes</button>
              </div>`).join('')}</div>`
          : '<div class="vazio">Nenhum extintor previsto para este dia.</div>'}
        <h4>Anotações do gerente (${anotDia.length})</h4>
        <div id="cal-anot-lista">
          ${anotDia.length
            ? anotDia.map((a) => `
                <div class="cal-anot-card" data-anot-id="${a.id}">
                  <div class="cal-anot-topo">
                    <strong>${esc(a.titulo || 'Anotação')}</strong>
                    <span class="mudo" style="font-size:11px">${esc(a.criado_por_nome || '')}</span>
                  </div>
                  <p style="margin:4px 0 8px;white-space:pre-wrap">${esc(a.texto || a.anotacao || '')}</p>
                  <div class="acoes-linha">
                    <button type="button" class="btn btn-sm" data-anot-editar="${a.id}">Editar</button>
                    ${podeExcluir ? `<button type="button" class="btn btn-sm btn-perigo" data-anot-excluir="${a.id}">Excluir</button>` : ''}
                  </div>
                </div>`).join('')
            : '<div class="vazio">Nenhuma anotação neste dia.</div>'}
        </div>
        <h4>Nova anotação para ${esc(fmtData(iso))}</h4>
        <form id="cal-form-nova" class="form-grid">
          <div class="cheio"><label for="cal-tit">Título (opcional)</label><input id="cal-tit" name="titulo" maxlength="120" placeholder="Ex.: Ligar para cliente ou agendar coleta"></div>
          <div class="cheio"><label for="cal-txt">Anotação *</label><textarea id="cal-txt" name="anotacao" maxlength="600" required placeholder="Escreva sua anotação para este dia..."></textarea></div>
          <div class="cheio"><div class="form-erro" style="display:none"></div><button type="submit" class="btn btn-primario">Salvar anotação</button></div>
        </form>`;

      const m = Ex.modal({
        titulo: `Agenda · ${fmtData(iso)}`,
        corpo: box,
        largo: true,
        botoes: [{ texto: 'Fechar', aoClicar: (mm) => mm.fechar() }],
      });

      box.addEventListener('click', async (ev) => {
        const ver = ev.target.closest('[data-cal-ver]');
        if (ver) {
          m.fechar();
          Ex.verExtintor('gerente', Number(ver.dataset.calVer), { onAtualizado: carregar });
          return;
        }
        const ed = ev.target.closest('[data-anot-editar]');
        if (ed) {
          const item = anotDia.find((x) => Number(x.id) === Number(ed.dataset.anotEditar));
          if (!item) return;
          const ok = await Ex.formModal({
            titulo: 'Editar anotação',
            valores: { titulo: item.titulo || '', anotacao: item.texto || item.anotacao || '' },
            campos: [
              { nome: 'titulo', rotulo: 'Título (opcional)', max: 120, largura: 'cheio' },
              { nome: 'anotacao', rotulo: 'Anotação', tipo: 'textarea', obrig: true, max: 600, largura: 'cheio' },
            ],
            salvar: (v) => api(`/calendario/anotacoes/${item.id}`, { method: 'PUT', body: v }),
          });
          if (ok) {
            Ex.toast('Anotação atualizada.');
            m.fechar();
            await carregar();
            abrirDia(iso);
          }
          return;
        }
        const ex = ev.target.closest('[data-anot-excluir]');
        if (ex) {
          const aid = Number(ex.dataset.anotExcluir);
          if (!(await Ex.confirmar('Excluir esta anotação do calendário?', { textoOk: 'Excluir', perigo: true }))) return;
          try {
            await api(`/calendario/anotacoes/${aid}`, { method: 'DELETE' });
            Ex.toast('Anotação excluída.');
            m.fechar();
            await carregar();
            abrirDia(iso);
          } catch (err) { Ex.toast(err.message, true); }
        }
      });

      const formNova = box.querySelector('#cal-form-nova');
      const erroNova = formNova.querySelector('.form-erro');
      formNova.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        erroNova.style.display = 'none';
        const btn = formNova.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          await api('/calendario/anotacoes', {
            method: 'POST',
            body: {
              data: iso,
              titulo: formNova.elements.titulo.value.trim(),
              anotacao: formNova.elements.anotacao.value.trim(),
            },
          });
          Ex.toast('Anotação salva no calendário.');
          m.fechar();
          await carregar();
          abrirDia(iso);
        } catch (err) {
          erroNova.textContent = err.message;
          erroNova.style.display = 'block';
          btn.disabled = false;
        }
      });
    }

    function pintar() {
      const primeiroDiaSem = new Date(Date.UTC(anoAtual, mesAtual - 1, 1)).getUTCDay();
      const totalDias = new Date(Date.UTC(anoAtual, mesAtual, 0)).getUTCDate();
      const mesPad = String(mesAtual).padStart(2, '0');
      const ym = `${anoAtual}-${mesPad}`;

      const extPorDia = new Map();
      (dados.extintores || []).forEach((e) => {
        const dt = e.data_vencimento || e.proxima_vistoria;
        if (!dt) return;
        if (!extPorDia.has(dt)) extPorDia.set(dt, []);
        extPorDia.get(dt).push(e);
      });

      const anotPorDia = new Map();
      (dados.anotacoes || []).forEach((a) => {
        if (!anotPorDia.has(a.data)) anotPorDia.set(a.data, []);
        anotPorDia.get(a.data).push(a);
      });

      const celulas = [];
      for (let i = 0; i < primeiroDiaSem; i++) {
        celulas.push('<div class="cal-cel cal-vazia"></div>');
      }
      for (let dia = 1; dia <= totalDias; dia++) {
        const iso = `${ym}-${String(dia).padStart(2, '0')}`;
        const exts = extPorDia.get(iso) || [];
        const anots = anotPorDia.get(iso) || [];
        const ehHoje = iso === hoje;
        celulas.push(`
          <button type="button" class="cal-cel${ehHoje ? ' cal-hoje' : ''}${(exts.length || anots.length) ? ' cal-com-evento' : ''}" data-cal-dia="${iso}">
            <div class="cal-dia-num">
              <span>${dia}</span>
              ${anots.length ? `<span class="cal-tag-anot" title="${anots.length} anotação(ões)">✎ ${anots.length}</span>` : ''}
            </div>
            <div class="cal-eventos">
              ${exts.slice(0, 3).map((e) => `<span class="cal-ev-chip ${e.status === 'em_atraso' ? 'atraso' : 'ok'}">${esc(e.codigo)}</span>`).join('')}
              ${exts.length > 3 ? `<span class="cal-ev-mais">+${exts.length - 3}</span>` : ''}
            </div>
          </button>`);
      }

      const listaLateral = (lista, vazioTxt) => (lista && lista.length
        ? `<div class="cal-aviso-lista">${lista.map((x) => `
            <button type="button" class="cal-aviso-item" data-cal-ver="${x.id}" title="${esc(MSG_VISTORIA_ANTECIPADA)}">
              <div><strong>${esc(x.codigo)}</strong> · ${esc(x.cliente)}</div>
              <span class="mudo" style="font-size:11px">Venc.: ${esc(fmtData(x.data_vencimento || x.proxima_vistoria))}${x.proxima_vistoria ? ` · Próx. (-1m): ${esc(fmtData(x.proxima_vistoria))}` : ''}</span>
            </button>`).join('')}</div>`
        : `<div class="mudo" style="font-size:12px;padding:6px 0">${esc(vazioTxt)}</div>`);

      cont.innerHTML = `
        <div class="titulo">
          <div>
            <h2>Calendário de Vencimentos</h2>
            <p class="sub">Consulte qualquer mês e ano futuro, visualize vencimentos por dia e registre anotações.</p>
          </div>
          <div class="acoes-linha">
            <button type="button" class="btn" id="cal-xls">Exportar Excel</button>
            <button type="button" class="btn" id="cal-doc">Exportar Word</button>
          </div>
        </div>

        <div class="toolbar box">
          <button type="button" class="btn" id="cal-ant">‹ Mês anterior</button>
          <select id="cal-mes" aria-label="Mês">
            ${MESES_NOMES.map((nome, idx) => `<option value="${idx + 1}"${mesAtual === idx + 1 ? ' selected' : ''}>${esc(nome)}</option>`).join('')}
          </select>
          <input type="number" id="cal-ano" min="1900" max="9999" value="${anoAtual}" aria-label="Ano" style="width:96px">
          <button type="button" class="btn" id="cal-prox">Próximo mês ›</button>
          <button type="button" class="btn" id="cal-hoje">Mês atual</button>
          <span class="espaco"></span>
          <span class="mudo" style="font-size:12px"><strong>${(dados.extintores || []).length}</strong> vencimento(s) · <strong>${(dados.anotacoes || []).length}</strong> anotação(ões)</span>
        </div>

        <div class="cal-layout">
          <div class="box">
            <div class="boxTitulo">${esc(MESES_NOMES[mesAtual - 1])} de ${anoAtual} <span class="mudo" style="font-weight:normal;font-size:11px">Clique em um dia para ver detalhes ou anotar</span></div>
            <div class="cal-grade-cab">
              <span>Dom</span><span>Seg</span><span>Ter</span><span>Qua</span><span>Qui</span><span>Sex</span><span>Sáb</span>
            </div>
            <div class="cal-grade">${celulas.join('')}</div>
          </div>

          <aside class="cal-lateral">
            <div class="box">
              <div class="boxTitulo">Vencem neste mês (${(dados.este_mes || []).length})</div>
              ${listaLateral(dados.este_mes, 'Nenhum extintor vencendo este mês.')}
            </div>
            <div class="box">
              <div class="boxTitulo">Vencem no próximo mês (${(dados.proximo_mes || []).length})</div>
              ${listaLateral(dados.proximo_mes, 'Nenhum extintor vencendo no próximo mês.')}
            </div>
          </aside>
        </div>`;

      cont.querySelector('#cal-ant').onclick = () => {
        mesAtual -= 1;
        if (mesAtual < 1) { mesAtual = 12; anoAtual -= 1; }
        carregar();
      };
      cont.querySelector('#cal-prox').onclick = () => {
        mesAtual += 1;
        if (mesAtual > 12) { mesAtual = 1; anoAtual += 1; }
        carregar();
      };
      cont.querySelector('#cal-hoje').onclick = () => {
        anoAtual = Number(hoje.slice(0, 4));
        mesAtual = Number(hoje.slice(5, 7));
        carregar();
      };
      cont.querySelector('#cal-mes').onchange = (e) => {
        mesAtual = Number(e.target.value);
        carregar();
      };
      cont.querySelector('#cal-ano').onchange = (e) => {
        const val = Number(e.target.value);
        if (Number.isInteger(val) && val >= 1900 && val <= 9999) {
          anoAtual = val;
          carregar();
        }
      };
      cont.querySelector('#cal-xls').onclick = () => {
        const { cols, linhas } = extrairLinhasExport();
        Ex.exportarExcel(`calendario-${ym}.xls`, `Calendário de Vencimentos — ${MESES_NOMES[mesAtual - 1]} ${anoAtual}`, cols, linhas);
      };
      cont.querySelector('#cal-doc').onclick = () => {
        const { cols, linhas } = extrairLinhasExport();
        Ex.exportarWord(`calendario-${ym}.doc`, `Calendário de Vencimentos — ${MESES_NOMES[mesAtual - 1]} ${anoAtual}`, `Competência: ${MESES_NOMES[mesAtual - 1]} de ${anoAtual}`, cols, linhas);
      };
      cont.querySelectorAll('[data-cal-dia]').forEach((btn) => {
        btn.onclick = () => abrirDia(btn.dataset.calDia);
      });
      cont.querySelectorAll('[data-cal-ver]').forEach((btn) => {
        btn.onclick = () => Ex.verExtintor('gerente', Number(btn.dataset.calVer), { onAtualizado: carregar });
      });
    }

    async function carregar() {
      cont.innerHTML = Ex.carregando({ texto: 'Carregando calendário…' });
      dados = await api('/calendario', { params: { ano: anoAtual, mes: mesAtual } });
      pintar();
    }
    await carregar();
  }

  /* ---------------------------------------------------------
     EXTINTORES (com checkboxes, estados Red/Yellow/Green e envio para motorista)
  --------------------------------------------------------- */
  async function extintores(cont, { api, query }) {
    if (!Ex.temPermissao('mod_extintores')) {
      cont.innerHTML = acessoNegadoHTML('Extintores', 'Você não possui permissão para acessar o módulo de Extintores.');
      return;
    }

    const op = await api('/opcoes');
    const podeCadastrar = Ex.temPermissao('cadastrar_extintor');
    const podeEditar = Ex.temPermissao('editar_extintor');
    const podeExcluir = Ex.temPermissao('excluir_registros');
    const podeEnviar = Ex.temPermissao('enviar_motorista');

    const filtro = { q: '', status: '', tipo: '', cliente_id: '', page: 1 };
    const selecionados = new Set();
    let ultimosItens = [];

    cont.innerHTML = `
      <div class="toolbar">
        <input type="search" id="ext-q" placeholder="Código, cliente ou local">
        <select id="ext-status" aria-label="Status">
          <option value="">Todos os status</option>
          ${Ex.opcoesDe('ext').map((o) => `<option value="${esc(o.v)}">${esc(o.t)}</option>`).join('')}
        </select>
        <select id="ext-tipo" aria-label="Tipo">
          <option value="">Todos os tipos</option>
          ${Ex.TIPOS_EXT.map((o) => `<option value="${esc(o.v)}">${esc(o.t)}</option>`).join('')}
        </select>
        <select id="ext-cli" aria-label="Cliente">
          <option value="">Todos os clientes</option>
          ${opcoesCliente(op).map((o) => `<option value="${esc(o.v)}">${esc(o.t)}</option>`).join('')}
        </select>
        <span class="espaco"></span>
        ${podeCadastrar ? '<button type="button" class="btn btn-primario" id="ext-novo">+ Novo extintor</button>' : ''}
      </div>
      ${podeEnviar ? `
        <div class="box ger-envio-barra" id="ext-barra-envio">
          <span id="ext-sel-info">Selecione extintores para verificar ou enviar ao motorista.</span>
          <span class="espaco"></span>
          <button type="button" class="btn btn-sm" id="ext-verificar" disabled>Marcar verificado</button>
          <button type="button" class="btn btn-sm btn-verde" id="ext-enviar-mot" disabled>Enviar para motorista</button>
        </div>` : ''}
      <div class="box">
        <div class="tabela-scroll" id="ext-tabela"></div>
        <div id="ext-pag"></div>
      </div>`;

    const tabEl = cont.querySelector('#ext-tabela');
    const pagEl = cont.querySelector('#ext-pag');

    function atualizarBarraEnvio() {
      if (!podeEnviar) return;
      const n = selecionados.size;
      const info = cont.querySelector('#ext-sel-info');
      const btnVer = cont.querySelector('#ext-verificar');
      const btnEnv = cont.querySelector('#ext-enviar-mot');
      if (info) info.textContent = n ? `${n} extintor${n === 1 ? '' : 'es'} selecionado${n === 1 ? '' : 's'}` : 'Selecione extintores para verificar ou enviar ao motorista.';
      if (btnVer) btnVer.disabled = n === 0;
      if (btnEnv) btnEnv.disabled = n === 0;
      const chkTodos = tabEl.querySelector('#ext-chk-todos');
      if (chkTodos && ultimosItens.length) {
        const marcadosPagina = ultimosItens.filter((x) => selecionados.has(x.id)).length;
        chkTodos.checked = marcadosPagina === ultimosItens.length;
        chkTodos.indeterminate = marcadosPagina > 0 && marcadosPagina < ultimosItens.length;
      }
    }

    async function abrirForm(linha) {
      await Ex.formExtintor({
        perfil: 'gerente',
        op,
        extintor: linha,
        diasAlerta: op.dias_alerta,
        api,
        onSalvo: () => {
          Ex.toast(`Extintor ${verbo(Boolean(linha))}.`);
          carregar();
        },
      });
    }

    async function carregar() {
      tabEl.innerHTML = Ex.carregando({ texto: 'Carregando extintores…' });
      try {
        const d = await api('/extintores', { params: filtro });
        ultimosItens = d.itens || [];
        if (!ultimosItens.length) {
          tabEl.innerHTML = '<div class="aviso-vazio">Nenhum extintor encontrado.</div>';
          pagEl.innerHTML = '';
          atualizarBarraEnvio();
          return;
        }
        tabEl.innerHTML = `
          <table>
            <thead>
              <tr>
                ${podeEnviar ? '<th style="width:32px"><input type="checkbox" id="ext-chk-todos" aria-label="Selecionar todos"></th>' : ''}
                <th>Código</th>
                <th>Cliente</th>
                <th>Tipo</th>
                <th>Local / endereço</th>
                <th>Status</th>
                <th>Vencimento / Próx.</th>
                <th>Envio</th>
                <th>Fotos</th>
                ${(podeEditar || podeExcluir) ? '<th>Ações</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${ultimosItens.map((l, i) => `
                <tr>
                  ${podeEnviar ? `<td><input type="checkbox" class="ext-chk" data-id="${l.id}"${selecionados.has(l.id) ? ' checked' : ''} aria-label="Selecionar ${esc(l.codigo)}"></td>` : ''}
                  <td><button type="button" class="link" data-acao="ver" data-i="${i}"><strong>${esc(l.codigo)}</strong></button></td>
                  <td>${esc(l.cliente)}</td>
                  <td>${esc(l.tipo)}${l.capacidade ? ` · ${esc(l.capacidade)}` : ''}</td>
                  <td>${esc(l.local || '—')}<div class="mudo" style="font-size:11px">${esc(l.endereco_texto || 'Sem endereço')}${l.endereco_proprio ? '' : ' (do cliente)'}</div></td>
                  <td>${badge('ext', l.status)}</td>
                  <td class="nowrap">${fmtData(l.data_vencimento || l.proxima_vistoria) || '—'}${l.proxima_vistoria && l.data_vencimento && l.proxima_vistoria !== l.data_vencimento ? `<div class="mudo" style="font-size:11px">Próx.: ${fmtData(l.proxima_vistoria)}</div>` : ''}</td>
                  <td>${Ex.estadoEnvioBadge(l)}</td>
                  <td class="num"><button type="button" class="link" data-acao="ver" data-i="${i}">${l.fotos}</button></td>
                  ${(podeEditar || podeExcluir) ? `<td><div class="acoes-linha">
                    ${podeEditar ? `<button type="button" class="btn btn-sm" data-acao="editar" data-i="${i}">Editar</button>` : ''}
                    ${podeExcluir ? `<button type="button" class="btn btn-sm btn-perigo" data-acao="excluir" data-i="${i}">Excluir</button>` : ''}
                  </div></td>` : ''}
                </tr>`).join('')}
            </tbody>
          </table>`;
        pagEl.innerHTML = Ex.paginacaoHTML(d);
        atualizarBarraEnvio();
      } catch (e) {
        tabEl.innerHTML = `<div class="aviso-vazio">${esc(e.message)}</div>`;
        pagEl.innerHTML = '';
      }
    }

    let timerBusca;
    cont.querySelector('#ext-q').addEventListener('input', (e) => {
      filtro.q = e.target.value.trim();
      filtro.page = 1;
      clearTimeout(timerBusca);
      timerBusca = setTimeout(carregar, 280);
    });
    ['ext-status', 'ext-tipo', 'ext-cli'].forEach((id, idx) => {
      const ch = ['status', 'tipo', 'cliente_id'][idx];
      cont.querySelector('#' + id).addEventListener('change', (e) => {
        filtro[ch] = e.target.value;
        filtro.page = 1;
        carregar();
      });
    });

    if (podeCadastrar) {
      cont.querySelector('#ext-novo').onclick = () => abrirForm(null);
    }

    if (podeEnviar) {
      cont.querySelector('#ext-verificar').onclick = async () => {
        const ids = [...selecionados];
        if (!ids.length) return;
        try {
          await api('/extintores/verificar', { method: 'PUT', body: { ids, verificado: true } });
          Ex.toast('Extintores marcados como verificados.');
          carregar();
        } catch (err) { Ex.toast(err.message, true); }
      };
      cont.querySelector('#ext-enviar-mot').onclick = () => {
        abrirModalEnvioMotorista(api, [...selecionados], async () => {
          selecionados.clear();
          await carregar();
        });
      };
    }

    cont.addEventListener('change', (e) => {
      if (e.target.id === 'ext-chk-todos') {
        ultimosItens.forEach((x) => {
          if (e.target.checked) selecionados.add(x.id);
          else selecionados.delete(x.id);
        });
        tabEl.querySelectorAll('.ext-chk').forEach((c) => { c.checked = e.target.checked; });
        atualizarBarraEnvio();
      } else if (e.target.classList.contains('ext-chk')) {
        const id = Number(e.target.dataset.id);
        if (e.target.checked) selecionados.add(id);
        else selecionados.delete(id);
        atualizarBarraEnvio();
      }
    });

    cont.addEventListener('click', async (e) => {
      const pg = e.target.closest('[data-pag]');
      if (pg && !pg.disabled) {
        filtro.page = Number(pg.dataset.pag);
        carregar();
        return;
      }
      const ac = e.target.closest('[data-acao]');
      if (!ac) return;
      const l = ultimosItens[Number(ac.dataset.i)];
      if (!l) return;
      if (ac.dataset.acao === 'ver') {
        Ex.verExtintor('gerente', l.id, { onAtualizado: carregar });
      } else if (ac.dataset.acao === 'editar') {
        abrirForm(l);
      } else if (ac.dataset.acao === 'excluir') {
        if (!(await Ex.confirmar(`Excluir o extintor ${l.codigo}? Todo o histórico dele (vistorias, manutenções e fotos) também será apagado. Isso não pode ser desfeito.`, { textoOk: 'Excluir', perigo: true }))) return;
        try {
          await api(`/extintores/${l.id}`, { method: 'DELETE' });
          selecionados.delete(l.id);
          salvou('Extintor excluído.', carregar);
        } catch (err) { Ex.toast(err.message, true); }
      }
    });

    await carregar();
    if (query.has('novo') && podeCadastrar) abrirForm(null);
  }

  /* ---------------------------------------------------------
     CLIENTES
  --------------------------------------------------------- */
  async function clientes(cont, { api, query }) {
    const podeEditar = Ex.temPermissao('editar_clientes');
    const podeExcluir = Ex.temPermissao('excluir_registros');
    let ultimaBusca = '';

    async function form(linha, recarregar) {
      const editar = !!linha;
      const ok = await Ex.formModal({
        titulo: editar ? 'Editar cliente' : 'Novo cliente', valores: linha || {}, largo: true,
        introHTML: '<h4 style="margin:0 0 8px">Dados do cliente</h4>',
        aoMontar: Ex.viaCep,
        campos: [
          { nome: 'nome', rotulo: 'Nome', obrig: true, max: 100, largura: 'cheio' },
          { nome: 'telefone', rotulo: 'Telefone', tipo: 'tel', max: 30, placeholder: '(11) 99999-9999' },
          { nome: 'email', rotulo: 'E-mail', tipo: 'email', max: 100 },
          ...Ex.camposEndereco(),
        ],
        salvar: (v) => api(editar ? `/clientes/${linha.id}` : '/clientes', { method: editar ? 'PUT' : 'POST', body: v }),
      });
      if (ok) salvou(`Cliente ${verbo(editar)}.`, recarregar);
    }

    async function carregarTodosParaExportar() {
      let todos = [];
      let pg = 1;
      let paginas = 1;
      do {
        const d = await api('/clientes', { params: { q: ultimaBusca, page: pg, limit: 100 } });
        todos = todos.concat(d.itens || []);
        paginas = d.paginas || 1;
        pg += 1;
      } while (pg <= paginas);
      return {
        cols: ['Nome', 'Telefone', 'E-mail', 'Endereço', 'Extintores', 'OS'],
        linhas: todos.map((c) => [c.nome, c.telefone || '', c.email || '', c.endereco_texto || '', c.extintores ?? 0, c.os ?? 0]),
      };
    }

    const lista = Ex.lista(cont, {
      filtros: [{ nome: 'q', tipo: 'busca', placeholder: 'Nome, cidade, telefone ou e-mail' }],
      botoes: [
        {
          texto: 'Exportar Excel',
          aoClicar: async () => {
            const { cols, linhas } = await carregarTodosParaExportar();
            Ex.exportarExcel(`clientes-${Ex.hoje()}.xls`, 'Cadastro de Clientes', cols, linhas);
          },
        },
        {
          texto: 'Exportar Word',
          aoClicar: async () => {
            const { cols, linhas } = await carregarTodosParaExportar();
            Ex.exportarWord(`clientes-${Ex.hoje()}.doc`, 'Cadastro de Clientes', `Total de registros: ${linhas.length}`, cols, linhas);
          },
        },
        ...(podeEditar ? [{ texto: '+ Novo cliente', classe: 'btn-primario', aoClicar: (c) => form(null, c.recarregar) }] : []),
      ],
      carregar: (p) => {
        ultimaBusca = p.q || '';
        return api('/clientes', { params: p });
      },
      colunas: [
        { t: 'Nome', f: (l, i) => `<button class="link" data-acao="ver" data-i="${i}"><strong>${esc(l.nome)}</strong></button>` },
        { t: 'Telefone', f: (l) => esc(l.telefone || '—') },
        { t: 'E-mail', f: (l) => esc(l.email || '—') },
        { t: 'Endereço fixo', f: (l) => esc(l.endereco_texto || '—') },
        { t: 'Extintores', classe: 'num', f: (l) => l.extintores },
      ],
      acoes: (podeEditar || podeExcluir)
        ? () => [
            ...(podeEditar ? [{ rotulo: 'Editar', acao: 'editar' }] : []),
            ...(podeExcluir ? [{ rotulo: 'Excluir', acao: 'excluir', classe: 'btn-perigo' }] : []),
          ]
        : undefined,
      aoAcao: async (acao, l, c) => {
        if (acao === 'ver') return Ex.verCliente('gerente', l.id);
        if (acao === 'editar') return form(l, c.recarregar);
        if (acao === 'excluir') {
          if (!(await Ex.confirmar(`Excluir o cliente "${l.nome}"? Os extintores dele (com histórico), as ordens de serviço e os comprovantes também serão apagados. Isso não pode ser desfeito.`, { textoOk: 'Excluir', perigo: true }))) return;
          try { await api(`/clientes/${l.id}`, { method: 'DELETE' }); salvou('Cliente excluído.', c.recarregar); }
          catch (e) { Ex.toast(e.message, true); }
        }
      },
    });
    if (query.has('novo') && podeEditar) form(null, lista.recarregar);
  }

  /* ---------------------------------------------------------
     RELATÓRIOS (Etapa 4: multi-mês, vencidos, seleção, A4, Excel, Word e envio)
  --------------------------------------------------------- */
  const RELATORIOS = [
    { v: 'vencimentos', t: 'Vencimentos de vistoria', meses: true, vencidos: true, periodo: true, futuro: true },
    { v: 'extintores', t: 'Extintores (situação)', meses: true, vencidos: true, periodo: false, status: true },
    { v: 'vistorias', t: 'Vistorias realizadas', periodo: true },
    { v: 'manutencoes', t: 'Manutenções e custos', periodo: true },
    { v: 'clientes', t: 'Resumo por cliente', periodo: false },
  ];

  async function relatorios(cont, { api }) {
    if (!Ex.temPermissao('ver_exportar_relatorios')) {
      cont.innerHTML = acessoNegadoHTML('Relatórios', 'Você não possui permissão para visualizar e exportar relatórios.');
      return;
    }

    const podeEnviar = Ex.temPermissao('enviar_motorista');
    const hoje = Ex.hoje();
    const anoBase = Number(hoje.slice(0, 4));
    const anosDisponiveis = Array.from({ length: 8 }, (_, idx) => anoBase - 2 + idx);
    let anoFiltro = anoBase;
    const mesesSelecionados = new Set();
    const linhasSelecionadas = new Set();

    cont.innerHTML = `
      <div class="titulo"><div><h2>Relatórios</h2><p class="sub">Escolha o ano, toque nos meses desejados, inclua vencidos, imprima em A4, exporte ou envie para o motorista.</p></div></div>
      <div class="box">
        <div class="toolbar">
          <select id="rel-tipo">${RELATORIOS.map((r) => `<option value="${r.v}">${esc(r.t)}</option>`).join('')}</select>
          <label class="mudo" data-per>De <input type="date" id="rel-de"></label>
          <label class="mudo" data-per>até <input type="date" id="rel-ate"></label>
          <select id="rel-status" style="display:none"><option value="">Todos os status</option>${Ex.opcoesDe('ext').map((o) => `<option value="${o.v}">${esc(o.t)}</option>`).join('')}</select>
          <label class="check" data-venc-wrap style="display:inline-flex;align-items:center;gap:6px;font-size:12px">
            <input type="checkbox" id="rel-incluir-vencidos" checked style="width:auto">
            <span>Incluir vencidos</span>
          </label>
          <button type="button" class="btn btn-primario" id="rel-gerar">Gerar</button>
          <span class="espaco"></span>
          <button type="button" class="btn" id="rel-csv" disabled>CSV</button>
          <button type="button" class="btn" id="rel-xls" disabled>Excel (.xls)</button>
          <button type="button" class="btn" id="rel-doc" disabled>Word (.doc)</button>
          <button type="button" class="btn btn-primario" id="rel-print" disabled>Imprimir A4</button>
        </div>
        <div class="ger-rel-meses" id="rel-meses-box">
          <div class="ger-rel-meses-topo">
            <strong>Filtrar por ano e meses (nenhum marcado = todos):</strong>
            <div class="acoes-linha">
              <label for="rel-ano" class="mudo" style="font-size:12px">Ano:</label>
              <select id="rel-ano" aria-label="Selecionar ano">
                ${anosDisponiveis.map((a) => `<option value="${a}"${a === anoFiltro ? ' selected' : ''}>${a}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-sm" id="rel-mes-todos">Todos os meses</button>
              <button type="button" class="btn btn-sm" id="rel-mes-limpar">Limpar</button>
            </div>
          </div>
          <div class="ger-rel-ano-mes-grid" id="rel-meses-chips"></div>
          <div class="mudo" id="rel-meses-resumo" style="font-size:11.5px;margin-top:6px"></div>
        </div>
      </div>
      <div class="box" id="rel-saida"><div class="aviso-vazio">Escolha as opções e clique em <strong>Gerar</strong>.</div></div>`;

    const $ = (id) => cont.querySelector('#' + id);
    let ultimo = null;
    let tipoAtual = null;

    function pintarChipsMeses() {
      const box = $('rel-meses-chips');
      const resumo = $('rel-meses-resumo');
      box.innerHTML = MESES_NOMES.map((nome, idx) => {
        const ym = `${anoFiltro}-${String(idx + 1).padStart(2, '0')}`;
        const ativo = mesesSelecionados.has(ym);
        return `
          <button type="button" class="ger-mes-chip${ativo ? ' ativo' : ''}" data-mes-chip="${esc(ym)}" aria-pressed="${ativo}">
            ${esc(nome.slice(0, 3))}
          </button>`;
      }).join('');
      if (resumo) {
        const lista = [...mesesSelecionados].sort();
        resumo.textContent = lista.length
          ? `${lista.length} mês(es) selecionado(s): ${lista.map((ym) => `${MESES_NOMES[Number(ym.slice(5, 7)) - 1].slice(0, 3)}/${ym.slice(0, 4)}`).join(', ')}`
          : 'Nenhum mês selecionado (exibindo pelo período/todos).';
      }
    }
    pintarChipsMeses();

    function ajustaCampos() {
      const r = RELATORIOS.find((x) => x.v === $('rel-tipo').value);
      cont.querySelectorAll('[data-per]').forEach((e) => { e.style.display = r.periodo ? '' : 'none'; });
      $('rel-status').style.display = r.status ? '' : 'none';
      cont.querySelector('[data-venc-wrap]').style.display = r.vencidos ? 'inline-flex' : 'none';
      $('rel-meses-box').style.display = r.meses ? '' : 'none';
      $('rel-de').value = r.futuro ? Ex.hoje() : Ex.somaDias(-30);
      $('rel-ate').value = r.futuro ? Ex.somaDias(30) : Ex.hoje();
    }
    $('rel-tipo').addEventListener('change', ajustaCampos);
    ajustaCampos();

    $('rel-ano').addEventListener('change', (e) => {
      anoFiltro = Number(e.target.value) || anoBase;
      pintarChipsMeses();
    });
    $('rel-meses-chips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mes-chip]');
      if (!b) return;
      const ym = b.dataset.mesChip;
      if (mesesSelecionados.has(ym)) mesesSelecionados.delete(ym);
      else mesesSelecionados.add(ym);
      pintarChipsMeses();
    });
    $('rel-mes-todos').addEventListener('click', () => {
      for (let m = 1; m <= 12; m += 1) {
        mesesSelecionados.add(`${anoFiltro}-${String(m).padStart(2, '0')}`);
      }
      pintarChipsMeses();
    });
    $('rel-mes-limpar').addEventListener('click', () => {
      mesesSelecionados.clear();
      pintarChipsMeses();
    });

    function obterDadosExportacao() {
      if (!ultimo) return null;
      if (Array.isArray(ultimo.itens) && linhasSelecionadas.size > 0) {
        const indices = [];
        ultimo.itens.forEach((it, idx) => {
          if (linhasSelecionadas.has(it.id)) indices.push(idx);
        });
        if (indices.length) {
          return {
            colunas: ultimo.colunas,
            linhas: indices.map((idx) => ultimo.linhas[idx]),
            sufixo: ` (${indices.length} selecionado(s))`,
          };
        }
      }
      return { colunas: ultimo.colunas, linhas: ultimo.linhas, sufixo: '' };
    }

    function atualizarBarraAcoesRel() {
      const info = cont.querySelector('#rel-sel-info');
      const btnVer = cont.querySelector('#rel-verificar');
      const btnEnv = cont.querySelector('#rel-enviar-mot');
      const chkTodos = cont.querySelector('#rel-chk-todos');
      const itens = Array.isArray(ultimo && ultimo.itens) ? ultimo.itens : [];
      const n = itens.filter((it) => linhasSelecionadas.has(it.id)).length;
      if (info) info.textContent = n ? `${n} selecionado${n === 1 ? '' : 's'} (exportação e envio usarão os selecionados)` : 'Marque itens para verificar, enviar ou exportar apenas os selecionados.';
      if (btnVer) btnVer.disabled = n === 0;
      if (btnEnv) btnEnv.disabled = n === 0;
      if (chkTodos && itens.length) {
        chkTodos.checked = n === itens.length;
        chkTodos.indeterminate = n > 0 && n < itens.length;
      }
    }

    function renderSaida() {
      const saida = $('rel-saida');
      if (!ultimo) return;
      const itens = Array.isArray(ultimo.itens) ? ultimo.itens : null;

      if (!itens) {
        saida.innerHTML = `<div class="boxTitulo">${esc(ultimo.titulo)}</div>
          <div class="rel-resumo">${ultimo.resumo.map((x) => `<div>${esc(x.rotulo)}<strong>${esc(x.valor)}</strong></div>`).join('')}</div>
          ${Ex.tabelaSimples(ultimo.colunas, ultimo.linhas.map((l) => l.map((c) => esc(c))), 'Nenhum registro no período.')}`;
        return;
      }

      saida.innerHTML = `
        <div class="boxTitulo">${esc(ultimo.titulo)}</div>
        <div class="rel-resumo">${ultimo.resumo.map((x) => `<div>${esc(x.rotulo)}<strong>${esc(x.valor)}</strong></div>`).join('')}</div>
        <div class="ger-envio-barra" style="margin-bottom:10px">
          <span id="rel-sel-info"></span>
          <span class="espaco"></span>
          ${podeEnviar ? `
            <button type="button" class="btn btn-sm" id="rel-verificar" disabled>Marcar verificado</button>
            <button type="button" class="btn btn-sm btn-verde" id="rel-enviar-mot" disabled>Enviar para motorista</button>` : ''}
        </div>
        ${itens.length ? `
          <div class="tabela-scroll">
            <table>
              <thead>
                <tr>
                  <th style="width:32px"><input type="checkbox" id="rel-chk-todos" aria-label="Selecionar todos"></th>
                  ${ultimo.colunas.map((c) => `<th>${esc(c)}</th>`).join('')}
                  <th>Envio ao motorista</th>
                </tr>
              </thead>
              <tbody>
                ${itens.map((it, idx) => `
                  <tr>
                    <td><input type="checkbox" class="rel-chk" data-id="${it.id}"${linhasSelecionadas.has(it.id) ? ' checked' : ''} aria-label="Selecionar ${esc(it.codigo)}"></td>
                    ${ultimo.linhas[idx].map((cel, cIdx) => `<td>${cIdx === 0 || (tipoAtual === 'vencimentos' && cIdx === 2) ? `<button type="button" class="link" data-rel-ver="${it.id}"><strong>${esc(cel)}</strong></button>` : esc(cel)}</td>`).join('')}
                    <td>${Ex.estadoEnvioBadge(it)}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : '<div class="aviso-vazio">Nenhum registro encontrado para os filtros aplicados.</div>'}`;

      atualizarBarraAcoesRel();
    }

    async function gerar() {
      const r = RELATORIOS.find((x) => x.v === $('rel-tipo').value);
      const saida = $('rel-saida');
      saida.innerHTML = Ex.carregando({ tamanho: 'md', texto: 'Gerando relatório…' });
      try {
        const d = await api('/relatorios/' + r.v, {
          params: {
            de: r.periodo && !mesesSelecionados.size ? $('rel-de').value : '',
            ate: r.periodo && !mesesSelecionados.size ? $('rel-ate').value : '',
            status: r.status ? $('rel-status').value : '',
            meses: r.meses && mesesSelecionados.size ? [...mesesSelecionados].sort().join(',') : '',
            incluir_vencidos: r.vencidos ? ($('rel-incluir-vencidos').checked ? '1' : '0') : '',
          },
        });
        ultimo = d;
        tipoAtual = r.v;
        const idsAtuais = new Set((d.itens || []).map((x) => x.id));
        [...linhasSelecionadas].forEach((id) => { if (!idsAtuais.has(id)) linhasSelecionadas.delete(id); });
        renderSaida();
        $('rel-csv').disabled = $('rel-xls').disabled = $('rel-doc').disabled = $('rel-print').disabled = false;
      } catch (e) {
        saida.innerHTML = `<div class="aviso-vazio">${esc(e.message)}</div>`;
        ultimo = null;
      }
    }

    $('rel-gerar').addEventListener('click', gerar);
    $('rel-csv').addEventListener('click', () => {
      const exp = obterDadosExportacao();
      if (exp) Ex.csv(`relatorio-${tipoAtual}-${Ex.hoje()}.csv`, exp.colunas, exp.linhas);
    });
    $('rel-xls').addEventListener('click', () => {
      const exp = obterDadosExportacao();
      if (exp) Ex.exportarExcel(`relatorio-${tipoAtual}-${Ex.hoje()}.xls`, ultimo.titulo + exp.sufixo, exp.colunas, exp.linhas);
    });
    $('rel-doc').addEventListener('click', () => {
      const exp = obterDadosExportacao();
      if (exp) {
        const sub = ultimo.resumo.map((x) => `<strong>${esc(x.rotulo)}:</strong> ${esc(x.valor)}`).join(' &nbsp;·&nbsp; ') + esc(exp.sufixo);
        Ex.exportarWord(`relatorio-${tipoAtual}-${Ex.hoje()}.doc`, ultimo.titulo, sub, exp.colunas, exp.linhas);
      }
    });
    $('rel-print').addEventListener('click', () => {
      const exp = obterDadosExportacao();
      if (!exp) return;
      const corpo = `
        <div class="a4-resumo">${ultimo.resumo.map((x) => `<span><strong>${esc(x.rotulo)}:</strong> ${esc(x.valor)}</span>`).join('')}${exp.sufixo ? `<span><strong>Seleção:</strong> ${exp.linhas.length} item(ns)</span>` : ''}</div>
        ${Ex.tabelaSimples(exp.colunas, exp.linhas.map((l) => l.map((c) => esc(c))))}`;
      Ex.imprimirA4(ultimo.titulo, ultimo.empresa_nome || 'Extinsul Extintores Ltda.', corpo);
    });

    $('rel-saida').addEventListener('change', (e) => {
      if (e.target.id === 'rel-chk-todos') {
        const itens = (ultimo && ultimo.itens) || [];
        itens.forEach((it) => {
          if (e.target.checked) linhasSelecionadas.add(it.id);
          else linhasSelecionadas.delete(it.id);
        });
        $('rel-saida').querySelectorAll('.rel-chk').forEach((c) => { c.checked = e.target.checked; });
        atualizarBarraAcoesRel();
      } else if (e.target.classList.contains('rel-chk')) {
        const id = Number(e.target.dataset.id);
        if (e.target.checked) linhasSelecionadas.add(id);
        else linhasSelecionadas.delete(id);
        atualizarBarraAcoesRel();
      }
    });

    $('rel-saida').addEventListener('click', async (e) => {
      const ver = e.target.closest('[data-rel-ver]');
      if (ver) {
        Ex.verExtintor('gerente', Number(ver.dataset.relVer), { onAtualizado: gerar });
        return;
      }
      if (e.target.id === 'rel-verificar') {
        const ids = [...linhasSelecionadas];
        if (!ids.length) return;
        try {
          await api('/extintores/verificar', { method: 'PUT', body: { ids, verificado: true } });
          Ex.toast('Extintores marcados como verificados.');
          await gerar();
        } catch (err) { Ex.toast(err.message, true); }
        return;
      }
      if (e.target.id === 'rel-enviar-mot') {
        const ids = [...linhasSelecionadas];
        abrirModalEnvioMotorista(api, ids, async () => {
          linhasSelecionadas.clear();
          await gerar();
        });
      }
    });

    await gerar();
  }

  /* ---------------------------------------------------------
     FUNCIONÁRIOS (Etapa 2: código/apelido, disponibilidade motorista, Master e permissões)
  --------------------------------------------------------- */
  async function funcionarios(cont, { api, sessao }) {
    const ehMaster = Ex.ehMaster();
    const podeEditarFunc = ehMaster || Ex.temPermissao('editar_funcionarios');
    const podeExcluir = Ex.temPermissao('excluir_registros');

    if (!podeEditarFunc) {
      cont.innerHTML = acessoNegadoHTML('Funcionários', 'Você não possui permissão para visualizar ou gerenciar funcionários.');
      return;
    }

    const meuId = sessao.id;

    async function form(linha, recarregar) {
      const editar = !!linha;
      const permIniciais = { ...(linha && linha.permissoes ? linha.permissoes : {}) };
      let masterInicial = Boolean(linha && linha.gerente_master);

      const ok = await Ex.formModal({
        titulo: editar ? `Editar ${linha.nome}` : 'Novo funcionário',
        largo: true,
        valores: linha
          ? {
              ...linha,
              ativo: !!linha.ativo,
              codigo_apelido: linha.codigo_apelido || '',
              disponivel: linha.disponivel === false ? '0' : '1',
            }
          : { ativo: true, disponivel: '1' },
        campos: [
          { nome: 'nome', rotulo: 'Nome', obrig: true, max: 100 },
          { nome: 'codigo_apelido', rotulo: 'Código ou apelido', max: 30, maiusculas: true, placeholder: 'Ex.: OP-01 ou JOÃO' },
          { nome: 'perfil', rotulo: 'Perfil de acesso', tipo: 'select', obrig: true, opcoes: Ex.opcoesDe('perfil') },
          { nome: 'pin', rotulo: editar ? 'Novo PIN' : 'PIN de acesso', tipo: 'password', obrig: !editar, inputmode: 'numeric', max: 8, ajuda: editar ? 'Deixe em branco para manter o PIN atual.' : '4 a 8 números. Cada pessoa precisa de um PIN diferente.' },
          { nome: 'disponivel', rotulo: 'Disponibilidade (motorista)', tipo: 'select', opcoes: [{ v: '1', t: 'Disponível' }, { v: '0', t: 'Indisponível' }] },
          ...(editar ? [{ nome: 'ativo', rotulo: 'Acesso ativo', tipo: 'checkbox', largura: 'cheio' }] : []),
          { tipo: 'bloco', id: 'func-perm-bloco', html: '' },
        ],
        aoMontar: (formEl) => {
          if (editar) {
            const caixa = document.createElement('div');
            caixa.className = 'cheio';
            caixa.innerHTML = '<label>PIN atual</label><div><strong class="pin-atual" style="letter-spacing:3px;font-size:16px">••••</strong> &nbsp; <button type="button" class="btn btn-sm">Mostrar</button></div>';
            formEl.elements.pin.closest('div').before(caixa);
            const val = caixa.querySelector('.pin-atual'), btn = caixa.querySelector('button');
            let visivel = false, pin;
            btn.onclick = async () => {
              if (visivel) { val.textContent = '••••'; btn.textContent = 'Mostrar'; visivel = false; return; }
              try {
                if (pin === undefined) pin = (await api(`/funcionarios/${linha.id}/pin`)).pin;
                val.textContent = pin || 'Não registrado ainda'; val.style.letterSpacing = pin ? '3px' : '0'; btn.textContent = 'Ocultar'; visivel = true;
                if (!pin) Ex.toast('O PIN aparece depois que a pessoa entrar no sistema ou se você definir um novo PIN.');
              } catch (e) { Ex.toast(e.message, true); }
            };
          }

          const selPerfil = formEl.elements.perfil;
          const wrapDisp = formEl.elements.disponivel.closest('div');
          const permBloco = formEl.querySelector('#func-perm-bloco');

          function renderPermissoes() {
            const p = selPerfil.value;
            wrapDisp.style.display = p === 'motorista' ? '' : 'none';
            if (p !== 'gerente') {
              permBloco.innerHTML = '';
              return;
            }
            if (!ehMaster) {
              permBloco.innerHTML = `
                <div class="form-secao">
                  <h4>Permissões do Gerente</h4>
                  <p class="ajuda">Somente o <strong>Gerente Master</strong> pode definir ou alterar permissões e status Master.</p>
                </div>`;
              return;
            }
            permBloco.innerHTML = `
              <div class="form-secao">
                <h4>Permissões de acesso (Gerente Master)</h4>
                <p class="ajuda">Ligue ou desligue cada módulo ou ação livremente.</p>
              </div>
              <div class="ger-perm-grid">
                <label class="ger-perm-item ger-perm-master">
                  <input type="checkbox" id="perm-master-chk"${masterInicial ? ' checked' : ''}>
                  <span><strong>Gerente Master</strong> (acesso total e gerencia permissões)</span>
                </label>
                ${Ex.PERMISSOES_LISTA.map((pm) => {
                  const marcado = masterInicial || permIniciais[pm.chave] === true;
                  return `<label class="ger-perm-item">
                    <input type="checkbox" data-perm-chave="${pm.chave}"${marcado ? ' checked' : ''}${masterInicial ? ' disabled' : ''}>
                    <span>${esc(pm.rotulo)}</span>
                  </label>`;
                }).join('')}
              </div>`;

            const chkMaster = permBloco.querySelector('#perm-master-chk');
            chkMaster.onchange = () => {
              masterInicial = chkMaster.checked;
              permBloco.querySelectorAll('[data-perm-chave]').forEach((c) => {
                if (masterInicial) {
                  c.checked = true;
                  c.disabled = true;
                } else {
                  c.disabled = false;
                  c.checked = permIniciais[c.dataset.permChave] === true;
                }
              });
            };
            permBloco.querySelectorAll('[data-perm-chave]').forEach((c) => {
              c.onchange = () => { permIniciais[c.dataset.permChave] = c.checked; };
            });
          }

          selPerfil.addEventListener('change', renderPermissoes);
          renderPermissoes();
        },
        salvar: async (v) => {
          const body = {
            nome: v.nome,
            perfil: v.perfil,
            codigo_apelido: v.codigo_apelido || null,
            ...(v.pin ? { pin: v.pin } : {}),
            ...(editar ? { ativo: v.ativo } : {}),
            ...(v.perfil === 'motorista' ? { disponivel: v.disponivel === '1' } : {}),
          };
          if (ehMaster && v.perfil === 'gerente') {
            body.gerente_master = masterInicial;
            const perms = {};
            Ex.PERMISSOES_LISTA.forEach((pm) => {
              perms[pm.chave] = masterInicial ? true : Boolean(permIniciais[pm.chave]);
            });
            body.permissoes = perms;
          }
          await api(editar ? `/funcionarios/${linha.id}` : '/funcionarios', { method: editar ? 'PUT' : 'POST', body });
          if (editar && linha.id === meuId) {
            const eu = await Ex.api('/eu').catch(() => null);
            if (eu && eu.usuario) {
              const lembrar = Boolean(localStorage.getItem('extinsul_sessao'));
              Ex.salvarSessao({ ...Ex.sessao(), ...eu.usuario }, lembrar);
              if (Ex.aplicarVisibilidadeMenu) Ex.aplicarVisibilidadeMenu();
              window.dispatchEvent(new CustomEvent('ex:sessao-atualizada', { detail: eu.usuario }));
            }
          }
        },
      });
      if (ok) salvou(`Funcionário ${verbo(editar)}.`, recarregar);
    }

    Ex.lista(cont, {
      filtros: [{ nome: 'q', tipo: 'busca', placeholder: 'Nome ou código/apelido' }],
      botoes: [{ texto: '+ Novo funcionário', aoClicar: (c) => form(null, c.recarregar) }],
      carregar: (p) => api('/funcionarios', { params: p }),
      colunas: [
        { t: 'Nome', f: (l) => `<strong>${esc(l.nome)}</strong>${l.id === meuId ? ' <span class="mudo">(você)</span>' : ''}${l.gerente_master ? ' <span class="status azulStatus">Master</span>' : ''}` },
        { t: 'Código / Apelido', f: (l) => esc(l.codigo_apelido || '—') },
        { t: 'Perfil', f: (l) => badge('perfil', l.perfil) },
        { t: 'Disponibilidade', f: (l) => (l.perfil === 'motorista' ? (l.disponivel ? '<span class="status verde">Disponível</span>' : '<span class="status amarelo">Indisponível</span>') : '—') },
        { t: 'Situação', f: (l) => badge('ativo', l.ativo ? 1 : 0) },
      ],
      acoes: (l) => [
        { rotulo: 'Editar', acao: 'editar' },
        ...(l.id !== meuId && podeExcluir ? [{ rotulo: 'Excluir', acao: 'excluir', classe: 'btn-perigo' }] : []),
      ],
      aoAcao: async (acao, l, c) => {
        if (acao === 'editar') return form(l, c.recarregar);
        if (acao === 'excluir') {
          if (!(await Ex.confirmar(`Excluir ${l.nome}? Quem tem histórico no sistema é apenas desativado.`, { textoOk: 'Excluir', perigo: true }))) return;
          try {
            const r = await api(`/funcionarios/${l.id}`, { method: 'DELETE' });
            salvou(r.inativado ? 'O funcionário possui histórico e foi desativado.' : 'Funcionário excluído.', c.recarregar);
          } catch (e) { Ex.toast(e.message, true); }
        }
      },
    });
  }

  /* ---------------------------------------------------------
     VEÍCULOS (mantido intacto)
  --------------------------------------------------------- */
  async function veiculos(cont, { api }) {
    const op = await api('/opcoes');
    const podeExcluir = Ex.temPermissao('excluir_registros');
    async function form(linha, recarregar) {
      const editar = !!linha;
      const ok = await Ex.formModal({
        titulo: editar ? `Editar ${linha.placa}` : 'Novo veículo', valores: linha || { status: 'disponivel', km_atual: 0 },
        campos: [
          { nome: 'placa', rotulo: 'Placa', obrig: true, max: 8, maiusculas: true, placeholder: 'ABC-1D23' },
          { nome: 'modelo', rotulo: 'Modelo', obrig: true, max: 60 },
          { nome: 'ano', rotulo: 'Ano', tipo: 'number', min: 1980, max: 2100 },
          { nome: 'km_atual', rotulo: 'Quilometragem atual', tipo: 'number', min: 0 },
          { nome: 'status', rotulo: 'Situação', tipo: 'select', obrig: true, opcoes: Ex.opcoesDe('veic') },
          { nome: 'motorista_id', rotulo: 'Motorista responsável', tipo: 'select', opcoes: op.motoristas.map((m) => ({ v: m.id, t: m.nome })) },
        ],
        salvar: (v) => api(editar ? `/veiculos/${linha.id}` : '/veiculos', { method: editar ? 'PUT' : 'POST', body: v }),
      });
      if (ok) salvou(`Veículo ${verbo(editar)}.`, recarregar);
    }
    Ex.lista(cont, {
      filtros: [{ nome: 'q', tipo: 'busca', placeholder: 'Placa ou modelo' }],
      botoes: [{ texto: '+ Novo veículo', aoClicar: (c) => form(null, c.recarregar) }],
      carregar: (p) => api('/veiculos', { params: p }),
      colunas: [
        { t: 'Placa', f: (l) => `<strong>${esc(l.placa)}</strong>` },
        { t: 'Modelo', f: (l) => esc(l.modelo) },
        { t: 'Ano', f: (l) => l.ano || '—' },
        { t: 'Km', classe: 'num', f: (l) => Number(l.km_atual).toLocaleString('pt-BR') },
        { t: 'Situação', f: (l) => badge('veic', l.status) },
        { t: 'Motorista', f: (l) => esc(l.motorista || '—') },
      ],
      acoes: () => [{ rotulo: 'Editar', acao: 'editar' }, ...(podeExcluir ? [{ rotulo: 'Excluir', acao: 'excluir', classe: 'btn-perigo' }] : [])],
      aoAcao: async (acao, l, c) => {
        if (acao === 'editar') return form(l, c.recarregar);
        if (acao === 'excluir') {
          if (!(await Ex.confirmar(`Excluir o veículo ${l.placa}?`, { textoOk: 'Excluir', perigo: true }))) return;
          try { await api(`/veiculos/${l.id}`, { method: 'DELETE' }); salvou('Veículo excluído.', c.recarregar); }
          catch (e) { Ex.toast(e.message, true); }
        }
      },
    });
  }

  /* ---------------------------------------------------------
     CONFIGURAÇÕES (Empresa, PIN, Peças e Envio Mensal por E-mail)
  --------------------------------------------------------- */
  async function config(cont, { api }) {
    const [cfg, prefPecas] = await Promise.all([
      api('/config'),
      api('/pecas/preferencia').catch(() => ({ recebe_alertas: false })),
    ]);
    const ehMaster = Ex.ehMaster();
    const podeConfigEmail = Ex.temPermissao('configurar_email');

    cont.innerHTML = `
      <div class="titulo"><div><h2>Configurações</h2><p class="sub">Dados da empresa, regras de vistoria, e-mail mensal e segurança da sua conta.</p></div></div>
      <div class="grade-2">
        <div class="box"><div class="boxTitulo">Empresa e regras</div>
          <form id="f-cfg" class="form-grid">
            <div class="cheio"><label>Nome da empresa *</label><input name="empresa_nome" required maxlength="100" value="${esc(cfg.empresa_nome)}"></div>
            <div><label>Telefone</label><input name="empresa_telefone" maxlength="30" value="${esc(cfg.empresa_telefone)}"></div>
            <div><label>E-mail</label><input name="empresa_email" type="email" maxlength="100" value="${esc(cfg.empresa_email)}"></div>
            <div><label>Alertar vencimentos (dias) *</label><input name="dias_alerta" type="number" min="1" max="60" required value="${esc(cfg.dias_alerta)}">
              <div class="ajuda">Janela usada em “Próximas vistorias” e “Vencimentos”.</div></div>
            <div><label>Intervalo entre vistorias (dias) *</label><input name="intervalo_vistoria_dias" type="number" min="30" max="730" required value="${esc(cfg.intervalo_vistoria_dias)}">
              <div class="ajuda">Define a próxima vistoria após uma conforme ou manutenção.</div></div>
            <div class="cheio"><div class="form-erro" style="display:none"></div><button class="btn btn-primario" type="submit">Salvar configurações</button></div>
          </form></div>
        <div class="box"><div class="boxTitulo">Alterar meu PIN</div>
          <form id="f-pin" class="form-grid">
            <div class="cheio"><label>PIN atual *</label><input name="atual" type="password" inputmode="numeric" maxlength="8" required autocomplete="off"></div>
            <div><label>Novo PIN *</label><input name="novo" type="password" inputmode="numeric" maxlength="8" required autocomplete="off"></div>
            <div><label>Confirmar novo PIN *</label><input name="confirma" type="password" inputmode="numeric" maxlength="8" required autocomplete="off"></div>
            <div class="cheio"><div class="ajuda">4 a 8 números. O PIN é o que identifica você no login — não pode repetir o de outra pessoa.</div>
              <div class="form-erro" style="display:none"></div><button class="btn btn-primario" type="submit">Alterar PIN</button></div>
          </form></div>
      </div>

      ${podeConfigEmail ? `
        <div class="box" style="margin-top:10px">
          <div class="boxTitulo">Envio mensal por e-mail (extintores vencidos e próximos do vencimento)</div>
          <div class="pec-alerta-bloqueado" style="margin-bottom:12px">
            <strong>Atenção — Serviço externo pendente:</strong> o e-mail de destino é salvo no banco, mas o disparo automático mensal ainda exige configurar um provedor SMTP/API de e-mail e um agendador externo no servidor.
          </div>
          <form id="f-email-mensal" class="form-grid">
            <div class="cheio">
              <label for="cfg-email-mensal">E-mail destinatário do relatório mensal</label>
              <input id="cfg-email-mensal" name="email_mensal_destinatario" type="email" maxlength="120" placeholder="gerencia@extinsul.com.br" value="${esc(cfg.email_mensal_destinatario || '')}">
              <div class="ajuda">Receberá a lista de extintores vencidos e próximos do vencimento junto com o link de acesso ao sistema.</div>
            </div>
            <div class="cheio acoes-linha">
              <div class="form-erro" style="display:none;width:100%"></div>
              <button class="btn btn-primario" type="submit">Salvar e-mail mensal</button>
              <button class="btn" type="button" id="btn-previa-email">Visualizar prévia do e-mail mensal</button>
            </div>
          </form>
        </div>` : ''}

      <div class="box" style="margin-top:10px">
        <div class="boxTitulo">Alertas e acesso ao módulo Peças</div>
        ${ehMaster
          ? `<form id="f-pecas-pref" class="form-grid">
              <div class="cheio">
                <label class="check" style="margin:0;cursor:pointer">
                  <input type="checkbox" id="cfg-recebe-alertas" name="recebe_alertas"${prefPecas && prefPecas.recebe_alertas ? ' checked' : ''}>
                  <span>Receber alertas de peças</span>
                </label>
                <div class="ajuda">Ative ou desative o acesso da sua conta ao módulo Peças e seus alertas no sininho.</div>
              </div>
              <div class="cheio">
                <div class="form-erro" style="display:none"></div>
                <button class="btn btn-primario" type="submit">Salvar preferência de alertas</button>
              </div>
            </form>`
          : `<p class="mudo" style="font-size:12.5px">Módulo Peças: <strong>${Ex.temPermissao('mod_pecas') ? 'Ativado' : 'Desativado'}</strong>. Somente o Gerente Master pode alterar permissões de acesso na aba Funcionários.</p>`}
      </div>`;

    function envio(form, fn, ok) {
      const erro = form.querySelector('.form-erro');
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); erro.style.display = 'none';
        const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
        try { await fn(Object.fromEntries(new FormData(form))); Ex.toast(ok); form.querySelectorAll('[type=password]').forEach((i) => { i.value = ''; }); }
        catch (err) { erro.textContent = err.message; erro.style.display = 'block'; }
        btn.disabled = false;
      });
    }

    envio(cont.querySelector('#f-cfg'), async (v) => {
      await api('/config', { method: 'PUT', body: v });
      if (v.empresa_nome && Ex.atualizarNomeEmpresa) {
        Ex.atualizarNomeEmpresa(v.empresa_nome);
      }
    }, 'Configurações salvas.');
    envio(cont.querySelector('#f-pin'), async (v) => {
      if (v.novo !== v.confirma) throw new Error('A confirmação não confere com o novo PIN.');
      await Ex.api('/eu/pin', { method: 'PUT', body: { atual: v.atual, novo: v.novo } });
    }, 'PIN alterado com sucesso.');

    const formEmail = cont.querySelector('#f-email-mensal');
    if (formEmail) {
      envio(formEmail, (v) => api('/config', { method: 'PUT', body: { email_mensal_destinatario: v.email_mensal_destinatario } }), 'E-mail mensal salvo.');
      cont.querySelector('#btn-previa-email').onclick = async () => {
        try {
          const p = await api('/email-mensal/previa');
          const corpo = `
            <div class="pec-alerta-bloqueado" style="margin-bottom:10px">${esc(p.aviso_servico_externo)}</div>
            <div class="detalhe-grid">
              <div><span>Destinatário</span>${esc(p.email_mensal_destinatario || 'Não definido')}</div>
              <div><span>Empresa</span>${esc(p.empresa_nome)}</div>
              <div style="grid-column:1/-1"><span>Link de login incluído no e-mail</span>${esc(p.login_url)}</div>
            </div>
            <div class="rel-resumo">
              <div>Total na lista<strong>${p.resumo.total}</strong></div>
              <div>Vencidos<strong>${p.resumo.vencidos}</strong></div>
              <div>Este mês<strong>${p.resumo.este_mes}</strong></div>
              <div>Próximo mês<strong>${p.resumo.proximo_mes}</strong></div>
            </div>
            ${Ex.tabelaSimples(
              ['Código', 'Cliente', 'Tipo', 'Vencimento', 'Status'],
              p.itens.map((x) => [esc(x.codigo), esc(x.cliente), esc(x.tipo), fmtData(x.data_vencimento || x.proxima_vistoria) || '—', Ex.badge('ext', x.status)]),
              'Nenhum extintor vencido ou vencendo neste/próximo mês.'
            )}`;
          Ex.modal({ titulo: 'Prévia do e-mail mensal', corpo, largo: true, botoes: [{ texto: 'Fechar', aoClicar: (m) => m.fechar() }] });
        } catch (err) { Ex.toast(err.message, true); }
      };
    }

    const formPecas = cont.querySelector('#f-pecas-pref');
    if (formPecas) {
      envio(formPecas, async () => {
        const ativo = cont.querySelector('#cfg-recebe-alertas').checked;
        const resp = await api('/pecas/preferencia', { method: 'PUT', body: { recebe_alertas: ativo } });
        const lembrar = Boolean(localStorage.getItem('extinsul_sessao'));
        const cur = Ex.sessao();
        if (cur && cur.permissoes) {
          Ex.salvarSessao({ ...cur, permissoes: { ...cur.permissoes, mod_pecas: Boolean(resp.recebe_alertas) } }, lembrar);
        }
        if (Ex.aplicarVisibilidadeMenu) Ex.aplicarVisibilidadeMenu();
        if (window.ExGerentePecas) window.ExGerentePecas.atualizarPreferencia(Boolean(resp.recebe_alertas));
      }, 'Preferência de alertas de peças atualizada.');
    }
  }

  // Módulos externos (reservas.js e pecas.js carregados antes deste arquivo).
  const reservas = window.ExReservas ? window.ExReservas.pagina : undefined;
  const pecas = window.ExGerentePecas ? window.ExGerentePecas.pagina : undefined;
  Ex.app({ perfil: 'gerente', paginas: { inicio, extintores, clientes, calendario, relatorios, funcionarios, veiculos, ...(reservas ? { reservas } : {}), ...(pecas ? { pecas } : {}), config } });
  if (window.ExGerentePecas) window.ExGerentePecas.iniciar(Ex.apiDe('gerente'));
})();

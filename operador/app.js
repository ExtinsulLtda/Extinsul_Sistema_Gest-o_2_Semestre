/* ==========================================================
   Painel do OPERADOR - todas as abas
   Menu: Início · Vistorias · Manutenções · Extintores ·
         Clientes · Fotos · Peças
   ========================================================== */
(function () {
  'use strict';
  const { esc, fmtData, badge } = Ex;
  const api = Ex.apiDe('operador');

  const ICONES = {
    extintor: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/><circle cx="12" cy="12" r="9"/></svg>',
    vistoria: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l3 3 5-5"/><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
    manutencao: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
    cliente: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    foto: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
    pecas: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };

  function prazoBadge(situacao) {
    if (situacao === 'vencida') {
      return '<span class="op-ind op-ind-vermelho"><span class="op-ind-ponto" aria-hidden="true"></span>Vistoria vencida</span>';
    }
    if (situacao === 'proximo') {
      return '<span class="op-ind op-ind-amarelo"><span class="op-ind-ponto" aria-hidden="true"></span>Vencimento próximo</span>';
    }
    if (situacao === 'inativo') {
      return '<span class="op-ind op-ind-cinza">Inativo</span>';
    }
    return '<span class="op-ind op-ind-verde"><span class="op-ind-ponto" aria-hidden="true"></span>Dentro do prazo</span>';
  }

  function fmtMes(ym) {
    const m = /^(\d{4})-(\d{2})$/.exec(ym || '');
    if (!m) return 'Sem data definida';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    const nome = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return nome.charAt(0).toUpperCase() + nome.slice(1);
  }

  /* ---------- formulário de vistoria reutilizado ---------- */
  async function formVistoria({ codigo = '', resultado = '' } = {}) {
    return Ex.formModal({
      titulo: 'Registrar vistoria', textoSalvar: 'Registrar', valores: { codigo, resultado },
      campos: [
        { nome: 'codigo', rotulo: 'Código do extintor', obrig: true, max: 20, maiusculas: true, placeholder: 'EXT-001', largura: 'cheio' },
        { nome: 'resultado', rotulo: 'Resultado', tipo: 'select', obrig: true, opcoes: Ex.opcoesDe('vist'), largura: 'cheio' },
        { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 300, largura: 'cheio', ajuda: 'Obrigatória quando o resultado for “Não conforme”.' },
      ],
      aoMontar: (form) => Ex.autocompleteExtintor('operador', form.elements.codigo),
      salvar: (v) => api('/vistorias', { method: 'POST', body: v }),
    });
  }

  /* ---------------------------------------------------------
     INÍCIO
  --------------------------------------------------------- */
  async function inicio(cont, { sessao }) {
    const d = await api('/dashboard');
    const nomeUsuario = d.usuario_nome || (sessao && sessao.nome) || 'Operador';
    const listaVenc = d.extintores_vencimentos || d.extintores || [];

    cont.innerHTML = `
      <section class="op-boas-vindas" aria-label="Boas-vindas ao painel do operador">
        <h2>Olá, ${esc(nomeUsuario)}!</h2>
        <p class="op-perfil-rotulo">Perfil: Operador</p>
      </section>

      <section class="op-acoes-secao" aria-label="Ações principais">
        <div class="op-acoes-grid">
          <button type="button" class="op-bloco op-bloco-verde op-bloco-destaque" data-ir="extintores?novo">
            <span class="op-bloco-ico">${ICONES.extintor}</span>
            <span class="op-bloco-txt">
              <strong>Adicionar Extintor</strong>
              <span>Cadastrar novo extintor com foto e endereço</span>
            </span>
          </button>

          <button type="button" class="op-bloco op-bloco-azul" data-ir="vistorias">
            <span class="op-bloco-ico">${ICONES.vistoria}</span>
            <span class="op-bloco-txt">
              <strong>Vistorias</strong>
              <span>Meses, vencimentos e registros</span>
            </span>
          </button>

          <button type="button" class="op-bloco op-bloco-cinza" data-ir="manutencoes">
            <span class="op-bloco-ico">${ICONES.manutencao}</span>
            <span class="op-bloco-txt">
              <strong>Manutenções</strong>
              <span>Consulta histórica de serviços</span>
            </span>
          </button>

          <button type="button" class="op-bloco op-bloco-petroleo" data-ir="clientes">
            <span class="op-bloco-ico">${ICONES.cliente}</span>
            <span class="op-bloco-txt">
              <strong>Clientes</strong>
              <span>Consultar e cadastrar clientes</span>
            </span>
          </button>

          <button type="button" class="op-bloco op-bloco-roxo" data-ir="fotos">
            <span class="op-bloco-ico">${ICONES.foto}</span>
            <span class="op-bloco-txt">
              <strong>Banco de Fotos</strong>
              <span>Galeria e envio de fotos</span>
            </span>
          </button>

          <button type="button" class="op-bloco op-bloco-laranja" data-ir="pecas">
            <span class="op-bloco-ico">${ICONES.pecas}</span>
            <span class="op-bloco-txt">
              <strong>Peças</strong>
              <span>Peças global e travas e cordões</span>
            </span>
          </button>
        </div>
      </section>

      <section class="op-resumo-vencimentos" aria-label="Resumo enxuto de vencimentos">
        <div class="cards quatro">
          ${Ex.card({ icone: '●', cor: 'verde', titulo: 'Dentro do prazo', valor: d.em_dia ?? 0, info: 'Extintores em dia' })}
          ${Ex.card({ icone: '▲', cor: 'amarelo', titulo: 'Vencimento próximo', valor: d.vencimento_proximo ?? 0, info: `Próximos ${d.dias_alerta || 7} dias` })}
          ${Ex.card({ icone: '!', cor: 'vermelho', titulo: 'Vistorias vencidas', valor: d.atrasados ?? 0, info: 'Exigem atenção imediata' })}
          ${Ex.card({ icone: '✓', cor: 'azul', titulo: 'Minhas vistorias', valor: d.minhas_vistorias ?? 0, info: `${d.vistorias_hoje ?? 0} registradas hoje no total` })}
        </div>

        <div class="box">
          <div class="boxTitulo">
            <span>Resumo de vencimentos</span>
            <button type="button" class="verTodos link" data-ir="vistorias">Abrir vistorias</button>
          </div>
          <div class="tabela-scroll">
            <table>
              <thead>
                <tr>
                  <th>Extintor</th>
                  <th>Cliente</th>
                  <th>Tipo</th>
                  <th>Próx. vistoria</th>
                  <th>Situação</th>
                  <th>Ação rápida</th>
                </tr>
              </thead>
              <tbody>
                ${listaVenc.map((e) => `
                  <tr>
                    <td><strong>${esc(e.codigo)}</strong></td>
                    <td>${esc(e.cliente)}</td>
                    <td>${esc(e.tipo)}</td>
                    <td class="nowrap">${fmtData(e.proxima_vistoria) || '—'}</td>
                    <td>${prazoBadge(e.situacao_prazo)}</td>
                    <td>
                      <div class="acoes-linha">
                        <button type="button" class="btn btn-sm btn-verde" data-rapido="conforme" data-codigo="${esc(e.codigo)}">Conforme</button>
                        <button type="button" class="btn btn-sm btn-perigo" data-rapido="nao_conforme" data-codigo="${esc(e.codigo)}">Não conforme</button>
                      </div>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="6" class="vazio">Nenhum extintor ativo encontrado.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      ${d.alerta ? `<div class="infoBox"><strong>Lembrete de não conformidade</strong><p style="margin-top:6px">O extintor ${esc(d.alerta)} está em não conformidade pendente. Acompanhe a situação junto ao gerente.</p></div>` : ''}`;

    cont.addEventListener('click', async (e) => {
      const ir = e.target.closest('[data-ir]');
      if (ir) { location.hash = '#' + ir.dataset.ir; return; }

      const rp = e.target.closest('[data-rapido]');
      if (rp) {
        const codigo = rp.dataset.codigo;
        if (rp.dataset.rapido === 'conforme') {
          if (!(await Ex.confirmar(`Registrar ${codigo} como CONFORME?`, { textoOk: 'Registrar' }))) return;
          try {
            await api('/vistorias', { method: 'POST', body: { codigo, resultado: 'conforme' } });
            Ex.toast('Vistoria registrada.');
            Ex.recarregarPagina();
          } catch (err) {
            Ex.toast(err.message, true);
          }
        } else if (await formVistoria({ codigo, resultado: 'nao_conforme' })) {
          Ex.toast('Vistoria registrada.');
          Ex.recarregarPagina();
        }
      }
    });
  }

  /* ---------------------------------------------------------
     VISTORIAS (meses, vencimentos Verde/Amarelo/Vermelho e meus registros)
  --------------------------------------------------------- */
  async function vistorias(cont) {
    let aba = 'vencimentos';
    const fVenc = { q: '', mes: '', situacao_prazo: '', somente_meus: false, page: 1 };
    const fReg = { q: '', mes: '', resultado: '', situacao_prazo: '', somente_minhas: false, page: 1 };

    cont.innerHTML = `
      <div class="op-vist-topo">
        <div>
          <h2>Vistorias e Vencimentos</h2>
          <p class="sub">Identifique meses e prazos de vistoria e acompanhe os equipamentos que você registrou.</p>
        </div>
        <button type="button" class="btn btn-verde" id="op-btn-nova-vistoria">+ Registrar vistoria</button>
      </div>

      <div class="op-legenda-prazos" role="group" aria-label="Filtro rápido por situação do prazo">
        <button type="button" class="op-leg-btn op-leg-verde" data-filtro-prazo="em_dia">
          <span class="op-ind-ponto" aria-hidden="true"></span>
          <span>Dentro do prazo: <strong data-res-dia>—</strong></span>
        </button>
        <button type="button" class="op-leg-btn op-leg-amarelo" data-filtro-prazo="proximo">
          <span class="op-ind-ponto" aria-hidden="true"></span>
          <span>Vencimento próximo: <strong data-res-prox>—</strong></span>
        </button>
        <button type="button" class="op-leg-btn op-leg-vermelho" data-filtro-prazo="vencida">
          <span class="op-ind-ponto" aria-hidden="true"></span>
          <span>Vistoria vencida: <strong data-res-venc>—</strong></span>
        </button>
        <button type="button" class="op-leg-btn op-leg-azul" data-filtro-meus>
          <span>Equipamentos registrados por mim: <strong data-res-meus>—</strong></span>
        </button>
      </div>

      <div class="pec-subabas" role="tablist" aria-label="Visões de vistorias">
        <button type="button" role="tab" class="pec-subaba ativo" data-vist-aba="vencimentos" aria-selected="true">Meses e vencimentos</button>
        <button type="button" role="tab" class="pec-subaba" data-vist-aba="registros" aria-selected="false">Registros de vistorias</button>
      </div>

      <div id="op-vist-conteudo"></div>`;

    const area = cont.querySelector('#op-vist-conteudo');

    function atualizarEstadoLegenda() {
      const ativoPrazo = aba === 'vencimentos' ? fVenc.situacao_prazo : fReg.situacao_prazo;
      const ativoMeus = aba === 'vencimentos' ? fVenc.somente_meus : fReg.somente_minhas;
      cont.querySelectorAll('[data-filtro-prazo]').forEach((b) => {
        const on = b.dataset.filtroPrazo === ativoPrazo;
        b.classList.toggle('ativo', on);
        b.setAttribute('aria-pressed', String(on));
      });
      const bMeus = cont.querySelector('[data-filtro-meus]');
      if (bMeus) {
        bMeus.classList.toggle('ativo', ativoMeus);
        bMeus.setAttribute('aria-pressed', String(ativoMeus));
      }
      cont.querySelectorAll('[data-vist-aba]').forEach((t) => {
        const on = t.dataset.vistAba === aba;
        t.classList.toggle('ativo', on);
        t.setAttribute('aria-selected', String(on));
      });
    }

    async function carregarVencimentos() {
      atualizarEstadoLegenda();
      area.innerHTML = Ex.carregando({ texto: 'Carregando vencimentos…' });
      const d = await api('/vistorias/vencimentos', {
        params: {
          q: fVenc.q,
          mes: fVenc.mes,
          situacao_prazo: fVenc.situacao_prazo,
          somente_meus: fVenc.somente_meus ? '1' : '',
          page: fVenc.page,
          limit: 20,
        },
      });
      if (d.resumo) {
        cont.querySelector('[data-res-dia]').textContent = d.resumo.em_dia ?? 0;
        cont.querySelector('[data-res-prox]').textContent = d.resumo.proximo ?? 0;
        cont.querySelector('[data-res-venc]').textContent = d.resumo.vencida ?? 0;
        cont.querySelector('[data-res-meus]').textContent = d.resumo.meus ?? 0;
      }

      const grupos = new Map();
      d.itens.forEach((item) => {
        const chave = item.mes_vencimento || 'sem_data';
        if (!grupos.has(chave)) grupos.set(chave, []);
        grupos.get(chave).push(item);
      });

      const corpoGrupos = Array.from(grupos.entries()).map(([mesChave, itens]) => `
        <div class="box op-mes-bloco">
          <div class="boxTitulo op-mes-titulo">
            <span>${esc(mesChave === 'sem_data' ? 'Sem data definida' : fmtMes(mesChave))}</span>
            <span class="mudo">${itens.length} equipamento${itens.length === 1 ? '' : 's'}</span>
          </div>
          <div class="tabela-scroll">
            <table>
              <thead>
                <tr>
                  <th>Extintor</th>
                  <th>Cliente</th>
                  <th>Tipo / Local</th>
                  <th>Próx. vistoria</th>
                  <th>Última vistoria</th>
                  <th>Prazo</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                ${itens.map((it) => `
                  <tr>
                    <td>
                      <button type="button" class="link" data-ver-ext="${it.id}"><strong>${esc(it.codigo)}</strong></button>
                      ${it.meu_registro ? '<div class="op-tag-meu">Vistoriado por você</div>' : ''}
                    </td>
                    <td>${esc(it.cliente)}</td>
                    <td>${esc(it.tipo)}${it.local ? `<div class="mudo" style="font-size:11px">${esc(it.local)}</div>` : ''}</td>
                    <td class="nowrap">${fmtData(it.proxima_vistoria) || '—'}</td>
                    <td class="nowrap">${it.ultima_vistoria ? `${fmtData(it.ultima_vistoria)} ${badge('vist', it.ultimo_resultado)}` : '—'}</td>
                    <td>${prazoBadge(it.situacao_prazo)}</td>
                    <td>
                      <div class="acoes-linha">
                        <button type="button" class="btn btn-sm btn-verde" data-vistoriar="${esc(it.codigo)}">Vistoriar</button>
                        <button type="button" class="btn btn-sm" data-ver-ext="${it.id}">Detalhes</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `).join('');

      area.innerHTML = `
        <div class="toolbar">
          <input type="search" id="ov-q" value="${esc(fVenc.q)}" placeholder="Código, cliente ou local" aria-label="Buscar extintor ou cliente">
          <select id="ov-mes" aria-label="Filtrar por mês de vencimento">
            <option value="">Todos os meses</option>
            ${(d.meses || []).map((m) => `<option value="${esc(m)}"${fVenc.mes === m ? ' selected' : ''}>${esc(fmtMes(m))}</option>`).join('')}
          </select>
          <select id="ov-prazo" aria-label="Filtrar por situação do prazo">
            <option value="">Todos os prazos</option>
            <option value="em_dia"${fVenc.situacao_prazo === 'em_dia' ? ' selected' : ''}>Verde · Dentro do prazo</option>
            <option value="proximo"${fVenc.situacao_prazo === 'proximo' ? ' selected' : ''}>Amarelo · Vencimento próximo</option>
            <option value="vencida"${fVenc.situacao_prazo === 'vencida' ? ' selected' : ''}>Vermelho · Vistoria vencida</option>
          </select>
          <label class="op-check-filtro">
            <input type="checkbox" id="ov-meus"${fVenc.somente_meus ? ' checked' : ''}>
            <span>Meus registros</span>
          </label>
        </div>
        ${d.itens.length ? corpoGrupos : '<div class="box"><div class="aviso-vazio">Nenhum extintor encontrado para os filtros selecionados.</div></div>'}
        ${d.itens.length ? `<div class="box">${Ex.paginacaoHTML(d)}</div>` : ''}`;
    }

    async function carregarRegistros() {
      atualizarEstadoLegenda();
      area.innerHTML = Ex.carregando({ texto: 'Carregando registros de vistorias…' });
      const d = await api('/vistorias', {
        params: {
          q: fReg.q,
          mes: fReg.mes,
          resultado: fReg.resultado,
          situacao_prazo: fReg.situacao_prazo,
          somente_minhas: fReg.somente_minhas ? '1' : '',
          page: fReg.page,
          limit: 15,
        },
      });

      area.innerHTML = `
        <div class="toolbar">
          <input type="search" id="or-q" value="${esc(fReg.q)}" placeholder="Extintor ou cliente" aria-label="Buscar extintor ou cliente">
          <select id="or-mes" aria-label="Filtrar por mês da vistoria">
            <option value="">Todos os meses</option>
            ${(d.meses || []).map((m) => `<option value="${esc(m)}"${fReg.mes === m ? ' selected' : ''}>${esc(fmtMes(m))}</option>`).join('')}
          </select>
          <select id="or-res" aria-label="Filtrar por resultado">
            <option value="">Todos os resultados</option>
            ${Ex.opcoesDe('vist').map((o) => `<option value="${esc(o.v)}"${fReg.resultado === o.v ? ' selected' : ''}>${esc(o.t)}</option>`).join('')}
          </select>
          <select id="or-prazo" aria-label="Filtrar por situação do prazo">
            <option value="">Todos os prazos</option>
            <option value="em_dia"${fReg.situacao_prazo === 'em_dia' ? ' selected' : ''}>Verde · Dentro do prazo</option>
            <option value="proximo"${fReg.situacao_prazo === 'proximo' ? ' selected' : ''}>Amarelo · Vencimento próximo</option>
            <option value="vencida"${fReg.situacao_prazo === 'vencida' ? ' selected' : ''}>Vermelho · Vistoria vencida</option>
          </select>
          <label class="op-check-filtro">
            <input type="checkbox" id="or-minhas"${fReg.somente_minhas ? ' checked' : ''}>
            <span>Somente minhas vistorias</span>
          </label>
        </div>
        <div class="box">
          <div class="tabela-scroll">
            ${d.itens.length ? `
              <table>
                <thead>
                  <tr>
                    <th>Data / Mês</th>
                    <th>Extintor</th>
                    <th>Cliente</th>
                    <th>Operador</th>
                    <th>Resultado</th>
                    <th>Próx. vistoria / Prazo</th>
                    <th>Observação</th>
                  </tr>
                </thead>
                <tbody>
                  ${d.itens.map((l) => `
                    <tr>
                      <td class="nowrap"><strong>${fmtData(l.data)}</strong><div class="mudo" style="font-size:11px">${esc(fmtMes(l.mes_vistoria))}</div></td>
                      <td><button type="button" class="link" data-ver-cod="${esc(l.codigo)}"><strong>${esc(l.codigo)}</strong></button></td>
                      <td>${esc(l.cliente)}</td>
                      <td>${esc(l.operador || '—')}${l.minha ? ' <span class="op-tag-meu">Você</span>' : ''}</td>
                      <td>${badge('vist', l.resultado)}</td>
                      <td>
                        <div class="nowrap">${fmtData(l.proxima_vistoria) || '—'}</div>
                        <div style="margin-top:4px">${prazoBadge(l.situacao_prazo)}</div>
                      </td>
                      <td>${esc(l.observacao || '')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            ` : '<div class="aviso-vazio">Nenhum registro de vistoria encontrado.</div>'}
          </div>
          ${d.itens.length ? Ex.paginacaoHTML(d) : ''}
        </div>`;
    }

    async function recarregarAba() {
      try {
        if (aba === 'vencimentos') await carregarVencimentos();
        else await carregarRegistros();
      } catch (e) {
        area.innerHTML = `<div class="box"><div class="aviso-vazio">${esc(e.message)}</div></div>`;
      }
    }

    let buscaTimer;
    cont.addEventListener('input', (e) => {
      if (e.target.id === 'ov-q') {
        fVenc.q = e.target.value.trim(); fVenc.page = 1;
        clearTimeout(buscaTimer); buscaTimer = setTimeout(recarregarAba, 280);
      } else if (e.target.id === 'or-q') {
        fReg.q = e.target.value.trim(); fReg.page = 1;
        clearTimeout(buscaTimer); buscaTimer = setTimeout(recarregarAba, 280);
      }
    });

    cont.addEventListener('change', (e) => {
      const id = e.target.id;
      if (id === 'ov-mes') { fVenc.mes = e.target.value; fVenc.page = 1; recarregarAba(); }
      else if (id === 'ov-prazo') { fVenc.situacao_prazo = e.target.value; fVenc.page = 1; recarregarAba(); }
      else if (id === 'ov-meus') { fVenc.somente_meus = e.target.checked; fVenc.page = 1; recarregarAba(); }
      else if (id === 'or-mes') { fReg.mes = e.target.value; fReg.page = 1; recarregarAba(); }
      else if (id === 'or-res') { fReg.resultado = e.target.value; fReg.page = 1; recarregarAba(); }
      else if (id === 'or-prazo') { fReg.situacao_prazo = e.target.value; fReg.page = 1; recarregarAba(); }
      else if (id === 'or-minhas') { fReg.somente_minhas = e.target.checked; fReg.page = 1; recarregarAba(); }
    });

    cont.addEventListener('click', async (e) => {
      if (e.target.id === 'op-btn-nova-vistoria') {
        if (await formVistoria()) { Ex.toast('Vistoria registrada.'); recarregarAba(); }
        return;
      }

      const tab = e.target.closest('[data-vist-aba]');
      if (tab) {
        aba = tab.dataset.vistAba;
        recarregarAba();
        return;
      }

      const leg = e.target.closest('[data-filtro-prazo]');
      if (leg) {
        const alvo = leg.dataset.filtroPrazo;
        if (aba === 'vencimentos') {
          fVenc.situacao_prazo = fVenc.situacao_prazo === alvo ? '' : alvo;
          fVenc.page = 1;
        } else {
          fReg.situacao_prazo = fReg.situacao_prazo === alvo ? '' : alvo;
          fReg.page = 1;
        }
        recarregarAba();
        return;
      }

      if (e.target.closest('[data-filtro-meus]')) {
        if (aba === 'vencimentos') { fVenc.somente_meus = !fVenc.somente_meus; fVenc.page = 1; }
        else { fReg.somente_minhas = !fReg.somente_minhas; fReg.page = 1; }
        recarregarAba();
        return;
      }

      const pg = e.target.closest('[data-pag]');
      if (pg && !pg.disabled) {
        if (aba === 'vencimentos') fVenc.page = Number(pg.dataset.pag);
        else fReg.page = Number(pg.dataset.pag);
        recarregarAba();
        return;
      }

      const vistBtn = e.target.closest('[data-vistoriar]');
      if (vistBtn) {
        if (await formVistoria({ codigo: vistBtn.dataset.vistoriar })) {
          Ex.toast('Vistoria registrada.');
          recarregarAba();
        }
        return;
      }

      const verExt = e.target.closest('[data-ver-ext]');
      if (verExt) { Ex.verExtintor('operador', Number(verExt.dataset.verExt)); return; }

      const verCod = e.target.closest('[data-ver-cod]');
      if (verCod) {
        const res = await api('/extintores', { params: { q: verCod.dataset.verCod, limit: 1 } });
        if (res.itens[0]) Ex.verExtintor('operador', res.itens[0].id);
      }
    });

    await recarregarAba();
  }

  /* ---------------------------------------------------------
     MANUTENÇÕES (consulta histórica somente leitura)
  --------------------------------------------------------- */
  function manutencoes(cont) {
    cont.innerHTML = `
      <div class="op-nota-leitura">
        <strong>Consulta histórica de manutenções (somente leitura)</strong>
        <span>Visualize os registros já existentes no sistema. O registro de novas manutenções não é permitido nesta área.</span>
      </div>
      <div id="op-manut-lista"></div>`;

    Ex.lista(cont.querySelector('#op-manut-lista'), {
      filtros: [
        { nome: 'q', tipo: 'busca', placeholder: 'Extintor ou cliente' },
        { nome: 'tipo', tipo: 'select', opcoes: Ex.TIPOS_MANUT, todos: 'Todos os tipos' },
      ],
      carregar: (p) => api('/manutencoes', { params: p }),
      colunas: [
        { t: 'Data', f: (l) => fmtData(l.data) },
        { t: 'Extintor', f: (l, i) => `<button type="button" class="link" data-acao="ver" data-i="${i}"><strong>${esc(l.codigo)}</strong></button>` },
        { t: 'Cliente', f: (l) => esc(l.cliente) },
        { t: 'Tipo', f: (l) => esc(l.tipo) },
        { t: 'Descrição', f: (l) => esc(l.descricao || '') },
        { t: 'Operador', f: (l) => esc(l.operador || '—') },
      ],
      aoAcao: async (acao, l) => {
        if (acao === 'ver') {
          const e = await api('/extintores', { params: { q: l.codigo, limit: 1 } });
          if (e.itens[0]) Ex.verExtintor('operador', e.itens[0].id);
        }
      },
    });
  }

  /* ---------------------------------------------------------
     EXTINTORES (cadastro preservado integralmente + consulta)
  --------------------------------------------------------- */
  async function extintores(cont, { query }) {
    const op = await api('/opcoes');
    const procedimentos = op.procedimentos || ['Recarga', 'Teste hidrostático', 'Manutenção', 'Garantia', 'Outros'];
    const diasAlerta = Math.max(1, Number(op.dias_alerta || 7));

    async function novo(recarregar) {
      let sel;
      const ok = await Ex.formModal({
        titulo: 'Novo extintor', largo: true,
        valores: { status: 'em_dia', ...Ex.valoresLocalizacao(null) },
        aoMontar: (form, m) => {
          Ex.aoMontarLocalizacao(form, m);
          sel = Ex.seletorFoto(form, { rotulo: 'Foto do extintor (opcional)', destaque: true });
          Ex.botaoNovoCliente(form.elements.cliente_id, 'operador');

          const elProx = form.elements.proxima_vistoria;
          const elStatus = form.elements.status;
          const boxPrazo = form.querySelector('#op-prazo-resumo-form');

          function atualizarPrazoCalculado({ sincronizarSelect = false } = {}) {
            const proxima = elProx ? elProx.value.trim() : '';
            const hoje = Ex.hoje();
            const limite = Ex.somaDias(diasAlerta, hoje);

            if (sincronizarSelect && elStatus && elStatus.value !== 'inativo' && proxima) {
              elStatus.value = proxima < hoje ? 'em_atraso' : 'em_dia';
            }
            if (!boxPrazo) return;

            let badgeHtml = '';
            let desc = '';
            if (elStatus && elStatus.value === 'inativo') {
              badgeHtml = '<span class="op-ind op-ind-cinza">Inativo</span>';
              desc = proxima
                ? `Equipamento inativo. A data registrada (${fmtData(proxima)}) permanece preservada.`
                : 'Equipamento marcado como inativo.';
            } else if (proxima) {
              if (proxima < hoje) {
                badgeHtml = '<span class="op-ind op-ind-vermelho"><span class="op-ind-ponto" aria-hidden="true"></span>Vencido · Em atraso</span>';
                desc = `Vistoria vencida em ${fmtData(proxima)}. Calculado automaticamente pela data da próxima vistoria.`;
              } else if (proxima <= limite) {
                badgeHtml = '<span class="op-ind op-ind-amarelo"><span class="op-ind-ponto" aria-hidden="true"></span>Próximo do vencimento</span>';
                desc = `Vence em ${fmtData(proxima)} (alerta de ${diasAlerta} dias). Calculado automaticamente pela data.`;
              } else {
                badgeHtml = '<span class="op-ind op-ind-verde"><span class="op-ind-ponto" aria-hidden="true"></span>Em dia</span>';
                desc = `Prazo regular até ${fmtData(proxima)}. Calculado automaticamente pela data da próxima vistoria.`;
              }
            } else if (elStatus && elStatus.value === 'em_atraso') {
              badgeHtml = '<span class="op-ind op-ind-vermelho"><span class="op-ind-ponto" aria-hidden="true"></span>Em atraso</span>';
              desc = 'Sem data da próxima vistoria informada; condição registrada sem alterar datas.';
            } else {
              badgeHtml = '<span class="op-ind op-ind-verde"><span class="op-ind-ponto" aria-hidden="true"></span>Em dia</span>';
              desc = 'Informe a data da próxima vistoria para cálculo automático do prazo.';
            }

            boxPrazo.innerHTML = `
              <div class="op-prazo-auto-card" role="status" aria-live="polite">
                <div class="op-prazo-auto-topo">
                  <span class="op-prazo-auto-rotulo">Situação calculada do prazo</span>
                  ${badgeHtml}
                </div>
                <p class="op-prazo-auto-desc">${esc(desc)}</p>
              </div>`;
          }

          if (elProx) {
            elProx.addEventListener('input', () => atualizarPrazoCalculado({ sincronizarSelect: true }));
            elProx.addEventListener('change', () => atualizarPrazoCalculado({ sincronizarSelect: true }));
          }
          if (elStatus) {
            elStatus.addEventListener('change', () => atualizarPrazoCalculado({ sincronizarSelect: false }));
          }
          atualizarPrazoCalculado({ sincronizarSelect: true });
        },
        campos: [
          { nome: 'codigo', rotulo: 'Código', max: 20, maiusculas: true, placeholder: 'Automático', ajuda: 'Em branco = gera EXT-### automaticamente.' },
          { nome: 'cliente_id', rotulo: 'Cliente', tipo: 'select', obrig: true, opcoes: op.clientes.map((c) => ({ v: c.id, t: c.nome })) },
          { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', obrig: true, opcoes: Ex.TIPOS_EXT },
          { nome: 'capacidade', rotulo: 'Capacidade', max: 30, placeholder: 'Ex.: 6 kg' },
          { tipo: 'secao', rotulo: 'Informações de Vistoria e Empresa', ajuda: 'Registre dados da última vistoria quando realizada por outra empresa (não confundir com o cliente proprietário).' },
          { nome: 'empresa_ultima_vistoria', rotulo: 'Empresa responsável pela última vistoria', max: 120, placeholder: 'Nome da empresa vistoriadora (opcional)', largura: 'cheio' },
          { nome: 'data_ultima_vistoria', rotulo: 'Data da última vistoria', tipo: 'date' },
          { nome: 'proxima_vistoria', rotulo: 'Data da próxima vistoria', tipo: 'date' },
          { tipo: 'secao', rotulo: 'Informações de Status', ajuda: 'Procedimento do serviço e situação do prazo são informações independentes.' },
          { nome: 'situacao_procedimento', rotulo: 'Situação do serviço ou procedimento', tipo: 'select', vazio: 'Nenhum procedimento', opcoes: procedimentos.map((t) => ({ v: t, t })), ajuda: 'Ex.: Recarga, Teste hidrostático, Manutenção, Garantia ou Outros.' },
          { nome: 'status', rotulo: 'Situação do prazo', tipo: 'select', obrig: true, opcoes: [{ v: 'em_dia', t: 'Ativo · calculado pela data (Em dia / Próximo)' }, { v: 'em_atraso', t: 'Em atraso / Vencido' }, { v: 'inativo', t: 'Inativo' }], ajuda: 'Calculado pela data da próxima vistoria sem alterar a data registrada.' },
          { tipo: 'bloco', id: 'op-prazo-resumo-form', html: '' },
          ...Ex.camposLocalizacao(),
        ],
        salvar: (v) => api('/extintores', { method: 'POST', body: { ...v, imagem: sel.obter() || undefined } }),
      });
      if (ok) { Ex.toast('Extintor cadastrado.'); recarregar(); }
    }
    const lista = Ex.lista(cont, {
      botoes: [{ texto: '+ Novo extintor', classe: 'btn-verde', aoClicar: (c) => novo(c.recarregar) }],
      filtros: [
        { nome: 'q', tipo: 'busca', placeholder: 'Código, cliente ou local' },
        { nome: 'status', tipo: 'select', opcoes: Ex.opcoesDe('ext'), todos: 'Todos os status' },
        { nome: 'tipo', tipo: 'select', opcoes: Ex.TIPOS_EXT, todos: 'Todos os tipos' },
      ],
      carregar: (p) => api('/extintores', { params: p }),
      colunas: [
        { t: 'Código', f: (l, i) => `<button class="link" data-acao="ver" data-i="${i}"><strong>${esc(l.codigo)}</strong></button>` },
        { t: 'Cliente', f: (l) => esc(l.cliente) },
        { t: 'Tipo', f: (l) => esc(l.tipo) },
        { t: 'Local / endereço', f: (l) => `${esc(l.local || '—')}<div class="mudo" style="font-size:11px">${esc(l.endereco_texto || 'Sem endereço')}${l.endereco_proprio ? '' : ' (do cliente)'}</div>` },
        { t: 'Status', f: (l) => `${prazoBadge(l.situacao_prazo || (l.status === 'em_atraso' ? 'vencida' : l.status))}${l.situacao_procedimento ? `<div class="mudo" style="font-size:11px;margin-top:3px">${esc(l.situacao_procedimento)}</div>` : ''}` },
        { t: 'Próx. vistoria', f: (l) => fmtData(l.proxima_vistoria) || '—' },
        { t: 'Fotos', classe: 'num', f: (l, i) => `<button class="link" data-acao="ver" data-i="${i}">${l.fotos}</button>` },
      ],
      acoes: () => [{ rotulo: 'Vistoria', acao: 'vistoria', classe: 'btn-verde' }, { rotulo: 'Localização', acao: 'localizacao' }],
      aoAcao: async (acao, l, c) => {
        if (acao === 'ver') return Ex.verExtintor('operador', l.id);
        if (acao === 'localizacao') {
          const ok = await Ex.formModal({
            titulo: `Localização de ${l.codigo}`, largo: true, valores: Ex.valoresLocalizacao(l), campos: Ex.camposLocalizacao(),
            aoMontar: Ex.aoMontarLocalizacao,
            salvar: (v) => api(`/extintores/${l.id}/localizacao`, { method: 'PUT', body: v }),
          });
          if (ok) { Ex.toast('Localização atualizada.'); c.recarregar(); }
          return;
        }
        if (acao === 'vistoria') {
          const ok = await formVistoria({ codigo: l.codigo });
          if (ok) { Ex.toast('Registrado com sucesso.'); c.recarregar(); }
        }
      },
    });
    if (query.has('novo')) novo(lista.recarregar);
  }

  /* ---------------------------------------------------------
     CLIENTES (consulta e cadastro preservados)
  --------------------------------------------------------- */
  function clientes(cont, { query }) {
    const novo = async (c) => { if (await Ex.novoCliente('operador')) { Ex.toast('Cliente cadastrado.'); c.recarregar(); } };
    const lista = Ex.lista(cont, {
      filtros: [{ nome: 'q', tipo: 'busca', placeholder: 'Nome, cidade, telefone ou e-mail' }],
      botoes: [{ texto: '+ Novo cliente', aoClicar: novo }],
      carregar: (p) => api('/clientes', { params: p }),
      colunas: [
        { t: 'Nome', f: (l, i) => `<button class="link" data-acao="ver" data-i="${i}"><strong>${esc(l.nome)}</strong></button>` },
        { t: 'Telefone', f: (l) => esc(l.telefone || '—') },
        { t: 'Endereço fixo', f: (l) => esc(l.endereco_texto || '—') },
        { t: 'Extintores', classe: 'num', f: (l) => l.extintores },
      ],
      aoAcao: (acao, l) => { if (acao === 'ver') Ex.verCliente('operador', l.id); },
    });
    if (query.has('novo')) novo(lista);
  }

  /* ---------------------------------------------------------
     FOTOS
  --------------------------------------------------------- */
  const formFoto = () => Ex.formFoto({
    titulo: 'Enviar foto do serviço',
    destaque: true,
    extras: [
      { nome: 'codigo', rotulo: 'Extintor (opcional)', max: 20, maiusculas: true, placeholder: 'EXT-001' },
      { nome: 'os', rotulo: 'Nº da OS (opcional)', max: 12, maiusculas: true, placeholder: 'OS-0048' },
    ],
    aoMontar: (form) => Ex.autocompleteExtintor('operador', form.elements.codigo),
    salvar: (v, imagem) => api('/fotos', { method: 'POST', body: { imagem, codigo: v.codigo, os: v.os, descricao: v.descricao } }),
  });
  async function fotos(cont, { sessao, query }) {
    let page = 1;
    cont.innerHTML = `<div class="toolbar"><span class="contagem" id="ft-cont"></span><span class="espaco"></span><button class="btn btn-primario" id="ft-nova">+ Enviar foto</button></div>
      <div class="box"><div id="ft-grade"></div><div id="ft-pag"></div></div>`;
    const grade = cont.querySelector('#ft-grade'), pag = cont.querySelector('#ft-pag');
    let itens = [];
    async function carregar() {
      grade.innerHTML = Ex.carregando({ texto: 'Carregando fotos…' });
      try {
        const d = await api('/fotos', { params: { page, limit: 12 } });
        itens = d.itens;
        grade.innerHTML = itens.length ? `<div class="galeria">${itens.map((f, i) => `<div class="foto-card">
            <img src="${f.imagem}" alt="${esc(f.descricao || 'Foto do serviço')}" data-ampliar="${i}">
            <div class="info"><strong>${esc(f.descricao || 'Sem descrição')}</strong>
              ${f.codigo ? `Extintor ${esc(f.codigo)}<br>` : ''}${f.os ? `${esc(f.os)}<br>` : ''}${fmtData(f.data)} · ${esc(f.operador || '')}
              ${f.operador_id === sessao.id ? `<div style="margin-top:6px"><button class="btn btn-sm btn-perigo" data-excluir="${i}">Excluir</button></div>` : ''}</div></div>`).join('')}</div>`
          : '<div class="aviso-vazio">Nenhuma foto enviada ainda.</div>';
        pag.innerHTML = Ex.paginacaoHTML(d);
      } catch (e) { grade.innerHTML = `<div class="aviso-vazio">${esc(e.message)}</div>`; }
    }
    async function enviar() { if (await formFoto()) { Ex.toast('Foto enviada.'); page = 1; carregar(); } }
    cont.querySelector('#ft-nova').onclick = enviar;
    cont.addEventListener('click', async (e) => {
      const pg = e.target.closest('[data-pag]');
      if (pg && !pg.disabled) { page = Number(pg.dataset.pag); carregar(); return; }
      const am = e.target.closest('[data-ampliar]');
      if (am) {
        const f = itens[Number(am.dataset.ampliar)];
        Ex.modal({ titulo: f.descricao || 'Foto', largo: true, corpo: `<img src="${f.imagem}" alt="" style="max-width:100%;border-radius:6px">`, botoes: [{ texto: 'Fechar', aoClicar: (m) => m.fechar() }] });
        return;
      }
      const ex = e.target.closest('[data-excluir]');
      if (ex) {
        const f = itens[Number(ex.dataset.excluir)];
        if (!(await Ex.confirmar('Excluir esta foto?', { textoOk: 'Excluir', perigo: true }))) return;
        try { await api(`/fotos/${f.id}`, { method: 'DELETE' }); Ex.toast('Foto excluída.'); carregar(); }
        catch (err) { Ex.toast(err.message, true); }
      }
    });
    await carregar();
    if (query.has('nova')) enviar();
  }

  const pecas = window.ExOperadorPecas ? window.ExOperadorPecas.pagina : undefined;
  Ex.app({ perfil: 'operador', paginas: { inicio, vistorias, manutencoes, extintores, clientes, fotos, ...(pecas ? { pecas } : {}) } });
})();

/* ==========================================================
   Acessibilidade do OPERADOR — persistida por usuário no banco
   Exclusivo do painel do Operador (não afeta Gerente/Motorista).
   ========================================================== */
(function () {
  'use strict';

  const { esc } = Ex;
  const api = Ex.apiDe('operador');

  const FONTES = [100, 110, 120, 130, 140, 150];
  const ESCALAS = [90, 100, 110, 120];
  const PADRAO = Object.freeze({
    tamanho_fonte: 100,
    escala: 100,
    leitor_tela: false,
    alto_contraste: false,
  });

  let estado = { ...PADRAO };
  let ultimoConfirmado = { ...PADRAO };
  let painelEl = null;
  let btnEl = null;
  let anuncioEl = null;

  function anunciar(msg) {
    if (!anuncioEl || !msg) return;
    anuncioEl.textContent = '';
    requestAnimationFrame(() => {
      if (anuncioEl) anuncioEl.textContent = msg;
    });
  }

  function normalizarEstado(raw) {
    const fonte = FONTES.includes(Number(raw?.tamanho_fonte)) ? Number(raw.tamanho_fonte) : 100;
    const escala = ESCALAS.includes(Number(raw?.escala)) ? Number(raw.escala) : 100;
    return {
      tamanho_fonte: fonte,
      escala,
      leitor_tela: Boolean(raw?.leitor_tela),
      alto_contraste: Boolean(raw?.alto_contraste),
    };
  }

  function aplicar(pref = estado) {
    estado = normalizarEstado(pref);
    const raizOp = document.getElementById('operador');
    const body = document.body;
    const fatorEscala = (estado.escala / 100).toFixed(2);
    const pctFonte = `${estado.tamanho_fonte}%`;

    body.classList.add('op-painel');
    body.style.setProperty('--op-fonte-pct', pctFonte);
    body.style.setProperty('--op-fonte-fator', (estado.tamanho_fonte / 100).toFixed(2));
    body.style.setProperty('--op-escala-fator', fatorEscala);
    body.classList.toggle('op-alto-contraste', estado.alto_contraste);
    body.classList.toggle('op-leitor-tela', estado.leitor_tela);

    if (raizOp) {
      raizOp.classList.toggle('op-alto-contraste', estado.alto_contraste);
      raizOp.classList.toggle('op-leitor-tela', estado.leitor_tela);
    }

    const paginaEl = document.getElementById('pagina');
    if (paginaEl) {
      if (estado.leitor_tela) {
        paginaEl.setAttribute('role', 'region');
        paginaEl.setAttribute('aria-label', 'Conteúdo principal do painel do operador');
      } else {
        paginaEl.removeAttribute('role');
        paginaEl.removeAttribute('aria-label');
      }
    }

    atualizarPainel();
  }

  function renderizarPainel() {
    if (!painelEl) return;
    painelEl.innerHTML = `
      <div class="op-acess-cab">
        <div>
          <h3 id="op-acess-titulo">Acessibilidade</h3>
          <p class="op-acess-sub">Configurações salvas no seu usuário.</p>
        </div>
        <button type="button" class="op-acess-fechar" data-acess-fechar aria-label="Fechar painel de acessibilidade">×</button>
      </div>

      <div class="op-acess-corpo">
        <div class="op-acess-grupo">
          <div class="op-acess-rotulo">
            <span>Tamanho da fonte</span>
            <strong data-acess-fonte-val>${estado.tamanho_fonte}%</strong>
          </div>
          <div class="op-acess-opcoes" role="group" aria-label="Tamanho da fonte">
            ${FONTES.map((f) => `
              <button type="button" class="op-acess-opt${estado.tamanho_fonte === f ? ' ativo' : ''}"
                      data-acess-fonte="${f}" aria-pressed="${estado.tamanho_fonte === f}">
                ${f}%
              </button>
            `).join('')}
          </div>
        </div>

        <div class="op-acess-grupo">
          <div class="op-acess-rotulo">
            <span>Escala da interface</span>
            <strong data-acess-escala-val>${estado.escala}%</strong>
          </div>
          <div class="op-acess-opcoes" role="group" aria-label="Escala da interface">
            ${ESCALAS.map((e) => `
              <button type="button" class="op-acess-opt${estado.escala === e ? ' ativo' : ''}"
                      data-acess-escala="${e}" aria-pressed="${estado.escala === e}">
                ${e}%
              </button>
            `).join('')}
          </div>
        </div>

        <div class="op-acess-toggles">
          <button type="button" class="op-acess-toggle${estado.leitor_tela ? ' ativo' : ''}"
                  data-acess-leitor aria-pressed="${estado.leitor_tela}">
            <div>
              <strong>Compatível com leitor de tela</strong>
              <span>Reforça rótulos, foco visível e anúncios de navegação.</span>
            </div>
            <span class="op-acess-chave" aria-hidden="true">${estado.leitor_tela ? 'Ativo' : 'Desativado'}</span>
          </button>

          <button type="button" class="op-acess-toggle${estado.alto_contraste ? ' ativo' : ''}"
                  data-acess-contraste aria-pressed="${estado.alto_contraste}">
            <div>
              <strong>Modo alto contraste</strong>
              <span>Fundo escuro com bordas nítidas e destaque amarelo.</span>
            </div>
            <span class="op-acess-chave" aria-hidden="true">${estado.alto_contraste ? 'Ativo' : 'Desativado'}</span>
          </button>
        </div>

        <div class="op-acess-status" id="op-acess-status" role="status" aria-live="polite"></div>

        <div class="op-acess-rodape">
          <button type="button" class="btn btn-sm" data-acess-padrao>Restaurar padrão</button>
          <button type="button" class="btn btn-sm btn-primario" data-acess-fechar>Concluir</button>
        </div>
      </div>`;
  }

  function atualizarPainel() {
    if (!painelEl) return;
    const fVal = painelEl.querySelector('[data-acess-fonte-val]');
    if (fVal) fVal.textContent = `${estado.tamanho_fonte}%`;
    const eVal = painelEl.querySelector('[data-acess-escala-val]');
    if (eVal) eVal.textContent = `${estado.escala}%`;

    painelEl.querySelectorAll('[data-acess-fonte]').forEach((b) => {
      const ativo = Number(b.dataset.acessFonte) === estado.tamanho_fonte;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    });
    painelEl.querySelectorAll('[data-acess-escala]').forEach((b) => {
      const ativo = Number(b.dataset.acessEscala) === estado.escala;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    });

    const bLeitor = painelEl.querySelector('[data-acess-leitor]');
    if (bLeitor) {
      bLeitor.classList.toggle('ativo', estado.leitor_tela);
      bLeitor.setAttribute('aria-pressed', String(estado.leitor_tela));
      const ch = bLeitor.querySelector('.op-acess-chave');
      if (ch) ch.textContent = estado.leitor_tela ? 'Ativo' : 'Desativado';
    }
    const bCont = painelEl.querySelector('[data-acess-contraste]');
    if (bCont) {
      bCont.classList.toggle('ativo', estado.alto_contraste);
      bCont.setAttribute('aria-pressed', String(estado.alto_contraste));
      const ch = bCont.querySelector('.op-acess-chave');
      if (ch) ch.textContent = estado.alto_contraste ? 'Ativo' : 'Desativado';
    }
  }

  function definirStatusPainel(texto, erro = false) {
    const el = painelEl && painelEl.querySelector('#op-acess-status');
    if (!el) return;
    el.textContent = texto || '';
    el.classList.toggle('erro', Boolean(erro));
    el.classList.toggle('visivel', Boolean(texto));
  }

  let versaoDesejada = 0;
  let envioEmCurso = null;

  async function salvarPreferencias(proximo, msgAnuncio) {
    const estadoAnteriorConfirmado = ultimoConfirmado ? { ...ultimoConfirmado } : { ...estado };
    aplicar(proximo);
    versaoDesejada += 1;
    const alvoVersao = versaoDesejada;
    anunciar(msgAnuncio || 'Preferências de acessibilidade atualizadas.');
    definirStatusPainel('Salvando preferências…', false);

    if (envioEmCurso) return envioEmCurso;

    envioEmCurso = (async () => {
      let versaoEnviada = 0;
      try {
        while (versaoEnviada < versaoDesejada) {
          versaoEnviada = versaoDesejada;
          const payload = {
            tamanho_fonte: estado.tamanho_fonte,
            escala: estado.escala,
            leitor_tela: estado.leitor_tela,
            alto_contraste: estado.alto_contraste,
          };
          const r = await api('/acessibilidade', { method: 'PUT', body: payload });
          if (r && r.preferencias) {
            ultimoConfirmado = normalizarEstado(r.preferencias);
            if (versaoEnviada === versaoDesejada) aplicar(ultimoConfirmado);
          }
        }
        if (alvoVersao <= versaoDesejada) {
          definirStatusPainel('Preferências salvas neste usuário.', false);
        }
      } catch (e) {
        aplicar(estadoAnteriorConfirmado);
        definirStatusPainel(e.message || 'Erro ao salvar preferências no banco.', true);
        Ex.toast(e.message || 'Não foi possível salvar acessibilidade.', true);
      } finally {
        envioEmCurso = null;
      }
    })();

    return envioEmCurso;
  }

  function abrirPainel(abrir) {
    if (!painelEl || !btnEl) return;
    const mostrar = abrir === undefined ? painelEl.hidden : Boolean(abrir);
    painelEl.hidden = !mostrar;
    btnEl.setAttribute('aria-expanded', String(mostrar));
    if (mostrar) {
      definirStatusPainel('', false);
      const foco = painelEl.querySelector('[data-acess-fonte].ativo') || painelEl.querySelector('.op-acess-fechar');
      if (foco) foco.focus();
    } else {
      btnEl.focus();
    }
  }

  function montarControles() {
    const raizOp = document.getElementById('operador');
    if (!raizOp || document.getElementById('op-btn-acessibilidade')) return;

    anuncioEl = document.createElement('div');
    anuncioEl.id = 'op-anuncio-leitor';
    anuncioEl.className = 'op-sr-only';
    anuncioEl.setAttribute('aria-live', 'polite');
    anuncioEl.setAttribute('aria-atomic', 'true');
    raizOp.appendChild(anuncioEl);

    btnEl = document.createElement('button');
    btnEl.type = 'button';
    btnEl.id = 'op-btn-acessibilidade';
    btnEl.className = 'op-fab-acess no-print';
    btnEl.setAttribute('aria-label', 'Acessibilidade');
    btnEl.setAttribute('aria-haspopup', 'dialog');
    btnEl.setAttribute('aria-expanded', 'false');
    btnEl.setAttribute('aria-controls', 'op-painel-acessibilidade');
    btnEl.title = 'Configurações de acessibilidade';
    btnEl.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10.5" cy="4.5" r="1.9" fill="#ffffff" stroke="none"></circle>
        <path d="M10.5 7.8v5.7h5.3l2.2 5h1.6"></path>
        <path d="M10.5 10.8h4.1"></path>
        <path d="M14.1 17.6a4.5 4.5 0 1 1-6.5-5.3"></path>
      </svg>`;
    raizOp.appendChild(btnEl);

    painelEl = document.createElement('section');
    painelEl.id = 'op-painel-acessibilidade';
    painelEl.className = 'op-acess-painel no-print';
    painelEl.setAttribute('role', 'dialog');
    painelEl.setAttribute('aria-modal', 'false');
    painelEl.setAttribute('aria-labelledby', 'op-acess-titulo');
    painelEl.hidden = true;
    raizOp.appendChild(painelEl);

    renderizarPainel();

    btnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      abrirPainel();
    });

    painelEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const fechar = e.target.closest('[data-acess-fechar]');
      if (fechar) { abrirPainel(false); return; }

      const fBtn = e.target.closest('[data-acess-fonte]');
      if (fBtn) {
        const val = Number(fBtn.dataset.acessFonte);
        salvarPreferencias({ ...estado, tamanho_fonte: val }, `Tamanho da fonte ajustado para ${val} por cento.`);
        return;
      }

      const eBtn = e.target.closest('[data-acess-escala]');
      if (eBtn) {
        const val = Number(eBtn.dataset.acessEscala);
        salvarPreferencias({ ...estado, escala: val }, `Escala da interface ajustada para ${val} por cento.`);
        return;
      }

      if (e.target.closest('[data-acess-leitor]')) {
        const novo = !estado.leitor_tela;
        salvarPreferencias({ ...estado, leitor_tela: novo }, novo ? 'Modo compatível com leitor de tela ativado.' : 'Modo leitor de tela desativado.');
        return;
      }

      if (e.target.closest('[data-acess-contraste]')) {
        const novo = !estado.alto_contraste;
        salvarPreferencias({ ...estado, alto_contraste: novo }, novo ? 'Modo alto contraste ativado.' : 'Modo alto contraste desativado.');
        return;
      }

      if (e.target.closest('[data-acess-padrao]')) {
        salvarPreferencias({ ...PADRAO }, 'Configurações de acessibilidade restauradas ao padrão.');
      }
    });

    document.addEventListener('click', (e) => {
      if (painelEl && !painelEl.hidden && !painelEl.contains(e.target) && e.target !== btnEl) {
        painelEl.hidden = true;
        btnEl.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && painelEl && !painelEl.hidden) {
        abrirPainel(false);
      }
    });
  }

  async function inicializar() {
    const sessao = Ex.sessao();
    if (!sessao || sessao.perfil !== 'operador') return;
    montarControles();
    aplicar(PADRAO);
    try {
      const pref = await api('/acessibilidade');
      ultimoConfirmado = normalizarEstado(pref);
      aplicar(ultimoConfirmado);
    } catch (e) {
      definirStatusPainel(esc(e.message || 'Não foi possível carregar preferências salvas.'), true);
    }
  }

  window.ExOperadorAcessibilidade = {
    inicializar,
    anunciar,
    obterEstado: () => ({ ...estado }),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inicializar);
  } else {
    inicializar();
  }
})();

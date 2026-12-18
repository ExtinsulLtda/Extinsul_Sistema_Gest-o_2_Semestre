/* ==========================================================
   Acessibilidade Universal — Todas as telas e perfis
   (Login, Gerente, Operador e Motorista)
   - Leitor de tela por voz em Português do Brasil (SpeechSynthesis)
   - Persistência no banco vinculada a cada usuário (/api/acessibilidade)
   - Fallback local temporário com aviso claro em caso de falha no banco
   - Integração com posicionamento por usuário do botão VLibras
   ========================================================== */
(function () {
  'use strict';

  if (window.ExAcessibilidade) return;

  const FONTES = [100, 110, 120, 130, 140, 150];
  const ESCALAS = [90, 100, 110, 120];
  const TIPOS_FONTE = [
    { v: 'padrao', rotulo: 'Padrão' },
    { v: 'legivel', rotulo: 'Alta legibilidade' },
    { v: 'mono', rotulo: 'Monoespaçada' },
  ];
  const VELOCIDADES = [0.75, 1, 1.25, 1.5, 1.75, 2];

  const CHAVE_LOGIN = 'extinsul_acess_login';
  const PADRAO = Object.freeze({
    tamanho_fonte: 100,
    escala: 100,
    tipo_fonte: 'padrao',
    leitor_tela: false,
    velocidade_voz: 1,
    alto_contraste: false,
    vlibras_pos: null,
  });

  let estado = { ...PADRAO };
  let painelEl = null;
  let btnEl = null;
  let anuncioEl = null;
  let montado = false;
  let usuarioSincronizadoId = null;
  let sincronizacaoEmCurso = null;

  // Estado do leitor de voz (SpeechSynthesis pt-BR)
  let vozPausada = false;
  let vozFalando = false;
  let diagnosticoVoz = { suportado: false, temPortugues: false, vozesCarregadas: false, aviso: '' };
  let ultimaFala = { chave: '', ts: 0 };

  function sessaoAtual() {
    return window.Ex && typeof Ex.sessao === 'function' ? Ex.sessao() : null;
  }

  function chaveCache(sessao) {
    return sessao && sessao.id ? `extinsul_acess_user_${sessao.id}` : CHAVE_LOGIN;
  }

  function chavePendente(sessao) {
    return sessao && sessao.id ? `extinsul_acess_pendente_${sessao.id}` : null;
  }

  function normalizarPosVlibras(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const x = Number(raw.x_pct);
    const y = Number(raw.y_pct);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      x_pct: Math.round(Math.min(100, Math.max(0, x)) * 100) / 100,
      y_pct: Math.round(Math.min(100, Math.max(0, y)) * 100) / 100,
    };
  }

  function normalizarEstado(raw) {
    const fonte = FONTES.includes(Number(raw?.tamanho_fonte)) ? Number(raw.tamanho_fonte) : 100;
    const escala = ESCALAS.includes(Number(raw?.escala)) ? Number(raw.escala) : 100;
    const tipo = TIPOS_FONTE.some((t) => t.v === raw?.tipo_fonte) ? raw.tipo_fonte : 'padrao';
    const vel = VELOCIDADES.includes(Number(raw?.velocidade_voz)) ? Number(raw.velocidade_voz) : 1;
    return {
      tamanho_fonte: fonte,
      escala,
      tipo_fonte: tipo,
      leitor_tela: Boolean(raw?.leitor_tela),
      velocidade_voz: vel,
      alto_contraste: Boolean(raw?.alto_contraste),
      vlibras_pos: normalizarPosVlibras(raw?.vlibras_pos),
    };
  }

  function lerPendenteLocal(sessao) {
    const ch = chavePendente(sessao);
    if (!ch) return null;
    try {
      const raw = localStorage.getItem(ch);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.dados ? normalizarEstado(parsed.dados) : normalizarEstado(parsed);
    } catch {
      return null;
    }
  }

  function gravarPendenteLocal(sessao, pref) {
    const ch = chavePendente(sessao);
    if (!ch) return;
    try {
      localStorage.setItem(ch, JSON.stringify({
        dados: normalizarEstado(pref),
        salvo_local_em: new Date().toISOString(),
      }));
    } catch { /* ignora */ }
  }

  function limparPendenteLocal(sessao) {
    const ch = chavePendente(sessao);
    if (!ch) return;
    try { localStorage.removeItem(ch); } catch { /* ignora */ }
  }

  function lerCacheLocal(sessao = sessaoAtual()) {
    try {
      if (sessao && sessao.id) {
        const pend = lerPendenteLocal(sessao);
        if (pend) return pend;
        const u = localStorage.getItem(chaveCache(sessao));
        if (u) return normalizarEstado(JSON.parse(u));
        return null;
      }
      const l = localStorage.getItem(CHAVE_LOGIN);
      if (l) return normalizarEstado(JSON.parse(l));
    } catch { /* ignora */ }
    return null;
  }

  function gravarCacheLocal(pref, sessao = sessaoAtual()) {
    const norm = normalizarEstado(pref);
    try {
      localStorage.setItem(chaveCache(sessao), JSON.stringify(norm));
    } catch { /* ignora */ }
    return norm;
  }

  function anunciar(msg) {
    if (!anuncioEl || !msg) return;
    anuncioEl.textContent = '';
    requestAnimationFrame(() => {
      if (anuncioEl) anuncioEl.textContent = msg;
    });
  }

  /* ==========================================================
     LEITOR DE VOZ (SpeechSynthesis pt-BR)
     ========================================================== */
  function ehCampoSensivel(el) {
    if (!el || typeof el !== 'object') return false;
    if (el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      const tipo = String(el.getAttribute('type') || el.type || '').toLowerCase();
      const id = String(el.id || '').toLowerCase();
      const name = String(el.name || '').toLowerCase();
      const auto = String(el.getAttribute('autocomplete') || '').toLowerCase();
      if (tipo === 'password') return true;
      if (id === 'senha' || id === 'f_pin' || id.includes('pin') || id.includes('senha')) return true;
      if (name === 'pin' || name === 'atual' || name === 'novo' || name === 'confirma' || name.includes('senha')) return true;
      if (auto.includes('password')) return true;
    }
    if (el.dataset && el.dataset.sensivel === '1') return true;
    if (typeof el.closest === 'function' && el.closest('[data-sensivel="1"]')) return true;
    return false;
  }

  function rotuloDoCampo(el) {
    if (!el) return '';
    const aria = el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'));
    if (aria) return aria.trim();
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS && CSS.escape ? CSS.escape(el.id) : el.id}"]`);
      if (lbl && lbl.textContent) return lbl.textContent.trim();
    }
    const campo = el.closest && el.closest('.field, [data-campo], div');
    const lblInterno = campo && campo.querySelector('label');
    if (lblInterno && lblInterno.textContent) return lblInterno.textContent.trim();
    return el.getAttribute && el.getAttribute('placeholder') ? el.getAttribute('placeholder').trim() : 'Campo de texto';
  }

  function extrairTextoElemento(el) {
    if (!el || el.nodeType !== 1) return '';
    if (ehCampoSensivel(el)) {
      const rotulo = rotuloDoCampo(el) || 'PIN ou senha';
      return `${rotulo}. Campo protegido, o valor digitado não é lido.`;
    }
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      const rotulo = rotuloDoCampo(el);
      let valor = '';
      if (tag === 'SELECT') {
        const opt = el.options && el.options[el.selectedIndex];
        valor = opt ? opt.textContent.trim() : '';
      } else if (el.type === 'checkbox' || el.type === 'radio') {
        valor = el.checked ? 'marcado' : 'desmarcado';
      } else {
        valor = String(el.value || '').trim();
      }
      return [rotulo, valor].filter(Boolean).join(': ');
    }
    const aria = el.getAttribute('aria-label');
    if (aria && !el.querySelector('button, a, input')) return aria.trim();
    // Evita concatenar valores de campos sensíveis internos
    const clone = el.cloneNode(true);
    clone.querySelectorAll && clone.querySelectorAll('input, textarea').forEach((sub) => {
      if (ehCampoSensivel(sub)) sub.remove();
    });
    const txt = String(clone.textContent || aria || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    return txt.slice(0, 320);
  }

  function selecionarVozPortugues() {
    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      diagnosticoVoz = {
        suportado: false,
        temPortugues: false,
        vozesCarregadas: true,
        aviso: 'Este navegador ou aparelho não possui leitor de voz (SpeechSynthesis).',
      };
      return null;
    }
    const vozes = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    const ptBR = vozes.find((v) => /^pt[-_]?br$/i.test(String(v.lang || '')));
    const ptQualquer = ptBR || vozes.find((v) => /^pt([-_]|$)/i.test(String(v.lang || '')));
    const carregadas = vozes.length > 0;
    diagnosticoVoz = {
      suportado: true,
      temPortugues: Boolean(ptQualquer),
      vozesCarregadas: carregadas,
      aviso: carregadas && !ptQualquer
        ? 'Nenhuma voz em português (pt-BR) foi encontrada neste aparelho. Instale ou ative uma voz em Português nas configurações do dispositivo.'
        : '',
    };
    return ptQualquer || null;
  }

  function atualizarAvisoVozUI() {
    if (!painelEl) return;
    const avisoEl = painelEl.querySelector('#op-acess-voz-aviso');
    if (avisoEl) {
      const msg = diagnosticoVoz.aviso || '';
      avisoEl.textContent = msg;
      avisoEl.hidden = !msg;
    }
    const bPausar = painelEl.querySelector('[data-acess-voz-pausar]');
    if (bPausar) {
      bPausar.textContent = vozPausada ? 'Retomar' : 'Pausar';
      bPausar.disabled = !estado.leitor_tela || !diagnosticoVoz.suportado;
      bPausar.setAttribute('aria-pressed', String(vozPausada));
    }
    const bParar = painelEl.querySelector('[data-acess-voz-parar]');
    if (bParar) {
      bParar.disabled = !estado.leitor_tela || !diagnosticoVoz.suportado;
    }
  }

  function verificarVozesDisponiveis(notificarSeAusente = false) {
    const voz = selecionarVozPortugues();
    if (diagnosticoVoz.suportado && !diagnosticoVoz.vozesCarregadas && notificarSeAusente) {
      setTimeout(() => {
        selecionarVozPortugues();
        if (!diagnosticoVoz.vozesCarregadas) {
          diagnosticoVoz.aviso = 'Nenhuma voz em português (pt-BR) foi detectada neste aparelho. Verifique as configurações de voz do sistema.';
        }
        atualizarAvisoVozUI();
      }, 600);
    }
    atualizarAvisoVozUI();
    return voz;
  }

  function pararFala() {
    vozPausada = false;
    vozFalando = false;
    try {
      if (window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
        window.speechSynthesis.cancel();
      }
    } catch { /* ignora */ }
    atualizarAvisoVozUI();
  }

  function pausarOuRetomarFala() {
    const synth = window.speechSynthesis;
    if (!synth) return;
    try {
      if (vozPausada || synth.paused) {
        if (typeof synth.resume === 'function') synth.resume();
        vozPausada = false;
      } else if (vozFalando || synth.speaking) {
        if (typeof synth.pause === 'function') synth.pause();
        vozPausada = true;
      }
    } catch { /* ignora */ }
    atualizarAvisoVozUI();
  }

  function falar(texto, { forcar = false, interromper = true, chaveUnica = '' } = {}) {
    const limpa = String(texto || '').replace(/\s+/g, ' ').trim();
    if (!limpa) return false;
    if (!forcar && !estado.leitor_tela) return false;

    const agora = Date.now();
    const chave = chaveUnica || limpa;
    if (chave === ultimaFala.chave && agora - ultimaFala.ts < 300) return false;
    ultimaFala = { chave, ts: agora };

    anunciar(limpa);

    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      verificarVozesDisponiveis(true);
      return false;
    }

    const vozPt = selecionarVozPortugues();
    if (diagnosticoVoz.vozesCarregadas && !vozPt) {
      atualizarAvisoVozUI();
      return false;
    }

    try {
      if (interromper && typeof synth.cancel === 'function') {
        synth.cancel();
      }
      vozPausada = false;
      const utt = new window.SpeechSynthesisUtterance(limpa);
      utt.lang = (vozPt && vozPt.lang) || 'pt-BR';
      if (vozPt) utt.voice = vozPt;
      utt.rate = estado.velocidade_voz || 1;
      utt.onstart = () => {
        vozFalando = true;
        vozPausada = false;
        atualizarAvisoVozUI();
      };
      utt.onend = () => {
        vozFalando = false;
        vozPausada = false;
        atualizarAvisoVozUI();
      };
      utt.onerror = () => {
        vozFalando = false;
        vozPausada = false;
        atualizarAvisoVozUI();
      };
      synth.speak(utt);
      vozFalando = true;
      atualizarAvisoVozUI();
      return true;
    } catch {
      return false;
    }
  }

  function alvoLegivel(target) {
    if (!target || target.nodeType !== 1) return null;
    if (target.closest && target.closest('#vlibras-access-wrapper, [vw]')) return null;
    const interativo = target.closest('button, a, [role="button"], [role="menuitem"], .menu li, input, select, textarea, h1, h2, h3, h4, .tituloPagina, .boxTitulo, .cardTitulo, .mot-alerta-banner, .step-banner-ok, .login-status, .error-msg, .form-erro, .op-acess-status, .pec-sino-item');
    return interativo || null;
  }

  function vincularEventosLeitor() {
    if (window.__exLeitorEventosVinculados) return;
    window.__exLeitorEventosVinculados = true;

    if (window.speechSynthesis && typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        selecionarVozPortugues();
        atualizarAvisoVozUI();
      });
    } else if (window.speechSynthesis && 'onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = () => {
        selecionarVozPortugues();
        atualizarAvisoVozUI();
      };
    }

    document.addEventListener('focusin', (e) => {
      if (!estado.leitor_tela) return;
      const el = alvoLegivel(e.target);
      if (!el) return;
      const txt = extrairTextoElemento(el);
      if (txt) falar(txt, { chaveUnica: `foco:${el.id || txt}` });
    }, true);

    document.addEventListener('click', (e) => {
      if (!estado.leitor_tela) return;
      const el = alvoLegivel(e.target);
      if (!el) return;
      // Evita sobrescrever a fala de mudança do próprio controle de acessibilidade que será anunciada pelo salvarPreferencias
      if (el.closest && el.closest('[data-acess-leitor], [data-acess-voz-pausar], [data-acess-voz-parar]')) return;
      const txt = extrairTextoElemento(el);
      if (txt) falar(txt, { chaveUnica: `foco:${el.id || txt}` });
    }, true);

    window.addEventListener('ex:mensagem-acessibilidade', (e) => {
      if (!estado.leitor_tela) return;
      const det = e && e.detail ? e.detail : {};
      const texto = String(det.texto || '').trim();
      if (!texto) return;
      falar(texto, { interromper: det.tipo !== 'toast', chaveUnica: `msg:${texto}` });
    });

    // Observa novos avisos ou erros inseridos diretamente no DOM
    if (typeof window.MutationObserver === 'function' && document.body) {
      const obs = new window.MutationObserver((muts) => {
        if (!estado.leitor_tela) return;
        for (const m of muts) {
          if (m.type === 'attributes' && m.target && m.target.classList && (m.target.classList.contains('error-msg') || m.target.id === 'lockout-banner')) {
            if (!m.target.hidden && (m.target.classList.contains('show') || m.target.id === 'lockout-banner')) {
              const t = extrairTextoElemento(m.target);
              if (t) falar(t, { chaveUnica: `dom:${t}` });
            }
          }
          if (m.addedNodes && m.addedNodes.length) {
            m.addedNodes.forEach((n) => {
              if (!n || n.nodeType !== 1) return;
              if (n.matches && n.matches('.mot-alerta-banner, .pec-sino-painel, [role="alert"]')) {
                const t = extrairTextoElemento(n);
                if (t) falar(t, { interromper: false, chaveUnica: `dom:${t}` });
              }
            });
          }
        }
      });
      obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    }
  }

  /* ==========================================================
     APLICAÇÃO VISUAL (Fonte, Tipo de Fonte, Espaçamento, Contraste)
     ========================================================== */
  const PILHAS_FONTE = {
    padrao: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
    legivel: "'Atkinson Hyperlegible', 'Verdana', 'Tahoma', 'Segoe UI', sans-serif",
    mono: "'JetBrains Mono', 'Consolas', 'Courier New', monospace",
  };

  function aplicar(pref = estado) {
    estado = normalizarEstado(pref);
    const body = document.body;
    if (!body) return;
    const fatorEscala = (estado.escala / 100).toFixed(2);
    const fatorFonte = (estado.tamanho_fonte / 100).toFixed(2);
    const pctFonte = `${estado.tamanho_fonte}%`;
    const pilhaFonte = PILHAS_FONTE[estado.tipo_fonte] || PILHAS_FONTE.padrao;

    body.classList.add('op-painel', 'ex-acess-ativo');
    body.style.setProperty('--op-fonte-pct', pctFonte);
    body.style.setProperty('--op-fonte-fator', fatorFonte);
    body.style.setProperty('--op-escala-fator', fatorEscala);
    body.style.setProperty('--op-fonte-familia', pilhaFonte);
    body.dataset.tipoFonte = estado.tipo_fonte;
    body.classList.toggle('op-alto-contraste', estado.alto_contraste);
    body.classList.toggle('op-leitor-tela', estado.leitor_tela);
    body.classList.toggle('op-fonte-legivel', estado.tipo_fonte === 'legivel');
    body.classList.toggle('op-fonte-mono', estado.tipo_fonte === 'mono');

    ['login', 'gerente', 'operador', 'motorista'].forEach((idRaiz) => {
      const el = document.getElementById(idRaiz);
      if (!el) return;
      el.classList.toggle('op-alto-contraste', estado.alto_contraste);
      el.classList.toggle('op-leitor-tela', estado.leitor_tela);
    });

    const paginaEl = document.getElementById('pagina');
    if (paginaEl) {
      if (estado.leitor_tela) {
        paginaEl.setAttribute('role', 'region');
        paginaEl.setAttribute('aria-label', 'Conteúdo principal do painel');
      } else {
        paginaEl.removeAttribute('role');
        paginaEl.removeAttribute('aria-label');
      }
    }

    if (!estado.leitor_tela) {
      pararFala();
    } else {
      selecionarVozPortugues();
    }

    atualizarPainel();

    try {
      window.dispatchEvent(new CustomEvent('ex:vlibras-pos-atualizada', { detail: { pos: estado.vlibras_pos } }));
    } catch { /* ignora */ }
  }

  /* ==========================================================
     PAINEL DE ACESSIBILIDADE
     ========================================================== */
  function renderizarPainel() {
    if (!painelEl) return;
    const sessao = sessaoAtual();
    const subtitulo = sessao && sessao.id
      ? 'Configurações salvas no seu usuário.'
      : 'Configurações aplicadas na tela de acesso.';

    painelEl.innerHTML = `
      <div class="op-acess-cab">
        <div>
          <h3 id="op-acess-titulo">Acessibilidade</h3>
          <p class="op-acess-sub">${subtitulo}</p>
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
            <span>Tipo de fonte</span>
            <strong data-acess-tipo-val>${(TIPOS_FONTE.find((t) => t.v === estado.tipo_fonte) || TIPOS_FONTE[0]).rotulo}</strong>
          </div>
          <div class="op-acess-opcoes op-acess-opcoes-3" role="group" aria-label="Tipo de fonte">
            ${TIPOS_FONTE.map((t) => `
              <button type="button" class="op-acess-opt${estado.tipo_fonte === t.v ? ' ativo' : ''}"
                      data-acess-tipo="${t.v}" aria-pressed="${estado.tipo_fonte === t.v}">
                ${t.rotulo}
              </button>
            `).join('')}
          </div>
        </div>

        <div class="op-acess-grupo">
          <div class="op-acess-rotulo">
            <span>Espaçamento de textos e botões</span>
            <strong data-acess-escala-val>${estado.escala}%</strong>
          </div>
          <div class="op-acess-opcoes op-acess-opcoes-4" role="group" aria-label="Espaçamento de textos e botões">
            ${ESCALAS.map((e) => `
              <button type="button" class="op-acess-opt${estado.escala === e ? ' ativo' : ''}"
                      data-acess-escala="${e}" aria-pressed="${estado.escala === e}">
                ${e}%
              </button>
            `).join('')}
          </div>
        </div>

        <div class="op-acess-voz-box">
          <button type="button" class="op-acess-toggle${estado.leitor_tela ? ' ativo' : ''}"
                  data-acess-leitor aria-pressed="${estado.leitor_tela}">
            <div>
              <strong>Leitor de tela por voz</strong>
              <span>Lê botões, títulos, campos e avisos em Português (nunca lê PIN ou senha).</span>
            </div>
            <span class="op-acess-chave" aria-hidden="true">${estado.leitor_tela ? 'Ativo' : 'Desativado'}</span>
          </button>

          <div class="op-acess-voz-controles" role="group" aria-label="Controles de reprodução da voz">
            <button type="button" class="btn btn-sm" data-acess-voz-pausar aria-pressed="${vozPausada}" ${!estado.leitor_tela ? 'disabled' : ''}>
              ${vozPausada ? 'Retomar' : 'Pausar'}
            </button>
            <button type="button" class="btn btn-sm" data-acess-voz-parar ${!estado.leitor_tela ? 'disabled' : ''}>
              Parar
            </button>
          </div>

          <div class="op-acess-grupo op-acess-voz-vel">
            <div class="op-acess-rotulo">
              <span>Velocidade da voz</span>
              <strong data-acess-vel-val>${estado.velocidade_voz}x</strong>
            </div>
            <div class="op-acess-opcoes" role="group" aria-label="Velocidade da voz">
              ${VELOCIDADES.map((v) => `
                <button type="button" class="op-acess-opt${estado.velocidade_voz === v ? ' ativo' : ''}"
                        data-acess-vel="${v}" aria-pressed="${estado.velocidade_voz === v}">
                  ${v}x
                </button>
              `).join('')}
            </div>
          </div>

          <div class="op-acess-voz-aviso" id="op-acess-voz-aviso" role="alert" hidden></div>
        </div>

        <div class="op-acess-toggles">
          <button type="button" class="op-acess-toggle${estado.alto_contraste ? ' ativo' : ''}"
                  data-acess-contraste aria-pressed="${estado.alto_contraste}">
            <div>
              <strong>Modo alto contraste</strong>
              <span>Fundo escuro com bordas nítidas e destaque amarelo.</span>
            </div>
            <span class="op-acess-chave" aria-hidden="true">${estado.alto_contraste ? 'Ativo' : 'Desativado'}</span>
          </button>
        </div>

        <div class="op-acess-vlibras-linha">
          <span>Botão VLibras (arrastável)</span>
          <button type="button" class="btn btn-sm" data-acess-vlibras-reset>Voltar à posição original</button>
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
    const sessao = sessaoAtual();
    const sub = painelEl.querySelector('.op-acess-sub');
    if (sub) {
      sub.textContent = sessao && sessao.id
        ? 'Configurações salvas no seu usuário.'
        : 'Configurações aplicadas na tela de acesso.';
    }

    const fVal = painelEl.querySelector('[data-acess-fonte-val]');
    if (fVal) fVal.textContent = `${estado.tamanho_fonte}%`;
    const eVal = painelEl.querySelector('[data-acess-escala-val]');
    if (eVal) eVal.textContent = `${estado.escala}%`;
    const tVal = painelEl.querySelector('[data-acess-tipo-val]');
    if (tVal) tVal.textContent = (TIPOS_FONTE.find((t) => t.v === estado.tipo_fonte) || TIPOS_FONTE[0]).rotulo;
    const vVal = painelEl.querySelector('[data-acess-vel-val]');
    if (vVal) vVal.textContent = `${estado.velocidade_voz}x`;

    painelEl.querySelectorAll('[data-acess-fonte]').forEach((b) => {
      const ativo = Number(b.dataset.acessFonte) === estado.tamanho_fonte;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    });
    painelEl.querySelectorAll('[data-acess-tipo]').forEach((b) => {
      const ativo = b.dataset.acessTipo === estado.tipo_fonte;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    });
    painelEl.querySelectorAll('[data-acess-escala]').forEach((b) => {
      const ativo = Number(b.dataset.acessEscala) === estado.escala;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    });
    painelEl.querySelectorAll('[data-acess-vel]').forEach((b) => {
      const ativo = Number(b.dataset.acessVel) === estado.velocidade_voz;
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

    atualizarAvisoVozUI();
  }

  function definirStatusPainel(texto, erro = false) {
    const el = painelEl && painelEl.querySelector('#op-acess-status');
    if (!el) return;
    el.textContent = texto || '';
    el.classList.toggle('erro', Boolean(erro));
    el.classList.toggle('visivel', Boolean(texto));
  }

  /* ==========================================================
     PERSISTÊNCIA NO BANCO POR USUÁRIO + CÓPIA LOCAL TEMPORÁRIA
     ========================================================== */
  let versaoDesejada = 0;
  let envioEmCurso = null;

  function payloadDe(pref) {
    const n = normalizarEstado(pref);
    return {
      tamanho_fonte: n.tamanho_fonte,
      escala: n.escala,
      tipo_fonte: n.tipo_fonte,
      leitor_tela: n.leitor_tela,
      velocidade_voz: n.velocidade_voz,
      alto_contraste: n.alto_contraste,
      vlibras_pos: n.vlibras_pos,
    };
  }

  async function salvarPreferencias(proximo, msgAnuncio, { silencioso = false } = {}) {
    const sessao = sessaoAtual();
    const norm = gravarCacheLocal(proximo, sessao);
    aplicar(norm);

    if (msgAnuncio) {
      anunciar(msgAnuncio);
      if (norm.leitor_tela) {
        falar(msgAnuncio, { chaveUnica: `pref:${msgAnuncio}` });
      }
    }

    if (!sessao || !sessao.id || !(window.Ex && Ex.api)) {
      if (!silencioso) definirStatusPainel('Preferências aplicadas neste aparelho.', false);
      return;
    }

    gravarPendenteLocal(sessao, norm);
    versaoDesejada += 1;
    const alvoVersao = versaoDesejada;
    if (!silencioso) definirStatusPainel('Salvando preferências no banco…', false);

    if (envioEmCurso) return envioEmCurso;

    envioEmCurso = (async () => {
      let versaoEnviada = 0;
      try {
        while (versaoEnviada < versaoDesejada) {
          versaoEnviada = versaoDesejada;
          const r = await Ex.api('/acessibilidade', {
            method: 'PUT',
            body: payloadDe(estado),
          });
          if (r && r.preferencias) {
            const salvo = gravarCacheLocal(r.preferencias, sessao);
            limparPendenteLocal(sessao);
            if (versaoEnviada === versaoDesejada) aplicar(salvo);
          } else {
            limparPendenteLocal(sessao);
          }
        }
        if (alvoVersao <= versaoDesejada && !silencioso) {
          definirStatusPainel('Preferências salvas no banco para este usuário.', false);
        }
      } catch (e) {
        // Mantém a escolha do usuário na cópia local temporária e avisa com clareza
        gravarPendenteLocal(sessao, estado);
        gravarCacheLocal(estado, sessao);
        const avisoErro = `Banco indisponível (${(e && e.message) || 'erro de conexão'}). Cópia local temporária mantida sem perder sua escolha.`;
        definirStatusPainel(avisoErro, true);
        if (window.Ex && Ex.toast) Ex.toast(avisoErro, true);
      } finally {
        envioEmCurso = null;
      }
    })();

    return envioEmCurso;
  }

  async function sincronizarComServidor(sessao = sessaoAtual()) {
    if (!sessao || !sessao.id || !(window.Ex && Ex.api)) return;
    if (sincronizacaoEmCurso && usuarioSincronizadoId === sessao.id) return sincronizacaoEmCurso;
    usuarioSincronizadoId = sessao.id;

    sincronizacaoEmCurso = (async () => {
      const pendente = lerPendenteLocal(sessao);
      if (pendente) {
        aplicar(pendente);
        try {
          const r = await Ex.api('/acessibilidade', {
            method: 'PUT',
            body: payloadDe(pendente),
          });
          if (r && r.preferencias) {
            const salvo = gravarCacheLocal(r.preferencias, sessao);
            limparPendenteLocal(sessao);
            aplicar(salvo);
            definirStatusPainel('Alterações locais sincronizadas com o banco.', false);
          }
        } catch (e) {
          const avisoErro = `Usando cópia local temporária (${(e && e.message) || 'falha no banco'}).`;
          definirStatusPainel(avisoErro, true);
        }
        return;
      }

      const cached = lerCacheLocal(sessao);
      if (cached) aplicar(cached);

      try {
        const pref = await Ex.api('/acessibilidade', { ignorarExpiracao: true });
        if (versaoDesejada === 0 && !lerPendenteLocal(sessao)) {
          const salvo = gravarCacheLocal(pref, sessao);
          aplicar(salvo);
        }
      } catch (e) {
        const msg = (e && e.message) || 'Não foi possível carregar preferências salvas no banco.';
        definirStatusPainel(msg, true);
      }
    })().finally(() => {
      sincronizacaoEmCurso = null;
    });

    return sincronizacaoEmCurso;
  }

  function abrirPainel(abrir) {
    if (!painelEl || !btnEl) return;
    const mostrar = abrir === undefined ? painelEl.hidden : Boolean(abrir);
    painelEl.hidden = !mostrar;
    btnEl.setAttribute('aria-expanded', String(mostrar));
    if (mostrar) {
      verificarVozesDisponiveis(estado.leitor_tela);
      if (!painelEl.querySelector('#op-acess-status')?.classList.contains('erro')) {
        definirStatusPainel('', false);
      }
      const foco = painelEl.querySelector('[data-acess-fonte].ativo') || painelEl.querySelector('.op-acess-fechar');
      if (foco) foco.focus();
    } else {
      btnEl.focus();
    }
  }

  function montarControles() {
    if (montado || document.getElementById('op-btn-acessibilidade') || !document.body) return;
    montado = true;

    anuncioEl = document.createElement('div');
    anuncioEl.id = 'op-anuncio-leitor';
    anuncioEl.className = 'op-sr-only';
    anuncioEl.setAttribute('aria-live', 'polite');
    anuncioEl.setAttribute('aria-atomic', 'true');
    document.body.appendChild(anuncioEl);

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
    document.body.appendChild(btnEl);

    painelEl = document.createElement('section');
    painelEl.id = 'op-painel-acessibilidade';
    painelEl.className = 'op-acess-painel no-print';
    painelEl.setAttribute('role', 'dialog');
    painelEl.setAttribute('aria-modal', 'false');
    painelEl.setAttribute('aria-labelledby', 'op-acess-titulo');
    painelEl.hidden = true;
    document.body.appendChild(painelEl);

    renderizarPainel();

    btnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      abrirPainel();
    });

    painelEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('[data-acess-fechar]')) { abrirPainel(false); return; }

      const fBtn = e.target.closest('[data-acess-fonte]');
      if (fBtn) {
        const val = Number(fBtn.dataset.acessFonte);
        salvarPreferencias({ ...estado, tamanho_fonte: val }, `Tamanho da fonte ajustado para ${val} por cento.`);
        return;
      }

      const tBtn = e.target.closest('[data-acess-tipo]');
      if (tBtn) {
        const val = tBtn.dataset.acessTipo;
        const nome = (TIPOS_FONTE.find((x) => x.v === val) || TIPOS_FONTE[0]).rotulo;
        salvarPreferencias({ ...estado, tipo_fonte: val }, `Tipo de fonte alterado para ${nome}.`);
        return;
      }

      const eBtn = e.target.closest('[data-acess-escala]');
      if (eBtn) {
        const val = Number(eBtn.dataset.acessEscala);
        salvarPreferencias({ ...estado, escala: val }, `Espaçamento ajustado para ${val} por cento.`);
        return;
      }

      const vBtn = e.target.closest('[data-acess-vel]');
      if (vBtn) {
        const val = Number(vBtn.dataset.acessVel);
        salvarPreferencias({ ...estado, velocidade_voz: val }, `Velocidade da voz ajustada para ${val} vezes.`);
        return;
      }

      if (e.target.closest('[data-acess-leitor]')) {
        const novo = !estado.leitor_tela;
        if (novo) {
          verificarVozesDisponiveis(true);
        } else {
          pararFala();
        }
        salvarPreferencias(
          { ...estado, leitor_tela: novo },
          novo ? 'Leitor de tela por voz ativado em português.' : 'Leitor de tela por voz desativado.',
        );
        return;
      }

      if (e.target.closest('[data-acess-voz-pausar]')) {
        pausarOuRetomarFala();
        return;
      }

      if (e.target.closest('[data-acess-voz-parar]')) {
        pararFala();
        return;
      }

      if (e.target.closest('[data-acess-contraste]')) {
        const novo = !estado.alto_contraste;
        salvarPreferencias({ ...estado, alto_contraste: novo }, novo ? 'Modo alto contraste ativado.' : 'Modo alto contraste desativado.');
        return;
      }

      if (e.target.closest('[data-acess-vlibras-reset]')) {
        salvarPreferencias(
          { ...estado, vlibras_pos: null },
          'Posição do botão VLibras restaurada ao local original.',
        );
        return;
      }

      if (e.target.closest('[data-acess-padrao]')) {
        pararFala();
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
    montarControles();
    vincularEventosLeitor();
    verificarVozesDisponiveis(false);

    if (!window.__exAcessSessaoListener) {
      window.__exAcessSessaoListener = true;
      window.addEventListener('ex:sessao-atualizada', (ev) => {
        const s = (ev && ev.detail) || sessaoAtual();
        if (s && s.id) sincronizarComServidor(s);
      });
    }

    const sessao = sessaoAtual();
    const cached = lerCacheLocal(sessao);
    aplicar(cached || PADRAO);

    if (sessao && sessao.id) {
      await sincronizarComServidor(sessao);
    }
  }

  window.ExAcessibilidade = {
    inicializar,
    aplicar,
    anunciar,
    falar,
    pararFala,
    pausarOuRetomarFala,
    ehCampoSensivel,
    verificarVozesDisponiveis,
    definirPosicaoVlibras(pos) {
      const posNorm = normalizarPosVlibras(pos);
      return salvarPreferencias({ ...estado, vlibras_pos: posNorm }, '', { silencioso: true });
    },
    obterPosicaoVlibras: () => (estado.vlibras_pos ? { ...estado.vlibras_pos } : null),
    obterEstado: () => ({ ...estado, vlibras_pos: estado.vlibras_pos ? { ...estado.vlibras_pos } : null }),
    obterDiagnosticoVoz: () => ({ ...diagnosticoVoz }),
  };
  window.ExOperadorAcessibilidade = window.ExAcessibilidade;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inicializar);
  } else {
    inicializar();
  }
})();

/* ==========================================================
   Inicialização única e controle arrastável do VLibras
   - Carrega o widget uma única vez por documento (sem duplicar em rotas SPA)
   - Suporta Shadow DOM oficial (#vlibras-access-wrapper) e fallback [vw].enabled
   - Arrastável com mouse, toque e ponteiro sem abrir o widget durante o arraste
   - Mantém sempre dentro da área visível e evita sobreposição com FAB, sino e ações
   - Salva e restaura posição por usuário via ExAcessibilidade
   ========================================================== */
(function () {
  'use strict';

  const MARGEM_BORDA = 8;
  const GAP_PADRAO = 14;
  const LIMIAR_ARRASTE = 6;

  let alvoAtual = null; // { tipo: 'shadow'|'vw', caixa, alca, shadowRoot? }
  let suprimirCliqueAte = 0;
  let observadorDom = null;
  let rafResize = null;

  function obterAlvoVlibras() {
    const wrapper = document.getElementById('vlibras-access-wrapper');
    if (wrapper && wrapper.shadowRoot) {
      const access = wrapper.shadowRoot.getElementById('vlibras-access');
      const botao = wrapper.shadowRoot.getElementById('vlibras-button') || access;
      if (access) {
        return { tipo: 'shadow', wrapper, caixa: access, alca: botao, shadowRoot: wrapper.shadowRoot };
      }
    }
    const vw = document.querySelector('[vw].enabled');
    if (vw) {
      const btn = vw.querySelector('[vw-access-button]') || vw;
      return { tipo: 'vw', wrapper: vw, caixa: vw, alca: btn, shadowRoot: null };
    }
    return null;
  }

  function injetarEstiloShadow(shadowRoot) {
    if (!shadowRoot || shadowRoot.getElementById('ex-vlibras-drag-css')) return;
    const style = document.createElement('style');
    style.id = 'ex-vlibras-drag-css';
    style.textContent = `
      #vlibras-access.ex-vlibras-posicionado {
        position: fixed !important;
        right: auto !important;
        bottom: auto !important;
        transform: none !important;
        margin: 0 !important;
        z-index: 1190 !important;
        touch-action: none !important;
      }
      #vlibras-access.ex-vlibras-posicionado #vlibras-button {
        cursor: grab !important;
        touch-action: none !important;
        user-select: none !important;
      }
      #vlibras-access.ex-vlibras-arrastando #vlibras-button {
        cursor: grabbing !important;
      }
    `;
    shadowRoot.appendChild(style);
  }

  function medidasElemento(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return { w: 44, h: 44 };
    const r = el.getBoundingClientRect();
    return {
      w: r.width > 10 ? Math.round(r.width) : 44,
      h: r.height > 10 ? Math.round(r.height) : 44,
    };
  }

  function retangulosProibidos() {
    const lista = [];
    const seletores = [
      '#op-btn-acessibilidade',
      '#mot-sino-btn',
      '.pec-sino-btn',
      '.btnMenu',
    ];
    seletores.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        if (!el || el.hidden) return;
        const cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          lista.push({
            left: r.left - 8,
            top: r.top - 8,
            right: r.right + 8,
            bottom: r.bottom + 8,
          });
        }
      });
    });
    return lista;
  }

  function colide(x, y, w, h, zona) {
    const right = x + w;
    const bottom = y + h;
    return !(right <= zona.left || x >= zona.right || bottom <= zona.top || y >= zona.bottom);
  }

  function colideComAlgumaZona(x, y, w, h, zonas) {
    return zonas.some((z) => colide(x, y, w, h, z));
  }

  function clampViewport(x, y, w, h) {
    const vw = window.innerWidth || document.documentElement.clientWidth || 375;
    const vh = window.innerHeight || document.documentElement.clientHeight || 667;
    const minX = MARGEM_BORDA;
    const minY = MARGEM_BORDA;
    const maxX = Math.max(minX, vw - w - MARGEM_BORDA);
    const maxY = Math.max(minY, vh - h - MARGEM_BORDA);
    return {
      x: Math.min(maxX, Math.max(minX, x)),
      y: Math.min(maxY, Math.max(minY, y)),
      minX,
      minY,
      maxX,
      maxY,
      vw,
      vh,
    };
  }

  function ajustarPosicaoSegura(x, y, w, h) {
    const c = clampViewport(x, y, w, h);
    const zonas = retangulosProibidos();
    if (!colideComAlgumaZona(c.x, c.y, w, h, zonas)) {
      return { x: Math.round(c.x), y: Math.round(c.y), limites: c };
    }

    // Tenta deslocar para a posição livre mais próxima sem sobrepor controles fixos
    let melhor = { x: c.x, y: c.y, dist: Infinity };
    for (const z of zonas) {
      if (!colide(c.x, c.y, w, h, z)) continue;
      const candidatos = [
        { x: c.x, y: z.top - h - 2 },
        { x: c.x, y: z.bottom + 2 },
        { x: z.left - w - 2, y: c.y },
        { x: z.right + 2, y: c.y },
      ];
      for (const cand of candidatos) {
        const cl = clampViewport(cand.x, cand.y, w, h);
        if (!colideComAlgumaZona(cl.x, cl.y, w, h, zonas)) {
          const dist = Math.hypot(cl.x - c.x, cl.y - c.y);
          if (dist < melhor.dist) {
            melhor = { x: cl.x, y: cl.y, dist };
          }
        }
      }
    }

    if (Number.isFinite(melhor.dist)) {
      return { x: Math.round(melhor.x), y: Math.round(melhor.y), limites: c };
    }

    // Varredura em grade segura como último recurso
    for (let yy = c.maxY; yy >= c.minY; yy -= Math.max(24, h)) {
      for (let xx = c.maxX; xx >= c.minX; xx -= Math.max(24, w)) {
        const cl = clampViewport(xx, yy, w, h);
        if (!colideComAlgumaZona(cl.x, cl.y, w, h, zonas)) {
          return { x: Math.round(cl.x), y: Math.round(cl.y), limites: c };
        }
      }
    }

    return { x: Math.round(c.x), y: Math.round(c.y), limites: c };
  }

  function posicaoPadrao(w, h) {
    const vw = window.innerWidth || document.documentElement.clientWidth || 375;
    const vh = window.innerHeight || document.documentElement.clientHeight || 667;
    const fab = document.getElementById('op-btn-acessibilidade');
    if (fab) {
      const fr = fab.getBoundingClientRect();
      if (fr.width > 0 && fr.height > 0) {
        const xAlvo = fr.right - w;
        const yAlvo = fr.top - h - GAP_PADRAO;
        return ajustarPosicaoSegura(xAlvo, yAlvo, w, h);
      }
    }
    const direita = vw <= 600 ? 14 : 18;
    const fabH = vw <= 600 ? 48 : 52;
    const bottomFab = vw <= 600 ? 14 : 18;
    return ajustarPosicaoSegura(vw - direita - w, vh - bottomFab - fabH - GAP_PADRAO - h, w, h);
  }

  function aplicarCoordenadas(x, y) {
    const alvo = alvoAtual || obterAlvoVlibras();
    if (!alvo || !alvo.caixa) return;
    alvoAtual = alvo;
    if (alvo.shadowRoot) injetarEstiloShadow(alvo.shadowRoot);
    alvo.caixa.classList.add('ex-vlibras-posicionado');
    alvo.caixa.style.setProperty('position', 'fixed', 'important');
    alvo.caixa.style.setProperty('left', `${Math.round(x)}px`, 'important');
    alvo.caixa.style.setProperty('top', `${Math.round(y)}px`, 'important');
    alvo.caixa.style.setProperty('right', 'auto', 'important');
    alvo.caixa.style.setProperty('bottom', 'auto', 'important');
    alvo.caixa.style.setProperty('transform', 'none', 'important');
  }

  function aplicarPosicaoSalva(posSalva) {
    const alvo = obterAlvoVlibras();
    if (!alvo || !alvo.caixa) return;
    alvoAtual = alvo;
    const { w, h } = medidasElemento(alvo.alca || alvo.caixa);

    let pos;
    if (posSalva && Number.isFinite(Number(posSalva.x_pct)) && Number.isFinite(Number(posSalva.y_pct))) {
      const lim = clampViewport(0, 0, w, h);
      const xBruto = lim.minX + ((lim.maxX - lim.minX) * Number(posSalva.x_pct)) / 100;
      const yBruto = lim.minY + ((lim.maxY - lim.minY) * Number(posSalva.y_pct)) / 100;
      pos = ajustarPosicaoSegura(xBruto, yBruto, w, h);
    } else {
      pos = posicaoPadrao(w, h);
    }
    aplicarCoordenadas(pos.x, pos.y);
  }

  function converterParaPorcentagem(x, y, w, h) {
    const lim = clampViewport(x, y, w, h);
    const spanX = Math.max(1, lim.maxX - lim.minX);
    const spanY = Math.max(1, lim.maxY - lim.minY);
    return {
      x_pct: Math.round((((lim.x - lim.minX) / spanX) * 100) * 100) / 100,
      y_pct: Math.round((((lim.y - lim.minY) / spanY) * 100) * 100) / 100,
    };
  }

  function vincularArraste(alvo) {
    if (!alvo || !alvo.alca || alvo.alca.__exArrasteVinculado) return;
    alvo.alca.__exArrasteVinculado = true;
    alvoAtual = alvo;

    if (alvo.shadowRoot) injetarEstiloShadow(alvo.shadowRoot);

    let ativo = false;
    let arrastando = false;
    let startX = 0;
    let startY = 0;
    let baseX = 0;
    let baseY = 0;
    let ultimoX = 0;
    let ultimoY = 0;
    let tam = { w: 44, h: 44 };

    function ponto(ev) {
      if (ev.touches && ev.touches[0]) return { x: ev.touches[0].clientX, y: ev.touches[0].clientY };
      if (ev.changedTouches && ev.changedTouches[0]) return { x: ev.changedTouches[0].clientX, y: ev.changedTouches[0].clientY };
      return { x: ev.clientX, y: ev.clientY };
    }

    function aoIniciar(ev) {
      if (ev.button !== undefined && ev.button !== 0) return;
      const p = ponto(ev);
      const r = alvo.caixa.getBoundingClientRect();
      tam = medidasElemento(alvo.alca || alvo.caixa);
      ativo = true;
      arrastando = false;
      startX = p.x;
      startY = p.y;
      baseX = r.left;
      baseY = r.top;
      ultimoX = r.left;
      ultimoY = r.top;
    }

    function aoMover(ev) {
      if (!ativo) return;
      const p = ponto(ev);
      const dx = p.x - startX;
      const dy = p.y - startY;
      if (!arrastando && Math.hypot(dx, dy) >= LIMIAR_ARRASTE) {
        arrastando = true;
        alvo.caixa.classList.add('ex-vlibras-arrastando');
      }
      if (!arrastando) return;
      if (ev.cancelable) ev.preventDefault();
      const cl = clampViewport(baseX + dx, baseY + dy, tam.w, tam.h);
      ultimoX = cl.x;
      ultimoY = cl.y;
      aplicarCoordenadas(ultimoX, ultimoY);
    }

    function aoSoltar() {
      if (!ativo) return;
      ativo = false;
      alvo.caixa.classList.remove('ex-vlibras-arrastando');
      if (!arrastando) return;
      arrastando = false;
      suprimirCliqueAte = Date.now() + 350;

      const segura = ajustarPosicaoSegura(ultimoX, ultimoY, tam.w, tam.h);
      aplicarCoordenadas(segura.x, segura.y);
      const pct = converterParaPorcentagem(segura.x, segura.y, tam.w, tam.h);
      if (window.ExAcessibilidade && typeof window.ExAcessibilidade.definirPosicaoVlibras === 'function') {
        window.ExAcessibilidade.definirPosicaoVlibras(pct);
      }
    }

    alvo.alca.addEventListener('click', (ev) => {
      if (Date.now() < suprimirCliqueAte) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    }, true);

    if (typeof window.PointerEvent === 'function') {
      alvo.alca.addEventListener('pointerdown', aoIniciar, { passive: true });
      window.addEventListener('pointermove', aoMover, { passive: false });
      window.addEventListener('pointerup', aoSoltar, { passive: true });
      window.addEventListener('pointercancel', aoSoltar, { passive: true });
    } else {
      alvo.alca.addEventListener('mousedown', aoIniciar, { passive: true });
      window.addEventListener('mousemove', aoMover, { passive: false });
      window.addEventListener('mouseup', aoSoltar, { passive: true });
      alvo.alca.addEventListener('touchstart', aoIniciar, { passive: true });
      window.addEventListener('touchmove', aoMover, { passive: false });
      window.addEventListener('touchend', aoSoltar, { passive: true });
      window.addEventListener('touchcancel', aoSoltar, { passive: true });
    }
  }

  function sincronizarAlvo() {
    const alvo = obterAlvoVlibras();
    if (!alvo) return null;
    vincularArraste(alvo);
    const pos = window.ExAcessibilidade && typeof window.ExAcessibilidade.obterPosicaoVlibras === 'function'
      ? window.ExAcessibilidade.obterPosicaoVlibras()
      : null;
    aplicarPosicaoSalva(pos);
    return alvo;
  }

  function iniciarControlador() {
    if (window.__exVlibrasControladorAtivo) return;
    window.__exVlibrasControladorAtivo = true;

    window.addEventListener('ex:vlibras-pos-atualizada', (ev) => {
      const pos = ev && ev.detail ? ev.detail.pos : null;
      aplicarPosicaoSalva(pos);
    });

    window.addEventListener('resize', () => {
      if (rafResize) cancelAnimationFrame(rafResize);
      rafResize = requestAnimationFrame(() => {
        const pos = window.ExAcessibilidade && typeof window.ExAcessibilidade.obterPosicaoVlibras === 'function'
          ? window.ExAcessibilidade.obterPosicaoVlibras()
          : null;
        aplicarPosicaoSalva(pos);
      });
    });

    const tentar = () => {
      const alvo = sincronizarAlvo();
      if (alvo && alvo.tipo === 'shadow') {
        if (observadorDom) {
          observadorDom.disconnect();
          observadorDom = null;
        }
        return true;
      }
      return false;
    };

    if (!tentar() && typeof window.MutationObserver === 'function' && document.body) {
      observadorDom = new window.MutationObserver(() => tentar());
      observadorDom.observe(document.body, { childList: true, subtree: true });
    }
    setTimeout(tentar, 250);
    setTimeout(tentar, 900);
    setTimeout(tentar, 2000);
  }

  function iniciarWidget() {
    try {
      const jaTemWrapper = Boolean(document.getElementById('vlibras-access-wrapper'));
      if (!window.__exVlibrasIniciado && !jaTemWrapper && window.VLibras && window.VLibras.Widget) {
        window.__exVlibrasIniciado = true;
        new window.VLibras.Widget('https://vlibras.gov.br/app');
      }
    } catch { /* falha isolada do widget externo */ }
    iniciarControlador();
  }

  window.ExVlibras = {
    sincronizar: sincronizarAlvo,
    aplicarPosicao: aplicarPosicaoSalva,
    ajustarPosicaoSegura,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarWidget);
  } else {
    iniciarWidget();
  }
})();

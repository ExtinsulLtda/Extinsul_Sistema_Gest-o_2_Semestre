/* ==========================================================
   Extinsul - biblioteca compartilhada pelas páginas
   (sessão, chamadas à API, modais, formulários, listas, CSV...)
   ========================================================== */
(function () {
  'use strict';

  const script = document.currentScript;
  const RAIZ = new URL('../', script.src).href;           // pasta raiz do site
  // Live Server do VS Code (5500/5501): a API continua no servidor Node (porta 3000)
  const API_BASE = ['5500', '5501'].includes(location.port) ? 'http://localhost:3000' : '';
  const CHAVE = 'extinsul_sessao';
  const Ex = (window.Ex = {});

  /* ---------- sessão ---------- */
  Ex.sessao = () => {
    try { return JSON.parse(sessionStorage.getItem(CHAVE) || localStorage.getItem(CHAVE) || 'null'); }
    catch { return null; }
  };
  Ex.limparSessao = () => {
    try { sessionStorage.removeItem(CHAVE); localStorage.removeItem(CHAVE); } catch { /* ignora */ }
  };
  Ex.salvarSessao = (s, lembrar) => {
    Ex.limparSessao();
    try { (lembrar ? localStorage : sessionStorage).setItem(CHAVE, JSON.stringify(s)); } catch { /* ignora */ }
  };
  Ex.irLogin = (motivo) => { location.href = RAIZ + 'index.html' + (motivo ? '?' + motivo + '=1' : ''); };
  Ex.irPainel = (perfil) => { location.href = RAIZ + perfil + '/index.html'; };
  Ex.sair = async () => {
    try {
      if (window.ExAcessibilidade && window.ExAcessibilidade.pararFala) {
        window.ExAcessibilidade.pararFala();
      } else if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch { /* ignora */ }
    try { await Ex.api('/logout', { method: 'POST', ignorarExpiracao: true }); } catch { /* ignora */ }
    Ex.limparSessao();
    Ex.irLogin();
  };

  /* ---------- marca / nome da empresa ---------- */
  const CHAVE_EMPRESA = 'extinsul_empresa_nome';
  const EMPRESA_PADRAO = 'Extinsul Extintores Ltda';
  const ICONE_CO2_MARCA = '<svg class="logo-co2" viewBox="0 0 28 36" aria-hidden="true">'
    + '<rect x="11" y="2" width="6" height="3.2" rx="1" fill="#e2e8f0"/>'
    + '<path d="M14 5.2v3.3M14 6.5h4.2" stroke="#f8fafc" stroke-width="2" stroke-linecap="round"/>'
    + '<path d="M18.2 6.5l4.8-1.6v4.6l-4.8-1.6z" fill="#1e293b" stroke="#f8fafc" stroke-width="1"/>'
    + '<rect x="8.5" y="8.5" width="11" height="23.5" rx="4.5" fill="#dc2626" stroke="#ffffff" stroke-width="1.4"/>'
    + '<rect x="10.5" y="13.5" width="7" height="5" rx="1" fill="rgba(255,255,255,0.22)"/>'
    + '<text x="14" y="17.5" text-anchor="middle" font-size="4.4" font-weight="700" fill="#ffffff" font-family="Arial,sans-serif">CO2</text>'
    + '</svg>';

  Ex.obterNomeEmpresa = () => {
    try {
      const salvo = String(localStorage.getItem(CHAVE_EMPRESA) || '').trim();
      return salvo || EMPRESA_PADRAO;
    } catch {
      return EMPRESA_PADRAO;
    }
  };

  Ex.atualizarNomeEmpresa = (nome) => {
    const final = String(nome || '').trim() || EMPRESA_PADRAO;
    try { localStorage.setItem(CHAVE_EMPRESA, final); } catch { /* ignora */ }
    document.querySelectorAll('.menu .logo').forEach((el) => {
      el.innerHTML = `${ICONE_CO2_MARCA}<strong class="logo-empresa">${String(final).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</strong>`;
    });
    return final;
  };

  /* ---------- API ---------- */
  Ex.api = async (caminho, { method = 'GET', body, params, ignorarExpiracao = false } = {}) => {
    let url = API_BASE + '/api' + caminho;
    if (params && typeof params === 'object') {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => { if (v !== '' && v != null) q.set(k, v); });
      const s = q.toString();
      if (s) url += (url.includes('?') ? '&' : '?') + s;
    }
    const metodo = String(method || 'GET').toUpperCase();
    const maxTentativas = metodo === 'GET' ? 2 : 1;
    let r = null;

    for (let tent = 1; tent <= maxTentativas; tent += 1) {
      try {
        r = await fetch(url, {
          method: metodo,
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'ExtinsulFetch',
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch {
        if (tent < maxTentativas) {
          await new Promise((ok) => setTimeout(ok, 300));
          continue;
        }
        throw new Error('Sem conexão com o servidor. Verifique sua internet e tente novamente.');
      }
      if ((r.status === 502 || r.status === 503 || r.status === 504) && tent < maxTentativas) {
        await new Promise((ok) => setTimeout(ok, 300));
        continue;
      }
      break;
    }

    const texto = await r.text().catch(() => '');
    let d = {};
    if (texto) {
      try { d = JSON.parse(texto); } catch { d = {}; }
    }

    const sessaoAtual = Ex.sessao();
    if (r.status === 401 && sessaoAtual && !ignorarExpiracao && caminho !== '/login' && !caminho.startsWith('/login/')) {
      Ex.limparSessao(); Ex.irLogin('expirou');
      const err = new Error(d.erro || 'Sessão expirada.');
      err.status = r.status; err.dados = d;
      throw err;
    }
    if (!r.ok) {
      const msgPadrao = r.status >= 500
        ? `Erro interno no servidor (HTTP ${r.status}).`
        : `Falha na requisição (HTTP ${r.status}).`;
      const err = new Error(d.erro || msgPadrao);
      err.status = r.status; err.dados = d;
      throw err;
    }
    return d;
  };
  // atalho: Ex.apiDe('gerente')('/extintores', {...})
  Ex.apiDe = (perfil) => (caminho, opcoes) => Ex.api('/' + perfil + caminho, opcoes);

  /* ---------- formatação ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  Ex.esc = esc;
  Ex.fotoUrlSegura = (url) => {
    const s = String(url ?? '').trim();
    if (!s) return '';
    if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
    if (/^(\/|\.\.?\/)?[A-Za-z0-9._/-]+\.(png|jpe?g|webp)(\?[A-Za-z0-9_=&-]+)?$/i.test(s)) return s;
    return '';
  };
  Ex.hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  Ex.somaDias = (n, base) => {
    const d = new Date((base || Ex.hoje()) + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  Ex.adicionarMesesISO = (iso, meses = 12) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return '';
    const ano = Number(m[1]);
    const mesZero = Number(m[2]) - 1 + Number(meses || 0);
    const dia = Number(m[3]);
    const primeiro = new Date(Date.UTC(ano, mesZero, 1));
    const ultimoDia = new Date(Date.UTC(primeiro.getUTCFullYear(), primeiro.getUTCMonth() + 1, 0)).getUTCDate();
    const diaFinal = Math.min(dia, ultimoDia);
    return `${primeiro.getUTCFullYear()}-${String(primeiro.getUTCMonth() + 1).padStart(2, '0')}-${String(diaFinal).padStart(2, '0')}`;
  };
  Ex.subtrairMesesISO = (iso, meses = 1) => Ex.adicionarMesesISO(iso, -Number(meses || 0));
  Ex.fmtData = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  Ex.fmtDataHora = (iso) => {
    if (!iso) return '—';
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
  };
  Ex.moeda = (n) => (n == null || n === '' ? '' : 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  Ex.pct = (n, t) => (t ? (n / t * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '0%');
  Ex.dataExtensa = () => {
    const d = new Date();
    const dia = d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
    const sem = d.toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'America/Sao_Paulo' });
    return { dia, semana: sem.charAt(0).toUpperCase() + sem.slice(1) };
  };

  Ex.PERMISSOES_LISTA = [
    { chave: 'mod_extintores', rotulo: 'Módulo Extintores (alertas e Novidades)' },
    { chave: 'mod_pecas', rotulo: 'Módulo Peças (alertas e tabelas de peças)' },
    { chave: 'cadastrar_extintor', rotulo: 'Cadastrar extintor' },
    { chave: 'editar_extintor', rotulo: 'Editar extintor' },
    { chave: 'excluir_registros', rotulo: 'Excluir registros' },
    { chave: 'editar_clientes', rotulo: 'Editar / cadastrar clientes' },
    { chave: 'editar_funcionarios', rotulo: 'Editar / cadastrar funcionários' },
    { chave: 'ver_exportar_relatorios', rotulo: 'Ver e exportar relatórios' },
    { chave: 'enviar_motorista', rotulo: 'Enviar extintores para motorista' },
    { chave: 'configurar_email', rotulo: 'Configurar envio mensal por e-mail' },
  ];
  Ex.ehMaster = () => {
    const s = Ex.sessao();
    return Boolean(s && s.perfil === 'gerente' && s.gerente_master);
  };
  Ex.temPermissao = (chave) => {
    const s = Ex.sessao();
    if (!s) return false;
    if (s.perfil !== 'gerente') return true;
    if (s.gerente_master) return true;
    if (!s.permissoes || typeof s.permissoes !== 'object') return false;
    return s.permissoes[chave] === true;
  };

  const MAPAS = {
    os: { pendente: ['amarelo', 'Pendente'], em_andamento: ['azulStatus', 'Em andamento'], concluida: ['verde', 'Concluída'] },
    ext: { em_dia: ['verde', 'Em dia'], em_atraso: ['amarelo', 'Em atraso'], inativo: ['cinza', 'Inativo'] },
    vist: { conforme: ['verde', 'Conforme'], nao_conforme: ['vermelhoStatus', 'Não conforme'] },
    veic: { disponivel: ['verde', 'Disponível'], em_uso: ['azulStatus', 'Em uso'], manutencao: ['amarelo', 'Em manutenção'] },
    perfil: { gerente: ['azulStatus', 'Gerente'], operador: ['verde', 'Operador'], motorista: ['cinza', 'Motorista'] },
    ativo: { 1: ['verde', 'Ativo'], 0: ['cinza', 'Inativo'] },
  };
  Ex.badge = (mapa, valor) => {
    const [cor, txt] = (MAPAS[mapa] || {})[valor] || ['cinza', valor ?? ''];
    return `<span class="status ${cor}">${esc(txt)}</span>`;
  };
  Ex.rotulo = (mapa, valor) => ((MAPAS[mapa] || {})[valor] || [, valor ?? ''])[1];
  Ex.opcoesDe = (mapa) => Object.entries(MAPAS[mapa] || {}).map(([v, [, t]]) => ({ v, t }));
  Ex.TIPOS_EXT = ['PQS', 'CO2', 'Água'].map((t) => ({ v: t, t }));
  Ex.TIPOS_OS = ['Recarga', 'Manutenção', 'Vistoria'].map((t) => ({ v: t, t }));
  Ex.TIPOS_MANUT = ['Recarga', 'Manutenção', 'Teste hidrostático', 'Troca de peça'].map((t) => ({ v: t, t }));

  /* ---------- carregamentos animados (Grid Snake e Cubos 3D) ---------- */
  const prefMovReduzido = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  Ex.carregando = ({ tamanho = 'md', texto = 'Carregando…', inline = false, classe = '' } = {}) => {
    const tam = tamanho === 'sm' ? 'sm' : 'md';
    const grade = `<span class="ex-snake ex-snake-${tam}" aria-hidden="true">${'<span></span>'.repeat(9)}</span>`;
    if (inline) {
      return `<span class="ex-carregando-inline${classe ? ' ' + esc(classe) : ''}" role="status" aria-live="polite">${grade}${texto ? `<span>${esc(texto)}</span>` : ''}</span>`;
    }
    return `<div class="carregando-pag${classe ? ' ' + esc(classe) : ''}"><div class="ex-carregando-bloco" role="status" aria-live="polite">${grade}${texto ? `<span>${esc(texto)}</span>` : ''}</div></div>`;
  };

  Ex.telaCarregando = (() => {
    let el = null;
    let ativos = 0;

    function garantir() {
      if (el && el.isConnected) return el;
      el = document.createElement('div');
      el.className = 'ex-tela-carregando';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.setAttribute('aria-hidden', 'true');
      const cuboFaces = Array.from({ length: 6 }, (_, i) => `<span class="ex-cubo-face ex-cubo-f${i + 1}"></span>`).join('');
      el.innerHTML = `
        <div class="ex-cubos-palco" aria-hidden="true">
          <div class="ex-cubo ex-cubo-principal">${cuboFaces}</div>
          <div class="ex-cubo ex-cubo-satelite">${cuboFaces}</div>
        </div>
        <div class="ex-tela-texto">Carregando</div>`;
      document.body.appendChild(el);
      return el;
    }

    return {
      mostrar(texto = 'Carregando') {
        ativos += 1;
        const ov = garantir();
        const txt = ov.querySelector('.ex-tela-texto');
        if (txt) txt.textContent = texto || 'Carregando';
        ov.setAttribute('aria-hidden', 'false');
        if (prefMovReduzido()) ov.classList.add('visivel');
        else requestAnimationFrame(() => { if (ativos > 0) ov.classList.add('visivel'); });
      },
      esconder(forcar = false) {
        ativos = forcar ? 0 : Math.max(0, ativos - 1);
        if (ativos > 0 || !el) return;
        el.classList.remove('visivel');
        el.setAttribute('aria-hidden', 'true');
      },
    };
  })();

  /* ---------- avisos ---------- */
  function emitirMensagemAcess(texto, { erro = false, tipo = 'aviso' } = {}) {
    const limpa = String(texto || '').replace(/\s+/g, ' ').trim();
    if (!limpa) return;
    try {
      window.dispatchEvent(new CustomEvent('ex:mensagem-acessibilidade', {
        detail: { texto: limpa, erro: Boolean(erro), tipo },
      }));
    } catch { /* ignora */ }
  }
  Ex.notificarLeitor = emitirMensagemAcess;

  Ex.toast = (msg, erro) => {
    const t = document.createElement('div');
    t.className = 'toast' + (erro ? ' erro' : '');
    t.setAttribute('role', erro ? 'alert' : 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    emitirMensagemAcess(msg, { erro: Boolean(erro), tipo: 'toast' });
    setTimeout(() => {
      if (!t.isConnected) return;
      if (prefMovReduzido()) { t.remove(); return; }
      t.classList.add('saindo');
      setTimeout(() => { if (t.isConnected) t.remove(); }, 190);
    }, 3000);
  };

  /* ---------- modal ---------- */
  Ex.modal = ({ titulo, corpo, largo = false, botoes = [], aoFechar }) => {
    const fundo = document.createElement('div');
    fundo.className = 'modal-fundo';
    fundo.innerHTML = `<div class="modal${largo ? ' largo' : ''}" role="dialog" aria-modal="true">
        <div class="modal-cab"><h3>${esc(titulo)}</h3><button type="button" class="modal-x" aria-label="Fechar">&times;</button></div>
        <div class="modal-corpo"></div><div class="modal-rod"></div></div>`;
    const corpoEl = fundo.querySelector('.modal-corpo');
    if (typeof corpo === 'string') corpoEl.innerHTML = corpo; else if (corpo) corpoEl.appendChild(corpo);
    const rod = fundo.querySelector('.modal-rod');
    const onKey = (e) => { if (e.key === 'Escape') api.fechar(); };
    let fechando = false;
    const api = {
      el: fundo, corpo: corpoEl, botoes: [],
      fechar() {
        if (fechando || !fundo.isConnected) return;
        fechando = true;
        document.removeEventListener('keydown', onKey);
        if (aoFechar) aoFechar();
        if (prefMovReduzido()) {
          fundo.remove();
          return;
        }
        fundo.classList.add('saindo');
        setTimeout(() => { if (fundo.isConnected) fundo.remove(); }, 185);
      },
    };
    botoes.forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'btn ' + (b.classe || ''); el.textContent = b.texto;
      el.onclick = () => b.aoClicar(api, el);
      rod.appendChild(el); api.botoes.push(el);
    });
    if (!botoes.length) rod.remove();
    fundo.addEventListener('mousedown', (e) => { if (e.target === fundo) api.fechar(); });
    fundo.querySelector('.modal-x').onclick = api.fechar;
    document.addEventListener('keydown', onKey);
    document.body.appendChild(fundo);
    const resumoModal = [titulo, !corpoEl.querySelector('form') ? corpoEl.textContent : ''].filter(Boolean).join('. ');
    emitirMensagemAcess(resumoModal, { tipo: 'modal' });
    return api;
  };

  Ex.confirmar = (msg, { titulo = 'Confirmar', textoOk = 'Confirmar', perigo = false } = {}) =>
    new Promise((resolve) => {
      Ex.modal({
        titulo, corpo: `<p>${esc(msg)}</p>`, aoFechar: () => resolve(false),
        botoes: [
          { texto: 'Cancelar', aoClicar: (m) => m.fechar() },
          { texto: textoOk, classe: perigo ? 'btn-perigo cheio' : 'btn-primario', aoClicar: (m) => { resolve(true); m.fechar(); } },
        ],
      });
    });

  /* ---------- formulário em modal ---------- */
  function campoHTML(c, valores) {
    if (c.tipo === 'secao') {
      return `<div class="cheio form-secao"><h4>${esc(c.rotulo)}</h4>${c.ajuda ? `<p class="ajuda">${esc(c.ajuda)}</p>` : ''}</div>`;
    }
    if (c.tipo === 'bloco') {
      return `<div class="${c.largura === 'metade' ? '' : 'cheio'}${c.classe ? ' ' + esc(c.classe) : ''}"${c.id ? ` id="${esc(c.id)}"` : ''}>${c.html || ''}</div>`;
    }
    const v = valores[c.nome] ?? c.padrao ?? '';
    const id = 'f_' + c.nome;
    const cls = c.largura === 'cheio' ? ' cheio' : '';
    const attrCampo = c.nome ? ` data-campo="${esc(c.nome)}"` : '';
    const obr = c.obrig ? ' required' : '';
    const rot = `${esc(c.rotulo)}${c.obrig ? ' *' : ''}`;
    if (c.tipo === 'checkbox') {
      return `<div class="${cls.trim()} check"${attrCampo}><input type="checkbox" id="${id}" name="${c.nome}"${v ? ' checked' : ''}><label for="${id}" style="margin:0">${esc(c.rotulo)}</label></div>`;
    }
    let ctl;
    if (c.tipo === 'select') {
      const ops = (c.opcoes || []).map((o) => `<option value="${esc(o.v)}"${String(o.v) === String(v) ? ' selected' : ''}>${esc(o.t)}</option>`).join('');
      ctl = `<select id="${id}" name="${c.nome}"${obr}${c.leitura ? ' disabled' : ''}><option value="">${c.obrig ? 'Selecione…' : (c.vazio || '—')}</option>${ops}</select>`;
    } else if (c.tipo === 'textarea') {
      ctl = `<textarea id="${id}" name="${c.nome}" maxlength="${c.max || 300}"${obr}${c.leitura ? ' readonly' : ''} placeholder="${esc(c.placeholder || '')}">${esc(v)}</textarea>`;
    } else {
      const at = [`type="${c.tipo || 'text'}"`, `id="${id}"`, `name="${c.nome}"`, `value="${esc(v)}"`, 'autocomplete="off"'];
      if (c.placeholder) at.push(`placeholder="${esc(c.placeholder)}"`);
      if (c.max != null && (c.tipo === 'number' || c.tipo === 'date')) at.push(`max="${c.max}"`);
      else if (c.max != null) at.push(`maxlength="${c.max}"`);
      if (c.min != null) at.push(`min="${c.min}"`);
      if (c.step != null) at.push(`step="${c.step}"`);
      if (c.leitura) at.push('readonly');
      if (c.inputmode) at.push(`inputmode="${c.inputmode}"`);
      if (c.accept) at.push(`accept="${c.accept}"`);
      if (c.maiusculas) at.push('style="text-transform:uppercase"');
      ctl = `<input ${at.join(' ')}${obr}>`;
    }
    return `<div class="${cls.trim()}"${attrCampo}><label for="${id}">${rot}</label>${ctl}${c.ajuda ? `<div class="ajuda">${esc(c.ajuda)}</div>` : ''}</div>`;
  }

  // Abre um formulário; resolve true se salvou, false se cancelou.
  Ex.formModal = ({ titulo, campos, valores = {}, textoSalvar = 'Salvar', salvar, validar, validarNativo = true, largo = false, aoMontar, introHTML = '' }) =>
    new Promise((resolve) => {
      const form = document.createElement('form');
      form.noValidate = validarNativo === false;
      form.innerHTML = `${introHTML}<div class="form-grid">${campos.map((c) => campoHTML(c, valores)).join('')}</div>
        <div class="form-erro" style="display:none"></div><button type="submit" style="display:none"></button>`;
      const erroEl = form.querySelector('.form-erro');
      let salvou = false;
      const m = Ex.modal({
        titulo, corpo: form, largo, aoFechar: () => resolve(salvou),
        botoes: [
          { texto: 'Cancelar', aoClicar: (mm) => mm.fechar() },
          { texto: textoSalvar, classe: 'btn-primario', aoClicar: () => form.requestSubmit() },
        ],
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const vals = {};
        campos.forEach((c) => {
          if (c.tipo === 'secao' || c.tipo === 'bloco' || !c.nome) return;
          const el = form.elements[c.nome];
          if (!el) return;
          vals[c.nome] = c.tipo === 'checkbox' ? el.checked : el.value.trim();
        });
        const btn = m.botoes[1];
        btn.disabled = true; erroEl.style.display = 'none';
        try {
          if (typeof validar === 'function') {
            const msgErro = await validar(vals, form);
            if (typeof msgErro === 'string' && msgErro) throw new Error(msgErro);
          }
          await salvar(vals, form);
          salvou = true; m.fechar();
        } catch (err) {
          erroEl.textContent = err.message; erroEl.style.display = 'block';
          btn.disabled = false;
        }
      });
      if (aoMontar) aoMontar(form, m);
      const primeiro = form.querySelector('input:not([readonly]), select, textarea');
      if (primeiro) primeiro.focus();
    });

  /* autocompleta o código do extintor em um <input> (usa <datalist>) */
  Ex.autocompleteExtintor = (perfil, input) => {
    const dl = document.createElement('datalist');
    dl.id = 'dl_' + Math.random().toString(36).slice(2);
    input.setAttribute('list', dl.id);
    input.after(dl);
    let t;
    const buscar = () => {
      Ex.api(`/${perfil}/extintores`, { params: { q: input.value, limit: 10 } }).then((d) => {
        dl.innerHTML = d.itens.map((e) => `<option value="${esc(e.codigo)}">${esc(e.cliente)} · ${esc(e.tipo)}</option>`).join('');
      }).catch(() => {});
    };
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(buscar, 250); });
    buscar();
  };

  /* ---------- tabelas e listas ---------- */
  Ex.paginacaoHTML = (info) => {
    const { page, paginas, total } = info;
    const txt = `${total} registro${total === 1 ? '' : 's'}`;
    if (paginas <= 1) return `<div class="paginacao"><span>${txt}</span></div>`;
    return `<div class="paginacao"><span>${txt} · página ${page} de ${paginas}</span>
      <button class="btn btn-sm" data-pag="${page - 1}"${page <= 1 ? ' disabled' : ''}>‹ Anterior</button>
      <button class="btn btn-sm" data-pag="${page + 1}"${page >= paginas ? ' disabled' : ''}>Próxima ›</button></div>`;
  };

  // Tabela simples (para dentro de modais e relatórios). linhas = matriz de HTML já escapado.
  Ex.tabelaSimples = (colunas, linhas, vazio = 'Sem registros.') =>
    linhas.length
      ? `<div class="tabela-scroll"><table><thead><tr>${colunas.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : `<div class="vazio">${esc(vazio)}</div>`;

  /*
   * Lista paginada com filtros.
   * cfg = { filtros:[{nome,tipo:'busca'|'select'|'data',placeholder,opcoes,todos}], botoes:[{texto,classe,aoClicar(ctx)}],
   *         colunas:[{t, f(linha,i)->html, classe}], acoes(linha)->[{rotulo,acao,classe}], carregar(params)->{itens,total,page,paginas},
   *         aoAcao(acao, linha, ctx), vazio }
   */
  Ex.lista = (cont, cfg) => {
    const filtros = cfg.filtros || [];
    cont.innerHTML = `<div class="toolbar">
        ${filtros.map((f) => {
          if (f.tipo === 'select') {
            return `<select data-f="${f.nome}" aria-label="${esc(f.placeholder || f.nome)}"><option value="">${esc(f.todos || 'Todos')}</option>${f.opcoes.map((o) => `<option value="${esc(o.v)}">${esc(o.t)}</option>`).join('')}</select>`;
          }
          if (f.tipo === 'data') return `<input type="date" data-f="${f.nome}" aria-label="${esc(f.placeholder || f.nome)}" title="${esc(f.placeholder || '')}">`;
          return `<input type="search" data-f="${f.nome}" placeholder="${esc(f.placeholder || 'Pesquisar...')}">`;
        }).join('')}
        <span class="contagem" data-contagem></span><span class="espaco"></span>
        <span data-botoes style="display:flex;gap:8px;flex-wrap:wrap"></span>
      </div>
      <div class="box"><div class="tabela-scroll" data-tabela></div><div data-pag></div></div>`;
    const tabelaEl = cont.querySelector('[data-tabela]');
    const pagEl = cont.querySelector('[data-pag]');
    const contEl = cont.querySelector('[data-contagem]');
    let page = 1, linhas = [];

    const ctx = { recarregar: () => carregar() };
    (cfg.botoes || []).forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'btn ' + (b.classe || 'btn-primario'); el.textContent = b.texto;
      el.onclick = () => b.aoClicar(ctx);
      cont.querySelector('[data-botoes]').appendChild(el);
    });

    const params = () => {
      const p = { page };
      cont.querySelectorAll('[data-f]').forEach((el) => { if (el.value) p[el.dataset.f] = el.value; });
      return p;
    };
    async function carregar() {
      tabelaEl.innerHTML = Ex.carregando({ texto: 'Carregando registros…' });
      try {
        const d = await cfg.carregar(params());
        linhas = d.itens;
        contEl.textContent = '';
        if (!linhas.length) {
          tabelaEl.innerHTML = `<div class="aviso-vazio">${esc(cfg.vazio || 'Nenhum registro encontrado.')}</div>`;
          pagEl.innerHTML = '';
          return;
        }
        const cols = cfg.colunas.map((c) => `<th>${esc(c.t)}</th>`).join('') + (cfg.acoes ? '<th>Ações</th>' : '');
        const corpo = linhas.map((l, i) => `<tr>${cfg.colunas.map((c) => `<td class="${c.classe || ''}">${c.f(l, i)}</td>`).join('')}${
          cfg.acoes ? `<td><div class="acoes-linha">${cfg.acoes(l).map((a) => `<button type="button" class="btn btn-sm ${a.classe || ''}" data-acao="${a.acao}" data-i="${i}">${esc(a.rotulo)}</button>`).join('')}</div></td>` : ''}</tr>`).join('');
        tabelaEl.innerHTML = `<table><thead><tr>${cols}</tr></thead><tbody>${corpo}</tbody></table>`;
        pagEl.innerHTML = Ex.paginacaoHTML(d);
      } catch (e) {
        tabelaEl.innerHTML = `<div class="aviso-vazio">${esc(e.message)}</div>`;
        pagEl.innerHTML = '';
      }
    }
    let t;
    cont.querySelectorAll('[data-f]').forEach((el) => {
      if (el.type === 'search') el.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { page = 1; carregar(); }, 300); });
      else el.addEventListener('change', () => { page = 1; carregar(); });
    });
    cont.addEventListener('click', (e) => {
      const pg = e.target.closest('[data-pag]');
      if (pg && !pg.disabled) { page = Number(pg.dataset.pag); carregar(); return; }
      const ac = e.target.closest('[data-acao]');
      if (ac && cfg.aoAcao) cfg.aoAcao(ac.dataset.acao, linhas[Number(ac.dataset.i)], ctx);
    });
    carregar();
    return ctx;
  };

  /* ---------- cartões ---------- */
  Ex.card = ({ icone, cor, titulo, valor, info = '', id = '' }) => `<div class="card"><div class="cardTitulo">
      <div class="cardIcon ${cor}">${icone}</div><div>${esc(titulo)}<div class="cardNumero"${id ? ` id="${id}"` : ''}>${valor}</div></div>
    </div><div class="cardInfo">${info}</div></div>`;

  /* ---------- endereço, CEP e rotas (APIs públicas) ---------- */
  // ViaCEP (https://viacep.com.br): preenche o endereço a partir do CEP, sem chave de API.
  Ex.viaCep = (form) => {
    const cep = form.elements.cep;
    if (!cep) return;
    let ultimo = '';                       // último CEP já consultado (evita consultar duas vezes)
    async function buscar(forcar) {
      const d = cep.value.replace(/\D/g, '');
      if (d.length !== 8 || cep.disabled) return;
      if (d === ultimo && !forcar) return;
      ultimo = d;
      cep.value = d.slice(0, 5) + '-' + d.slice(5);
      try {
        const j = await (await fetch(`https://viacep.com.br/ws/${d}/json/`)).json();
        if (j.erro) { Ex.toast('CEP não encontrado.', true); ultimo = ''; return; }
        const poe = (nome, v) => { if (v && form.elements[nome]) form.elements[nome].value = v; };
        poe('endereco', j.logradouro); poe('bairro', j.bairro); poe('cidade', j.localidade); poe('uf', j.uf);
        if (form.elements.numero && document.activeElement !== form.elements.numero) form.elements.numero.focus();
      } catch { ultimo = ''; Ex.toast('Não consegui consultar o CEP agora. Preencha o endereço manualmente.', true); }
    }
    // consulta assim que o 8º dígito é digitado/colado, ao sair do campo, ao mudar o valor e ao apertar Enter
    cep.addEventListener('input', () => { if (cep.value.replace(/\D/g, '').length === 8) buscar(false); });
    cep.addEventListener('change', () => buscar(false));
    cep.addEventListener('blur', () => buscar(false));
    cep.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault(); ev.stopPropagation();   // Enter no CEP consulta o CEP, não salva o formulário
      buscar(true);
    });
  };
  Ex.camposEndereco = () => [
    { nome: 'cep', rotulo: 'CEP', max: 9, inputmode: 'numeric', placeholder: '00000-000', ajuda: 'Preenche o endereço automaticamente (ViaCEP).' },
    { nome: 'numero', rotulo: 'Número', max: 15 },
    { nome: 'endereco', rotulo: 'Logradouro (rua, avenida...)', max: 150, largura: 'cheio' },
    { nome: 'complemento', rotulo: 'Complemento', max: 60 },
    { nome: 'bairro', rotulo: 'Bairro', max: 60 },
    { nome: 'cidade', rotulo: 'Cidade', max: 60 },
    { nome: 'uf', rotulo: 'UF', max: 2, maiusculas: true, placeholder: 'SP' },
  ];
  // Local de instalação + endereço do extintor (ou o endereço fixo do cliente)
  Ex.camposLocalizacao = () => [
    { nome: 'local', rotulo: 'Local de instalação', max: 80, placeholder: 'Ex.: Corredor principal', largura: 'cheio' },
    { nome: 'usar_endereco_cliente', rotulo: 'Usar o endereço fixo do cliente', tipo: 'checkbox', largura: 'cheio' },
    ...Ex.camposEndereco(),
  ];
  Ex.valoresLocalizacao = (e) => (e ? { ...e, usar_endereco_cliente: !e.endereco_proprio } : { usar_endereco_cliente: true });
  Ex.aoMontarLocalizacao = (form) => {
    Ex.viaCep(form);
    const marca = form.elements.usar_endereco_cliente;
    const nomes = Ex.camposEndereco().map((c) => c.nome);
    const aplica = () => nomes.forEach((n) => { form.elements[n].disabled = marca.checked; });
    marca.addEventListener('change', aplica);
    aplica();
  };
  // Links de rota: abrem o app/site do Google Maps ou do Waze a partir da posição atual do aparelho.
  Ex.linkGoogle = (endereco) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(endereco)}`;
  Ex.linkWaze = (endereco) => `https://waze.com/ul?navigate=yes&q=${encodeURIComponent(endereco)}`;
  // Link de rota. O Waze só aparece fora do perfil motorista.
  Ex.linksRota = (endereco, { waze = true } = {}) => `<a class="link" target="_blank" rel="noopener" href="${Ex.linkGoogle(endereco)}">Google Maps</a>${waze ? ` · <a class="link" target="_blank" rel="noopener" href="${Ex.linkWaze(endereco)}">Waze</a>` : ''}`;

  /* ---------- fotos ---------- */
  // Lê uma imagem, reduz para até 1000 px e devolve um data URL JPEG leve.
  Ex.lerImagem = (arquivo) => new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(arquivo);
    img.onload = () => {
      const f = Math.min(1, 1000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * f); c.height = Math.round(img.height * f);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let out = '';
      for (const q of [0.75, 0.6, 0.45, 0.3]) { out = c.toDataURL('image/jpeg', q); if (out.length < 650000) break; }
      resolve(out);
    };
    img.onerror = () => reject(new Error('Não foi possível ler essa imagem.'));
    img.src = url;
  });
  // Cadastro rápido de cliente (usado pelo operador). Resolve com {id, nome} ou null se cancelou.
  Ex.novoCliente = async (perfil) => {
    let nome = '', id = null;
    const ok = await Ex.formModal({
      titulo: 'Novo cliente', largo: true,
      introHTML: '<h4 style="margin:0 0 8px">Dados do cliente</h4>',
      aoMontar: Ex.viaCep,
      campos: [
        { nome: 'nome', rotulo: 'Nome', obrig: true, max: 100, largura: 'cheio' },
        { nome: 'telefone', rotulo: 'Telefone', tipo: 'tel', max: 30, placeholder: '(11) 99999-9999' },
        { nome: 'email', rotulo: 'E-mail', tipo: 'email', max: 100 },
        ...Ex.camposEndereco(),
      ],
      salvar: async (v) => { const r = await Ex.api(`/${perfil}/clientes`, { method: 'POST', body: v }); id = r.id; nome = v.nome; },
    });
    return ok ? { id, nome } : null;
  };

  // Coloca um botão "+ Novo cliente" abaixo do <select> de clientes. Ao cadastrar, o cliente entra na lista já selecionado.
  Ex.botaoNovoCliente = (select, perfil, aoCriar) => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'btn btn-sm'; btn.textContent = '+ Novo cliente'; btn.style.marginTop = '6px';
    select.after(btn);
    btn.onclick = async () => {
      const n = await Ex.novoCliente(perfil);
      if (!n) return;
      const o = document.createElement('option'); o.value = n.id; o.textContent = n.nome;
      select.appendChild(o); select.value = String(n.id);
      if (aoCriar) aoCriar(n);
      Ex.toast('Cliente cadastrado.');
    };
  };

  // Seletor de foto: aceita modo destacado (usado nos envios do Operador) ou compacto padrão.
  // Devolve { obter() -> dataURL ('' se nenhuma), limpar() }
  Ex.seletorFoto = (form, { rotulo = 'Foto', destaque = false } = {}) => {
    let imagem = '';
    const caixa = document.createElement('div');
    if (destaque) {
      caixa.className = 'campo cheio seletor-foto seletor-foto-destaque';
      caixa.innerHTML = `
        <div class="sf-destaque-cab">
          <span class="sf-destaque-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
              <circle cx="12" cy="13" r="4"></circle>
            </svg>
          </span>
          <div class="sf-destaque-tit">
            <strong>Adicionar foto do extintor</strong>
            <span>${esc(rotulo)} · Selecione da galeria/arquivos ou fotografe com a câmera</span>
          </div>
        </div>
        <div class="sf-destaque-botoes">
          <button type="button" class="btn sf-btn-acao sf-btn-upload" data-sel="galeria">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <span>Fazer upload</span>
          </button>
          <button type="button" class="btn sf-btn-acao sf-btn-camera" data-sel="camera">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            <span>Tirar foto</span>
          </button>
        </div>
        <input type="file" accept="image/*" hidden data-in="galeria">
        <input type="file" accept="image/*" capture="environment" hidden data-in="camera">
        <div class="sf-previa-wrap" style="display:none">
          <img class="foto-previa" alt="Prévia da foto selecionada">
          <div class="sf-previa-acoes">
            <button type="button" class="btn btn-sm" data-sel="galeria">Substituir imagem</button>
            <button type="button" class="btn btn-sm btn-perigo" data-sel="remover">Remover</button>
          </div>
        </div>
        <small class="mudo">A imagem é ajustada automaticamente antes de salvar, sem excluir fotos anteriores.</small>`;
    } else {
      caixa.className = 'campo cheio seletor-foto';
      caixa.innerHTML = `<label>${esc(rotulo)}</label>
        <div class="seletor-botoes">
          <button type="button" class="btn btn-sm" data-sel="galeria">Galeria / arquivos</button>
          <button type="button" class="btn btn-sm" data-sel="camera">Tirar foto</button>
          <button type="button" class="btn btn-sm btn-perigo" data-sel="remover" style="display:none">Remover</button>
        </div>
        <input type="file" accept="image/*" hidden data-in="galeria">
        <input type="file" accept="image/*" capture="environment" hidden data-in="camera">
        <img class="foto-previa" style="display:none" alt="Prévia">
        <small class="mudo">A imagem é reduzida automaticamente antes do envio.</small>`;
    }
    (form.querySelector('.form-grid') || form).appendChild(caixa);
    const prev = caixa.querySelector('img');
    const wrapPrev = caixa.querySelector('.sf-previa-wrap');
    const rem = caixa.querySelector('[data-sel=remover]');
    const limpar = () => {
      imagem = '';
      prev.removeAttribute('src');
      if (wrapPrev) wrapPrev.style.display = 'none';
      else { prev.style.display = 'none'; if (rem) rem.style.display = 'none'; }
      caixa.querySelectorAll('input').forEach((i) => { i.value = ''; });
    };
    caixa.querySelectorAll('input[type=file]').forEach((inp) => inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (!f) return;
      try {
        const lida = Ex.fotoUrlSegura(await Ex.lerImagem(f));
        if (!lida) throw new Error('Formato de imagem não suportado.');
        imagem = lida;
        prev.src = imagem;
        if (wrapPrev) wrapPrev.style.display = 'block';
        else { prev.style.display = 'block'; if (rem) rem.style.display = ''; }
      } catch (e) { limpar(); Ex.toast(e.message, true); }
    }));
    caixa.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-sel]');
      if (!b) return;
      if (b.dataset.sel === 'remover') limpar();
      else caixa.querySelector(`[data-in=${b.dataset.sel}]`).click();
    });
    return { obter: () => imagem, limpar };
  };

  // Formulário de envio de foto. salvar(valores, imagemDataURL)
  Ex.formFoto = ({ titulo = 'Enviar foto', extras = [], aoMontar, salvar, destaque = false } = {}) => {
    let sel;
    return Ex.formModal({
      titulo, textoSalvar: 'Enviar',
      campos: [...extras, { nome: 'descricao', rotulo: 'Descrição', max: 200, largura: 'cheio' }],
      aoMontar: (form, m) => { sel = Ex.seletorFoto(form, { rotulo: 'Foto do equipamento', destaque }); if (aoMontar) aoMontar(form, m); },
      salvar: async (v) => { if (!sel.obter()) throw new Error('Selecione uma imagem válida.'); await salvar(v, sel.obter()); },
    });
  };

  function estadoEnvioBadge(ext) {
    if (!ext || (!ext.envio_estado && !ext.verificado_envio && !ext.enviado_motorista_id)) return '';
    if (ext.envio_estado === 'enviado' || ext.enviado_motorista_id) {
      return `<span class="ger-envio-pill ger-envio-verde">✓ Enviado${ext.enviado_motorista_nome ? ' · ' + esc(ext.enviado_motorista_nome) : ''}</span>`;
    }
    if (ext.envio_estado === 'verificado' || ext.verificado_envio) {
      return '<span class="ger-envio-pill ger-envio-amarelo">Verificado · Não enviado</span>';
    }
    return '<span class="ger-envio-pill ger-envio-vermelho">Não verificado</span>';
  }
  Ex.estadoEnvioBadge = estadoEnvioBadge;

  function fmtResumoAlteracao(jsonStr) {
    if (!jsonStr) return '';
    try {
      const obj = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
      const partes = [];
      if (obj.tipo) partes.push(obj.tipo);
      if (obj.capacidade) partes.push(obj.capacidade);
      if (obj.data_ultima_vistoria) partes.push(`Últ.: ${Ex.fmtData(obj.data_ultima_vistoria)}`);
      if (obj.data_vencimento) partes.push(`Venc.: ${Ex.fmtData(obj.data_vencimento)}`);
      if (obj.proxima_vistoria) partes.push(`Próx.: ${Ex.fmtData(obj.proxima_vistoria)}`);
      if (obj.situacao_procedimento) partes.push(obj.situacao_procedimento);
      if (obj.local) partes.push(obj.local);
      return partes.join(' · ');
    } catch {
      return '';
    }
  }

  /* ---------- formulário compartilhado de Extintor (Operador & Gerente) ---------- */
  Ex.formExtintor = async ({ perfil = 'gerente', op = null, extintor = null, diasAlerta = null, api = null, onSalvo } = {}) => {
    const reqApi = api || Ex.apiDe(perfil);
    const opcoes = op || await reqApi('/opcoes');
    const procedimentos = opcoes.procedimentos || ['Recarga', 'Teste hidrostático', 'Manutenção', 'Garantia', 'Outros'];
    const dias = Math.max(1, Number(diasAlerta || opcoes.dias_alerta || 7));
    const editar = Boolean(extintor && extintor.id);
    const valoresIniciais = editar
      ? {
          ...extintor,
          data_vencimento: extintor.data_vencimento || '',
          ...Ex.valoresLocalizacao(extintor),
        }
      : { status: 'em_dia', ...Ex.valoresLocalizacao(null) };

    let sel = null;
    const ok = await Ex.formModal({
      titulo: editar ? `Editar ${extintor.codigo}` : 'Novo extintor',
      textoSalvar: editar ? 'Salvar alterações' : 'Salvar',
      largo: true,
      valores: valoresIniciais,
      aoMontar: (form, m) => {
        Ex.aoMontarLocalizacao(form, m);
        sel = Ex.seletorFoto(form, {
          rotulo: editar ? 'Adicionar nova foto do extintor (opcional)' : 'Foto do extintor (opcional)',
          destaque: true,
        });
        if (perfil !== 'gerente' || Ex.temPermissao('editar_clientes')) {
          Ex.botaoNovoCliente(form.elements.cliente_id, perfil);
        }

        const elUlt = form.elements.data_ultima_vistoria;
        const elVenc = form.elements.data_vencimento;
        const elProx = form.elements.proxima_vistoria;
        const elStatus = form.elements.status;
        const boxPrazo = form.querySelector('#op-prazo-resumo-form');

        function sincronizarProximaAutomatica() {
          const venc = elVenc ? elVenc.value.trim() : '';
          if (elProx) {
            elProx.value = venc ? Ex.subtrairMesesISO(venc, 1) : '';
          }
        }

        function atualizarPrazoCalculado({ sincronizarSelect = false } = {}) {
          const venc = elVenc ? elVenc.value.trim() : '';
          const proxima = elProx ? elProx.value.trim() : '';
          const refPrazo = venc || proxima;
          const hoje = Ex.hoje();
          const limite = Ex.somaDias(dias, hoje);

          if (sincronizarSelect && elStatus && elStatus.value !== 'inativo' && refPrazo) {
            elStatus.value = refPrazo < hoje ? 'em_atraso' : 'em_dia';
          }
          if (!boxPrazo) return;

          let badgeHtml = '';
          let desc = '';
          if (elStatus && elStatus.value === 'inativo') {
            badgeHtml = '<span class="op-ind op-ind-cinza">Inativo</span>';
            desc = refPrazo
              ? 'Equipamento inativo. As datas registradas permanecem preservadas.'
              : 'Equipamento marcado como inativo.';
          } else if (refPrazo) {
            if (refPrazo < hoje) {
              badgeHtml = '<span class="op-ind op-ind-vermelho"><span class="op-ind-ponto" aria-hidden="true"></span>Vencido · Em atraso</span>';
              desc = `Vencimento em ${Ex.fmtData(refPrazo)}.${proxima ? ` Vistoria antecipada em 1 mês: ${Ex.fmtData(proxima)}.` : ''}`;
            } else if (refPrazo <= limite) {
              badgeHtml = '<span class="op-ind op-ind-amarelo"><span class="op-ind-ponto" aria-hidden="true"></span>Próximo do vencimento</span>';
              desc = `Vence em ${Ex.fmtData(refPrazo)} (alerta de ${dias} dias).${proxima ? ` Vistoria antecipada em 1 mês: ${Ex.fmtData(proxima)}.` : ''}`;
            } else {
              badgeHtml = '<span class="op-ind op-ind-verde"><span class="op-ind-ponto" aria-hidden="true"></span>Em dia</span>';
              desc = `Prazo regular até ${Ex.fmtData(refPrazo)}.${proxima ? ` Vistoria antecipada em 1 mês: ${Ex.fmtData(proxima)}.` : ''}`;
            }
          } else if (elStatus && elStatus.value === 'em_atraso') {
            badgeHtml = '<span class="op-ind op-ind-vermelho"><span class="op-ind-ponto" aria-hidden="true"></span>Em atraso</span>';
            desc = 'Sem data de vencimento informada; condição registrada sem alterar datas.';
          } else {
            badgeHtml = '<span class="op-ind op-ind-verde"><span class="op-ind-ponto" aria-hidden="true"></span>Em dia</span>';
            desc = 'Informe a última vistoria ou o vencimento para cálculo automático (+12 meses e -1 mês).';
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

        function aoAlterarUltima() {
          const ult = elUlt ? elUlt.value.trim() : '';
          if (!ult) return;
          const vencAuto = Ex.adicionarMesesISO(ult, 12);
          if (elVenc && vencAuto) elVenc.value = vencAuto;
          sincronizarProximaAutomatica();
          atualizarPrazoCalculado({ sincronizarSelect: true });
        }

        function aoAlterarVencimento() {
          sincronizarProximaAutomatica();
          atualizarPrazoCalculado({ sincronizarSelect: true });
        }

        if (elUlt) {
          elUlt.addEventListener('input', aoAlterarUltima);
          elUlt.addEventListener('change', aoAlterarUltima);
        }
        if (elVenc) {
          elVenc.addEventListener('input', aoAlterarVencimento);
          elVenc.addEventListener('change', aoAlterarVencimento);
        }
        if (elStatus) {
          elStatus.addEventListener('change', () => atualizarPrazoCalculado({ sincronizarSelect: false }));
        }
        sincronizarProximaAutomatica();
        atualizarPrazoCalculado({ sincronizarSelect: !editar });
      },
      campos: [
        { nome: 'codigo', rotulo: 'Código', max: 20, leitura: editar, maiusculas: true, placeholder: 'Automático', ajuda: editar ? '' : 'Em branco = gera EXT-### automaticamente.' },
        { nome: 'cliente_id', rotulo: 'Cliente', tipo: 'select', obrig: true, opcoes: opcoes.clientes.map((c) => ({ v: c.id, t: c.nome })) },
        { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', obrig: true, opcoes: Ex.TIPOS_EXT },
        { nome: 'capacidade', rotulo: 'Capacidade', max: 30, placeholder: 'Ex.: 6 kg' },
        { tipo: 'secao', rotulo: 'Informações de Vistoria e Empresa', ajuda: 'Vencimento = última vistoria + 12 meses. Próxima vistoria = vencimento menos 1 mês (automática).' },
        { nome: 'empresa_ultima_vistoria', rotulo: 'Empresa responsável pela última vistoria', max: 120, placeholder: 'Nome da empresa vistoriadora (opcional)', largura: 'cheio' },
        { nome: 'data_ultima_vistoria', rotulo: 'Data da última vistoria', tipo: 'date' },
        { nome: 'data_vencimento', rotulo: 'Data de vencimento (+12 meses)', tipo: 'date', ajuda: 'Preenchida automaticamente pela última vistoria (permite ajuste).' },
        { nome: 'proxima_vistoria', rotulo: 'Próxima vistoria (1 mês antes do vencimento)', tipo: 'date', largura: 'cheio', leitura: true, ajuda: 'Calculada automaticamente (vencimento menos 1 mês), sem edição manual.' },
        { tipo: 'secao', rotulo: 'Informações de Status', ajuda: 'Procedimento do serviço e situação do prazo são informações independentes.' },
        { nome: 'situacao_procedimento', rotulo: 'Situação do serviço ou procedimento', tipo: 'select', vazio: 'Nenhum procedimento', opcoes: procedimentos.map((t) => ({ v: t, t })), ajuda: 'Ex.: Recarga, Teste hidrostático, Manutenção, Garantia ou Outros.' },
        { nome: 'status', rotulo: 'Situação do prazo', tipo: 'select', obrig: true, opcoes: [{ v: 'em_dia', t: 'Ativo · calculado pela data (Em dia / Próximo)' }, { v: 'em_atraso', t: 'Em atraso / Vencido' }, { v: 'inativo', t: 'Inativo' }], ajuda: 'Calculado pela data sem alterar a data registrada.' },
        { tipo: 'bloco', id: 'op-prazo-resumo-form', html: '' },
        ...Ex.camposLocalizacao(),
      ],
      salvar: async (v) => {
        const img = sel ? sel.obter() : '';
        if (editar) {
          await reqApi(`/extintores/${extintor.id}`, { method: 'PUT', body: v });
          if (img) {
            await reqApi(`/extintores/${extintor.id}/fotos`, { method: 'POST', body: { imagem: img, descricao: 'Foto adicionada na edição' } });
          }
        } else {
          await reqApi('/extintores', { method: 'POST', body: { ...v, imagem: img || undefined } });
        }
      },
    });
    if (ok && onSalvo) await onSalvo();
    return ok;
  };

  /* ---------- detalhes reutilizáveis e janela de prévia ---------- */
  function badgePrazoDetalhe(ext, diasAlerta = 30) {
    if (!ext) return '<span class="op-ind op-ind-cinza">—</span>';
    if (ext.status === 'inativo') {
      return '<span class="op-ind op-ind-cinza">Inativo</span>';
    }
    const refPrazo = ext.data_vencimento || ext.proxima_vistoria || '';
    const hoje = Ex.hoje();
    const limite = Ex.somaDias(Math.max(1, Number(diasAlerta || 30)), hoje);
    if (ext.status === 'em_atraso' || (refPrazo && refPrazo < hoje)) {
      return '<span class="op-ind op-ind-vermelho"><span class="op-ind-ponto" aria-hidden="true"></span>Vencido · Em atraso</span>';
    }
    if (refPrazo && refPrazo <= limite) {
      return '<span class="op-ind op-ind-amarelo"><span class="op-ind-ponto" aria-hidden="true"></span>Próximo do vencimento</span>';
    }
    return '<span class="op-ind op-ind-verde"><span class="op-ind-ponto" aria-hidden="true"></span>Em dia</span>';
  }
  Ex.badgePrazoDetalhe = badgePrazoDetalhe;

  const SVG_EXTINTOR_PLACEHOLDER = '<svg class="ger-previa-svg-co2" viewBox="0 0 64 80" aria-hidden="true">'
    + '<rect x="26" y="4" width="12" height="6" rx="2" fill="#475569"/>'
    + '<path d="M32 10v7M32 13h10" stroke="#334155" stroke-width="3.5" stroke-linecap="round"/>'
    + '<path d="M42 13l11-4v11l-11-4z" fill="#1e293b"/>'
    + '<rect x="19" y="17" width="26" height="54" rx="10" fill="#dc2626"/>'
    + '<rect x="23" y="30" width="18" height="14" rx="2" fill="rgba(255,255,255,0.22)"/>'
    + '<text x="32" y="40" text-anchor="middle" font-size="9" font-weight="700" fill="#ffffff" font-family="Arial,sans-serif">CO2</text>'
    + '</svg>';

  Ex.verExtintorPrevia = async (perfil, id, opcoes = {}) => {
    try {
      const comFotos = perfil === 'gerente' || perfil === 'operador';
      const [d, f] = await Promise.all([
        Ex.api(`/${perfil}/extintores/${id}`),
        comFotos ? Ex.api(`/${perfil}/extintores/${id}/fotos`) : Promise.resolve({ itens: [] }),
      ]);
      const e = d.extintor;
      const fotos = (Array.isArray(f.itens) ? f.itens : [])
        .map((ft) => ({ ...ft, imagem: Ex.fotoUrlSegura(ft.imagem) }))
        .filter((ft) => Boolean(ft.imagem));
      const podeEditar = perfil === 'gerente' && Ex.temPermissao('editar_extintor') && opcoes.permitirEditar !== false;
      let fotoAtual = 0;

      const autorHtml = e.criado_por_nome
        ? `${esc(e.criado_por_nome)}${e.criado_por_perfil ? ` (${esc(Ex.rotulo('perfil', e.criado_por_perfil))})` : ''}${e.criado_por_codigo ? ` · <strong>${esc(e.criado_por_codigo)}</strong>` : ''}${e.criado_em ? ` em ${esc(Ex.fmtDataHora(e.criado_em))}` : ''}`
        : (e.criado_em ? esc(Ex.fmtDataHora(e.criado_em)) : '—');

      const corpoEl = document.createElement('div');
      corpoEl.className = 'ger-ext-previa';
      corpoEl.innerHTML = `
        <div class="ger-ext-previa-foto">
          ${fotos.length ? `
            <div class="ger-previa-img-box">
              <img id="ger-previa-img-principal" src="${esc(fotos[0].imagem)}" alt="Foto do extintor ${esc(e.codigo)}">
            </div>
            <div class="ger-previa-foto-meta" id="ger-previa-foto-meta">
              <strong>${esc(fotos[0].descricao || 'Foto do extintor')}</strong>
              <span>${esc(Ex.fmtData(fotos[0].data) || '')}${fotos[0].operador ? ` · ${esc(fotos[0].operador)}` : ''}</span>
            </div>
            ${fotos.length > 1 ? `
              <div class="ger-previa-thumbs">
                ${fotos.map((ft, idx) => `
                  <button type="button" class="ger-previa-thumb${idx === 0 ? ' ativo' : ''}" data-thumb="${idx}" aria-label="Ver foto ${idx + 1}">
                    <img src="${esc(ft.imagem)}" alt="">
                  </button>`).join('')}
              </div>` : ''}
          ` : `
            <div class="ger-previa-sem-foto">
              ${SVG_EXTINTOR_PLACEHOLDER}
              <strong>Sem foto cadastrada</strong>
              <span>Nenhuma imagem enviada para este equipamento ainda.</span>
            </div>`}
        </div>

        <div class="ger-ext-previa-info">
          <div class="ger-previa-topo">
            <div>
              <h4>${esc(e.codigo)}${e.tipo ? ` · ${esc(e.tipo)}` : ''}${e.capacidade ? ` · ${esc(e.capacidade)}` : ''}</h4>
              <p class="ger-previa-cli">${esc(e.cliente)}</p>
            </div>
            <div class="ger-previa-badges">
              ${badgePrazoDetalhe(e, d.dias_alerta)}
              ${estadoEnvioBadge(e)}
            </div>
          </div>

          <div class="detalhe-grid">
            <div><span>Código</span>${esc(e.codigo)}</div>
            <div><span>Cliente</span>${esc(e.cliente)}</div>
            <div><span>Tipo</span>${esc(e.tipo || '—')}</div>
            <div><span>Capacidade</span>${esc(e.capacidade || '—')}</div>
            <div><span>Local de instalação</span>${esc(e.local || '—')}</div>
            <div><span>Procedimento / Serviço</span>${esc(e.situacao_procedimento || '—')}</div>
            <div><span>Data da última vistoria</span>${Ex.fmtData(e.data_ultima_vistoria) || '—'}</div>
            <div><span>Empresa vistoriadora</span>${esc(e.empresa_ultima_vistoria || '—')}</div>
            <div><span>Data de vencimento</span><strong>${Ex.fmtData(e.data_vencimento) || '—'}</strong></div>
            <div>
              <span title="Vistoria antecipada em 1 mês em relação ao vencimento">Próxima vistoria (1 mês antes)</span>
              <strong>${Ex.fmtData(e.proxima_vistoria) || '—'}</strong>
              <small class="mudo" style="display:block;font-size:10.5px">Vistoria antecipada em 1 mês em relação ao vencimento</small>
            </div>
            <div><span>Situação do prazo</span>${esc(Ex.rotulo('ext', e.status))}</div>
            <div><span>Cadastrado por</span>${autorHtml}</div>
            <div style="grid-column:1/-1">
              <span>Endereço ${e.endereco_proprio ? 'do extintor' : '(fixo do cliente)'}</span>
              ${esc(e.endereco_texto || '—')}
              ${e.endereco_texto ? ` &nbsp;${Ex.linksRota(e.endereco_texto, { waze: perfil !== 'motorista' })}` : ''}
            </div>
          </div>
        </div>`;

      const botoes = [];
      if (podeEditar) {
        botoes.push({
          texto: 'Editar',
          classe: 'btn-primario',
          aoClicar: async (mm) => {
            mm.fechar();
            if (typeof opcoes.aoEditar === 'function') {
              await opcoes.aoEditar(e);
            } else {
              await Ex.formExtintor({
                perfil: 'gerente',
                extintor: e,
                diasAlerta: d.dias_alerta,
                onSalvo: async () => {
                  Ex.toast('Extintor atualizado.');
                  if (typeof opcoes.onAtualizado === 'function') await opcoes.onAtualizado();
                  await Ex.verExtintorPrevia(perfil, id, opcoes);
                },
              });
            }
          },
        });
      }
      botoes.push({
        texto: 'Histórico completo',
        aoClicar: (mm) => {
          mm.fechar();
          Ex.verExtintor(perfil, id, opcoes);
        },
      });
      botoes.push({ texto: 'Fechar', aoClicar: (mm) => mm.fechar() });

      const m = Ex.modal({ titulo: `Prévia do extintor · ${e.codigo}`, corpo: corpoEl, largo: true, botoes });

      corpoEl.addEventListener('click', (ev) => {
        const th = ev.target.closest('[data-thumb]');
        if (th) {
          fotoAtual = Number(th.dataset.thumb);
          const x = fotos[fotoAtual];
          if (!x) return;
          const imgP = corpoEl.querySelector('#ger-previa-img-principal');
          const metaP = corpoEl.querySelector('#ger-previa-foto-meta');
          const urlSegura = Ex.fotoUrlSegura(x.imagem);
          if (imgP && urlSegura) imgP.src = urlSegura;
          if (metaP) {
            metaP.innerHTML = `<strong>${esc(x.descricao || 'Foto do extintor')}</strong><span>${esc(Ex.fmtData(x.data) || '')}${x.operador ? ` · ${esc(x.operador)}` : ''}</span>`;
          }
          corpoEl.querySelectorAll('[data-thumb]').forEach((b) => b.classList.toggle('ativo', Number(b.dataset.thumb) === fotoAtual));
          return;
        }
        if (ev.target.id === 'ger-previa-img-principal' && fotos[fotoAtual]) {
          const x = fotos[fotoAtual];
          const urlSegura = Ex.fotoUrlSegura(x.imagem);
          if (!urlSegura) return;
          Ex.modal({
            titulo: x.descricao || `Foto · ${e.codigo}`,
            largo: true,
            corpo: `<img src="${esc(urlSegura)}" alt="" style="max-width:100%;max-height:78vh;display:block;margin:0 auto;border-radius:6px">`,
            botoes: [{ texto: 'Fechar', aoClicar: (mm) => mm.fechar() }],
          });
        }
      });
    } catch (err) {
      Ex.toast(err.message, true);
    }
  };

  Ex.verExtintor = async (perfil, id, opcoes = {}) => {
    try {
      const comFotos = perfil === 'gerente' || perfil === 'operador';
      const [d, f] = await Promise.all([
        Ex.api(`/${perfil}/extintores/${id}`),
        comFotos ? Ex.api(`/${perfil}/extintores/${id}/fotos`) : Promise.resolve({ itens: [] }),
      ]);
      const e = d.extintor, eu = Ex.sessao() || {};
      const fotos = (Array.isArray(f.itens) ? f.itens : [])
        .map((ft) => ({ ...ft, imagem: Ex.fotoUrlSegura(ft.imagem) }))
        .filter((ft) => Boolean(ft.imagem));
      const historico = Array.isArray(d.historico) ? d.historico : [];
      const podeEditar = perfil === 'gerente' && Ex.temPermissao('editar_extintor') && opcoes.permitirEditar !== false;
      const podeAddFoto = perfil === 'operador' || (perfil === 'gerente' && Ex.temPermissao('editar_extintor'));
      const podeExcluirFoto = (x) => (perfil === 'gerente' ? Ex.temPermissao('excluir_registros') : x.operador_id === eu.id);

      const autorHtml = e.criado_por_nome
        ? `${esc(e.criado_por_nome)}${e.criado_por_perfil ? ` (${esc(Ex.rotulo('perfil', e.criado_por_perfil))})` : ''}${e.criado_por_codigo ? ` · <strong>${esc(e.criado_por_codigo)}</strong>` : ''}${e.criado_em ? ` em ${esc(Ex.fmtDataHora(e.criado_em))}` : ''}`
        : (e.criado_em ? esc(Ex.fmtDataHora(e.criado_em)) : '—');

      const corpo = `<div class="detalhe-grid">
          <div><span>Código</span>${esc(e.codigo)}</div><div><span>Cliente</span>${esc(e.cliente)}</div>
          <div><span>Tipo</span>${esc(e.tipo)}</div><div><span>Capacidade</span>${esc(e.capacidade || '—')}</div>
          <div><span>Local de instalação</span>${esc(e.local || '—')}</div><div><span>Situação do prazo</span>${badgePrazoDetalhe(e)}</div>
          <div><span>Procedimento</span>${esc(e.situacao_procedimento || '—')}</div><div><span>Data de vencimento</span>${Ex.fmtData(e.data_vencimento) || '—'}</div>
          <div><span>Próxima vistoria (1 mês antes)</span>${Ex.fmtData(e.proxima_vistoria) || '—'}</div><div><span>Situação de envio</span>${estadoEnvioBadge(e) || '—'}</div>
          <div><span>Empresa da última vistoria</span>${esc(e.empresa_ultima_vistoria || '—')}</div><div><span>Data da última vistoria</span>${Ex.fmtData(e.data_ultima_vistoria) || '—'}</div>
          <div style="grid-column:1/-1"><span>Cadastrado por</span>${autorHtml}</div>
          <div style="grid-column:1/-1"><span>Endereço ${e.endereco_proprio ? 'do extintor' : '(fixo do cliente)'}</span>${esc(e.endereco_texto || '—')}
            ${e.endereco_texto ? `  ${Ex.linksRota(e.endereco_texto, { waze: perfil !== 'motorista' })}` : ''}</div></div>
        ${comFotos ? `<h4>Fotos (${fotos.length})</h4>${fotos.length ? `<div class="galeria">${fotos.map((x, i) => `<div class="foto-card">
            <img src="${esc(x.imagem)}" alt="${esc(x.descricao || 'Foto do extintor')}" data-ampliar="${i}">
            <div class="info"><strong>${esc(x.descricao || 'Sem descrição')}</strong>${Ex.fmtData(x.data)} · ${esc(x.operador || '')}
              ${podeExcluirFoto(x) ? `<div style="margin-top:6px"><button class="btn btn-sm btn-perigo" data-excluir-foto="${i}">Excluir</button></div>` : ''}</div></div>`).join('')}</div>` : '<div class="vazio">Nenhuma foto deste extintor.</div>'}` : ''}
        <h4>Últimas vistorias</h4>
        ${Ex.tabelaSimples(['Data', 'Resultado', 'Operador', 'Observação'], d.vistorias.map((v) => [Ex.fmtData(v.data), Ex.badge('vist', v.resultado), esc(v.operador || '—'), esc(v.observacao || '')]), 'Nenhuma vistoria registrada.')}
        <h4>Manutenções</h4>
        ${Ex.tabelaSimples(['Data', 'Tipo', 'Descrição', 'Custo'], d.manutencoes.map((m) => [Ex.fmtData(m.data), esc(m.tipo), esc(m.descricao || ''), Ex.moeda(m.custo)]), 'Nenhuma manutenção registrada.')}
        ${historico.length ? `<h4>Histórico de alterações (${historico.length})</h4>
        ${Ex.tabelaSimples(
          ['Data / Hora', 'Ação', 'Responsável', 'Resumo registrado'],
          historico.map((h) => [
            esc(Ex.fmtDataHora(h.criado_em)),
            esc(h.acao === 'criacao' ? 'Cadastro' : 'Edição'),
            esc([h.usuario_nome, h.usuario_perfil ? `(${Ex.rotulo('perfil', h.usuario_perfil)})` : '', h.usuario_codigo].filter(Boolean).join(' ')),
            esc(fmtResumoAlteracao(h.dados_novos_json) || '—'),
          ]),
          'Nenhuma alteração registrada.'
        )}` : ''}`;

      const botoes = [];
      if (podeEditar) {
        botoes.push({
          texto: 'Editar extintor',
          classe: 'btn-primario',
          aoClicar: async (mm) => {
            mm.fechar();
            if (typeof opcoes.aoEditar === 'function') {
              await opcoes.aoEditar(e);
            } else {
              await Ex.formExtintor({
                perfil: 'gerente',
                extintor: e,
                diasAlerta: d.dias_alerta,
                onSalvo: async () => {
                  Ex.toast('Extintor atualizado.');
                  if (typeof opcoes.onAtualizado === 'function') await opcoes.onAtualizado();
                  await Ex.verExtintor(perfil, id, opcoes);
                },
              });
            }
          },
        });
      }
      if (comFotos && podeAddFoto) {
        botoes.push({
          texto: '+ Adicionar foto', classe: podeEditar ? '' : 'btn-primario',
          aoClicar: async (mm) => {
            const ok = await Ex.formFoto({
              titulo: `Foto do extintor ${e.codigo}`,
              destaque: perfil === 'operador',
              salvar: (v, imagem) => Ex.api(`/${perfil}/extintores/${id}/fotos`, { method: 'POST', body: { imagem, descricao: v.descricao } }),
            });
            if (ok) { Ex.toast('Foto enviada.'); mm.fechar(); Ex.verExtintor(perfil, id, opcoes); }
          },
        });
      }
      botoes.push({ texto: 'Fechar', aoClicar: (mm) => mm.fechar() });
      const m = Ex.modal({ titulo: 'Extintor ' + e.codigo, corpo, largo: true, botoes });
      m.corpo.addEventListener('click', async (ev) => {
        const am = ev.target.closest('[data-ampliar]');
        if (am) {
          const x = fotos[Number(am.dataset.ampliar)];
          const urlSegura = x ? Ex.fotoUrlSegura(x.imagem) : '';
          if (!urlSegura) return;
          Ex.modal({ titulo: x.descricao || 'Foto', largo: true, corpo: `<img src="${esc(urlSegura)}" alt="" style="max-width:100%;border-radius:6px">`, botoes: [{ texto: 'Fechar', aoClicar: (mm) => mm.fechar() }] });
          return;
        }
        const ex = ev.target.closest('[data-excluir-foto]');
        if (ex) {
          const x = fotos[Number(ex.dataset.excluirFoto)];
          if (!(await Ex.confirmar('Excluir esta foto?', { textoOk: 'Excluir', perigo: true }))) return;
          try { await Ex.api(`/${perfil}/fotos/${x.id}`, { method: 'DELETE' }); Ex.toast('Foto excluída.'); m.fechar(); Ex.verExtintor(perfil, id, opcoes); }
          catch (err) { Ex.toast(err.message, true); }
        }
      });
    } catch (e) { Ex.toast(e.message, true); }
  };
  Ex.verCliente = async (perfil, id) => {
    try {
      const d = await Ex.api(`/${perfil}/clientes/${id}`);
      const c = d.cliente;
      const corpo = `<div class="detalhe-grid">
          <div><span>Nome</span>${esc(c.nome)}</div><div><span>Telefone</span>${esc(c.telefone || '—')}</div>
          <div><span>E-mail</span>${esc(c.email || '—')}</div><div><span>Complemento</span>${esc(c.complemento || '—')}</div>
          <div style="grid-column:1/-1"><span>Endereço fixo</span>${esc(c.endereco_texto || '—')}${c.endereco_texto ? `  ${Ex.linksRota(c.endereco_texto, { waze: perfil !== 'motorista' })}` : ''}</div></div>
        <h4>Extintores (${d.extintores.length})</h4>
        ${Ex.tabelaSimples(['Código', 'Tipo', 'Status', 'Vencimento', 'Próx. vistoria'], d.extintores.map((e) => [esc(e.codigo), esc(e.tipo), Ex.badge('ext', e.status), Ex.fmtData(e.data_vencimento || e.proxima_vistoria) || '—', Ex.fmtData(e.proxima_vistoria) || '—']), 'Nenhum extintor cadastrado.')}
        <h4>Últimas ordens de serviço</h4>
        ${Ex.tabelaSimples(['Nº OS', 'Tipo', 'Status', 'Data'], d.ordens.map((o) => [esc(o.numero), esc(o.tipo), Ex.badge('os', o.status), Ex.fmtData(o.data)]), 'Nenhuma ordem de serviço.')}`;
      Ex.modal({ titulo: c.nome, corpo, largo: true, botoes: [{ texto: 'Fechar', aoClicar: (m) => m.fechar() }] });
    } catch (e) { Ex.toast(e.message, true); }
  };

  /* ---------- exportar / imprimir ---------- */
  function baixarBlob(nomeArquivo, conteudo, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([conteudo], { type: mime }));
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  Ex.csv = (nomeArquivo, colunas, linhas) => {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const txt = '\uFEFF' + [colunas, ...linhas].map((l) => l.map(q).join(';')).join('\r\n');
    baixarBlob(nomeArquivo, txt, 'text/csv;charset=utf-8');
  };

  Ex.exportarExcel = (nomeArquivo, titulo, colunas, linhas) => {
    const empresa = Ex.obterNomeEmpresa();
    const nomeFinal = /\.xls$/i.test(nomeArquivo) ? nomeArquivo : `${nomeArquivo}.xls`;
    const cab = colunas.map((c) => `<th style="background:#f1f4f7;border:1px solid #9aa5b4;padding:6px 8px;font-weight:bold;text-align:left">${esc(c)}</th>`).join('');
    const corpo = linhas.map((l) => `<tr>${l.map((c) => `<td style="border:1px solid #cfd5dc;padding:5px 8px;mso-number-format:'\\@'">${esc(c ?? '')}</td>`).join('')}</tr>`).join('');
    const doc = `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" lang="pt-BR">
<head><meta charset="utf-8"><title>${esc(titulo)}</title></head>
<body>
  <h2 style="font-family:Arial,sans-serif;color:#b42318;margin:0 0 6px">${esc(empresa)}</h2>
  <h3 style="font-family:Arial,sans-serif;color:#172033;margin:0 0 10px">${esc(titulo)}</h3>
  <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:11pt">
    <thead><tr>${cab}</tr></thead>
    <tbody>${corpo}</tbody>
  </table>
</body>
</html>`;
    baixarBlob(nomeFinal, '\uFEFF' + doc, 'application/vnd.ms-excel;charset=utf-8');
  };

  Ex.exportarWord = (nomeArquivo, titulo, subtituloHtml, colunas, linhas) => {
    const empresa = Ex.obterNomeEmpresa();
    const nomeFinal = /\.doc$/i.test(nomeArquivo) ? nomeArquivo : `${nomeArquivo}.doc`;
    const cab = colunas.map((c) => `<th style="background:#f1f4f7;border:1px solid #8a94a6;padding:6px 8px;font-size:10pt;text-align:left">${esc(c)}</th>`).join('');
    const corpo = linhas.map((l) => `<tr>${l.map((c) => `<td style="border:1px solid #c5ccd6;padding:5px 8px;font-size:10pt">${esc(c ?? '')}</td>`).join('')}</tr>`).join('');
    const doc = `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="pt-BR">
<head><meta charset="utf-8"><title>${esc(titulo)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #172033; font-size: 10.5pt; }
  h1 { font-size: 16pt; color: #b42318; margin: 0 0 4pt; }
  h2 { font-size: 13pt; color: #172033; margin: 0 0 8pt; }
  .sub { font-size: 9.5pt; color: #475467; margin-bottom: 10pt; }
  table { width: 100%; border-collapse: collapse; }
</style>
</head>
<body>
  <h1>${esc(empresa)}</h1>
  <h2>${esc(titulo)}</h2>
  ${subtituloHtml ? `<div class="sub">${subtituloHtml}</div>` : ''}
  <table><thead><tr>${cab}</tr></thead><tbody>${corpo}</tbody></table>
  <p style="margin-top:14pt;font-size:9pt;color:#667085">Emitido em ${esc(Ex.fmtData(Ex.hoje()))}</p>
</body>
</html>`;
    baixarBlob(nomeFinal, '\uFEFF' + doc, 'application/msword;charset=utf-8');
  };

  Ex.imprimir = (titulo, html) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const d = f.contentWindow.document;
    d.open();
    d.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
      body{font-family:Arial,Helvetica,sans-serif;color:#172033;padding:24px;font-size:12px}
      h1{font-size:18px;margin:0 0 4px} h2{font-size:14px;margin:0 0 12px;color:#46505e}
      table{width:100%;border-collapse:collapse;margin-top:10px} th,td{border:1px solid #cfd5dc;padding:6px 8px;text-align:left;font-size:11px}
      th{background:#f1f4f7} .linha{display:flex;gap:30px;margin:6px 0} .assin{margin-top:50px;display:flex;gap:40px}
      .assin div{flex:1;border-top:1px solid #172033;text-align:center;padding-top:4px;font-size:11px}
      </style></head><body>${html}</body></html>`);
    d.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 250);
  };

  Ex.imprimirA4 = (titulo, empresaNome, htmlCorpo) => {
    const empresa = empresaNome || Ex.obterNomeEmpresa();
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const d = f.contentWindow.document;
    d.open();
    d.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
      @page { size: A4 portrait; margin: 14mm; }
      body { font-family: Arial, Helvetica, sans-serif; color: #172033; font-size: 11px; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .a4-cab { border-bottom: 2px solid #b42318; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
      .a4-cab h1 { font-size: 18px; color: #b42318; margin: 0 0 3px; }
      .a4-cab h2 { font-size: 13px; color: #172033; margin: 0; font-weight: 600; }
      .a4-meta { font-size: 10px; color: #475467; text-align: right; }
      .a4-resumo { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
      .a4-resumo span { border: 1px solid #d0d5dd; border-radius: 4px; padding: 4px 8px; background: #f9fafb; font-size: 10.5px; }
      table { width: 100%; border-collapse: collapse; margin-top: 6px; }
      th, td { border: 1px solid #b8c2cc; padding: 5px 7px; text-align: left; font-size: 10.5px; }
      th { background: #f1f4f7; color: #172033; font-weight: 700; }
      tr { page-break-inside: avoid; }
      thead { display: table-header-group; }
      .a4-rod { margin-top: 14px; font-size: 10px; color: #667085; display: flex; justify-content: space-between; }
    </style></head><body>
      <div class="a4-cab">
        <div>
          <h1>${esc(empresa)}</h1>
          <h2>${esc(titulo)}</h2>
        </div>
        <div class="a4-meta">Documento A4<br>Emitido em ${esc(Ex.fmtData(Ex.hoje()))}</div>
      </div>
      ${htmlCorpo}
      <div class="a4-rod"><span>${esc(empresa)}</span><span>Página gerada pelo sistema</span></div>
    </body></html>`);
    d.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 250);
  };

  /* ---------- casca das páginas por perfil ---------- */
  /*
   * Ex.app({ perfil, paginas:{ nome: async (container, ctx) => {} }, padrao })
   * O menu usa <li data-pagina="nome" data-titulo="Título">; a rota é o hash (#nome).
   */
  Ex.app = async ({ perfil, paginas, padrao = 'inicio' }) => {
    let sessao = Ex.sessao();
    if (!sessao || !sessao.id || !sessao.perfil) {
      try {
        const d = await Ex.api('/eu', { ignorarExpiracao: true });
        if (!d || !d.usuario || !d.usuario.perfil) { Ex.irLogin(); return; }
        if (d.empresa_nome) Ex.atualizarNomeEmpresa(d.empresa_nome);
        sessao = { ...d.usuario };
        Ex.salvarSessao(sessao, false);
      } catch {
        Ex.irLogin();
        return;
      }
    }
    if (sessao.perfil !== perfil) { Ex.irPainel(sessao.perfil); return; }

    Ex.atualizarNomeEmpresa(Ex.obterNomeEmpresa());

    const primeiro = sessao.nome.split(' ')[0];
    document.querySelectorAll('.nomeUsuario').forEach((e) => { e.textContent = sessao.nome; });
    document.querySelectorAll('.primeiroNome').forEach((e) => { e.textContent = primeiro; });
    document.querySelectorAll('.sair').forEach((e) => { e.onclick = Ex.sair; });
    const dt = Ex.dataExtensa();
    document.querySelectorAll('.dataCurta').forEach((e) => { e.textContent = `${dt.semana}, ${dt.dia}`; });

    const alvo = document.getElementById('pagina');
    const itens = [...document.querySelectorAll('.menu li[data-pagina]')];

    Ex.aplicarVisibilidadeMenu = () => {
      if (perfil !== 'gerente') return;
      itens.forEach((li) => {
        const pg = li.dataset.pagina;
        if (pg === 'extintores' || pg === 'calendario') li.hidden = !Ex.temPermissao('mod_extintores');
        else if (pg === 'pecas') li.hidden = !Ex.temPermissao('mod_pecas');
        else if (pg === 'relatorios') li.hidden = !Ex.temPermissao('ver_exportar_relatorios');
        else if (pg === 'funcionarios') li.hidden = !Ex.ehMaster() && !Ex.temPermissao('editar_funcionarios');
      });
    };
    Ex.aplicarVisibilidadeMenu();

    // confirma no servidor que a sessão ainda vale e sincroniza permissões atualizadas
    Ex.api('/eu').then((d) => {
      if (!d || !d.usuario) return;
      if (d.empresa_nome) Ex.atualizarNomeEmpresa(d.empresa_nome);
      if (d.usuario.perfil !== perfil) {
        Ex.irPainel(d.usuario.perfil);
        return;
      }
      const lembrar = Boolean(localStorage.getItem(CHAVE));
      const atualizada = { ...(Ex.sessao() || {}), ...d.usuario };
      Ex.salvarSessao(atualizada, lembrar);
      document.querySelectorAll('.nomeUsuario').forEach((e) => { e.textContent = atualizada.nome; });
      Ex.aplicarVisibilidadeMenu();
      window.dispatchEvent(new CustomEvent('ex:sessao-atualizada', { detail: atualizada }));
    }).catch(() => {});

    // menu hambúrguer: abre/fecha e fecha ao escolher uma opção
    const menu = document.querySelector('.menu'), barra = document.querySelector('.barra');
    const fundo = document.createElement('div'); fundo.className = 'menu-fundo'; document.body.appendChild(fundo);
    const btnMenu = document.createElement('button');
    btnMenu.type = 'button'; btnMenu.className = 'btnMenu'; btnMenu.setAttribute('aria-label', 'Abrir menu'); btnMenu.setAttribute('aria-expanded', 'false');
    btnMenu.innerHTML = '<span></span><span></span><span></span>';
    if (barra) barra.prepend(btnMenu);
    const alternarMenu = (abrir) => {
      const a = abrir === undefined ? !menu.classList.contains('aberto') : abrir;
      menu.classList.toggle('aberto', a); fundo.classList.toggle('aberto', a);
      btnMenu.setAttribute('aria-expanded', String(a));
    };
    btnMenu.onclick = () => alternarMenu();
    fundo.onclick = () => alternarMenu(false);
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') alternarMenu(false); });
    itens.forEach((li) => { li.onclick = () => { alternarMenu(false); location.hash = '#' + li.dataset.pagina; }; });
    document.querySelectorAll('.sair').forEach((e) => { e.onclick = Ex.sair; });

    let cargaAtual = 0;
    async function rotear() {
      const token = ++cargaAtual;
      const [nome0, qs] = (location.hash || '').slice(1).split('?');   // ex.: #clientes?novo
      let nome = nome0 || padrao;
      if (!paginas[nome]) nome = padrao;
      const query = new URLSearchParams(qs || '');
      itens.forEach((li) => li.classList.toggle('ativo', li.dataset.pagina === nome));
      const li = itens.find((x) => x.dataset.pagina === nome);
      const tit = document.getElementById('tituloPagina');
      if (tit && li) tit.textContent = li.dataset.titulo || '';
      document.title = `${li ? li.dataset.titulo + ' · ' : ''}Extinsul`;
      const cont = document.createElement('div');          // contêiner novo: respostas atrasadas não sobrescrevem a aba atual
      cont.innerHTML = Ex.carregando({ texto: 'Carregando…' });
      alvo.replaceChildren(cont);
      window.scrollTo(0, 0);
      Ex.telaCarregando.mostrar('Carregando');
      try {
        await paginas[nome](cont, { sessao: Ex.sessao() || sessao, perfil, query, api: Ex.apiDe(perfil) });
        if (token === cargaAtual) cont.classList.add('ex-pagina-entra');
      } catch (e) {
        console.error(e);
        if (token === cargaAtual) {
          cont.innerHTML = `<div class="aviso-vazio">${esc(e.message || 'Erro ao carregar a página.')}</div>`;
          cont.classList.add('ex-pagina-entra');
        }
      } finally {
        if (token === cargaAtual) Ex.telaCarregando.esconder(true);
      }
    }
    window.addEventListener('hashchange', rotear);
    Ex.recarregarPagina = rotear;
    rotear();
  };
})();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

function limparModulos() {
  for (const mod of ['./db', './util', './migrate', './rotas', './auth', './shared', './pecas', './reservas', './operador', './gerente', './motorista', '../src/app']) {
    try {
      delete require.cache[require.resolve(mod)];
    } catch { /* ignora */ }
  }
}

function criarDomSimulado({ innerWidth = 1280, innerHeight = 800, vozes = [{ name: 'Luciana', lang: 'pt-BR' }] } = {}) {
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.detail = init.detail;
      this.target = null;
      this.defaultPrevented = false;
      this._stopped = false;
      this.clientX = init.clientX ?? 0;
      this.clientY = init.clientY ?? 0;
      this.button = init.button;
      this.touches = init.touches;
      this.changedTouches = init.changedTouches;
      this.key = init.key;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
    stopImmediatePropagation() { this._stopped = true; }
  }

  class FakeClassList {
    constructor(el) { this.el = el; this._set = new Set(); }
    _syncFromAttr(val) {
      this._set = new Set(String(val || '').trim().split(/\s+/).filter(Boolean));
    }
    add(...cls) { cls.forEach((c) => c && this._set.add(c)); }
    remove(...cls) { cls.forEach((c) => this._set.delete(c)); }
    toggle(c, force) {
      if (force === undefined) {
        if (this._set.has(c)) { this._set.delete(c); return false; }
        this._set.add(c); return true;
      }
      if (force) this._set.add(c); else this._set.delete(c);
      return Boolean(force);
    }
    contains(c) { return this._set.has(c); }
    toString() { return [...this._set].join(' '); }
  }

  class FakeStyle {
    constructor() { this._map = new Map(); }
    setProperty(k, v) { this._map.set(String(k), String(v)); }
    getPropertyValue(k) { return this._map.get(String(k)) || ''; }
    removeProperty(k) { this._map.delete(String(k)); }
  }

  class FakeNode {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.classList = new FakeClassList(this);
      this.style = new FakeStyle();
      this._listeners = new Map();
      this._textContent = '';
      this._innerHTML = '';
      this.hidden = false;
      this.disabled = false;
      this.value = '';
      this.checked = false;
      this._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      this.shadowRoot = null;
    }
    get id() { return this.attributes.get('id') || ''; }
    set id(v) { this.attributes.set('id', String(v)); }
    get name() { return this.attributes.get('name') || ''; }
    set name(v) { this.attributes.set('name', String(v)); }
    get type() { return this.attributes.get('type') || ''; }
    set type(v) { this.attributes.set('type', String(v)); }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList._syncFromAttr(v); }
    get childElementCount() { return this.children.length; }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join(' ');
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.children = [];
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(html) {
      this._innerHTML = String(html || '');
      this.children = [];
      if (this.id === 'op-painel-acessibilidade') {
        const mk = (tag, attrs = {}, txt = '') => {
          const el = new FakeNode(tag);
          Object.entries(attrs).forEach(([k, val]) => el.setAttribute(k, val));
          if (txt) el._textContent = txt;
          this.appendChild(el);
          return el;
        };
        mk('p', { class: 'op-acess-sub' });
        mk('strong', { 'data-acess-fonte-val': '' }, '100%');
        mk('strong', { 'data-acess-tipo-val': '' }, 'Padrão');
        mk('strong', { 'data-acess-escala-val': '' }, '100%');
        mk('strong', { 'data-acess-vel-val': '' }, '1x');
        [100, 110, 120, 130, 140, 150].forEach((f) => {
          mk('button', { type: 'button', class: `op-acess-opt${f === 100 ? ' ativo' : ''}`, 'data-acess-fonte': String(f) }, `${f}%`);
        });
        ['padrao', 'legivel', 'mono'].forEach((tp) => {
          mk('button', { type: 'button', class: `op-acess-opt${tp === 'padrao' ? ' ativo' : ''}`, 'data-acess-tipo': tp }, tp);
        });
        [90, 100, 110, 120].forEach((esc) => {
          mk('button', { type: 'button', class: `op-acess-opt${esc === 100 ? ' ativo' : ''}`, 'data-acess-escala': String(esc) }, `${esc}%`);
        });
        const bLeitor = mk('button', { type: 'button', class: 'op-acess-toggle', 'data-acess-leitor': '' });
        const chL = new FakeNode('span'); chL.className = 'op-acess-chave'; chL._textContent = 'Desativado'; bLeitor.appendChild(chL);
        mk('button', { type: 'button', class: 'btn btn-sm', 'data-acess-voz-pausar': '' }, 'Pausar');
        mk('button', { type: 'button', class: 'btn btn-sm', 'data-acess-voz-parar': '' }, 'Parar');
        [0.75, 1, 1.25, 1.5, 1.75, 2].forEach((v) => {
          mk('button', { type: 'button', class: `op-acess-opt${v === 1 ? ' ativo' : ''}`, 'data-acess-vel': String(v) }, `${v}x`);
        });
        mk('div', { id: 'op-acess-voz-aviso', class: 'op-acess-voz-aviso', hidden: '' });
        const bCont = mk('button', { type: 'button', class: 'op-acess-toggle', 'data-acess-contraste': '' });
        const chC = new FakeNode('span'); chC.className = 'op-acess-chave'; chC._textContent = 'Desativado'; bCont.appendChild(chC);
        mk('button', { type: 'button', class: 'btn btn-sm', 'data-acess-vlibras-reset': '' }, 'Voltar à posição original');
        mk('div', { id: 'op-acess-status', class: 'op-acess-status' });
        mk('button', { type: 'button', class: 'btn btn-sm', 'data-acess-padrao': '' }, 'Restaurar padrão');
        mk('button', { type: 'button', class: 'op-acess-fechar', 'data-acess-fechar': '' }, '×');
      }
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'class') this.classList._syncFromAttr(v);
      if (k === 'hidden') this.hidden = true;
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === 'hidden') this.hidden = false;
    }
    appendChild(child) {
      child.parentNode = this;
      if (this._ownerDoc) {
        const marcar = (n) => {
          n._ownerDoc = this._ownerDoc;
          n.children.forEach(marcar);
        };
        marcar(child);
      }
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
      }
    }
    cloneNode() {
      const c = new FakeNode(this.tagName);
      c._textContent = this._textContent;
      this.children.forEach((ch) => c.appendChild(ch.cloneNode()));
      return c;
    }
    attachShadow() {
      this.shadowRoot = new FakeNode('#shadow');
      this.shadowRoot.getElementById = (id) => this.shadowRoot.querySelector(`#${id}`);
      return this.shadowRoot;
    }
    addEventListener(t, fn, opt) {
      const cap = typeof opt === 'boolean' ? opt : Boolean(opt && opt.capture);
      if (!this._listeners.has(t)) this._listeners.set(t, []);
      this._listeners.get(t).push({ fn, cap });
    }
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      const chain = [];
      let cur = this;
      while (cur) { chain.push(cur); cur = cur.parentNode; }
      for (let i = chain.length - 1; i >= 0; i--) {
        for (const h of chain[i]._listeners.get(ev.type) || []) {
          if (h.cap && !ev._stopped) h.fn(ev);
        }
      }
      for (let i = 0; i < chain.length; i++) {
        for (const h of chain[i]._listeners.get(ev.type) || []) {
          if (!h.cap && !ev._stopped) h.fn(ev);
        }
      }
      return !ev.defaultPrevented;
    }
    focus() {
      const doc = this._ownerDoc;
      if (doc) doc.dispatchEvent(new FakeEvent('focusin', { bubbles: true }), this);
    }
    click() {
      this.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
    }
    matches(sel) {
      return sel.split(',').map((s) => s.trim()).some((s) => {
        if (!s) return false;
        if (s.startsWith('#')) return this.id === s.slice(1);
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        if (s === '[vw].enabled') return this.attributes.has('vw') && this.classList.contains('enabled');
        const mAttr = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(s);
        if (mAttr) {
          if (!this.attributes.has(mAttr[1])) return false;
          return mAttr[2] !== undefined ? this.attributes.get(mAttr[1]) === mAttr[2] : true;
        }
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const res = [];
      const walk = (n) => {
        for (const ch of n.children) {
          if (ch.matches(sel)) res.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return res;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    getBoundingClientRect() {
      const leftStr = this.style.getPropertyValue('left');
      const topStr = this.style.getPropertyValue('top');
      if (leftStr && topStr && leftStr.endsWith('px') && topStr.endsWith('px')) {
        const l = parseFloat(leftStr);
        const t = parseFloat(topStr);
        const w = this._rect.width || 44;
        const h = this._rect.height || 44;
        return { left: l, top: t, width: w, height: h, right: l + w, bottom: t + h };
      }
      return { ...this._rect };
    }
  }

  const doc = new FakeNode('#document');
  const body = new FakeNode('body');
  doc._ownerDoc = doc;
  body._ownerDoc = doc;
  doc.appendChild(body);
  doc.body = body;
  doc.documentElement = { clientWidth: innerWidth, clientHeight: innerHeight };
  doc.readyState = 'complete';
  doc.createElement = (tag) => {
    const n = new FakeNode(tag);
    n._ownerDoc = doc;
    return n;
  };
  doc.getElementById = (id) => doc.querySelector(`#${id}`);
  const origDispatch = doc.dispatchEvent.bind(doc);
  doc.dispatchEvent = (ev, explicitTarget) => {
    if (explicitTarget) ev.target = explicitTarget;
    return origDispatch(ev);
  };

  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  const falas = [];
  const acoesSynth = [];
  const vozesLista = [...vozes];
  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.lang = '';
      this.voice = null;
      this.rate = 1;
    }
  }
  const speechSynthesis = {
    speaking: false,
    paused: false,
    getVoices: () => vozesLista,
    addEventListener: () => {},
    speak: (u) => {
      speechSynthesis.speaking = true;
      speechSynthesis.paused = false;
      falas.push({ text: u.text, lang: u.lang, rate: u.rate, voice: u.voice ? u.voice.name : null });
    },
    pause: () => {
      speechSynthesis.paused = true;
      acoesSynth.push('pause');
    },
    resume: () => {
      speechSynthesis.paused = false;
      acoesSynth.push('resume');
    },
    cancel: () => {
      speechSynthesis.speaking = false;
      speechSynthesis.paused = false;
      acoesSynth.push('cancel');
    },
  };

  const winListeners = new Map();
  const win = {
    innerWidth,
    innerHeight,
    document: doc,
    localStorage,
    speechSynthesis,
    SpeechSynthesisUtterance: FakeUtterance,
    CustomEvent: FakeEvent,
    Event: FakeEvent,
    CSS: { escape: (s) => s },
    PointerEvent: function () {},
    requestAnimationFrame: (fn) => { fn(); return 1; },
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    addEventListener: (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    dispatchEvent: (ev) => {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
      return true;
    },
    setTimeout,
    clearTimeout,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Date,
  };
  win.window = win;

  return { win, doc, body, storageMap, falas, acoesSynth, vozesLista, FakeEvent, FakeNode };
}

test('Acessibilidade e VLibras: voz pt-BR, privacidade de PIN, persistencia por usuario, fallback local, CSP e anti-sobreposicao mobile', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'extinsul-acess-'));
  const dbPath = path.join(tmpDir, 'teste.db');
  const prevUrl = process.env.TURSO_DATABASE_URL;
  const prevToken = process.env.TURSO_AUTH_TOKEN;

  delete process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file:' + dbPath;
  limparModulos();

  const db = require('./db');
  const { migrar } = require('./migrate');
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

  async function req(caminho, { method = 'GET', jar, body } = {}) {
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
    const json = await res.json().catch(() => null);
    return { status: res.status, headers: res.headers, json };
  }

  async function autenticar(nome, pin) {
    const jar = new Map();
    const p1 = await req('/api/login', { method: 'POST', jar, body: { pin } });
    assert.equal(p1.status, 200);
    const p2 = await req('/api/login/confirmar-nome', {
      method: 'POST',
      jar,
      body: { desafio_token: p1.json.desafio_token, nome },
    });
    assert.equal(p2.status, 200);
    return { jar, usuario: p2.json.usuario, acessibilidade: p2.json.acessibilidade };
  }

  const codigoAcess = fs.readFileSync(path.join(__dirname, '..', 'js', 'acessibilidade.js'), 'utf8');
  const codigoVlibras = fs.readFileSync(path.join(__dirname, '..', 'js', 'vlibras-init.js'), 'utf8');

  try {
    // =========================================================================
    // TESTE 4 (HTML & CSP): VLibras presente nas 4 telas e CSP libera jsdelivr/WASM
    // =========================================================================
    const htmls = ['index.html', 'gerente/index.html', 'operador/index.html', 'motorista/index.html'];
    for (const rel of htmls) {
      const conteudo = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      assert.match(conteudo, /https:\/\/vlibras\.gov\.br\/app\/vlibras-plugin\.js/);
      assert.match(conteudo, /vlibras-init\.js/);
      assert.match(conteudo, /acessibilidade\.js/);
    }
    const statusResp = await req('/api/login/status');
    const csp = statusResp.headers.get('content-security-policy') || '';
    assert.ok(csp.includes('https://cdn.jsdelivr.net'));
    assert.ok(csp.includes('https://vlibras.gov.br'));
    assert.ok(csp.includes("'wasm-unsafe-eval'"));
    assert.ok(csp.includes('worker-src'));
    assert.equal(csp.split(';').find((d) => d.trim().startsWith('script-src')).includes("'unsafe-inline'"), false);

    // =========================================================================
    // TESTE 2 & 3 (Banco + Isolamento entre Gerente, Operador e Motorista)
    // =========================================================================
    const ger = await autenticar('Carlos Silva', '111111');
    const op = await autenticar('João Pereira', '222222');
    const mot = await autenticar('Roberto Almeida', '333333');

    assert.equal((await req('/api/acessibilidade', {
      method: 'PUT',
      jar: ger.jar,
      body: { tamanho_fonte: 130, escala: 110, tipo_fonte: 'mono', leitor_tela: true, velocidade_voz: 1.5, alto_contraste: true, vlibras_pos: { x_pct: 20, y_pct: 30 } },
    })).status, 200);

    assert.equal((await req('/api/acessibilidade', {
      method: 'PUT',
      jar: op.jar,
      body: { tamanho_fonte: 150, escala: 120, tipo_fonte: 'legivel', leitor_tela: false, velocidade_voz: 1, alto_contraste: false, vlibras_pos: { x_pct: 80, y_pct: 15 } },
    })).status, 200);

    assert.equal((await req('/api/acessibilidade', {
      method: 'PUT',
      jar: mot.jar,
      body: { tamanho_fonte: 110, escala: 90, tipo_fonte: 'padrao', leitor_tela: true, velocidade_voz: 1.25, alto_contraste: false, vlibras_pos: null },
    })).status, 200);

    // Novo login em outro aparelho confirma restauração isolada de cada perfil
    const gerNovo = await autenticar('Carlos Silva', '111111');
    const opNovo = await autenticar('João Pereira', '222222');
    const motNovo = await autenticar('Roberto Almeida', '333333');

    assert.deepEqual(
      { f: gerNovo.acessibilidade.tamanho_fonte, e: gerNovo.acessibilidade.escala, t: gerNovo.acessibilidade.tipo_fonte, v: gerNovo.acessibilidade.velocidade_voz, p: gerNovo.acessibilidade.vlibras_pos },
      { f: 130, e: 110, t: 'mono', v: 1.5, p: { x_pct: 20, y_pct: 30 } },
    );
    assert.deepEqual(
      { f: opNovo.acessibilidade.tamanho_fonte, e: opNovo.acessibilidade.escala, t: opNovo.acessibilidade.tipo_fonte, p: opNovo.acessibilidade.vlibras_pos },
      { f: 150, e: 120, t: 'legivel', p: { x_pct: 80, y_pct: 15 } },
    );
    assert.deepEqual(
      { f: motNovo.acessibilidade.tamanho_fonte, e: motNovo.acessibilidade.escala, t: motNovo.acessibilidade.tipo_fonte, v: motNovo.acessibilidade.velocidade_voz, p: motNovo.acessibilidade.vlibras_pos },
      { f: 110, e: 90, t: 'padrao', v: 1.25, p: null },
    );

    // =========================================================================
    // TESTE 1 & Fallback Local (Front-end em VM: SpeechSynthesis pt-BR, PIN seguro e cópia local)
    // =========================================================================
    const sim = criarDomSimulado({ innerWidth: 375, innerHeight: 667 });
    let falharPut = false;

    const btnSalvar = new sim.FakeNode('button');
    btnSalvar.textContent = 'Salvar pedido';
    sim.body.appendChild(btnSalvar);

    const h2 = new sim.FakeNode('h2');
    h2.textContent = 'Pedidos do Motorista';
    sim.body.appendChild(h2);

    const lblPin = new sim.FakeNode('label');
    lblPin.setAttribute('for', 'senha');
    lblPin.textContent = 'PIN de acesso';
    sim.body.appendChild(lblPin);

    const inputPin = new sim.FakeNode('input');
    inputPin.id = 'senha';
    inputPin.name = 'pin';
    inputPin.type = 'password';
    inputPin.value = '987654';
    sim.body.appendChild(inputPin);

    // Sino e menu no topo do celular (375x667) para verificar anti-sobreposição
    const sino = new sim.FakeNode('button');
    sino.id = 'mot-sino-btn';
    sino._rect = { left: 325, top: 12, width: 38, height: 38, right: 363, bottom: 50 };
    sim.body.appendChild(sino);

    const btnMenu = new sim.FakeNode('button');
    btnMenu.className = 'btnMenu';
    btnMenu._rect = { left: 12, top: 12, width: 38, height: 38, right: 50, bottom: 50 };
    sim.body.appendChild(btnMenu);

    let widgetInits = 0;
    sim.win.VLibras = {
      Widget: function () {
        widgetInits += 1;
        const wrap = new sim.FakeNode('div');
        wrap.id = 'vlibras-access-wrapper';
        const sr = wrap.attachShadow({ mode: 'open' });
        const acc = new sim.FakeNode('div');
        acc.id = 'vlibras-access';
        acc._rect = { left: 321, top: 313, width: 44, height: 44, right: 365, bottom: 357 };
        const btn = new sim.FakeNode('button');
        btn.id = 'vlibras-button';
        btn._rect = { left: 321, top: 313, width: 44, height: 44, right: 365, bottom: 357 };
        acc.appendChild(btn);
        sr.appendChild(acc);
        sim.body.appendChild(wrap);
      },
    };

    sim.win.Ex = {
      sessao: () => opNovo.usuario,
      api: async (caminho, opts = {}) => {
        if (opts.method === 'PUT' && falharPut) {
          throw new Error('Falha simulada no banco');
        }
        return req('/api' + caminho, { method: opts.method || 'GET', jar: opNovo.jar, body: opts.body }).then((r) => {
          if (r.status >= 400) throw new Error((r.json && r.json.erro) || 'Erro API');
          return r.json;
        });
      },
      toast: (msg) => {
        sim.win.dispatchEvent(new sim.FakeEvent('ex:mensagem-acessibilidade', { detail: { texto: msg, tipo: 'toast' } }));
      },
    };

    const ctx = vm.createContext(sim.win);
    vm.runInContext(codigoAcess, ctx);
    vm.runInContext(codigoVlibras, ctx);
    // Segunda tentativa de inicializar VLibras não deve duplicar o widget
    vm.runInContext(codigoVlibras, ctx);
    assert.equal(widgetInits, 1);

    // Simula disparo assíncrono de sessão atualizada (Ex.app) para restaurar do banco
    sim.win.dispatchEvent(new sim.FakeEvent('ex:sessao-atualizada', { detail: opNovo.usuario }));
    await new Promise((r) => setTimeout(r, 80));

    // Define FAB com posição fixa mobile (375x667)
    const fab = sim.doc.getElementById('op-btn-acessibilidade');
    fab._rect = { left: 313, top: 605, width: 48, height: 48, right: 361, bottom: 653 };
    sim.win.ExVlibras.sincronizar();

    // Ativa leitor de voz e altera velocidade para 1.25x no painel
    const painel = sim.doc.getElementById('op-painel-acessibilidade');
    painel.querySelector('[data-acess-leitor]').click();
    await new Promise((r) => setTimeout(r, 40));
    painel.querySelector('[data-acess-vel="1.25"]').click();
    await new Promise((r) => setTimeout(r, 40));

    // Testa leitura de botão, título, notificação e proteção de PIN (inclusive com olho aberto!)
    sim.falas.length = 0;
    btnSalvar.focus();
    h2.click();
    sim.win.Ex.toast('Presença registrada');
    inputPin.focus();
    inputPin.type = 'text'; // simula botão "Mostrar PIN"
    inputPin.click();

    const textosFalados = sim.falas.map((f) => f.text);
    assert.ok(textosFalados.some((t) => t.includes('Salvar pedido')));
    assert.ok(textosFalados.some((t) => t.includes('Pedidos do Motorista')));
    assert.ok(textosFalados.some((t) => t.includes('Presença registrada')));
    assert.ok(sim.falas.every((f) => f.lang === 'pt-BR' && f.rate === 1.25));
    assert.equal(textosFalados.some((t) => t.includes('987654')), false);

    // Pausar / Retomar / Parar
    sim.acoesSynth.length = 0;
    painel.querySelector('[data-acess-voz-pausar]').click();
    painel.querySelector('[data-acess-voz-pausar]').click();
    painel.querySelector('[data-acess-voz-parar]').click();
    assert.ok(sim.acoesSynth.includes('pause'));
    assert.ok(sim.acoesSynth.includes('resume'));
    assert.ok(sim.acoesSynth.includes('cancel'));

    // Aviso claro quando aparelho não tem voz em português
    sim.vozesLista.splice(0, sim.vozesLista.length, { name: 'Samantha', lang: 'en-US' });
    sim.win.ExAcessibilidade.verificarVozesDisponiveis(true);
    const avisoVoz = painel.querySelector('#op-acess-voz-aviso');
    assert.equal(avisoVoz.hidden, false);
    assert.match(avisoVoz.textContent, /Nenhuma voz em português/i);

    // Falha no banco ao mudar fonte: mantém escolha local temporária e avisa sem perder
    falharPut = true;
    painel.querySelector('[data-acess-fonte="140"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(sim.win.ExAcessibilidade.obterEstado().tamanho_fonte, 140);
    assert.ok(sim.storageMap.get('extinsul_acess_pendente_' + opNovo.usuario.id));
    assert.match(painel.querySelector('#op-acess-status').textContent, /Cópia local temporária/i);

    // Quando banco volta, sincronização envia cópia pendente automaticamente
    falharPut = false;
    await sim.win.ExAcessibilidade.inicializar();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(sim.storageMap.get('extinsul_acess_pendente_' + opNovo.usuario.id), undefined);
    const opAposSync = await req('/api/acessibilidade', { jar: opNovo.jar });
    assert.equal(opAposSync.json.tamanho_fonte, 140);

    // =========================================================================
    // TESTE 5 & 6 (VLibras arrastável, persiste após reload, clamp e anti-sobreposição mobile 375x667)
    // =========================================================================
    const vlAccess = sim.doc.getElementById('vlibras-access-wrapper').shadowRoot.getElementById('vlibras-access');
    const vlBtn = sim.doc.getElementById('vlibras-access-wrapper').shadowRoot.getElementById('vlibras-button');
    let cliquesAbertos = 0;
    vlBtn.addEventListener('click', () => { cliquesAbertos += 1; });

    // Arraste simulado com ponteiro/toque para esquerda superior
    const rectInicial = vlAccess.getBoundingClientRect();
    vlBtn.dispatchEvent(new sim.FakeEvent('pointerdown', { clientX: rectInicial.left + 10, clientY: rectInicial.top + 10, button: 0 }));
    sim.win.dispatchEvent(new sim.FakeEvent('pointermove', { clientX: 40, clientY: 180, cancelable: true }));
    sim.win.dispatchEvent(new sim.FakeEvent('pointerup', { clientX: 40, clientY: 180 }));
    // Clique imediato pós-arraste deve ser suprimido para não abrir o avatar durante o arraste
    vlBtn.click();
    assert.equal(cliquesAbertos, 0);
    await new Promise((r) => setTimeout(r, 50));

    const posSalva = await req('/api/acessibilidade', { jar: opNovo.jar });
    assert.ok(posSalva.json.vlibras_pos);
    assert.ok(posSalva.json.vlibras_pos.x_pct >= 0 && posSalva.json.vlibras_pos.x_pct <= 100);

    // Recarrega página limpa (sem cache local) e confirma restauração na mesma área e sem sair da tela
    const simReload = criarDomSimulado({ innerWidth: 375, innerHeight: 667 });
    const fabR = new simReload.FakeNode('button');
    fabR._rect = { left: 313, top: 605, width: 48, height: 48, right: 361, bottom: 653 };
    simReload.win.VLibras = {
      Widget: function () {
        const w = new simReload.FakeNode('div');
        w.id = 'vlibras-access-wrapper';
        const sr = w.attachShadow({ mode: 'open' });
        const acc = new simReload.FakeNode('div'); acc.id = 'vlibras-access';
        acc._rect = { left: 0, top: 0, width: 44, height: 44, right: 44, bottom: 44 };
        const bt = new simReload.FakeNode('button'); bt.id = 'vlibras-button';
        bt._rect = { left: 0, top: 0, width: 44, height: 44, right: 44, bottom: 44 };
        acc.appendChild(bt); sr.appendChild(acc);
        simReload.body.appendChild(w);
      },
    };
    simReload.win.Ex = {
      sessao: () => opNovo.usuario,
      api: (c, o = {}) => req('/api' + c, { method: o.method || 'GET', jar: opNovo.jar, body: o.body }).then((r) => r.json),
    };
    const ctxReload = vm.createContext(simReload.win);
    vm.runInContext(codigoAcess, ctxReload);
    vm.runInContext(codigoVlibras, ctxReload);
    await new Promise((r) => setTimeout(r, 60));

    const accReload = simReload.doc.getElementById('vlibras-access-wrapper').shadowRoot.getElementById('vlibras-access');
    const rReload = accReload.getBoundingClientRect();
    assert.ok(rReload.left >= 8 && rReload.right <= 367);
    assert.ok(rReload.top >= 8 && rReload.bottom <= 659);
    assert.ok(Math.abs(rReload.top - 180) < 40);

    // Verifica que no mobile 375x667 tentar colar VLibras em cima do FAB, do sino ou fora da tela desvia sem sobrepor
    const colide = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    const sobreFAB = sim.win.ExVlibras.ajustarPosicaoSegura(315, 608, 44, 44);
    assert.equal(colide({ left: sobreFAB.x, top: sobreFAB.y, right: sobreFAB.x + 44, bottom: sobreFAB.y + 44 }, fab.getBoundingClientRect()), false);
    const sobreSino = sim.win.ExVlibras.ajustarPosicaoSegura(325, 12, 44, 44);
    assert.equal(colide({ left: sobreSino.x, top: sobreSino.y, right: sobreSino.x + 44, bottom: sobreSino.y + 44 }, sino.getBoundingClientRect()), false);

    // Botão "Voltar à posição original" limpa vlibras_pos no banco e posiciona acima do FAB sem sobrepor
    painel.querySelector('[data-acess-vlibras-reset]').click();
    await new Promise((r) => setTimeout(r, 50));
    const posReset = await req('/api/acessibilidade', { jar: opNovo.jar });
    assert.equal(posReset.json.vlibras_pos, null);
    const rOrig = vlAccess.getBoundingClientRect();
    assert.equal(colide(rOrig, fab.getBoundingClientRect()), false);
    assert.equal(colide(rOrig, sino.getBoundingClientRect()), false);

    // Botão "Restaurar padrão" reseta tudo no banco
    painel.querySelector('[data-acess-padrao]').click();
    await new Promise((r) => setTimeout(r, 50));
    const aposPadrao = await req('/api/acessibilidade', { jar: opNovo.jar });
    assert.equal(aposPadrao.json.tamanho_fonte, 100);
    assert.equal(aposPadrao.json.escala, 100);
    assert.equal(aposPadrao.json.tipo_fonte, 'padrao');
    assert.equal(aposPadrao.json.leitor_tela, false);
    assert.equal(aposPadrao.json.velocidade_voz, 1);
    assert.equal(aposPadrao.json.alto_contraste, false);
    assert.equal(aposPadrao.json.vlibras_pos, null);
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

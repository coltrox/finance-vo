/* ==========================================================================
   Meu Planejador Financeiro — lógica do aplicativo
   ========================================================================== */
(function () {
  'use strict';

  const APP_VERSION = '2.1.0';
  const STORAGE_KEY = 'meu_planejador_financeiro_avo_v1';

  const CATEGORIES = [
    { name: 'Poupança', color: '#D97706' },
    { name: 'Tesouro Direto', color: '#1E3A5F' },
    { name: 'CDB', color: '#0F5C4C' },
    { name: 'LCI / LCA', color: '#0D9488' },
    { name: 'Fundos Imobiliários', color: '#7C3AED' },
    { name: 'Ações', color: '#DC2626' },
    { name: 'Previdência', color: '#2563EB' },
    { name: 'Conta corrente', color: '#64748B' },
    { name: 'Outro', color: '#4B5563' }
  ];
  const categoryColor = (cat) => (CATEGORIES.find(c => c.name === cat) || CATEGORIES[CATEGORIES.length - 1]).color;
  const isKnownCategory = (cat) => CATEGORIES.some(c => c.name === cat);

  const FONT_SIZES = [
    { key: 'normal', px: 16, label: 'Normal' },
    { key: 'grande', px: 19, label: 'Grande' },
    { key: 'extra-grande', px: 22, label: 'Extra grande' }
  ];

  // Taxas de referência (dez/2026): Selic 13,75%, CDI ~13,65%, poupança ~8,25% em 12 meses
  const DEFAULT_PRESETS = [
    { id: 'poup', name: 'Poupança', rate: 8.25, isento: true },
    { id: 'cdb', name: 'Tesouro Selic / CDB', rate: 13.65, isento: false },
    { id: 'lci', name: 'LCI / LCA', rate: 12.3, isento: true },
    { id: 'fii', name: 'Fundos Imobiliários', rate: 12.0, isento: true }
  ];
  // Taxas padrão antigas: se ainda estiverem salvas sem alteração, são atualizadas
  const OLD_DEFAULT_RATES = { poup: 6.17, cdb: 10.5, lci: 9.5, fii: 11.0 };

  const SAVED_TYPES = {
    rende: { label: 'Quanto rende', sub: 'sim-rende' },
    meta: { label: 'Minha meta', sub: 'sim-meta' },
    comparar: { label: 'Comparação', sub: 'sim-compare' }
  };

  function getDefaultState() {
    return {
      version: 2,
      settings: {
        fontSizeKey: 'grande',
        theme: 'claro',
        name: '',
        lastTab: 'sim',
        presets: DEFAULT_PRESETS.map(p => ({ ...p }))
      },
      simulation: {
        initial: 5000, monthly: 500, time: 5, timeUnit: 'years',
        rate: '13,65', rateUnit: 'yearly', ir: true, inflation: false, inflRate: '4,60'
      },
      goal: { target: 100000, initial: 10000, time: 5, timeUnit: 'years', rate: '13,65', rateUnit: 'yearly' },
      compare: { initial: 5000, monthly: 500, time: 5, timeUnit: 'years' },
      calcHistory: [],
      savedSims: [],
      portfolio: []
    };
  }

  let state = getDefaultState();
  let editingAssetId = null;

  /* ------------------------------------------------------------------
     Persistência (silenciosa)
     ------------------------------------------------------------------ */
  function normalizeAsset(item, idx) {
    const category = isKnownCategory(item.category) ? item.category : 'Outro';
    return {
      id: item.id || (Date.now() + idx),
      name: String(item.name || 'Investimento').slice(0, 120),
      category,
      institution: String(item.institution || '').slice(0, 80),
      amount: Math.max(0, Number(item.amount) || 0),
      rate: item.rate === undefined || item.rate === null || item.rate === '' ? '' : String(item.rate),
      maturity: /^\d{4}-\d{2}-\d{2}$/.test(item.maturity || '') ? item.maturity : '',
      notes: String(item.notes || '').slice(0, 500)
    };
  }

  function mergeState(parsed) {
    const def = getDefaultState();
    const s = parsed.settings || {};
    let theme = s.theme;
    if (!theme) theme = s.altoContraste ? 'contraste' : 'claro';
    let presets = Array.isArray(s.presets) ? s.presets : def.settings.presets;
    presets = DEFAULT_PRESETS.map(dp => {
      const found = presets.find(p => p.id === dp.id);
      let rate = found ? Number(found.rate) : dp.rate;
      if (found && Math.abs(rate - OLD_DEFAULT_RATES[dp.id]) < 0.001) rate = dp.rate;
      return { ...dp, rate: isFinite(rate) && rate >= 0 ? rate : dp.rate };
    });
    return {
      version: 2,
      settings: {
        ...def.settings,
        fontSizeKey: FONT_SIZES.some(f => f.key === s.fontSizeKey) ? s.fontSizeKey : def.settings.fontSizeKey,
        theme: ['claro', 'escuro', 'contraste'].includes(theme) ? theme : 'claro',
        name: String(s.name || '').slice(0, 40),
        lastTab: ['calc', 'sim', 'cart', 'config'].includes(s.lastTab) ? s.lastTab : def.settings.lastTab,
        presets
      },
      simulation: { ...def.simulation, ...(parsed.simulation || {}) },
      goal: { ...def.goal, ...(parsed.goal || {}) },
      compare: { ...def.compare, ...(parsed.compare || {}) },
      calcHistory: Array.isArray(parsed.calcHistory) ? parsed.calcHistory.slice(0, 30) : [],
      savedSims: Array.isArray(parsed.savedSims)
        ? parsed.savedSims.filter(x => x && SAVED_TYPES[x.type] && x.data && typeof x.data === 'object').slice(0, 200).map((x, idx) => ({
            id: x.id || (Date.now() + idx),
            type: x.type,
            name: String(x.name || 'Simulação').slice(0, 80),
            date: String(x.date || ''),
            data: x.data,
            result: String(x.result || ''),
            summary: String(x.summary || '')
          }))
        : [],
      portfolio: Array.isArray(parsed.portfolio) ? parsed.portfolio.map(normalizeAsset) : []
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') state = mergeState(parsed);
      }
    } catch (e) { /* mantém padrão */ }
  }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* sem espaço */ }
    }, 150);
  }

  function saveNow() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* sem espaço */ }
  }

  /* ------------------------------------------------------------------
     Utilitários
     ------------------------------------------------------------------ */
  const $ = (id) => document.getElementById(id);

  function formatBRL(value) {
    if (!isFinite(value)) value = 0;
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function formatShort(value) {
    const abs = Math.abs(value);
    if (abs >= 1e6) return 'R$ ' + (value / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
    if (abs >= 1e3) return 'R$ ' + (value / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' mil';
    return 'R$ ' + value.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  }

  function formatNumber(num, maxDec = 2) {
    return num.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: maxDec });
  }

  function formatPct(num) {
    return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
  }

  function parseBRL(str) {
    if (typeof str === 'number') return str;
    if (!str) return 0;
    const digits = String(str).replace(/\D/g, '');
    return digits ? parseInt(digits, 10) / 100 : 0;
  }

  function parsePercent(str) {
    if (typeof str === 'number') return str;
    if (!str) return 0;
    let clean = String(str).replace(/[^\d.,-]/g, '');
    if (clean.includes(',')) clean = clean.replace(/\./g, '').replace(',', '.');
    const num = parseFloat(clean);
    return isNaN(num) ? 0 : num;
  }

  function rateToInput(num) {
    return Number(num).toFixed(2).replace('.', ',');
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function todayBR() {
    return new Date().toLocaleDateString('pt-BR');
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isoToBR(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }

  function timeLabel(time, unit) {
    if (unit === 'years') return time === 1 ? '1 ano' : `${time} anos`;
    return time === 1 ? '1 mês' : `${time} meses`;
  }

  function attachCurrencyMask(input) {
    input.addEventListener('input', () => {
      input.value = formatBRL(parseBRL(input.value));
      input.dispatchEvent(new Event('valueChanged'));
    });
    input.addEventListener('focus', () => {
      setTimeout(() => { input.selectionStart = input.selectionEnd = input.value.length; }, 0);
    });
  }

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 2800);
  }

  /* ------------------------------------------------------------------
     Matemática financeira
     ------------------------------------------------------------------ */
  function monthlyRate(rateValue, unit) {
    const r = rateValue / 100;
    if (r <= 0) return 0;
    if (unit === 'monthly') return r;
    return Math.pow(1 + r, 1 / 12) - 1;
  }

  function futureValue(initial, monthly, months, i) {
    if (i === 0) return initial + monthly * months;
    const f = Math.pow(1 + i, months);
    return initial * f + monthly * ((f - 1) / i);
  }

  // Imposto de Renda — tabela regressiva (renda fixa)
  function irRate(months) {
    const days = months * 30;
    if (days <= 180) return 0.225;
    if (days <= 360) return 0.20;
    if (days <= 720) return 0.175;
    return 0.15;
  }

  function rateConversionText(rateValue, unit) {
    const r = rateValue / 100;
    if (r <= 0) return 'Sem rendimento de juros';
    if (unit === 'monthly') return `Equivale a cerca de ${formatPct((Math.pow(1 + r, 12) - 1) * 100)} ao ano`;
    return `Equivale a cerca de ${formatPct((Math.pow(1 + r, 1 / 12) - 1) * 100)} ao mês`;
  }

  /* ------------------------------------------------------------------
     Compartilhar / exportar
     ------------------------------------------------------------------ */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (err) { /* ignore */ }
      document.body.removeChild(ta);
    }
    showToast('Copiado');
  }

  async function shareText(title, text) {
    if (navigator.share) {
      try {
        await navigator.share({ title, text });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    openShareModal(title, text);
  }

  function openShareModal(title, text) {
    const modal = $('shareModal');
    $('shareModalTitle').textContent = title;
    $('shareWhatsBtn').href = 'https://wa.me/?text=' + encodeURIComponent(text);
    $('shareEmailBtn').href = 'mailto:?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(text);
    $('shareCopyBtn').onclick = () => { copyText(text); closeShareModal(); };
    modal.classList.add('open');
  }

  function closeShareModal() { $('shareModal').classList.remove('open'); }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function shareOrDownloadFile(blob, filename, title) {
    try {
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    downloadBlob(blob, filename);
  }

  function printReport(html) {
    $('printReport').innerHTML = html;
    setTimeout(() => window.print(), 50);
  }

  /* ------------------------------------------------------------------
     Modal de confirmação
     ------------------------------------------------------------------ */
  function confirmAction(title, message, confirmLabel, onConfirm) {
    const backdrop = $('confirmModal');
    $('modalTitle').textContent = title;
    $('modalMessage').textContent = message;
    const confirmBtn = $('modalConfirmBtn');
    const cancelBtn = $('modalCancelBtn');
    confirmBtn.textContent = confirmLabel || 'Confirmar';
    backdrop.classList.add('open');
    const close = () => {
      backdrop.classList.remove('open');
      confirmBtn.onclick = null;
      cancelBtn.onclick = null;
    };
    cancelBtn.onclick = close;
    confirmBtn.onclick = () => { close(); onConfirm(); };
    setTimeout(() => cancelBtn.focus(), 30);
  }

  /* ------------------------------------------------------------------
     Navegação
     ------------------------------------------------------------------ */
  function switchTab(tab) {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
    state.settings.lastTab = tab;
    save();
    window.scrollTo(0, 0);
  }

  function initNavigation() {
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('.segmented').forEach(group => {
      group.querySelectorAll('.seg-btn').forEach(btn => {
        btn.addEventListener('click', () => switchSub(group, btn.dataset.sub));
      });
    });

    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('tab');
    switchTab(['calc', 'sim', 'cart', 'config'].includes(fromUrl) ? fromUrl : state.settings.lastTab);
  }

  function switchSub(group, subId) {
    group.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === subId));
    const section = group.parentElement;
    section.querySelectorAll(':scope > .sub-panel').forEach(p => p.classList.toggle('active', p.id === subId));
  }

  /* ------------------------------------------------------------------
     Aparência
     ------------------------------------------------------------------ */
  function applyAppearance() {
    const fs = FONT_SIZES.find(f => f.key === state.settings.fontSizeKey) || FONT_SIZES[1];
    document.documentElement.style.setProperty('--base-font-size', `${fs.px}px`);
    document.querySelectorAll('#fontSizeSelector .option-card').forEach(b => b.classList.toggle('active', b.dataset.key === fs.key));

    const theme = state.settings.theme;
    document.body.classList.toggle('theme-escuro', theme === 'escuro');
    document.body.classList.toggle('theme-contraste', theme === 'contraste');
    document.querySelectorAll('#themeSelector .option-card').forEach(b => b.classList.toggle('active', b.dataset.theme === theme));

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'escuro' ? '#18221F' : theme === 'contraste' ? '#000000' : '#0F5C4C');

    const name = state.settings.name.trim();
    $('brandTitle').textContent = name ? `Olá, ${name}` : 'Meu Planejador Financeiro';
    $('brandSubtitle').textContent = name ? 'Meu Planejador Financeiro' : 'Calculadora, simulador e carteira';
  }

  /* ------------------------------------------------------------------
     CALCULADORA
     ------------------------------------------------------------------ */
  const calc = {
    tokens: [],       // ex: [12, '+', 3]
    entry: '0',       // número sendo digitado (com ponto decimal)
    fresh: true,      // próximo dígito substitui entry
    justEvaluated: false
  };

  const OP_SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷' };

  function calcFormat(numOrStr) {
    if (typeof numOrStr === 'string') {
      if (numOrStr === 'Erro') return numOrStr;
      const neg = numOrStr.startsWith('-');
      const raw = neg ? numOrStr.slice(1) : numOrStr;
      const [intPart, decPart] = raw.split('.');
      const intFmt = Number(intPart || '0').toLocaleString('pt-BR', { maximumFractionDigits: 0 });
      return (neg ? '-' : '') + intFmt + (decPart !== undefined ? ',' + decPart : '');
    }
    if (!isFinite(numOrStr)) return 'Erro';
    const rounded = Math.round(numOrStr * 1e10) / 1e10;
    return rounded.toLocaleString('pt-BR', { maximumFractionDigits: 10 });
  }

  function evaluateTokens(tokens) {
    // precedência: × ÷ antes de + −
    const t = tokens.slice();
    if (t.length && typeof t[t.length - 1] === 'string') t.pop();
    const stack = [t[0]];
    for (let k = 1; k < t.length; k += 2) {
      const op = t[k];
      const n = t[k + 1];
      if (op === '*') stack[stack.length - 1] = stack[stack.length - 1] * n;
      else if (op === '/') stack[stack.length - 1] = n === 0 ? NaN : stack[stack.length - 1] / n;
      else { stack.push(op, n); }
    }
    let result = stack[0];
    for (let k = 1; k < stack.length; k += 2) {
      result = stack[k] === '+' ? result + stack[k + 1] : result - stack[k + 1];
    }
    return Math.round(result * 1e10) / 1e10;
  }

  function calcExprText(tokens) {
    return tokens.map(t => (typeof t === 'number' ? calcFormat(t) : OP_SYMBOL[t])).join(' ');
  }

  function renderCalc() {
    $('calcValue').textContent = calcFormat(calc.entry);
    $('calcExpr').textContent = calcExprText(calc.tokens);
    const lastOp = calc.tokens.length && typeof calc.tokens[calc.tokens.length - 1] === 'string' && calc.fresh
      ? calc.tokens[calc.tokens.length - 1] : null;
    document.querySelectorAll('#calcKeys .key.op').forEach(k => k.classList.toggle('pending', k.dataset.k === lastOp));
    const len = $('calcValue').textContent.length;
    $('calcValue').style.fontSize = len > 16 ? '1.6rem' : len > 11 ? '2rem' : '';
  }

  function calcPress(k) {
    if (calc.entry === 'Erro' && k !== 'C') { calc.entry = '0'; calc.tokens = []; calc.fresh = true; }

    if (/^[0-9]$/.test(k)) {
      if (calc.justEvaluated) { calc.tokens = []; calc.justEvaluated = false; }
      if (calc.fresh) { calc.entry = k; calc.fresh = false; }
      else if (calc.entry.replace(/[-.]/g, '').length < 15) calc.entry = calc.entry === '0' ? k : (calc.entry === '-0' ? '-' + k : calc.entry + k);
    } else if (k === ',') {
      if (calc.justEvaluated) { calc.tokens = []; calc.justEvaluated = false; }
      if (calc.fresh) { calc.entry = '0.'; calc.fresh = false; }
      else if (!calc.entry.includes('.')) calc.entry += '.';
    } else if (['+', '-', '*', '/'].includes(k)) {
      calc.justEvaluated = false;
      const last = calc.tokens[calc.tokens.length - 1];
      if (calc.fresh && typeof last === 'string') {
        calc.tokens[calc.tokens.length - 1] = k;
      } else {
        calc.tokens.push(parseFloat(calc.entry), k);
        const partial = evaluateTokens(calc.tokens);
        calc.entry = isFinite(partial) ? String(partial) : 'Erro';
      }
      calc.fresh = true;
    } else if (k === '=') {
      if (calc.justEvaluated || calc.tokens.length === 0) { renderCalc(); return; }
      calc.tokens.push(parseFloat(calc.entry));
      const result = evaluateTokens(calc.tokens);
      const exprText = calcExprText(calc.tokens);
      if (!isFinite(result)) {
        calc.entry = 'Erro';
      } else {
        calc.entry = String(result);
        state.calcHistory.unshift({ expr: exprText, result });
        state.calcHistory = state.calcHistory.slice(0, 30);
        save();
        renderCalcHistory();
      }
      calc.tokens = [];
      $('calcExpr').textContent = exprText + ' =';
      calc.fresh = true;
      calc.justEvaluated = true;
      $('calcValue').textContent = calcFormat(calc.entry);
      document.querySelectorAll('#calcKeys .key.op').forEach(el => el.classList.remove('pending'));
      return;
    } else if (k === 'C') {
      calc.tokens = []; calc.entry = '0'; calc.fresh = true; calc.justEvaluated = false;
    } else if (k === 'back') {
      if (calc.justEvaluated) { calc.tokens = []; calc.justEvaluated = false; }
      if (!calc.fresh) {
        calc.entry = calc.entry.slice(0, -1);
        if (calc.entry === '' || calc.entry === '-') { calc.entry = '0'; calc.fresh = true; }
      }
    } else if (k === 'neg') {
      if (calc.entry !== '0') calc.entry = calc.entry.startsWith('-') ? calc.entry.slice(1) : '-' + calc.entry;
      if (calc.justEvaluated) { calc.justEvaluated = false; calc.fresh = true; }
    } else if (k === '%') {
      const val = parseFloat(calc.entry);
      const lastOp = calc.tokens[calc.tokens.length - 1];
      let res;
      if (lastOp === '+' || lastOp === '-') {
        const base = evaluateTokens(calc.tokens);
        res = base * val / 100;
      } else {
        res = val / 100;
      }
      calc.entry = String(Math.round(res * 1e10) / 1e10);
      calc.fresh = true;
      calc.justEvaluated = false;
    }
    renderCalc();
  }

  function renderCalcHistory() {
    const list = $('calcHistory');
    if (!state.calcHistory.length) {
      list.innerHTML = '<div class="empty-state">As contas feitas aparecem aqui.</div>';
      return;
    }
    list.innerHTML = state.calcHistory.map((h, idx) => `
      <button type="button" class="history-item" data-h="${idx}">
        <span class="h-expr">${escapeHTML(h.expr)} =</span>
        <span class="h-res">${escapeHTML(calcFormat(h.result))}</span>
      </button>`).join('');
    list.querySelectorAll('[data-h]').forEach(btn => {
      btn.addEventListener('click', () => {
        const h = state.calcHistory[Number(btn.dataset.h)];
        if (!h) return;
        calc.tokens = [];
        calc.entry = String(h.result);
        calc.fresh = true;
        calc.justEvaluated = true;
        renderCalc();
        $('calcExpr').textContent = h.expr + ' =';
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  function initCalculator() {
    $('calcKeys').addEventListener('click', (e) => {
      const btn = e.target.closest('.key');
      if (btn) calcPress(btn.dataset.k);
    });

    document.addEventListener('keydown', (e) => {
      if (!$('tab-calc').classList.contains('active') || !$('calc-basic').classList.contains('active')) return;
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const map = { Enter: '=', '=': '=', Backspace: 'back', Escape: 'C', Delete: 'C', ',': ',', '.': ',', '%': '%', '+': '+', '-': '-', '*': '*', x: '*', '/': '/' };
      let k = /^[0-9]$/.test(e.key) ? e.key : map[e.key];
      if (k) { e.preventDefault(); calcPress(k); }
    });

    $('calcCopyBtn').addEventListener('click', () => copyText(calcFormat(calc.entry)));
    $('calcShareBtn').addEventListener('click', () => {
      const expr = $('calcExpr').textContent;
      const text = expr ? `${expr} ${expr.endsWith('=') ? '' : '= '}${calcFormat(calc.entry)}`.replace(/\s+/g, ' ') : calcFormat(calc.entry);
      shareText('Conta da calculadora', text);
    });
    $('calcClearHistoryBtn').addEventListener('click', () => {
      if (!state.calcHistory.length) return;
      state.calcHistory = [];
      save();
      renderCalcHistory();
    });

    renderCalc();
    renderCalcHistory();
  }

  /* --- Porcentagem --- */
  function updatePercentTools() {
    const a1 = parsePercent($('pctA1').value);
    const a2 = parseBRL($('pctA2').value);
    $('pctAResult').innerHTML = `${escapeHTML(formatNumber(a1, 4))}% de ${formatBRL(a2)} é<span class="big">${formatBRL(a2 * a1 / 100)}</span>`;

    const b1 = parseBRL($('pctB1').value);
    const b2 = parsePercent($('pctB2').value);
    const diff = b1 * b2 / 100;
    $('pctBResult').innerHTML =
      `Com aumento de ${escapeHTML(formatNumber(b2, 4))}%:<span class="big">${formatBRL(b1 + diff)}</span>` +
      `<div style="margin-top:0.6rem;">Com desconto de ${escapeHTML(formatNumber(b2, 4))}%:<span class="big">${formatBRL(b1 - diff)}</span></div>` +
      `<div class="helper-text" style="margin-top:0.4rem;">Diferença: ${formatBRL(diff)}</div>`;

    const c1 = parseBRL($('pctC1').value);
    const c2 = parseBRL($('pctC2').value);
    if (c1 > 0) {
      const v = ((c2 - c1) / c1) * 100;
      const word = v > 0 ? 'Subiu' : v < 0 ? 'Desceu' : 'Ficou igual';
      $('pctCResult').innerHTML = `${word}${v !== 0 ? '' : ''}<span class="big">${v > 0 ? '+' : ''}${formatPct(v)}</span>` +
        `<div class="helper-text">Diferença de ${formatBRL(Math.abs(c2 - c1))}</div>`;
    } else {
      $('pctCResult').textContent = 'Informe o valor de antes.';
    }

    const d1 = parseBRL($('pctD1').value);
    const d2 = Math.max(1, parseInt($('pctD2').value, 10) || 1);
    $('pctDResult').innerHTML = `Cada parte fica com<span class="big">${formatBRL(d1 / d2)}</span>`;
  }

  function initPercentTools() {
    ['pctA1', 'pctA2', 'pctB1', 'pctB2', 'pctC1', 'pctC2', 'pctD1', 'pctD2'].forEach(id => {
      const el = $(id);
      el.addEventListener('input', updatePercentTools);
      el.addEventListener('valueChanged', updatePercentTools);
    });
    updatePercentTools();
  }

  /* ------------------------------------------------------------------
     SIMULADOR — presets
     ------------------------------------------------------------------ */
  function renderPresetButtons(containerId, onPick) {
    const el = $(containerId);
    el.innerHTML = state.settings.presets.map(p => `
      <button type="button" class="preset-btn" data-preset="${p.id}">
        <span class="preset-name">${escapeHTML(p.name)}</span>
        <span class="preset-rate">${formatPct(p.rate)} ao ano${p.isento ? ' · isento' : ''}</span>
      </button>`).join('');
    el.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = state.settings.presets.find(x => x.id === btn.dataset.preset);
        if (p) onPick(p);
      });
    });
  }

  function highlightPreset(containerId, rateStr, rateUnit) {
    const n = parsePercent(rateStr);
    $(containerId).querySelectorAll('.preset-btn').forEach(btn => {
      const p = state.settings.presets.find(x => x.id === btn.dataset.preset);
      btn.classList.toggle('selected', !!p && rateUnit === 'yearly' && Math.abs(n - p.rate) < 0.005);
    });
  }

  /* ------------------------------------------------------------------
     SIMULADOR — Quanto rende
     ------------------------------------------------------------------ */
  let lastSim = null;

  function syncSimInputs() {
    const s = state.simulation;
    $('simInitial').value = formatBRL(s.initial);
    $('simMonthly').value = formatBRL(s.monthly);
    $('simTime').value = s.time;
    $('simTimeUnit').value = s.timeUnit;
    $('simRate').value = s.rate;
    $('simRateUnit').value = s.rateUnit;
    $('simIR').checked = !!s.ir;
    $('simInfl').checked = !!s.inflation;
    $('simInflRate').value = s.inflRate;
  }

  function calculateSimulation() {
    const initial = parseBRL($('simInitial').value);
    const monthly = parseBRL($('simMonthly').value);
    const time = Math.min(600, Math.max(1, parseInt($('simTime').value, 10) || 1));
    const timeUnit = $('simTimeUnit').value;
    const rateStr = $('simRate').value;
    const rateUnit = $('simRateUnit').value;
    const ir = $('simIR').checked;
    const inflation = $('simInfl').checked;
    const inflRateStr = $('simInflRate').value;

    state.simulation = { initial, monthly, time, timeUnit, rate: rateStr, rateUnit, ir, inflation, inflRate: inflRateStr };
    save();

    const rate = parsePercent(rateStr);
    $('simRateConverted').textContent = rateConversionText(rate, rateUnit);
    highlightPreset('simPresets', rateStr, rateUnit);
    $('simInflBox').classList.toggle('hidden', !inflation);

    const months = timeUnit === 'years' ? time * 12 : time;
    const i = monthlyRate(rate, rateUnit);
    const gross = futureValue(initial, monthly, months, i);
    const invested = initial + monthly * months;
    const interest = Math.max(0, gross - invested);
    const taxRate = ir ? irRate(months) : 0;
    const tax = interest * taxRate;
    const net = gross - tax;
    const inflRate = parsePercent(inflRateStr) / 100;
    const real = inflation ? net / Math.pow(1 + inflRate, months / 12) : net;

    lastSim = { initial, monthly, time, timeUnit, months, rate, rateUnit, i, gross, invested, interest, ir, taxRate, tax, net, inflation, inflRate, real };

    $('simResultLabel').textContent = ir ? 'Valor final (já sem o imposto)' : 'Valor final estimado';
    $('simResultTotal').textContent = formatBRL(net);
    $('simResultInvested').textContent = formatBRL(invested);
    $('simResultInterest').textContent = '+ ' + formatBRL(interest - tax);
    $('simTaxBox').classList.toggle('hidden', !ir);
    $('simTaxLabel').textContent = `Imposto de Renda (${formatNumber(taxRate * 100, 1)}%)`;
    $('simResultTax').textContent = '− ' + formatBRL(tax);
    $('simRealBox').classList.toggle('hidden', !inflation);
    $('simResultReal').textContent = formatBRL(real);

    let pctInv = 100, pctInt = 0;
    if (net > 0) {
      pctInv = Math.min(100, Math.round((invested / net) * 100));
      pctInt = 100 - pctInv;
    }
    $('simBarInvested').style.width = pctInv + '%';
    $('simBarInterest').style.width = pctInt + '%';
    $('simPctInvested').textContent = pctInv + '%';
    $('simPctInterest').textContent = pctInt + '%';

    const monthlyIncome = net * i;
    $('simIncomeLine').innerHTML = i > 0
      ? `No final, esse dinheiro vai render cerca de <strong>${formatBRL(monthlyIncome)}</strong> por mês.`
      : 'Sem juros, o valor final é só o que foi guardado.';

    const series = buildSeries(initial, monthly, months, i);
    renderSimChart(series, months);
    renderSimTable(series, months, ir);
  }

  function buildSeries(initial, monthly, months, i) {
    const pts = [{ m: 0, invested: initial, total: initial }];
    let bal = initial;
    for (let m = 1; m <= months; m++) {
      bal = bal * (1 + i) + monthly;
      pts.push({ m, invested: initial + monthly * m, total: bal });
    }
    return pts;
  }

  function renderSimChart(series, months) {
    const W = 640, H = 320, padL = 104, padR = 16, padT = 16, padB = 44;
    const maxY = Math.max(1, ...series.map(p => p.total));
    const x = (m) => padL + (m / Math.max(1, months)) * (W - padL - padR);
    const y = (v) => padT + (1 - v / maxY) * (H - padT - padB);
    const step = Math.max(1, Math.ceil(series.length / 120));
    const sampled = series.filter((p, idx) => idx % step === 0 || idx === series.length - 1);

    const area = (key) => {
      const top = sampled.map(p => `${x(p.m).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' L ');
      return `M ${x(0)},${y(0)} L ${top} L ${x(months).toFixed(1)},${y(0)} Z`;
    };
    const line = (key) => 'M ' + sampled.map(p => `${x(p.m).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' L ');

    let grid = '';
    for (let g = 0; g <= 4; g++) {
      const v = (maxY / 4) * g;
      grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border-color)" stroke-width="1" ${g ? 'stroke-dasharray="4 4"' : ''}/>`;
      grid += `<text x="${padL - 8}" y="${y(v) + 4}" text-anchor="end" font-size="20" font-weight="700" fill="var(--text-muted)">${escapeHTML(formatShort(v))}</text>`;
    }

    let xLabels = '';
    const tickMonths = [];
    if (months >= 24) {
      const yrs = Math.floor(months / 12);
      const stepY = Math.max(1, Math.ceil(yrs / 4));
      for (let y = 0; y * 12 <= months; y += stepY) tickMonths.push(y * 12);
    } else {
      const stepM = Math.max(1, Math.ceil(months / 4));
      for (let m = 0; m <= months; m += stepM) tickMonths.push(m);
    }
    if (tickMonths[tickMonths.length - 1] !== months) {
      if (x(months) - x(tickMonths[tickMonths.length - 1]) < 90) tickMonths.pop();
      tickMonths.push(months);
    }
    tickMonths.forEach((m, t) => {
      const label = months >= 24
        ? (m % 12 === 0 ? `${m / 12} ${m === 12 ? 'ano' : 'anos'}` : `${m} meses`)
        : `${m} ${m === 1 ? 'mês' : 'meses'}`;
      const anchor = t === 0 ? 'start' : t === tickMonths.length - 1 ? 'end' : 'middle';
      xLabels += `<text x="${x(m)}" y="${H - 10}" text-anchor="${anchor}" font-size="20" font-weight="700" fill="var(--text-muted)">${label}</text>`;
    });

    $('simChart').innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução do dinheiro ao longo do tempo">
        ${grid}
        <path d="${area('total')}" fill="var(--primary)" opacity="0.22"/>
        <path d="${area('invested')}" fill="#3B6EA8" opacity="0.28"/>
        <path d="${line('total')}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linejoin="round"/>
        <path d="${line('invested')}" fill="none" stroke="#3B6EA8" stroke-width="2.5" stroke-dasharray="6 4"/>
        ${xLabels}
      </svg>
      <div class="visual-bar-legend" style="justify-content:flex-start; gap:1.25rem;">
        <span><span class="legend-dot" style="background:var(--primary)"></span>Total com juros (antes do IR)</span>
        <span><span class="legend-dot" style="background:#3B6EA8"></span>Seu dinheiro guardado</span>
      </div>`;
  }

  function renderSimTable(series, months, ir) {
    const byYear = months > 24;
    const rows = [];
    if (byYear) {
      for (let m = 12; m <= months; m += 12) rows.push(series[m]);
      if (months % 12 !== 0) rows.push(series[months]);
    } else {
      for (let m = 1; m <= months; m++) rows.push(series[m]);
    }
    const body = rows.map(p => {
      const label = byYear
        ? (p.m % 12 === 0 ? `Ano ${p.m / 12}` : `${p.m} meses`)
        : `Mês ${p.m}`;
      return `<tr><td>${label}</td><td>${formatBRL(p.invested)}</td><td>${formatBRL(p.total - p.invested)}</td><td class="strong">${formatBRL(p.total)}</td></tr>`;
    }).join('');
    $('simTable').innerHTML = `
      <table class="data-table">
        <thead><tr><th>${byYear ? 'Ano' : 'Mês'}</th><th>Guardado</th><th>Juros</th><th>Total</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
      ${ir ? '<p class="helper-text" style="margin-top:0.5rem;">Valores antes do Imposto de Renda, que é cobrado só no resgate.</p>' : ''}`;
  }

  function simShareTextContent() {
    const s = lastSim;
    if (!s) return '';
    const lines = [
      '📈 Simulação de investimento',
      `Valor inicial: ${formatBRL(s.initial)}`,
      `Depósito por mês: ${formatBRL(s.monthly)}`,
      `Prazo: ${timeLabel(s.time, s.timeUnit)}`,
      `Taxa: ${formatPct(s.rate)} ${s.rateUnit === 'yearly' ? 'ao ano' : 'ao mês'}`,
      '',
      `Saiu do bolso: ${formatBRL(s.invested)}`,
      `Ganho com juros: ${formatBRL(s.interest - s.tax)}`
    ];
    if (s.ir) lines.push(`Imposto de Renda: ${formatBRL(s.tax)}`);
    lines.push(`💰 Valor final: ${formatBRL(s.net)}`);
    if (s.inflation) lines.push(`Em dinheiro de hoje: ${formatBRL(s.real)}`);
    return lines.join('\n');
  }

  function simReportHTML() {
    const s = lastSim;
    const series = buildSeries(s.initial, s.monthly, s.months, s.i);
    const rows = [];
    for (let m = 12; m <= s.months; m += 12) rows.push(series[m]);
    if (s.months % 12 !== 0 || s.months < 12) rows.push(series[s.months]);
    return `
      <h1>Simulação de investimento</h1>
      <div class="muted">Gerado em ${todayBR()}</div>
      <div class="kpis">
        <div class="kpi"><span>Valor inicial</span><strong>${formatBRL(s.initial)}</strong></div>
        <div class="kpi"><span>Depósito por mês</span><strong>${formatBRL(s.monthly)}</strong></div>
        <div class="kpi"><span>Prazo</span><strong>${timeLabel(s.time, s.timeUnit)}</strong></div>
        <div class="kpi"><span>Taxa</span><strong>${formatPct(s.rate)} ${s.rateUnit === 'yearly' ? 'a.a.' : 'a.m.'}</strong></div>
      </div>
      <h2>Resultado</h2>
      <div class="kpis">
        <div class="kpi"><span>Saiu do bolso</span><strong>${formatBRL(s.invested)}</strong></div>
        <div class="kpi"><span>Juros</span><strong>${formatBRL(s.interest)}</strong></div>
        ${s.ir ? `<div class="kpi"><span>Imposto de Renda</span><strong>${formatBRL(s.tax)}</strong></div>` : ''}
        <div class="kpi"><span>Valor final</span><strong>${formatBRL(s.net)}</strong></div>
        ${s.inflation ? `<div class="kpi"><span>Em dinheiro de hoje</span><strong>${formatBRL(s.real)}</strong></div>` : ''}
      </div>
      <h2>Evolução</h2>
      <table>
        <thead><tr><th>Período</th><th class="num">Guardado</th><th class="num">Juros</th><th class="num">Total (antes do IR)</th></tr></thead>
        <tbody>${rows.map(p => `<tr><td>${p.m % 12 === 0 ? 'Ano ' + p.m / 12 : p.m + ' meses'}</td><td class="num">${formatBRL(p.invested)}</td><td class="num">${formatBRL(p.total - p.invested)}</td><td class="num">${formatBRL(p.total)}</td></tr>`).join('')}</tbody>
      </table>`;
  }

  function initSimulation() {
    syncSimInputs();
    renderPresetButtons('simPresets', (p) => {
      $('simRate').value = rateToInput(p.rate);
      $('simRateUnit').value = 'yearly';
      $('simIR').checked = !p.isento;
      calculateSimulation();
    });
    ['simInitial', 'simMonthly', 'simTime', 'simTimeUnit', 'simRate', 'simRateUnit', 'simIR', 'simInfl', 'simInflRate'].forEach(id => {
      const el = $(id);
      el.addEventListener('input', calculateSimulation);
      el.addEventListener('change', calculateSimulation);
      el.addEventListener('valueChanged', calculateSimulation);
    });
    $('simShareBtn').addEventListener('click', () => shareText('Simulação de investimento', simShareTextContent()));
    $('simPrintBtn').addEventListener('click', () => printReport(simReportHTML()));
    calculateSimulation();
  }

  /* ------------------------------------------------------------------
     SIMULADOR — Meta
     ------------------------------------------------------------------ */
  let lastGoal = null;

  function syncGoalInputs() {
    const g = state.goal;
    $('goalTarget').value = formatBRL(g.target);
    $('goalInitial').value = formatBRL(g.initial);
    $('goalTime').value = g.time;
    $('goalTimeUnit').value = g.timeUnit;
    $('goalRate').value = g.rate;
    $('goalRateUnit').value = g.rateUnit;
  }

  function calculateGoal() {
    const target = parseBRL($('goalTarget').value);
    const initial = parseBRL($('goalInitial').value);
    const time = Math.min(600, Math.max(1, parseInt($('goalTime').value, 10) || 1));
    const timeUnit = $('goalTimeUnit').value;
    const rateStr = $('goalRate').value;
    const rateUnit = $('goalRateUnit').value;

    state.goal = { target, initial, time, timeUnit, rate: rateStr, rateUnit };
    save();

    const rate = parsePercent(rateStr);
    $('goalRateConverted').textContent = rateConversionText(rate, rateUnit);
    highlightPreset('goalPresets', rateStr, rateUnit);

    const months = timeUnit === 'years' ? time * 12 : time;
    const i = monthlyRate(rate, rateUnit);

    $('goalTargetDisplay').textContent = formatBRL(target);
    $('goalTimeDisplay').textContent = timeLabel(time, timeUnit);

    let requiredMonthly = 0;
    let note = '';
    if (target <= 0) {
      note = 'Informe quanto quer juntar.';
    } else if (i === 0) {
      requiredMonthly = Math.max(0, target - initial) / months;
      note = `${months} depósitos sem juros.`;
    } else {
      const f = Math.pow(1 + i, months);
      const futInitial = initial * f;
      if (futInitial >= target) {
        note = 'O valor que você já tem alcança a meta nesse prazo.';
      } else {
        requiredMonthly = (target - futInitial) / ((f - 1) / i);
        const out = initial + requiredMonthly * months;
        note = `Do seu bolso sairão ${formatBRL(out)}; o resto (${formatBRL(Math.max(0, target - out))}) vem dos juros.`;
      }
    }
    $('goalMonthlyResult').textContent = formatBRL(requiredMonthly) + ' / mês';
    $('goalMonthlyNote').textContent = note;

    const lump = target > 0 ? (i === 0 ? target : target / Math.pow(1 + i, months)) : 0;
    $('goalLumpSumResult').textContent = formatBRL(lump);
    $('goalLumpSumNote').textContent = target > 0 ? `Os juros completam ${formatBRL(Math.max(0, target - lump))}.` : '';

    lastGoal = { target, initial, time, timeUnit, rate, rateUnit, rateStr, requiredMonthly, lump };
  }

  function initGoal() {
    syncGoalInputs();
    renderPresetButtons('goalPresets', (p) => {
      $('goalRate').value = rateToInput(p.rate);
      $('goalRateUnit').value = 'yearly';
      calculateGoal();
    });
    ['goalTarget', 'goalInitial', 'goalTime', 'goalTimeUnit', 'goalRate', 'goalRateUnit'].forEach(id => {
      const el = $(id);
      el.addEventListener('input', calculateGoal);
      el.addEventListener('change', calculateGoal);
      el.addEventListener('valueChanged', calculateGoal);
    });

    $('goalShareBtn').addEventListener('click', () => {
      const g = lastGoal;
      const text = [
        '🎯 Minha meta',
        `Juntar ${formatBRL(g.target)} em ${timeLabel(g.time, g.timeUnit)}`,
        `Já tenho: ${formatBRL(g.initial)}`,
        `Taxa: ${formatPct(g.rate)} ${g.rateUnit === 'yearly' ? 'ao ano' : 'ao mês'}`,
        '',
        `Guardando por mês: ${formatBRL(g.requiredMonthly)}`,
        `Ou depósito único hoje: ${formatBRL(g.lump)}`
      ].join('\n');
      shareText('Minha meta', text);
    });

    $('goalToSimBtn').addEventListener('click', () => {
      const g = lastGoal;
      state.simulation = {
        ...state.simulation,
        initial: g.initial,
        monthly: Math.ceil(g.requiredMonthly * 100) / 100,
        time: g.time,
        timeUnit: g.timeUnit,
        rate: g.rateStr,
        rateUnit: g.rateUnit,
        ir: false
      };
      syncSimInputs();
      calculateSimulation();
      switchSub(document.querySelector('.segmented[data-group="sim"]'), 'sim-rende');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    calculateGoal();
  }

  /* ------------------------------------------------------------------
     SIMULADOR — Comparar
     ------------------------------------------------------------------ */
  let lastCompare = [];

  function syncCompareInputs() {
    const c = state.compare;
    $('cmpInitial').value = formatBRL(c.initial);
    $('cmpMonthly').value = formatBRL(c.monthly);
    $('cmpTime').value = c.time;
    $('cmpTimeUnit').value = c.timeUnit;
  }

  function calculateCompare() {
    const initial = parseBRL($('cmpInitial').value);
    const monthly = parseBRL($('cmpMonthly').value);
    const time = Math.min(600, Math.max(1, parseInt($('cmpTime').value, 10) || 1));
    const timeUnit = $('cmpTimeUnit').value;
    state.compare = { initial, monthly, time, timeUnit };
    save();

    const months = timeUnit === 'years' ? time * 12 : time;
    const invested = initial + monthly * months;
    const results = state.settings.presets.map(p => {
      const gross = futureValue(initial, monthly, months, monthlyRate(p.rate, 'yearly'));
      const interest = Math.max(0, gross - invested);
      const tax = p.isento ? 0 : interest * irRate(months);
      return { ...p, gross, tax, net: gross - tax, gain: interest - tax };
    }).sort((a, b) => b.net - a.net);

    const max = Math.max(1, ...results.map(r => r.net));
    $('compareList').innerHTML = results.map((r, idx) => `
      <div class="compare-item ${idx === 0 ? 'best' : ''}">
        <div class="compare-head">
          <span class="compare-name">${escapeHTML(r.name)}${idx === 0 ? '<span class="tag green">Rende mais</span>' : ''}</span>
          <span class="compare-value">${formatBRL(r.net)}</span>
        </div>
        <div class="compare-sub">${formatPct(r.rate)} ao ano · ganho de ${formatBRL(r.gain)}${r.isento ? ' · isento de IR' : ` · IR de ${formatBRL(r.tax)}`}</div>
        <div class="compare-bar"><span style="width:${Math.max(2, (r.net / max) * 100).toFixed(1)}%"></span></div>
      </div>`).join('') +
      `<div class="info-line">Do seu bolso: <strong>${formatBRL(invested)}</strong> em ${timeLabel(time, timeUnit)}.</div>`;

    lastCompare = { initial, monthly, time, timeUnit, invested, results };
  }

  function initCompare() {
    syncCompareInputs();
    ['cmpInitial', 'cmpMonthly', 'cmpTime', 'cmpTimeUnit'].forEach(id => {
      const el = $(id);
      el.addEventListener('input', calculateCompare);
      el.addEventListener('change', calculateCompare);
      el.addEventListener('valueChanged', calculateCompare);
    });
    $('cmpShareBtn').addEventListener('click', () => {
      const c = lastCompare;
      const lines = [
        '⚖️ Comparação de investimentos',
        `Inicial ${formatBRL(c.initial)} + ${formatBRL(c.monthly)}/mês por ${timeLabel(c.time, c.timeUnit)}`,
        ''
      ];
      c.results.forEach((r, idx) => lines.push(`${idx + 1}. ${r.name}: ${formatBRL(r.net)}`));
      shareText('Comparação de investimentos', lines.join('\n'));
    });
    calculateCompare();
  }

  /* ------------------------------------------------------------------
     SIMULADOR — Simulações salvas
     ------------------------------------------------------------------ */
  function askName(defaultName, onSave) {
    const modal = $('nameModal');
    const input = $('nameModalInput');
    input.value = defaultName;
    modal.classList.add('open');
    setTimeout(() => { input.focus(); input.select(); }, 50);
    const close = () => {
      modal.classList.remove('open');
      $('nameModalForm').onsubmit = null;
    };
    $('nameModalCancel').onclick = close;
    $('nameModalForm').onsubmit = (e) => {
      e.preventDefault();
      const name = input.value.trim() || defaultName;
      close();
      onSave(name);
    };
  }

  function currentSnapshot(type) {
    if (type === 'rende') {
      const s = lastSim;
      return {
        data: { ...state.simulation },
        defaultName: `${formatBRL(s.monthly)} por mês, ${timeLabel(s.time, s.timeUnit)}`,
        result: formatBRL(s.net),
        summary: `Início ${formatBRL(s.initial)} + ${formatBRL(s.monthly)}/mês · ${timeLabel(s.time, s.timeUnit)} · ${formatPct(s.rate)} ${s.rateUnit === 'yearly' ? 'ao ano' : 'ao mês'}`
      };
    }
    if (type === 'meta') {
      const g = lastGoal;
      return {
        data: { ...state.goal },
        defaultName: `Meta de ${formatBRL(g.target)}`,
        result: `${formatBRL(g.requiredMonthly)} / mês`,
        summary: `Juntar ${formatBRL(g.target)} em ${timeLabel(g.time, g.timeUnit)} · já tem ${formatBRL(g.initial)} · ${formatPct(g.rate)} ${g.rateUnit === 'yearly' ? 'ao ano' : 'ao mês'}`
      };
    }
    const c = lastCompare;
    const best = c.results[0];
    return {
      data: { ...state.compare },
      defaultName: `Comparação ${timeLabel(c.time, c.timeUnit)}`,
      result: `${best.name}: ${formatBRL(best.net)}`,
      summary: `Início ${formatBRL(c.initial)} + ${formatBRL(c.monthly)}/mês · ${timeLabel(c.time, c.timeUnit)}`
    };
  }

  function saveSimulation(type) {
    const snap = currentSnapshot(type);
    askName(snap.defaultName, (name) => {
      state.savedSims.unshift({
        id: Date.now(),
        type,
        name: name.slice(0, 80),
        date: todayBR(),
        data: snap.data,
        result: snap.result,
        summary: snap.summary
      });
      saveNow();
      renderSavedSims();
      showToast('Simulação salva');
    });
  }

  function openSavedSim(item) {
    const group = document.querySelector('.segmented[data-group="sim"]');
    if (item.type === 'rende') {
      state.simulation = { ...getDefaultState().simulation, ...item.data };
      syncSimInputs();
      calculateSimulation();
    } else if (item.type === 'meta') {
      state.goal = { ...getDefaultState().goal, ...item.data };
      syncGoalInputs();
      calculateGoal();
    } else {
      state.compare = { ...getDefaultState().compare, ...item.data };
      syncCompareInputs();
      calculateCompare();
    }
    switchSub(group, SAVED_TYPES[item.type].sub);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderSavedSims() {
    const n = state.savedSims.length;
    $('savedCount').textContent = n ? String(n) : '';
    const list = $('savedSimsList');
    if (!n) {
      list.innerHTML = '<div class="empty-state">Nenhuma simulação salva ainda.<br>Use o botão <strong>Salvar simulação</strong> em Quanto rende, Minha meta ou Comparar.</div>';
      return;
    }
    list.innerHTML = state.savedSims.map(x => `
      <div class="asset-item">
        <div class="asset-name">${escapeHTML(x.name)}</div>
        <div class="asset-meta" style="margin-top:0.3rem;">
          <span class="tag green">${SAVED_TYPES[x.type].label}</span>
          ${x.date ? `<span class="tag">${escapeHTML(x.date)}</span>` : ''}
        </div>
        ${x.result ? `<div class="saved-result">${escapeHTML(x.result)}</div>` : ''}
        ${x.summary ? `<div class="asset-notes">${escapeHTML(x.summary)}</div>` : ''}
        <div class="asset-actions saved-actions">
          <button type="button" class="btn btn-primary btn-small" data-open-saved="${x.id}">Abrir</button>
          <button type="button" class="btn btn-secondary btn-small" data-share-saved="${x.id}">Compartilhar</button>
          <button type="button" class="btn btn-danger btn-small" data-del-saved="${x.id}">Apagar</button>
        </div>
      </div>`).join('');

    const find = (id) => state.savedSims.find(x => String(x.id) === id);
    list.querySelectorAll('[data-open-saved]').forEach(b => b.addEventListener('click', () => {
      const x = find(b.dataset.openSaved);
      if (x) openSavedSim(x);
    }));
    list.querySelectorAll('[data-share-saved]').forEach(b => b.addEventListener('click', () => {
      const x = find(b.dataset.shareSaved);
      if (x) shareText(x.name, `💾 ${x.name} (${x.date})\n${x.summary}\nResultado: ${x.result}`);
    }));
    list.querySelectorAll('[data-del-saved]').forEach(b => b.addEventListener('click', () => {
      const x = find(b.dataset.delSaved);
      if (!x) return;
      confirmAction('Apagar simulação', `Apagar "${x.name}"?`, 'Apagar', () => {
        state.savedSims = state.savedSims.filter(y => y.id !== x.id);
        saveNow();
        renderSavedSims();
      });
    }));
  }

  function initSavedSims() {
    document.querySelectorAll('[data-save-sim]').forEach(btn => {
      btn.addEventListener('click', () => saveSimulation(btn.dataset.saveSim));
    });
    $('nameModal').addEventListener('click', (e) => { if (e.target === $('nameModal')) $('nameModal').classList.remove('open'); });
    renderSavedSims();
  }

  /* ------------------------------------------------------------------
     CARTEIRA
     ------------------------------------------------------------------ */
  function assetMonthlyIncome(a) {
    const r = parsePercent(a.rate);
    return r > 0 ? a.amount * monthlyRate(r, 'yearly') : 0;
  }

  function daysUntil(iso) {
    if (!iso) return null;
    const [y, m, d] = iso.split('-').map(Number);
    const target = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  }

  function portfolioTotals() {
    const total = state.portfolio.reduce((s, a) => s + a.amount, 0);
    const monthly = state.portfolio.reduce((s, a) => s + assetMonthlyIncome(a), 0);
    const hasRates = state.portfolio.some(a => parsePercent(a.rate) > 0);
    return { total, monthly, hasRates };
  }

  function groupedByCategory(total) {
    const grouped = {};
    state.portfolio.forEach(a => { grouped[a.category] = (grouped[a.category] || 0) + a.amount; });
    return Object.entries(grouped)
      .map(([category, amount]) => ({ category, amount, color: categoryColor(category), percent: total > 0 ? (amount / total) * 100 : 0 }))
      .sort((a, b) => b.amount - a.amount);
  }

  function openAssetForm(asset) {
    const card = $('assetFormCard');
    card.classList.remove('hidden');
    if (asset) {
      editingAssetId = asset.id;
      $('assetFormTitle').textContent = 'Editar investimento';
      $('assetName').value = asset.name;
      $('assetCategory').value = asset.category;
      $('assetInstitution').value = asset.institution;
      $('assetAmount').value = formatBRL(asset.amount);
      $('assetRate').value = asset.rate ? String(asset.rate).replace('.', ',') : '';
      $('assetMaturity').value = asset.maturity;
      $('assetNotes').value = asset.notes;
      $('assetSubmitBtn').textContent = 'Salvar alteração';
    } else {
      editingAssetId = null;
      $('assetFormTitle').textContent = 'Adicionar investimento';
      $('addAssetForm').reset();
      $('assetCategory').value = 'CDB';
      $('assetAmount').value = 'R$ 0,00';
      $('assetSubmitBtn').textContent = 'Adicionar';
    }
    renderPortfolio();
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => $('assetName').focus({ preventScroll: true }), 300);
  }

  function closeAssetForm() {
    editingAssetId = null;
    $('assetFormCard').classList.add('hidden');
    $('addAssetForm').reset();
    renderPortfolio();
  }

  function renderPortfolio() {
    const { total, monthly, hasRates } = portfolioTotals();
    $('portfolioTotalValue').textContent = formatBRL(total);
    $('portfolioMonthly').textContent = hasRates ? formatBRL(monthly) : '—';
    $('portfolioCount').textContent = String(state.portfolio.length);

    const list = $('portfolioList');
    if (!state.portfolio.length) {
      list.innerHTML = `
        <div class="empty-state">
          <p style="font-size:1.05rem; margin-bottom:0.75rem;">Nenhum investimento ainda.</p>
          <button type="button" class="btn btn-primary" id="emptyAddBtn">Adicionar o primeiro</button>
        </div>`;
      $('emptyAddBtn').addEventListener('click', () => openAssetForm(null));
      $('chartCard').classList.add('hidden');
      $('projectionCard').classList.add('hidden');
      return;
    }
    $('chartCard').classList.remove('hidden');

    const sorted = state.portfolio.slice().sort((a, b) => b.amount - a.amount);
    list.innerHTML = sorted.map(a => {
      const pct = total > 0 ? (a.amount / total) * 100 : 0;
      const rate = parsePercent(a.rate);
      const tags = [];
      if (rate > 0) tags.push(`<span class="tag green">${formatPct(rate)} ao ano</span>`);
      if (a.maturity) {
        const d = daysUntil(a.maturity);
        if (d < 0) tags.push(`<span class="tag red">Venceu em ${isoToBR(a.maturity)}</span>`);
        else if (d === 0) tags.push('<span class="tag gold">Vence hoje</span>');
        else if (d <= 30) tags.push(`<span class="tag gold">Vence em ${d} ${d === 1 ? 'dia' : 'dias'}</span>`);
        else tags.push(`<span class="tag">Vence em ${isoToBR(a.maturity)}</span>`);
      }
      const income = assetMonthlyIncome(a);
      return `
        <div class="asset-item ${a.id === editingAssetId ? 'editing' : ''}">
          <div class="asset-top">
            <div class="asset-info">
              <span class="asset-color-dot" style="background-color:${categoryColor(a.category)};"></span>
              <div style="min-width:0;">
                <div class="asset-name">${escapeHTML(a.name)}</div>
                <div class="asset-category">${escapeHTML(a.category)}${a.institution ? ' · ' + escapeHTML(a.institution) : ''}</div>
              </div>
            </div>
            <div class="asset-amount">${formatBRL(a.amount)}<small>${formatNumber(pct, 1)}% da carteira</small></div>
          </div>
          ${tags.length ? `<div class="asset-meta">${tags.join('')}</div>` : ''}
          ${income > 0 ? `<div class="asset-notes">Rende cerca de <strong>${formatBRL(income)}</strong> por mês</div>` : ''}
          ${a.notes ? `<div class="asset-notes">📝 ${escapeHTML(a.notes)}</div>` : ''}
          <div class="asset-actions">
            <button type="button" class="btn btn-secondary btn-small" data-edit="${a.id}">Editar</button>
            <button type="button" class="btn btn-danger btn-small" data-remove="${a.id}">Remover</button>
          </div>
        </div>`;
    }).join('');

    list.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const a = state.portfolio.find(x => String(x.id) === btn.dataset.edit);
        if (a) openAssetForm(a);
      });
    });
    list.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        const a = state.portfolio.find(x => String(x.id) === btn.dataset.remove);
        if (!a) return;
        confirmAction('Remover investimento', `Remover "${a.name}" da carteira?`, 'Remover', () => {
          if (editingAssetId === a.id) closeAssetForm();
          state.portfolio = state.portfolio.filter(x => x.id !== a.id);
          saveNow();
          renderPortfolio();
        });
      });
    });

    const data = groupedByCategory(total);
    $('pieSvgWrapper').innerHTML = pieSVG(data, 'var(--bg-card)');
    $('pieLegend').innerHTML = data.map(d => `
      <div class="legend-row">
        <div class="legend-left"><span class="asset-color-dot" style="background-color:${d.color};"></span><span>${escapeHTML(d.category)}</span></div>
        <div class="legend-right"><span>${formatBRL(d.amount)}</span><span class="legend-pct">${formatNumber(d.percent, 1)}%</span></div>
      </div>`).join('');

    renderProjection(hasRates);
  }

  function pieSVG(data, holeColor) {
    const cx = 100, cy = 100, r = 88;
    let cum = 0;
    const coord = (p) => {
      const ang = 2 * Math.PI * p - Math.PI / 2;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    };
    let slices = '';
    if (data.length === 1) {
      slices = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${data[0].color}"/>`;
    } else {
      data.forEach(s => {
        const frac = s.percent / 100;
        if (frac <= 0) return;
        const [sx, sy] = coord(cum);
        cum += frac;
        const [ex, ey] = coord(cum);
        slices += `<path d="M ${cx} ${cy} L ${sx} ${sy} A ${r} ${r} 0 ${frac > 0.5 ? 1 : 0} 1 ${ex} ${ey} Z" fill="${s.color}" stroke="#FFFFFF" stroke-width="2.5"/>`;
      });
    }
    slices += `<circle cx="${cx}" cy="${cy}" r="38" fill="${holeColor}"/>`;
    return `<svg viewBox="0 0 200 200" role="img" aria-label="Gráfico da divisão da carteira">${slices}</svg>`;
  }

  function projectionValues() {
    return [1, 5, 10].map(y => {
      const v = state.portfolio.reduce((s, a) => {
        const r = parsePercent(a.rate) / 100;
        return s + a.amount * Math.pow(1 + Math.max(0, r), y);
      }, 0);
      return { years: y, value: v };
    });
  }

  function renderProjection(hasRates) {
    const card = $('projectionCard');
    if (!hasRates) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    const { total } = portfolioTotals();
    $('projectionGrid').innerHTML = projectionValues().map(p => `
      <div class="projection-box">
        <span>Em ${p.years} ${p.years === 1 ? 'ano' : 'anos'}</span>
        <strong>${formatBRL(p.value)}</strong>
        <small>+ ${formatBRL(p.value - total)}</small>
      </div>`).join('');
  }

  function portfolioShareText() {
    const { total, monthly, hasRates } = portfolioTotals();
    const lines = [`📊 Minha carteira — ${todayBR()}`, `Total: ${formatBRL(total)}`, ''];
    state.portfolio.slice().sort((a, b) => b.amount - a.amount).forEach(a => {
      const pct = total > 0 ? (a.amount / total) * 100 : 0;
      let line = `• ${a.name}${a.institution ? ' (' + a.institution + ')' : ''}: ${formatBRL(a.amount)} — ${formatNumber(pct, 1)}%`;
      if (a.maturity) line += ` · vence ${isoToBR(a.maturity)}`;
      lines.push(line);
    });
    if (hasRates) { lines.push(''); lines.push(`Rende cerca de ${formatBRL(monthly)} por mês`); }
    return lines.join('\n');
  }

  function csvCell(v) {
    const s = String(v ?? '');
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function portfolioCSV() {
    const num = (n) => n.toFixed(2).replace('.', ',');
    const header = ['Nome', 'Tipo', 'Banco / corretora', 'Valor (R$)', '% da carteira', 'Taxa (% ao ano)', 'Rende por mês (R$)', 'Vencimento', 'Anotações'];
    const { total, monthly } = portfolioTotals();
    const rows = state.portfolio.slice().sort((a, b) => b.amount - a.amount).map(a => [
      a.name, a.category, a.institution, num(a.amount),
      num(total > 0 ? (a.amount / total) * 100 : 0),
      parsePercent(a.rate) > 0 ? num(parsePercent(a.rate)) : '',
      parsePercent(a.rate) > 0 ? num(assetMonthlyIncome(a)) : '',
      isoToBR(a.maturity), a.notes
    ]);
    rows.push(['TOTAL', '', '', num(total), '100,00', '', num(monthly), '', '']);
    return '﻿' + [header, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n');
  }

  function portfolioReportHTML() {
    const { total, monthly, hasRates } = portfolioTotals();
    const data = groupedByCategory(total);
    const sorted = state.portfolio.slice().sort((a, b) => b.amount - a.amount);
    const proj = hasRates ? projectionValues() : [];
    return `
      <h1>Minha carteira de investimentos</h1>
      <div class="muted">Gerado em ${todayBR()}${state.settings.name ? ' · ' + escapeHTML(state.settings.name) : ''}</div>
      <div class="kpis">
        <div class="kpi"><span>Total</span><strong>${formatBRL(total)}</strong></div>
        <div class="kpi"><span>Investimentos</span><strong>${state.portfolio.length}</strong></div>
        ${hasRates ? `<div class="kpi"><span>Rende por mês (aprox.)</span><strong>${formatBRL(monthly)}</strong></div>` : ''}
      </div>
      <h2>Divisão por tipo</h2>
      <div class="pie-print">${pieSVG(data, '#FFFFFF')}</div>
      <table>
        <thead><tr><th>Tipo</th><th class="num">Valor</th><th class="num">%</th></tr></thead>
        <tbody>${data.map(d => `<tr><td><span style="display:inline-block;width:9pt;height:9pt;border-radius:50%;background:${d.color};margin-right:5pt;"></span>${escapeHTML(d.category)}</td><td class="num">${formatBRL(d.amount)}</td><td class="num">${formatNumber(d.percent, 1)}%</td></tr>`).join('')}</tbody>
      </table>
      <div style="clear:both"></div>
      <h2>Investimentos</h2>
      <table>
        <thead><tr><th>Nome</th><th>Tipo</th><th>Banco</th><th class="num">Taxa a.a.</th><th>Vencimento</th><th class="num">Valor</th></tr></thead>
        <tbody>${sorted.map(a => `<tr><td>${escapeHTML(a.name)}${a.notes ? `<div class="muted">${escapeHTML(a.notes)}</div>` : ''}</td><td>${escapeHTML(a.category)}</td><td>${escapeHTML(a.institution)}</td><td class="num">${parsePercent(a.rate) > 0 ? formatPct(parsePercent(a.rate)) : '—'}</td><td>${isoToBR(a.maturity) || '—'}</td><td class="num">${formatBRL(a.amount)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="5">Total</td><td class="num">${formatBRL(total)}</td></tr></tfoot>
      </table>
      ${proj.length ? `<h2>Projeção (sem novos depósitos)</h2>
      <div class="kpis">${proj.map(p => `<div class="kpi"><span>Em ${p.years} ${p.years === 1 ? 'ano' : 'anos'}</span><strong>${formatBRL(p.value)}</strong></div>`).join('')}</div>` : ''}`;
  }

  function initPortfolio() {
    $('assetCategory').innerHTML = CATEGORIES.map(c => `<option value="${escapeHTML(c.name)}">${escapeHTML(c.name)}</option>`).join('');

    $('openAddAssetBtn').addEventListener('click', () => openAssetForm(null));
    $('cancelEditBtn').addEventListener('click', closeAssetForm);

    $('addAssetForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('assetName').value.trim();
      const amount = parseBRL($('assetAmount').value);
      const rateRaw = $('assetRate').value.trim();
      if (!name) { showToast('Digite o nome do investimento'); $('assetName').focus(); return; }
      if (amount <= 0) { showToast('Informe o valor investido'); $('assetAmount').focus(); return; }
      const asset = normalizeAsset({
        id: editingAssetId || Date.now(),
        name,
        category: $('assetCategory').value,
        institution: $('assetInstitution').value.trim(),
        amount,
        rate: rateRaw ? String(parsePercent(rateRaw)) : '',
        maturity: $('assetMaturity').value,
        notes: $('assetNotes').value.trim()
      }, 0);
      if (editingAssetId !== null) {
        const idx = state.portfolio.findIndex(a => a.id === editingAssetId);
        if (idx !== -1) state.portfolio[idx] = asset; else state.portfolio.push(asset);
      } else {
        state.portfolio.push(asset);
      }
      saveNow();
      closeAssetForm();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    $('cartShareBtn').addEventListener('click', () => {
      if (!state.portfolio.length) { showToast('A carteira está vazia'); return; }
      shareText('Minha carteira', portfolioShareText());
    });
    $('cartCsvBtn').addEventListener('click', () => {
      if (!state.portfolio.length) { showToast('A carteira está vazia'); return; }
      const blob = new Blob([portfolioCSV()], { type: 'text/csv;charset=utf-8' });
      shareOrDownloadFile(blob, `carteira-${todayISO()}.csv`, 'Minha carteira (planilha)');
    });
    $('cartPrintBtn').addEventListener('click', () => {
      if (!state.portfolio.length) { showToast('A carteira está vazia'); return; }
      printReport(portfolioReportHTML());
    });

    renderPortfolio();
  }

  /* ------------------------------------------------------------------
     AJUSTES
     ------------------------------------------------------------------ */
  function renderPresetEditor() {
    $('presetRatesEditor').innerHTML = state.settings.presets.map(p => `
      <div class="form-group">
        <label for="presetRate-${p.id}">${escapeHTML(p.name)}${p.isento ? ' <span class="helper-text">(isento de IR)</span>' : ''}</label>
        <div class="input-combo">
          <input type="text" id="presetRate-${p.id}" data-preset-edit="${p.id}" inputmode="decimal" value="${rateToInput(p.rate)}" />
          <select disabled aria-hidden="true"><option>% ao ano</option></select>
        </div>
      </div>`).join('');
    $('presetRatesEditor').querySelectorAll('[data-preset-edit]').forEach(input => {
      input.addEventListener('input', () => {
        const p = state.settings.presets.find(x => x.id === input.dataset.presetEdit);
        if (!p) return;
        p.rate = Math.max(0, parsePercent(input.value));
        save();
        refreshPresetsEverywhere();
      });
    });
  }

  function refreshPresetsEverywhere() {
    renderPresetButtons('simPresets', (p) => {
      $('simRate').value = rateToInput(p.rate);
      $('simRateUnit').value = 'yearly';
      $('simIR').checked = !p.isento;
      calculateSimulation();
    });
    renderPresetButtons('goalPresets', (p) => {
      $('goalRate').value = rateToInput(p.rate);
      $('goalRateUnit').value = 'yearly';
      calculateGoal();
    });
    highlightPreset('simPresets', $('simRate').value, $('simRateUnit').value);
    highlightPreset('goalPresets', $('goalRate').value, $('goalRateUnit').value);
    calculateCompare();
  }

  function refreshAll() {
    applyAppearance();
    syncSimInputs(); calculateSimulation();
    syncGoalInputs(); calculateGoal();
    syncCompareInputs();
    renderPresetEditor();
    refreshPresetsEverywhere();
    $('userName').value = state.settings.name;
    $('assetFormCard').classList.add('hidden');
    editingAssetId = null;
    renderPortfolio();
    renderCalcHistory();
    renderSavedSims();
  }

  function backupBlob() {
    const payload = { app: 'Meu Planejador Financeiro', version: APP_VERSION, exportedAt: new Date().toISOString(), data: state };
    return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target.result);
        const data = parsed && parsed.data ? parsed.data : parsed;
        if (!data || !Array.isArray(data.portfolio)) {
          showToast('Este arquivo não é uma cópia do Planejador');
          return;
        }
        confirmAction('Abrir cópia salva', 'Os dados atuais serão trocados pelos dados da cópia. Continuar?', 'Abrir', () => {
          state = mergeState(data);
          saveNow();
          refreshAll();
          showToast('Dados carregados');
        });
      } catch (e) {
        showToast('Não foi possível ler este arquivo');
      }
    };
    reader.readAsText(file);
  }

  function initSettings() {
    $('fontSizeSelector').querySelectorAll('.option-card').forEach(btn => {
      btn.addEventListener('click', () => {
        state.settings.fontSizeKey = btn.dataset.key;
        save();
        applyAppearance();
      });
    });

    $('quickFontCycleBtn').addEventListener('click', () => {
      const idx = FONT_SIZES.findIndex(f => f.key === state.settings.fontSizeKey);
      state.settings.fontSizeKey = FONT_SIZES[(idx + 1) % FONT_SIZES.length].key;
      save();
      applyAppearance();
    });

    $('themeSelector').querySelectorAll('.option-card').forEach(btn => {
      btn.addEventListener('click', () => {
        state.settings.theme = btn.dataset.theme;
        save();
        applyAppearance();
      });
    });

    $('userName').value = state.settings.name;
    $('userName').addEventListener('input', () => {
      state.settings.name = $('userName').value.slice(0, 40);
      save();
      applyAppearance();
    });

    renderPresetEditor();
    $('resetRatesBtn').addEventListener('click', () => {
      state.settings.presets = DEFAULT_PRESETS.map(p => ({ ...p }));
      save();
      renderPresetEditor();
      refreshPresetsEverywhere();
    });

    $('exportDataBtn').addEventListener('click', () => downloadBlob(backupBlob(), `planejador-backup-${todayISO()}.json`));
    $('shareBackupBtn').addEventListener('click', () => shareOrDownloadFile(backupBlob(), `planejador-backup-${todayISO()}.json`, 'Cópia do Planejador'));

    const fileInput = $('importFileInput');
    $('importDataBtn').addEventListener('click', () => { fileInput.value = ''; fileInput.click(); });
    fileInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importBackup(f);
    });

    $('eraseAllBtn').addEventListener('click', () => {
      confirmAction('Apagar tudo', 'Isso apaga a carteira, o histórico da calculadora e as simulações salvas. Não dá para desfazer.', 'Apagar', () => {
        const keep = { fontSizeKey: state.settings.fontSizeKey, theme: state.settings.theme, name: state.settings.name };
        state = getDefaultState();
        Object.assign(state.settings, keep);
        state.settings.lastTab = 'config';
        saveNow();
        refreshAll();
      });
    });

    $('appVersion').textContent = `Versão ${APP_VERSION}`;
  }

  /* ------------------------------------------------------------------
     Instalação (PWA)
     ------------------------------------------------------------------ */
  let deferredPrompt = null;

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function updateInstallCard() {
    const card = $('installCard');
    if (isStandalone()) { card.classList.add('hidden'); return; }
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    card.classList.remove('hidden');
    $('installBtn').classList.toggle('hidden', !deferredPrompt);
    $('installIOS').classList.toggle('hidden', !!deferredPrompt || !isIOS);
    $('installOther').classList.toggle('hidden', !!deferredPrompt || isIOS);
  }

  function initInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      updateInstallCard();
    });
    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      $('installCard').classList.add('hidden');
    });
    $('installBtn').addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch (e) { /* ignore */ }
      deferredPrompt = null;
      updateInstallCard();
    });
    updateInstallCard();

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
      });
    }
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
  }

  /* ------------------------------------------------------------------
     Início
     ------------------------------------------------------------------ */
  function initModals() {
    $('shareCloseBtn').addEventListener('click', closeShareModal);
    ['shareWhatsBtn', 'shareEmailBtn'].forEach(id => $(id).addEventListener('click', () => setTimeout(closeShareModal, 300)));
    [$('shareModal'), $('confirmModal')].forEach(m => {
      m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('open'); });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $('shareModal').classList.remove('open');
        $('confirmModal').classList.remove('open');
        $('nameModal').classList.remove('open');
      }
    });
    window.addEventListener('afterprint', () => { $('printReport').innerHTML = ''; });
  }

  document.addEventListener('DOMContentLoaded', () => {
    load();
    applyAppearance();
    document.querySelectorAll('.currency-input').forEach(attachCurrencyMask);
    initModals();
    initCalculator();
    initPercentTools();
    initSimulation();
    initGoal();
    initCompare();
    initSavedSims();
    initPortfolio();
    initSettings();
    initNavigation();
    initInstall();
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  });
})();

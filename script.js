const FLAGS = {
  USD:'🇺🇸',EUR:'🇪🇺',GBP:'🇬🇧',JPY:'🇯🇵',AUD:'🇦🇺',CAD:'🇨🇦',CHF:'🇨🇭',CNY:'🇨🇳',SEK:'🇸🇪',NZD:'🇳🇿',
  MXN:'🇲🇽',SGD:'🇸🇬',HKD:'🇭🇰',NOK:'🇳🇴',KRW:'🇰🇷',TRY:'🇹🇷',INR:'🇮🇳',BRL:'🇧🇷',ZAR:'🇿🇦',PLN:'🇵🇱',
  THB:'🇹🇭',IDR:'🇮🇩',HUF:'🇭🇺',CZK:'🇨🇿',ILS:'🇮🇱',DKK:'🇩🇰',PHP:'🇵🇭',MYR:'🇲🇾',RON:'🇷🇴',ISK:'🇮🇸',BGN:'🇧🇬'
};
function flagFor(code){ return FLAGS[code] || '💱'; }

/* ---------------- State ---------------- */
let currencies = {};      // code -> name
let cachedRates = {};     // code -> rate relative to `from`
let cachedDate = '';
let from = 'USD', to = 'EUR', amount = 1;
let pinned = ['EUR','GBP','JPY','CAD','AUD'];
let sparkStart = null, sparkEnd = null;

async function safeGet(key){ try{ const r = await window.storage.get(key,false); return r?r.value:null; }catch(e){ return null; } }
async function safeSet(key,val){ try{ return await window.storage.set(key,val,false); }catch(e){ return null; } }

async function loadPrefs(){
  const raw = await safeGet('fx:prefs');
  if(raw){
    try{
      const p = JSON.parse(raw);
      from = p.from || from; to = p.to || to; amount = p.amount ?? amount; pinned = p.pinned || pinned;
    }catch(e){}
  }
}
async function savePrefs(){
  await safeSet('fx:prefs', JSON.stringify({ from, to, amount, pinned }));
}

/* ---------------- Fetching ---------------- */
async function fetchCurrencies(){
  const r = await fetch('https://api.frankfurter.app/currencies');
  currencies = await r.json();
}
async function fetchLatest(base){
  const r = await fetch(`https://api.frankfurter.app/latest?from=${base}`);
  if(!r.ok) throw new Error('rate fetch failed');
  const j = await r.json();
  cachedRates = j.rates; cachedRates[base] = 1;
  cachedDate = j.date;
}
async function fetchSeries(base, target){
  const end = new Date();
  const start = new Date(); start.setDate(start.getDate() - 30);
  const fmt = d => d.toISOString().slice(0,10);
  sparkStart = fmt(start); sparkEnd = fmt(end);
  const r = await fetch(`https://api.frankfurter.app/${sparkStart}..${sparkEnd}?from=${base}&to=${target}`);
  if(!r.ok) throw new Error('series fetch failed');
  const j = await r.json();
  const dates = Object.keys(j.rates).sort();
  return dates.map(d => j.rates[d][target]);
}

/* ---------------- Combobox ---------------- */
function buildComboList(listEl, filterText, onPick){
  listEl.innerHTML = '';
  const codes = Object.keys(currencies).filter(c =>
    c.toLowerCase().includes(filterText.toLowerCase()) ||
    currencies[c].toLowerCase().includes(filterText.toLowerCase())
  ).sort();
  codes.forEach(code => {
    const item = document.createElement('div');
    item.className = 'combo-item';
    item.innerHTML = `<span class="flag">${flagFor(code)}</span><span class="code">${code}</span><span class="name">${currencies[code]}</span>`;
    item.addEventListener('click', () => onPick(code));
    listEl.appendChild(item);
  });
}
function setupCombo(btnEl, panelEl, searchEl, listEl, onPick){
  btnEl.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.combo-panel.open').forEach(p => { if(p !== panelEl) p.classList.remove('open'); });
    panelEl.classList.toggle('open');
    if(panelEl.classList.contains('open')){ searchEl.value=''; buildComboList(listEl, '', onPick); searchEl.focus(); }
  });
  searchEl.addEventListener('input', () => buildComboList(listEl, searchEl.value, onPick));
  searchEl.addEventListener('click', e => e.stopPropagation());
}
document.addEventListener('click', () => document.querySelectorAll('.combo-panel.open').forEach(p => p.classList.remove('open')));

function updateComboButton(btnEl, code){
  btnEl.querySelector('.flag').textContent = flagFor(code);
  btnEl.querySelector('.code').textContent = code;
  btnEl.querySelector('.name').textContent = currencies[code] || '';
}

/* ---------------- Rendering ---------------- */
function fmtNum(n){
  if(n === undefined || n === null || isNaN(n)) return '—';
  return n.toLocaleString(undefined, { maximumFractionDigits: n >= 100 ? 2 : 4 });
}

function renderConversion(){
  updateComboButton(document.getElementById('fromBtn'), from);
  updateComboButton(document.getElementById('toBtn'), to);
  const rate = cachedRates[to];
  const converted = rate !== undefined ? amount * rate : null;
  document.getElementById('resultValue').textContent = converted !== null ? `${fmtNum(converted)} ${to}` : '—';
  document.getElementById('rateLine').textContent = rate !== undefined ? `1 ${from} = ${fmtNum(rate)} ${to} · as of ${cachedDate}` : '';
}

function renderPins(){
  const grid = document.getElementById('pinsGrid');
  grid.innerHTML = '';
  pinned.forEach(code => {
    if(code === from) return;
    const rate = cachedRates[code];
    const card = document.createElement('div');
    card.className = 'pin-card';
    card.innerHTML = `
      <button class="remove" title="Unpin">✕</button>
      <div class="top"><span class="flag">${flagFor(code)}</span><span class="code">${code}</span></div>
      <div class="val">${rate !== undefined ? fmtNum(amount * rate) : '—'}</div>
    `;
    card.querySelector('.remove').addEventListener('click', async () => {
      pinned = pinned.filter(c => c !== code);
      await savePrefs();
      renderPins();
    });
    grid.appendChild(card);
  });
  if(!pinned.filter(c => c !== from).length){
    grid.innerHTML = '<div class="status-msg">No pinned currencies yet — use "add currency" above.</div>';
  }
}

function renderSparkline(values){
  const w = 560, h = 80, pad = 4;
  if(!values.length){ document.getElementById('sparkLine').setAttribute('d',''); document.getElementById('sparkFill').setAttribute('d',''); return; }
  const min = Math.min(...values), max = Math.max(...values);
  const span = (max - min) || 1;
  const stepX = (w - pad*2) / (values.length - 1 || 1);
  const pts = values.map((v,i) => {
    const x = pad + i * stepX;
    const y = h - pad - ((v - min) / span) * (h - pad*2);
    return [x,y];
  });
  const lineD = pts.map((p,i) => (i===0?'M':'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  const fillD = lineD + ` L ${pts[pts.length-1][0].toFixed(1)},${h-pad} L ${pts[0][0].toFixed(1)},${h-pad} Z`;
  document.getElementById('sparkLine').setAttribute('d', lineD);
  document.getElementById('sparkFill').setAttribute('d', fillD);
  document.getElementById('sparkRange').textContent = `${sparkStart} → ${sparkEnd}`;

  const change = ((values[values.length-1] - values[0]) / values[0]) * 100;
  const badge = document.getElementById('changeBadge');
  badge.style.display = 'inline-block';
  badge.textContent = `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}%`;
  badge.className = 'change-badge ' + (change >= 0 ? 'up' : 'down');
  const line = document.getElementById('sparkLine');
  line.style.stroke = change >= 0 ? 'var(--mint)' : 'var(--coral)';
}

/* ---------------- Refresh flows ---------------- */
async function refreshRatesAndSeries(){
  const status = document.getElementById('statusMsg');
  try{
    await fetchLatest(from);
    document.getElementById('updatedText').textContent = `updated ${cachedDate}`;
    renderConversion();
    renderPins();
    status.textContent = '';
  }catch(e){
    status.textContent = "Couldn't refresh rates — showing last known values.";
  }
  try{
    const series = await fetchSeries(from, to);
    renderSparkline(series);
  }catch(e){ /* sparkline is best-effort */ }
}

/* ---------------- Interactions ---------------- */
document.getElementById('amountInput').addEventListener('input', (e) => {
  amount = parseFloat(e.target.value) || 0;
  renderConversion(); renderPins(); savePrefs();
});

setupCombo(document.getElementById('fromBtn'), document.getElementById('fromPanel'), document.getElementById('fromSearch'), document.getElementById('fromList'), async (code) => {
  from = code;
  document.getElementById('fromPanel').classList.remove('open');
  await savePrefs();
  await refreshRatesAndSeries();
});
setupCombo(document.getElementById('toBtn'), document.getElementById('toPanel'), document.getElementById('toSearch'), document.getElementById('toList'), async (code) => {
  to = code;
  document.getElementById('toPanel').classList.remove('open');
  await savePrefs();
  renderConversion();
  try{ renderSparkline(await fetchSeries(from, to)); }catch(e){}
});

document.getElementById('swapBtn').addEventListener('click', async function(){
  this.classList.add('spin');
  setTimeout(() => this.classList.remove('spin'), 300);
  [from, to] = [to, from];
  await savePrefs();
  await refreshRatesAndSeries();
});

document.getElementById('refreshBtn').addEventListener('click', function(){
  this.classList.add('spinning');
  setTimeout(() => this.classList.remove('spinning'), 800);
  refreshRatesAndSeries();
});

document.getElementById('addPinBtn').addEventListener('click', () => {
  const panel = document.getElementById('fromPanel'); // reuse pattern with a temp picker
  const code = prompt('Currency code to pin (e.g. CHF):');
  if(!code) return;
  const up = code.trim().toUpperCase();
  if(currencies[up] && !pinned.includes(up)){
    pinned.push(up);
    savePrefs();
    renderPins();
  }
});

/* ---------------- Init ---------------- */
(async function init(){
  await loadPrefs();
  document.getElementById('amountInput').value = amount;
  try{
    await fetchCurrencies();
  }catch(e){
    document.getElementById('statusMsg').textContent = 'Could not load currency list. Check your connection.';
    return;
  }
  updateComboButton(document.getElementById('fromBtn'), from);
  updateComboButton(document.getElementById('toBtn'), to);
  await refreshRatesAndSeries();
})();
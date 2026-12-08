import { PRESETS } from './sim/config';
import { CELL_SPECS } from './sim/cells';
import type { Message, OrganismInfo } from './worker/protocol';
import SimWorker from './worker/sim.worker.ts?worker';

let currentTool: () => string = () => 'select';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const worker = new SimWorker();
const send = (c: unknown) => worker.postMessage(c);

const canvas = $<HTMLCanvasElement>('world');
const ctx = canvas.getContext('2d')!;
let bitmap: ImageBitmap | null = null;
let worldW = 256, worldH = 256;
let zoom = 0, panX = 0, panY = 0; // zoom 0 = fit
let playing = false;

function fitScale() { return Math.min(canvas.width / worldW, canvas.height / worldH); }
function scale() { return zoom || fitScale(); }

function resize() {
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(r.width * devicePixelRatio));
  canvas.height = Math.max(1, Math.floor(r.height * devicePixelRatio));
  draw();
}
window.addEventListener('resize', resize);

function draw() {
  ctx.fillStyle = '#0e1116';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!bitmap) return;
  ctx.imageSmoothingEnabled = false;
  const s = scale();
  const ox = canvas.width / 2 - (worldW / 2 + panX) * s;
  const oy = canvas.height / 2 - (worldH / 2 + panY) * s;
  // torus: tile neighbours so panning wraps
  for (let ty = -1; ty <= 1; ty++) for (let tx = -1; tx <= 1; tx++) {
    ctx.drawImage(bitmap, ox + tx * worldW * s, oy + ty * worldH * s, worldW * s, worldH * s);
  }
}

function screenToWorld(px: number, py: number) {
  const s = scale();
  const x = (px * devicePixelRatio - canvas.width / 2) / s + worldW / 2 + panX;
  const y = (py * devicePixelRatio - canvas.height / 2) / s + worldH / 2 + panY;
  return { x: Math.floor(((x % worldW) + worldW) % worldW), y: Math.floor(((y % worldH) + worldH) % worldH) };
}

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const s = scale();
  zoom = Math.min(64, Math.max(fitScale() * 0.5, s * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
  draw();
}, { passive: false });

let drag: { x: number; y: number; moved: boolean } | null = null;
canvas.addEventListener('mousedown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: false }; });
window.addEventListener('mousemove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
  if (drag.moved) {
    const s = scale() / devicePixelRatio;
    panX -= dx / s; panY -= dy / s;
    drag.x = e.clientX; drag.y = e.clientY;
    draw();
  }
});
window.addEventListener('mouseup', (e) => {
  if (drag && !drag.moved && e.target === canvas && currentTool() === 'select') {
    const r = canvas.getBoundingClientRect();
    const p = screenToWorld(e.clientX - r.left, e.clientY - r.top);
    send({ type: 'select', x: p.x, y: p.y });
  }
  drag = null;
});

// controls
const playBtn = $<HTMLButtonElement>('play');
const setPlaying = (p: boolean) => { playing = p; playBtn.textContent = p ? '❚❚' : '▶'; send({ type: p ? 'play' : 'pause' }); };
playBtn.onclick = () => setPlaying(!playing);
$('step').onclick = () => send({ type: 'step', n: 1 });
function segment(id: string, attr: string, fn: (v: string) => void) {
  const el = $(id);
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    el.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    fn(b.getAttribute(attr)!);
  }));
}
segment('speeds', 'data-speed', (v) => send({ type: 'speed', speed: Number(v) }));
segment('schemes', 'data-scheme', (v) => send({ type: 'scheme', scheme: v }));
segment('overlays', 'data-overlay', (v) => send({ type: 'overlay', overlay: v }));
$('new').onclick = () => newWorld();
$<HTMLSelectElement>('preset').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" title="${p.description}">${p.name}</option>`).join('');
$('note-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $<HTMLInputElement>('note');
  if (inp.value.trim()) send({ type: 'note', text: inp.value });
  inp.value = '';
});
function newWorld() {
  const size = Number($<HTMLSelectElement>('size').value);
  worldW = worldH = size; zoom = 0; panX = panY = 0;
  send({ type: 'init', seed: Number($<HTMLInputElement>('seed').value) || 1, width: size, height: size, preset: $<HTMLSelectElement>('preset').value });
}

window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
  else if (e.key === '.') send({ type: 'step', n: 1 });
  else if (['1', '2', '3', '4'].includes(e.key)) ($('speeds').querySelectorAll('button')[Number(e.key) - 1] as HTMLButtonElement).click();
  else if (e.key === 'c' || e.key === 'с') {
    const bs = $('schemes').querySelectorAll('button');
    (bs[bs[0].classList.contains('on') ? 1 : 0] as HTMLButtonElement).click();
  }
});

// legend
$('legend').innerHTML = CELL_SPECS.map((s) => `<div><i style="background:#${s.color.toString(16).padStart(6, '0')}"></i>${s.name}</div>`).join('');

// messages
const fmt = (n: number) => n.toLocaleString('ru-RU');
worker.onmessage = async (e: MessageEvent<Message>) => {
  const m = e.data;
  if (m.type === 'frame') {
    worldW = m.width; worldH = m.height;
    const img = new ImageData(new Uint8ClampedArray(m.pixels), m.width, m.height);
    const bm = await createImageBitmap(img);
    bitmap?.close(); bitmap = bm;
    draw();
  } else if (m.type === 'stats') {
    $('s-tick').textContent = fmt(m.stats.tick);
    $('s-pop').textContent = fmt(m.stats.population);
    $('s-cells').textContent = fmt(m.stats.cells);
    $('s-max').textContent = String(m.stats.maxCells);
    $('s-het').textContent = fmt(m.stats.heterotrophs);
    $('s-mov').textContent = fmt(m.stats.movers);
    $('s-tps').textContent = fmt(m.tps);
    const inv = $('s-inv');
    inv.className = 'dot ' + (m.matterOk ? 'ok' : 'bad');
    inv.title = m.matterOk ? 'Сохранение вещества соблюдено' : 'НАРУШЕНИЕ сохранения вещества';
  } else if (m.type === 'events') {
    $('events').innerHTML = m.events.slice(-60).reverse().map((ev) => `<li><b>${fmt(ev.tick)}</b> ${ev.text}</li>`).join('');
  } else if (m.type === 'inspect') {
    renderInspector(m.info);
  }
};

function bar(v: number, max: number, color: string) {
  return `<div class="bar"><div style="width:${Math.min(100, (100 * v) / Math.max(1, max)).toFixed(1)}%;background:${color}"></div></div>`;
}

function renderInspector(info: OrganismInfo | null) {
  const el = $('inspector');
  if (!info) { el.innerHTML = '<p class="dim">Кликните по организму</p>'; return; }
  const counts: Record<string, number> = {};
  info.cells.forEach((c) => { counts[CELL_SPECS[c.type].name] = (counts[CELL_SPECS[c.type].name] ?? 0) + 1; });
  const reg = info.genome.reg;
  const genes = info.genome.genes as { kind: number; enabled: boolean; hid: number; src: number; type: number; dir: number; dMin: number; dMax: number; mirror: boolean }[];
  const dirs = ['↑', '→', '↓', '←'];
  el.innerHTML = `
    <div class="kv">
      <span>id</span><span>${info.id}</span>
      <span>родитель</span><span>${info.parentId || '—'}</span>
      <span>поколение</span><span>${info.generation}</span>
      <span>возраст</span><span>${fmt(info.age)}</span>
      <span>потомков</span><span>${info.children}</span>
      <span>клеток</span><span>${info.cells.length}</span>
    </div>
    <canvas id="body" width="160" height="160"></canvas>
    <div class="dim">${Object.entries(counts).map(([k, v]) => `${k} ×${v}`).join(', ')}</div>
    <h3>Ресурсы</h3>
    <div class="dim">энергия ${fmt(info.energy)} / ${fmt(info.capacity)}</div>${bar(info.energy, info.capacity, '#ffd23f')}
    <div class="dim">вещество ${fmt(info.matter)}</div>${bar(info.matter, 60, '#9c6b3c')}
    <div class="dim">повреждения ${fmt(info.damage)}</div>${bar(info.damage, 60000, '#ff6b6b')}
    <div class="dim">содержание ${info.upkeep} eu/тик</div>
    <div class="dim">роль: ${['растение', 'травоядный', 'хищник', 'падальщик', 'редуцент', 'миксотроф', '—'][info.role]} · инфекция ${info.infection} · пакет генов: ${info.hasPacket ? 'есть' : 'нет'}${info.mateId ? ` · второй родитель #${info.mateId}` : ''}${info.links.length ? ` · в колонии, связи: ${info.links.map((l) => '#' + l).join(', ')}` : ''}</div>
    <h3>Рацион (энергия)</h3>
    <div class="kv">${['свет', 'живые растения', 'живые животные', 'мясо', 'детрит'].map((n, i) => `<span>${n}</span><span>${fmt(info.diet[i])}</span>`).join('')}</div>
    ${info.species ? `<h3>Вид</h3><div><span class="sw" style="background:hsl(${info.species.hue},60%,52%)"></span><b>${info.species.name}</b></div>
    <div class="kv"><span>особей</span><span>${info.species.count}</span><span>пик</span><span>${info.species.peak} (тик ${fmt(info.species.peakTick)})</span><span>основан</span><span>${fmt(info.species.founded)}</span><span>родилось</span><span>${fmt(info.species.totalBorn)}</span></div>
    <div class="dim">${info.species.traits.join(', ') || 'без новых черт'}</div>
    <div class="dim">скрещивается с: ${info.species.crosses.length ? info.species.crosses.map((c) => `${c.name} (${c.n})`).join(', ') : 'ни с кем (репродуктивно изолирован)'}</div>
    <div class="dim">причины гибели: ${['голод', 'старость', 'съеден', 'паразиты', 'катастрофа', 'ядро', 'случайность'].map((n, i) => info.species!.deaths[i] ? `${n} ${info.species!.deaths[i]}` : '').filter(Boolean).join(', ') || '—'}</div>` : ''}
    <h3>Родословная</h3>
    <div class="dim">живые предки: ${info.ancestors.length ? info.ancestors.map((a) => `<a href="#" data-goto="${a}">#${a}</a>`).join(' ← ') : 'нет (умерли)'}</div>
    <div class="lineage">${info.lineage.map((s) => `<span><span class="sw" style="background:hsl(${s.hue},60%,52%)"></span>${s.name}</span>`).join(' ← ')}</div>
    ${info.brain ? `<h3>Мозг: ${info.brain.neurons} нейр., ${info.brain.synapses} синапсов</h3><svg id="brain-svg"></svg>` : '<h3>Мозга нет</h3>'}
    <h3>Регуляторные гены</h3>
    <div class="kv">${Object.entries(reg).map(([k, v]) => `<span>${k}</span><span>${Number.isInteger(v) ? v : v.toFixed(3)}</span>`).join('')}</div>
    <h3>Гены (${genes.length}) <button id="g-export" title="Скачать геном (JSON)">⬇</button> <button id="g-import" title="Загрузить геном в буфер вставки">⬆</button></h3>
    <div class="genes">${genes.map((g) => g.kind === 0
      ? `<div class="${g.enabled ? '' : 'off'}">#${g.hid} ${g.src < 0 ? 'любая' : CELL_SPECS[g.src].name} d${g.dMin}–${g.dMax} ${dirs[g.dir]} ${CELL_SPECS[g.type].name}${g.mirror ? ' ⇋' : ''}</div>`
      : `<div class="${g.enabled ? '' : 'off'}">#${g.hid} нейр.</div>`).join('')}</div>`;
  if (info.brain) drawBrain(info.brain);
  $('g-export').onclick = () => download(`genome-${info.id}.json`, info.genomeJSON, 'application/json');
  $('g-import').onclick = () => $('genome-file').click();
  el.querySelectorAll<HTMLAnchorElement>('a[data-goto]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault(); send({ type: 'locate', id: Number(a.dataset.goto) });
  }));
  const bc = (document.getElementById('body') as HTMLCanvasElement).getContext('2d')!;
  const cell = 16;
  bc.fillStyle = '#0e1116'; bc.fillRect(0, 0, 160, 160);
  for (const c of info.cells) {
    bc.fillStyle = '#' + CELL_SPECS[c.type].color.toString(16).padStart(6, '0');
    const x = 80 + c.dx * cell - cell / 2, y = 80 + c.dy * cell - cell / 2;
    bc.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    if (c.type !== 0) {
      bc.fillStyle = '#000';
      bc.fillText(dirs[c.dir], x + 4, y + 12);
    }
  }
}

resize();
newWorld();

// ------------------------------------------------------------------ stage 5: series, Muller, reports
import { lineChart, mullerPlot, MullerSpecies } from './ui/charts';
import type { SpeciesSummary } from './worker/protocol';

const ROLE_NAMES = ['растения', 'травоядные', 'хищники', 'падальщики', 'редуценты', 'миксотрофы'];
const ROLE_COLORS = ['#3ddc84', '#a3e635', '#ff4d4d', '#b45309', '#9c6b3c', '#4cc2ff'];
let lastSeries: Extract<Message, { type: 'series' }> | null = null;
const speciesById = new Map<number, SpeciesSummary>();

worker.addEventListener('message', (e: MessageEvent<Message>) => {
  if (e.data.type !== 'series') return;
  lastSeries = e.data;
  speciesById.clear();
  for (const s of e.data.species) speciesById.set(s.id, s);
  drawTimeline();
  if (!$('reports').hidden) drawReports();
});

function drawTimeline() {
  if (!lastSeries) return;
  const map = new Map<number, MullerSpecies>();
  for (const s of lastSeries.species) map.set(s.id, s);
  mullerPlot($<HTMLCanvasElement>('timeline'), lastSeries.muller, map);
  const living = lastSeries.species.filter((s) => s.count > 0).length;
  $('tl-info').textContent = `живых видов ${living}, всего записано ${lastSeries.species.length}`;
}

function drawReports() {
  if (!lastSeries) return;
  const S = lastSeries.series, x = S.tick;
  const c = (name: string) => document.querySelector(`canvas[data-chart="${name}"]`) as HTMLCanvasElement;
  lineChart(c('roles'), x, ROLE_NAMES.map((n, r) => ({ name: n, color: ROLE_COLORS[r], values: S[`role${r}`] })), { stacked: true });
  lineChart(c('diversity'), x, [{ name: 'видов', color: '#4cc2ff', values: S.species }, { name: 'Шеннон ×10', color: '#f2b84b', values: S.shannon.map((v) => v * 10) }]);
  lineChart(c('complexity'), x, [{ name: 'ср. клеток', color: '#3ddc84', values: S.meanCells }, { name: 'макс. клеток', color: '#ffd23f', values: S.maxCells }, { name: 'ср. синапсов', color: '#b07cff', values: S.meanSynapses }, { name: 'длина генома', color: '#8b949e', values: S.genomeLength }]);
  lineChart(c('organs'), x, [{ name: 'с мозгом', color: '#b07cff', values: S.brains }, { name: 'подвижные', color: '#56ccf2', values: S.movers }, { name: 'с глазами', color: '#ff8ad8', values: S.eyes }]);
  lineChart(c('genes'), x, [
    { name: 'mutationRate', color: '#ff6b6b', values: S.mutationRate }, { name: 'recombRate', color: '#4cc2ff', values: S.recombRate },
    { name: 'donate', color: '#a3e635', values: S.donateRate }, { name: 'accept', color: '#2ec4b6', values: S.acceptRate },
    { name: 'repair', color: '#ffd23f', values: S.repairInvestment }, { name: 'learn×10', color: '#b07cff', values: S.learnRate.map((v) => v * 10) },
  ]);
  lineChart(c('sex'), x, [{ name: 'доля рекомбинантных рождений', color: '#4cc2ff', values: S.recombFraction }, { name: 'доля заражённых', color: '#ff6b6b', values: S.infected }, { name: 'доля в колониях', color: '#2ec4b6', values: S.colonial }]);
  lineChart(c('matter'), x, [
    { name: 'тела', color: '#3ddc84', values: S.matterBody }, { name: 'свободное', color: '#ffd23f', values: S.matterFree },
    { name: 'детрит+мясо', color: '#7a2e2e', values: S.matterDead }, { name: 'почва', color: '#4a3b2a', values: S.matterSoil },
  ], { stacked: true });
  lineChart(c('energy'), x, [{ name: 'свет поглощён', color: '#ffd23f', values: S.lightIn }, { name: 'рассеяно', color: '#ff6b6b', values: S.dissipated }]);
  const rows = lastSeries.species.slice().sort((a, b) => (b.count - a.count) || (b.peak - a.peak)).slice(0, 40);
  $('species-table').innerHTML = `<table><tr><th>вид</th><th>сейчас</th><th>пик</th><th>основан</th><th>вымер</th><th>роль</th><th>предок</th><th>новые черты</th><th>скрещивания</th></tr>${rows.map((s) =>
    `<tr><td><span class="sw" style="background:hsl(${s.hue},60%,52%)"></span>${s.name}</td><td>${s.count}</td><td>${s.peak}</td><td>${s.founded}</td><td>${s.extinct || '—'}</td><td>${ROLE_NAMES[s.role] ?? '—'}</td><td>${speciesById.get(s.parentId)?.name ?? '—'}</td><td class="dim">${s.traits.join(', ')}</td><td class="dim">${s.crosses.map((c) => `${c.name} ${c.n}`).join(', ')}</td></tr>`).join('')}</table>`;
}

const toggleReports = () => { const r = $('reports'); r.hidden = !r.hidden; if (!r.hidden) drawReports(); };
$('reports-btn').onclick = toggleReports;
$('reports-close').onclick = toggleReports;
window.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).tagName !== 'INPUT' && (e.key === 'r' || e.key === 'к')) toggleReports(); });
window.addEventListener('resize', drawTimeline);

import { INPUT_NAMES, OUTPUT_NAMES, INPUT_COUNT, OUTPUT_COUNT } from './sim/brain';
function drawBrain(b: NonNullable<OrganismInfo['brain']>) {
  const svg = document.getElementById('brain-svg');
  if (!svg) return;
  const used = new Set<number>();
  for (const [f, t] of b.edges) { used.add(f); used.add(t); }
  const inputs = [...used].filter((i) => i < INPUT_COUNT).sort((a, c) => a - c);
  const outputs = [...used].filter((i) => i >= INPUT_COUNT && i < INPUT_COUNT + OUTPUT_COUNT).sort((a, c) => a - c);
  const hidden = [...used].filter((i) => i >= INPUT_COUNT + OUTPUT_COUNT).sort((a, c) => a - c);
  const W = 320, H = 220;
  const pos = new Map<number, [number, number]>();
  const col = (ids: number[], x: number) => ids.forEach((id, k) => pos.set(id, [x, ((k + 1) * H) / (ids.length + 1)]));
  col(inputs, 60); col(hidden, 160); col(outputs, 260);
  const val = (i: number) => b.values[i] ?? 0;
  const color = (v: number) => (v >= 0 ? `rgba(76,194,255,${Math.min(1, 0.25 + Math.abs(v))})` : `rgba(255,107,107,${Math.min(1, 0.25 + Math.abs(v))})`);
  let out = '';
  for (const [f, t, w] of b.edges) {
    const a = pos.get(f), c = pos.get(t);
    if (!a || !c) continue;
    out += `<line x1="${a[0]}" y1="${a[1]}" x2="${c[0]}" y2="${c[1]}" stroke="${w >= 0 ? '#4cc2ff' : '#ff6b6b'}" stroke-opacity="0.7" stroke-width="${Math.min(4, 0.5 + Math.abs(w))}"/>`;
  }
  for (const [id, [x, y]] of pos) {
    const v = val(id);
    out += `<circle cx="${x}" cy="${y}" r="5" fill="${color(v)}" stroke="#e6edf3" stroke-width="0.5"/>`;
    const label = id < INPUT_COUNT ? INPUT_NAMES[id] : id < INPUT_COUNT + OUTPUT_COUNT ? OUTPUT_NAMES[id - INPUT_COUNT] : '';
    if (label) out += `<text x="${id < INPUT_COUNT ? x - 8 : x + 8}" y="${y + 3}" font-size="9" fill="#8b949e" text-anchor="${id < INPUT_COUNT ? 'end' : 'start'}">${label}</text>`;
  }
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = out;
}

// ------------------------------------------------------------------ stage 6–7: tools, params, snapshots, modes
let tool = 'select';
function currentToolImpl() { return tool; }
currentTool = currentToolImpl;
let snapshotTicks: number[] = [0];
segment('tools', 'data-tool', (v) => { tool = v; canvas.style.cursor = v === 'select' ? 'crosshair' : 'cell'; });
const viewCenter = () => screenToWorld(canvas.getBoundingClientRect().width / 2, canvas.getBoundingClientRect().height / 2);
$('catas').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
  const c = viewCenter();
  send({ type: 'catastrophe', kind: b.getAttribute('data-cat'), x: c.x, y: c.y, r: Math.round(Math.min(worldW, worldH) / 6) });
}));

// tools: intercept world clicks when a tool other than select is active
canvas.addEventListener('mouseup', (e) => {
  if (tool === 'select' || (drag && drag.moved)) return;
  const r = canvas.getBoundingClientRect();
  const p = screenToWorld(e.clientX - r.left, e.clientY - r.top);
  send({ type: 'tool', tool, x: p.x, y: p.y, r: Number($<HTMLInputElement>('radius').value) });
}, true);

const PARAM_LABELS: Record<string, [string, number, number, number]> = {
  seasonAmp: ['амплитуда сезонов', 0, 1, 0.05], lightDrift: ['дрейф света', 0, 40, 1],
  'balance.photoMax': ['фотосинтез, eu/тик', 20, 200, 5], 'balance.kMove': ['цена движения', 0, 1, 0.05],
  'balance.biteSize': ['укус, mu', 1, 20, 1], 'balance.eatEfficiency': ['КПД питания', 0.1, 1, 0.05],
  'balance.agingRate': ['скорость старения', 0, 4, 0.1], 'balance.decayMatter': ['гниение', 20, 1000, 10],
  catastropheInterval: ['катастрофа каждые N тиков (0 — выкл.)', 0, 100000, 5000],
};
const BOOL_LABELS: Record<string, string> = { parasites: 'паразиты', exchange: 'обмен генами', colonies: 'колонии', neural: 'мозг может возникать', reseed: 'подсев при вымирании' };
function renderParams(p: Record<string, number | boolean>) {
  const el = $('params');
  el.innerHTML = Object.entries(PARAM_LABELS).map(([k, [label, mn, mx, st]]) =>
    `<label>${label} <span><input type="range" data-param="${k}" min="${mn}" max="${mx}" step="${st}" value="${p[k]}"/> <b class="pv">${p[k]}</b></span></label>`).join('')
    + Object.entries(BOOL_LABELS).map(([k, label]) => `<label>${label} <input type="checkbox" data-param="${k}" ${p[k] ? 'checked' : ''}/></label>`).join('')
    // every balance number (NF-7), editable
    + `<details><summary class="dim">все константы баланса</summary><div class="baltable">${Object.keys(p).filter((k) => k.startsWith('balance.')).map((k) =>
      `<label>${k.slice(8)} <input type="number" step="any" data-param="${k}" value="${p[k]}"/></label>`).join('')}</div></details>`;
  el.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => {
    const i = inp as HTMLInputElement;
    send({ type: 'param', key: i.dataset.param, value: i.type === 'checkbox' ? i.checked : Number(i.value) });
  }));
}

// save / load (.evo = gzip JSON)
async function gzip(text: string): Promise<Blob> {
  const cs = new CompressionStream('gzip');
  return new Response(new Blob([text]).stream().pipeThrough(cs)).blob();
}
async function gunzip(file: File): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x1f || head[1] !== 0x8b) return file.text();
  return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
$('save').onclick = () => send({ type: 'save' });
$('load').onclick = () => $<HTMLInputElement>('file').click();
$<HTMLInputElement>('file').onchange = async () => {
  const f = $<HTMLInputElement>('file').files?.[0];
  if (f) send({ type: 'load', text: await gunzip(f) });
};
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 's') { e.preventDefault(); send({ type: 'save' }); }
  if (e.ctrlKey && e.key === 'o') { e.preventDefault(); $<HTMLInputElement>('file').click(); }
});

// modes
let naturalist = false;
let lastFocus = 0;
let lastEvents: { tick: number; text: string; kind?: string; orgId?: number }[] = [];
$('naturalist').onclick = () => { naturalist = !naturalist; $('naturalist').classList.toggle('active', naturalist); };
$('aquarium').onclick = () => { document.body.classList.toggle('aquarium'); resize(); };
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.key === 'n' || e.key === 'т') $('naturalist').click();
  if (e.key === 'a' || e.key === 'ф') $('aquarium').click();
});
setInterval(() => {
  if (!naturalist) return;
  const ev = [...lastEvents].reverse().find((x) => x.orgId && x.tick > lastFocus);
  if (ev) { lastFocus = ev.tick; send({ type: 'locate', id: ev.orgId }); $('hint').textContent = ev.text; }
}, 3000);

// timeline: snapshot markers and click-to-rewind
const tl = $<HTMLCanvasElement>('timeline');
tl.addEventListener('click', (e) => {
  if (!lastSeries) return;
  const xs = lastSeries.series.tick;
  if (!xs.length) return;
  const r = tl.getBoundingClientRect();
  const tick = xs[0] + ((e.clientX - r.left) / r.width) * (xs[xs.length - 1] - xs[0]);
  send({ type: 'restore', tick: Math.round(tick) });
});
function drawSnapshotMarks() {
  if (!lastSeries) return;
  const xs = lastSeries.series.tick;
  if (xs.length < 2) return;
  const ctx = tl.getContext('2d')!;
  const span = xs[xs.length - 1] - xs[0] || 1;
  ctx.fillStyle = '#e6edf3';
  for (const t of snapshotTicks) {
    const x = ((t - xs[0]) / span) * tl.width;
    ctx.beginPath(); ctx.moveTo(x, tl.height); ctx.lineTo(x - 4, tl.height - 7); ctx.lineTo(x + 4, tl.height - 7); ctx.fill();
  }
}

worker.addEventListener('message', async (e: MessageEvent<Message>) => {
  const m = e.data;
  if (m.type === 'params') renderParams(m.params);
  else if (m.type === 'snapshots') { snapshotTicks = m.ticks; drawSnapshotMarks(); }
  else if (m.type === 'series') drawSnapshotMarks();
  else if (m.type === 'events') lastEvents = m.events;
  else if (m.type === 'saved') {
    const blob = await gzip(m.text);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `evolution-t${m.tick}.evo`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else if (m.type === 'located') {
    zoom = 6 * devicePixelRatio;
    panX = m.x - worldW / 2; panY = m.y - worldH / 2;
    send({ type: 'inspect', id: m.id });
    draw();
  }
});

// ------------------------------------------------------------------ stage 8: openness, epochs, phylogeny, export
interface Epoch { start: number; end: number; name: string; trigger: string; milestones: string[] }
const EPOCH_KINDS: Record<string, (t: string) => string> = {
  role: (t) => t.includes('Доминирующая') ? `Эпоха: ${t.split(': ')[1]}` : `Появление: ${t.split(': ')[1]?.split(' (')[0] ?? ''}`,
  'mass-extinction': () => 'После массового вымирания',
  sex: () => 'Эра пола',
  catastrophe: (t) => `После катастрофы (${t.split(' ')[0].toLowerCase()})`,
  stagnation: () => 'Застой',
};
function computeEpochs(): Epoch[] {
  // major events open an epoch; first organs are milestones inside the current one
  const now = lastSeries?.series.tick.at(-1) ?? 0;
  const out: Epoch[] = [{ start: 0, end: now, name: 'Эпоха первых клеток', trigger: 'старт', milestones: [] }];
  for (const e of lastEvents) {
    const k = (e as { kind?: string }).kind ?? '';
    if (k === 'first-organ') { out[out.length - 1].milestones.push(`${e.tick}: ${e.text.match(/«(.+)»/)?.[1] ?? e.text}`); continue; }
    if (!EPOCH_KINDS[k]) continue;
    out[out.length - 1].end = e.tick;
    out.push({ start: e.tick, end: now, name: EPOCH_KINDS[k](e.text), trigger: e.text, milestones: [] });
  }
  return out;
}

function drawPhylo() {
  if (!lastSeries) return;
  const svg = $('phylo') as unknown as SVGSVGElement;
  const now = lastSeries.series.tick.at(-1) ?? 1;
  const sp = lastSeries.species.filter((s) => s.peak >= 5 || s.count > 0);
  const ids = new Set(sp.map((s) => s.id));
  const kids = new Map<number, SpeciesSummary[]>();
  for (const s of sp) {
    const p = ids.has(s.parentId) ? s.parentId : 0;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p)!.push(s);
  }
  const order: SpeciesSummary[] = [];
  const visit = (id: number) => { for (const c of (kids.get(id) ?? []).sort((a, b) => a.founded - b.founded)) { order.push(c); visit(c.id); } };
  visit(0);
  const W = 1000, rowH = Math.max(4, Math.min(16, 340 / Math.max(1, order.length)));
  const H = Math.max(60, order.length * rowH + 20);
  const X = (t: number) => 40 + ((W - 60) * t) / Math.max(1, now);
  const y = new Map(order.map((s, i) => [s.id, 10 + i * rowH + rowH / 2]));
  let out = '';
  for (const s of order) {
    const yy = y.get(s.id)!, x0 = X(s.founded), x1 = X(s.extinct || now);
    const py = y.get(s.parentId);
    if (py !== undefined) out += `<line x1="${x0}" y1="${py}" x2="${x0}" y2="${yy}" stroke="#2b3440"/>`;
    const th = Math.max(1, Math.min(rowH - 1, Math.log2(1 + s.peak)));
    out += `<line x1="${x0}" y1="${yy}" x2="${x1}" y2="${yy}" stroke="hsl(${s.hue},60%,52%)" stroke-width="${th}" stroke-opacity="${s.extinct ? 0.5 : 1}"><title>${s.name}: пик ${s.peak}, ${s.founded}–${s.extinct || 'жив'} · ${ROLE_NAMES[s.role] ?? ''} ${s.traits.join(', ')}</title></line>`;
    if (rowH >= 9) out += `<text x="${x1 + 3}" y="${yy + 3}" font-size="9" fill="#8b949e">${s.name}</text>`;
  }
  out += `<text x="40" y="${H - 2}" font-size="10" fill="#8b949e">0</text><text x="${W - 60}" y="${H - 2}" font-size="10" fill="#8b949e">${now}</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = out;
}

function drawStage8() {
  if (!lastSeries) return;
  const S = lastSeries.series;
  lineChart(document.querySelector('canvas[data-chart="open"]') as HTMLCanvasElement, S.tick, [
    { name: 'новизна', color: '#f2b84b', values: S.novelty }, { name: 'устойчивые гены', color: '#4cc2ff', values: S.persistentGenes }, { name: 'ролей ×10', color: '#3ddc84', values: S.ecology.map((v) => v * 10) },
  ]);
  $('epochs').innerHTML = computeEpochs().map((e) => `<div><b>${e.start}–${e.end}</b> ${e.name}${e.milestones.length ? `<br><small>органы: ${e.milestones.join(', ')}</small>` : ''}</div>`).join('');
  drawPhylo();
}
worker.addEventListener('message', (e: MessageEvent<Message>) => { if (e.data.type === 'series' && !$('reports').hidden) drawStage8(); });
$('reports-btn').addEventListener('click', () => setTimeout(drawStage8, 0));

function download(name: string, text: string, mime: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
function reportMarkdown(): string {
  if (!lastSeries) return '';
  const S = lastSeries.series, i = S.tick.length - 1;
  const top = lastSeries.species.slice().sort((a, b) => b.peak - a.peak).slice(0, 20);
  return `# Отчёт прогона\n\nТик ${S.tick[i]} · особей ${S.population[i]} · видов ${S.species[i]} · Шеннон ${S.shannon[i]?.toFixed(2)}\n\n` +
    `## Эпохи\n\n${computeEpochs().map((e) => `- **${e.start}–${e.end}** ${e.name}${e.milestones.length ? ` (новые органы: ${e.milestones.join(', ')})` : ''}`).join('\n')}\n\n` +
    `## Ключевые показатели (сейчас)\n\n| показатель | значение |\n|---|---|\n` +
    ['meanCells', 'maxCells', 'meanSynapses', 'brains', 'movers', 'eyes', 'mutationRate', 'recombRate', 'recombFraction', 'infected', 'colonial', 'novelty', 'persistentGenes', 'ecology']
      .map((k) => `| ${k} | ${Number(S[k][i] ?? 0).toFixed(3)} |`).join('\n') +
    `\n\n## Роли\n\n${ROLE_NAMES.map((n, r) => `- ${n}: ${S['role' + r][i]}`).join('\n')}\n\n` +
    `## Крупнейшие виды\n\n| вид | пик | основан | вымер | роль | предок | новые черты |\n|---|---|---|---|---|---|---|\n` +
    top.map((s) => `| ${s.name} | ${s.peak} | ${s.founded} | ${s.extinct || '—'} | ${ROLE_NAMES[s.role] ?? '—'} | ${speciesById.get(s.parentId)?.name ?? '—'} | ${s.traits.join(', ')} |`).join('\n') +
    `\n\n## Журнал событий\n\n${lastEvents.map((e) => `- ${e.tick}: ${e.text}`).join('\n')}\n`;
}
$('exp-md').onclick = () => download('evolution-report.md', reportMarkdown(), 'text/markdown');
$('exp-html').onclick = () => {
  const md = reportMarkdown();
  const html = md.split('\n').map((l) => l.startsWith('# ') ? `<h1>${l.slice(2)}</h1>` : l.startsWith('## ') ? `<h2>${l.slice(3)}</h2>` : l.startsWith('- ') ? `<li>${l.slice(2).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</li>`
    : l.startsWith('|') ? (l.includes('---') ? '' : `<tr>${l.split('|').slice(1, -1).map((c) => `<td>${c.trim()}</td>`).join('')}</tr>`) : l ? `<p>${l}</p>` : '').join('\n');
  download('evolution-report.html', `<!doctype html><meta charset="utf-8"><title>Отчёт прогона</title><style>body{font-family:system-ui;background:#0e1116;color:#e6edf3;max-width:900px;margin:auto;padding:20px}td{border-bottom:1px solid #2b3440;padding:3px 8px}</style><table>${html}</table>`.replace('<table><h1>', '<h1>'), 'text/html');
};
$('exp-csv').onclick = () => {
  if (!lastSeries) return;
  const keys = Object.keys(lastSeries.series);
  const n = lastSeries.series.tick.length;
  const rows = [keys.join(',')];
  for (let i = 0; i < n; i++) rows.push(keys.map((k) => lastSeries!.series[k][i]).join(','));
  download('evolution-series.csv', rows.join('\n'), 'text/csv');
};

// genome file → paste buffer (use the "вставить геном" tool afterwards)
const gfile = document.createElement('input');
gfile.type = 'file'; gfile.accept = '.json'; gfile.id = 'genome-file'; gfile.hidden = true;
document.body.appendChild(gfile);
gfile.addEventListener('change', async () => {
  const f = gfile.files?.[0];
  if (f) send({ type: 'genome', text: await f.text() });
  gfile.value = '';
});

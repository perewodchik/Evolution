import { CELL_SPECS } from './sim/cells';
import type { Message, OrganismInfo } from './worker/protocol';
import SimWorker from './worker/sim.worker.ts?worker';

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
  if (drag && !drag.moved && e.target === canvas) {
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
function newWorld() {
  const size = Number($<HTMLSelectElement>('size').value);
  worldW = worldH = size; zoom = 0; panX = panY = 0;
  send({ type: 'init', seed: Number($<HTMLInputElement>('seed').value) || 1, width: size, height: size });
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
    <h3>Регуляторные гены</h3>
    <div class="kv">${Object.entries(reg).map(([k, v]) => `<span>${k}</span><span>${Number.isInteger(v) ? v : v.toFixed(3)}</span>`).join('')}</div>
    <h3>Гены (${genes.length})</h3>
    <div class="genes">${genes.map((g) => g.kind === 0
      ? `<div class="${g.enabled ? '' : 'off'}">#${g.hid} ${g.src < 0 ? 'любая' : CELL_SPECS[g.src].name} d${g.dMin}–${g.dMax} ${dirs[g.dir]} ${CELL_SPECS[g.type].name}${g.mirror ? ' ⇋' : ''}</div>`
      : `<div class="${g.enabled ? '' : 'off'}">#${g.hid} нейр.</div>`).join('')}</div>`;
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

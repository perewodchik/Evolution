/** Minimal canvas charts (lines, stacked areas, Muller plot). */
export interface Line { name: string; color: string; values: number[] }

const DPR = () => window.devicePixelRatio || 1;

function prep(canvas: HTMLCanvasElement) {
  const r = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(r.width * DPR())), h = Math.max(1, Math.floor(r.height * DPR()));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

export function fmtNum(v: number): string {
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (Math.abs(v) >= 1e4) return (v / 1e3).toFixed(0) + 'k';
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 1) return v.toFixed(2);
  return v.toFixed(3);
}

export function lineChart(canvas: HTMLCanvasElement, xs: number[], lines: Line[], opts: { stacked?: boolean; log?: boolean } = {}): void {
  const { ctx, w, h } = prep(canvas);
  const d = DPR();
  const padL = 44 * d, padB = 16 * d, padT = 18 * d, padR = 6 * d;
  const n = xs.length;
  if (n < 2) { ctx.fillStyle = '#8b949e'; ctx.font = `${11 * d}px sans-serif`; ctx.fillText('нет данных', padL, h / 2); return; }
  const stack: number[][] = [];
  let ymax = 0, ymin = 0;
  if (opts.stacked) {
    const acc = new Array(n).fill(0);
    for (const l of lines) { const row = l.values.map((v, i) => (acc[i] += v)); stack.push(row.slice()); }
    ymax = Math.max(...acc, 1e-9);
  } else {
    for (const l of lines) for (const v of l.values) { if (v > ymax) ymax = v; if (v < ymin) ymin = v; }
    if (ymax === ymin) ymax = ymin + 1;
  }
  const X = (i: number) => padL + ((w - padL - padR) * i) / (n - 1);
  const Y = (v: number) => h - padB - ((h - padB - padT) * (v - ymin)) / (ymax - ymin);
  // grid
  ctx.strokeStyle = '#2b3440'; ctx.lineWidth = 1; ctx.fillStyle = '#8b949e'; ctx.font = `${10 * d}px ui-monospace, monospace`;
  for (let k = 0; k <= 3; k++) {
    const v = ymin + ((ymax - ymin) * k) / 3, y = Y(v);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.fillText(fmtNum(v), 2 * d, y + 3 * d);
  }
  ctx.fillText(fmtNum(xs[0]), padL, h - 3 * d);
  const lastLbl = fmtNum(xs[n - 1]);
  ctx.fillText(lastLbl, w - padR - ctx.measureText(lastLbl).width, h - 3 * d);
  if (opts.stacked) {
    for (let li = lines.length - 1; li >= 0; li--) {
      const top = stack[li], bot = li > 0 ? stack[li - 1] : null;
      ctx.beginPath();
      for (let i = 0; i < n; i++) ctx.lineTo(X(i), Y(top[i]));
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(X(i), Y(bot ? bot[i] : 0));
      ctx.closePath(); ctx.fillStyle = lines[li].color; ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
    }
  } else {
    for (const l of lines) {
      ctx.beginPath(); ctx.strokeStyle = l.color; ctx.lineWidth = 1.5 * d;
      l.values.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
      ctx.stroke();
    }
  }
  // legend
  let lx = padL;
  ctx.font = `${10 * d}px sans-serif`;
  for (const l of lines) {
    ctx.fillStyle = l.color; ctx.fillRect(lx, 4 * d, 8 * d, 8 * d);
    ctx.fillStyle = '#e6edf3'; ctx.fillText(l.name, lx + 11 * d, 11 * d);
    lx += ctx.measureText(l.name).width + 22 * d;
  }
}

export interface MullerSpecies { id: number; parentId: number; hue: number; name: string }

/** Muller plot: band width = share of species; children placed inside/next to parents (DFS order). */
export function mullerPlot(canvas: HTMLCanvasElement, samples: { tick: number; counts: [number, number][] }[], species: Map<number, MullerSpecies>, cursor?: (tick: number) => void): void {
  const { ctx, w, h } = prep(canvas);
  if (samples.length < 2) return;
  // DFS order over the phylogeny
  const children = new Map<number, number[]>();
  const ids = new Set<number>();
  for (const s of samples) for (const [id] of s.counts) ids.add(id);
  for (const id of ids) {
    const p = species.get(id)?.parentId ?? 0;
    const pid = ids.has(p) ? p : 0;
    if (!children.has(pid)) children.set(pid, []);
    children.get(pid)!.push(id);
  }
  const order: number[] = [];
  const visit = (id: number) => { for (const c of (children.get(id) ?? []).sort((a, b) => a - b)) { order.push(c); visit(c); } };
  visit(0);
  const pos = new Map(order.map((id, i) => [id, i]));
  const n = samples.length;
  const colW = w / n;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const total = s.counts.reduce((a, [, c]) => a + c, 0) || 1;
    const sorted = s.counts.slice().sort((a, b) => (pos.get(a[0]) ?? 0) - (pos.get(b[0]) ?? 0));
    let y = 0;
    for (const [id, c] of sorted) {
      const bh = (h * c) / total;
      const sp = species.get(id);
      ctx.fillStyle = `hsl(${sp?.hue ?? 0},60%,${sp ? 52 : 30}%)`;
      ctx.fillRect(Math.floor(i * colW), y, Math.ceil(colW) + 1, bh + 0.5);
      y += bh;
    }
  }
  void cursor;
}

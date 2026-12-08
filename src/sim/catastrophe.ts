/** Catastrophes (docs/02 §2.8): by hand from the UI or on a schedule (cfg.catastropheInterval). */
import { DeathCause } from './organism';
import { Rng } from './rng';
import type { Sim } from './sim';

export type CatastropheKind = 'eclipse' | 'flash' | 'plague' | 'epidemic';
export const CATASTROPHE_KINDS: CatastropheKind[] = ['eclipse', 'flash', 'plague', 'epidemic'];
export const LIGHT_EVENT_DURATION = 3000;

export function catastrophe(sim: Sim, kind: CatastropheKind, x: number, y: number, r: number, scheduled = false): void {
  const w = sim.world, rng = sim.rngCatastrophe;
  const inArea = (o: { x: number; y: number }) => {
    let dx = Math.abs(o.x - x), dy = Math.abs(o.y - y);
    dx = Math.min(dx, w.W - dx); dy = Math.min(dy, w.H - dy);
    return dx * dx + dy * dy <= r * r;
  };
  const tag = scheduled ? ' (по расписанию)' : '';
  if (kind === 'plague') {
    let n = 0;
    for (const o of sim.alive) if (inArea(o) && rng.chance(0.5)) { sim.kill(o, DeathCause.Catastrophe); n++; }
    sim.alive = sim.alive.filter((o) => o.alive);
    sim.log('catastrophe', `Мор${tag}: погибло ${n} особей`);
  } else if (kind === 'epidemic') {
    const hosts = sim.alive.filter(inArea);
    for (let k = 0; k < 5 && hosts.length; k++) {
      const h = hosts[rng.int(hosts.length)];
      const i = w.idx(h.x + 1, h.y);
      if (w.occ[i] === -1) continue;
      w.parasiteKey[i] = (h.genome.lock ^ (1 << rng.int(32))) >>> 0; w.parasites[i] = 200; w.freeParasites++;
    }
    sim.log('catastrophe', `Эпидемия${tag}: занесены паразиты`);
  } else {
    const f = kind === 'eclipse' ? 0.1 : 3;
    w.lightEvents.push({ x: ((x % w.W) + w.W) % w.W, y: ((y % w.H) + w.H) % w.H, r, f, until: sim.tick + LIGHT_EVENT_DURATION });
    w.updateLight(sim.tick);
    sim.log('catastrophe', kind === 'eclipse' ? `Затмение${tag} (свет ×0,1 на ${LIGHT_EVENT_DURATION} тиков)` : `Вспышка${tag} (свет ×3 на ${LIGHT_EVENT_DURATION} тиков)`);
  }
}

/** Scheduled catastrophe: random kind and place from the catastrophe stream (does not shift other streams). */
export function scheduledCatastrophe(sim: Sim): void {
  const rng: Rng = sim.rngCatastrophe, w = sim.world;
  const kind = CATASTROPHE_KINDS[rng.int(CATASTROPHE_KINDS.length)];
  catastrophe(sim, kind, rng.int(w.W), rng.int(w.H), Math.round(Math.min(w.W, w.H) / 6), true);
}

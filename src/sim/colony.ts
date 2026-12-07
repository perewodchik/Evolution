/**
 * Colonies (docs/03 §3.7): attached organisms move as one rigid body and may share energy.
 * Each member stays a separate organism with its own genome and nucleus. Nothing here rewards
 * grouping: links only make joint movement and energy flow physically possible.
 */
import { CellType } from './cells';
import { LOCUS } from './genome';
import { Organism } from './organism';
import type { Sim } from './sim';

export const COLONY = {
  /** brain output thresholds */
  attachAt: 0.5,
  detachAt: 0.5,
  /** fraction of the energy difference that can flow per tick at shareRate = 1 */
  flow: 0.25,
  /** max colony size (keeps rigid-body moves tractable) */
  maxMembers: 32,
};

/** true if some cell of a is 4-adjacent to a cell of b */
export function touching(sim: Sim, a: Organism, b: Organism): boolean {
  const w = sim.world, sb = b.slot + 1;
  for (const c of a.cells) {
    const base = c.wi! * 4;
    for (let k = 0; k < 4; k++) if (w.occ[w.nb4[base + k]] === sb) return true;
  }
  return false;
}

export function link(a: Organism, b: Organism): void {
  if (!a.links.includes(b.id)) a.links.push(b.id);
  if (!b.links.includes(a.id)) b.links.push(a.id);
}

function unlink(a: Organism, b: Organism | undefined, id: number): void {
  a.links = a.links.filter((x) => x !== id);
  if (b) b.links = b.links.filter((x) => x !== a.id);
}

/**
 * Maintain links: drop dead or separated partners, honour `detach`, and form new links where an
 * adhesion cell touches another organism and the brain asks to `attach`.
 * Returns a map id → organism for the alive set (reused by movement and sharing).
 */
export function updateLinks(sim: Sim, order: Organism[]): Map<number, Organism> {
  const byId = new Map<number, Organism>();
  for (const o of order) if (o.alive) byId.set(o.id, o);
  if (!sim.cfg.colonies) return byId;
  const w = sim.world;
  for (const o of order) {
    if (!o.alive) continue;
    for (let i = o.links.length - 1; i >= 0; i--) {
      const id = o.links[i];
      const p = byId.get(id);
      if (!p || o.detachOut > COLONY.detachAt || !touching(sim, o, p)) unlink(o, p, id);
    }
    if (o.attachOut <= COLONY.attachAt) continue;
    for (const c of o.cells) {
      if (c.type !== CellType.Adhesion || c.defect) continue;
      const base = c.wi! * 4;
      for (let k = 0; k < 4; k++) {
        const v = w.occ[w.nb4[base + k]];
        if (v <= 0 || v === o.slot + 1) continue;
        const p = sim.orgs[v - 1];
        if (p && p.alive && p.detachOut <= COLONY.detachAt) link(o, p);
      }
    }
  }
  return byId;
}

/** Connected components of the link graph, members sorted by id; singletons omitted. */
export function colonies(order: Organism[], byId: Map<number, Organism>): Map<number, Organism[]> {
  const out = new Map<number, Organism[]>();
  const seen = new Set<number>();
  for (const o of order) {
    if (!o.alive || !o.links.length || seen.has(o.id)) continue;
    const comp: Organism[] = [];
    const stack = [o];
    seen.add(o.id);
    while (stack.length) {
      const x = stack.pop()!;
      comp.push(x);
      for (const id of x.links) {
        const y = byId.get(id);
        if (y && !seen.has(id)) { seen.add(id); stack.push(y); }
      }
    }
    if (comp.length < 2) continue;
    comp.sort((a, b) => a.id - b.id);
    if (comp.length > COLONY.maxMembers) {
      // too large: the extra members lose their links (the bond cannot hold the mass)
      for (const x of comp.slice(COLONY.maxMembers)) for (const id of x.links.slice()) unlink(x, byId.get(id), id);
      comp.length = COLONY.maxMembers;
    }
    for (const x of comp) out.set(x.id, comp);
  }
  return out;
}

/** Energy flows along links from richer to poorer, in proportion to the donor's shareRate gene. */
export function shareEnergy(order: Organism[], byId: Map<number, Organism>): void {
  for (const a of order) {
    if (!a.alive || !a.links.length) continue;
    const share = a.genome.reg[LOCUS.shareRate];
    if (share <= 0) continue;
    for (const id of a.links) {
      const b = byId.get(id);
      if (!b || !b.alive || b.energy >= a.energy) continue;
      const f = Math.min(Math.floor(share * COLONY.flow * (a.energy - b.energy) / 2), b.capacity - b.energy);
      if (f > 0) { a.energy -= f; b.energy += f; }
    }
  }
}

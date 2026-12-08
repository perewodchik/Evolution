/** Species, roles and lineage (docs/09-species-phylogeny.md). */
import { Genome, cloneGenome, distance } from './genome';
import { Diet, Organism } from './organism';
import { Rng } from './rng';

export const SPECIES = {
  /** genetic distance that founds a new species */
  delta: 2.5,
  /** members needed before a species is "established" (logged) */
  established: 8,
  refreshInterval: 5000,
};

export const enum Role { Plant = 0, Herbivore = 1, Predator = 2, Scavenger = 3, Decomposer = 4, Mixotroph = 5, Unknown = 6 }
export const ROLE_NAMES = ['растение', 'травоядный', 'хищник', 'падальщик', 'редуцент', 'миксотроф', '—'];
export const ROLE_COLORS = ['#3ddc84', '#a3e635', '#ff4d4d', '#b45309', '#9c6b3c', '#4cc2ff', '#8b949e'];

export function roleOf(diet: number[]): Role {
  const total = diet[0] + diet[1] + diet[2] + diet[3] + diet[4];
  if (total <= 0) return Role.Unknown;
  const light = diet[Diet.Light] / total;
  if (light > 0.8) return Role.Plant;
  if (light >= 0.2) return Role.Mixotroph;
  let best = 1;
  for (let k = 2; k <= 4; k++) if (diet[k] > diet[best]) best = k;
  return best === Diet.LivePlant ? Role.Herbivore : best === Diet.LiveAnimal ? Role.Predator : best === Diet.Meat ? Role.Scavenger : Role.Decomposer;
}

export interface Species {
  id: number;
  parentId: number;
  founded: number;
  extinct: number;
  founderId: number;
  ref: Genome;
  name: string;
  hue: number;
  count: number;
  peak: number;
  peakTick: number;
  totalBorn: number;
  established: boolean;
  deaths: number[];
  /** role counts at last census */
  roles: number[];
  role: Role;
  /** traits at foundation (computed from founder) */
  traits: string[];
  /** fertile crossings with other species: species id → recombinant births (docs/09 §9.2) */
  crosses: Record<number, number>;
}

const SYL_A = ['кса', 'ми', 'ру', 'ло', 'та', 'ве', 'зо', 'ни', 'ка', 'фе', 'да', 'го', 'лю', 'ши', 'бо', 'ре', 'ту', 'хи', 'па', 'жу'];
const SYL_B = ['лоп', 'вей', 'рин', 'дас', 'мок', 'зул', 'тен', 'гор', 'фил', 'бан', 'кит', 'сум', 'люм', 'нар', 'вол'];

export class SpeciesRegistry {
  map = new Map<number, Species>();
  nextId = 1;
  rng: Rng;

  constructor(seed: number) { this.rng = new Rng(seed, 9); }

  private name(parent?: Species): string {
    const r = this.rng;
    const first = parent && r.chance(0.6) ? parent.name.slice(0, 3).toLowerCase() : SYL_A[r.int(SYL_A.length)];
    const mid = r.chance(0.5) ? SYL_A[r.int(SYL_A.length)] : '';
    const n = first + mid + SYL_B[r.int(SYL_B.length)];
    return n.charAt(0).toUpperCase() + n.slice(1);
  }

  found(o: Organism, tick: number, parent?: Species): Species {
    const s: Species = {
      id: this.nextId++, parentId: parent?.id ?? 0, founded: tick, extinct: 0, founderId: o.id,
      ref: cloneGenome(o.genome), name: this.name(parent),
      hue: parent ? (parent.hue + 25 + this.rng.int(60)) % 360 : this.rng.int(360),
      count: 0, peak: 0, peakTick: tick, totalBorn: 0, established: false,
      deaths: [0, 0, 0, 0, 0, 0, 0], roles: [0, 0, 0, 0, 0, 0, 0], role: Role.Unknown, traits: traitsOf(o.genome), crosses: {},
    };
    this.map.set(s.id, s);
    return s;
  }

  /** Assign species for a newborn; returns the new species if one was founded. */
  assign(child: Organism, parentSpeciesId: number, tick: number): Species | null {
    const ps = this.map.get(parentSpeciesId);
    if (!ps) { const s = this.found(child, tick); this.enter(child, s, tick); return s; }
    if (distance(child.genome, ps.ref) <= SPECIES.delta) { this.enter(child, ps, tick); return null; }
    // try the parent species' own parent and live children (close relatives) before founding
    for (const s of this.map.values()) {
      if (s.extinct || s.count === 0) continue;
      if (s.id !== ps.parentId && s.parentId !== ps.id) continue;
      if (distance(child.genome, s.ref) <= SPECIES.delta) { this.enter(child, s, tick); return null; }
    }
    const s = this.found(child, tick, ps);
    this.enter(child, s, tick);
    return s;
  }

  enter(o: Organism, s: Species, tick: number): void {
    o.speciesId = s.id;
    s.count++; s.totalBorn++;
    if (s.count > s.peak) { s.peak = s.count; s.peakTick = tick; }
  }

  leave(o: Organism, cause: number, tick: number): Species | null {
    const s = this.map.get(o.speciesId);
    if (!s) return null;
    s.count--;
    s.deaths[cause]++;
    if (s.count <= 0 && !s.extinct) { s.extinct = tick; return s; }
    return null;
  }

  /** Re-centre reference genomes on a current member (docs/09 §9.2). */
  refresh(alive: Organism[]): void {
    const by = new Map<number, Organism[]>();
    for (const o of alive) {
      let l = by.get(o.speciesId);
      if (!l) { l = []; by.set(o.speciesId, l); }
      l.push(o);
    }
    for (const [id, l] of by) {
      const s = this.map.get(id);
      if (!s || l.length < 3) continue;
      l.sort((a, b) => a.id - b.id);
      // approximate medoid: among up to 8 sampled members pick the one with least total distance
      const step = Math.max(1, Math.floor(l.length / 8));
      const sample = l.filter((_, i) => i % step === 0).slice(0, 8);
      let best = sample[0], bestD = Infinity;
      for (const a of sample) {
        let d = 0;
        for (const b of sample) d += distance(a.genome, b.genome);
        if (d < bestD) { bestD = d; best = a; }
      }
      s.ref = cloneGenome(best.genome);
    }
  }

  census(alive: Organism[]): void {
    for (const s of this.map.values()) s.roles.fill(0);
    for (const o of alive) {
      const s = this.map.get(o.speciesId);
      if (s) s.roles[roleOf(o.diet)]++;
    }
    for (const s of this.map.values()) {
      if (s.count <= 0) continue;
      let best = 0;
      for (let r = 1; r < 7; r++) if (s.roles[r] > s.roles[best]) best = r;
      s.role = best as Role;
    }
  }

  /** Count a recombinant birth between two species; returns true the first time this pair crosses. */
  cross(a: number, b: number): boolean {
    const sa = this.map.get(a), sb = this.map.get(b);
    if (!sa || !sb || a === b) return false;
    sa.crosses ??= {}; sb.crosses ??= {};
    const first = !sa.crosses[b];
    sa.crosses[b] = (sa.crosses[b] ?? 0) + 1;
    sb.crosses[a] = (sb.crosses[a] ?? 0) + 1;
    return first;
  }

  living(): Species[] { return Array.from(this.map.values()).filter((s) => s.count > 0); }
}

/** Human-readable traits of a genome (docs/09 §9.5). */
export function traitsOf(g: Genome): string[] {
  const t: string[] = [];
  const grow = g.genes.filter((x) => x.kind === 0 && x.enabled);
  if (grow.some((x) => x.kind === 0 && x.mirror)) t.push('симметрия');
  if (grow.length >= 4) t.push('сложное тело');
  const syn = g.genes.filter((x) => x.kind === 2 && x.enabled).length;
  if (syn >= 3) t.push(`мозг (${syn} синапсов)`);
  if (g.reg[5] > 0.2) t.push('рекомбинация');
  if (g.reg[6] > 0.2 || g.reg[7] > 0.2) t.push('обмен генами');
  if (g.reg[20] > 0.01) t.push('пластичность');
  return t;
}

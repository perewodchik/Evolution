/** Headless run: npm run sim -- --ticks 5000 --seed 1 --size 128 */
import { defaultConfig } from '../src/sim/config';
import { Sim } from '../src/sim/sim';

const args = process.argv.slice(2);
const arg = (k: string, d: number) => { const i = args.indexOf('--' + k); return i >= 0 ? Number(args[i + 1]) : d; };
const ticks = arg('ticks', 5000), seed = arg('seed', 1), size = arg('size', 128), every = arg('every', 500);
import { CELL_SPECS } from '../src/sim/cells';
const cfg = defaultConfig({ seed, width: size, height: size });
// --set balanceKey=value  or  --set cell.mouth.upkeep=10
args.forEach((a, i) => {
  if (a !== '--set') return;
  const [k, v] = args[i + 1].split('=');
  const parts = k.split('.');
  if (parts[0] === 'cell') { const spec = CELL_SPECS.find((c) => c.name === parts[1])!; (spec as unknown as Record<string, number>)[parts[2]] = Number(v); }
  else (cfg.balance as unknown as Record<string, number>)[k] = Number(v);
});
const sim = new Sim(cfg);
const t0 = process.hrtime.bigint();
for (let t = 0; t < ticks; t++) {
  sim.step();
  if (t % every === 0 || t === ticks - 1) {
    const s = sim.stats();
    const typ = s.cellTypeCounts.map((n, i) => (n ? `${i}:${n}` : '')).filter(Boolean).join(' ');
    let het = 0, movers = 0, eaters = 0, brains = 0;
    for (const o of sim.alive) { const d = o.diet; const food = d[1] + d[2] + d[3] + d[4]; if (food > d[0]) het++; if (food > 0) eaters++; if (o.brain) brains++; if (o.cells.some((c) => c.type === 4)) movers++; }
    console.log(`t=${s.tick} het=${het} eat=${eaters} brain=${brains} movers=${movers} dead=${sim.world.sumMatter() - sim.world.nutrient.reduce((a, b) => a + b, 0)} pop=${s.population} cells=${s.cells} maxCells=${s.maxCells} births=${s.births} deaths=${s.deaths} body=${s.bodyMatter} free=${s.freeMatter} types[${typ}]`);
  }
}
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
console.log(`${ticks} ticks in ${ms.toFixed(0)} ms (${(ticks / ms * 1000).toFixed(0)} t/s); matter ok=${sim.matterNow() === sim.totalMatter}; reseeds=${sim.reseeds}`);

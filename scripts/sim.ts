/** Headless run: npm run sim -- --ticks 5000 --seed 1 --size 128 */
import { defaultConfig } from '../src/sim/config';
import { Sim } from '../src/sim/sim';

const args = process.argv.slice(2);
const arg = (k: string, d: number) => { const i = args.indexOf('--' + k); return i >= 0 ? Number(args[i + 1]) : d; };
const ticks = arg('ticks', 5000), seed = arg('seed', 1), size = arg('size', 128), every = arg('every', 500);
const sim = new Sim(defaultConfig({ seed, width: size, height: size }));
const t0 = process.hrtime.bigint();
for (let t = 0; t < ticks; t++) {
  sim.step();
  if (t % every === 0 || t === ticks - 1) {
    const s = sim.stats();
    const typ = s.cellTypeCounts.map((n, i) => (n ? `${i}:${n}` : '')).filter(Boolean).join(' ');
    console.log(`t=${s.tick} pop=${s.population} cells=${s.cells} maxCells=${s.maxCells} births=${s.births} deaths=${s.deaths} body=${s.bodyMatter} free=${s.freeMatter} types[${typ}]`);
  }
}
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
console.log(`${ticks} ticks in ${ms.toFixed(0)} ms (${(ticks / ms * 1000).toFixed(0)} t/s); matter ok=${sim.matterNow() === sim.totalMatter}; reseeds=${sim.reseeds}`);

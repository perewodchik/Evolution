/**
 * Energy accounting (docs/07 §7.1). Every energy that enters the world goes through `inject`,
 * every energy that leaves goes through `dissipate`. Transfers between stores keep totals.
 */
export const DISSIPATE_REASONS = [
  'upkeep', 'build', 'copy', 'repair', 'overflow', 'move', 'decay', 'transfer', 'brain', 'parasite', 'other',
] as const;
export type DissipateReason = (typeof DISSIPATE_REASONS)[number];

export class Ledger {
  /** energy absorbed from light (all time) */
  lightIn = 0;
  /** energy injected by seeding/interventions */
  injected = 0;
  dissipated: Record<DissipateReason, number> = Object.fromEntries(DISSIPATE_REASONS.map((r) => [r, 0])) as Record<DissipateReason, number>;
  /** per-tick counters, reset by sim each tick */
  tickLight = 0;
  tickDissipated = 0;

  light(amount: number): number { this.lightIn += amount; this.tickLight += amount; return amount; }
  inject(amount: number): number { this.injected += amount; return amount; }
  dissipate(amount: number, reason: DissipateReason): number {
    if (amount < 0) throw new Error(`negative dissipation ${amount} (${reason})`);
    this.dissipated[reason] += amount;
    this.tickDissipated += amount;
    return amount;
  }
  totalDissipated(): number {
    let s = 0;
    for (const r of DISSIPATE_REASONS) s += this.dissipated[r];
    return s;
  }
  resetTick(): void { this.tickLight = 0; this.tickDissipated = 0; }

  toJSON() { return { lightIn: this.lightIn, injected: this.injected, dissipated: { ...this.dissipated } }; }
  load(o: ReturnType<Ledger['toJSON']>): void {
    this.lightIn = o.lightIn; this.injected = o.injected; this.dissipated = { ...o.dissipated };
  }
}

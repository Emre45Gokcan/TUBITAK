// Deterministic pseudo-random numbers for the evaluation (Phase 8C). Pure.
//
// Every random choice (message phrasing, simulated latency, injected faults, rater blinding) comes
// from a generator seeded by the experiment seed plus fixed labels, so the same configuration
// always produces the same report, and adding a scenario never shifts the draws of another one.

/** FNV-1a (32-bit) over a string: a stable way to derive sub-seeds from labels. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A sub-seed for (seed, labels…), e.g. seedFor(42, "E04", "rep", 1). */
export function seedFor(seed: number, ...labels: (string | number)[]): number {
  return hash32(`${seed >>> 0}:${labels.join(":")}`);
}

export type Rng = {
  /** A float in [0, 1). */
  next(): number;
  /** An integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** One element of a non-empty list. */
  pick<T>(items: readonly T[]): T;
  /** True with probability p. */
  chance(p: number): boolean;
};

/** mulberry32: small, fast and good enough for simulation (not for security). */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => {
      if (!items.length) throw new Error("pick from an empty list");
      return items[Math.floor(next() * items.length)];
    },
    chance: (p) => p > 0 && next() < p,
  };
}

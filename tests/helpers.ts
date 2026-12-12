import { createSim } from '../src/sim/world';
import { place } from '../src/sim/world';
import { updateTransport, transportAt } from '../src/sim/belts';
import { step } from '../src/sim/engine';
import { type BuildId, type Dir, type ItemId, type Sim } from '../src/sim/types';

export function makeSim(w = 12, h = 12, seed = 12345): Sim {
  return createSim({ width: w, height: h, seed });
}

export function put(sim: Sim, build: BuildId, x: number, y: number, dir: Dir = 1) {
  const res = place(sim, build, x, y, dir);
  if (!res.entity) throw new Error(`place ${build} @${x},${y} failed: ${res.reason}`);
  return res.entity;
}

export function beltRow(sim: Sim, y: number, x0: number, x1: number, dir: Dir = 1): void {
  for (let x = x0; x <= x1; x += 1) put(sim, 'belt', x, y, dir);
}

export function tickT(sim: Sim, n: number): void {
  for (let i = 0; i < n; i += 1) step(sim);
}

export function transportTicks(sim: Sim, n: number): void {
  for (let i = 0; i < n; i += 1) updateTransport(sim);
}

/** 在整条带上找到某物品所在的格子 */
export function findItem(sim: Sim, item: ItemId): { x: number; y: number; pos: number } | null {
  for (const e of sim.entities.values()) {
    if (e.kind !== 'belt' && e.kind !== 'splitter' && e.kind !== 'ug-belt') continue;
    const hit = e.items.find((it) => it.item === item);
    if (hit) return { x: e.x, y: e.y, pos: hit.pos };
  }
  return null;
}

export function seedItem(sim: Sim, x: number, y: number, item: ItemId): boolean {
  return seedItems(sim, x, y, [item]) > 0;
}

/** 往一格塞入多个物品（队首在前、间距 0.25），返回成功数量 */
export function seedItems(sim: Sim, x: number, y: number, items: ItemId[]): number {
  const t = transportAt(sim, x, y);
  if (!t) throw new Error(`no transport at ${x},${y}`);
  let n = 0;
  for (const item of items) {
    const pos = 1 - t.items.length * 0.25;
    if (pos < 0) break;
    t.items.push({ item, pos });
    n += 1;
  }
  return n;
}

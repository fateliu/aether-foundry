/**
 * 仿真主循环：固定步长 60 TPS、子系统调度顺序、统计采样（1m / 5m 历史）。
 */

import { countTransportItems, updateTransport } from './belts';
import { updateInserters } from './inserters';
import {
  pickNextTech,
  recomputeModifiers,
  updateCrafters,
  updateLabs,
  updateMiners,
} from './machines';
import { rebuildNetworks, updatePower } from './power';
import { MAX_BUCKETS, TPS, type ItemId, type RateSample, type Sim, type StatBucket } from './types';
import { TECH_BY_ID } from './recipes';

const lastRevision = new WeakMap<Sim, number>();

function newBucket(): StatBucket {
  return { produced: new Map(), consumed: new Map(), supply: 0, demand: 0, stored: 0, research: 0 };
}

function ensureBucket(sim: Sim): void {
  if (sim.stats.buckets.length === 0) sim.stats.buckets.push(newBucket());
}

function refreshResearch(sim: Sim): void {
  const r = sim.research;
  if (r.active !== null) {
    if (!TECH_BY_ID[r.active]) {
      r.active = null;
      r.invested = 0;
    }
    return;
  }
  if (!r.auto) return;
  const next = pickNextTech(sim);
  if (next) {
    r.active = next;
    r.invested = 0;
  }
}

function finalizeBucket(sim: Sim): void {
  ensureBucket(sim);
  const last = sim.stats.buckets[sim.stats.buckets.length - 1];
  last.supply = sim.metrics.supply;
  last.demand = sim.metrics.demand;
  last.stored = sim.metrics.stored;
  sim.stats.buckets.push(newBucket());
  while (sim.stats.buckets.length > MAX_BUCKETS + 1) sim.stats.buckets.shift();
  computeRates(sim);
}

function computeRates(sim: Sim): void {
  const buckets = sim.stats.buckets;
  // 最后一个桶是"进行中"的桶，不计入速率
  const closed = buckets.length - 1;
  const collect = (window: number): Map<ItemId, RateSample> => {
    const out = new Map<ItemId, RateSample>();
    const from = Math.max(0, closed - window);
    for (let i = from; i < closed; i += 1) {
      const b = buckets[i];
      for (const [item, n] of b.produced) {
        const cur = out.get(item) ?? { produced: 0, consumed: 0 };
        cur.produced += n;
        out.set(item, cur);
      }
      for (const [item, n] of b.consumed) {
        const cur = out.get(item) ?? { produced: 0, consumed: 0 };
        cur.consumed += n;
        out.set(item, cur);
      }
    }
    // 归一化为 items / minute（每桶 1 秒）
    const span = Math.max(1, Math.min(window, closed));
    for (const [item, s] of out) out.set(item, { produced: (s.produced / span) * 60, consumed: (s.consumed / span) * 60 });
    return out;
  };
  sim.stats.rates1m = collect(60);
  sim.stats.rates5m = collect(300);
}

export function step(sim: Sim): void {
  sim.tick += 1;

  if (lastRevision.get(sim) !== sim.revision) {
    rebuildNetworks(sim);
    lastRevision.set(sim, sim.revision);
  }

  refreshResearch(sim);
  updatePower(sim);
  updateInserters(sim);
  updateMiners(sim);
  updateCrafters(sim);
  updateLabs(sim);
  updateTransport(sim);

  if (sim.tick % TPS === 0) finalizeBucket(sim);
  if (sim.tick % 30 === 0) {
    sim.metrics.itemCount = countTransportItems(sim);
    sim.metrics.entityCount = sim.entities.size;
    const red = sim.stats.rates1m.get('red-matrix');
    const blue = sim.stats.rates1m.get('blue-matrix');
    sim.metrics.spmRed = red ? red.produced : 0;
    sim.metrics.spmBlue = blue ? blue.produced : 0;
  }
}

export function stepMany(sim: Sim, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) step(sim);
}

/** 强制重算电网拓扑（建造 / 拆除后由 UI 立即触发，保证"拆掉电杆立刻重算"） */
export function forceRebuild(sim: Sim): void {
  rebuildNetworks(sim);
  lastRevision.set(sim, sim.revision);
}

/** 手动切换科技并重算修正 */
export function completeTechNow(sim: Sim, id: string): void {
  if (!TECH_BY_ID[id]) return;
  if (!sim.research.completed.includes(id)) sim.research.completed.push(id);
  sim.research.active = null;
  sim.research.invested = 0;
  recomputeModifiers(sim);
}

// ---------------------------------------------------------------------------
// 供 UI 使用的时钟（固定步长累加器）
// ---------------------------------------------------------------------------

export class SimRunner {
  readonly sim: Sim;
  speed = 1;
  paused = false;
  private acc = 0;
  /** 上一帧实际推进的 tick 数，用于渲染插值提示 */
  lastTicks = 0;

  constructor(sim: Sim) {
    this.sim = sim;
    ensureBucket(sim);
  }

  /** dt 单位：秒 */
  update(dt: number): void {
    this.lastTicks = 0;
    if (this.paused) return;
    const target = Math.min(dt, 0.1) * TPS * this.speed;
    this.acc += target;
    let ticks = Math.floor(this.acc);
    this.acc -= ticks;
    // 防止长时间掉帧后雪崩
    if (ticks > TPS * 6) ticks = TPS * 6;
    for (let i = 0; i < ticks; i += 1) step(this.sim);
    this.lastTicks = ticks;
  }

  setSpeed(s: number): void {
    this.speed = s;
  }

  togglePause(): void {
    this.paused = !this.paused;
  }
}

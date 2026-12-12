/**
 * 电网：电线杆拓扑连通图、燃煤/光伏/蓄电池调度、昼夜曲线、欠压降速。
 *
 * 采用两级结构：
 *  1) 电线杆之间按切比雪夫距离 <= POLE_LINK_RANGE 连边，并查集合并为"网络"；
 *  2) 用电/发电建筑挂到覆盖它的最近电线杆所属网络。
 */

import { BUILDING_DEFS } from './recipes';
import { wantsWork } from './machines';
import {
  buildingSize,
  BATTERY_KJ,
  BATTERY_KW,
  DAY_TICKS,
  GENERATOR_KW,
  POLE_LINK_RANGE,
  POLE_RADIUS,
  SOLAR_KW,
  type BatteryEntity,
  type Entity,
  type GeneratorEntity,
  type PowerNetwork,
  type Sim,
  type SolarEntity,
} from './types';

/** 昼夜偏移：开局处于明亮的上午 */
const DAY_OFFSET = Math.floor(DAY_TICKS * 0.3);

export function dayPhase(sim: Sim): number {
  return ((sim.tick + DAY_OFFSET) % DAY_TICKS) / DAY_TICKS;
}

/** 光伏出力系数 0..1：phase 0.5 为正午 */
export function solarFactor(phase: number): number {
  const s = Math.sin(Math.PI * phase);
  return s <= 0 ? 0 : Math.min(1, s * 1.05);
}

// ---------------------------------------------------------------------------
// 拓扑
// ---------------------------------------------------------------------------

function poleCoveres(pole: Entity, e: Entity): number {
  const size = buildingSize(e.kind);
  let best = Infinity;
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      const d = Math.max(Math.abs(pole.x - (e.x + dx)), Math.abs(pole.y - (e.y + dy)));
      if (d < best) best = d;
    }
  }
  return best;
}

class UnionFind {
  private parent: number[];

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }

  find(a: number): number {
    let r = a;
    while (this.parent[r] !== r) r = this.parent[r];
    let c = a;
    while (this.parent[c] !== c) {
      const next = this.parent[c];
      this.parent[c] = r;
      c = next;
    }
    return r;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

export function rebuildNetworks(sim: Sim): void {
  const poles: Entity[] = [];
  const powerEntities: Entity[] = [];
  for (const e of sim.entities.values()) {
    if (e.kind === 'pole') poles.push(e);
    else if (
      e.kind === 'generator' ||
      e.kind === 'solar' ||
      e.kind === 'battery' ||
      e.kind === 'miner' ||
      e.kind === 'furnace' ||
      e.kind === 'assembler' ||
      e.kind === 'lab'
    ) {
      powerEntities.push(e);
    }
  }

  const uf = new UnionFind(poles.length);
  for (let i = 0; i < poles.length; i += 1) {
    for (let j = i + 1; j < poles.length; j += 1) {
      const a = poles[i];
      const b = poles[j];
      const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      if (d <= POLE_LINK_RANGE) uf.union(i, j);
    }
  }

  const rootToNet = new Map<number, number>();
  const networks: PowerNetwork[] = [];
  for (let i = 0; i < poles.length; i += 1) {
    const root = uf.find(i);
    let netId = rootToNet.get(root);
    if (netId === undefined) {
      netId = networks.length;
      rootToNet.set(root, netId);
      networks.push({
        id: netId,
        poles: [],
        generators: [],
        solars: [],
        batteries: [],
        consumers: [],
        supply: 0,
        demand: 0,
        stored: 0,
        capacity: 0,
        satisfaction: 1,
      });
    }
    networks[netId].poles.push(poles[i].id);
    if (poles[i].kind === 'pole') (poles[i] as { net: number }).net = netId;
  }

  sim.entityNet.clear();
  for (const e of powerEntities) {
    let bestPole: Entity | null = null;
    let bestDist = Infinity;
    for (const p of poles) {
      const d = poleCoveres(p, e);
      if (d <= POLE_RADIUS && d < bestDist) {
        bestDist = d;
        bestPole = p;
      }
    }
    if (!bestPole) {
      if (e.kind === 'miner' || e.kind === 'furnace' || e.kind === 'assembler' || e.kind === 'lab') e.sat = 0;
      continue;
    }
    const netId = rootToNet.get(uf.find(poles.indexOf(bestPole)));
    if (netId === undefined) continue;
    sim.entityNet.set(e.id, netId);
    const net = networks[netId];
    switch (e.kind) {
      case 'generator':
        net.generators.push(e.id);
        break;
      case 'solar':
        net.solars.push(e.id);
        break;
      case 'battery':
        net.batteries.push(e.id);
        break;
      default:
        net.consumers.push(e.id);
        break;
    }
  }

  sim.networks = networks;
}

// ---------------------------------------------------------------------------
// 每 tick 调度
// ---------------------------------------------------------------------------

const POWER_OF_KIND: Record<string, number> = {
  miner: BUILDING_DEFS.miner.power,
  furnace: BUILDING_DEFS.furnace.power,
  assembler: BUILDING_DEFS.assembler.power,
  lab: BUILDING_DEFS.lab.power,
};

export function updatePower(sim: Sim): void {
  const phase = dayPhase(sim);
  const factor = solarFactor(phase) * sim.modifiers.solarBoost;
  const batCap = BATTERY_KJ * sim.modifiers.batteryBoost;

  let totalSupply = 0;
  let totalDemand = 0;
  let totalStored = 0;
  let totalCapacity = 0;

  for (const net of sim.networks) {
    // 1) 需求
    let demand = 0;
    for (const id of net.consumers) {
      const e = sim.entities.get(id);
      if (!e) continue;
      const nominal = POWER_OF_KIND[e.kind] ?? 0;
      if (wantsWork(e)) demand += nominal;
    }

    // 2) 光伏
    let solarOut = 0;
    for (const id of net.solars) {
      const s = sim.entities.get(id) as SolarEntity | undefined;
      if (!s || s.kind !== 'solar') continue;
      s.output = SOLAR_KW * factor;
      solarOut += s.output;
    }

    // 3) 燃料发电机
    const fueled: GeneratorEntity[] = [];
    for (const id of net.generators) {
      const g = sim.entities.get(id) as GeneratorEntity | undefined;
      if (!g || g.kind !== 'generator') continue;
      if (g.fuelEnergy > 0) fueled.push(g);
    }
    const genCap = fueled.length * GENERATOR_KW;
    const genNeeded = Math.min(genCap, Math.max(0, demand - solarOut));

    // 4) 蓄电池
    const bats: BatteryEntity[] = [];
    let stored = 0;
    let capacity = 0;
    for (const id of net.batteries) {
      const b = sim.entities.get(id) as BatteryEntity | undefined;
      if (!b || b.kind !== 'battery') continue;
      bats.push(b);
      stored += b.charge;
      capacity += batCap;
    }

    const deficit = Math.max(0, demand - solarOut - genNeeded);
    const batAvail = Math.min(deficit, bats.length * BATTERY_KW, stored * 60);
    const discharge = Math.max(0, batAvail);
    const supply = solarOut + genNeeded + discharge;
    const satisfaction = demand <= 0 ? 1 : Math.min(1, supply / demand);

    // 5) 盈余充电
    const surplus = Math.max(0, solarOut + genNeeded - demand);
    const headroom = Math.max(0, capacity - stored) * 60;
    const chargeKW = Math.min(surplus, bats.length * BATTERY_KW, headroom);

    // 6) 结算蓄电池
    if (bats.length > 0) {
      const perDis = discharge / bats.length;
      const perChg = chargeKW / bats.length;
      for (const b of bats) {
        let flow = perDis - perChg;
        let next = b.charge - flow / 60;
        if (next > batCap) {
          const over = next - batCap;
          flow += over * 60;
          next = batCap;
        }
        if (next < 0) {
          const under = -next;
          flow -= under * 60;
          next = 0;
        }
        b.charge = next;
        b.flow = flow;
      }
      stored = bats.reduce((a, b) => a + b.charge, 0);
    }

    // 7) 发电机烧煤与欠压
    if (fueled.length > 0) {
      const per = genNeeded / fueled.length;
      for (const g of fueled) {
        g.output = per;
        g.fuelEnergy = Math.max(0, g.fuelEnergy - per / 60);
      }
    }

    net.supply = supply;
    net.demand = demand;
    net.stored = stored;
    net.capacity = capacity;
    net.satisfaction = satisfaction;

    for (const id of net.consumers) {
      const e = sim.entities.get(id);
      if (!e) continue;
      if (e.kind === 'miner' || e.kind === 'furnace' || e.kind === 'assembler' || e.kind === 'lab') {
        e.sat = satisfaction;
      }
    }

    totalSupply += supply;
    totalDemand += demand;
    totalStored += stored;
    totalCapacity += capacity;
  }

  sim.metrics.supply = totalSupply;
  sim.metrics.demand = totalDemand;
  sim.metrics.satisfaction = totalDemand <= 0 ? 1 : Math.min(1, totalSupply / totalDemand);
  sim.metrics.stored = totalStored;
  sim.metrics.capacity = totalCapacity;
  sim.metrics.dayPhase = phase;
  sim.metrics.solarFactor = factor;
}

/** 某建筑是否在电网内 */
export function isPoweredEntity(sim: Sim, e: Entity): boolean {
  if (e.kind !== 'miner' && e.kind !== 'furnace' && e.kind !== 'assembler' && e.kind !== 'lab') return true;
  return sim.entityNet.has(e.id) && e.sat > 0.001;
}

/** 统计某网络覆盖情况，用于 Alt 透视热区 */
export function poleCoverage(pole: Entity, x: number, y: number): boolean {
  return Math.max(Math.abs(pole.x - x), Math.abs(pole.y - y)) <= POLE_RADIUS;
}

export function networkOf(sim: Sim, e: Entity): PowerNetwork | null {
  const id = sim.entityNet.get(e.id);
  if (id === undefined) return null;
  return sim.networks[id] ?? null;
}

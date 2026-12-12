/**
 * 确定性地图生成 + 世界根状态 + 建造/拆除 API。
 * 地形、矿脉、地面噪点全部由固定种子推导，保证同一 seed 得到完全相同的世界。
 */

import { BUILDING_DEFS } from './recipes';
import {
  bagCount,
  buildingSize,
  DAY_TICKS,
  DIR_VEC,
  makeBag,
  MAX_BUCKETS,
  rotateDir,
  UG_MAX_SPAN,
  type AssemblerEntity,
  type BatteryEntity,
  type BeltEntity,
  type BuildId,
  type ChestEntity,
  type Dir,
  type Entity,
  type FurnaceEntity,
  type GeneratorEntity,
  type InserterEntity,
  type LabEntity,
  type MinerEntity,
  type OreTile,
  type PoleEntity,
  type ResourceId,
  type Sim,
  type SolarEntity,
  type SplitterEntity,
  type Stats,
  type UgEntity,
  type Vec2,
} from './types';

export const MAP_W = 96;
export const MAP_H = 96;

// ---------------------------------------------------------------------------
// 确定性随机
// ---------------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 平滑值噪声 */
function valueNoise(seed: number, scale: number, x: number, y: number): number {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const hash = (ix: number, iy: number): number => {
    let h = (ix * 374761393 + iy * 668265263 + seed * 14426950) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * (t * t * (3 - 2 * t));
  const v00 = hash(x0, y0);
  const v10 = hash(x0 + 1, y0);
  const v01 = hash(x0, y0 + 1);
  const v11 = hash(x0 + 1, y0 + 1);
  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

// ---------------------------------------------------------------------------
// 核心矿脉（预设工厂必须严丝合缝踩在上面）
// ---------------------------------------------------------------------------

export interface OrePatch {
  type: ResourceId;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 每格储量 */
  richness: number;
}

/** 中央核心区固定矿脉，坐标确定性，供预设工厂对齐（预设 1 的采矿机严丝合缝踩在上面） */
export const CORE_PATCHES: OrePatch[] = [
  { type: 'iron', x: 2, y: 4, w: 10, h: 10, richness: 24000 },
  { type: 'copper', x: 2, y: 22, w: 10, h: 10, richness: 22000 },
  { type: 'coal', x: 2, y: 38, w: 10, h: 10, richness: 26000 },
  { type: 'stone', x: 2, y: 54, w: 10, h: 10, richness: 20000 },
];

const ORE_TYPE_CODE: Record<ResourceId, number> = { iron: 1, copper: 2, coal: 3, stone: 4 };
const CODE_ORE: ResourceId[] = ['iron', 'iron', 'copper', 'coal', 'stone'];

export function oreCodeOf(type: ResourceId): number {
  return ORE_TYPE_CODE[type];
}

export function oreTypeAt(sim: Sim, x: number, y: number): ResourceId | null {
  if (x < 0 || y < 0 || x >= sim.width || y >= sim.height) return null;
  const c = sim.oreType[y * sim.width + x];
  return c === 0 ? null : CODE_ORE[c];
}

export function patchAnchor(p: OrePatch): Vec2 {
  return { x: p.x, y: p.y };
}

/** 取某类矿脉中第 n 个区块（用于预设对齐） */
export function findPatch(type: ResourceId, n = 0): OrePatch | null {
  const list = CORE_PATCHES.filter((p) => p.type === type);
  return list[n] ?? null;
}

// ---------------------------------------------------------------------------
// 世界构造
// ---------------------------------------------------------------------------

function emptyStats(): Stats {
  return {
    buckets: [],
    bucketTick: 0,
    producedTotal: new Map(),
    consumedTotal: new Map(),
    rates1m: new Map(),
    rates5m: new Map(),
    researchPointsTotal: 0,
  };
}

function generateTerrain(sim: Sim, extraPatches: OrePatch[]): void {
  const rand = mulberry32(sim.seed);
  for (let y = 0; y < sim.height; y += 1) {
    for (let x = 0; x < sim.width; x += 1) {
      const i = y * sim.width + x;
      const n1 = valueNoise(sim.seed, 9, x, y);
      const n2 = valueNoise(sim.seed + 91, 23, x, y);
      const n3 = valueNoise(sim.seed + 4471, 3.2, x, y);
      const v = n1 * 0.45 + n2 * 0.35 + n3 * 0.2;
      // 深炭蓝工业地貌：4 档地面变体
      sim.ground[i] = v < 0.34 ? 0 : v < 0.52 ? 1 : v < 0.72 ? 2 : 3;
      sim.shade[i] = Math.max(0, Math.min(255, Math.round((v - 0.5) * 220 + 128)));
      sim.oreType[i] = 0;
      sim.oreAmount[i] = 0;
    }
  }

  const stamp = (p: OrePatch): void => {
    const rr = mulberry32((sim.seed ^ (p.x * 313 + p.y * 977)) >>> 0);
    for (let dy = 0; dy < p.h; dy += 1) {
      for (let dx = 0; dx < p.w; dx += 1) {
        const x = p.x + dx;
        const y = p.y + dy;
        if (x < 0 || y < 0 || x >= sim.width || y >= sim.height) continue;
        const cx = (p.w - 1) / 2;
        const cy = (p.h - 1) / 2;
        const nx = Math.abs(dx - cx) / (cx + 0.001);
        const ny = Math.abs(dy - cy) / (cy + 0.001);
        const edge = Math.max(nx, ny) * 0.8 + rr() * 0.26;
        if (edge > 1.02) continue;
        const i = y * sim.width + x;
        if (sim.oreType[i] !== 0) continue;
        sim.oreType[i] = ORE_TYPE_CODE[p.type];
        sim.oreAmount[i] = p.richness * (0.75 + rr() * 0.5);
      }
    }
  };

  for (const p of CORE_PATCHES) stamp(p);
  for (const p of extraPatches) stamp(p);

  // 外围程序化矿脉（不与核心区重叠）
  const types: ResourceId[] = ['iron', 'copper', 'coal', 'stone'];
  let placed = 0;
  let guard = 0;
  while (placed < 14 && guard < 400) {
    guard += 1;
    const w = 4 + Math.floor(rand() * 6);
    const h = 4 + Math.floor(rand() * 6);
    const x = 4 + Math.floor(rand() * (sim.width - 12 - w));
    const y = 4 + Math.floor(rand() * (sim.height - 12 - h));
    if (x < 34 && y > 22 && y < 88) continue;
    const overlapsCore = CORE_PATCHES.some(
      (p) => x < p.x + p.w + 3 && x + w + 3 > p.x && y < p.y + p.h + 3 && y + h + 3 > p.y,
    );
    if (overlapsCore) continue;
    stamp({ type: types[placed % types.length], x, y, w, h, richness: 12000 + rand() * 9000 });
    placed += 1;
  }
}

export interface CreateSimOptions {
  seed?: number;
  extraPatches?: OrePatch[];
  width?: number;
  height?: number;
}

export function createSim(options: CreateSimOptions = {}): Sim {
  const width = options.width ?? MAP_W;
  const height = options.height ?? MAP_H;
  const seed = options.seed ?? 20261212;
  const sim: Sim = {
    seed,
    width,
    height,
    tick: 0,
    ground: new Uint8Array(width * height),
    shade: new Uint8Array(width * height),
    oreType: new Uint8Array(width * height),
    oreAmount: new Float32Array(width * height),
    occupancy: new Int32Array(width * height).fill(-1),
    entities: new Map<number, Entity>(),
    nextId: 1,
    networks: [],
    entityNet: new Map<number, number>(),
    modifiers: {
      minerSpeed: 1,
      smeltSpeed: 1,
      assemblerSpeed: 1,
      researchSpeed: 1,
      inserterSpeed: 1,
      solarBoost: 1,
      batteryBoost: 1,
      fastBeltUnlocked: false,
      fastInserterUnlocked: false,
    },
    research: {
      points: 0,
      invested: 0,
      completed: [],
      active: null,
      auto: true,
      lastCompletedTick: 0,
      lastCompletedId: null,
    },
    stats: emptyStats(),
    metrics: {
      supply: 0,
      demand: 0,
      satisfaction: 1,
      stored: 0,
      capacity: 0,
      dayPhase: 0,
      solarFactor: 1,
      itemCount: 0,
      entityCount: 0,
      spmRed: 0,
      spmBlue: 0,
    },
    revision: 0,
  };
  generateTerrain(sim, options.extraPatches ?? []);
  void MAX_BUCKETS;
  void DAY_TICKS;
  return sim;
}

// ---------------------------------------------------------------------------
// 格子访问
// ---------------------------------------------------------------------------

export function inBounds(sim: Sim, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < sim.width && y < sim.height;
}

export function entityIdAt(sim: Sim, x: number, y: number): number {
  if (!inBounds(sim, x, y)) return -1;
  return sim.occupancy[y * sim.width + x];
}

export function entityAt(sim: Sim, x: number, y: number): Entity | null {
  const id = entityIdAt(sim, x, y);
  if (id < 0) return null;
  return sim.entities.get(id) ?? null;
}

export function entityList(sim: Sim): Entity[] {
  return [...sim.entities.values()];
}

/** 实体占地所有格子坐标 */
export function footprint(e: Entity): Vec2[] {
  const s = buildingSize(e.kind);
  const out: Vec2[] = [];
  for (let dy = 0; dy < s; dy += 1) for (let dx = 0; dx < s; dx += 1) out.push({ x: e.x + dx, y: e.y + dy });
  return out;
}

/** 多格建筑朝向面的中点格子（出料口位置） */
export function outputTile(e: Entity): Vec2 {
  const s = buildingSize(e.kind);
  const mid = Math.floor((s - 1) / 2);
  const v = DIR_VEC[e.dir];
  if (v[0] !== 0) return { x: e.dir === 1 ? e.x + s : e.x - 1, y: e.y + mid };
  return { x: e.x + mid, y: e.dir === 2 ? e.y + s : e.y - 1 };
}

// ---------------------------------------------------------------------------
// 建造
// ---------------------------------------------------------------------------

export function canPlace(sim: Sim, build: BuildId, x: number, y: number): boolean {
  const size = buildingSize(build);
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      const cx = x + dx;
      const cy = y + dy;
      if (!inBounds(sim, cx, cy)) return false;
      if (sim.occupancy[cy * sim.width + cx] >= 0) return false;
    }
  }
  return true;
}

function initEntity(sim: Sim, build: BuildId, x: number, y: number, dir: Dir): Entity {
  const id = sim.nextId;
  sim.nextId += 1;
  const base = { id, x, y, dir };
  switch (build) {
    case 'belt':
      return { ...base, kind: 'belt', tier: 1, items: [] } satisfies BeltEntity;
    case 'fast-belt':
      return { ...base, kind: 'belt', tier: 2, items: [] } satisfies BeltEntity;
    case 'ug-belt':
      return { ...base, kind: 'ug-belt', role: 'in', link: null, items: [] } satisfies UgEntity;
    case 'splitter':
      return { ...base, kind: 'splitter', items: [], filter: null, rr: 0, lastOut: null } satisfies SplitterEntity;
    case 'inserter':
      return {
        ...base,
        kind: 'inserter',
        tier: 1,
        held: null,
        state: 'idle',
        prog: 0,
        filter: null,
        autoFilter: true,
      } satisfies InserterEntity;
    case 'fast-inserter':
      return {
        ...base,
        kind: 'inserter',
        tier: 2,
        held: null,
        state: 'idle',
        prog: 0,
        filter: null,
        autoFilter: true,
      } satisfies InserterEntity;
    case 'chest':
      return { ...base, kind: 'chest', contents: makeBag(), capacity: 640 } satisfies ChestEntity;
    case 'miner':
      return { ...base, kind: 'miner', progress: 0, outBuf: makeBag(), sat: 1 } satisfies MinerEntity;
    case 'furnace':
      return {
        ...base,
        kind: 'furnace',
        recipe: null,
        autoRecipe: true,
        active: false,
        progress: 0,
        input: makeBag(),
        output: makeBag(),
        sat: 1,
        heat: 0,
      } satisfies FurnaceEntity;
    case 'assembler':
      return {
        ...base,
        kind: 'assembler',
        recipe: null,
        active: false,
        progress: 0,
        input: makeBag(),
        output: makeBag(),
        sat: 1,
      } satisfies AssemblerEntity;
    case 'lab':
      return { ...base, kind: 'lab', input: makeBag(), progress: 0, sat: 1, pulse: 0 } satisfies LabEntity;
    case 'generator':
      return { ...base, kind: 'generator', fuelEnergy: 0, output: 0 } satisfies GeneratorEntity;
    case 'solar':
      return { ...base, kind: 'solar', output: 0 } satisfies SolarEntity;
    case 'battery':
      return { ...base, kind: 'battery', charge: 0, flow: 0 } satisfies BatteryEntity;
    case 'pole':
      return { ...base, kind: 'pole', net: -1 } satisfies PoleEntity;
    default: {
      const never: never = build;
      throw new Error(`unknown build ${String(never)}`);
    }
  }
}

export interface PlaceResult {
  entity: Entity | null;
  reason?: string;
}

export function place(sim: Sim, build: BuildId, x: number, y: number, dir: Dir): PlaceResult {
  if (!BUILDING_DEFS[build]) return { entity: null, reason: '未知建筑' };
  if (!canPlace(sim, build, x, y)) return { entity: null, reason: '位置被占用' };
  const e = initEntity(sim, build, x, y, dir);
  const size = buildingSize(build);
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      sim.occupancy[(y + dy) * sim.width + (x + dx)] = e.id;
    }
  }
  sim.entities.set(e.id, e);
  if (e.kind === 'ug-belt') linkUnderground(sim, e);
  sim.revision += 1;
  return { entity: e };
}

/** 地下带自动配对：沿轴向最多 4 格寻找未配对的另一端 */
function linkUnderground(sim: Sim, e: UgEntity): void {
  const v = DIR_VEC[e.dir];
  const findAlong = (sign: number): UgEntity | null => {
    for (let k = 1; k <= UG_MAX_SPAN; k += 1) {
      const other = entityAt(sim, e.x + v[0] * k * sign, e.y + v[1] * k * sign);
      if (!other || other.kind !== 'ug-belt') continue;
      if (other.dir !== e.dir || other.link !== null) continue;
      return other;
    }
    return null;
  };
  const ahead = findAlong(1);
  if (ahead) {
    // ahead 在流向的下游 → 它是出口，新放置的是入口
    ahead.role = 'out';
    ahead.link = { x: e.x, y: e.y };
    e.role = 'in';
    e.link = { x: ahead.x, y: ahead.y };
    return;
  }
  const behind = findAlong(-1);
  if (behind) {
    // behind 位于流向的上游 → 它是入口，新放置的是出口
    behind.role = 'in';
    behind.link = { x: e.x, y: e.y };
    e.role = 'out';
    e.link = { x: behind.x, y: behind.y };
    return;
  }
  e.role = 'in';
  e.link = null;
}

/** 重建全图地下带配对（蓝图粘贴 / 批量操作后调用） */
export function relinkUndergrounds(sim: Sim): void {
  const ugs: UgEntity[] = [];
  for (const e of sim.entities.values()) {
    if (e.kind === 'ug-belt') {
      e.link = null;
      e.role = 'in';
      ugs.push(e);
    }
  }
  for (const e of ugs) {
    if (e.link) continue;
    const v = DIR_VEC[e.dir];
    const ahead = (() => {
      for (let k = 1; k <= UG_MAX_SPAN; k += 1) {
        const other = entityAt(sim, e.x + v[0] * k, e.y + v[1] * k);
        if (!other || other.kind !== 'ug-belt') continue;
        if (other.dir !== e.dir || other.link !== null) continue;
        return other;
      }
      return null;
    })();
    if (ahead) {
      e.role = 'in';
      e.link = { x: ahead.x, y: ahead.y };
      ahead.role = 'out';
      ahead.link = { x: e.x, y: e.y };
    }
  }
}

export function removeAt(sim: Sim, x: number, y: number): Entity | null {
  const e = entityAt(sim, x, y);
  if (!e) return null;
  return removeEntity(sim, e);
}

export function removeEntity(sim: Sim, e: Entity): Entity | null {
  const size = buildingSize(e.kind);
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      const i = (e.y + dy) * sim.width + (e.x + dx);
      if (i >= 0 && i < sim.occupancy.length && sim.occupancy[i] === e.id) sim.occupancy[i] = -1;
    }
  }
  if (e.kind === 'ug-belt' && e.link) {
    const partner = entityAt(sim, e.link.x, e.link.y);
    if (partner && partner.kind === 'ug-belt') {
      partner.link = null;
      partner.role = 'in';
    }
  }
  sim.entities.delete(e.id);
  sim.entityNet.delete(e.id);
  sim.revision += 1;
  return e;
}

/** 旋转已有建筑（机械臂 / 机器 / 采矿机朝向） */
export function rotateEntity(sim: Sim, e: Entity, delta: number): void {
  e.dir = rotateDir(e.dir, delta);
  if (e.kind === 'ug-belt' && e.link) {
    const partner = entityAt(sim, e.link.x, e.link.y);
    if (partner && partner.kind === 'ug-belt') {
      partner.link = null;
      partner.role = 'in';
    }
    e.link = null;
    e.role = 'in';
  }
  sim.revision += 1;
}

// ---------------------------------------------------------------------------
// 资源查询
// ---------------------------------------------------------------------------

export function oreUnder(sim: Sim, x: number, y: number): OreTile | null {
  const t = oreTypeAt(sim, x, y);
  if (!t) return null;
  return { type: t, amount: sim.oreAmount[y * sim.width + x] };
}

/** 统计地图上某类矿石总量 */
export function totalOre(sim: Sim, type: ResourceId): number {
  const code = ORE_TYPE_CODE[type];
  let total = 0;
  for (let i = 0; i < sim.oreType.length; i += 1) if (sim.oreType[i] === code) total += sim.oreAmount[i];
  return total;
}

export function countEntities(sim: Sim, kind: BuildId): number {
  let n = 0;
  for (const e of sim.entities.values()) if (e.kind === kind) n += 1;
  return n;
}

export function chestItemCount(e: ChestEntity): number {
  return bagCount(e.contents);
}

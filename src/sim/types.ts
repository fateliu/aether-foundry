/**
 * 星核产线 / Aether Foundry — 仿真内核核心类型定义。
 * 本文件与 React / Canvas 完全解耦，可在 Node 与 Vitest 下无头运行。
 */

// ---------------------------------------------------------------------------
// 基础几何
// ---------------------------------------------------------------------------

/** 朝向：0=北 1=东 2=南 3=西 */
export type Dir = 0 | 1 | 2 | 3;

export const DIR_VEC: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export const DIR_LABEL: readonly string[] = ['北', '东', '南', '西'];

export interface Vec2 {
  x: number;
  y: number;
}

export function rotateDir(d: Dir, quarterTurns: number): Dir {
  return ((((d + quarterTurns) % 4) + 4) % 4) as Dir;
}

export function oppositeDir(d: Dir): Dir {
  return rotateDir(d, 2);
}

/** 由位移求八向/四向朝向，仅接受正交位移 */
export function dirFromDelta(dx: number, dy: number): Dir | null {
  if (dx === 0 && dy === -1) return 0;
  if (dx === 1 && dy === 0) return 1;
  if (dx === 0 && dy === 1) return 2;
  if (dx === -1 && dy === 0) return 3;
  return null;
}

export function stepIn(x: number, y: number, d: Dir, n = 1): Vec2 {
  const v = DIR_VEC[d];
  return { x: x + v[0] * n, y: y + v[1] * n };
}

// ---------------------------------------------------------------------------
// 物品
// ---------------------------------------------------------------------------

export type ItemId =
  | 'iron-ore'
  | 'copper-ore'
  | 'coal'
  | 'stone'
  | 'iron-plate'
  | 'copper-plate'
  | 'steel'
  | 'stone-brick'
  | 'iron-gear'
  | 'copper-coil'
  | 'green-circuit'
  | 'motor'
  | 'red-matrix'
  | 'blue-matrix';

export type ItemClass = 'ore' | 'plate' | 'component' | 'matrix' | 'fuel';

export interface ItemDef {
  id: ItemId;
  name: string;
  short: string;
  cls: ItemClass;
  /** 主色 */
  color: string;
  /** 高光色 */
  accent: string;
}

export type ItemBag = Map<ItemId, number>;

// ---------------------------------------------------------------------------
// 矿脉
// ---------------------------------------------------------------------------

export type ResourceId = 'iron' | 'copper' | 'coal' | 'stone';

export const RESOURCE_ITEM: Record<ResourceId, ItemId> = {
  iron: 'iron-ore',
  copper: 'copper-ore',
  coal: 'coal',
  stone: 'stone',
};

export interface OreTile {
  type: ResourceId;
  amount: number;
}

// ---------------------------------------------------------------------------
// 建筑
// ---------------------------------------------------------------------------

export type BuildId =
  | 'belt'
  | 'fast-belt'
  | 'ug-belt'
  | 'splitter'
  | 'inserter'
  | 'fast-inserter'
  | 'chest'
  | 'miner'
  | 'furnace'
  | 'assembler'
  | 'lab'
  | 'generator'
  | 'solar'
  | 'battery'
  | 'pole';

export type BuildCategory = 'logistics' | 'production' | 'power';

export interface BuildingDef {
  id: BuildId;
  name: string;
  short: string;
  size: number;
  category: BuildCategory;
  /** 用电设备标称功率 kW */
  power: number;
  desc: string;
}

/** 建筑占地边长（格） */
export const BUILDING_SIZE: Record<BuildId, number> = {
  belt: 1,
  'fast-belt': 1,
  'ug-belt': 1,
  splitter: 1,
  inserter: 1,
  'fast-inserter': 1,
  chest: 1,
  miner: 2,
  furnace: 2,
  assembler: 3,
  lab: 2,
  generator: 2,
  solar: 2,
  battery: 2,
  pole: 1,
};

export function buildingSize(id: BuildId): number {
  return BUILDING_SIZE[id];
}

// ---------------------------------------------------------------------------
// 配方
// ---------------------------------------------------------------------------

export type RecipeId =
  | 'smelt-iron'
  | 'smelt-copper'
  | 'smelt-steel'
  | 'smelt-brick'
  | 'iron-gear'
  | 'copper-coil'
  | 'green-circuit'
  | 'motor'
  | 'red-matrix'
  | 'blue-matrix';

export type RecipeCategory = 'smelt' | 'craft';

export interface Ingredient {
  item: ItemId;
  count: number;
}

export interface RecipeDef {
  id: RecipeId;
  name: string;
  /** 单次作业所需 tick 数（未计科技加成） */
  time: number;
  inputs: Ingredient[];
  outputs: Ingredient[];
  category: RecipeCategory;
  /** 允许使用的机器 */
  machine: 'furnace' | 'assembler';
}

// ---------------------------------------------------------------------------
// 实体
// ---------------------------------------------------------------------------

export interface EntityBase {
  id: number;
  kind: BuildId;
  /** 占地左上角 */
  x: number;
  y: number;
  /** 建筑朝向（建筑正面 / 传送带流动方向 / 机械臂投放方向） */
  dir: Dir;
}

export interface BeltItem {
  item: ItemId;
  /** 在所在格内的连续位置，0 = 格尾（刚进入），1 = 格头（即将离开） */
  pos: number;
}

export interface BeltEntity extends EntityBase {
  kind: 'belt';
  tier: 1 | 2;
  /** 队首在数组末尾（pos 最大） */
  items: BeltItem[];
}

export interface UgEntity extends EntityBase {
  kind: 'ug-belt';
  role: 'in' | 'out';
  /** 入口记出口坐标，出口记入口坐标 */
  link: Vec2 | null;
  items: BeltItem[];
}

export interface SplitterEntity extends EntityBase {
  kind: 'splitter';
  items: BeltItem[];
  filter: ItemId | null;
  /** 轮询计数 */
  rr: number;
  /** 最近一次实际走向，用于渲染 */
  lastOut: Dir | null;
}

export interface InserterEntity extends EntityBase {
  kind: 'inserter';
  tier: 1 | 2;
  held: ItemId | null;
  state: 'idle' | 'swing' | 'return';
  /** 0..1 摆臂进度 */
  prog: number;
  filter: ItemId | null;
  /** 自动过滤：只抓目标机器当前需要的原料 */
  autoFilter: boolean;
}

export interface ChestEntity extends EntityBase {
  kind: 'chest';
  contents: ItemBag;
  capacity: number;
}

export interface MinerEntity extends EntityBase {
  kind: 'miner';
  progress: number;
  outBuf: ItemBag;
  sat: number;
}

export interface FurnaceEntity extends EntityBase {
  kind: 'furnace';
  recipe: RecipeId | null;
  autoRecipe: boolean;
  /** 是否处于作业中（原料已投入） */
  active: boolean;
  progress: number;
  input: ItemBag;
  output: ItemBag;
  sat: number;
  /** 炉芯余温 0..1，用于视觉 */
  heat: number;
}

export interface AssemblerEntity extends EntityBase {
  kind: 'assembler';
  recipe: RecipeId | null;
  active: boolean;
  progress: number;
  input: ItemBag;
  output: ItemBag;
  sat: number;
}

export interface LabEntity extends EntityBase {
  kind: 'lab';
  input: ItemBag;
  progress: number;
  sat: number;
  /** 研究脉冲动画计时 */
  pulse: number;
}

export interface GeneratorEntity extends EntityBase {
  kind: 'generator';
  /** 剩余燃料能量 kJ */
  fuelEnergy: number;
  /** 当前输出 kW */
  output: number;
}

export interface SolarEntity extends EntityBase {
  kind: 'solar';
  output: number;
}

export interface BatteryEntity extends EntityBase {
  kind: 'battery';
  /** 储能 kJ */
  charge: number;
  /** 当前充放电 kW（正=放电） */
  flow: number;
}

export interface PoleEntity extends EntityBase {
  kind: 'pole';
  net: number;
}

export type Entity =
  | BeltEntity
  | UgEntity
  | SplitterEntity
  | InserterEntity
  | ChestEntity
  | MinerEntity
  | FurnaceEntity
  | AssemblerEntity
  | LabEntity
  | GeneratorEntity
  | SolarEntity
  | BatteryEntity
  | PoleEntity;

/** 会消耗电力的实体 */
export type PoweredEntity = MinerEntity | FurnaceEntity | AssemblerEntity | LabEntity;

export function isPowered(e: Entity): e is PoweredEntity {
  return e.kind === 'miner' || e.kind === 'furnace' || e.kind === 'assembler' || e.kind === 'lab';
}

/** 具有标准输入/输出槽的生产机器 */
export type CrafterEntity = FurnaceEntity | AssemblerEntity;

export function isCrafter(e: Entity): e is CrafterEntity {
  return e.kind === 'furnace' || e.kind === 'assembler';
}

/** 传送类实体（可承载流动物品） */
export type TransportEntity = BeltEntity | UgEntity | SplitterEntity;

export function isTransport(e: Entity): e is TransportEntity {
  return e.kind === 'belt' || e.kind === 'ug-belt' || e.kind === 'splitter';
}

// ---------------------------------------------------------------------------
// 电网
// ---------------------------------------------------------------------------

export interface PowerNetwork {
  id: number;
  poles: number[];
  generators: number[];
  solars: number[];
  batteries: number[];
  consumers: number[];
  /** 当前供给 kW */
  supply: number;
  /** 当前需求 kW */
  demand: number;
  /** 储能 kJ */
  stored: number;
  /** 储能上限 kJ */
  capacity: number;
  satisfaction: number;
}

// ---------------------------------------------------------------------------
// 科技与全局修正
// ---------------------------------------------------------------------------

export interface Modifiers {
  minerSpeed: number;
  smeltSpeed: number;
  assemblerSpeed: number;
  researchSpeed: number;
  inserterSpeed: number;
  solarBoost: number;
  batteryBoost: number;
  fastBeltUnlocked: boolean;
  fastInserterUnlocked: boolean;
}

export interface TechDef {
  id: string;
  name: string;
  desc: string;
  cost: number;
  requires: string[];
  /** 图标字符（用于 HUD） */
  glyph: string;
  apply: (m: Modifiers) => void;
}

export interface ResearchState {
  /** 累计研究点 */
  points: number;
  /** 本科技已投入点数 */
  invested: number;
  completed: string[];
  active: string | null;
  auto: boolean;
  /** 最近一次完成时间（tick），用于 toast */
  lastCompletedTick: number;
  lastCompletedId: string | null;
}

// ---------------------------------------------------------------------------
// 统计
// ---------------------------------------------------------------------------

export interface StatBucket {
  produced: Map<ItemId, number>;
  consumed: Map<ItemId, number>;
  supply: number;
  demand: number;
  stored: number;
  research: number;
}

export interface RateSample {
  /** items / minute */
  produced: number;
  consumed: number;
}

export interface Stats {
  /** 每秒一个桶，最多 300 个 */
  buckets: StatBucket[];
  bucketTick: number;
  producedTotal: Map<ItemId, number>;
  consumedTotal: Map<ItemId, number>;
  /** 最近 1 分钟产出/消耗速率 */
  rates1m: Map<ItemId, RateSample>;
  rates5m: Map<ItemId, RateSample>;
  researchPointsTotal: number;
}

// ---------------------------------------------------------------------------
// 世界根状态
// ---------------------------------------------------------------------------

export interface Metrics {
  supply: number;
  demand: number;
  satisfaction: number;
  stored: number;
  capacity: number;
  dayPhase: number;
  solarFactor: number;
  itemCount: number;
  entityCount: number;
  spmRed: number;
  spmBlue: number;
}

export interface Sim {
  seed: number;
  width: number;
  height: number;
  tick: number;
  /** 地面纹理变体 0..3，逐格 */
  ground: Uint8Array;
  /** 地面明暗抖动 0..255 */
  shade: Uint8Array;
  /** 矿石类型：0 无 1 铁 2 铜 3 煤 4 石 */
  oreType: Uint8Array;
  /** 矿石储量 */
  oreAmount: Float32Array;
  /** 格子占用：实体 id，-1 表示空 */
  occupancy: Int32Array;
  entities: Map<number, Entity>;
  nextId: number;
  networks: PowerNetwork[];
  entityNet: Map<number, number>;
  modifiers: Modifiers;
  research: ResearchState;
  stats: Stats;
  metrics: Metrics;
  /** 递增的建造/拆除事件计数，供渲染层做脏检查 */
  revision: number;
}

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export const TPS = 60;
/** 一昼夜 3 分钟 = 10800 ticks */
export const DAY_TICKS = 3 * 60 * TPS;
/** 传送带物品最小间距（格） */
export const ITEM_GAP = 0.25;
/** 传送带基础速度：格/ tick（= 3 格/秒） */
export const BELT_SPEED_T1 = 0.05;
export const BELT_SPEED_T2 = 0.1;
/** 地下带最大跨越距离 */
export const UG_MAX_SPAN = 4;
/** 电线杆供电半径（切比雪夫） */
export const POLE_RADIUS = 5;
/** 电线杆互联最大距离（切比雪夫） */
export const POLE_LINK_RANGE = 7;
/** 燃煤发电机额定功率 kW */
export const GENERATOR_KW = 600;
/** 1 单位煤矿能量 kJ */
export const COAL_ENERGY = 8000;
/** 光伏峰值功率 kW */
export const SOLAR_KW = 150;
/** 蓄电池容量 kJ */
export const BATTERY_KJ = 20000;
/** 蓄电池最大充放电功率 kW */
export const BATTERY_KW = 1800;
/** 统计桶上限 */
export const MAX_BUCKETS = 300;

export function makeBag(entries?: Iterable<readonly [ItemId, number]>): ItemBag {
  return new Map<ItemId, number>(entries ?? []);
}

export function bagGet(bag: ItemBag, item: ItemId): number {
  return bag.get(item) ?? 0;
}

export function bagAdd(bag: ItemBag, item: ItemId, n: number): void {
  const next = bagGet(bag, item) + n;
  if (next <= 0) bag.delete(item);
  else bag.set(item, next);
}

export function bagCount(bag: ItemBag): number {
  let n = 0;
  for (const v of bag.values()) n += v;
  return n;
}

export function bagMaxItem(bag: ItemBag): { item: ItemId; count: number } | null {
  let best: { item: ItemId; count: number } | null = null;
  for (const [item, count] of bag) {
    if (!best || count > best.count) best = { item, count };
  }
  return best;
}

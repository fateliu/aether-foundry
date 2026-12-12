/**
 * 完整工业配方表与科技树定义。
 * 所有时间单位为 tick（60 TPS）。
 */

import type {
  BuildingDef,
  BuildId,
  ItemDef,
  ItemId,
  Modifiers,
  RecipeDef,
  RecipeId,
  TechDef,
} from './types';
import { buildingSize, TPS } from './types';

export { buildingSize };

// ---------------------------------------------------------------------------
// 物品表
// ---------------------------------------------------------------------------

export const ITEM_DEFS: Record<ItemId, ItemDef> = {
  'iron-ore': { id: 'iron-ore', name: '铁矿石', short: 'Fe矿', cls: 'ore', color: '#8fa4b8', accent: '#d3e2ee' },
  'copper-ore': { id: 'copper-ore', name: '铜矿石', short: 'Cu矿', cls: 'ore', color: '#c07a45', accent: '#f0b077' },
  coal: { id: 'coal', name: '煤矿', short: '煤', cls: 'fuel', color: '#2a2f3a', accent: '#5f6b7d' },
  stone: { id: 'stone', name: '石矿', short: '石', cls: 'ore', color: '#8b8b7e', accent: '#c8c8b6' },
  'iron-plate': { id: 'iron-plate', name: '铁板', short: '铁板', cls: 'plate', color: '#a8b8c8', accent: '#eef6ff' },
  'copper-plate': { id: 'copper-plate', name: '铜板', short: '铜板', cls: 'plate', color: '#cf8a4e', accent: '#ffd2a0' },
  steel: { id: 'steel', name: '钢材', short: '钢', cls: 'plate', color: '#7f8ea0', accent: '#cddcec' },
  'stone-brick': { id: 'stone-brick', name: '石砖', short: '砖', cls: 'plate', color: '#9a9184', accent: '#ded5c3' },
  'iron-gear': { id: 'iron-gear', name: '铁齿轮', short: '齿轮', cls: 'component', color: '#9aa9ba', accent: '#e8f2ff' },
  'copper-coil': { id: 'copper-coil', name: '铜线圈', short: '线圈', cls: 'component', color: '#d98a4a', accent: '#ffc98c' },
  'green-circuit': {
    id: 'green-circuit',
    name: '绿电路板',
    short: '绿板',
    cls: 'component',
    color: '#2f9d6a',
    accent: '#7bf0b4',
  },
  motor: { id: 'motor', name: '马达组件', short: '马达', cls: 'component', color: '#5f7c96', accent: '#a9d4f5' },
  'red-matrix': { id: 'red-matrix', name: '红矩阵', short: '红瓶', cls: 'matrix', color: '#e0364f', accent: '#ff9aa8' },
  'blue-matrix': { id: 'blue-matrix', name: '蓝矩阵', short: '蓝瓶', cls: 'matrix', color: '#2f7fe0', accent: '#8fc4ff' },
};

export const ITEM_IDS: ItemId[] = Object.keys(ITEM_DEFS) as ItemId[];

export const ORE_ITEMS: ItemId[] = ['iron-ore', 'copper-ore', 'coal', 'stone'];

// ---------------------------------------------------------------------------
// 建筑表
// ---------------------------------------------------------------------------

export const BUILDING_DEFS: Record<BuildId, BuildingDef> = {
  belt: {
    id: 'belt',
    name: '基础传送带',
    short: '传送带',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '连续流动的物品输送，自动拐弯与背压排队。',
  },
  'fast-belt': {
    id: 'fast-belt',
    name: '高速传送带',
    short: '高速带',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '双倍流速的传送带，需要科技解锁。',
  },
  'ug-belt': {
    id: 'ug-belt',
    name: '地下传送带',
    short: '地下带',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '两次放置配对入口与出口，跨越最多 4 格。',
  },
  splitter: {
    id: 'splitter',
    name: '智能分流器',
    short: '分流器',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '输入轮询均分到前/左/右三个输出口，可设过滤。',
  },
  inserter: {
    id: 'inserter',
    name: '机械臂',
    short: '机械臂',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '从后方抓取，旋转摆臂放到前方目标。',
  },
  'fast-inserter': {
    id: 'fast-inserter',
    name: '高速机械臂',
    short: '高速臂',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '摆臂速度翻倍的机械臂，需要科技解锁。',
  },
  chest: {
    id: 'chest',
    name: '缓冲箱',
    short: '箱子',
    size: 1,
    category: 'logistics',
    power: 0,
    desc: '大容量暂存，作为产线与物流的缓冲区。',
  },
  miner: {
    id: 'miner',
    name: '电动采矿机',
    short: '采矿机',
    size: 2,
    category: 'production',
    power: 60,
    desc: '开采 2×2 范围内的矿脉，从正面出料口输出。',
  },
  furnace: {
    id: 'furnace',
    name: '电弧熔炉',
    short: '熔炉',
    size: 2,
    category: 'production',
    power: 90,
    desc: '按输入原料自动匹配冶炼配方。',
  },
  assembler: {
    id: 'assembler',
    name: '组装机',
    short: '组装机',
    size: 3,
    category: 'production',
    power: 75,
    desc: '可切换配方，带内部机械臂与进度环。',
  },
  lab: {
    id: 'lab',
    name: '矩阵研究站',
    short: '研究站',
    size: 2,
    category: 'production',
    power: 60,
    desc: '消耗红/蓝矩阵推进科技研究。',
  },
  generator: {
    id: 'generator',
    name: '燃煤发电机',
    short: '燃煤机',
    size: 2,
    category: 'power',
    power: 0,
    desc: '燃烧煤矿发电，可用传送带 + 机械臂自动供煤。',
  },
  solar: {
    id: 'solar',
    name: '太阳能板',
    short: '光伏',
    size: 2,
    category: 'power',
    power: 0,
    desc: '随昼夜光照曲线波动的清洁电力。',
  },
  battery: {
    id: 'battery',
    name: '蓄电池',
    short: '电池',
    size: 2,
    category: 'power',
    power: 0,
    desc: '盈余充电、夜间放电，机身带电量刻度。',
  },
  pole: {
    id: 'pole',
    name: '高压电线杆',
    short: '电杆',
    size: 1,
    category: 'power',
    power: 0,
    desc: '覆盖周围 5 格的供电网络，自动拉出垂坠电缆。',
  },
};

export const BUILD_IDS: BuildId[] = Object.keys(BUILDING_DEFS) as BuildId[];

// ---------------------------------------------------------------------------
// 配方表
// ---------------------------------------------------------------------------

const SEC = TPS;

export const RECIPE_DEFS: Record<RecipeId, RecipeDef> = {
  'smelt-iron': {
    id: 'smelt-iron',
    name: '铁板',
    time: 1.6 * SEC,
    inputs: [{ item: 'iron-ore', count: 1 }],
    outputs: [{ item: 'iron-plate', count: 1 }],
    category: 'smelt',
    machine: 'furnace',
  },
  'smelt-copper': {
    id: 'smelt-copper',
    name: '铜板',
    time: 1.6 * SEC,
    inputs: [{ item: 'copper-ore', count: 1 }],
    outputs: [{ item: 'copper-plate', count: 1 }],
    category: 'smelt',
    machine: 'furnace',
  },
  'smelt-steel': {
    id: 'smelt-steel',
    name: '钢材',
    time: 4.8 * SEC,
    inputs: [{ item: 'iron-plate', count: 2 }],
    outputs: [{ item: 'steel', count: 1 }],
    category: 'smelt',
    machine: 'furnace',
  },
  'smelt-brick': {
    id: 'smelt-brick',
    name: '石砖',
    time: 2.4 * SEC,
    inputs: [{ item: 'stone', count: 2 }],
    outputs: [{ item: 'stone-brick', count: 1 }],
    category: 'smelt',
    machine: 'furnace',
  },
  'iron-gear': {
    id: 'iron-gear',
    name: '铁齿轮',
    time: 0.7 * SEC,
    inputs: [{ item: 'iron-plate', count: 2 }],
    outputs: [{ item: 'iron-gear', count: 1 }],
    category: 'craft',
    machine: 'assembler',
  },
  'copper-coil': {
    id: 'copper-coil',
    name: '铜线圈',
    time: 0.7 * SEC,
    inputs: [{ item: 'copper-plate', count: 1 }],
    outputs: [{ item: 'copper-coil', count: 2 }],
    category: 'craft',
    machine: 'assembler',
  },
  'green-circuit': {
    id: 'green-circuit',
    name: '绿电路板',
    time: 1.2 * SEC,
    inputs: [
      { item: 'iron-plate', count: 1 },
      { item: 'copper-coil', count: 3 },
    ],
    outputs: [{ item: 'green-circuit', count: 1 }],
    category: 'craft',
    machine: 'assembler',
  },
  motor: {
    id: 'motor',
    name: '马达组件',
    time: 2 * SEC,
    inputs: [
      { item: 'steel', count: 1 },
      { item: 'iron-gear', count: 2 },
    ],
    outputs: [{ item: 'motor', count: 1 }],
    category: 'craft',
    machine: 'assembler',
  },
  'red-matrix': {
    id: 'red-matrix',
    name: '红矩阵',
    time: 2.2 * SEC,
    inputs: [
      { item: 'iron-plate', count: 1 },
      { item: 'iron-gear', count: 1 },
    ],
    outputs: [{ item: 'red-matrix', count: 1 }],
    category: 'craft',
    machine: 'assembler',
  },
  'blue-matrix': {
    id: 'blue-matrix',
    name: '蓝矩阵',
    time: 3 * SEC,
    inputs: [
      { item: 'green-circuit', count: 1 },
      { item: 'motor', count: 1 },
    ],
    outputs: [{ item: 'blue-matrix', count: 1 }],
    category: 'craft',
    machine: 'assembler',
  },
};

export const RECIPE_IDS: RecipeId[] = Object.keys(RECIPE_DEFS) as RecipeId[];

export function recipeForMachine(machine: 'furnace' | 'assembler'): RecipeId[] {
  return RECIPE_IDS.filter((id) => RECIPE_DEFS[id].machine === machine);
}

/** 熔炉按输入原料自动匹配配方（顺序即优先级） */
export const FURNACE_AUTO_ORDER: RecipeId[] = [
  'smelt-iron',
  'smelt-copper',
  'smelt-steel',
  'smelt-brick',
];

// ---------------------------------------------------------------------------
// 科技树
// ---------------------------------------------------------------------------

export const TECH_DEFS: TechDef[] = [
  {
    id: 'mining-speed',
    name: '采矿提速',
    desc: '采矿机产出速率 +30%',
    cost: 60,
    requires: [],
    glyph: 'M',
    apply: (m: Modifiers) => {
      m.minerSpeed *= 1.3;
    },
  },
  {
    id: 'smelting-speed',
    name: '冶炼增效',
    desc: '熔炉冶炼速率 +25%',
    cost: 120,
    requires: ['mining-speed'],
    glyph: 'F',
    apply: (m: Modifiers) => {
      m.smeltSpeed *= 1.25;
    },
  },
  {
    id: 'fast-belt',
    name: '高速传送带',
    desc: '解锁高速传送带（2× 流速）',
    cost: 180,
    requires: ['mining-speed'],
    glyph: 'B',
    apply: (m: Modifiers) => {
      m.fastBeltUnlocked = true;
    },
  },
  {
    id: 'fast-inserter',
    name: '高速机械臂',
    desc: '解锁高速机械臂并提升所有机械臂 20% 速度',
    cost: 240,
    requires: ['fast-belt'],
    glyph: 'I',
    apply: (m: Modifiers) => {
      m.fastInserterUnlocked = true;
      m.inserterSpeed *= 1.2;
    },
  },
  {
    id: 'assembler-speed',
    name: '组装流水优化',
    desc: '组装机作业速率 +25%',
    cost: 320,
    requires: ['smelting-speed'],
    glyph: 'A',
    apply: (m: Modifiers) => {
      m.assemblerSpeed *= 1.25;
    },
  },
  {
    id: 'solar-boost',
    name: '光伏增效',
    desc: '太阳能板峰值功率 +40%',
    cost: 400,
    requires: ['fast-belt'],
    glyph: 'S',
    apply: (m: Modifiers) => {
      m.solarBoost *= 1.4;
    },
  },
  {
    id: 'research-speed',
    name: '矩阵解析算法',
    desc: '研究站研究速率 +35%',
    cost: 520,
    requires: ['assembler-speed'],
    glyph: 'R',
    apply: (m: Modifiers) => {
      m.researchSpeed *= 1.35;
    },
  },
  {
    id: 'battery-bank',
    name: '储能扩容',
    desc: '蓄电池容量 +60%',
    cost: 640,
    requires: ['solar-boost'],
    glyph: 'E',
    apply: (m: Modifiers) => {
      m.batteryBoost *= 1.6;
    },
  },
  {
    id: 'logistics-2',
    name: '物流矩阵精炼',
    desc: '研究效率额外 +15%',
    cost: 800,
    requires: ['research-speed'],
    glyph: 'L',
    apply: (m: Modifiers) => {
      m.researchSpeed *= 1.15;
    },
  },
  {
    id: 'aether-core',
    name: '星核共振',
    desc: '全厂机械速率 +15%，采矿与冶炼 +15%',
    cost: 1200,
    requires: ['logistics-2', 'battery-bank'],
    glyph: '★',
    apply: (m: Modifiers) => {
      m.minerSpeed *= 1.15;
      m.smeltSpeed *= 1.15;
      m.assemblerSpeed *= 1.15;
    },
  },
];

export const TECH_BY_ID: Record<string, TechDef> = Object.fromEntries(
  TECH_DEFS.map((t) => [t.id, t]),
) as Record<string, TechDef>;

export function defaultModifiers(): Modifiers {
  return {
    minerSpeed: 1,
    smeltSpeed: 1,
    assemblerSpeed: 1,
    researchSpeed: 1,
    inserterSpeed: 1,
    solarBoost: 1,
    batteryBoost: 1,
    fastBeltUnlocked: false,
    fastInserterUnlocked: false,
  };
}

/** 每个矩阵瓶子的研究点价值 */
export const MATRIX_POINTS: Partial<Record<ItemId, number>> = {
  'red-matrix': 8,
  'blue-matrix': 12,
};

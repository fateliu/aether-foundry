/**
 * 生产机器：采矿机、电弧熔炉、组装机、矩阵研究站、缓冲箱、发电机的燃料入口。
 * 同时提供统一的"物品进/出"接口，供机械臂与蓝图系统调用。
 */

import { RECIPE_DEFS, FURNACE_AUTO_ORDER, MATRIX_POINTS, TECH_BY_ID, defaultModifiers } from './recipes';
import {
  bagAdd,
  bagGet,
  buildingSize,
  isCrafter,
  oppositeDir,
  TPS,
  type AssemblerEntity,
  type ChestEntity,
  type CrafterEntity,
  type Entity,
  type FurnaceEntity,
  type GeneratorEntity,
  type ItemId,
  type LabEntity,
  type MinerEntity,
  type RecipeDef,
  type RecipeId,
  type Sim,
} from './types';
import { COAL_ENERGY, DIR_VEC } from './types';
import { entityAt, inBounds, outputTile } from './world';
import { insertIntoTransport, isTransportEntity } from './belts';

export const INPUT_CAP_PER_ITEM = 16;
export const INPUT_TOTAL_CAP = 40;
export const OUTPUT_CAP = 40;
export const MINER_BUFFER_CAP = 16;
export const LAB_CAP_PER_ITEM = 12;

// ---------------------------------------------------------------------------
// 配方判定
// ---------------------------------------------------------------------------

export function recipeOf(e: CrafterEntity): RecipeDef | null {
  return e.recipe ? RECIPE_DEFS[e.recipe] : null;
}

function hasAllInputs(e: CrafterEntity, r: RecipeDef): boolean {
  return r.inputs.every((ing) => bagGet(e.input, ing.item) >= ing.count);
}

function outputRoom(e: CrafterEntity, r: RecipeDef): boolean {
  let total = 0;
  for (const v of e.output.values()) total += v;
  if (total >= OUTPUT_CAP) return false;
  return r.outputs.every((out) => bagGet(e.output, out.item) < OUTPUT_CAP);
}

/** 熔炉在自动模式下根据原料选择配方 */
function autoFurnaceRecipe(f: FurnaceEntity): RecipeId | null {
  for (const id of FURNACE_AUTO_ORDER) {
    const r = RECIPE_DEFS[id];
    if (r.inputs.every((ing) => bagGet(f.input, ing.item) >= 1)) return id;
  }
  return null;
}

function ensureRecipe(f: FurnaceEntity): void {
  if (f.autoRecipe) {
    const auto = autoFurnaceRecipe(f);
    if (auto && f.recipe !== auto && !f.active) {
      f.recipe = auto;
    }
    return;
  }
  if (!f.recipe) f.recipe = null;
}

/** 机器是否需要电力（用于电网需求计算） */
export function wantsWork(e: Entity): boolean {
  switch (e.kind) {
    case 'miner': {
      if (bagTotal(e.outBuf) >= MINER_BUFFER_CAP) return false;
      return true;
    }
    case 'furnace':
    case 'assembler': {
      const r = recipeOf(e);
      if (!r) return false;
      if (e.active) return true;
      return hasAllInputs(e, r) && outputRoom(e, r);
    }
    case 'lab':
      return !!e.input.get('red-matrix') && !!e.input.get('blue-matrix');
    default:
      return false;
  }
}

function bagTotal(bag: Map<ItemId, number>): number {
  let n = 0;
  for (const v of bag.values()) n += v;
  return n;
}

// ---------------------------------------------------------------------------
// 物品进 / 出 接口
// ---------------------------------------------------------------------------

/** 该实体能否接收某物品（返回可接收数量，0 表示不能） */
export function acceptCapacity(e: Entity, item: ItemId): number {
  switch (e.kind) {
    case 'chest': {
      const total = bagTotal(e.contents);
      return Math.max(0, e.capacity - total);
    }
    case 'furnace':
    case 'assembler': {
      const r = recipeOf(e);
      if (!r) {
        if (e.kind === 'furnace' && e.autoRecipe) {
          // 自动模式：接受能被某个冶炼配方消费的原料
          const ok = FURNACE_AUTO_ORDER.some((id) => RECIPE_DEFS[id].inputs.some((x) => x.item === item));
          if (!ok) return 0;
          const total = bagTotal(e.input);
          if (total >= INPUT_TOTAL_CAP) return 0;
          return Math.min(INPUT_CAP_PER_ITEM - bagGet(e.input, item), INPUT_TOTAL_CAP - total);
        }
        return 0;
      }
      if (!r.inputs.some((x) => x.item === item)) return 0;
      const total = bagTotal(e.input);
      if (total >= INPUT_TOTAL_CAP) return 0;
      const activeNeed = e.active ? r.inputs.find((x) => x.item === item)?.count ?? 0 : 0;
      const cap = INPUT_CAP_PER_ITEM - activeNeed - bagGet(e.input, item);
      return Math.max(0, Math.min(cap, INPUT_TOTAL_CAP - total));
    }
    case 'lab': {
      if (item !== 'red-matrix' && item !== 'blue-matrix') return 0;
      return Math.max(0, LAB_CAP_PER_ITEM - bagGet(e.input, item));
    }
    case 'generator': {
      if (item !== 'coal') return 0;
      return Math.max(0, Math.floor((COAL_ENERGY * 5 - e.fuelEnergy) / COAL_ENERGY));
    }
    case 'belt':
    case 'splitter':
      return e.items.length < 4 ? 1 : 0;
    case 'ug-belt':
      return e.role === 'out' ? 0 : e.items.length < 4 ? 1 : 0;
    case 'miner':
      return Math.max(0, MINER_BUFFER_CAP - bagTotal(e.outBuf));
    default:
      return 0;
  }
}

export function canAcceptItem(e: Entity, item: ItemId): boolean {
  return acceptCapacity(e, item) > 0;
}

/** 放入物品 */
export function insertItem(sim: Sim, e: Entity, item: ItemId): boolean {
  switch (e.kind) {
    case 'chest':
      if (bagTotal(e.contents) >= e.capacity) return false;
      bagAdd(e.contents, item, 1);
      return true;
    case 'furnace':
    case 'assembler':
      if (acceptCapacity(e, item) <= 0) return false;
      bagAdd(e.input, item, 1);
      return true;
    case 'lab':
      if (acceptCapacity(e, item) <= 0) return false;
      bagAdd(e.input, item, 1);
      return true;
    case 'generator':
      if (item !== 'coal') return false;
      if (e.fuelEnergy + COAL_ENERGY > COAL_ENERGY * 5) return false;
      e.fuelEnergy += COAL_ENERGY;
      return true;
    default:
      return insertIntoTransport(sim, e.x, e.y, item);
  }
}

/** 从实体取走一个产出（机械臂 / HUD 用） */
export function takeOutputItem(e: Entity, filter: ((item: ItemId) => boolean) | null): ItemId | null {
  switch (e.kind) {
    case 'chest': {
      for (const [item, count] of e.contents) {
        if (count <= 0) continue;
        if (filter && !filter(item)) continue;
        bagAdd(e.contents, item, -1);
        return item;
      }
      return null;
    }
    case 'furnace':
    case 'assembler': {
      const r = recipeOf(e);
      const order: ItemId[] = r ? r.outputs.map((o) => o.item) : [];
      for (const item of order) {
        if (bagGet(e.output, item) <= 0) continue;
        if (filter && !filter(item)) continue;
        bagAdd(e.output, item, -1);
        return item;
      }
      for (const [item, count] of e.output) {
        if (count <= 0) continue;
        if (filter && !filter(item)) continue;
        bagAdd(e.output, item, -1);
        return item;
      }
      return null;
    }
    case 'miner': {
      for (const [item, count] of e.outBuf) {
        if (count <= 0) continue;
        if (filter && !filter(item)) continue;
        bagAdd(e.outBuf, item, -1);
        return item;
      }
      return null;
    }
    default:
      return null;
  }
}

/** 目标机器"当前需要"的物品集合，用于机械臂自动过滤 */
export function neededItems(e: Entity): ItemId[] {
  switch (e.kind) {
    case 'furnace':
    case 'assembler': {
      const r = recipeOf(e);
      if (r) return r.inputs.map((i) => i.item);
      if (e.kind === 'furnace' && e.autoRecipe) {
        const set = new Set<ItemId>();
        for (const id of FURNACE_AUTO_ORDER) for (const ing of RECIPE_DEFS[id].inputs) set.add(ing.item);
        return [...set];
      }
      return [];
    }
    case 'lab':
      return ['red-matrix', 'blue-matrix'];
    case 'generator':
      return ['coal'];
    case 'chest':
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// 配方切换
// ---------------------------------------------------------------------------

export function setRecipe(sim: Sim, e: Entity, recipe: RecipeId | null): void {
  if (e.kind !== 'assembler' && e.kind !== 'furnace') return;
  if (recipe) {
    const def = RECIPE_DEFS[recipe];
    if (!def) return;
    if (def.machine !== e.kind) return;
  }
  if (e.kind === 'furnace') {
    e.autoRecipe = recipe === null;
    if (recipe === null) {
      e.recipe = null;
      e.active = false;
      e.progress = 0;
      const keep = new Set<ItemId>();
      for (const id of FURNACE_AUTO_ORDER) for (const ing of RECIPE_DEFS[id].inputs) keep.add(ing.item);
      refundInputs(e, keep);
      return;
    }
  }
  if (e.recipe === recipe) return;
  e.active = false;
  e.progress = 0;
  e.recipe = recipe;
  const keep = new Set<ItemId>();
  if (recipe) for (const ing of RECIPE_DEFS[recipe].inputs) keep.add(ing.item);
  refundInputs(e, keep);
  void sim;
}

/** 把不再需要的输入原料退回产出槽，避免凭空消失 */
function refundInputs(e: CrafterEntity, keep: Set<ItemId>): void {
  for (const [item, count] of [...e.input]) {
    if (keep.has(item)) continue;
    if (count > 0) bagAdd(e.output, item, count);
    e.input.delete(item);
  }
}

// ---------------------------------------------------------------------------
// 采矿机
// ---------------------------------------------------------------------------

function bestOreUnder(sim: Sim, m: MinerEntity): { index: number; type: 1 | 2 | 3 | 4 } | null {
  const size = buildingSize(m.kind);
  let best: { index: number; type: 1 | 2 | 3 | 4; amount: number } | null = null;
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      const x = m.x + dx;
      const y = m.y + dy;
      if (!inBounds(sim, x, y)) continue;
      const i = y * sim.width + x;
      const t = sim.oreType[i];
      const amount = sim.oreAmount[i];
      if (t === 0 || amount <= 0) continue;
      if (!best || amount > best.amount) best = { index: i, type: t as 1 | 2 | 3 | 4, amount };
    }
  }
  return best;
}

const ORE_BY_CODE: Record<number, ItemId> = {
  1: 'iron-ore',
  2: 'copper-ore',
  3: 'coal',
  4: 'stone',
};

export function updateMiners(sim: Sim): void {
  for (const e of sim.entities.values()) {
    if (e.kind !== 'miner') continue;
    const ore = bestOreUnder(sim, e);
    if (ore && e.sat > 0 && bagTotal(e.outBuf) < MINER_BUFFER_CAP) {
      e.progress += e.sat * sim.modifiers.minerSpeed;
      if (e.progress >= TPS) {
        e.progress -= TPS;
        sim.oreAmount[ore.index] = Math.max(0, sim.oreAmount[ore.index] - 1);
        bagAdd(e.outBuf, ORE_BY_CODE[ore.type], 1);
      }
    } else if (e.progress > 0) {
      e.progress = Math.max(0, e.progress - 0.5);
    }
    ejectMinerOutput(sim, e);
  }
}

/** 采矿机自动把缓冲里的产物推入正前方格（传送带/箱子） */
function ejectMinerOutput(sim: Sim, m: MinerEntity): void {
  if (bagTotal(m.outBuf) === 0) return;
  const t = outputTile(m);
  for (const [item, count] of m.outBuf) {
    if (count <= 0) continue;
    let moved = 0;
    for (let k = 0; k < Math.min(count, 3); k += 1) {
      if (pushToTile(sim, t.x, t.y, item)) moved += 1;
      else break;
    }
    if (moved > 0) bagAdd(m.outBuf, item, -moved);
  }
}

function pushToTile(sim: Sim, x: number, y: number, item: ItemId): boolean {
  if (!inBounds(sim, x, y)) return false;
  const target = entityAt(sim, x, y);
  if (!target) return false;
  if (isTransportEntity(target)) return insertIntoTransport(sim, x, y, item);
  if (target.kind === 'chest') return insertItem(sim, target, item);
  if (target.kind === 'furnace' || target.kind === 'assembler') return insertItem(sim, target, item);
  return false;
}

// ---------------------------------------------------------------------------
// 熔炉 / 组装机
// ---------------------------------------------------------------------------

export function updateCrafters(sim: Sim): void {
  for (const e of sim.entities.values()) {
    if (!isCrafter(e)) continue;
    if (e.kind === 'furnace') ensureRecipe(e);
    const r = recipeOf(e);
    if (!r) {
      if (e.progress > 0) e.progress = Math.max(0, e.progress - 1);
      e.active = false;
      if (e.kind === 'furnace') e.heat = Math.max(0, e.heat - 0.02);
      continue;
    }
    if (!e.active) {
      if (hasAllInputs(e, r) && outputRoom(e, r) && e.sat > 0) {
        for (const ing of r.inputs) bagAdd(e.input, ing.item, -ing.count);
        e.active = true;
        e.progress = 0;
      } else {
        if (e.kind === 'furnace') e.heat = Math.max(0, e.heat - 0.02);
        continue;
      }
    }
    const speedMod = e.kind === 'furnace' ? sim.modifiers.smeltSpeed : sim.modifiers.assemblerSpeed;
    e.progress += e.sat * speedMod;
    if (e.kind === 'furnace') e.heat = Math.min(1, e.heat + 0.05 * e.sat);
    if (e.progress >= r.time) {
      e.progress = 0;
      e.active = false;
      for (const out of r.outputs) {
        bagAdd(e.output, out.item, out.count);
        sim.stats.producedTotal.set(out.item, (sim.stats.producedTotal.get(out.item) ?? 0) + out.count);
        bumpProduced(sim, out.item, out.count);
      }
      for (const ing of r.inputs) {
        sim.stats.consumedTotal.set(ing.item, (sim.stats.consumedTotal.get(ing.item) ?? 0) + ing.count);
        bumpConsumed(sim, ing.item, ing.count);
      }
    }
  }
}

function bumpProduced(sim: Sim, item: ItemId, n: number): void {
  const b = currentBucket(sim);
  b.produced.set(item, (b.produced.get(item) ?? 0) + n);
}

function bumpConsumed(sim: Sim, item: ItemId, n: number): void {
  const b = currentBucket(sim);
  b.consumed.set(item, (b.consumed.get(item) ?? 0) + n);
}

// 统计桶由 engine 管理，这里通过 sim.stats.buckets 最后一个桶写入
function currentBucket(sim: Sim) {
  const buckets = sim.stats.buckets;
  if (buckets.length === 0) {
    buckets.push({ produced: new Map(), consumed: new Map(), supply: 0, demand: 0, stored: 0, research: 0 });
  }
  return buckets[buckets.length - 1];
}

// ---------------------------------------------------------------------------
// 矩阵研究站
// ---------------------------------------------------------------------------

export function updateLabs(sim: Sim): void {
  for (const e of sim.entities.values()) {
    if (e.kind !== 'lab') continue;
    const hasRed = bagGet(e.input, 'red-matrix') > 0;
    const hasBlue = bagGet(e.input, 'blue-matrix') > 0;
    const researchActive = sim.research.active !== null;
    if (e.pulse > 0) e.pulse = Math.max(0, e.pulse - 0.02);
    if (!hasRed || !hasBlue || !researchActive) {
      e.progress = Math.max(0, e.progress - 1);
      continue;
    }
    if (e.sat <= 0) continue;
    e.progress += e.sat * sim.modifiers.researchSpeed;
    if (e.progress >= TPS * 2) {
      e.progress = 0;
      bagAdd(e.input, 'red-matrix', -1);
      bagAdd(e.input, 'blue-matrix', -1);
      const pts = (MATRIX_POINTS['red-matrix'] ?? 0) + (MATRIX_POINTS['blue-matrix'] ?? 0);
      addResearchPoints(sim, pts);
      e.pulse = 1;
      sim.stats.researchPointsTotal += pts;
      currentBucket(sim).research += pts;
      sim.stats.consumedTotal.set('red-matrix', (sim.stats.consumedTotal.get('red-matrix') ?? 0) + 1);
      sim.stats.consumedTotal.set('blue-matrix', (sim.stats.consumedTotal.get('blue-matrix') ?? 0) + 1);
      bumpConsumed(sim, 'red-matrix', 1);
      bumpConsumed(sim, 'blue-matrix', 1);
    }
  }
}

/** 加研究点，推进当前科技 */
export function addResearchPoints(sim: Sim, pts: number): void {
  sim.research.points += pts;
  sim.research.invested += pts;
  if (!sim.research.active) return;
  const tech = TECH_BY_ID[sim.research.active];
  if (!tech) return;
  if (sim.research.invested >= tech.cost) {
    sim.research.completed.push(tech.id);
    sim.research.invested = 0;
    sim.research.lastCompletedId = tech.id;
    sim.research.lastCompletedTick = sim.tick;
    sim.research.active = null;
  }
}

/** 尝试开始下一个可研究的科技 */
export function pickNextTech(sim: Sim): string | null {
  const completed = new Set(sim.research.completed);
  for (const tech of Object.values(TECH_BY_ID)) {
    if (completed.has(tech.id)) continue;
    if (!tech.requires.every((r) => completed.has(r))) continue;
    return tech.id;
  }
  return null;
}

/** 从零重算全局修正（科技完成后调用） */
export function recomputeModifiers(sim: Sim): void {
  const mods = defaultModifiers();
  for (const id of sim.research.completed) {
    const tech = TECH_BY_ID[id];
    if (tech) tech.apply(mods);
  }
  sim.modifiers = mods;
}

// ---------------------------------------------------------------------------
// 其它
// ---------------------------------------------------------------------------

export function chestFreeSpace(c: ChestEntity): number {
  return Math.max(0, c.capacity - bagTotal(c.contents));
}

export function generatorFuelSlots(g: GeneratorEntity): number {
  return Math.floor((COAL_ENERGY * 5 - g.fuelEnergy) / COAL_ENERGY);
}

export function inserterFacingSource(e: Entity): { x: number; y: number } {
  const v = DIR_VEC[oppositeDir(e.dir)];
  return { x: e.x + v[0], y: e.y + v[1] };
}

export function inserterFacingTarget(e: Entity): { x: number; y: number } {
  const v = DIR_VEC[e.dir];
  return { x: e.x + v[0], y: e.y + v[1] };
}

export function bagSnapshot(bag: Map<ItemId, number>): { item: ItemId; count: number }[] {
  return [...bag.entries()].map(([item, count]) => ({ item, count }));
}

export function labMatrixTotals(e: LabEntity): { red: number; blue: number } {
  return { red: bagGet(e.input, 'red-matrix'), blue: bagGet(e.input, 'blue-matrix') };
}

export function assemblerProgress(e: AssemblerEntity): number {
  const r = recipeOf(e);
  if (!r) return 0;
  return Math.min(1, e.progress / r.time);
}

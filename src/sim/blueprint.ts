/**
 * 蓝图系统：区域提取、90° 旋转（含建筑朝向与相对坐标的正确旋转）、
 * 合法性检查、批量粘贴、JSON 序列化 / 反序列化。
 */

import { BUILDING_DEFS, RECIPE_DEFS } from './recipes';
import { setRecipe } from './machines';
import {
  buildingSize,
  rotateDir,
  type BuildId,
  type Dir,
  type Entity,
  type ItemId,
  type RecipeId,
  type Sim,
} from './types';
import { canPlace, entityAt, place, relinkUndergrounds } from './world';

export interface BlueprintItem {
  build: BuildId;
  dx: number;
  dy: number;
  dir: Dir;
  recipe?: RecipeId | null;
  filter?: ItemId | null;
}

export interface Blueprint {
  name: string;
  w: number;
  h: number;
  items: BlueprintItem[];
}

export function emptyBlueprint(name = '空白蓝图'): Blueprint {
  return { name, w: 0, h: 0, items: [] };
}

function buildOfEntity(e: Entity): BuildId {
  if (e.kind === 'belt') return e.tier === 2 ? 'fast-belt' : 'belt';
  if (e.kind === 'inserter') return e.tier === 2 ? 'fast-inserter' : 'inserter';
  return e.kind;
}

/** 从矩形区域（含端点）提取蓝图 */
export function extractBlueprint(sim: Sim, x0: number, y0: number, x1: number, y1: number, name = '自定义蓝图'): Blueprint {
  const minX = Math.min(x0, x1);
  const minY = Math.min(y0, y1);
  const maxX = Math.max(x0, x1);
  const maxY = Math.max(y0, y1);
  const items: BlueprintItem[] = [];
  const seen = new Set<number>();
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const e = entityAt(sim, x, y);
      if (!e || seen.has(e.id)) continue;
      const size = buildingSize(e.kind);
      // 只收录完全落在框内的建筑
      if (e.x < minX || e.y < minY || e.x + size - 1 > maxX || e.y + size - 1 > maxY) continue;
      seen.add(e.id);
      const item: BlueprintItem = {
        build: buildOfEntity(e),
        dx: e.x - minX,
        dy: e.y - minY,
        dir: e.dir,
      };
      if (e.kind === 'assembler' || e.kind === 'furnace') {
        item.recipe = e.recipe;
      }
      if (e.kind === 'splitter' && e.filter) item.filter = e.filter;
      items.push(item);
    }
  }
  return { name, w: maxX - minX + 1, h: maxY - minY + 1, items };
}

/** 顺时针旋转 90° * turns */
export function rotateBlueprint(bp: Blueprint, turns: number): Blueprint {
  let cur = bp;
  const t = ((turns % 4) + 4) % 4;
  for (let i = 0; i < t; i += 1) cur = rotateOnce(cur);
  return cur;
}

function rotateOnce(bp: Blueprint): Blueprint {
  const items: BlueprintItem[] = bp.items.map((it) => {
    const size = buildingSize(it.build);
    return {
      ...it,
      dx: bp.h - size - it.dy,
      dy: it.dx,
      dir: rotateDir(it.dir, 1),
    };
  });
  return { name: bp.name, w: bp.h, h: bp.w, items };
}

export interface ValidateResult {
  ok: boolean;
  blockers: { x: number; y: number }[];
}

export function validateBlueprint(sim: Sim, bp: Blueprint, ox: number, oy: number): ValidateResult {
  const blockers: { x: number; y: number }[] = [];
  for (const it of bp.items) {
    const x = ox + it.dx;
    const y = oy + it.dy;
    if (!canPlace(sim, it.build, x, y)) blockers.push({ x, y });
  }
  return { ok: blockers.length === 0, blockers };
}

export interface PasteResult {
  placed: number;
  failed: number;
}

export function pasteBlueprint(sim: Sim, bp: Blueprint, ox: number, oy: number): PasteResult {
  let placed = 0;
  let failed = 0;
  // 先放非地下带，再按朝向放地下带，最后统一重新配对
  const ordered = [...bp.items].sort((a, b) => {
    const ua = a.build === 'ug-belt' ? 1 : 0;
    const ub = b.build === 'ug-belt' ? 1 : 0;
    return ua - ub;
  });
  const created: Entity[] = [];
  for (const it of ordered) {
    const x = ox + it.dx;
    const y = oy + it.dy;
    if (!canPlace(sim, it.build, x, y)) {
      failed += 1;
      continue;
    }
    const res = place(sim, it.build, x, y, it.dir);
    if (!res.entity) {
      failed += 1;
      continue;
    }
    placed += 1;
    created.push(res.entity);
    if (it.filter !== undefined && res.entity.kind === 'splitter') res.entity.filter = it.filter;
    if (it.recipe !== undefined) {
      const def = it.recipe ? RECIPE_DEFS[it.recipe] : null;
      if (it.recipe === null || def) setRecipe(sim, res.entity, it.recipe);
    }
  }
  relinkUndergrounds(sim);
  sim.revision += 1;
  return { placed, failed };
}

// ---------------------------------------------------------------------------
// 序列化
// ---------------------------------------------------------------------------

interface SerializedBlueprint {
  v: 1;
  name: string;
  w: number;
  h: number;
  items: { b: BuildId; x: number; y: number; d: number; r?: RecipeId | null; f?: ItemId | null }[];
}

export function serializeBlueprint(bp: Blueprint): string {
  const data: SerializedBlueprint = {
    v: 1,
    name: bp.name,
    w: bp.w,
    h: bp.h,
    items: bp.items.map((it) => ({
      b: it.build,
      x: it.dx,
      y: it.dy,
      d: it.dir,
      ...(it.recipe !== undefined ? { r: it.recipe } : {}),
      ...(it.filter !== undefined ? { f: it.filter } : {}),
    })),
  };
  return JSON.stringify(data);
}

export function deserializeBlueprint(json: string): Blueprint | null {
  try {
    const data = JSON.parse(json) as SerializedBlueprint;
    if (!data || data.v !== 1 || !Array.isArray(data.items)) return null;
    const items: BlueprintItem[] = [];
    for (const it of data.items) {
      if (!BUILDING_DEFS[it.b]) continue;
      const dir = (((Math.round(it.d) % 4) + 4) % 4) as Dir;
      items.push({
        build: it.b,
        dx: Math.round(it.x),
        dy: Math.round(it.y),
        dir,
        ...(it.r !== undefined ? { recipe: it.r } : {}),
        ...(it.f !== undefined ? { filter: it.f } : {}),
      });
    }
    return { name: data.name || '导入蓝图', w: data.w, h: data.h, items };
  } catch {
    return null;
  }
}

/** 统计蓝图内建筑数量 */
export function blueprintCost(bp: Blueprint): Map<BuildId, number> {
  const m = new Map<BuildId, number>();
  for (const it of bp.items) m.set(it.build, (m.get(it.build) ?? 0) + 1);
  return m;
}

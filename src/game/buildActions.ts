/**
 * 建造相关的纯函数：单格建造、L 形拖拽路径、建造虚影计算。
 * 与 React 解耦，便于单独测试与复用。
 */

import { canPlace, entityAt, place } from '../sim/world';
import { rotateBlueprint, validateBlueprint, type Blueprint } from '../sim/blueprint';
import { BUILDING_DEFS } from '../sim/recipes';
import { dirFromDelta, rotateDir, type BuildId, type Dir, type Sim } from '../sim/types';
import { type BuildGhost, type RenderOptions } from '../render/renderer';

export type Tool = 'select' | 'build' | 'remove' | 'bpSelect' | 'bpPaste';

/** 可拖拽连铺的 1×1 物流建筑 */
export const DRAGGABLE: ReadonlySet<BuildId> = new Set<BuildId>(['belt', 'fast-belt', 'ug-belt', 'splitter']);

export interface TileDir {
  x: number;
  y: number;
  dir: Dir;
}

/** 放置单个建筑；同格已有传送带时只调整朝向 */
export function doBuild(sim: Sim, build: BuildId, x: number, y: number, dir: Dir): boolean {
  const existing = entityAt(sim, x, y);
  if (existing) {
    if (existing.kind === 'belt' && (build === 'belt' || build === 'fast-belt')) {
      existing.dir = dir;
      sim.revision += 1;
      return true;
    }
    return false;
  }
  const res = place(sim, build, x, y, dir);
  if (!res.entity) return false;
  if (res.entity.kind === 'ug-belt') res.entity.dir = dir;
  return true;
}

/**
 * 两点之间的 L 形铺设路径（先走较长的一轴），
 * 每格的朝向指向下一格，最后一格沿用上一格方向 —— 这样拐弯处会自动收口。
 */
export function computeBeltPath(a: { x: number; y: number }, b: { x: number; y: number }): TileDir[] {
  const pts: { x: number; y: number }[] = [];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const sx = Math.sign(dx);
    for (let x = a.x; x !== b.x; x += sx) pts.push({ x, y: a.y });
    const sy = Math.sign(dy);
    for (let y = a.y; y !== b.y; y += sy) pts.push({ x: b.x, y });
  } else {
    const sy = Math.sign(dy);
    for (let y = a.y; y !== b.y; y += sy) pts.push({ x: a.x, y });
    const sx = Math.sign(dx);
    for (let x = a.x; x !== b.x; x += sx) pts.push({ x, y: b.y });
  }
  pts.push({ x: b.x, y: b.y });
  const uniq = pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y);
  const out: TileDir[] = [];
  for (let i = 0; i < uniq.length; i += 1) {
    const cur = uniq[i];
    const prev = uniq[i - 1];
    const next = uniq[i + 1];
    let dir: Dir | null = null;
    if (next) dir = dirFromDelta(next.x - cur.x, next.y - cur.y);
    else if (prev) dir = dirFromDelta(cur.x - prev.x, cur.y - prev.y);
    out.push({ x: cur.x, y: cur.y, dir: dir ?? 1 });
  }
  return out;
}

export interface GhostState {
  tool: Tool;
  buildId: BuildId | null;
  dir: Dir;
  bpIndex: number;
  bpRot: number;
  blueprints: Blueprint[];
}

export interface GhostResult {
  ghosts: BuildGhost[];
  blueprint: RenderOptions['blueprint'];
  dragPath: TileDir[];
}

/** 计算鼠标处的建造虚影 / 蓝图虚影 / 框选范围 */
export function computeGhost(
  sim: Sim,
  st: GhostState,
  hover: { x: number; y: number } | null,
  bpRect: { start: { x: number; y: number } | null; end: { x: number; y: number } | null },
): GhostResult {
  const out: GhostResult = { ghosts: [], blueprint: null, dragPath: [] };
  if (!hover) return out;
  if (st.tool === 'build' && st.buildId) {
    out.ghosts.push({
      build: st.buildId,
      x: hover.x,
      y: hover.y,
      dir: st.dir,
      valid: canPlace(sim, st.buildId, hover.x, hover.y),
    });
  } else if (st.tool === 'bpPaste') {
    const base = st.blueprints[st.bpIndex];
    if (base) {
      const bp = rotateBlueprint(base, st.bpRot);
      const v = validateBlueprint(sim, bp, hover.x, hover.y);
      const blockers = new Set<number>();
      for (const b of v.blockers) blockers.add((b.y + 1000) * 4096 + (b.x + 1000));
      out.blueprint = { bp, ox: hover.x, oy: hover.y, blockers };
    }
  } else if (st.tool === 'bpSelect' && bpRect.start && bpRect.end) {
    const x0 = Math.min(bpRect.start.x, bpRect.end.x);
    const y0 = Math.min(bpRect.start.y, bpRect.end.y);
    const x1 = Math.max(bpRect.start.x, bpRect.end.x);
    const y1 = Math.max(bpRect.start.y, bpRect.end.y);
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.dragPath.push({ x, y, dir: 1 });
  }
  return out;
}

/** 下一朝向（顺时针） */
export function nextDir(d: Dir): Dir {
  return rotateDir(d, 1);
}

export { BUILDING_DEFS };

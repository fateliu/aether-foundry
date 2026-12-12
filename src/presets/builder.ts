/**
 * 预设工厂构造助手：把"带插入器 / 传送带 / 竖井"这类重复布局抽象成可读的语义操作，
 * 并记录所有放置失败，便于测试断言"坐标、朝向、电网覆盖、矿脉位置严丝合缝"。
 */

import { setRecipe } from '../sim/machines';
import { RECIPE_DEFS } from '../sim/recipes';
import { place, removeAt, entityAt, canPlace, type OrePatch } from '../sim/world';
import { rebuildNetworks } from '../sim/power';
import { COAL_ENERGY } from '../sim/types';
import {
  bagAdd,
  buildingSize,
  type BuildId,
  type Dir,
  type Entity,
  type ItemId,
  type RecipeId,
  type Sim,
} from '../sim/types';

export interface BuilderIssue {
  kind: 'place' | 'route' | 'power';
  message: string;
  x: number;
  y: number;
}

export class FactoryBuilder {
  readonly sim: Sim;
  readonly issues: BuilderIssue[] = [];

  constructor(sim: Sim) {
    this.sim = sim;
  }

  /** 放置建筑；失败时记录问题 */
  put(kind: BuildId, x: number, y: number, dir: Dir = 1): Entity | null {
    const existing = entityAt(this.sim, x, y);
    if (existing) {
      // 重复放置同向同类视为幂等成功
      if (existing.kind === kind && existing.dir === dir) return existing;
      this.issues.push({ kind: 'place', message: `${kind} 与 ${existing.kind} 冲突`, x, y });
      return null;
    }
    const res = place(this.sim, kind, x, y, dir);
    if (!res.entity) {
      this.issues.push({ kind: 'place', message: res.reason ?? '未知原因', x, y });
      return null;
    }
    return res.entity;
  }

  /** 强制放置：先清空该格（仅用于本助手自己铺过的竖井格） */
  forcePut(kind: BuildId, x: number, y: number, dir: Dir = 1): Entity | null {
    removeAt(this.sim, x, y);
    return this.put(kind, x, y, dir);
  }

  belt(x: number, y: number, dir: Dir): Entity | null {
    return this.put('belt', x, y, dir);
  }

  /** 水平带：x0..x1（含），dir 1=东 3=西 */
  beltRow(y: number, x0: number, x1: number, dir: Dir): void {
    const a = Math.min(x0, x1);
    const b = Math.max(x0, x1);
    for (let x = a; x <= b; x += 1) this.belt(x, y, dir);
  }

  /** 竖直带：y0..y1（含） */
  beltCol(x: number, y0: number, y1: number, dir: Dir): void {
    const a = Math.min(y0, y1);
    const b = Math.max(y0, y1);
    for (let y = a; y <= b; y += 1) this.belt(x, y, dir);
  }

  ins(x: number, y: number, dir: Dir, tier: 1 | 2 = 1): Entity | null {
    return this.put(tier === 2 ? 'fast-inserter' : 'inserter', x, y, dir);
  }

  machine(kind: 'furnace' | 'assembler' | 'miner' | 'lab', x: number, y: number, dir: Dir, recipe?: RecipeId): Entity | null {
    const e = this.put(kind, x, y, dir);
    if (e && recipe) setRecipe(this.sim, e, recipe);
    return e;
  }

  chest(x: number, y: number, items?: Partial<Record<ItemId, number>>): Entity | null {
    const e = this.put('chest', x, y, 1);
    if (e && items && e.kind === 'chest') {
      for (const [item, n] of Object.entries(items)) {
        if (n && n > 0) bagAdd(e.contents, item as ItemId, n);
      }
    }
    return e;
  }

  /** 给发电机预装燃料 */
  fuel(x: number, y: number, coals = 4): void {
    const e = entityAt(this.sim, x, y);
    if (e && e.kind === 'generator') e.fuelEnergy = Math.min(COAL_ENERGY * 5, e.fuelEnergy + COAL_ENERGY * coals);
  }

  // -------------------------------------------------------------------------
  // 竖井（跨线自动使用地下传送带）
  // -------------------------------------------------------------------------

  /**
   * 竖直铺带：从 (x, y0) 走到 (x, y1)，遇到占用格自动改用地下传送带跨越，
   * 最后在 (x, y1) 放一个朝东的拐角格。
   * step: 1 = 向南, -1 = 向北
   */
  verticalRun(x: number, y0: number, y1: number, step: 1 | -1, endDir: Dir = 1): boolean {
    const vdir: Dir = step === 1 ? 2 : 0;
    let y = y0;
    if (!this.put('belt', x, y, vdir)) return false;
    for (let guard = 0; guard < 200; guard += 1) {
      const nextY = y + step;
      if (step === 1 ? nextY >= y1 : nextY <= y1) break;
      const occ = entityAt(this.sim, x, nextY);
      if (!occ) {
        y = nextY;
        this.put('belt', x, y, vdir);
        continue;
      }
      // 需要跨越：当前格做入口，下一处空格做出口
      let exitY: number | null = null;
      for (let k = 2; k <= 4; k += 1) {
        const cand = y + step * k;
        const t = entityAt(this.sim, x, cand);
        if (!t && (step === 1 ? cand < y1 : cand > y1)) {
          exitY = cand;
          break;
        }
      }
      if (exitY === null) {
        this.issues.push({ kind: 'route', message: '竖井无法跨越障碍', x, y: nextY });
        return false;
      }
      this.forcePut('ug-belt', x, y, vdir);
      this.put('ug-belt', x, exitY, vdir);
      y = exitY;
    }
    return this.put('belt', x, y1, endDir) !== null;
  }

  /** 在竖井某行放分流器，向左（东）引出，竖井继续向下 */
  tap(x: number, y: number): void {
    this.forcePut('splitter', x, y, 2);
  }

  /** 从竖井拐入水平带：竖井终点朝东 */
  cornerEast(x: number, y: number): void {
    this.forcePut('belt', x, y, 1);
  }

  // -------------------------------------------------------------------------
  // 自检
  // -------------------------------------------------------------------------

  /** 电力自动覆盖：按 6 格栅格布电杆，再对未被覆盖的用电建筑做补点 */
  autoPower(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    isOnPatch: (x: number, y: number) => boolean,
  ): void {
    const stepSize = 6;
    for (let y = y0; y <= y1; y += stepSize) {
      for (let x = x0; x <= x1; x += stepSize) {
        if (isOnPatch(x, y)) continue;
        if (canPlace(this.sim, 'pole', x, y)) this.put('pole', x, y, 1);
      }
    }
    rebuildNetworks(this.sim);
    // 补点：所有未被覆盖的用电建筑
    for (const e of [...this.sim.entities.values()]) {
      if (e.kind !== 'miner' && e.kind !== 'furnace' && e.kind !== 'assembler' && e.kind !== 'lab') continue;
      if (this.sim.entityNet.has(e.id)) continue;
      const spots: [number, number][] = [];
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) spots.push([e.x + dx, e.y + dy]);
      }
      spots.sort((a, b) => Math.abs(a[0] - e.x) + Math.abs(a[1] - e.y) - (Math.abs(b[0] - e.x) + Math.abs(b[1] - e.y)));
      let fixed = false;
      for (const [px, py] of spots) {
        if (!canPlace(this.sim, 'pole', px, py)) continue;
        this.put('pole', px, py, 1);
        rebuildNetworks(this.sim);
        if (this.sim.entityNet.has(e.id)) {
          fixed = true;
          break;
        }
      }
      if (!fixed) this.issues.push({ kind: 'power', message: `${e.kind} 无法接入电网`, x: e.x, y: e.y });
    }
    // 把"有负荷但没有发电"的孤岛网络接回主网
    this.connectNetworks();
  }

  /** 在指定点附近找最近的空格立一根电杆 */
  private placeNearestFreePole(x: number, y: number): boolean {
    for (let r = 0; r <= 3; r += 1) {
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const px = x + dx;
          const py = y + dy;
          if (!canPlace(this.sim, 'pole', px, py)) continue;
          this.put('pole', px, py, 1);
          return true;
        }
      }
    }
    return false;
  }

  /** 连通性修补：沿直线补杆，把所有孤岛网络并入有发电机的网络 */
  connectNetworks(): void {
    for (let iter = 0; iter < 16; iter += 1) {
      rebuildNetworks(this.sim);
      const nets = this.sim.networks;
      const powered = nets.filter((n) => n.generators.length + n.solars.length > 0);
      if (powered.length === 0) return;
      const orphans = nets.filter((n) => n.generators.length + n.solars.length === 0 && n.consumers.length > 0);
      if (orphans.length === 0) return;
      let progressed = false;
      for (const orphan of orphans) {
        const poleA = this.sim.entities.get(orphan.poles[0]);
        if (!poleA) continue;
        let best: Entity | null = null;
        let bestDist = Infinity;
        for (const n of powered) {
          for (const pid of n.poles) {
            const p = this.sim.entities.get(pid);
            if (!p) continue;
            const d = Math.max(Math.abs(p.x - poleA.x), Math.abs(p.y - poleA.y)) + n.poles.length * 0.01;
            if (d < bestDist) {
              bestDist = d;
              best = p;
            }
          }
        }
        if (!best) continue;
        const steps = Math.max(2, Math.ceil(bestDist / 5));
        for (let k = 1; k < steps; k += 1) {
          const x = Math.round(poleA.x + ((best.x - poleA.x) * k) / steps);
          const y = Math.round(poleA.y + ((best.y - poleA.y) * k) / steps);
          this.placeNearestFreePole(x, y);
        }
        progressed = true;
      }
      if (!progressed) break;
    }
    rebuildNetworks(this.sim);
  }

  /** 用矿脉区块内的确定性位置生成采矿机 */
  minerAt(x: number, y: number, dir: Dir = 1): Entity | null {
    return this.machine('miner', x, y, dir);
  }

  patchOrigin(p: OrePatch): [number, number] {
    return [p.x, p.y];
  }

  recipeOf(id: RecipeId) {
    return RECIPE_DEFS[id];
  }

  entitySize(kind: BuildId): number {
    return buildingSize(kind);
  }
}

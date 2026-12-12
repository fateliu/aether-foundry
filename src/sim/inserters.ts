/**
 * 机械臂：完整状态机（待机 → 摆臂 → 放置 → 回位），
 * 支持过滤与"只抓目标机器当前配方所需原料"的自动过滤。
 */

import { extractFromTransport, insertIntoTransport, isTransportEntity } from './belts';
import { takeOutputItem, insertItem, neededItems, acceptCapacity } from './machines';
import {
  oppositeDir,
  type Entity,
  type InserterEntity,
  type ItemId,
  type Sim,
  type TransportEntity,
} from './types';
import { entityAt, inBounds } from './world';
import { DIR_VEC } from './types';

/** 单程摆臂基础时长（tick） */
export const SWING_TICKS = 24;

export function inserterSpeedRotationsPerTick(e: InserterEntity, sim: Sim): number {
  const base = 1 / SWING_TICKS;
  return base * (e.tier === 2 ? 1.9 : 1) * sim.modifiers.inserterSpeed;
}

export function inserterSourcePos(e: InserterEntity): { x: number; y: number } {
  const v = DIR_VEC[oppositeDir(e.dir)];
  return { x: e.x + v[0], y: e.y + v[1] };
}

export function inserterTargetPos(e: InserterEntity): { x: number; y: number } {
  const v = DIR_VEC[e.dir];
  return { x: e.x + v[0], y: e.y + v[1] };
}

function targetAccepts(sim: Sim, e: InserterEntity, item: ItemId): boolean {
  const t = inserterTargetPos(e);
  if (!inBounds(sim, t.x, t.y)) return false;
  const target = entityAt(sim, t.x, t.y);
  if (!target) return false;
  if (isTransportEntity(target)) {
    if (target.kind === 'ug-belt' && target.role === 'out') return false;
    return target.items.length < 4 && (target.items.length === 0 || target.items[target.items.length - 1].pos >= 0.25);
  }
  return acceptCapacity(target, item) > 0;
}

/** 采集允许抓取的物品集合 */
function allowedItems(sim: Sim, e: InserterEntity): ((item: ItemId) => boolean) | null {
  const t = inserterTargetPos(e);
  const target = inBounds(sim, t.x, t.y) ? entityAt(sim, t.x, t.y) : null;
  const passes = (item: ItemId): boolean => {
    if (e.filter && item !== e.filter) return false;
    return targetAccepts(sim, e, item);
  };
  if (e.filter) return passes;
  if (e.autoFilter && target && !isTransportEntity(target)) {
    const need = neededItems(target);
    if (need.length > 0) {
      const set = new Set<ItemId>(need);
      return (item: ItemId) => set.has(item) && passes(item);
    }
  }
  return passes;
}

function tryGrab(sim: Sim, e: InserterEntity): ItemId | null {
  const s = inserterSourcePos(e);
  if (!inBounds(sim, s.x, s.y)) return null;
  const source = entityAt(sim, s.x, s.y);
  if (!source) return null;
  const filter = allowedItems(sim, e);
  if (isTransportEntity(source)) {
    return extractFromTransport(sim, s.x, s.y, filter);
  }
  if (source.kind === 'chest' || source.kind === 'furnace' || source.kind === 'assembler' || source.kind === 'miner') {
    return takeOutputItem(source, filter);
  }
  return null;
}

function tryDeposit(sim: Sim, e: InserterEntity, item: ItemId): boolean {
  const t = inserterTargetPos(e);
  if (!inBounds(sim, t.x, t.y)) return false;
  const target = entityAt(sim, t.x, t.y);
  if (!target) return false;
  if (isTransportEntity(target)) {
    if (target.kind === 'ug-belt' && target.role === 'out') return false;
    return insertIntoTransport(sim, t.x, t.y, item);
  }
  return insertItem(sim, target, item);
}

export function updateInserters(sim: Sim): void {
  for (const e of sim.entities.values()) {
    if (e.kind !== 'inserter') continue;
    const rate = inserterSpeedRotationsPerTick(e, sim);
    switch (e.state) {
      case 'idle': {
        const item = tryGrab(sim, e);
        if (item) {
          e.held = item;
          e.state = 'swing';
          e.prog = 0;
        }
        break;
      }
      case 'swing': {
        e.prog += rate;
        if (e.prog >= 1) {
          e.prog = 1;
          if (e.held && tryDeposit(sim, e, e.held)) {
            e.held = null;
            e.state = 'return';
          }
        }
        break;
      }
      case 'return': {
        e.prog -= rate;
        if (e.prog <= 0) {
          e.prog = 0;
          e.state = 'idle';
        }
        break;
      }
      default: {
        e.state = 'idle';
      }
    }
  }
}

/** 机械臂摆臂角度（渲染用，0 = 朝后方取货，1 = 朝前方投放） */
export function inserterAngle(e: InserterEntity): number {
  const back = oppositeDir(e.dir);
  const from = (back * Math.PI) / 2;
  const to = (e.dir * Math.PI) / 2;
  // 走最短弧
  let delta = to - from;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * e.prog;
}

export function inserterHandItem(e: InserterEntity): ItemId | null {
  return e.state === 'swing' || e.state === 'return' ? e.held : null;
}

/** 机械臂可取货的格子（渲染高亮用） */
export function inserterReach(e: Entity): { source: { x: number; y: number }; target: { x: number; y: number } } {
  const b = DIR_VEC[oppositeDir(e.dir)];
  const f = DIR_VEC[e.dir];
  return { source: { x: e.x + b[0], y: e.y + b[1] }, target: { x: e.x + f[0], y: e.y + f[1] } };
}

export type { TransportEntity };

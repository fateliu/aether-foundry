/**
 * 传送带系统：连续浮点流动、背压排队、自动拐弯、地下带配对传送、分流器轮询。
 *
 * 数据模型：每个传送格持有 items 数组，items[0] 是队首（pos 最大），队尾在末尾（pos 最小）。
 * 物品 pos ∈ [0, 1)，达到 1 时尝试移交给下游格；下游无空位则原地排队（背压）。
 */

import {
  BELT_SPEED_T1,
  BELT_SPEED_T2,
  ITEM_GAP,
  rotateDir,
  type BeltEntity,
  type BeltItem,
  type Dir,
  type Entity,
  type ItemId,
  type Sim,
  type SplitterEntity,
  type TransportEntity,
  type UgEntity,
} from './types';
import { entityAt, inBounds } from './world';

/** 传送带速度（格 / tick） */
export function beltSpeedOf(e: TransportEntity): number {
  if (e.kind === 'belt') return e.tier === 2 ? BELT_SPEED_T2 : BELT_SPEED_T1;
  return BELT_SPEED_T1;
}

export function transportAt(sim: Sim, x: number, y: number): TransportEntity | null {
  const e = entityAt(sim, x, y);
  if (!e) return null;
  if (e.kind === 'belt' || e.kind === 'ug-belt' || e.kind === 'splitter') return e;
  return null;
}

export function isTransportEntity(e: Entity | null): e is TransportEntity {
  return !!e && (e.kind === 'belt' || e.kind === 'ug-belt' || e.kind === 'splitter');
}

/** 队尾是否有空位（用于插入） */
export function hasRoom(e: TransportEntity): boolean {
  const n = e.items.length;
  if (n === 0) return true;
  return e.items[n - 1].pos >= ITEM_GAP;
}

export function pushItem(e: TransportEntity, item: ItemId): boolean {
  if (!hasRoom(e)) return false;
  const entry: BeltItem = { item, pos: 0 };
  e.items.push(entry);
  return true;
}

/** 从传送格取走队首物品（供机械臂抓取） */
export function popFrontItem(e: TransportEntity, filter: ((item: ItemId) => boolean) | null): ItemId | null {
  for (let i = 0; i < e.items.length; i += 1) {
    const it = e.items[i];
    if (filter && !filter(it.item)) continue;
    // 只抓取已进入格内较深处（>= 0.05）的物品，视觉上更自然
    if (it.pos < 0.05) continue;
    e.items.splice(i, 1);
    return it.item;
  }
  return null;
}

/** 窥视队首物品 */
export function peekFrontItem(e: TransportEntity): ItemId | null {
  return e.items.length > 0 ? e.items[0].item : null;
}

// ---------------------------------------------------------------------------
// 每 tick 更新
// ---------------------------------------------------------------------------

/** 下游目标格能否接收物品 */
function canReceiveAt(sim: Sim, x: number, y: number): TransportEntity | null {
  if (!inBounds(sim, x, y)) return null;
  const t = transportAt(sim, x, y);
  if (!t) return null;
  if (t.kind === 'ug-belt' && t.role === 'out') return null; // 出口不可再进
  return hasRoom(t) ? t : null;
}

/** 真正把物品交给下游（处理地下带入口 → 出口） */
function deliver(sim: Sim, from: TransportEntity, item: ItemId, dir: Dir): boolean {
  if (from.kind === 'ug-belt' && from.role === 'in') {
    if (!from.link) return false;
    const exit = entityAt(sim, from.link.x, from.link.y);
    if (!exit || exit.kind !== 'ug-belt') return false;
    if (!hasRoom(exit)) return false;
    return pushItem(exit, item);
  }
  const v = dirVecOf(dir);
  const tx = from.x + v[0];
  const ty = from.y + v[1];
  const target = canReceiveAt(sim, tx, ty);
  if (!target) return false;
  return pushItem(target, item);
}

function dirVecOf(d: Dir): readonly [number, number] {
  switch (d) {
    case 0:
      return [0, -1];
    case 1:
      return [1, 0];
    case 2:
      return [0, 1];
    default:
      return [-1, 0];
  }
}

/** 分流器选择一个可用输出口 */
function pickSplitterOut(sim: Sim, s: SplitterEntity, item: ItemId): { dir: Dir; target: TransportEntity } | null {
  const outs: Dir[] = [s.dir, rotateDir(s.dir, -1), rotateDir(s.dir, 1)];
  const candidates: Dir[] = [];
  if (s.filter) {
    if (item === s.filter) candidates.push(outs[0]);
    else candidates.push(outs[1], outs[2]);
  } else {
    candidates.push(outs[0], outs[1], outs[2]);
  }
  for (let k = 0; k < candidates.length; k += 1) {
    const dir = candidates[(s.rr + k) % candidates.length];
    const v = dirVecOf(dir);
    const target = canReceiveAt(sim, s.x + v[0], s.y + v[1]);
    if (target) {
      s.rr = (s.rr + k + 1) % candidates.length;
      s.lastOut = dir;
      return { dir, target };
    }
  }
  return null;
}

function advanceItems(sim: Sim, t: TransportEntity): void {
  const speed = beltSpeedOf(t);
  const items = t.items;
  const n = items.length;
  // 队首优先，逐格推进，保持最小间距
  for (let i = 0; i < n; i += 1) {
    const it = items[i];
    const limit = i === 0 ? 1 : items[i - 1].pos - ITEM_GAP;
    let next = it.pos + speed;
    if (next > limit) next = Math.max(limit, it.pos);
    it.pos = next;
  }
  // 队首到达格头 → 尝试移交
  if (n > 0 && items[0].pos >= 1 - 1e-6) {
    const head = items[0];
    if (t.kind === 'splitter') {
      const out = pickSplitterOut(sim, t, head.item);
      if (out) {
        pushItem(out.target, head.item);
        items.shift();
      }
    } else if (deliver(sim, t, head.item, t.dir)) {
      items.shift();
    }
  }
}

export function updateTransport(sim: Sim): void {
  for (const e of sim.entities.values()) {
    if (e.kind !== 'belt' && e.kind !== 'ug-belt' && e.kind !== 'splitter') continue;
    advanceItems(sim, e);
  }
}

/** 统计传送带上的物品总数（用于 HUD） */
export function countTransportItems(sim: Sim): number {
  let n = 0;
  for (const e of sim.entities.values()) {
    if (e.kind === 'belt' || e.kind === 'ug-belt' || e.kind === 'splitter') n += e.items.length;
  }
  return n;
}

// ---------------------------------------------------------------------------
// 供机械臂 / 采矿机使用的接口
// ---------------------------------------------------------------------------

/** 向指定格插入物品（传送格），返回是否成功 */
export function insertIntoTransport(sim: Sim, x: number, y: number, item: ItemId): boolean {
  const t = transportAt(sim, x, y);
  if (!t) return false;
  if (t.kind === 'ug-belt' && t.role === 'out') return false;
  return pushItem(t, item);
}

/** 从指定格取走一个可通过过滤的物品 */
export function extractFromTransport(
  sim: Sim,
  x: number,
  y: number,
  filter: ((item: ItemId) => boolean) | null,
): ItemId | null {
  const t = transportAt(sim, x, y);
  if (!t) return null;
  if (t.kind === 'ug-belt' && t.role === 'in') return null;
  return popFrontItem(t, filter);
}

/** 传送格上的物品快照（渲染 & Alt 透视用） */
export function transportItems(e: BeltEntity | UgEntity | SplitterEntity): readonly BeltItem[] {
  return e.items;
}

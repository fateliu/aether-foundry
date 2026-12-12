import { describe, expect, it } from 'vitest';
import { beltSpeedOf, extractFromTransport, hasRoom, pushItem } from '../src/sim/belts';
import { entityAt } from '../src/sim/world';
import { updateTransport } from '../src/sim/belts';
import { ITEM_GAP } from '../src/sim/types';
import { beltRow, findItem, makeSim, put, seedItem, seedItems, transportTicks } from './helpers';

describe('传送带连续流动', () => {
  it('物品沿带丝滑前进并跨格', () => {
    const sim = makeSim();
    beltRow(sim, 3, 1, 8, 1);
    seedItem(sim, 1, 3, 'iron-plate');
    const seeded = findItem(sim, 'iron-plate');
    expect(seeded?.x).toBe(1);
    expect(seeded!.pos).toBeGreaterThan(0.9);
    transportTicks(sim, 10);
    const mid = findItem(sim, 'iron-plate');
    expect(mid?.x === 1 || mid?.x === 2).toBe(true);
    transportTicks(sim, 15);
    const after = findItem(sim, 'iron-plate');
    expect(after!.x).toBeGreaterThanOrEqual(2);
    transportTicks(sim, 40);
    expect(findItem(sim, 'iron-plate')!.x).toBeGreaterThan(after!.x);
  });

  it('高速传送带速度是基础带的两倍', () => {
    const sim = makeSim();
    const t1 = put(sim, 'belt', 1, 1, 1);
    const t2 = put(sim, 'fast-belt', 1, 2, 1);
    expect(beltSpeedOf(t2 as never) / beltSpeedOf(t1 as never)).toBeCloseTo(2, 5);
  });

  it('拐弯：物品沿着朝向改变方向流动', () => {
    const sim = makeSim();
    beltRow(sim, 2, 1, 4, 1);
    put(sim, 'belt', 5, 2, 2); // 拐角朝南
    for (let y = 3; y <= 6; y += 1) put(sim, 'belt', 5, y, 2);
    seedItem(sim, 1, 2, 'copper-plate');
    transportTicks(sim, 300);
    const hit = findItem(sim, 'copper-plate');
    expect(hit).not.toBeNull();
    expect(hit!.x).toBe(5);
    expect(hit!.y).toBeGreaterThanOrEqual(5);
  });

  it('背压：下游堵塞时物品排队且不重叠穿模', () => {
    const sim = makeSim();
    beltRow(sim, 4, 1, 5, 1);
    const items = ['iron-plate', 'copper-plate', 'iron-gear', 'copper-coil', 'steel', 'motor', 'stone', 'coal'] as const;
    let seeded = 0;
    for (const [x, list] of [
      [1, items.slice(0, 4)],
      [2, items.slice(4)],
    ] as const) {
      seeded += seedItems(sim, x, 4, [...list]);
    }
    expect(seeded).toBe(8);
    transportTicks(sim, 400);
    let total = 0;
    for (const e of sim.entities.values()) {
      if (e.kind !== 'belt') continue;
      expect(e.items.length).toBeLessThanOrEqual(5);
      total += e.items.length;
      for (let i = 1; i < e.items.length; i += 1) {
        expect(e.items[i - 1].pos - e.items[i].pos).toBeGreaterThanOrEqual(ITEM_GAP - 1e-6);
      }
      for (const it of e.items) {
        expect(it.pos).toBeGreaterThanOrEqual(0);
        expect(it.pos).toBeLessThanOrEqual(1 + 1e-6);
      }
    }
    expect(total).toBe(8);
  });

  it('满载判定：一格最多 5 个物品（含即将离开的队首）', () => {
    const sim = makeSim();
    put(sim, 'belt', 2, 2, 1);
    const t = entityAt(sim, 2, 2);
    if (!t || t.kind !== 'belt') throw new Error('no belt');
    t.items = [
      { item: 'coal', pos: 1 },
      { item: 'coal', pos: 0.75 },
      { item: 'coal', pos: 0.5 },
      { item: 'coal', pos: 0.25 },
      { item: 'coal', pos: 0 },
    ];
    expect(hasRoom(t)).toBe(false);
    expect(pushItem(t, 'coal')).toBe(false);
  });
});

describe('地下传送带', () => {
  it('两次放置自动配对，入口向下游出口传送', () => {
    const sim = makeSim();
    beltRow(sim, 5, 1, 2, 1);
    const entrance = put(sim, 'ug-belt', 3, 5, 1);
    const exit = put(sim, 'ug-belt', 6, 5, 1);
    if (entrance.kind !== 'ug-belt' || exit.kind !== 'ug-belt') throw new Error('bad');
    expect(entrance.role).toBe('in');
    expect(exit.role).toBe('out');
    expect(entrance.link).toEqual({ x: 6, y: 5 });
    beltRow(sim, 5, 7, 9, 1);
    seedItem(sim, 1, 5, 'iron-gear');
    transportTicks(sim, 300);
    const hit = findItem(sim, 'iron-gear');
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeGreaterThanOrEqual(8);
  });

  it('先放出口、后放入口也能正确配对', () => {
    const sim = makeSim();
    const exit = put(sim, 'ug-belt', 8, 9, 1);
    const entrance = put(sim, 'ug-belt', 4, 9, 1);
    if (entrance.kind !== 'ug-belt' || exit.kind !== 'ug-belt') throw new Error('bad');
    expect(entrance.role).toBe('in');
    expect(exit.role).toBe('out');
    expect(entrance.link).toEqual({ x: 8, y: 9 });
  });

  it('超过 4 格不配对', () => {
    const sim = makeSim();
    const a = put(sim, 'ug-belt', 1, 8, 1);
    const b = put(sim, 'ug-belt', 7, 8, 1);
    if (a.kind !== 'ug-belt' || b.kind !== 'ug-belt') throw new Error('bad');
    expect(a.link).toBeNull();
    expect(b.link).toBeNull();
  });
});

describe('智能分流器', () => {
  it('无过滤时轮询均分到三个输出口', () => {
    const sim = makeSim();
    put(sim, 'belt', 3, 5, 1);
    put(sim, 'splitter', 5, 5, 1); // 朝东：前=E 左=N 右=S
    put(sim, 'belt', 6, 5, 1);
    put(sim, 'belt', 5, 4, 0);
    put(sim, 'belt', 5, 6, 2);
    put(sim, 'belt', 4, 5, 1);
    const seeded =
      seedItems(sim, 3, 5, ['iron-plate', 'iron-plate', 'iron-plate', 'iron-plate']) +
      seedItems(sim, 4, 5, ['iron-plate', 'iron-plate', 'iron-plate', 'iron-plate']);
    expect(seeded).toBe(8);
    transportTicks(sim, 900);
    const at = (x: number, y: number) => {
      const t = entityAt(sim, x, y);
      return t && (t.kind === 'belt' || t.kind === 'splitter') ? t.items.length : 0;
    };
    expect(at(6, 5)).toBeGreaterThan(0);
    expect(at(5, 4)).toBeGreaterThan(0);
    expect(at(5, 6)).toBeGreaterThan(0);
    expect(at(6, 5) + at(5, 4) + at(5, 6) + at(5, 5) + at(4, 5) + at(3, 5)).toBe(8);
  });

  it('过滤后指定物品只走前方', () => {
    const sim = makeSim();
    put(sim, 'belt', 2, 3, 1);
    const sp = put(sim, 'splitter', 3, 3, 1);
    if (sp.kind !== 'splitter') throw new Error('bad');
    sp.filter = 'iron-gear';
    put(sim, 'belt', 4, 3, 1);
    put(sim, 'belt', 3, 2, 0);
    put(sim, 'belt', 3, 4, 2);
    const seeded = seedItems(sim, 2, 3, ['iron-gear', 'copper-coil', 'iron-gear', 'copper-coil']);
    expect(seeded).toBe(4);
    transportTicks(sim, 900);
    const east = entityAt(sim, 4, 3);
    if (east && east.kind === 'belt') {
      expect(east.items.length).toBeGreaterThan(0);
      expect(east.items.every((it) => it.item === 'iron-gear')).toBe(true);
    }
    const south = entityAt(sim, 3, 4);
    if (south && south.kind === 'belt') {
      expect(south.items.length + (entityAt(sim, 3, 2)?.kind === 'belt' ? (entityAt(sim, 3, 2) as { items: unknown[] }).items.length : 0)).toBeGreaterThan(0);
      expect(south.items.every((it) => it.item === 'copper-coil')).toBe(true);
    }
  });

  it('从传送带取料遵守过滤', () => {
    const sim = makeSim();
    const b = put(sim, 'belt', 2, 2, 1);
    if (b.kind !== 'belt') throw new Error('bad');
    pushItem(b, 'coal');
    b.items[0].pos = 0.5;
    expect(extractFromTransport(sim, 2, 2, (it) => it === 'iron-plate')).toBeNull();
    expect(extractFromTransport(sim, 2, 2, null)).toBe('coal');
    expect(b.items).toHaveLength(0);
  });
});

void updateTransport;

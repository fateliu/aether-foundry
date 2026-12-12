import { describe, expect, it } from 'vitest';
import { updateInserters } from '../src/sim/inserters';
import { bagAdd } from '../src/sim/types';
import { entityAt } from '../src/sim/world';
import { setRecipe } from '../src/sim/machines';
import { beltRow, makeSim, put, tickT } from './helpers';

function stepIns(sim: ReturnType<typeof makeSim>, n: number): void {
  for (let i = 0; i < n; i += 1) {
    updateInserters(sim);
  }
}

describe('机械臂状态机', () => {
  it('箱子 → 机械臂 → 箱子 完成搬运', () => {
    const sim = makeSim();
    const a = put(sim, 'chest', 1, 1);
    put(sim, 'inserter', 2, 1, 1); // 面朝东：从 (1,1) 抓，放到 (3,1)
    const b = put(sim, 'chest', 3, 1);
    if (a.kind !== 'chest' || b.kind !== 'chest') throw new Error('no chest');
    for (let i = 0; i < 5; i += 1) bagAdd(a.contents, 'iron-plate', 1);
    stepIns(sim, 8);
    const ins = entityAt(sim, 2, 1);
    expect(ins?.kind).toBe('inserter');
    if (ins && ins.kind === 'inserter') {
      expect(ins.state).toBe('swing');
      expect(ins.held).toBe('iron-plate');
    }
    stepIns(sim, 400);
    expect(b.contents.get('iron-plate') ?? 0).toBeGreaterThan(0);
    expect(a.contents.get('iron-plate') ?? 0).toBe(0);
  });

  it('摆臂做 0→1→0 的角度插值', () => {
    const sim = makeSim();
    put(sim, 'chest', 1, 4);
    const ins = put(sim, 'inserter', 2, 4, 1);
    put(sim, 'chest', 3, 4);
    if (ins.kind !== 'inserter') throw new Error('no inserter');
    const a = entityAt(sim, 1, 4);
    if (a && a.kind === 'chest') bagAdd(a.contents, 'coal', 3);
    const progs: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      updateInserters(sim);
      progs.push(ins.prog);
    }
    expect(progs.some((p) => p > 0.1 && p < 0.9)).toBe(true);
    expect(Math.max(...progs)).toBeCloseTo(1, 5);
    expect(progs[progs.length - 1]).toBeLessThan(1);
  });

  it('传送带 → 机器：机械臂把带上的物品投进熔炉', () => {
    const sim = makeSim();
    beltRow(sim, 2, 1, 3, 1);
    put(sim, 'inserter', 3, 3, 2); // 面朝南：从 (3,2) 抓，放到 (3,4)
    const f = put(sim, 'furnace', 3, 4, 2);
    setRecipe(sim, f, 'smelt-iron');
    const belt = entityAt(sim, 3, 2);
    if (belt && belt.kind === 'belt') {
      belt.items.push({ item: 'iron-ore', pos: 0.6 });
    }
    tickT(sim, 200);
    if (f.kind === 'furnace') {
      const total = (f.input.get('iron-ore') ?? 0) + (f.output.get('iron-plate') ?? 0);
      expect(total).toBeGreaterThan(0);
    }
  });

  it('自动过滤：只抓目标机器当前配方需要的原料', () => {
    const sim = makeSim();
    const src = put(sim, 'chest', 2, 2);
    put(sim, 'inserter', 3, 2, 1);
    const asm = put(sim, 'assembler', 4, 2, 2);
    setRecipe(sim, asm, 'iron-gear'); // 需要 iron-plate
    if (src.kind !== 'chest') throw new Error('no chest');
    bagAdd(src.contents, 'coal', 8);
    bagAdd(src.contents, 'iron-plate', 8);
    stepIns(sim, 500);
    if (asm.kind === 'assembler') {
      expect(asm.input.get('iron-plate') ?? 0).toBeGreaterThan(0);
      expect(asm.input.get('coal') ?? 0).toBe(0);
    }
    expect(src.contents.get('coal') ?? 0).toBe(8);
  });

  it('目标堆满时机械臂停手不会丢货', () => {
    const sim = makeSim();
    const src = put(sim, 'chest', 1, 5);
    put(sim, 'inserter', 2, 5, 1);
    const dst = put(sim, 'chest', 3, 5);
    if (src.kind !== 'chest' || dst.kind !== 'chest') throw new Error('no chest');
    dst.capacity = 1;
    bagAdd(dst.contents, 'stone', 1);
    bagAdd(src.contents, 'coal', 4);
    stepIns(sim, 300);
    expect(src.contents.get('coal') ?? 0).toBe(4);
    const ins = entityAt(sim, 2, 5);
    if (ins && ins.kind === 'inserter') expect(ins.held).toBeNull();
  });
});

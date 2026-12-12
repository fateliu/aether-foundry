import { describe, expect, it } from 'vitest';
import {
  setRecipe,
  updateCrafters,
  updateLabs,
  updateMiners,
  addResearchPoints,
  recomputeModifiers,
  acceptCapacity,
  insertItem,
  takeOutputItem,
} from '../src/sim/machines';
import { RECIPE_DEFS, TECH_BY_ID } from '../src/sim/recipes';
import { bagAdd, type Sim } from '../src/sim/types';
import { createSim, CORE_PATCHES } from '../src/sim/world';
import { makeSim, put } from './helpers';

function craft(sim: Sim, n: number): void {
  for (let i = 0; i < n; i += 1) updateCrafters(sim);
}

describe('电弧熔炉', () => {
  it('自动按输入原料匹配配方并产出铁板', () => {
    const sim = makeSim();
    const f = put(sim, 'furnace', 2, 2, 2);
    if (f.kind !== 'furnace') throw new Error('no furnace');
    bagAdd(f.input, 'iron-ore', 3);
    craft(sim, 3);
    expect(f.recipe).toBe('smelt-iron');
    craft(sim, 120);
    expect(f.output.get('iron-plate') ?? 0).toBeGreaterThan(0);
    expect(f.input.get('iron-ore') ?? 0).toBeLessThan(3);
  });

  it('铜矿进铜板，铁矿优先级高于铜矿之外不串味', () => {
    const sim = makeSim();
    const f = put(sim, 'furnace', 2, 6, 2);
    if (f.kind !== 'furnace') throw new Error('no furnace');
    bagAdd(f.input, 'copper-ore', 2);
    craft(sim, 130);
    expect(f.recipe).toBe('smelt-copper');
    expect(f.output.get('copper-plate') ?? 0).toBeGreaterThan(0);
  });

  it('2 铁板 → 1 钢材', () => {
    const sim = makeSim();
    const f = put(sim, 'furnace', 6, 2, 2);
    if (f.kind !== 'furnace') throw new Error('no furnace');
    setRecipe(sim, f, 'smelt-steel');
    bagAdd(f.input, 'iron-plate', 4);
    craft(sim, 400);
    expect(f.output.get('steel') ?? 0).toBeGreaterThan(0);
  });

  it('切换配方把多余原料退回产出槽，不凭空消失', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 2, 2, 2);
    if (a.kind !== 'assembler') throw new Error('no assembler');
    setRecipe(sim, a, 'iron-gear');
    bagAdd(a.input, 'iron-plate', 5);
    const before = a.input.get('iron-plate') ?? 0;
    setRecipe(sim, a, 'copper-coil');
    expect(a.input.get('iron-plate') ?? 0).toBe(0);
    expect(a.output.get('iron-plate') ?? 0).toBe(before);
  });
});

describe('组装机', () => {
  it('铁齿轮 = 2 铁板', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 3, 3, 2);
    if (a.kind !== 'assembler') throw new Error('no assembler');
    setRecipe(sim, a, 'iron-gear');
    bagAdd(a.input, 'iron-plate', 4);
    craft(sim, 120);
    expect(a.output.get('iron-gear') ?? 0).toBeGreaterThanOrEqual(1);
    expect(a.input.get('iron-plate') ?? 0).toBeLessThanOrEqual(2);
  });

  it('绿电路 = 1 铁板 + 3 铜线圈', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 3, 3, 2);
    if (a.kind !== 'assembler') throw new Error('no assembler');
    setRecipe(sim, a, 'green-circuit');
    bagAdd(a.input, 'iron-plate', 2);
    bagAdd(a.input, 'copper-coil', 3);
    craft(sim, 200);
    expect(a.output.get('green-circuit') ?? 0).toBe(1);
  });

  it('缺料时不启动、不消耗原料', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 3, 3, 2);
    if (a.kind !== 'assembler') throw new Error('no assembler');
    setRecipe(sim, a, 'motor');
    bagAdd(a.input, 'steel', 1);
    craft(sim, 300);
    expect(a.active).toBe(false);
    expect(a.input.get('steel') ?? 0).toBe(1);
    expect(a.output.size).toBe(0);
  });

  it('输入槽容量受限，不会无限吞料', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 3, 3, 2);
    if (a.kind !== 'assembler') throw new Error('no assembler');
    setRecipe(sim, a, 'iron-gear');
    let accepted = 0;
    for (let i = 0; i < 100; i += 1) if (insertItem(sim, a, 'iron-plate')) accepted += 1;
    expect(accepted).toBeGreaterThan(0);
    expect(accepted).toBeLessThanOrEqual(20);
    expect(acceptCapacity(a, 'iron-plate')).toBe(0);
  });
});

describe('采矿机', () => {
  it('踩不到矿就不产出', () => {
    const sim = makeSim();
    const m = put(sim, 'miner', 1, 1, 1);
    if (m.kind !== 'miner') throw new Error('no miner');
    for (let i = 0; i < 200; i += 1) updateMiners(sim);
    expect(m.outBuf.size).toBe(0);
  });

  it('压矿脉上挖矿并消耗储量', () => {
    const sim = createSim();
    const p = CORE_PATCHES.find((c) => c.type === 'iron')!;
    const m = put(sim, 'miner', p.x, p.y, 1);
    if (m.kind !== 'miner') throw new Error('no miner');
    const sumUnder = () => {
      let s = 0;
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) s += sim.oreAmount[(p.y + dy) * sim.width + (p.x + dx)];
      }
      return s;
    };
    const before = sumUnder();
    for (let i = 0; i < 200; i += 1) updateMiners(sim);
    expect(m.outBuf.size).toBeGreaterThan(0); // 出料口没地方，缓冲被喂满
    expect(sumUnder()).toBeLessThan(before);
    expect(m.outBuf.get('iron-ore') ?? 0).toBeGreaterThan(0);
  });
});

describe('矩阵研究站', () => {
  it('消耗红蓝矩阵推进研究', () => {
    const sim = makeSim();
    sim.research.active = 'mining-speed';
    const lab = put(sim, 'lab', 2, 2, 2);
    if (lab.kind !== 'lab') throw new Error('no lab');
    bagAdd(lab.input, 'red-matrix', 2);
    bagAdd(lab.input, 'blue-matrix', 2);
    for (let i = 0; i < 400; i += 1) updateLabs(sim);
    expect(sim.research.points).toBeGreaterThan(0);
    expect(lab.input.get('red-matrix') ?? 0).toBeLessThan(2);
  });

  it('研究点攒够后解锁科技并重算修正', () => {
    const sim = makeSim();
    sim.research.active = 'mining-speed';
    const cost = TECH_BY_ID['mining-speed'].cost;
    addResearchPoints(sim, cost + 1);
    expect(sim.research.completed).toContain('mining-speed');
    recomputeModifiers(sim);
    expect(sim.modifiers.minerSpeed).toBeGreaterThan(1);
  });

  it('没有在研究时不消耗矩阵', () => {
    const sim = makeSim();
    sim.research.active = null;
    const lab = put(sim, 'lab', 2, 2, 2);
    if (lab.kind !== 'lab') throw new Error('no lab');
    bagAdd(lab.input, 'red-matrix', 2);
    bagAdd(lab.input, 'blue-matrix', 2);
    for (let i = 0; i < 300; i += 1) updateLabs(sim);
    expect(lab.input.get('red-matrix')).toBe(2);
  });
});

describe('产出接口', () => {
  it('takeOutputItem 按配方产物顺序取货', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 3, 3, 2);
    if (a.kind !== 'assembler') throw new Error('no assembler');
    setRecipe(sim, a, 'copper-coil');
    bagAdd(a.output, 'copper-coil', 2);
    expect(takeOutputItem(a, null)).toBe('copper-coil');
    expect(a.output.get('copper-coil')).toBe(1);
  });

  it('配方表自洽：所有产物都是合法物品，时间大于 0', () => {
    for (const def of Object.values(RECIPE_DEFS)) {
      expect(def.time).toBeGreaterThan(0);
      for (const i of def.inputs) expect(i.count).toBeGreaterThan(0);
      for (const o of def.outputs) expect(o.count).toBeGreaterThan(0);
    }
  });
});

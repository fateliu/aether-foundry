import { describe, expect, it } from 'vitest';
import { rebuildNetworks, updatePower, solarFactor, dayPhase } from '../src/sim/power';
import { setRecipe } from '../src/sim/machines';
import { bagAdd, DAY_TICKS, GENERATOR_KW, type Sim } from '../src/sim/types';
import { createSim, removeEntity } from '../src/sim/world';
import { makeSim, put } from './helpers';

function wire(sim: Sim): void {
  rebuildNetworks(sim);
}

/** 沿着一条横线按步长布杆，保证互相连通并把横线上的设备全部覆盖 */
function poleLine(sim: Sim, x0: number, x1: number, y: number, step = 5): void {
  for (let x = x0; x <= x1; x += step) put(sim, 'pole', x, y, 1);
}

describe('电网拓扑', () => {
  it('相邻电杆并入同一张网', () => {
    const sim = makeSim();
    put(sim, 'pole', 2, 2, 1);
    put(sim, 'pole', 6, 2, 1);
    put(sim, 'pole', 10, 6, 1);
    wire(sim);
    expect(sim.networks.length).toBe(1);
    expect(sim.networks[0].poles.length).toBe(3);
  });

  it('距离过远的电杆各自成网', () => {
    const sim = makeSim(64, 64);
    put(sim, 'pole', 2, 2, 1);
    put(sim, 'pole', 40, 40, 1);
    wire(sim);
    expect(sim.networks.length).toBe(2);
  });

  it('供电半径覆盖用电建筑，超出则断电', () => {
    const sim = makeSim(64, 64);
    put(sim, 'pole', 10, 10, 1);
    const near = put(sim, 'furnace', 12, 12, 2);
    const far = put(sim, 'furnace', 40, 40, 2);
    wire(sim);
    expect(sim.entityNet.has(near.id)).toBe(true);
    expect(sim.entityNet.has(far.id)).toBe(false);
    if (far.kind === 'furnace') expect(far.sat).toBe(0);
  });

  it('拆掉电杆后立刻失去供电', () => {
    const sim = makeSim(64, 64);
    const pole = put(sim, 'pole', 10, 10, 1);
    const f = put(sim, 'furnace', 12, 12, 2);
    wire(sim);
    expect(sim.entityNet.has(f.id)).toBe(true);
    removeEntity(sim, pole);
    wire(sim);
    expect(sim.entityNet.has(f.id)).toBe(false);
  });
});

describe('发电与负荷', () => {
  it('燃煤发电机烧煤供电，油耗随负荷变化', () => {
    const sim = makeSim(64, 64);
    put(sim, 'pole', 22, 22, 1);
    const g = put(sim, 'generator', 24, 22, 2);
    const f = put(sim, 'furnace', 26, 24, 2);
    if (g.kind !== 'generator' || f.kind !== 'furnace') throw new Error('bad');
    g.fuelEnergy = 8000;
    setRecipe(sim, f, 'smelt-iron');
    bagAdd(f.input, 'iron-ore', 5);
    wire(sim);
    updatePower(sim);
    expect(sim.metrics.demand).toBeGreaterThan(0);
    expect(sim.metrics.supply).toBeCloseTo(sim.metrics.demand, 2);
    expect(sim.metrics.satisfaction).toBeCloseTo(1, 3);
    const before = g.fuelEnergy;
    for (let i = 0; i < 60; i += 1) updatePower(sim);
    expect(g.fuelEnergy).toBeLessThan(before);
  });

  it('供给不足时 satisfaction < 1 且设备降速', () => {
    const sim = makeSim(96, 64);
    const furnaces = [];
    for (let k = 0; k < 8; k += 1) {
      const f = put(sim, 'furnace', 24 + k * 4, 34, 2);
      if (f.kind === 'furnace') {
        setRecipe(sim, f, 'smelt-iron');
        bagAdd(f.input, 'iron-ore', 5);
        furnaces.push(f);
      }
    }
    poleLine(sim, 26, 54, 32, 5);
    const g = put(sim, 'generator', 20, 32, 2);
    if (g.kind !== 'generator') throw new Error('bad');
    g.fuelEnergy = 80000;
    wire(sim);
    updatePower(sim);
    expect(sim.metrics.demand).toBeGreaterThan(GENERATOR_KW);
    expect(sim.metrics.satisfaction).toBeLessThan(1);
    expect(furnaces[0].sat).toBeLessThan(1);
    expect(furnaces[0].sat).toBeGreaterThan(0);
  });

  it('无发电机时电网供电为 0，设备停转', () => {
    const sim = makeSim();
    put(sim, 'pole', 5, 5, 1);
    const f = put(sim, 'furnace', 7, 7, 2);
    if (f.kind !== 'furnace') throw new Error('bad');
    setRecipe(sim, f, 'smelt-iron');
    bagAdd(f.input, 'iron-ore', 5);
    wire(sim);
    updatePower(sim);
    expect(sim.metrics.satisfaction).toBe(0);
    if (f.kind === 'furnace') expect(f.sat).toBe(0);
  });
});

describe('昼夜曲线与光储', () => {
  it('光伏出力在正午最大、午夜为零', () => {
    expect(solarFactor(0)).toBeLessThan(0.05);
    expect(solarFactor(0.5)).toBeGreaterThan(0.95);
    expect(solarFactor(1)).toBeLessThan(0.05);
    expect(solarFactor(0.25)).toBeGreaterThan(0.5);
  });

  it('昼夜 3 分钟一循环', () => {
    expect(DAY_TICKS).toBe(3 * 60 * 60);
    const sim = createSim({ width: 8, height: 8 });
    sim.tick = 0;
    const p0 = dayPhase(sim);
    sim.tick = DAY_TICKS;
    expect(dayPhase(sim)).toBeCloseTo(p0, 5);
  });

  it('盈余时蓄电池充电', () => {
    const sim = makeSim(64, 64);
    const b = put(sim, 'battery', 22, 22, 2);
    for (const sx of [26, 30, 34]) put(sim, 'solar', sx, 22, 1);
    poleLine(sim, 20, 34, 20, 4);
    if (b.kind !== 'battery') throw new Error('bad');
    sim.tick = Math.floor(DAY_TICKS * 0.5);
    wire(sim);
    const before = b.charge;
    for (let i = 0; i < 240; i += 1) updatePower(sim);
    expect(b.charge).toBeGreaterThan(before);
  });

  it('缺口时蓄电池放电', () => {
    const sim = makeSim(64, 64);
    put(sim, 'pole', 20, 20, 1);
    const b2 = put(sim, 'battery', 22, 22, 2);
    const f = put(sim, 'furnace', 24, 22, 2);
    if (b2.kind !== 'battery' || f.kind !== 'furnace') throw new Error('bad');
    b2.charge = 15000;
    setRecipe(sim, f, 'smelt-iron');
    bagAdd(f.input, 'iron-ore', 9);
    sim.tick = Math.floor(DAY_TICKS * 0.7); // 午夜（相位 0）
    wire(sim);
    updatePower(sim);
    expect(sim.metrics.solarFactor).toBeLessThan(0.1);
    expect(b2.flow).toBeGreaterThan(0);
    expect(b2.charge).toBeLessThan(15000);
  });
});

import { describe, expect, it } from 'vitest';
import { createPresetSim, PRESETS } from '../src/presets';
import { step } from '../src/sim/engine';
import { countTransportItems } from '../src/sim/belts';

function run(sim: ReturnType<typeof createPresetSim>['sim'], ticks: number): void {
  for (let i = 0; i < ticks; i += 1) step(sim);
}

describe('预设 1 · 星核示范主基地 3000 tick 全链路压测', () => {
  const { sim, builder } = createPresetSim('main');
  const issues = builder.issues;

  it('布局零冲突：坐标、朝向、地下带配对全部严丝合缝', () => {
    expect(issues).toHaveLength(0);
    expect(sim.entities.size).toBeGreaterThan(1200);
  });

  it('所有用电设备都接入了电网', () => {
    const unpowered = [...sim.entities.values()].filter(
      (e) =>
        (e.kind === 'miner' || e.kind === 'furnace' || e.kind === 'assembler' || e.kind === 'lab') &&
        !sim.entityNet.has(e.id),
    );
    expect(unpowered).toHaveLength(0);
  });

  it('每台采矿机脚下都有矿', () => {
    const miners = [...sim.entities.values()].filter((e) => e.kind === 'miner');
    expect(miners.length).toBeGreaterThanOrEqual(8);
    for (const m of miners) {
      let has = false;
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          if (sim.oreType[(m.y + dy) * sim.width + (m.x + dx)] !== 0) has = true;
        }
      }
      expect(has).toBe(true);
    }
  });

  it('开局即有大量物品在传送带上流动', () => {
    expect(countTransportItems(sim)).toBeGreaterThan(600);
  });

  it('无头运行 3000 tick 后供电充足', () => {
    run(sim, 3000);
    expect(sim.metrics.satisfaction).toBeGreaterThanOrEqual(0.85);
    expect(sim.metrics.supply).toBeGreaterThan(0);
  });

  it('六种中间产物都有稳定产出', () => {
    const need = ['iron-plate', 'copper-plate', 'iron-gear', 'copper-coil', 'green-circuit', 'motor'] as const;
    for (const item of need) {
      const n = sim.stats.producedTotal.get(item) ?? 0;
      expect(n, `${item} 应当有产出`).toBeGreaterThan(0);
    }
  });

  it('红/蓝双色科技矩阵都有产出', () => {
    expect(sim.stats.producedTotal.get('red-matrix') ?? 0).toBeGreaterThan(0);
    expect(sim.stats.producedTotal.get('blue-matrix') ?? 0).toBeGreaterThan(0);
  });

  it('矩阵研究站真的消耗了矩阵并推进了科研', () => {
    expect(sim.stats.consumedTotal.get('red-matrix') ?? 0).toBeGreaterThan(0);
    expect(sim.stats.consumedTotal.get('blue-matrix') ?? 0).toBeGreaterThan(0);
    expect(sim.research.points).toBeGreaterThan(0);
    expect(sim.research.completed.length + (sim.research.active ? 1 : 0)).toBeGreaterThan(0);
  });

  it('数值全程健康：无 NaN、无越界', () => {
    const m = sim.metrics;
    for (const v of [m.supply, m.demand, m.satisfaction, m.stored, m.capacity, m.solarFactor, m.dayPhase]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    for (const e of sim.entities.values()) {
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.y).toBeGreaterThanOrEqual(0);
      expect(e.x).toBeLessThan(sim.width);
      expect(e.y).toBeLessThan(sim.height);
      if (e.kind === 'furnace' || e.kind === 'assembler') {
        expect(Number.isFinite(e.progress)).toBe(true);
        expect(e.progress).toBeGreaterThanOrEqual(0);
        expect(e.sat).toBeGreaterThanOrEqual(0);
        expect(e.sat).toBeLessThanOrEqual(1);
      }
      if (e.kind === 'belt') {
        expect(e.items.length).toBeLessThanOrEqual(5);
        for (const it of e.items) expect(Number.isFinite(it.pos)).toBe(true);
      }
    }
    for (const v of sim.stats.producedTotal.values()) expect(Number.isFinite(v)).toBe(true);
  });

  it('统计采样器记录了 1 分钟 / 5 分钟窗口', () => {
    expect(sim.stats.buckets.length).toBeGreaterThan(10);
    expect(sim.stats.rates1m.size).toBeGreaterThan(0);
    const red = sim.stats.rates1m.get('red-matrix');
    expect(red).toBeDefined();
    expect(red!.produced).toBeGreaterThan(0);
  });
});

describe('预设 2 · 主总线极限压测 1000 tick', () => {
  const { sim, builder } = createPresetSim('bus');

  it('布局零冲突', () => {
    expect(builder.issues).toHaveLength(0);
  });

  it('同屏上千物品高速流动', () => {
    expect(countTransportItems(sim)).toBeGreaterThan(1500);
  });

  it('无头运行 1000 tick 不崩溃、数值健康', () => {
    run(sim, 1000);
    expect(countTransportItems(sim)).toBeGreaterThan(1500);
    expect(Number.isFinite(sim.metrics.satisfaction)).toBe(true);
    expect(sim.metrics.satisfaction).toBeGreaterThan(0.5);
    for (const e of sim.entities.values()) {
      if (e.kind === 'belt') for (const it of e.items) expect(Number.isFinite(it.pos)).toBe(true);
    }
  });
});

describe('预设 3 · 空白沙盒', () => {
  it('有起始电力与初始物资，但没有生产建筑', () => {
    const { sim } = createPresetSim('sandbox');
    const gens = [...sim.entities.values()].filter((e) => e.kind === 'generator');
    expect(gens.length).toBeGreaterThanOrEqual(2);
    const chests = [...sim.entities.values()].filter((e) => e.kind === 'chest');
    expect(chests.length).toBeGreaterThanOrEqual(2);
    const machines = [...sim.entities.values()].filter((e) => e.kind === 'assembler' || e.kind === 'furnace');
    expect(machines.length).toBe(0);
    run(sim, 300);
    expect(sim.networks.some((n) => n.generators.length >= 2)).toBe(true);
  });
});

describe('预设清单', () => {
  it('三套预设都存在且可加载', () => {
    expect(PRESETS.length).toBe(3);
    for (const p of PRESETS) {
      const { sim } = createPresetSim(p.id);
      expect(sim.entities.size).toBeGreaterThan(0);
    }
  });
});

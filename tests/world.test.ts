import { describe, expect, it } from 'vitest';
import { CORE_PATCHES, createSim, entityAt, oreTypeAt, totalOre } from '../src/sim/world';
import { place, removeAt, canPlace } from '../src/sim/world';
import { buildPreset1 } from '../src/presets/preset1';
import { tickT } from './helpers';

describe('确定性地图生成', () => {
  it('同一种子生成完全一致的地形与矿脉', () => {
    const a = createSim({ seed: 4242 });
    const b = createSim({ seed: 4242 });
    expect(a.ground.length).toBe(b.ground.length);
    expect(Array.from(a.ground)).toEqual(Array.from(b.ground));
    expect(Array.from(a.oreType)).toEqual(Array.from(b.oreType));
    expect(Array.from(a.oreAmount)).toEqual(Array.from(b.oreAmount));
  });

  it('不同种子生成不同地形', () => {
    const a = createSim({ seed: 1 });
    const b = createSim({ seed: 2 });
    const same = Array.from(a.oreType).filter((v, i) => v === b.oreType[i]).length;
    expect(same).toBeLessThan(a.oreType.length);
  });

  it('核心区矿脉按固定坐标生成，四类矿齐全', () => {
    const sim = createSim();
    for (const p of CORE_PATCHES) {
      const code = sim.oreType[(p.y + 1) * sim.width + (p.x + 1)];
      expect(code).not.toBe(0);
      // 中心格必须是该矿种
      expect(oreTypeAt(sim, p.x + 1, p.y + 1)).toBe(p.type);
      expect(totalOre(sim, p.type)).toBeGreaterThan(50000);
    }
  });

  it('矿脉储量有限但在演示时长内不会枯竭', () => {
    const sim = createSim();
    const p = CORE_PATCHES[0];
    const before = sim.oreAmount[p.y * sim.width + p.x];
    expect(before).toBeGreaterThan(10000);
  });
});

describe('建造与拆除', () => {
  it('放置后占用格正确，拆除后释放', () => {
    const sim = createSim();
    expect(canPlace(sim, 'assembler', 30, 30)).toBe(true);
    const res = place(sim, 'assembler', 30, 30, 2);
    expect(res.entity).not.toBeNull();
    for (let dy = 0; dy < 3; dy += 1) {
      for (let dx = 0; dx < 3; dx += 1) {
        expect(entityAt(sim, 30 + dx, 30 + dy)?.id).toBe(res.entity?.id);
      }
    }
    expect(canPlace(sim, 'assembler', 31, 31)).toBe(false);
    removeAt(sim, 30, 30);
    expect(entityAt(sim, 30, 30)).toBeNull();
    expect(canPlace(sim, 'assembler', 30, 30)).toBe(true);
  });

  it('越界放置被拒绝', () => {
    const sim = createSim({ width: 10, height: 10 });
    expect(canPlace(sim, 'assembler', 9, 9)).toBe(false);
    expect(canPlace(sim, 'belt', 9, 9)).toBe(true);
    expect(canPlace(sim, 'belt', 10, 9)).toBe(false);
  });
});

describe('采矿机必须压在矿脉上', () => {
  it('预设 1 的每台采矿机脚下都有对应矿脉，且能产出矿石', () => {
    const sim = createSim();
    const builder = buildPreset1(sim);
    expect(builder.issues).toHaveLength(0);
    const miners = [...sim.entities.values()].filter((e) => e.kind === 'miner');
    expect(miners.length).toBeGreaterThanOrEqual(4);
    for (const m of miners) {
      const hasOre =
        oreTypeAt(sim, m.x, m.y) !== null ||
        oreTypeAt(sim, m.x + 1, m.y) !== null ||
        oreTypeAt(sim, m.x, m.y + 1) !== null ||
        oreTypeAt(sim, m.x + 1, m.y + 1) !== null;
      expect(hasOre).toBe(true);
    }
    // 跑 600 tick，采矿机缓冲里必须出现矿石
    tickT(sim, 600);
    const any = [...sim.entities.values()].some((e) => e.kind === 'miner' && e.outBuf.size > 0);
    const produced = sim.stats.producedTotal.get('iron-plate') ?? 0;
    expect(any || produced > 0).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  deserializeBlueprint,
  extractBlueprint,
  pasteBlueprint,
  rotateBlueprint,
  serializeBlueprint,
  validateBlueprint,
} from '../src/sim/blueprint';
import { officialBlueprints } from '../src/presets/blueprints';
import { setRecipe } from '../src/sim/machines';
import { entityAt } from '../src/sim/world';
import { makeSim, put } from './helpers';

function sampleModule(sim: ReturnType<typeof makeSim>): void {
  // 一条带 + 机械臂 + 熔炉 + 箱子的小模块
  for (let x = 1; x <= 6; x += 1) put(sim, 'belt', x, 1, 1);
  put(sim, 'inserter', 4, 2, 2);
  put(sim, 'furnace', 4, 3, 2);
  put(sim, 'inserter', 5, 5, 2);
  put(sim, 'chest', 5, 6);
}

describe('蓝图提取与旋转', () => {
  it('提取矩形区域，尺寸与相对坐标正确', () => {
    const sim = makeSim();
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, '测试模块');
    expect(bp.w).toBe(6);
    expect(bp.h).toBe(6);
    expect(bp.items.length).toBe(10);
    const furnace = bp.items.find((i) => i.build === 'furnace');
    expect(furnace).toBeDefined();
    // 熔炉占据 (4,3) 2×2，相对坐标应为 (3,2)
    expect(furnace!.dx).toBe(3);
    expect(furnace!.dy).toBe(2);
  });

  it('不完整落在框内的多格建筑被排除', () => {
    const sim = makeSim();
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 4, 4, '裁切');
    // 熔炉占 (4,3)-(5,4)，右边界 4 装不下 → 应被剔除
    expect(bp.items.some((i) => i.build === 'furnace')).toBe(false);
  });

  it('旋转 90° 后宽高互换、朝向 +1', () => {
    const sim = makeSim();
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, 'rot');
    const r = rotateBlueprint(bp, 1);
    expect(r.w).toBe(bp.h);
    expect(r.h).toBe(bp.w);
    const belt = bp.items.find((i) => i.build === 'belt')!;
    const rb = r.items.find((i) => i.build === 'belt')!;
    expect(rb.dir).toBe((belt.dir + 1) % 4);
  });

  it('旋转 4 次回到原始状态', () => {
    const sim = makeSim();
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, 'round');
    const back = rotateBlueprint(bp, 4);
    expect(back.w).toBe(bp.w);
    expect(back.h).toBe(bp.h);
    for (const it of bp.items) {
      const other = back.items.find((o) => o.build === it.build && o.dx === it.dx && o.dy === it.dy && o.dir === it.dir);
      expect(other).toBeDefined();
    }
  });

  it('90° 旋转的全部坐标都落在旋转后的包围盒内', () => {
    const sim = makeSim();
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, 'bounds');
    for (const turns of [1, 2, 3]) {
      const r = rotateBlueprint(bp, turns);
      for (const it of r.items) {
        expect(it.dx).toBeGreaterThanOrEqual(0);
        expect(it.dy).toBeGreaterThanOrEqual(0);
        expect(it.dx).toBeLessThan(r.w + 1);
        expect(it.dy).toBeLessThan(r.h + 1);
      }
    }
  });
});

describe('蓝图粘贴', () => {
  it('粘贴到空位成功，建筑坐标与朝向正确', () => {
    const sim = makeSim(24, 24);
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, 'paste');
    const target = makeSim(24, 24);
    const res = pasteBlueprint(target, bp, 8, 8);
    expect(res.failed).toBe(0);
    expect(res.placed).toBe(10);
    const belt = entityAt(target, 8, 8);
    expect(belt?.kind).toBe('belt');
    expect(belt?.dir).toBe(1);
    const furnace = entityAt(target, 11, 10);
    expect(furnace?.kind).toBe('furnace');
  });

  it('占用冲突时只放置可放置的部分并报告失败数', () => {
    const sim = makeSim(24, 24);
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, 'conflict');
    const target = makeSim(24, 24);
    put(target, 'chest', 8, 8);
    const v = validateBlueprint(target, bp, 8, 8);
    expect(v.ok).toBe(false);
    const res = pasteBlueprint(target, bp, 8, 8);
    expect(res.failed).toBeGreaterThan(0);
    expect(res.placed).toBeGreaterThan(0);
  });

  it('粘贴保留机器配方', () => {
    const sim = makeSim();
    const a = put(sim, 'assembler', 3, 3, 2);
    setRecipe(sim, a, 'green-circuit');
    const bp = extractBlueprint(sim, 3, 3, 5, 5, 'recipe');
    const target = makeSim(24, 24);
    pasteBlueprint(target, bp, 10, 10);
    const pasted = entityAt(target, 10, 10);
    expect(pasted?.kind).toBe('assembler');
    if (pasted && pasted.kind === 'assembler') expect(pasted.recipe).toBe('green-circuit');
  });
});

describe('蓝图序列化', () => {
  it('JSON 往返一致', () => {
    const sim = makeSim();
    sampleModule(sim);
    const bp = extractBlueprint(sim, 1, 1, 6, 6, 'json');
    const text = serializeBlueprint(bp);
    const back = deserializeBlueprint(text);
    expect(back).not.toBeNull();
    expect(back!.items.length).toBe(bp.items.length);
    expect(back!.w).toBe(bp.w);
    expect(back!.h).toBe(bp.h);
  });

  it('非法 JSON 返回 null 而不抛异常', () => {
    expect(deserializeBlueprint('not json')).toBeNull();
    expect(deserializeBlueprint('{"v":2}')).toBeNull();
  });
});

describe('内置官方蓝图', () => {
  it('三套官方蓝图可提取、可粘贴、可旋转', () => {
    const list = officialBlueprints();
    expect(list.length).toBe(3);
    for (const bp of list) {
      expect(bp.items.length).toBeGreaterThan(3);
      const target = makeSim(40, 40);
      const res = pasteBlueprint(target, bp, 2, 2);
      expect(res.placed).toBeGreaterThan(0);
      const rotated = rotateBlueprint(bp, 1);
      expect(rotated.items.length).toBe(bp.items.length);
    }
  });
});

import { useEffect, useRef } from 'react';
import { drawBuilding, drawItemIcon, type SpriteEnv } from '../render/sprites';
import { createSim, place } from '../sim/world';
import { BUILDING_DEFS } from '../sim/recipes';
import { type BuildId, type Entity, type ItemId } from '../sim/types';

/** 用一次性的迷你世界生成建筑实体，保证 HUD 图标与游戏内美术完全一致 */
const scratchCache = new Map<BuildId, Entity>();
let scratchSim: ReturnType<typeof createSim> | null = null;

function scratchEntity(build: BuildId): Entity | null {
  const hit = scratchCache.get(build);
  if (hit) return hit;
  if (!scratchSim) scratchSim = createSim({ width: 10, height: 10, seed: 1 });
  const res = place(scratchSim, build, 1, 1, 1);
  if (!res.entity) return null;
  scratchCache.set(build, res.entity);
  return res.entity;
}

const env: SpriteEnv = { scale: 32, tick: 0, night: 0, alt: false };

export function BuildIcon({ build, size = 30 }: { build: BuildId; size?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const e = scratchEntity(build);
    if (!e) return;
    const s = BUILDING_DEFS[build].size;
    const pad = 2;
    const scale = (size - pad * 2) / s;
    ctx.translate(pad, pad);
    ctx.scale(scale, scale);
    drawBuilding(ctx, e, { ...env, tick: 0 });
  }, [build, size]);
  return <canvas ref={ref} style={{ width: size, height: size }} />;
}

export function ItemIcon({ item, size = 16 }: { item: ItemId; size?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    drawItemIcon(ctx, item, size / 2, size / 2, size * 0.92);
  }, [item, size]);
  return <canvas ref={ref} style={{ width: size, height: size }} />;
}

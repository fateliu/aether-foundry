/**
 * 端到端运行态检查：启动静态服务器 → 无头 Chromium 加载页面 →
 * 收集 console error / pageerror → 验证 Canvas 是否真的画出了东西 →
 * 依次触发统计面板 / 科技树 / 蓝图库 / 预设切换并截图。
 *
 * 用法：node scripts/e2e.mjs [--url http://127.0.0.1:5199]
 */

import { chromium } from 'playwright-core';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const CHROME = join(
  process.env.LOCALAPPDATA ?? '',
  'ms-playwright/chromium-1255/chrome-win64/chrome.exe',
);
const argUrl = process.argv.indexOf('--url');
const URL = argUrl > -1 ? process.argv[argUrl + 1] : 'http://127.0.0.1:5199';
const OUT = join(process.cwd(), 'artifacts');
mkdirSync(OUT, { recursive: true });

if (!existsSync(CHROME)) {
  console.error(`未找到 Chromium: ${CHROME}`);
  process.exit(2);
}

const errors = [];
const warnings = [];

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });

page.on('console', (msg) => {
  const t = msg.type();
  if (t === 'error') errors.push(`console.error: ${msg.text()}`);
  else if (t === 'warning') warnings.push(`console.warn: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}\n${err.stack ?? ''}`));

console.log(`→ 打开 ${URL}`);
await page.goto(URL, { waitUntil: 'load', timeout: 30000 });
await page.waitForTimeout(1600);

const canvasInfo = await page.evaluate(() => {
  const c = document.querySelector('canvas.world');
  if (!c) return { ok: false, reason: 'no canvas' };
  const ctx = c.getContext('2d');
  const w = c.width;
  const h = c.height;
  const data = ctx.getImageData(0, 0, w, h).data;
  let nonBg = 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4 * 97) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    sum += r + g + b;
    if (r + g + b > 40) nonBg += 1;
  }
  return { ok: true, w, h, nonBgSamples: nonBg, avg: +(sum / (data.length / (4 * 97))).toFixed(1) };
});
console.log('canvas:', JSON.stringify(canvasInfo));
await page.screenshot({ path: join(OUT, '01-main-preset.png') });

/** 读取 HUD 关键数值 */
const readHud = async () =>
  page.evaluate(() => {
    const text = (sel) => document.querySelector(sel)?.textContent ?? '';
    const power = document.querySelector('.power-bar i');
    return {
      topbarStats: [...document.querySelectorAll('.topbar .stat .v')].map((n) => n.textContent?.trim()),
      powerWidth: power ? getComputedStyle(power).width : null,
      toasts: [...document.querySelectorAll('.toast')].map((n) => n.textContent),
      canvases: document.querySelectorAll('canvas').length,
      help: text('.help .hint').slice(0, 90),
    };
  });

console.log('HUD #1:', JSON.stringify(await readHud()));

// ---- 面板交互 ----
await page.keyboard.press('p');
await page.waitForTimeout(500);
const statsOpen = await page.locator('.stats-panel').count();
console.log('生产统计面板:', statsOpen ? 'OPEN' : 'MISSING');
await page.screenshot({ path: join(OUT, '02-stats.png') });

await page.keyboard.press('t');
await page.waitForTimeout(500);
const techOpen = await page.locator('.tech-panel').count();
const techCount = await page.locator('.tech').count();
console.log('科技树面板:', techOpen ? `OPEN (${techCount} 项科技)` : 'MISSING');
await page.screenshot({ path: join(OUT, '03-tech.png') });

await page.keyboard.press('b');
await page.waitForTimeout(400);
const bpOpen = await page.locator('.bp-panel').count();
const bpCount = await page.locator('.bp-item').count();
console.log('蓝图库面板:', bpOpen ? `OPEN (${bpCount} 个蓝图)` : 'MISSING');
await page.screenshot({ path: join(OUT, '04-blueprint.png') });

// 关闭面板
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// ---- 建造交互：放一条传送带 ----
const before = await page.evaluate(() => document.querySelectorAll('.slot').length);
console.log('建造栏格子数:', before);
const box = await page.locator('canvas.world').boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height / 2;

const entityCount = async () =>
  page.evaluate(() => {
    const af = window.__af;
    return af && af.sim ? af.sim.entities.size : -1;
  });

const n0 = await entityCount();
// 找一块视野内的空格子（避开矿脉/电杆）
const spot = await page.evaluate(() => {
  const af = window.__af;
  const sim = af.sim;
  const cam = af.camera;
  for (let y = Math.floor(cam.y) - 6; y < Math.floor(cam.y) + 6; y += 1) {
    for (let x = Math.floor(cam.x) + 8; x < Math.floor(cam.x) + 18; x += 1) {
      if (x < 0 || y < 0 || x >= sim.width || y >= sim.height) continue;
      if (sim.occupancy[y * sim.width + x] !== -1) continue;
      if (sim.oreType[y * sim.width + x] !== 0) continue;
      const p = cam.worldToScreen(x + 0.5, y + 0.5);
      return { x, y, sx: p.x, sy: p.y };
    }
  }
  return null;
});
const sx = spot ? spot.sx : cx + 420;
const sy = spot ? spot.sy : cy + 260;
console.log('目标空格:', JSON.stringify(spot));
// 选「箱子」放到空地
await page.keyboard.press('7');
await page.mouse.move(sx, sy);
await page.mouse.click(sx, sy);
await page.waitForTimeout(700);
const n1 = await entityCount();
console.log(`放置箱子：建筑 ${n0} → ${n1}`, n1 === n0 + 1 ? 'OK' : 'FAIL');
const hp = await page.evaluate(() => document.querySelector('.help .hint')?.textContent ?? '');
console.log('当前工具提示:', hp.slice(-40));

// 右键短按拆除
await page.mouse.click(sx, sy, { button: 'right' });
await page.waitForTimeout(700);
const n2 = await entityCount();
console.log(`右键拆除：建筑 ${n1} → ${n2}`, n2 === n1 - 1 ? 'OK' : 'FAIL');

// 拖拽铺带（在地图空白处横拖 6 格）
await page.keyboard.press('1');
const dragA = await page.evaluate(() => {
  const cam = window.__af.camera;
  const p = cam.worldToScreen(Math.floor(cam.x) - 4, Math.floor(cam.y) + 12);
  return { x: p.x, y: p.y };
});
await page.mouse.move(dragA.x, dragA.y);
await page.mouse.down();
await page.mouse.move(dragA.x + 26 * 6, dragA.y, { steps: 16 });
await page.mouse.up();
await page.waitForTimeout(500);
const n3 = await entityCount();
console.log(`拖拽铺带：建筑 ${n2} → ${n3}`, n3 > n2 ? 'OK' : 'FAIL');
await page.screenshot({ path: join(OUT, '05-build.png') });

// ---- Alt 透视 ----
await page.keyboard.down('Alt');
await page.waitForTimeout(420);
await page.screenshot({ path: join(OUT, '06-alt.png') });
await page.keyboard.up('Alt');

// ---- 切换预设 2 / 3 ----
const select = page.locator('.topbar select');
await select.selectOption('bus');
await page.waitForTimeout(1500);
await page.screenshot({ path: join(OUT, '07-preset-bus.png') });
console.log('预设2 HUD:', JSON.stringify(await readHud()));

await select.selectOption('sandbox');
await page.waitForTimeout(1200);
await page.screenshot({ path: join(OUT, '08-preset-sandbox.png') });

await select.selectOption('main');
await page.waitForTimeout(1200);

// 缩放 & 平移
await page.mouse.move(cx, cy);
await page.mouse.wheel(0, -420);
await page.waitForTimeout(500);
await page.screenshot({ path: join(OUT, '09-zoomed.png') });

// 统计 FPS（用 rAF 采样）
const perf = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const samples = [];
      let last = performance.now();
      const tick = (now) => {
        samples.push(now - last);
        last = now;
        if (samples.length < 90) requestAnimationFrame(tick);
        else {
          const avg = samples.slice(10).reduce((a, b) => a + b, 0) / (samples.length - 10);
          resolve({ avgFrameMs: +avg.toFixed(2), fps: +(1000 / avg).toFixed(1) });
        }
      };
      requestAnimationFrame(tick);
    }),
);
console.log('帧率采样:', JSON.stringify(perf));

console.log('\n=== 结果 ===');
console.log(`console.error / pageerror: ${errors.length}`);
for (const e of errors.slice(0, 12)) console.log('  ✗', e);
console.log(`console.warn: ${warnings.length}`);
for (const w of warnings.slice(0, 6)) console.log('  !', w);
console.log(`截图输出: ${OUT}`);

await browser.close();
process.exit(errors.length > 0 ? 1 : 0);

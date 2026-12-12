import { useEffect, useRef } from 'react';

export interface Series {
  label: string;
  color: string;
  values: number[];
  dashed?: boolean;
}

interface Props {
  series: Series[];
  height?: number;
  /** 纵轴最大值；不给则自适应 */
  max?: number;
  /** 纵轴单位后缀 */
  unit?: string;
  /** 横轴标签（最多 3 个） */
  xLabels?: string[];
  fill?: boolean;
}

/** 平滑折线图：带渐变填充、网格、自适应刻度 */
export function LineChart({ series, height = 132, max, unit = '', xLabels = [], fill = true }: Props) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 40;
    const padR = 8;
    const padT = 10;
    const padB = 16;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    let peak = max ?? 1;
    if (max === undefined) {
      for (const s of series) for (const v of s.values) if (Number.isFinite(v) && v > peak) peak = v;
      peak *= 1.18;
    }
    const nicePeak = niceCeil(peak);

    // 网格
    ctx.strokeStyle = 'rgba(120,180,220,0.13)';
    ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k += 1) {
      const y = padT + (plotH * k) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }
    // 刻度文字
    ctx.fillStyle = 'rgba(150,190,220,0.72)';
    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k += 1) {
      const y = padT + (plotH * k) / 4;
      const v = nicePeak * (1 - k / 4);
      ctx.fillText(fmtTick(v, unit), padL - 6, y);
    }
    if (xLabels.length > 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = 'rgba(140,180,210,0.55)';
      ctx.fillText(xLabels[0], padL, h - 4);
      if (xLabels.length > 1) {
        ctx.textAlign = 'center';
        ctx.fillText(xLabels[Math.floor(xLabels.length / 2)], padL + plotW / 2, h - 4);
      }
      if (xLabels.length > 2) {
        ctx.textAlign = 'right';
        ctx.fillText(xLabels[xLabels.length - 1], w - padR, h - 4);
      }
    }

    const count = Math.max(...series.map((s) => s.values.length), 2);
    const px = (i: number) => padL + (plotW * i) / Math.max(1, count - 1);
    const py = (v: number) => padT + plotH * (1 - Math.min(1, Math.max(0, v / nicePeak)));

    for (const s of series) {
      if (s.values.length === 0) continue;
      ctx.beginPath();
      for (let i = 0; i < s.values.length; i += 1) {
        const x = px(i);
        const y = py(s.values[i]);
        if (i === 0) ctx.moveTo(x, y);
        else {
          const prevX = px(i - 1);
          const prevY = py(s.values[i - 1]);
          const cx = (prevX + x) / 2;
          ctx.bezierCurveTo(cx, prevY, cx, y, x, y);
        }
      }
      if (fill) {
        ctx.save();
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, hexA(s.color, 0.28));
        grad.addColorStop(1, hexA(s.color, 0));
        ctx.fillStyle = grad;
        ctx.lineTo(px(s.values.length - 1), padT + plotH);
        ctx.lineTo(padL, padT + plotH);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        // 重新描线
        ctx.beginPath();
        for (let i = 0; i < s.values.length; i += 1) {
          const x = px(i);
          const y = py(s.values[i]);
          if (i === 0) ctx.moveTo(x, y);
          else {
            const prevX = px(i - 1);
            const prevY = py(s.values[i - 1]);
            const cx = (prevX + x) / 2;
            ctx.bezierCurveTo(cx, prevY, cx, y, x, y);
          }
        }
      }
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.8;
      if (s.dashed) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 最后一个点的光点
    for (const s of series) {
      if (s.values.length === 0) continue;
      const x = px(s.values.length - 1);
      const y = py(s.values[s.values.length - 1]);
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = hexA(s.color, 0.22);
      ctx.fill();
    }
  }, [series, height, max, unit, xLabels, fill]);

  return <canvas ref={ref} className="chart" style={{ height }} />;
}

function niceCeil(v: number): number {
  if (v <= 1) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = Math.pow(10, exp);
  const n = v / base;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * base;
}

function fmtTick(v: number, unit: string): string {
  if (v >= 10000) return `${(v / 1000).toFixed(0)}k${unit}`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k${unit}`;
  if (v >= 10) return `${v.toFixed(0)}${unit}`;
  if (v >= 1) return `${v.toFixed(1)}${unit}`;
  return `${v.toFixed(2)}${unit}`;
}

function hexA(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

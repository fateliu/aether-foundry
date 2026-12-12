/**
 * 相机：平滑平移、以鼠标为中心缩放、世界 ↔ 屏幕坐标变换、视口剔除矩形。
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const MIN_ZOOM = 12;
export const MAX_ZOOM = 96;

export class Camera {
  /** 视口中心的世界坐标（格） */
  x = 48;
  y = 42;
  /** 目标值，用于平滑 */
  private tx = 48;
  private ty = 42;
  zoom = 32;
  private tzoom = 32;
  width = 800;
  height = 600;
  /** 是否启用平滑跟随 */
  smooth = true;

  setViewport(w: number, h: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
  }

  /** 立即跳转 */
  jumpTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.tx = x;
    this.ty = y;
  }

  centerOn(x: number, y: number): void {
    this.tx = x;
    this.ty = y;
    if (!this.smooth) this.jumpTo(x, y);
  }

  panScreen(dx: number, dy: number): void {
    this.tx -= dx / this.zoom;
    this.ty -= dy / this.zoom;
    if (!this.smooth) {
      this.x = this.tx;
      this.y = this.ty;
    }
  }

  /** 以屏幕点为中心缩放 */
  zoomAt(sx: number, sy: number, deltaY: number): void {
    const before = this.screenToWorld(sx, sy);
    const factor = Math.pow(1.0015, -deltaY);
    this.tzoom = clamp(this.tzoom * factor, MIN_ZOOM, MAX_ZOOM);
    this.zoom = this.tzoom;
    const after = this.screenToWorld(sx, sy);
    this.tx += before.x - after.x;
    this.ty += before.y - after.y;
    if (!this.smooth) {
      this.x = this.tx;
      this.y = this.ty;
    }
  }

  setZoom(z: number): void {
    this.zoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
    this.tzoom = this.zoom;
  }

  update(dt: number): void {
    if (!this.smooth) {
      this.x = this.tx;
      this.y = this.ty;
      this.zoom = this.tzoom;
      return;
    }
    const k = 1 - Math.pow(0.0016, Math.min(dt, 0.1));
    this.x += (this.tx - this.x) * k;
    this.y += (this.ty - this.y) * k;
    this.zoom += (this.tzoom - this.zoom) * k;
  }

  clampToBounds(worldW: number, worldH: number): void {
    const halfW = this.width / 2 / this.zoom;
    const halfH = this.height / 2 / this.zoom;
    const minX = Math.min(halfW - 2, worldW - halfW + 2);
    const minY = Math.min(halfH - 2, worldH - halfH + 2);
    this.tx = clamp(this.tx, minX, Math.max(minX, worldW - halfW + 2));
    this.ty = clamp(this.ty, minY, Math.max(minY, worldH - halfH + 2));
    if (!this.smooth) {
      this.x = this.tx;
      this.y = this.ty;
    }
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.width / 2) / this.zoom + this.x,
      y: (sy - this.height / 2) / this.zoom + this.y,
    };
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: (wx - this.x) * this.zoom + this.width / 2,
      y: (wy - this.y) * this.zoom + this.height / 2,
    };
  }

  /** 视口覆盖的格子范围（带 1 格余量，用于剔除） */
  visibleRect(worldW: number, worldH: number): Rect {
    const halfW = this.width / 2 / this.zoom;
    const halfH = this.height / 2 / this.zoom;
    return {
      x0: Math.max(0, Math.floor(this.x - halfW) - 1),
      y0: Math.max(0, Math.floor(this.y - halfH) - 1),
      x1: Math.min(worldW - 1, Math.ceil(this.x + halfW) + 1),
      y1: Math.min(worldH - 1, Math.ceil(this.y + halfH) + 1),
    };
  }

  /** 应用变换到 canvas（只在绘制世界层时调用） */
  applyTransform(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }
}

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

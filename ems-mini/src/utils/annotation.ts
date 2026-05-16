// 坐标用归一化 [0,1]，保证 PC↔小程序↔合成 PNG 三端渲染对齐

/** 标注数据顶层结构 — 与后端 schemas/homework.ts 完全对齐 */
export interface AnnotationData {
  version: 1;
  imageWidth: number; // 原图像素宽
  imageHeight: number; // 原图像素高
  shapes: AnnotationShape[];
}

export type AnnotationShape =
  | { id: string; type: "stroke"; color: string; width: number; points: [number, number][] }
  | { id: string; type: "tick"; x: number; y: number; size: number; color: string }
  | { id: string; type: "halftick"; x: number; y: number; size: number; color: string }
  | { id: string; type: "cross"; x: number; y: number; size: number; color: string }
  | { id: string; type: "circle"; x: number; y: number; rx: number; ry: number; color: string };

export type ToolType = "stroke" | "tick" | "halftick" | "cross" | "circle";

export const ANNOTATION_COLOR = "#ff0000";
export const STROKE_WIDTH_NORM = 0.005; // 归一化笔粗：canvas 宽 0.5%
export const ICON_SIZE_NORM = 0.08; // 戳子默认大小

let _idCounter = 0;
export function newShapeId(): string {
  _idCounter += 1;
  return `s${Date.now().toString(36)}-${_idCounter}`;
}

/**
 * 渲染单个 shape 到 canvas 2d context。
 * w/h 为 canvas 物理像素，shape 坐标会按此映射回去。
 */
export function renderShape(
  ctx: CanvasRenderingContext2D,
  shape: AnnotationShape,
  w: number,
  h: number,
): void {
  ctx.save();
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (shape.type) {
    case "stroke": {
      if (shape.points.length === 0) break;
      ctx.lineWidth = Math.max(2, shape.width * w);
      ctx.beginPath();
      const [x0, y0] = shape.points[0];
      ctx.moveTo(x0 * w, y0 * h);
      for (let i = 1; i < shape.points.length; i += 1) {
        const [x, y] = shape.points[i];
        ctx.lineTo(x * w, y * h);
      }
      ctx.stroke();
      break;
    }
    case "tick": {
      const cx = shape.x * w;
      const cy = shape.y * h;
      const s = shape.size * w;
      ctx.lineWidth = Math.max(3, s * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.45, cy + s * 0.05);
      ctx.lineTo(cx - s * 0.1, cy + s * 0.4);
      ctx.lineTo(cx + s * 0.5, cy - s * 0.4);
      ctx.stroke();
      break;
    }
    case "halftick": {
      // 完整对号 + 中部一道短横划线，语义"一半对一半错"
      const cx = shape.x * w;
      const cy = shape.y * h;
      const s = shape.size * w;
      ctx.lineWidth = Math.max(3, s * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.45, cy + s * 0.05);
      ctx.lineTo(cx - s * 0.1, cy + s * 0.4);
      ctx.lineTo(cx + s * 0.5, cy - s * 0.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.05, cy + s * 0.1);
      ctx.lineTo(cx + s * 0.75, cy + s * 0.1);
      ctx.stroke();
      break;
    }
    case "cross": {
      const cx = shape.x * w;
      const cy = shape.y * h;
      const s = shape.size * w;
      ctx.lineWidth = Math.max(3, s * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.4, cy - s * 0.4);
      ctx.lineTo(cx + s * 0.4, cy + s * 0.4);
      ctx.moveTo(cx + s * 0.4, cy - s * 0.4);
      ctx.lineTo(cx - s * 0.4, cy + s * 0.4);
      ctx.stroke();
      break;
    }
    case "circle": {
      const cx = shape.x * w;
      const cy = shape.y * h;
      const rx = shape.rx * w;
      const ry = shape.ry * h;
      ctx.lineWidth = Math.max(3, Math.min(rx, ry) * 0.12);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

/** 批量渲染所有 shapes（按顺序） */
export function renderShapes(
  ctx: CanvasRenderingContext2D,
  shapes: AnnotationShape[],
  w: number,
  h: number,
): void {
  for (const s of shapes) renderShape(ctx, s, w, h);
}

/** 安全解析 annotations JSON 字符串；非法/空都返回 null */
export function parseAnnotations(raw: string | null | undefined): AnnotationData | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (obj?.version === 1 && Array.isArray(obj.shapes)) return obj as AnnotationData;
    return null;
  } catch {
    return null;
  }
}

/** 简单 throttle，按时间窗口节流（密集笔触场景） */
export function throttle<T extends (...args: never[]) => void>(fn: T, ms: number): T {
  let last = 0;
  return ((...args: never[]) => {
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      fn(...args);
    }
  }) as T;
}

"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Check, X as XIcon, Circle as CircleIcon, Pencil, Undo2, Trash2 } from "lucide-react";
import type { AnnotationData, AnnotationShape } from "@/schemas/homework";

export type { AnnotationData, AnnotationShape };
export type ToolType = "tick" | "halftick" | "cross" | "circle" | "stroke";

interface Props {
  imageUrl: string;
  initialAnnotations?: AnnotationData | null;
  saving?: boolean;
  onCancel: () => void;
  onSave: (data: AnnotationData, blob: Blob) => void | Promise<void>;
}

const COLOR = "#ff0000";
const STROKE_WIDTH_NORM = 0.005;
const ICON_SIZE_NORM = 0.08;

function newId(): string {
  return `s${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;
}

function drawShape(ctx: CanvasRenderingContext2D, s: AnnotationShape, w: number, h: number) {
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (s.type) {
    case "stroke": {
      if (s.points.length === 0) break;
      ctx.lineWidth = Math.max(2, s.width * w);
      ctx.beginPath();
      ctx.moveTo(s.points[0][0] * w, s.points[0][1] * h);
      for (let i = 1; i < s.points.length; i += 1) ctx.lineTo(s.points[i][0] * w, s.points[i][1] * h);
      ctx.stroke();
      break;
    }
    case "tick": {
      const cx = s.x * w, cy = s.y * h, sz = s.size * w;
      ctx.lineWidth = Math.max(3, sz * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx - sz * 0.45, cy + sz * 0.05);
      ctx.lineTo(cx - sz * 0.1, cy + sz * 0.4);
      ctx.lineTo(cx + sz * 0.5, cy - sz * 0.4);
      ctx.stroke();
      break;
    }
    case "halftick": {
      // 完整对号 + 中部一道短横划线，语义"一半对一半错"
      const cx = s.x * w, cy = s.y * h, sz = s.size * w;
      ctx.lineWidth = Math.max(3, sz * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx - sz * 0.45, cy + sz * 0.05);
      ctx.lineTo(cx - sz * 0.1, cy + sz * 0.4);
      ctx.lineTo(cx + sz * 0.5, cy - sz * 0.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + sz * 0.05, cy + sz * 0.1);
      ctx.lineTo(cx + sz * 0.75, cy + sz * 0.1);
      ctx.stroke();
      break;
    }
    case "cross": {
      const cx = s.x * w, cy = s.y * h, sz = s.size * w;
      ctx.lineWidth = Math.max(3, sz * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx - sz * 0.4, cy - sz * 0.4); ctx.lineTo(cx + sz * 0.4, cy + sz * 0.4);
      ctx.moveTo(cx + sz * 0.4, cy - sz * 0.4); ctx.lineTo(cx - sz * 0.4, cy + sz * 0.4);
      ctx.stroke();
      break;
    }
    case "circle": {
      const cx = s.x * w, cy = s.y * h, rx = s.rx * w, ry = s.ry * h;
      ctx.lineWidth = Math.max(3, Math.min(rx, ry) * 0.12);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

export function AnnotationCanvas({ imageUrl, initialAnnotations, saving, onCancel, onSave }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const shapesRef = useRef<AnnotationShape[]>([]);
  const drawingRef = useRef<AnnotationShape | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, imgW: 0, imgH: 0 });

  const [tool, setTool] = useState<ToolType>("tick");
  const [shapesCount, setShapesCount] = useState(0); // 触发重渲染按钮 disabled
  const toolRef = useRef<ToolType>("tick");
  useEffect(() => { toolRef.current = tool; }, [tool]);

  const repaint = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const s of shapesRef.current) drawShape(ctx, s, w, h);
    if (drawingRef.current) drawShape(ctx, drawingRef.current, w, h);
  }, []);

  // 加载图 + 初始化 canvas
  useEffect(() => {
    if (!imageUrl) return;
    const img = new Image();
    // 跨域：七牛 CDN 已经签名，canvas 导出需要 CORS（七牛默认放行）
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imgRef.current = img;
      const canvas = canvasRef.current;
      if (!canvas) return;
      // 目标 css 显示尺寸：限制最大宽 720，按图片比例算
      const maxW = 720;
      const ratio = img.naturalWidth / img.naturalHeight;
      const cssW = Math.min(maxW, img.naturalWidth);
      const cssH = cssW / ratio;
      sizeRef.current = { w: cssW, h: cssH, imgW: img.naturalWidth, imgH: img.naturalHeight };
      // 物理像素：dpr 提高清晰度
      const dpr = window.devicePixelRatio || 1;
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.scale(dpr, dpr);
      // 回显初始 shapes
      if (initialAnnotations?.shapes?.length) {
        shapesRef.current = initialAnnotations.shapes.slice();
        setShapesCount(shapesRef.current.length);
      }
      repaint();
    };
    img.onerror = () => { console.warn("批注：图片加载失败", imageUrl); };
    img.src = imageUrl;
  }, [imageUrl, initialAnnotations, repaint]);

  // 鼠标坐标 → 归一化
  function getNormPos(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    // offsetX/Y 是浏览器内置算好的相对 target 元素坐标，能正确处理 Dialog transform / 滚动 / 浏览器 zoom
    const native = e.nativeEvent as PointerEvent;
    const x = (typeof native.offsetX === "number" ? native.offsetX : e.clientX - rect.left) / rect.width;
    const y = (typeof native.offsetY === "number" ? native.offsetY : e.clientY - rect.top) / rect.height;
    return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = getNormPos(e);
    const cur = toolRef.current;
    if (cur === "stroke") {
      drawingRef.current = { id: newId(), type: "stroke", color: COLOR, width: STROKE_WIDTH_NORM, points: [[x, y]] };
    } else {
      let s: AnnotationShape;
      if (cur === "tick" || cur === "halftick" || cur === "cross") s = { id: newId(), type: cur, x, y, size: ICON_SIZE_NORM, color: COLOR };
      else s = { id: newId(), type: "circle", x, y, rx: ICON_SIZE_NORM, ry: ICON_SIZE_NORM, color: COLOR };
      shapesRef.current = [...shapesRef.current, s];
      setShapesCount(shapesRef.current.length);
      repaint();
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (toolRef.current !== "stroke" || !drawingRef.current) return;
    const cur = drawingRef.current;
    if (cur.type !== "stroke") return;
    const [x, y] = getNormPos(e);
    cur.points.push([x, y]);
    repaint();
  }

  function onPointerUp() {
    const cur = drawingRef.current;
    if (cur?.type === "stroke" && cur.points.length >= 2) {
      shapesRef.current = [...shapesRef.current, cur];
      setShapesCount(shapesRef.current.length);
    }
    drawingRef.current = null;
    repaint();
  }

  function undo() {
    if (shapesRef.current.length === 0) return;
    shapesRef.current = shapesRef.current.slice(0, -1);
    setShapesCount(shapesRef.current.length);
    repaint();
  }

  function clearAll() {
    if (shapesRef.current.length === 0) return;
    if (!confirm("清空所有批注？")) return;
    shapesRef.current = [];
    setShapesCount(0);
    repaint();
  }

  async function handleSave() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
    if (!blob) {
      alert("画布导出失败");
      return;
    }
    const data: AnnotationData = {
      version: 1,
      imageWidth: Math.round(sizeRef.current.imgW),
      imageHeight: Math.round(sizeRef.current.imgH),
      shapes: shapesRef.current.slice(),
    };
    await onSave(data, blob);
  }

  const tools: { id: ToolType; icon: React.ReactNode; label: string }[] = [
    { id: "tick", icon: <Check className="h-4 w-4" />, label: "勾" },
    { id: "halftick", icon: <span className="text-base leading-none">⍻</span>, label: "半对" },
    { id: "cross", icon: <XIcon className="h-4 w-4" />, label: "叉" },
    { id: "circle", icon: <CircleIcon className="h-4 w-4" />, label: "圈" },
    { id: "stroke", icon: <Pencil className="h-4 w-4" />, label: "笔" },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2 items-center">
        {tools.map((t) => (
          <Button key={t.id} size="sm" variant={tool === t.id ? "default" : "outline"} onClick={() => setTool(t.id)}>
            {t.icon}<span className="ml-1">{t.label}</span>
          </Button>
        ))}
        <div className="flex-1" />
        <Button size="sm" variant="outline" onClick={undo} disabled={shapesCount === 0}>
          <Undo2 className="h-4 w-4 mr-1" />撤销
        </Button>
        <Button size="sm" variant="outline" onClick={clearAll} disabled={shapesCount === 0}>
          <Trash2 className="h-4 w-4 mr-1" />清空
        </Button>
      </div>

      <div className="flex justify-center bg-neutral-100 rounded p-3 overflow-auto">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="rounded shadow-sm cursor-crosshair touch-none"
        />
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="outline" onClick={onCancel} disabled={saving}>取消</Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? "保存中…" : "保存批注"}
        </Button>
      </div>
    </div>
  );
}

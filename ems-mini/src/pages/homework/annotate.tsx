/** 教师端全屏图片批注页：路由 ?attId=xxx，canvasToTempFilePath → 七牛直传 → PUT annotate */
import { useEffect, useRef, useState, useCallback } from "react";
import { View, Text, Canvas } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { request } from "../../utils/request";
import { uploadFile } from "../../utils/upload";
import {
  type AnnotationData,
  type AnnotationShape,
  type ToolType,
  ANNOTATION_COLOR,
  STROKE_WIDTH_NORM,
  ICON_SIZE_NORM,
  newShapeId,
  parseAnnotations,
  renderShapes,
} from "../../utils/annotation";
import "./annotate.scss";

const CANVAS_ID = "annotate-canvas";

type Att = {
  id: string;
  fileUrl: string;
  width?: number;
  height?: number;
  annotations?: string | null;
};

export default function AnnotatePage() {
  const [tool, setTool] = useState<ToolType>("tick");
  const [shapes, setShapes] = useState<AnnotationShape[]>([]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });

  // ref：避免 touchMove 闭包陈旧
  const attRef = useRef<Att | null>(null);
  const canvasRef = useRef<any>(null); // 微信 canvas node
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const bgImgRef = useRef<any>(null); // 底图 Image 实例，撤销/清空时同步重绘不再异步拉图
  const shapesRef = useRef<AnnotationShape[]>([]);
  const toolRef = useRef<ToolType>("tick");
  const drawingRef = useRef<AnnotationShape | null>(null);
  const lastMoveAtRef = useRef(0); // touchMove 节流
  const dprRef = useRef(1);

  useEffect(() => { shapesRef.current = shapes; }, [shapes]);
  useEffect(() => { toolRef.current = tool; }, [tool]);

  // ====== 数据加载 ======
  const loadAttachment = useCallback(async (attId: string) => {
    const res = await request<Att>({
      url: `/api/wechat/mini/homework-attachments/${attId}`,
    });
    if (!res.success || !res.data) {
      Taro.showToast({ title: "加载失败", icon: "none" });
      return null;
    }
    return res.data;
  }, []);

  // ====== Canvas 初始化 + 图片绘制 ======
  const initCanvasWith = useCallback(async (att: Att) => {
    const sys = Taro.getSystemInfoSync();
    const dpr = sys.pixelRatio || 2;
    dprRef.current = dpr;
    const screenW = sys.windowWidth;
    const screenH = sys.windowHeight - 280; // 留底部工具栏

    const imgW = att.width || 800;
    const imgH = att.height || 600;
    const ratio = imgW / imgH;
    let cssW = screenW;
    let cssH = cssW / ratio;
    if (cssH > screenH) {
      cssH = screenH;
      cssW = cssH * ratio;
    }
    setCanvasSize({ w: cssW, h: cssH });

    // 等 setCanvasSize 触发的渲染落到 DOM 后再拿 canvas node
    await new Promise((r) => setTimeout(r, 50));
    const node: any = await new Promise((resolve) => {
      Taro.createSelectorQuery()
        .select(`#${CANVAS_ID}`)
        .fields({ node: true, size: true })
        .exec((res: any[]) => resolve(res?.[0]?.node));
    });
    if (!node) {
      Taro.showToast({ title: "Canvas 初始化失败", icon: "none" });
      return;
    }
    canvasRef.current = node;
    node.width = cssW * dpr;
    node.height = cssH * dpr;
    const ctx = node.getContext("2d") as CanvasRenderingContext2D;
    ctx.scale(dpr, dpr);
    ctxRef.current = ctx;

    // 缓存 bgImg 实例，撤销/清空可同步重绘，不再异步拉图
    await new Promise<void>((resolve) => {
      const img = (node as any).createImage();
      img.onload = () => {
        bgImgRef.current = img;
        ctx.drawImage(img, 0, 0, cssW, cssH);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = att.fileUrl;
    });

    const initial = parseAnnotations(att.annotations);
    if (initial?.shapes?.length) {
      setShapes(initial.shapes);
      shapesRef.current = initial.shapes;
      renderShapes(ctx, initial.shapes, cssW, cssH);
    }
  }, []);

  const redraw = useCallback(() => {
    const ctx = ctxRef.current;
    const bg = bgImgRef.current;
    if (!ctx || !bg) return;
    const { w, h } = canvasSize;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(bg, 0, 0, w, h);
    renderShapes(ctx, shapesRef.current, w, h);
    if (drawingRef.current) renderShapes(ctx, [drawingRef.current], w, h);
  }, [canvasSize]);

  // 增量追加，不擦底图
  const drawShapeIncremental = useCallback((shape: AnnotationShape) => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    renderShapes(ctx, [shape], canvasSize.w, canvasSize.h);
  }, [canvasSize]);

  // 小程序 native canvas 触摸事件 touches[0] 已提供相对 currentTarget 的 x/y，无需再算 rect 偏移
  function readTouchPos(e: any): [number, number] | null {
    const t = e.touches?.[0] || e.changedTouches?.[0];
    if (!t || !canvasSize.w || !canvasSize.h) return null;
    const x = (typeof t.x === "number" ? t.x : t.clientX) / canvasSize.w;
    const y = (typeof t.y === "number" ? t.y : t.clientY) / canvasSize.h;
    return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
  }

  const onTouchStart = useCallback((e: any) => {
    const pos = readTouchPos(e);
    if (!pos) return;
    const [x, y] = pos;
    const cur = toolRef.current;
    if (cur === "stroke") {
      drawingRef.current = {
        id: newShapeId(), type: "stroke", color: ANNOTATION_COLOR,
        width: STROKE_WIDTH_NORM, points: [[x, y]],
      };
    } else {
      let shape: AnnotationShape;
      if (cur === "tick" || cur === "halftick" || cur === "cross") {
        shape = { id: newShapeId(), type: cur, x, y, size: ICON_SIZE_NORM, color: ANNOTATION_COLOR };
      } else {
        shape = { id: newShapeId(), type: "circle", x, y, rx: ICON_SIZE_NORM, ry: ICON_SIZE_NORM, color: ANNOTATION_COLOR };
      }
      const next = [...shapesRef.current, shape];
      shapesRef.current = next;
      setShapes(next);
      drawShapeIncremental(shape);
    }
  }, [canvasSize, drawShapeIncremental]);

  const onTouchMove = useCallback((e: any) => {
    if (toolRef.current !== "stroke") return;
    const cur = drawingRef.current;
    if (!cur || cur.type !== "stroke") return;
    const now = Date.now();
    if (now - lastMoveAtRef.current < 16) return;
    lastMoveAtRef.current = now;
    const pos = readTouchPos(e);
    if (!pos) return;
    const [x, y] = pos;
    cur.points.push([x, y]);
    // 只画新增的一段，避免每帧全量重绘
    const ctx = ctxRef.current;
    if (ctx && cur.points.length >= 2) {
      const [px, py] = cur.points[cur.points.length - 2];
      ctx.save();
      ctx.strokeStyle = cur.color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(2, cur.width * canvasSize.w);
      ctx.beginPath();
      ctx.moveTo(px * canvasSize.w, py * canvasSize.h);
      ctx.lineTo(x * canvasSize.w, y * canvasSize.h);
      ctx.stroke();
      ctx.restore();
    }
  }, [canvasSize]);

  const onTouchEnd = useCallback(() => {
    if (toolRef.current !== "stroke") return;
    const cur = drawingRef.current;
    if (!cur || cur.type !== "stroke") return;
    if (cur.points.length >= 2) {
      const next = [...shapesRef.current, cur];
      shapesRef.current = next;
      setShapes(next);
    }
    drawingRef.current = null;
  }, []);

  // ====== 工具栏操作 ======
  const undo = useCallback(() => {
    if (!shapesRef.current.length) return;
    const next = shapesRef.current.slice(0, -1);
    shapesRef.current = next;
    setShapes(next);
    redraw();
  }, [redraw]);

  const clearAll = useCallback(() => {
    if (!shapesRef.current.length) return;
    Taro.showModal({
      title: "提示", content: "清空所有批注？",
      success: (r) => {
        if (r.confirm) {
          shapesRef.current = [];
          setShapes([]);
          redraw();
        }
      },
    });
  }, [redraw]);

  const handleSave = useCallback(async () => {
    const att = attRef.current;
    const node = canvasRef.current;
    if (!att || !node) return;
    if (saving) return;
    setSaving(true);
    try {
      const tmpPath: string = await new Promise((resolve, reject) => {
        Taro.canvasToTempFilePath({
          canvas: node,
          fileType: "png",
          success: (r) => resolve(r.tempFilePath),
          fail: (err) => reject(err),
        });
      });

      const up = await uploadFile(tmpPath, "homework/annotated");

      const body = {
        annotations: {
          version: 1 as const,
          imageWidth: Math.round(att.width || canvasSize.w),
          imageHeight: Math.round(att.height || canvasSize.h),
          shapes: shapesRef.current,
        },
        annotatedFileKey: up.key,
        annotatedFileUrl: up.url,
      };
      const res = await request({
        url: `/api/wechat/mini/homework-attachments/${att.id}/annotate`,
        method: "PUT",
        data: body,
      });
      if (res.success) {
        Taro.showToast({ title: "已保存", icon: "success" });
        setTimeout(() => Taro.navigateBack(), 800);
      } else {
        Taro.showToast({ title: res.error?.message || "保存失败", icon: "none" });
      }
    } catch (e) {
      Taro.showToast({ title: e instanceof Error ? e.message : "保存失败", icon: "none" });
    } finally {
      setSaving(false);
    }
  }, [saving, canvasSize]);

  // ====== 启动 ======
  useEffect(() => {
    const params = Taro.getCurrentInstance()?.router?.params || {};
    const attId = params.attId as string;
    if (!attId) {
      Taro.showToast({ title: "缺少 attId", icon: "none" });
      return;
    }
    (async () => {
      const att = await loadAttachment(attId);
      if (!att) return;
      attRef.current = att;
      await initCanvasWith(att);
      setLoading(false);
    })();
  }, [loadAttachment, initCanvasWith]);

  const tools: { id: ToolType; icon: string; label: string }[] = [
    { id: "tick", icon: "✓", label: "勾" },
    { id: "halftick", icon: "⍻", label: "半对" },
    { id: "cross", icon: "✗", label: "叉" },
    { id: "circle", icon: "○", label: "圈" },
    { id: "stroke", icon: "✎", label: "笔" },
  ];

  return (
    <View className="annotate-page">
      <View className="canvas-wrap">
        <Canvas
          type="2d"
          id={CANVAS_ID}
          canvasId={CANVAS_ID}
          className="anno-canvas"
          style={{ width: `${canvasSize.w}px`, height: `${canvasSize.h}px` }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          disableScroll
        />
        {loading && <Text className="loading">加载中…</Text>}
      </View>

      <View className="toolbar">
        <View className="tool-row">
          {tools.map((t) => (
            <View
              key={t.id}
              className={`tool-btn ${tool === t.id ? "active" : ""}`}
              onClick={() => setTool(t.id)}
            >
              <Text className="icon">{t.icon}</Text>
              <Text className="label">{t.label}</Text>
            </View>
          ))}
        </View>

        <View className="action-row">
          <View
            className={`action-btn secondary ${shapes.length === 0 ? "disabled" : ""}`}
            onClick={shapes.length === 0 ? undefined : undo}
          >
            <Text>撤销</Text>
          </View>
          <View
            className={`action-btn danger ${shapes.length === 0 ? "disabled" : ""}`}
            onClick={shapes.length === 0 ? undefined : clearAll}
          >
            <Text>清空</Text>
          </View>
          <View
            className={`action-btn primary ${saving ? "disabled" : ""}`}
            onClick={saving ? undefined : handleSave}
          >
            <Text>{saving ? "保存中…" : "保存批注"}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

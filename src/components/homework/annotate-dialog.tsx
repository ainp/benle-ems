"use client";

import { useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { AnnotationCanvas, type AnnotationData } from "./annotation-canvas";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 附件 id（HomeworkAttachment.id） */
  attachmentId: string;
  /** 原图签名 URL（来自 attachment.fileUrl，已经过 signAttachmentUrl） */
  imageUrl: string;
  /** DB 里 annotations 字段的原始 JSON 字符串（未解析） */
  initialAnnotationsRaw?: string | null;
  /** 保存成功回调，父组件用于刷新列表 */
  onSaved: (data: { annotatedFileKey: string; annotatedFileUrl: string }) => void;
}

function parseInitial(raw: string | null | undefined): AnnotationData | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (obj?.version === 1 && Array.isArray(obj.shapes)) return obj as AnnotationData;
  } catch { /* ignore */ }
  return null;
}

export function AnnotateDialog({ open, onOpenChange, attachmentId, imageUrl, initialAnnotationsRaw, onSaved }: Props) {
  const [saving, setSaving] = useState(false);
  const initial = parseInitial(initialAnnotationsRaw);

  async function handleSave(data: AnnotationData, blob: Blob) {
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append("file", new File([blob], `annotated-${attachmentId}-${Date.now()}.png`, { type: "image/png" }));
      fd.append("folder", "homework/annotated");
      const upRes = await fetch("/api/upload", { method: "POST", body: fd });
      const upJson = await upRes.json();
      if (!upJson.success) throw new Error(upJson.error?.message || "上传失败");
      const { key, url } = upJson.data as { key: string; url: string };

      const annoRes = await fetch(`/api/homework-attachments/${attachmentId}/annotate`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          annotations: data,
          annotatedFileKey: key,
          annotatedFileUrl: url,
        }),
      });
      const annoJson = await annoRes.json();
      if (!annoJson.success) throw new Error(annoJson.error?.message || "保存失败");

      toast.success("批注已保存");
      onSaved({ annotatedFileKey: key, annotatedFileUrl: url });
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) onOpenChange(v); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>批注图片</DialogTitle>
          <DialogDescription>
            选工具后在图片上点击或拖动绘制；保存后家长端将看到批注后的合成图。
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AnnotationCanvas
            imageUrl={imageUrl}
            initialAnnotations={initial}
            saving={saving}
            onCancel={() => onOpenChange(false)}
            onSave={handleSave}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

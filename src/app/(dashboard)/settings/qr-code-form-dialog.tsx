"use client";

/**
 * 应急码新增/编辑表单弹窗
 */

import { useState, useEffect, useRef, useId } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Upload } from "lucide-react";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { uploadImage } from "@/lib/upload";

interface QrCodeRow {
  id: string;
  campusId: string;
  name: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: QrCodeRow | null;
  onSuccess: () => void;
}

export function QrCodeFormDialog({ open, onOpenChange, editing, onSuccess }: Props) {
  const { mutate } = useMutation();
  const [campusId, setCampusId] = useState("");
  const [name, setName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [campuses, setCampuses] = useState<Array<{ id: string; name: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();

  // 加载校区列表
  useEffect(() => {
    if (open) {
      fetch("/api/campuses?simple=true")
        .then((r) => r.json())
        .then((j) => { if (j.success) setCampuses(j.data || []); });
    }
  }, [open]);

  // 填充编辑数据
  useEffect(() => {
    if (editing) {
      setCampusId(editing.campusId);
      setName(editing.name);
      setImageUrl(editing.imageUrl);
    } else {
      setCampusId("");
      setName("");
      setImageUrl("");
    }
  }, [editing, open]);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    try {
      const result = await uploadImage(file, "system/qr-codes");
      setImageUrl(result.url);
    } catch {
      toast.error("上传失败");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSubmit() {
    if (!campusId) { toast.error("请选择校区"); return; }
    if (!name.trim()) { toast.error("请输入名称"); return; }
    if (!imageUrl) { toast.error("请上传二维码图片"); return; }

    setSubmitting(true);
    try {
      const url = editing ? `/api/campus-qr-codes/${editing.id}` : "/api/campus-qr-codes";
      const method = editing ? "PUT" : "POST";
      const body = editing
        ? { name: name.trim(), imageUrl }
        : { campusId, name: name.trim(), imageUrl };
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(editing ? "已更新" : "已创建");
        onOpenChange(false);
        onSuccess();
      } else {
        const msg = json.error?.message ?? (editing ? "更新失败" : "创建失败");
        toast.error(msg);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "网络错误");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑应急码" : "新增应急码"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* 校区选择 */}
          <div className="space-y-1">
            <Label>校区</Label>
            <Select value={campusId} onValueChange={setCampusId} disabled={!!editing}>
              <SelectTrigger>
                <SelectValue placeholder="选择校区" />
              </SelectTrigger>
              <SelectContent>
                {campuses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 名称 */}
          <div className="space-y-1">
            <Label>名称</Label>
            <Input placeholder="如：建行主收银台" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          {/* 二维码图片 */}
          <div className="space-y-1">
            <Label>二维码图片</Label>
            {imageUrl ? (
              <div className="relative">
                <img src={imageUrl} alt="预览" className="h-40 w-40 object-contain border rounded mx-auto" />
                <Button variant="outline" size="sm" className="mt-2 w-full" asChild>
                  <label htmlFor={fileInputId} className="cursor-pointer">更换图片</label>
                </Button>
              </div>
            ) : (
              <label
                htmlFor={fileInputId}
                className={`flex flex-col items-center justify-center w-full h-40 border-2 border-dashed rounded-lg transition-colors ${uploading ? "opacity-50 cursor-not-allowed" : "hover:border-primary cursor-pointer"}`}
              >
                {uploading ? (
                  <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                ) : (
                  <>
                    <Upload className="h-8 w-8 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground mt-2">点击上传二维码图片</span>
                  </>
                )}
              </label>
            )}
            <input ref={fileInputRef} id={fileInputId} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
          </div>
        </div>

        <DialogFooter>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {editing ? "保存" : "创建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { smartUpload, type UploadProgress } from "@/lib/upload";
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  ImageIcon,
  Music,
  Video,
  Undo,
  Redo,
  X,
  Loader2,
} from "lucide-react";

/** 单个文件上传状态 */
interface UploadTask {
  id: string;
  fileName: string;
  fileType: string;
  percent: number;
  speed: number;       // 字节/秒
  loaded: number;
  total: number;
  status: "uploading" | "done" | "error" | "cancelled";
  /** 当前阶段：compressing=压缩中，uploading=上传中 */
  stage?: "compressing" | "uploading";
  error?: string;
  abortController: AbortController;
}

interface HomeworkEditorProps {
  initialContent?: Record<string, unknown>;
  onChange?: (json: Record<string, unknown>) => void;
  folder?: string;
  readonly?: boolean;
  placeholder?: string;
}

/** 格式化文件大小 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 格式化速度 */
function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return "计算中...";
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

/** 作业富文本编辑器（基于 Tiptap） */
export function HomeworkEditor({
  initialContent,
  onChange,
  folder = "homework/content",
  readonly = false,
  placeholder = "请输入作业内容...",
}: HomeworkEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<UploadTask[]>([]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Image.configure({ inline: false, allowBase64: false }),
      Placeholder.configure({ placeholder }),
    ],
    content: initialContent || "",
    editable: !readonly,
    onUpdate: ({ editor: e }) => {
      onChange?.(e.getJSON());
    },
  });

  const hasActiveUploads = uploads.some((u) => u.status === "uploading");

  // 更新某个上传任务的状态
  const updateTask = useCallback((id: string, patch: Partial<UploadTask>) => {
    setUploads((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  // 移除已完成/取消的任务
  const removeTask = useCallback((id: string) => {
    setUploads((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // 取消上传
  const cancelTask = useCallback((id: string) => {
    setUploads((prev) => {
      const task = prev.find((t) => t.id === id);
      if (task && task.status === "uploading") {
        task.abortController.abort();
      }
      return prev.map((t) => (t.id === id ? { ...t, status: "cancelled" as const } : t));
    });
  }, []);

  // 插入图片
  const handleInsertImage = useCallback(() => {
    if (fileInputRef.current) {
      fileInputRef.current.accept = "image/*";
      fileInputRef.current.click();
    }
  }, []);

  // 插入音频/视频
  const handleInsertMedia = useCallback((type: "audio" | "video") => {
    if (mediaInputRef.current) {
      mediaInputRef.current.accept = type === "audio" ? "audio/*" : "video/*";
      mediaInputRef.current.click();
    }
  }, []);

  // 文件选择后上传并插入
  const handleFileSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files?.length || !editor) return;
      // 先复制 FileList 再清空 input（清空 value 会同时清空 FileList）
      const fileArray = Array.from(files);
      e.target.value = "";

      for (const file of fileArray) {
        const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const abortController = new AbortController();

        const task: UploadTask = {
          id: taskId,
          fileName: file.name,
          fileType: file.type,
          percent: 0,
          speed: 0,
          loaded: 0,
          total: file.size,
          status: "uploading",
          abortController,
        };
        setUploads((prev) => [...prev, task]);

        try {
          const result = await smartUpload(
            file,
            folder,
            (p: UploadProgress) => {
              updateTask(taskId, {
                percent: p.percent,
                speed: p.speed,
                loaded: p.loaded,
                total: p.total,
                stage: p.stage,
              });
            },
            abortController.signal,
          );

          updateTask(taskId, { status: "done", percent: 100 });

          // 插入到编辑器末尾（避免替换已有内容）
          const endPos = editor.state.doc.content.size;
          if (file.type.startsWith("image/")) {
            editor.chain().focus("end").setImage({ src: result.url }).run();
          } else {
            const label = file.type.startsWith("audio/") ? "\uD83C\uDFB5" : "\uD83C\uDFAC";
            editor
              .chain()
              .focus("end")
              .insertContentAt(endPos, `<p><a href="${result.url}">${label} ${file.name}</a></p>`)
              .run();
          }

          // 完成后 1.5 秒自动移除进度条
          setTimeout(() => removeTask(taskId), 1500);
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            updateTask(taskId, { status: "cancelled" });
          } else {
            updateTask(taskId, {
              status: "error",
              error: err instanceof Error ? err.message : "上传失败",
            });
          }
        }
      }
    },
    [editor, folder, updateTask, removeTask],
  );

  if (!editor) return null;

  return (
    <div className="border rounded-md overflow-hidden">
      {/* 工具栏 */}
      {!readonly && (
        <div className="flex flex-wrap items-center gap-0.5 border-b px-2 py-1 bg-muted/30">
          <ToolbarButton
            icon={<Bold className="h-4 w-4" />}
            active={editor.isActive("bold")}
            onClick={() => editor.chain().focus().toggleBold().run()}
            title="加粗"
          />
          <ToolbarButton
            icon={<Italic className="h-4 w-4" />}
            active={editor.isActive("italic")}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title="斜体"
          />
          <div className="w-px h-5 bg-border mx-1" />
          <ToolbarButton
            icon={<List className="h-4 w-4" />}
            active={editor.isActive("bulletList")}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            title="无序列表"
          />
          <ToolbarButton
            icon={<ListOrdered className="h-4 w-4" />}
            active={editor.isActive("orderedList")}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            title="有序列表"
          />
          <div className="w-px h-5 bg-border mx-1" />
          <ToolbarButton
            icon={<ImageIcon className="h-4 w-4" />}
            onClick={handleInsertImage}
            disabled={hasActiveUploads}
            title="插入图片"
          />
          <ToolbarButton
            icon={<Music className="h-4 w-4" />}
            onClick={() => handleInsertMedia("audio")}
            disabled={hasActiveUploads}
            title="插入音频"
          />
          <ToolbarButton
            icon={<Video className="h-4 w-4" />}
            onClick={() => handleInsertMedia("video")}
            disabled={hasActiveUploads}
            title="插入视频"
          />
          <div className="w-px h-5 bg-border mx-1" />
          <ToolbarButton
            icon={<Undo className="h-4 w-4" />}
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            title="撤销"
          />
          <ToolbarButton
            icon={<Redo className="h-4 w-4" />}
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            title="重做"
          />
        </div>
      )}

      {/* 编辑区 */}
      <EditorContent
        editor={editor}
        className="prose prose-sm max-w-none px-3 py-2 min-h-[120px] focus-within:outline-none [&_.tiptap]:outline-none [&_.tiptap]:min-h-[100px] [&_.is-editor-empty]:before:content-[attr(data-placeholder)] [&_.is-editor-empty]:before:text-muted-foreground [&_.is-editor-empty]:before:float-left [&_.is-editor-empty]:before:pointer-events-none"
      />

      {/* 上传进度面板 */}
      {uploads.length > 0 && (
        <div className="border-t bg-muted/20 px-3 py-2 space-y-2">
          {uploads.map((task) => (
            <UploadProgressBar
              key={task.id}
              task={task}
              onCancel={() => cancelTask(task.id)}
              onDismiss={() => removeTask(task.id)}
            />
          ))}
        </div>
      )}

      {/* 隐藏的文件选择器 */}
      <input ref={fileInputRef} type="file" className="hidden" accept="image/*" multiple onChange={handleFileSelected} />
      <input ref={mediaInputRef} type="file" className="hidden" onChange={handleFileSelected} />
    </div>
  );
}

/** 单个文件上传进度条 */
function UploadProgressBar({
  task,
  onCancel,
  onDismiss,
}: {
  task: UploadTask;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const isMedia = task.fileType.startsWith("audio/") || task.fileType.startsWith("video/");
  const icon = task.fileType.startsWith("audio/") ? "\uD83C\uDFB5" : task.fileType.startsWith("video/") ? "\uD83C\uDFAC" : "\uD83D\uDCCE";

  return (
    <div className="flex items-center gap-2 text-xs">
      {/* 文件图标 + 名称 */}
      <span className="shrink-0">{icon}</span>
      <span className="truncate max-w-[140px] font-medium" title={task.fileName}>
        {task.fileName}
      </span>

      {/* 进度条 */}
      {task.status === "uploading" && (
        <>
          {task.stage === "compressing" && (
            <span className="shrink-0 text-info-foreground text-[10px] font-medium">压缩中</span>
          )}
          <div className="flex-1 min-w-[80px]">
            <Progress value={task.percent} className="h-2" />
          </div>
          <span className="shrink-0 text-muted-foreground tabular-nums w-[36px] text-right">
            {task.percent}%
          </span>
          {task.stage !== "compressing" && (
            task.percent >= 100 ? (
              <span className="shrink-0 text-info-foreground text-[10px] font-medium flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" />处理中
              </span>
            ) : (
              <>
                <span className="shrink-0 text-muted-foreground w-[72px] text-right">
                  {formatSpeed(task.speed)}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {formatSize(task.loaded)}/{formatSize(task.total)}
                </span>
              </>
            )
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0 text-destructive hover:text-destructive"
            onClick={onCancel}
            title="取消"
          >
            <X className="h-3 w-3" />
          </Button>
        </>
      )}

      {/* 完成 */}
      {task.status === "done" && (
        <span className="text-green-600 font-medium">上传完成</span>
      )}

      {/* 取消 */}
      {task.status === "cancelled" && (
        <>
          <span className="text-muted-foreground">已取消</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0"
            onClick={onDismiss}
            title="移除"
          >
            <X className="h-3 w-3" />
          </Button>
        </>
      )}

      {/* 错误 */}
      {task.status === "error" && (
        <>
          <span className="text-destructive">{task.error || "上传失败"}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0"
            onClick={onDismiss}
            title="移除"
          >
            <X className="h-3 w-3" />
          </Button>
        </>
      )}
    </div>
  );
}

/** 工具栏按钮 */
function ToolbarButton({
  icon,
  active,
  disabled,
  onClick,
  title,
}: {
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  title: string;
}) {
  return (
    <Button
      type="button"
      variant={active ? "secondary" : "ghost"}
      size="icon"
      className="h-7 w-7"
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {icon}
    </Button>
  );
}

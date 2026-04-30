"use client";

import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";

interface ContentRendererProps {
  /** 内容：纯文本字符串 或 Tiptap JSON */
  content: string | null | undefined;
  /** 内容格式：1=纯文本 2=JSON blocks */
  contentFormat?: number;
}

/** 作业内容只读渲染器 — 自动适配纯文本和 JSON blocks */
export function ContentRenderer({ content, contentFormat = 1 }: ContentRendererProps) {
  if (!content) return <p className="text-muted-foreground text-sm">暂无内容</p>;

  // 纯文本：直接渲染
  if (contentFormat === 1) {
    return (
      <div className="prose prose-sm max-w-none whitespace-pre-wrap">
        {content}
      </div>
    );
  }

  // JSON blocks：使用 Tiptap 只读模式渲染
  return <TiptapReadonly content={content} />;
}

/** Tiptap 只读渲染（解析 JSON 字符串） */
function TiptapReadonly({ content }: { content: string }) {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(content);
  } catch {
    // JSON 解析失败，当作纯文本显示
    return (
      <div className="prose prose-sm max-w-none whitespace-pre-wrap">
        {content}
      </div>
    );
  }

  return <TiptapViewer content={parsed} />;
}

/** Tiptap 只读 viewer */
function TiptapViewer({ content }: { content: Record<string, unknown> | null }) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      Image.configure({ inline: false }),
    ],
    content: content || "",
    editable: false,
  });

  if (!editor) return null;

  return (
    <EditorContent
      editor={editor}
      className="prose prose-sm max-w-none [&_.tiptap]:outline-none"
    />
  );
}

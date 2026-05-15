"use client";

/**
 * 作业内容只读渲染器
 *
 * - contentFormat=1 纯文本 → 直接 whitespace-pre-wrap
 * - contentFormat=2 Tiptap JSON → 手写 walker 渲染，识别 image 节点 + link mark
 *   - link mark href 后缀 .mp3/.m4a/.aac/.wav → <audio controls>
 *   - link mark href 后缀 .mp4/.mov/.webm    → <video controls>
 *   - 其他链接 → <a>
 *
 * 渲染策略对齐小程序 ems-mini/src/pages/homework/detail.tsx，确保 PC/小程序两端一致。
 */

import React from "react";

interface ContentRendererProps {
  /** 内容：纯文本字符串 或 Tiptap JSON 字符串 */
  content: string | null | undefined;
  /** 内容格式：1=纯文本 2=JSON blocks */
  contentFormat?: number;
}

interface TiptapMark {
  type: string;
  attrs?: Record<string, string>;
}
interface TiptapNode {
  type: string;
  content?: TiptapNode[];
  text?: string;
  attrs?: Record<string, string | null>;
  marks?: TiptapMark[];
}

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|webm)(\?|$)/i;
const VIDEO_EXT = /\.(mp4|mov|webm)(\?|$)/i;

export function ContentRenderer({ content, contentFormat = 1 }: ContentRendererProps) {
  if (!content) return <p className="text-muted-foreground text-sm">暂无内容</p>;

  if (contentFormat === 1) {
    return <div className="prose prose-sm max-w-none whitespace-pre-wrap">{content}</div>;
  }

  let doc: TiptapNode | null = null;
  try {
    doc = JSON.parse(content);
  } catch {
    return <div className="prose prose-sm max-w-none whitespace-pre-wrap">{content}</div>;
  }
  if (!doc || !doc.content) return null;

  return (
    <div className="prose prose-sm max-w-none">
      {doc.content.map((n, i) => renderNode(n, i))}
    </div>
  );
}

function renderNode(node: TiptapNode, key: number): React.ReactNode {
  switch (node.type) {
    case "paragraph":
      return (
        <p key={key}>{node.content?.map((c, i) => renderNode(c, i))}</p>
      );
    case "heading": {
      const level = Number(node.attrs?.level) || 2;
      const Tag = (`h${Math.min(Math.max(level, 1), 6)}`) as keyof React.JSX.IntrinsicElements;
      return <Tag key={key}>{node.content?.map((c, i) => renderNode(c, i))}</Tag>;
    }
    case "bulletList":
      return <ul key={key}>{node.content?.map((c, i) => renderNode(c, i))}</ul>;
    case "orderedList":
      return <ol key={key}>{node.content?.map((c, i) => renderNode(c, i))}</ol>;
    case "listItem":
      return <li key={key}>{node.content?.map((c, i) => renderNode(c, i))}</li>;
    case "hardBreak":
      return <br key={key} />;
    case "image":
      return (
        <img
          key={key}
          src={node.attrs?.src || ""}
          alt={node.attrs?.alt || ""}
          className="max-w-md rounded my-2"
        />
      );
    case "text": {
      const text = node.text || "";
      const linkMark = node.marks?.find((m) => m.type === "link");
      if (linkMark) {
        const href = linkMark.attrs?.href || "";
        if (AUDIO_EXT.test(href) && !VIDEO_EXT.test(href)) {
          // 优先 audio：mp3/m4a/aac/wav 是音频；mp4/mov 是视频；webm 两边都可能，按 href 文本判别
          return (
            <div key={key} className="my-2">
              <p className="text-xs text-muted-foreground mb-1">{text}</p>
              <audio controls preload="metadata" className="w-full max-w-md">
                <source src={href} />
                浏览器不支持音频播放
              </audio>
            </div>
          );
        }
        if (VIDEO_EXT.test(href)) {
          return (
            <div key={key} className="my-2">
              <p className="text-xs text-muted-foreground mb-1">{text}</p>
              <video controls preload="metadata" className="w-full max-w-lg rounded">
                <source src={href} />
                浏览器不支持视频播放
              </video>
            </div>
          );
        }
        return (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {text}
          </a>
        );
      }
      return applyTextMarks(text, node.marks, key);
    }
    default:
      return null;
  }
}

/** 把 bold/italic/code/underline 等内联 mark 包裹到文本 */
function applyTextMarks(text: string, marks: TiptapMark[] | undefined, key: number): React.ReactNode {
  if (!marks?.length) return <React.Fragment key={key}>{text}</React.Fragment>;
  let node: React.ReactNode = text;
  for (const m of marks) {
    if (m.type === "bold") node = <strong>{node}</strong>;
    else if (m.type === "italic") node = <em>{node}</em>;
    else if (m.type === "code") node = <code>{node}</code>;
    else if (m.type === "underline") node = <u>{node}</u>;
    else if (m.type === "strike") node = <s>{node}</s>;
  }
  return <React.Fragment key={key}>{node}</React.Fragment>;
}

"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ContentRenderer } from "@/components/homework/content-renderer";
import { MediaPlayer } from "@/components/homework/media-player";
import { AnnotateDialog } from "@/components/homework/annotate-dialog";
import { Pencil } from "lucide-react";
import { toast } from "sonner";

interface Attachment {
  id: string;
  type: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  duration?: number;
  annotations?: string | null;
  annotatedFileUrl?: string | null;
}

interface StudentSubmission {
  id: string;
  student: { id: string; name: string; mobile: string };
  submitted: boolean;
  submittedAt: string | null;
  score: number | null;
  feedback: string | null;
  gradedAt: string | null;
  status: number;
  attachments: Attachment[];
}

export interface HomeworkDetail {
  id: string;
  title: string;
  content: string | null;
  contentFormat: number;
  expiryDate: string | null;
  status: number;
  createdAt: string;
  requireImage: boolean;
  requireAudio: boolean;
  requireVideo: boolean;
  creator: { id: string; nickname: string } | null;
  class: { id: string; name: string; no: string };
  schedule: { id: string; scheduleDate: string; startTime: string } | null;
  attachments: Attachment[];
  students: StudentSubmission[];
}

const SUBMISSION_STATUS: Record<number, { label: string; variant: "outline" | "default" | "secondary" }> = {
  0: { label: "未提交", variant: "outline" },
  1: { label: "已提交", variant: "default" },
  2: { label: "已批改", variant: "secondary" },
};

interface HomeworkDetailDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  homeworkId: string;
  onUpdated: () => void;
  /** 点击修改按钮的回调，传出作业详情数据 */
  onEdit?: (detail: HomeworkDetail) => void;
}

export function HomeworkDetailDialog({ open, onOpenChange, homeworkId, onUpdated, onEdit }: HomeworkDetailDialogProps) {
  const [detail, setDetail] = useState<HomeworkDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [gradingStudent, setGradingStudent] = useState<StudentSubmission | null>(null);
  const [score, setScore] = useState("");
  const [feedback, setFeedback] = useState("");
  const [grading, setGrading] = useState(false);
  const [annotateTarget, setAnnotateTarget] = useState<Attachment | null>(null);

  const loadDetail = useCallback(() => {
    if (!homeworkId) return;
    setLoading(true);
    fetch(`/api/homeworks/${homeworkId}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setDetail(j.data); })
      .finally(() => setLoading(false));
  }, [homeworkId]);

  useEffect(() => {
    if (open) loadDetail();
  }, [open, loadDetail]);

  async function handleGrade() {
    if (!gradingStudent || !detail) return;
    setGrading(true);
    try {
      const res = await fetch(`/api/homeworks/${detail.id}/grade/${gradingStudent.student.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          score: score ? Number(score) : undefined,
          feedback: feedback || undefined,
        }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success("批改完成");
        setGradingStudent(null);
        setScore("");
        setFeedback("");
        loadDetail();
        onUpdated();
      } else {
        toast.error(j.error?.message || "批改失败");
      }
    } finally {
      setGrading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <DialogTitle>{detail?.title || "作业详情"}</DialogTitle>
            {detail && onEdit && !gradingStudent && (
              <Button variant="outline" size="sm" className="h-7 text-xs"
                onClick={() => { onEdit(detail); onOpenChange(false); }}>
                <Pencil className="mr-1 h-3 w-3" />修改
              </Button>
            )}
          </div>
        </DialogHeader>

        {loading && <p className="text-center py-4 text-muted-foreground">加载中...</p>}

        {detail && !gradingStudent && (
          <div className="space-y-4">
            {/* 作业信息 */}
            <div className="text-sm text-muted-foreground flex flex-wrap gap-3">
              <span>布置人: {detail.creator?.nickname || "-"}</span>
              <span>班级: {detail.class.name}</span>
              {detail.schedule && (
                <span>关联排课: {new Date(detail.schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} {detail.schedule.startTime}</span>
              )}
              {detail.expiryDate && (
                <span>截止: {new Date(detail.expiryDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}</span>
              )}
              <span>提交要求: {[
                detail.requireImage && "图片",
                detail.requireAudio && "音频",
                detail.requireVideo && "视频",
              ].filter(Boolean).join("、") || "无"}</span>
            </div>

            {/* 作业内容 */}
            <div className="border rounded-md p-3">
              <ContentRenderer content={detail.content} contentFormat={detail.contentFormat} />
              {/* 附件 */}
              {detail.attachments.length > 0 && (
                <div className="mt-3 space-y-2">
                  {detail.attachments.map((a) => (
                    <div key={a.id}>
                      {a.type === "image" && (
                        <img src={a.fileUrl} alt={a.fileName} className="max-w-md rounded" />
                      )}
                      {(a.type === "audio" || a.type === "video") && (
                        <MediaPlayer url={a.fileUrl} type={a.type as "audio" | "video"} fileName={a.fileName} />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 学生提交列表 */}
            <div>
              <h3 className="font-medium mb-2">学生提交 ({detail.students.length})</h3>
              <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "300px" }}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>学生</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>提交时间</TableHead>
                      <TableHead>评分</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.students.map((s) => {
                      const st = SUBMISSION_STATUS[s.status] || { label: "未知", variant: "outline" as const };
                      return (
                        <TableRow key={s.id}>
                          <TableCell className="font-medium">{s.student.name}</TableCell>
                          <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                          <TableCell className="text-sm">
                            {s.submittedAt ? new Date(s.submittedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "-"}
                          </TableCell>
                          <TableCell>{s.score !== null ? `${s.score}分` : "-"}</TableCell>
                          <TableCell className="text-right">
                            {s.status >= 1 && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs"
                                onClick={() => {
                                  setGradingStudent(s);
                                  setScore(s.score !== null ? String(s.score) : "");
                                  setFeedback(s.feedback || "");
                                }}>
                                {s.status === 2 ? "重新批改" : "批改"}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        {/* 批改面板 */}
        {gradingStudent && detail && (
          <div className="space-y-4">
            <Button variant="ghost" size="sm" onClick={() => setGradingStudent(null)}>
              ← 返回列表
            </Button>

            <h3 className="font-medium">批改 - {gradingStudent.student.name}</h3>

            {/* 学生提交的附件 */}
            {gradingStudent.attachments.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">提交附件</p>
                {gradingStudent.attachments.map((a) => {
                  const annotated = !!a.annotatedFileUrl;
                  const displayUrl = a.annotatedFileUrl || a.fileUrl;
                  return (
                    <div key={a.id} className="space-y-1">
                      {a.type === "image" && (
                        <div className="space-y-1">
                          <img src={displayUrl} alt={a.fileName} className="max-w-md rounded" />
                          <div className="flex items-center gap-2">
                            {annotated && <Badge variant="secondary" className="text-xs">已批注</Badge>}
                            <Button variant="outline" size="sm" className="h-7 text-xs"
                              onClick={() => setAnnotateTarget(a)}>
                              <Pencil className="h-3 w-3 mr-1" />{annotated ? "修改批注" : "批注图片"}
                            </Button>
                          </div>
                        </div>
                      )}
                      {(a.type === "audio" || a.type === "video") && (
                        <MediaPlayer url={a.fileUrl} type={a.type as "audio" | "video"} fileName={a.fileName} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* 评分+评语 */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">评分 (0-100)</label>
                <Input type="number" min={0} max={100} value={score}
                  onChange={(e) => setScore(e.target.value)} placeholder="可选" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">评语</label>
                <Textarea value={feedback} onChange={(e) => setFeedback(e.target.value)}
                  placeholder="请输入评语..." rows={3} />
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setGradingStudent(null)}>取消</Button>
                <Button onClick={handleGrade} disabled={grading}>
                  {grading ? "提交中..." : "确认批改"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>

      {annotateTarget && (
        <AnnotateDialog
          open={!!annotateTarget}
          onOpenChange={(v) => { if (!v) setAnnotateTarget(null); }}
          attachmentId={annotateTarget.id}
          imageUrl={annotateTarget.fileUrl}
          initialAnnotationsRaw={annotateTarget.annotations}
          onSaved={({ annotatedFileKey, annotatedFileUrl }) => {
            const targetId = annotateTarget.id;
            setAnnotateTarget(null);
            setDetail((prev) => prev ? ({
              ...prev,
              students: prev.students.map((s) => ({
                ...s,
                attachments: s.attachments.map((a) =>
                  a.id === targetId ? { ...a, annotatedFileKey, annotatedFileUrl } : a,
                ),
              })),
            }) : prev);
            setGradingStudent((g) => g ? ({
              ...g,
              attachments: g.attachments.map((a) =>
                a.id === targetId ? { ...a, annotatedFileKey, annotatedFileUrl } : a,
              ),
            }) : g);
            onUpdated();
          }}
        />
      )}
    </Dialog>
  );
}

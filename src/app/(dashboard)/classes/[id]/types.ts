// 班级详情页相关类型定义和常量

export interface ClassDetail {
  id: string;
  no: string;
  name: string;
  seasonTag: string | null;
  level: string | null;
  deduct: number;
  teacherDeduct: number;
  totalPeriod: number;
  maxStudent: number;
  status: number;
  campus: { id: string; name: string };
  course: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  classroom: { id: string; name: string } | null;
  teachers: { id: string; type: number; user: { id: string; nickname: string } }[];
  _count: { schedules: number; homeworks: number };
}

export interface ScheduleRow {
  id: string;
  no: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  status: number;
  deduct: number;
  teacher: {
    id: string;
    nickname: string;
    status?: number;
    deletedAt?: string | null;
    successor?: { id: string; nickname: string } | null;
  } | null;
  assistant: {
    id: string;
    nickname: string;
    status?: number;
    deletedAt?: string | null;
    successor?: { id: string; nickname: string } | null;
  } | null;
  classroom: { id: string; name: string } | null;
  _count: { attendances: number };
}

// 星期名称映射
export const DOW_NAMES = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

// 排课状态映射
export const SCHEDULE_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "未开始", variant: "outline" },
  1: { label: "已完成", variant: "default" },
  2: { label: "已取消", variant: "destructive" },
};

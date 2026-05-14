// 班级排课模块 - 类型定义

export const CLASS_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待开课", variant: "outline" },
  1: { label: "开课有座", variant: "default" },
  2: { label: "开课无座", variant: "secondary" },
  3: { label: "已结课", variant: "destructive" },
};

export interface ClassRow {
  id: string;
  no: string;
  name: string;
  seasonTag: string | null;
  season: string | null;
  seasonYear: number | null;
  level: string | null;
  deduct: number;
  teacherDeduct: number;
  totalPeriod: number;
  maxStudent: number;
  status: number;
  startTime: string | null;
  endTime: string | null;
  createdBy: string | null;
  campus: { id: string; name: string };
  course: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  classroom: { id: string; name: string } | null;
  teachers: { id: string; type: number; user: { id: string; nickname: string } }[];
  _count: { schedules: number };
}

export interface ClassroomRow {
  id: string;
  name: string;
  maxStudent: number;
  maxOccupancy: number;
  status: number;
  campus: { id: string; name: string };
  _count: { schedules: number };
}

export interface CourseOption {
  id: string;
  name: string;
  // 后端 getAllCoursesSimple 已返回；用于前端判定 rolling/seasonal 并做笛卡尔积展开
  skus?: { seasonality?: string | null }[];
}
export interface CampusOption { id: string; name: string }

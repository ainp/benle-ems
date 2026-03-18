// 班级排课模块 - 类型定义

export interface ClassRow {
  id: string;
  no: string;
  name: string;
  seasonTag: string | null;
  level: string | null;
  deduct: number;
  maxStudent: number;
  status: number;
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

export interface CourseOption { id: string; name: string }
export interface CampusOption { id: string; name: string }

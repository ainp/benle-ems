// 班级排课模块 - 类型定义

// CLASS_STATUS 单一定义源（列表 class-table + 详情页 class-detail-types 共用；详情页从此处 re-export，勿在他处重复定义以防漂移）
export const CLASS_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "muted" | "outline" }> = {
  0: { label: "待开课", variant: "outline" },
  1: { label: "开课有座", variant: "default" },
  2: { label: "开课无座", variant: "secondary" },
  // 已结课 = 班级正常终态（自然完成），用 muted 灰归档态而非红 destructive（红是「已取消」语义）
  3: { label: "已结课", variant: "muted" },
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
  accountType: string | null;
  course: { id: string; name: string; category?: { name: string } | null } | null;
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
  // 现行体系(双账户)标记：true=选「正规课/假期课」账户;false/缺=历史走季节笛卡尔积
  isDualAccount?: boolean;
  // 现行体系折叠品类用(getAllCoursesSimple 返回)
  categoryId?: string;
  category?: { id: string; name: string; parentId: string | null } | null;
}
export interface CampusOption { id: string; name: string }

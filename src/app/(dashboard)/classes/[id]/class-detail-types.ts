// 班级详情页类型定义和常量

export const CLASS_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待开课", variant: "outline" },
  1: { label: "开课有座", variant: "default" },
  2: { label: "开课无座", variant: "secondary" },
  3: { label: "已结课", variant: "destructive" },
};

export interface ClassDetail {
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
  campus: { id: string; name: string };
  course: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  classroom: { id: string; name: string } | null;
  teachers: {
    id: string;
    type: number;
    user: {
      id: string;
      nickname: string;
      status?: number;
      deletedAt?: string | null;
      successor?: { id: string; nickname: string } | null;
    };
  }[];
  _count: { schedules: number; homeworks: number; classStudents: number };
}

export interface StudentRow {
  id: string;
  name: string;
  mobile: string | null;
  totalPeriod: number;
  remainPeriod: number;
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
  homeworks?: { id: string; title: string; status: number }[];
}

export const DOW_NAMES = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

export const SCHEDULE_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "未开始", variant: "outline" },
  1: { label: "已完成", variant: "default" },
  2: { label: "已取消", variant: "destructive" },
};

// 考勤状态常量
export const ATTENDANCE_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "warning" | "outline" }> = {
  1: { label: "到课", variant: "default" },
  2: { label: "迟到", variant: "secondary" },
  3: { label: "请假", variant: "outline" },
  // 缺课 = 警示（需注意，非系统错误）→ 琥珀，而非红色 destructive
  4: { label: "缺课", variant: "warning" },
};

// 考勤记录（查看已完成考勤）
export interface AttendanceRow {
  id: string;
  studentId: string;
  status: number;
  deduct: number;
  remark: string | null;
  student: { id: string; name: string; mobile: string | null };
  remedials?: { id: string; status: number }[];
}

// 补课状态常量
export const REMEDIAL_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待补课", variant: "outline" },
  1: { label: "已补课", variant: "default" },
  2: { label: "已取消", variant: "destructive" },
};

export const REMEDIAL_TYPE: Record<number, string> = {
  1: "插班补课",
  2: "单独补课",
};

// 补课记录
export interface RemedialRow {
  id: string;
  studentId: string;
  remedialType: number;
  status: number;
  remedialDate: string | null;
  startTime: string | null;
  endTime: string | null;
  remark: string | null;
  student: { id: string; name: string; mobile: string | null };
  attendance: {
    id: string;
    status: number;
    schedule: {
      id: string;
      scheduleDate: string;
      startTime: string;
      endTime: string;
      class: { id: string; name: string };
    };
  } | null;
  schedule: {
    id: string;
    scheduleDate: string;
    startTime: string;
    endTime: string;
    class: { id: string; name: string };
  } | null;
}

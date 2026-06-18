// 学生详情页 - 类型定义与常量

export interface DepositRecord {
  id: string;
  amount: number;
  status: number; // 0=待支付 1=可用 2=已抵扣 3=已退还
  remark: string | null;
  createdAt: string;
  appliedOrderId: string | null;
  appliedAt: string | null;
  refundedAt: string | null;
  payment?: {
    id: string;
    no: string;
    reviewStatus: number; // 0=不适用 1=待审核 2=已通过 3=已拒绝
    payMethod: string | null;
    status: number;
  } | null;
}

export const DEPOSIT_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  0: { label: "待支付", variant: "destructive" },
  1: { label: "可用", variant: "default" },
  2: { label: "已抵扣", variant: "secondary" },
  3: { label: "已退还", variant: "outline" },
};

export interface StudentDetail {
  id: string;
  name: string;
  nickname: string | null;
  mobile: string | null;
  gender: number | null;
  birthday: string | null;
  campus: { id: string; name: string };
  detail: {
    parentName: string | null;
    parentRelation: string | null;
    parentProfession: string | null;
    grade: string | null;
    schoolClass: string | null;
    campusSchool: { schoolDict: { id: string; name: string; level: string; district: string } } | null;
    wechatId: string | null;
    detailAddress: string | null;
  } | null;
  tags: { id: string; tag: string }[];
  lead: {
    id: string;
    followUpProgress: number;
    channel: string | null;
    salesUser: { id: string; nickname: string } | null;
    followUps: { id: string; contactType: number; detail: string | null; createdAt: string }[];
    visits: { id: string; visitedTime: string; validTurn: boolean }[];
  } | null;
  classHours: {
    id: string;
    seasonTag: string | null;
    period: number;
    periodRemains: number;
    tuition: number;
    tuitionRemains: number;
    unitPrice: number;
    accountType: string | null;
    course: { id: string; name: string } | null;
    rootCategory: { id: string; name: string } | null;
  }[];
  orders: {
    id: string;
    no: string;
    status: number;
    payPrice: number;
    createdAt: string;
    items: { id: string; courseName: string; period: number; payPrice: number }[];
  }[];
  attendances: {
    id: string;
    status: number;
    deduct: number;
    createdAt: string;
    schedule: {
      id: string;
      no: string;
      scheduleDate: string;
      startTime: string;
      endTime: string;
      class: { id: string; name: string };
    };
  }[];
  badgeRecords: {
    id: string;
    name: string;
    categoryName: string | null;
    description: string | null;
    createdAt: string;
  }[];
}

export const ORDER_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  5: { label: "已支付待对账", variant: "secondary" },
  10: { label: "已对账", variant: "default" },
  20: { label: "已完成", variant: "secondary" },
  30: { label: "已取消", variant: "outline" },
  40: { label: "已退费", variant: "outline" },
};

export const ATTENDANCE_STATUS: Record<number, string> = {
  1: "到课", 2: "迟到", 3: "请假", 4: "缺课",
};

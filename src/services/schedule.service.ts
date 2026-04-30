// 排课服务 - 统一导出入口
// 拆分为 helpers / queries / mutations 三个子模块

export { detectConflicts } from "./schedule.helpers";
export type { ConflictCheck, Conflict } from "./schedule.helpers";

export { querySchedules, getScheduleById, queryHomeworks } from "./schedule.queries";

export {
  createSchedule,
  batchCreateSchedules,
  updateSchedule,
  cancelSchedule,
  batchAttendance,
  createHomework,
  submitHomework,
} from "./schedule.mutations";

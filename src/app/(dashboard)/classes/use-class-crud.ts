"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { toast } from "sonner";
import type { ClassRow, ClassroomRow, CampusOption, CourseOption } from "./types";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";
import { useAuth } from "@/hooks/use-auth";
import { isCourseSeasonal } from "@/lib/course-mode";

interface TeacherOption { id: string; nickname: string }
interface ClassroomOption { id: string; name: string; maxStudent: number }
interface TeacherEntry { userId: string; type: number }

/** 班级与教室管理的全部状态与 CRUD 逻辑 */
const PAGE_KEY = "/classes";

export function useClassCrud() {
  const { data: classes, total, loading, fetchData } = usePaginatedFetch<ClassRow>();
  const { mutate } = useMutation();
  const { campusId } = useCampusStore();
  const { userId: currentUserId, roles } = useAuth();
  const isTeacher = roles.includes("teacher");

  const [tab, setTab] = useState(() => getPageState(PAGE_KEY, "tab", "classes"));
  const [page, setPage] = useState(() => getPageState(PAGE_KEY, "page", 1));
  const [keyword, setKeyword] = useState(() => getPageState(PAGE_KEY, "keyword", ""));

  const classStateRef = useRef({ tab, page, keyword });
  classStateRef.current = { tab, page, keyword };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, classStateRef.current); };
  }, []);
  const [campuses, setCampuses] = useState<CampusOption[]>([]);
  const [courses, setCourses] = useState<CourseOption[]>([]);

  // 教室数据
  const [classrooms, setClassrooms] = useState<ClassroomRow[]>([]);
  const [classroomLoading, setClassroomLoading] = useState(false);

  // 班级弹窗
  const [classDialogOpen, setClassDialogOpen] = useState(false);
  const [editClass, setEditClass] = useState<ClassRow | null>(null);
  const [className, setClassName] = useState("");
  const [classCampusId, setClassCampusId] = useState("");
  const [classCourseId, setClassCourseId] = useState("");
  // 旧体系班级专用：归属季节 + 学年（rolling 体系下保持 null）
  const [classSeason, setClassSeason] = useState<string | null>(null);
  const [classSeasonYear, setClassSeasonYear] = useState<number | null>(null);
  // 现行体系账户类型(regular/holiday);仅建班时设,编辑不改(updateClass 不支持改 accountType)
  const [classAccountType, setClassAccountType] = useState<string | null>(null);
  // 现行体系品类 id(选品类=现行体系,班级绑品类+账户不绑子课程;空=历史走 courseId)
  const [classCategoryId, setClassCategoryId] = useState("");
  const [classDeduct, setClassDeduct] = useState("2");
  const [classTeacherDeduct, setClassTeacherDeduct] = useState("1");
  // 新增字段
  const [classLevel, setClassLevel] = useState("");
  const [classClassroomId, setClassClassroomId] = useState("");
  const [classTotalPeriod, setClassTotalPeriod] = useState("");
  const [classStartTime, setClassStartTime] = useState("");
  const [classEndTime, setClassEndTime] = useState("");
  const [classTeachers, setClassTeachers] = useState<TeacherEntry[]>([]);

  // 下拉选项
  const [teacherOptions, setTeacherOptions] = useState<TeacherOption[]>([]);
  const [classroomOptions, setClassroomOptions] = useState<ClassroomOption[]>([]);
  const [levelOptions, setLevelOptions] = useState<{ value: string; status: number }[]>([]);

  // 教室弹窗
  const [roomDialogOpen, setRoomDialogOpen] = useState(false);
  const [editRoom, setEditRoom] = useState<ClassroomRow | null>(null);
  const [roomName, setRoomName] = useState("");
  const [roomCampusId, setRoomCampusId] = useState("");
  const [roomMaxStudent, setRoomMaxStudent] = useState("0");

  // 字典数据仅在"新增/编辑"弹窗或校区切换时才需要，列表首次加载不再预取
  const dictLoadedRef = useRef(false);
  // 级别每次打开弹窗都重新拉取，保证系统设置里的改动立即生效
  const loadLevelOptions = useCallback(() => {
    fetch("/api/class-levels").then((r) => r.json()).then((j) => {
      if (j.success) setLevelOptions(j.data.map((d: { value: string; status: number }) => ({ value: d.value, status: d.status })));
    });
  }, []);
  const ensureDictLoaded = useCallback(() => {
    loadLevelOptions();
    if (dictLoadedRef.current) return;
    dictLoadedRef.current = true;
    fetch("/api/campuses").then((r) => r.json()).then((j) => {
      if (j.success) setCampuses(j.data);
    });
    fetch("/api/courses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setCourses(j.data);
    });
  }, [loadLevelOptions]);

  // 加载教室选项
  const loadClassroomOptions = useCallback((cId: string) => {
    if (!cId) { setClassroomOptions([]); return; }
    fetch(`/api/classrooms?campusId=${cId}`).then((r) => r.json()).then((j) => {
      if (j.success) setClassroomOptions(j.data);
      else setClassroomOptions([]);
    });
  }, []);

  // 加载教师选项（按校区 + 角色为教师）
  const loadTeacherOptions = useCallback((cId: string) => {
    if (!cId) { setTeacherOptions([]); return; }
    fetch(`/api/users?simple=true&roleCode=teacher&campusId=${cId}`).then((r) => r.json()).then((j) => {
      if (j.success) setTeacherOptions(j.data);
      else setTeacherOptions([]);
    });
  }, []);

  // 校区变化时加载教室和教师选项
  useEffect(() => {
    loadClassroomOptions(classCampusId);
    loadTeacherOptions(classCampusId);
  }, [classCampusId, loadClassroomOptions, loadTeacherOptions]);

  // 加载班级
  const loadClasses = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({ page: String(page), pageSize: "20", campusId });
    if (keyword) params.set("keyword", keyword);
    fetchData(`/api/classes?${params}`);
  }, [campusId, page, keyword, fetchData]);

  useEffect(() => { if (tab === "classes") loadClasses(); }, [tab, loadClasses]);

  // 加载教室
  const loadClassrooms = useCallback(() => {
    if (!campusId) return;
    setClassroomLoading(true);
    fetch(`/api/classrooms?campusId=${campusId}`).then((r) => r.json()).then((j) => {
      if (j.success) setClassrooms(j.data);
    }).finally(() => setClassroomLoading(false));
  }, [campusId]);

  useEffect(() => { if (tab === "classrooms") loadClassrooms(); }, [tab, loadClassrooms]);

  // ===== 班级 CRUD =====
  function openCreateClass() {
    ensureDictLoaded();
    setEditClass(null);
    setClassName("");
    const initCampusId = campusId || campuses[0]?.id || "";
    setClassCampusId(initCampusId);
    setClassCourseId("");
    setClassSeason(null);
    setClassSeasonYear(null);
    setClassAccountType(null);
    setClassCategoryId("");
    setClassDeduct("2");
    setClassTeacherDeduct("1");
    setClassLevel("");
    setClassClassroomId("");
    setClassTotalPeriod("");
    setClassStartTime("");
    setClassEndTime("");
    // 老师新建班级时自动将自己填入为主讲
    setClassTeachers(isTeacher && currentUserId ? [{ userId: currentUserId, type: 1 }] : []);
    // 确保教室和教师选项加载（即使 campusId 没变化 useEffect 也不会重新触发）
    loadClassroomOptions(initCampusId);
    loadTeacherOptions(initCampusId);
    setClassDialogOpen(true);
  }

  function openEditClass(cls: ClassRow) {
    ensureDictLoaded();
    setEditClass(cls);
    setClassName(cls.name);
    setClassCampusId(cls.campus.id);
    setClassCourseId(cls.course?.id || "");
    setClassSeason(cls.season ?? null);
    setClassSeasonYear(cls.seasonYear ?? null);
    setClassAccountType(cls.accountType ?? null); // 回填账户类型供显示(编辑态 disabled;updateClass 不改)
    setClassCategoryId(cls.accountType ? (cls.category?.id ?? "") : ""); // 现行班级回填品类(编辑态课程下拉显示品类)
    setClassDeduct(String(cls.deduct));
    setClassTeacherDeduct(String(cls.teacherDeduct ?? 1));
    setClassLevel(cls.level || "");
    setClassClassroomId(cls.classroom?.id || "");
    setClassTotalPeriod(String(cls.totalPeriod || ""));
    setClassStartTime(cls.startTime ? cls.startTime.slice(0, 10) : "");
    setClassEndTime(cls.endTime ? cls.endTime.slice(0, 10) : "");
    setClassTeachers(cls.teachers.map((t) => ({ userId: t.user.id, type: t.type })));
    loadClassroomOptions(cls.campus.id);
    loadTeacherOptions(cls.campus.id);
    setClassDialogOpen(true);
  }

  async function handleSaveClass() {
    if (!className || !classCampusId) { toast.error("请填写班级名称和校区"); return; }
    if (!classCategoryId && !classCourseId) { toast.error("请选择课程"); return; }
    if (!classClassroomId) { toast.error("请选择教室"); return; }
    if (!classLevel) { toast.error("请选择级别"); return; }
    if (!classDeduct) { toast.error("请选择扣课时数"); return; }
    if (!classTeacherDeduct) { toast.error("请选择教师课时数"); return; }
    if (!classTotalPeriod || Number(classTotalPeriod) <= 0) { toast.error("请填写总课时数"); return; }
    if (!classStartTime) { toast.error("请选择开课日期"); return; }
    if (classTeachers.length === 0 || classTeachers.some((t) => !t.userId)) { toast.error("请至少添加一名教师"); return; }
    // 现行体系:选了品类(classCategoryId);历史:选了 course(classCourseId)
    const isDual = !!classCategoryId;
    const selectedCourse = isDual ? null : courses.find((c) => c.id === classCourseId);
    const isSeasonalCourse = !!selectedCourse && isCourseSeasonal(selectedCourse);
    // 现行体系建班必须选账户类型(编辑态不校验:updateClass 不支持改 accountType)
    if (isDual && !editClass && !classAccountType) {
      toast.error("现行体系课程必须选择账户类型（常规课 / 假期课）");
      return;
    }
    if (isSeasonalCourse && (!classSeason || classSeasonYear == null)) {
      toast.error("旧课程体系必须选择季节和学年");
      return;
    }
    const url = editClass ? `/api/classes/${editClass.id}` : "/api/classes";
    const method = editClass ? "PUT" : "POST";
    const result = await mutate(url, method, {
      name: className,
      campusId: classCampusId,
      // 现行体系:绑品类 categoryId + accountType(建班);历史:绑 courseId + season(现行 courseId 留空)
      ...(isDual
        ? { categoryId: classCategoryId, ...(!editClass ? { accountType: classAccountType } : {}) }
        : { courseId: classCourseId, season: isSeasonalCourse ? classSeason : null, seasonYear: isSeasonalCourse ? classSeasonYear : null }),
      deduct: Number(classDeduct),
      teacherDeduct: Number(classTeacherDeduct),
      totalPeriod: Number(classTotalPeriod),
      maxStudent: classroomOptions.find((r) => r.id === classClassroomId)?.maxStudent ?? 0,
      level: classLevel || undefined,
      classroomId: classClassroomId || undefined,
      startTime: classStartTime || undefined,
      endTime: classEndTime || undefined,
      teacherIds: classTeachers.length > 0 ? classTeachers : undefined,
    });
    if (!result) return;
    toast.success(editClass ? "更新成功" : "创建成功");
    setClassDialogOpen(false);
    loadClasses();
  }

  async function handleDeleteClass(cls: ClassRow) {
    if (!confirm(`确定删除班级「${cls.name}」吗？`)) return;
    const result = await mutate(`/api/classes/${cls.id}`, "DELETE");
    if (!result) return;
    toast.success("删除成功"); loadClasses();
  }

  // ===== 教室 CRUD =====
  function openCreateRoom() {
    ensureDictLoaded();
    setEditRoom(null);
    setRoomName("");
    setRoomCampusId(campusId || campuses[0]?.id || "");
    setRoomMaxStudent("0");
    setRoomDialogOpen(true);
  }

  function openEditRoom(room: ClassroomRow) {
    ensureDictLoaded();
    setEditRoom(room);
    setRoomName(room.name);
    setRoomCampusId(room.campus.id);
    setRoomMaxStudent(String(room.maxStudent));
    setRoomDialogOpen(true);
  }

  async function handleSaveRoom() {
    if (!roomName || !roomCampusId) { toast.error("请填写教室名称和校区"); return; }
    if (!roomMaxStudent || Number(roomMaxStudent) <= 0) { toast.error("请填写最大人数"); return; }
    const url = editRoom ? `/api/classrooms/${editRoom.id}` : "/api/classrooms";
    const method = editRoom ? "PUT" : "POST";
    const body = editRoom
      ? { name: roomName, maxStudent: Number(roomMaxStudent) }
      : { name: roomName, campusId: roomCampusId, maxStudent: Number(roomMaxStudent) };
    const result = await mutate(url, method, body);
    if (!result) return;
    toast.success(editRoom ? "更新成功" : "创建成功");
    setRoomDialogOpen(false);
    loadClassrooms();
  }

  async function handleDeleteRoom(room: ClassroomRow) {
    if (!confirm(`确定删除教室「${room.name}」吗？`)) return;
    const result = await mutate(`/api/classrooms/${room.id}`, "DELETE");
    if (!result) return;
    toast.success("删除成功"); loadClassrooms();
  }

  const totalPages = Math.ceil(total / 20);

  return {
    // 列表数据
    classes, total, loading, classrooms, classroomLoading,
    // Tab 与分页
    tab, setTab, page, setPage, totalPages,
    keyword, setKeyword, loadClasses,
    // 基础数据
    campuses, courses, teacherOptions, classroomOptions, levelOptions,
    // 班级弹窗状态
    classDialogOpen, setClassDialogOpen,
    editClass,
    className, setClassName,
    classCampusId, setClassCampusId,
    classCourseId, setClassCourseId,
    classSeason, setClassSeason,
    classSeasonYear, setClassSeasonYear,
    classAccountType, setClassAccountType,
    classCategoryId, setClassCategoryId,
    classDeduct, setClassDeduct,
    classTeacherDeduct, setClassTeacherDeduct,
    classLevel, setClassLevel,
    classClassroomId, setClassClassroomId,
    classTotalPeriod, setClassTotalPeriod,
    classStartTime, setClassStartTime,
    classEndTime, setClassEndTime,
    classTeachers, setClassTeachers,
    // 班级操作
    openCreateClass, openEditClass, handleSaveClass, handleDeleteClass,
    // 教室弹窗状态
    roomDialogOpen, setRoomDialogOpen,
    editRoom,
    roomName, setRoomName,
    roomCampusId, setRoomCampusId,
    roomMaxStudent, setRoomMaxStudent,
    // 教室操作
    openCreateRoom, openEditRoom, handleSaveRoom, handleDeleteRoom,
  };
}

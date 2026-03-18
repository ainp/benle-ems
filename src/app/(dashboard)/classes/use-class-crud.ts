"use client";

import { useEffect, useState, useCallback } from "react";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { toast } from "sonner";
import type { ClassRow, ClassroomRow, CampusOption, CourseOption } from "./types";

/** 班级与教室管理的全部状态与 CRUD 逻辑 */
export function useClassCrud() {
  const { data: classes, total, loading, fetchData } = usePaginatedFetch<ClassRow>();
  const { mutate } = useMutation();
  const { campusId } = useCampusStore();

  const [tab, setTab] = useState("classes");
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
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
  const [classDeduct, setClassDeduct] = useState("1");
  const [classMaxStudent, setClassMaxStudent] = useState("0");
  const [classSeasonTag, setClassSeasonTag] = useState("");

  // 教室弹窗
  const [roomDialogOpen, setRoomDialogOpen] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [roomCampusId, setRoomCampusId] = useState("");
  const [roomMaxStudent, setRoomMaxStudent] = useState("0");

  // 加载基础数据
  useEffect(() => {
    fetch("/api/campuses").then((r) => r.json()).then((j) => {
      if (j.success) setCampuses(j.data);
    });
    fetch("/api/courses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setCourses(j.data);
    });
  }, []);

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
    setEditClass(null);
    setClassName("");
    setClassCampusId(campuses[0]?.id || "");
    setClassCourseId("");
    setClassDeduct("1");
    setClassMaxStudent("0");
    setClassSeasonTag("");
    setClassDialogOpen(true);
  }

  function openEditClass(cls: ClassRow) {
    setEditClass(cls);
    setClassName(cls.name);
    setClassCampusId(cls.campus.id);
    setClassCourseId(cls.course?.id || "");
    setClassDeduct(String(cls.deduct));
    setClassMaxStudent(String(cls.maxStudent));
    setClassSeasonTag(cls.seasonTag || "");
    setClassDialogOpen(true);
  }

  async function handleSaveClass() {
    if (!className || !classCampusId) { toast.error("请填写班级名称和校区"); return; }
    const url = editClass ? `/api/classes/${editClass.id}` : "/api/classes";
    const method = editClass ? "PUT" : "POST";
    const result = await mutate(url, method, {
      name: className,
      campusId: classCampusId,
      courseId: classCourseId || undefined,
      deduct: Number(classDeduct),
      maxStudent: Number(classMaxStudent),
      seasonTag: classSeasonTag || undefined,
    });
    if (result) {
      toast.success(editClass ? "更新成功" : "创建成功");
      setClassDialogOpen(false);
      loadClasses();
    } else { toast.error("操作失败"); }
  }

  async function handleDeleteClass(cls: ClassRow) {
    if (!confirm(`确定删除班级「${cls.name}」吗？`)) return;
    const result = await mutate(`/api/classes/${cls.id}`, "DELETE");
    if (result) { toast.success("删除成功"); loadClasses(); }
    else toast.error("删除失败");
  }

  // ===== 教室 CRUD =====
  function openCreateRoom() {
    setRoomName("");
    setRoomCampusId(campuses[0]?.id || "");
    setRoomMaxStudent("0");
    setRoomDialogOpen(true);
  }

  async function handleSaveRoom() {
    if (!roomName || !roomCampusId) { toast.error("请填写教室名称和校区"); return; }
    const result = await mutate("/api/classrooms", "POST", {
      name: roomName,
      campusId: roomCampusId,
      maxStudent: Number(roomMaxStudent),
    });
    if (result) {
      toast.success("教室创建成功");
      setRoomDialogOpen(false);
      loadClassrooms();
    } else { toast.error("创建失败"); }
  }

  async function handleDeleteRoom(room: ClassroomRow) {
    if (!confirm(`确定删除教室「${room.name}」吗？`)) return;
    const result = await mutate(`/api/classrooms/${room.id}`, "DELETE");
    if (result) { toast.success("删除成功"); loadClassrooms(); }
    else toast.error("删除失败");
  }

  const totalPages = Math.ceil(total / 20);

  return {
    // 列表数据
    classes, total, loading, classrooms, classroomLoading,
    // Tab 与分页
    tab, setTab, page, setPage, totalPages,
    keyword, setKeyword, loadClasses,
    // 基础数据
    campuses, courses,
    // 班级弹窗状态
    classDialogOpen, setClassDialogOpen,
    editClass,
    className, setClassName,
    classCampusId, setClassCampusId,
    classCourseId, setClassCourseId,
    classDeduct, setClassDeduct,
    classMaxStudent, setClassMaxStudent,
    classSeasonTag, setClassSeasonTag,
    // 班级操作
    openCreateClass, openEditClass, handleSaveClass, handleDeleteClass,
    // 教室弹窗状态
    roomDialogOpen, setRoomDialogOpen,
    roomName, setRoomName,
    roomCampusId, setRoomCampusId,
    roomMaxStudent, setRoomMaxStudent,
    // 教室操作
    openCreateRoom, handleSaveRoom, handleDeleteRoom,
  };
}

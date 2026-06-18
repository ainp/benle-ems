"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tabs, TabsContent, TabsList, TabsTrigger,
} from "@/components/ui/tabs";
import { Plus, Search } from "lucide-react";
import { ClassTable } from "./class-table";
import { ClassroomTable } from "./classroom-table";
import { ClassDialog } from "./class-dialog";
import { ClassroomDialog } from "./classroom-dialog";
import { useClassCrud } from "./use-class-crud";
import { useAuth } from "@/hooks/use-auth";

export default function ClassesPage() {
  const { userId, dataScope } = useAuth();
  const isTeacherOnly = dataScope === "teacher";
  const {
    classes, total, loading, classrooms, classroomLoading,
    tab, setTab, page, setPage, totalPages,
    keyword, setKeyword, loadClasses,
    campuses, courses, teacherOptions, classroomOptions, levelOptions,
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
    openCreateClass, openEditClass, handleSaveClass, handleDeleteClass,
    roomDialogOpen, setRoomDialogOpen,
    editRoom,
    roomName, setRoomName,
    roomCampusId, setRoomCampusId,
    roomMaxStudent, setRoomMaxStudent,
    openCreateRoom, openEditRoom, handleSaveRoom, handleDeleteRoom,
  } = useClassCrud();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">班级排课</h1>
          <p className="mt-1 text-sm text-muted-foreground">管理教室、班级、排课和考勤</p>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="classes">班级管理</TabsTrigger>
          <TabsTrigger value="classrooms">教室管理</TabsTrigger>
        </TabsList>

        {/* ===== 班级 Tab ===== */}
        <TabsContent value="classes" className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="搜索班级名称/编号..." value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && loadClasses()}
                className="pl-9" />
            </div>
            <Button onClick={openCreateClass}>
              <Plus className="mr-2 h-4 w-4" />新增班级
            </Button>
          </div>

          <ClassTable classes={classes} loading={loading} onEdit={openEditClass} onDelete={handleDeleteClass}
            isTeacherOnly={isTeacherOnly} currentUserId={userId} onCreate={openCreateClass} />

          {total > 0 && (
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">共 {total} 个班级</p>
              {totalPages > 1 && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}>上一页</Button>
                  <span className="flex items-center text-sm text-muted-foreground">{page} / {totalPages}</span>
                  <Button variant="outline" size="sm" disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}>下一页</Button>
                </div>
              )}
            </div>
          )}
        </TabsContent>

        {/* ===== 教室 Tab ===== */}
        <TabsContent value="classrooms" className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={openCreateRoom}>
              <Plus className="mr-2 h-4 w-4" />新增教室
            </Button>
          </div>

          <ClassroomTable classrooms={classrooms} loading={classroomLoading} onEdit={openEditRoom} onDelete={handleDeleteRoom} onCreate={openCreateRoom} />
        </TabsContent>
      </Tabs>

      {/* 班级创建/编辑弹窗 */}
      <ClassDialog
        open={classDialogOpen} onOpenChange={setClassDialogOpen}
        editClass={editClass} campuses={campuses} courses={courses}
        teacherOptions={teacherOptions} classroomOptions={classroomOptions}
        levelOptions={levelOptions}
        className={className} onClassNameChange={setClassName}
        classCampusId={classCampusId} onClassCampusIdChange={setClassCampusId}
        classCourseId={classCourseId} onClassCourseIdChange={setClassCourseId}
        classSeason={classSeason} onClassSeasonChange={setClassSeason}
        classSeasonYear={classSeasonYear} onClassSeasonYearChange={setClassSeasonYear}
        classAccountType={classAccountType} onClassAccountTypeChange={setClassAccountType}
        classCategoryId={classCategoryId} onClassCategoryIdChange={setClassCategoryId}
        classDeduct={classDeduct} onClassDeductChange={setClassDeduct}
        classTeacherDeduct={classTeacherDeduct} onClassTeacherDeductChange={setClassTeacherDeduct}
        classLevel={classLevel} onClassLevelChange={setClassLevel}
        classClassroomId={classClassroomId} onClassClassroomIdChange={setClassClassroomId}
        classTotalPeriod={classTotalPeriod} onClassTotalPeriodChange={setClassTotalPeriod}
        classStartTime={classStartTime} onClassStartTimeChange={setClassStartTime}
        classEndTime={classEndTime} onClassEndTimeChange={setClassEndTime}
        classTeachers={classTeachers} onClassTeachersChange={setClassTeachers}
        onSave={handleSaveClass}
      />

      {/* 教室创建弹窗 */}
      <ClassroomDialog
        open={roomDialogOpen} onOpenChange={setRoomDialogOpen}
        isEdit={!!editRoom} campuses={campuses}
        roomName={roomName} onRoomNameChange={setRoomName}
        roomCampusId={roomCampusId} onRoomCampusIdChange={setRoomCampusId}
        roomMaxStudent={roomMaxStudent} onRoomMaxStudentChange={setRoomMaxStudent}
        onSave={handleSaveRoom}
      />
    </div>
  );
}

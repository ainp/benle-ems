"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { CampusOption } from "./types";

// 教室创建/编辑弹窗的属性
interface ClassroomDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isEdit: boolean;
  campuses: CampusOption[];
  roomName: string;
  onRoomNameChange: (v: string) => void;
  roomCampusId: string;
  onRoomCampusIdChange: (v: string) => void;
  roomMaxStudent: string;
  onRoomMaxStudentChange: (v: string) => void;
  onSave: () => void;
}

export function ClassroomDialog({
  open, onOpenChange, isEdit, campuses,
  roomName, onRoomNameChange,
  roomCampusId, onRoomCampusIdChange,
  roomMaxStudent, onRoomMaxStudentChange,
  onSave,
}: ClassroomDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{isEdit ? "编辑教室" : "新增教室"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="roomName" className="text-sm font-medium">教室名称 *</label>
            <Input id="roomName" value={roomName} onChange={(e) => onRoomNameChange(e.target.value)} placeholder="如 A101" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label htmlFor="roomCampus" className="text-sm font-medium">校区 *</label>
              <Select value={roomCampusId} onValueChange={onRoomCampusIdChange}>
                <SelectTrigger><SelectValue placeholder="选择校区" /></SelectTrigger>
                <SelectContent>
                  {campuses.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label htmlFor="roomMaxStudent" className="text-sm font-medium">最大人数 *</label>
              <Input id="roomMaxStudent" type="number" value={roomMaxStudent} onChange={(e) => onRoomMaxStudentChange(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={onSave}>{isEdit ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

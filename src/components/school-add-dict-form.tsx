"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

interface SchoolAddDictFormProps {
  campusId: string;
  campusCity: string;
  creating: boolean;
  setCreating: (v: boolean) => void;
  onSelect: (id: string) => void;
  loadSchools: () => void;
  onCancel: () => void;
}

// 添加新学校到字典并启用的表单子组件
export function SchoolAddDictForm({
  campusId,
  campusCity,
  creating,
  setCreating,
  onSelect,
  loadSchools,
  onCancel,
}: SchoolAddDictFormProps) {
  const [newSchool, setNewSchool] = useState({ name: "", level: "", district: "", address: "" });

  // 添加到字典并启用
  async function handleAddToDict() {
    if (!newSchool.name.trim() || !newSchool.level || !newSchool.district.trim()) {
      toast.error("请填写必填字段");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/campus-schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _action: "addToDict",
          campusId,
          name: newSchool.name.trim(),
          level: newSchool.level,
          city: campusCity || "未知",
          district: newSchool.district.trim(),
          address: newSchool.address.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("学校已添加并启用");
        onSelect(json.data.id);
        loadSchools();
      } else {
        toast.error(json.error?.message || "添加失败");
      }
    } catch {
      toast.error("添加失败");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">添加新学校到字典并启用</p>
      <Input
        value={newSchool.name}
        onChange={(e) => setNewSchool((s) => ({ ...s, name: e.target.value }))}
        placeholder="学校名称 *"
        className="h-8 text-sm"
        autoFocus
      />
      <div className="grid grid-cols-2 gap-2">
        <select
          value={newSchool.level}
          onChange={(e) => setNewSchool((s) => ({ ...s, level: e.target.value }))}
          className="h-8 text-sm rounded-md border px-2"
        >
          <option value="">学校类型 *</option>
          <option value="幼儿园">幼儿园</option>
          <option value="小学">小学</option>
          <option value="初中">初中</option>
          <option value="高中">高中</option>
        </select>
        <Input
          value={newSchool.district}
          onChange={(e) => setNewSchool((s) => ({ ...s, district: e.target.value }))}
          placeholder="区划 *"
          className="h-8 text-sm"
        />
      </div>
      <Input
        value={newSchool.address}
        onChange={(e) => setNewSchool((s) => ({ ...s, address: e.target.value }))}
        placeholder="地址（选填）"
        className="h-8 text-sm"
      />
      <div className="flex gap-2">
        <Button type="button" size="sm" className="h-8" onClick={handleAddToDict} disabled={creating}>
          {creating ? "..." : "添加并启用"}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-8" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );
}

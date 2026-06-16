"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { useDictSearch } from "@/hooks/use-dict-search";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campusId: string;
  campusName: string;
  campusCity: string;
  onSuccess: () => void;
}

export function SchoolsAddDialog({ open, onOpenChange, campusId, campusName, campusCity, onSuccess }: Props) {
  const [addDictMode, setAddDictMode] = useState(false);
  const [newSchool, setNewSchool] = useState({ name: "", level: "", district: "", address: "" });
  const { mutate } = useMutation();

  const dict = useDictSearch({ campusCity, active: open });

  // 城市下拉选项：确保当前城市（默认校区城市）始终可选
  const cityOptions = dict.city && !dict.cities.includes(dict.city)
    ? [dict.city, ...dict.cities] : dict.cities;

  function resetDialog() {
    dict.reset(); setAddDictMode(false);
    setNewSchool({ name: "", level: "", district: "", address: "" });
  }

  async function enableFromDict(d: { id: string }) {
    const result = await mutate("/api/campus-schools", "POST", { schoolDictId: d.id, campusId });
    if (result) {
      toast.success("学校已启用"); onOpenChange(false); resetDialog(); onSuccess();
    }
  }

  async function handleAddToDict() {
    if (!newSchool.name.trim() || !newSchool.level || !newSchool.district.trim()) {
      toast.error("请填写必填字段"); return;
    }
    const result = await mutate("/api/campus-schools", "POST", {
      _action: "addToDict", campusId, name: newSchool.name.trim(), level: newSchool.level,
      city: dict.city || campusCity || "未知", district: newSchool.district.trim(),
      address: newSchool.address.trim() || undefined,
    });
    if (result) {
      toast.success("学校已添加并启用"); onOpenChange(false); resetDialog(); onSuccess();
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) resetDialog(); }}>
      <DialogContent className="sm:max-w-[560px] sm:max-h-[85vh]">
        <DialogHeader><DialogTitle>添加学校到 {campusName}</DialogTitle></DialogHeader>
        {addDictMode ? (
          <AddDictForm newSchool={newSchool} setNewSchool={setNewSchool}
            onSubmit={handleAddToDict} onBack={() => setAddDictMode(false)} />
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">从学校字典搜索{dict.city ? `（${dict.city}）` : ""}</label>
              <div className="flex flex-wrap gap-2">
                {cityOptions.length > 0 && (
                  <Select value={dict.city} onValueChange={(v) => dict.setCity(v)}>
                    <SelectTrigger className="w-24"><SelectValue placeholder="城市" /></SelectTrigger>
                    <SelectContent>
                      {cityOptions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                <Select value={dict.filterLevel || "__all__"} onValueChange={(v) => dict.setFilterLevel(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="w-24"><SelectValue placeholder="类型" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">全部类型</SelectItem>
                    <SelectItem value="幼儿园">幼儿园</SelectItem>
                    <SelectItem value="小学">小学</SelectItem>
                    <SelectItem value="初中">初中</SelectItem>
                  </SelectContent>
                </Select>
                {dict.districts.length > 0 && (
                  <Select value={dict.filterDistrict || "__all__"} onValueChange={(v) => dict.setFilterDistrict(v === "__all__" ? "" : v)}>
                    <SelectTrigger className="w-28"><SelectValue placeholder="区划" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">全部区划</SelectItem>
                      {dict.districts.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="flex gap-2">
                <Input value={dict.keyword} onChange={(e) => dict.setKeyword(e.target.value)}
                  placeholder="输入学校名称搜索..."
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); dict.search(); } }} autoFocus />
                <Button type="button" variant="outline" size="sm" onClick={dict.search} disabled={dict.searching}>
                  {dict.searching ? "..." : "搜索"}
                </Button>
              </div>
            </div>
            {dict.results.length > 0 && (
              <>
                <p className="text-xs text-muted-foreground">
                  共 {dict.total} 条{dict.hasMore ? `，已加载 ${dict.results.length} 条` : ""}
                </p>
                <div ref={dict.listRef} className="overflow-y-auto rounded-md border divide-y"
                  style={{ maxHeight: "calc(85vh - 310px)" }}>
                  {dict.results.map((d) => (
                    <button key={d.id} type="button"
                      className="flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-accent text-left"
                      onClick={() => enableFromDict(d)}>
                      <div>
                        <span className="font-medium">{d.name}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{d.level} · {d.district}</span>
                      </div>
                      <span className="text-xs text-primary">启用</span>
                    </button>
                  ))}
                  {dict.loadingMore && (
                    <p className="text-center text-xs text-muted-foreground py-2">加载中...</p>
                  )}
                </div>
              </>
            )}
            <DialogFooter className="justify-between sm:justify-between">
              <Button variant="outline" size="sm" onClick={() => setAddDictMode(true)}>字典没有？手动添加</Button>
              <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 手动添加学校到字典的表单 */
function AddDictForm({ newSchool, setNewSchool, onSubmit, onBack }: {
  newSchool: { name: string; level: string; district: string; address: string };
  setNewSchool: React.Dispatch<React.SetStateAction<typeof newSchool>>;
  onSubmit: () => void;
  onBack: () => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">字典中找不到？填写信息后自动添加到字典并启用到当前校区</p>
      <div className="space-y-2">
        <label className="text-sm font-medium">学校名称 *</label>
        <Input value={newSchool.name} onChange={(e) => setNewSchool((s) => ({ ...s, name: e.target.value }))} placeholder="请输入学校全称" />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-sm font-medium">学校类型 *</label>
          <Select value={newSchool.level} onValueChange={(v) => setNewSchool((s) => ({ ...s, level: v }))}>
            <SelectTrigger><SelectValue placeholder="请选择" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="幼儿园">幼儿园</SelectItem>
              <SelectItem value="小学">小学</SelectItem>
              <SelectItem value="初中">初中</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium">区划 *</label>
          <Input value={newSchool.district} onChange={(e) => setNewSchool((s) => ({ ...s, district: e.target.value }))} placeholder="如：香洲区" />
        </div>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-medium">地址</label>
        <Input value={newSchool.address} onChange={(e) => setNewSchool((s) => ({ ...s, address: e.target.value }))} placeholder="学校地址（选填）" />
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onBack}>返回搜索</Button>
        <Button onClick={onSubmit}>添加并启用</Button>
      </DialogFooter>
    </div>
  );
}

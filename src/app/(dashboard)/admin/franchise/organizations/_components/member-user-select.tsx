"use client";

/**
 * 成员管理「用户」选择器 — 按被编辑主体过滤候选 + 可搜索 +（仅 HQ）校区筛选
 *
 * 候选范围由后端 `GET /api/users?simple=true&organizationId=` 决定：
 *   该主体名下校区员工 ∪ 尚未归属任何主体的游离用户（见 orgMembershipWhere）。
 * 总部员工多（数百），故走服务端关键词搜索（昵称/登录名/手机号，防抖 300ms）+ 校区筛选；
 * 加盟商员工有限，不输入也能列全。
 */

import { useCallback, useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

const ALL = "__all__"; // shadcn SelectItem 不允许空字符串 value

interface MemberUser {
  id: string;
  nickname: string;
  username: string;
  mobile: string | null;
  userCampuses: { campus: { id: string; name: string } }[];
}
interface CampusOption { id: string; name: string }

interface Props {
  organizationId: string;
  /** direct=总部（员工多，显示校区筛选）；franchisee=加盟商（员工少，仅搜索） */
  orgType: "direct" | "franchisee";
  value: string;
  onChange: (userId: string) => void;
  disabled?: boolean;
}

export function MemberUserSelect({ organizationId, orgType, value, onChange, disabled }: Props) {
  const isHq = orgType === "direct";
  const [keyword, setKeyword] = useState("");
  const [debounced, setDebounced] = useState("");
  const [campusFilter, setCampusFilter] = useState<string>(ALL);
  const [users, setUsers] = useState<MemberUser[]>([]);
  const [campuses, setCampuses] = useState<CampusOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<MemberUser | null>(null);

  // 关键词防抖 300ms（与用户管理一致）
  useEffect(() => {
    const t = setTimeout(() => setDebounced(keyword.trim()), 300);
    return () => clearTimeout(t);
  }, [keyword]);

  // HQ 才拉「本主体名下校区」作筛选项
  useEffect(() => {
    if (!isHq || !organizationId) return;
    fetch(`/api/campuses?simple=true&organizationId=${organizationId}`)
      .then((r) => r.json())
      .then((j) => { if (j.success && Array.isArray(j.data)) setCampuses(j.data); })
      .catch(() => {});
  }, [isHq, organizationId]);

  const load = useCallback(() => {
    if (!organizationId) return;
    setLoading(true);
    const p = new URLSearchParams({ simple: "true", organizationId });
    if (debounced) p.set("keyword", debounced);
    if (isHq && campusFilter !== ALL) p.set("campusId", campusFilter);
    fetch(`/api/users?${p.toString()}`)
      .then((r) => r.json())
      .then((j) => { if (j.success && Array.isArray(j.data)) setUsers(j.data); })
      .finally(() => setLoading(false));
  }, [organizationId, debounced, isHq, campusFilter]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          placeholder="搜索昵称 / 登录名 / 手机号"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          className="h-9 flex-1"
          disabled={disabled}
        />
        {isHq && (
          <Select value={campusFilter} onValueChange={setCampusFilter} disabled={disabled}>
            <SelectTrigger className="h-9 w-36"><SelectValue placeholder="校区" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>全部校区</SelectItem>
              {campuses.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="rounded-md border max-h-56 overflow-y-auto">
        {loading ? (
          <p className="text-center text-sm text-muted-foreground py-6">加载中...</p>
        ) : users.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-6">
            {debounced ? "没有符合条件的用户" : "暂无可授权用户"}
          </p>
        ) : users.map((u) => (
          <button
            type="button"
            key={u.id}
            onClick={() => { setSelected(u); onChange(u.id); }}
            disabled={disabled}
            className={`w-full text-left px-3 py-2 border-b last:border-0 hover:bg-muted/50 disabled:opacity-50 ${
              value === u.id ? "bg-primary/10" : ""
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{u.nickname}</span>
              <span className="text-xs text-muted-foreground font-mono">{u.username}</span>
              {u.mobile && <span className="text-xs text-muted-foreground">{u.mobile}</span>}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {u.userCampuses.length > 0
                ? u.userCampuses.map((uc) => uc.campus.name).join("、")
                : "未分配校区"}
            </div>
          </button>
        ))}
      </div>

      {selected && value === selected.id && (
        <p className="text-xs text-muted-foreground">已选：{selected.nickname}（{selected.username}）</p>
      )}
    </div>
  );
}

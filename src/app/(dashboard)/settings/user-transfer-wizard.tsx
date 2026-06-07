"use client";

import { useEffect, useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { UserCombobox } from "@/components/user-combobox";

type DepKey =
  | "leadsAsSales"
  | "leadsAsTelemarketing"
  | "leadsAsMarketer"
  | "orders"
  | "schedulesAsTeacher"
  | "schedulesAsAssistant"
  | "classesAsLead"
  | "classesAsAssistant"
  | "approvals"
  | "modifies"
  | "adjusts"
  | "refunds"
  | "codes"
  | "policies";

type Candidate = {
  id: string;
  nickname: string;
  username: string;
  roleCodes: string[];
  roleNames?: string[];
  campuses?: { id: string; name: string }[];
};

type DependenciesResponse = {
  counts: Record<DepKey, number> & { total: number };
  labels: Record<DepKey, string>;
  fromUserRoles: string[];
  fromUserCampusIds: string[];
  candidates: Candidate[];
};

type TransferMode = "single" | "per_type" | "disable_only";
type TransferAction = "reassign" | "offboard";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  user: { id: string; nickname: string; username: string } | null;
  /** reassign = 转岗（仅业务转移）；offboard = 离职（停用+解绑微信） */
  action: TransferAction;
  onSuccess: () => void;
}

export function UserTransferWizard({ open, onOpenChange, user, action, onSuccess }: Props) {
  const { mutate, loading: submitting, lastErrorRef } = useMutation();
  const [data, setData] = useState<DependenciesResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [mode, setMode] = useState<TransferMode>("single");
  const [singleTo, setSingleTo] = useState<string>("");
  const [perType, setPerType] = useState<Partial<Record<DepKey, string>>>({});
  /** 跨角色：勾选后接收人不再受角色限制（service 层 force=true） */
  const [crossRole, setCrossRole] = useState(false);

  // 进入向导时重置状态。必须连 data 一起清空：否则上一个用户的依赖结果残留，
  // noDependency 会用陈旧值参与「纠正 mode」effect 的依赖比对，导致 mode 残留 single（见 lessons）。
  useEffect(() => {
    if (open && user) {
      setStep(1);
      setMode("single");
      setSingleTo("");
      setPerType({});
      setCrossRole(false);
      setData(null);
    }
  }, [open, user]);

  // 加载依赖 + 候选人（crossRole 变化时重新拉，扩大候选范围）
  useEffect(() => {
    if (!open || !user) return;
    setLoading(true);
    const url = `/api/users/${user.id}/dependencies${crossRole ? "?includeOtherRoles=true" : ""}`;
    fetch(url)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setData(j.data);
        else toast.error(j.error?.message ?? "加载依赖失败");
      })
      .catch(() => toast.error("加载依赖失败"))
      .finally(() => setLoading(false));
  }, [open, user, crossRole]);

  const counts = data?.counts;
  const labels = data?.labels;
  const candidates = data?.candidates ?? [];

  const activeKeys = useMemo<DepKey[]>(() => {
    if (!counts) return [];
    return (Object.keys(counts) as (keyof typeof counts)[])
      .filter((k) => k !== "total" && (counts[k] as number) > 0) as DepKey[];
  }, [counts]);

  const noDependency = (counts?.total ?? 0) === 0;

  // 依赖加载完成后回正 mode：offboard 无依赖→disable_only，有依赖→single（有效默认）；
  // 转岗恒 single。两个分支都必须给出【有效】mode——否则有依赖用户加载后会卡在上一轮残留的
  // disable_only（对有依赖无效，第 2 步无模式选中），连续办有依赖用户时尤甚（Codex stop-time review）。
  // 仅在 [noDependency, action] 变化时触发，不会覆盖用户在第 2 步手动选的 per_type（加载后这两者不再变）。
  useEffect(() => {
    if (action === "reassign") {
      setMode("single");
    } else {
      setMode(noDependency ? "disable_only" : "single");
    }
  }, [noDependency, action]);

  function canGoToStep3(): boolean {
    if (!counts) return false;
    if (mode === "disable_only") return noDependency;
    if (mode === "single") return !!singleTo;
    if (mode === "per_type") return activeKeys.every((k) => !!perType[k]);
    return false;
  }

  async function handleSubmit() {
    if (!user) return;
    // 以当前 noDependency 为权威推导有效 mode：离职且无业务时强制 disable_only，
    // 不信任可能残留为 "single" 的 mode state（连续办多个 0 依赖用户时纠正 effect 不重触发，
    // 会留下 mode="single" + singleTo="" → 提交空接收人触发 users_successorUserId_fkey）。
    const effectiveMode: TransferMode =
      action === "offboard" && noDependency ? "disable_only" : mode;
    const body: { action: TransferAction; mode: TransferMode; toUserId?: string; perType?: Partial<Record<DepKey, string>>; force?: boolean } = { action, mode: effectiveMode };
    if (effectiveMode === "single") body.toUserId = singleTo;
    if (effectiveMode === "per_type") body.perType = perType;
    if (crossRole) body.force = true;

    const result = await mutate(`/api/users/${user.id}/transfer`, "POST", body);
    if (result) {
      const r = result as { totalAffected: number; details: Record<string, { count: number }> };
      const verb = action === "offboard" ? "停用" : "转岗";
      const summary = noDependency
        ? `用户已${verb}`
        : `已转移 ${r.totalAffected} 条业务，用户已${verb}`;
      toast.success(summary);
      onOpenChange(false);
      onSuccess();
    } else {
      toast.error(lastErrorRef.current ?? "操作失败");
    }
  }

  function getCandidateName(id: string): string {
    return candidates.find((c) => c.id === id)?.nickname ?? id;
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>
            {action === "offboard" ? "离职" : "转岗"}：{user?.nickname}
          </SheetTitle>
          <SheetDescription>
            {action === "offboard"
              ? "离职后用户立即停用、微信自动解绑、登录名可被新用户复用，未完成业务需转交给其他人继续跟进。"
              : "转岗仅把未完成业务转交给其他人，原用户保持启用、微信绑定不变；转岗生效后会强制重新登录刷新角色权限。"}
          </SheetDescription>
        </SheetHeader>

        {/* 步骤指示器 */}
        <div className="flex items-center gap-2 my-6 text-sm">
          {[1, 2, 3].map((n) => (
            <div key={n} className="flex items-center gap-2">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center font-medium ${
                  step >= n ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {n}
              </div>
              <span className={step >= n ? "" : "text-muted-foreground"}>
                {n === 1 ? "盘点依赖" : n === 2 ? "选择接收人" : "确认执行"}
              </span>
              {n < 3 && <div className="w-8 h-px bg-border" />}
            </div>
          ))}
        </div>

        {/* Step 1: 加载依赖 */}
        {step === 1 && (
          <div className="space-y-4">
            {loading || !data ? (
              <div className="flex items-center justify-center py-12 text-muted-foreground">
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                正在盘点该用户名下的业务...
              </div>
            ) : noDependency ? (
              action === "offboard" ? (
                <div className="rounded-md border border-green-200 bg-green-50 p-4 text-sm">
                  ✅ 该用户名下没有未完成业务，可直接离职停用。
                </div>
              ) : (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                  ⚠️ 该用户名下没有未完成业务，无需转岗。如要停用账号请改走「离职」流程。
                </div>
              )
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  共 <strong className="text-foreground">{counts?.total}</strong> 条业务需要转移：
                </p>
                <div className="rounded-md border divide-y">
                  {activeKeys.map((k) => (
                    <div key={k} className="flex items-center justify-between p-3 text-sm">
                      <span>{labels?.[k]}</span>
                      <Badge variant="secondary">{counts?.[k]} 条</Badge>
                    </div>
                  ))}
                </div>
                {candidates.length === 0 && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                    ⚠️ 没有找到合适的接收人（要求：相同角色 + 校区有交集 + 状态正常）。请先创建/启用合适的同事，再回来执行转岗。
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-4">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                onClick={() => setStep(noDependency ? 3 : 2)}
                disabled={loading || (!noDependency && candidates.length === 0)}
              >
                下一步
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: 选择模式 + 接收人 */}
        {step === 2 && counts && labels && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>转移模式</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={`rounded-md border p-3 text-left text-sm ${
                    mode === "single" ? "border-primary bg-primary/5" : ""
                  }`}
                  onClick={() => setMode("single")}
                >
                  <div className="font-medium">一键全转</div>
                  <div className="text-xs text-muted-foreground mt-1">
                    所有业务转给同一个接收人
                  </div>
                </button>
                <button
                  type="button"
                  className={`rounded-md border p-3 text-left text-sm ${
                    mode === "per_type" ? "border-primary bg-primary/5" : ""
                  }`}
                  onClick={() => setMode("per_type")}
                >
                  <div className="font-medium">按业务分别指定</div>
                  <div className="text-xs text-muted-foreground mt-1">
                    每类业务可指定不同接收人
                  </div>
                </button>
              </div>
            </div>

            {mode === "single" && (
              <div className="space-y-2">
                <Label>接收人（共 {candidates.length} 位候选）</Label>
                <UserCombobox
                  candidates={candidates}
                  value={singleTo}
                  onChange={setSingleTo}
                />
              </div>
            )}

            {mode === "per_type" && (
              <div className="space-y-3">
                {activeKeys.map((k) => (
                  <div key={k} className="space-y-1">
                    <Label className="text-xs">
                      {labels[k]}（{counts[k]} 条）
                    </Label>
                    <UserCombobox
                      candidates={candidates}
                      value={perType[k] ?? ""}
                      onChange={(v) => setPerType((prev) => ({ ...prev, [k]: v }))}
                    />
                  </div>
                ))}
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer select-none border-t pt-3">
              <input
                type="checkbox"
                checked={crossRole}
                onChange={(e) => setCrossRole(e.target.checked)}
                className="mt-0.5 cursor-pointer"
              />
              <span>
                <strong className="text-amber-700">允许跨角色转移</strong>
                <span className="ml-1">：接收人不受角色限制（如销售业务转给前台、管理员临时接管教师课程）。仅在确实需要时勾选。</span>
              </span>
            </label>

            <div className="flex justify-between gap-2 pt-4">
              <Button variant="outline" onClick={() => setStep(1)}>
                上一步
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  取消
                </Button>
                <Button onClick={() => setStep(3)} disabled={!canGoToStep3()}>
                  下一步
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: 预览 + 确认 */}
        {step === 3 && counts && labels && (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-4 space-y-2 text-sm">
              <div className="font-medium">即将执行：</div>
              {noDependency ? (
                <div>停用用户「{user?.nickname}」（无业务转移）</div>
              ) : (
                <>
                  <div>停用用户「{user?.nickname}」并转移以下业务：</div>
                  <ul className="list-disc list-inside space-y-1 pl-2">
                    {activeKeys.map((k) => {
                      const to = mode === "single" ? singleTo : perType[k];
                      return (
                        <li key={k}>
                          {labels[k]}（{counts[k]} 条）→ <strong>{getCandidateName(to ?? "")}</strong>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              {action === "offboard" ? (
                <>⚠️ 此操作不可撤销。原用户将停用、微信自动解绑、登录名立即可被新用户复用。已完成的历史业务（已支付订单、已结课记录）仍归属原用户用于审计。</>
              ) : (
                <>⚠️ 转岗后原用户保持启用、微信绑定不变；下一次登录将刷新角色权限。已转移的业务后续由新接收人负责跟进。</>
              )}
            </div>
            <div className="flex justify-between gap-2 pt-4">
              <Button variant="outline" onClick={() => setStep(noDependency ? 1 : 2)}>
                上一步
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  取消
                </Button>
                <Button onClick={handleSubmit} disabled={submitting} variant={action === "offboard" ? "destructive" : "default"}>
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                      执行中...
                    </>
                  ) : (
                    action === "offboard" ? "确认离职并转移业务" : "确认转岗"
                  )}
                </Button>
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

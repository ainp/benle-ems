"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, Phone, MessageCircle, MapPin, Users } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { format } from "date-fns";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { FollowUpFormDialog } from "./follow-up-form-dialog";
import { toast } from "sonner";

const CONTACT_ICONS: Record<number, React.ReactNode> = {
  1: <Phone className="h-4 w-4" />,
  2: <MessageCircle className="h-4 w-4" />,
  3: <MapPin className="h-4 w-4" />,
  4: <Users className="h-4 w-4" />,
};

const CONTACT_LABELS: Record<number, string> = {
  1: "电话", 2: "微信", 3: "到访", 4: "面谈",
};

interface FollowUpItem {
  id: string;
  contactType: number;
  intention: number | null;
  followUpProgress: number | null;
  detail: string | null;
  result: string | null;
  followTime: string | null;
  booked: boolean;
  createdAt: string;
  createdByUser: { id: string; nickname: string } | null;
}

interface FollowUpListProps {
  leadId: string;
  studentId: string;
  campusId: string;
}

export function FollowUpList({ leadId, studentId, campusId }: FollowUpListProps) {
  const { data, total, loading, fetchData } = usePaginatedFetch<FollowUpItem>();
  const [formOpen, setFormOpen] = useState(false);

  const loadData = useCallback(() => {
    const params = new URLSearchParams({
      campusId,
      leadId,
      page: "1",
      pageSize: "50",
    });
    fetchData(`/api/follow-ups?${params}`);
  }, [campusId, leadId, fetchData]);

  useEffect(() => { loadData(); }, [loadData]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">共 {total} 条沟通记录</p>
        <Button size="sm" onClick={() => setFormOpen(true)}>
          <Plus className="mr-1 h-4 w-4" />
          添加沟通记录
        </Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : data.length === 0 ? (
        <EmptyState size="sm" icon={MessageCircle} title="暂无沟通记录" />
      ) : (
        <div className="space-y-3">
          {data.map((item) => (
            <Card key={item.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                      {CONTACT_ICONS[item.contactType] || <Phone className="h-4 w-4" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">
                          {CONTACT_LABELS[item.contactType] || "未知"}
                        </span>
                        {item.intention && (
                          <span className="text-xs text-amber-500">
                            {"★".repeat(item.intention)}
                          </span>
                        )}
                        {item.booked && (
                          <Badge variant="secondary" className="text-xs">
                            已约访
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.createdByUser?.nickname || "系统"} ·{" "}
                        {format(new Date(item.createdAt), "yyyy-MM-dd HH:mm")}
                      </p>
                    </div>
                  </div>
                </div>
                {item.detail && (
                  <p className="mt-2 text-sm text-muted-foreground whitespace-pre-wrap">
                    {item.detail}
                  </p>
                )}
                {item.result && (
                  <p className="mt-1 text-sm">
                    <span className="text-muted-foreground">结果: </span>
                    {item.result}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <FollowUpFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        leadId={leadId}
        studentId={studentId}
        campusId={campusId}
        onSuccess={loadData}
      />
    </div>
  );
}

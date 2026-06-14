"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, MapPin, Check, X } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { format } from "date-fns";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { VisitFormDialog } from "./visit-form-dialog";

interface VisitItem {
  id: string;
  visitedTime: string;
  startTime: string | null;
  endTime: string | null;
  validTurn: boolean;
  questionnaire: Record<string, unknown> | null;
  parentName: string | null;
  parentRelation: string | null;
  remark: string | null;
  createdAt: string;
  createdByUser: { id: string; nickname: string } | null;
}

interface VisitListProps {
  leadId: string;
  studentId: string;
  campusId: string;
}

export function VisitList({ leadId, studentId, campusId }: VisitListProps) {
  const { data, total, loading, fetchData } = usePaginatedFetch<VisitItem>();
  const [formOpen, setFormOpen] = useState(false);

  const loadData = useCallback(() => {
    const params = new URLSearchParams({ campusId, leadId, page: "1", pageSize: "50" });
    fetchData(`/api/visits?${params}`);
  }, [campusId, leadId, fetchData]);

  useEffect(() => { loadData(); }, [loadData]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">共 {total} 条到访记录</p>
        <Button size="sm" onClick={() => setFormOpen(true)}>
          <Plus className="mr-1 h-4 w-4" />
          添加到访记录
        </Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : data.length === 0 ? (
        <EmptyState size="sm" icon={MapPin} title="暂无到访记录" />
      ) : (
        <div className="space-y-3">
          {data.map((item) => (
            <Card key={item.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                      <MapPin className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">
                          {format(new Date(item.visitedTime), "yyyy-MM-dd HH:mm")}
                        </span>
                        <Badge variant={item.validTurn ? "default" : "outline"}>
                          {item.validTurn ? (
                            <><Check className="mr-1 h-3 w-3" />有效到访</>
                          ) : (
                            <><X className="mr-1 h-3 w-3" />无效到访</>
                          )}
                        </Badge>
                      </div>
                      {item.startTime && item.endTime && (
                        <p className="text-xs text-muted-foreground">
                          体验课: {format(new Date(item.startTime), "HH:mm")} - {format(new Date(item.endTime), "HH:mm")}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                {item.parentName && (
                  <p className="mt-2 text-sm">
                    <span className="text-muted-foreground">陪同家长: </span>
                    {item.parentName}
                    {item.parentRelation && ` (${item.parentRelation})`}
                  </p>
                )}
                {item.remark && (
                  <p className="mt-1 text-sm text-muted-foreground">{item.remark}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <VisitFormDialog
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

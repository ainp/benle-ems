"use client";

/**
 * 校区应急码管理 Tab
 * 支持按校区分组查看、新增、启用/停用、删除
 */

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Trash2, ToggleLeft, ToggleRight, QrCode } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { QrCodeFormDialog } from "./qr-code-form-dialog";

interface QrCodeRow {
  id: string;
  campusId: string;
  campus: { id: string; name: string };
  name: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export function QrCodesTab() {
  const { mutate } = useMutation();
  const [list, setList] = useState<QrCodeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<QrCodeRow | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/campus-qr-codes");
    const json = await res.json();
    if (json.success) setList(json.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  async function handleToggle(item: QrCodeRow) {
    const result = await mutate(`/api/campus-qr-codes/${item.id}`, "PUT", {
      isActive: !item.isActive,
    });
    if (result) {
      toast.success(item.isActive ? "已停用" : "已启用");
      loadData();
    }
  }

  async function handleDelete(item: QrCodeRow) {
    if (!confirm(`确定删除应急码「${item.name}」吗？`)) return;
    const result = await mutate(`/api/campus-qr-codes?id=${item.id}`, "DELETE");
    if (result) { toast.success("已删除"); loadData(); }
  }

  function handleAdd() {
    setEditing(null);
    setDialogOpen(true);
  }

  function handleEdit(item: QrCodeRow) {
    setEditing(item);
    setDialogOpen(true);
  }

  // 按校区分组
  const grouped = list.reduce<Record<string, { campusName: string; items: QrCodeRow[] }>>((acc, item) => {
    const key = item.campusId;
    if (!acc[key]) acc[key] = { campusName: item.campus.name, items: [] };
    acc[key].items.push(item);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          管理各校区的应急码（银行静态二维码），销售在线下支付时展示给学生扫码
        </p>
        <Button size="sm" onClick={handleAdd}>
          <Plus className="mr-1 h-4 w-4" />新增应急码
        </Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : list.length === 0 ? (
        <EmptyState size="sm" icon={QrCode} title="暂无应急码" description="点击右上角「新增应急码」添加" />
      ) : (
        <div className="space-y-6">
          {Object.entries(grouped).map(([campusId, group]) => (
            <div key={campusId}>
              <h3 className="text-sm font-medium mb-2">{group.campusName}</h3>
              <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[80px]">预览</TableHead>
                      <TableHead>名称</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="h-12 w-12 object-contain rounded border cursor-pointer"
                            onClick={() => handleEdit(item)}
                          />
                        </TableCell>
                        <TableCell className="font-medium">{item.name}</TableCell>
                        <TableCell>
                          <Badge variant={item.isActive ? "default" : "secondary"}>
                            {item.isActive ? "启用" : "停用"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right space-x-1">
                          <Button variant="ghost" size="sm" className="h-7" onClick={() => handleToggle(item)}>
                            {item.isActive
                              ? <><ToggleRight className="mr-1 h-3 w-3" />停用</>
                              : <><ToggleLeft className="mr-1 h-3 w-3" />启用</>
                            }
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 text-destructive" onClick={() => handleDelete(item)}>
                            <Trash2 className="mr-1 h-3 w-3" />删除
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          ))}
        </div>
      )}

      <QrCodeFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        onSuccess={loadData}
      />
    </div>
  );
}

/**
 * 用户单元渲染：若用户已离职（status=0 或 deletedAt 非空），追加 "(已离职，由 XXX 接手)" 标签
 * 用于 Lead/Order/Schedule/Class 等历史列表
 */

export type UserDisplay = {
  id: string;
  nickname: string;
  status?: number | null;
  deletedAt?: string | Date | null;
  successor?: { id: string; nickname: string } | null;
};

interface Props {
  user: UserDisplay | null | undefined;
  /** 用户为空时的占位文本，默认 "-" */
  fallback?: string;
}

export function DepartedUserCell({ user, fallback = "-" }: Props) {
  if (!user) return <span className="text-muted-foreground">{fallback}</span>;
  const departed = user.deletedAt != null || user.status === 0;
  if (!departed) return <span>{user.nickname}</span>;
  return (
    <span className="text-muted-foreground">
      <span className="line-through">{user.nickname}</span>
      <span className="ml-1 text-xs text-amber-600">
        {user.successor
          ? `（已离职，由 ${user.successor.nickname} 接手）`
          : "（已离职）"}
      </span>
    </span>
  );
}

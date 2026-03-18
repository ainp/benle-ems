import { redirect } from "next/navigation";

// 根路由重定向到营销模块（线索管理）
export default function Home() {
  redirect("/marketing");
}

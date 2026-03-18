import { NextResponse } from "next/server";
import { withAuth } from "@/lib/with-auth";
import * as XLSX from "xlsx";

const SHEET_NAMES = ["幼儿园", "小学", "初中"] as const;
const HEADER = ["城市", "学校名称", "所属区划", "学校地址"];
const EXAMPLES: Record<string, string[][]> = {
  幼儿园: [["珠海市", "珠海市香洲区翠景幼儿园", "香洲区", "广东省珠海市香洲区逸仙路豪景花园10栋"]],
  小学: [["东莞市", "东莞市茶山镇中心小学", "茶山镇", "广东省东莞市茶山镇茶山振兴路62号"]],
  初中: [["珠海市", "珠海市紫荆中学", "香洲区", "珠海市紫荆中学"]],
};

/** GET /api/school-dicts/template — 下载 XLSX 导入模板（3 个 Sheet：幼儿园/小学/初中） */
async function handleGet() {
  const wb = XLSX.utils.book_new();

  for (const name of SHEET_NAMES) {
    const data = [HEADER, ...EXAMPLES[name]];
    const ws = XLSX.utils.aoa_to_sheet(data);
    // 设置列宽
    ws["!cols"] = [{ wch: 10 }, { wch: 30 }, { wch: 12 }, { wch: 50 }];
    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  return new NextResponse(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("学校字典模板.xlsx")}`,
    },
  });
}

export const GET = withAuth(handleGet);

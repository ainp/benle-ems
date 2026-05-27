import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { success, error, notFound } from "@/lib/api-response";
import { signAgreementPublicSchema } from "@/schemas/promotion";
import { uploadFile } from "@/services/upload.service";
import { generateAgreementPdf } from "@/services/agreement-pdf.service";

type RouteContext = { params: Promise<{ id: string }> };

// 公开签约端点：客户凭不可猜的 agreementId 访问，无登录 org 上下文。
// 碰 agreement（RLS 表，含 order/student 关联）→ 必须 runWithRlsBypass，
// 否则 M2.6 阶段6 deny-by-default 后查询 0 行、签约页直接挂（同 cron worker 处理）。

/** GET /api/sign/[id] — 获取合同详情（公开，无需鉴权） */
export async function GET(_req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  return runWithRlsBypass(async () => {
    const agreement = await prisma.agreement.findUnique({
      where: { id },
      include: {
        order: {
          select: {
            no: true,
            campus: {
              select: {
                name: true,
                contractCompanyName: true,
                contractAddress: true,
                contractPhone: true,
                contractLegalRep: true,
                contractSealUrl: true,
              },
            },
            student: {
              select: {
                name: true,
                gender: true,
                birthday: true,
                detail: {
                  select: {
                    grade: true,
                    campusSchool: {
                      select: { schoolDict: { select: { name: true } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!agreement) return notFound("合同不存在");

    // 已签署的合同不返回敏感信息，只返回状态
    if (agreement.status === 1) {
      return success({
        id: agreement.id,
        status: agreement.status,
        agreementNo: agreement.agreementNo,
        signedAt: agreement.signedAt,
        message: "该合同已签署",
      });
    }

    return success(agreement);
  });
}

/** PUT /api/sign/[id] — 提交签署（公开，无需鉴权） */
export async function PUT(req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  return runWithRlsBypass(async () => {
    try {
      const body = await req.json();
      const parsed = signAgreementPublicSchema.safeParse(body);
      if (!parsed.success) {
        return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      }

      const agreement = await prisma.agreement.findUnique({ where: { id } });
      if (!agreement) return notFound("合同不存在");
      if (agreement.status === 1) {
        return error("ALREADY_SIGNED", "该合同已签署，请勿重复提交");
      }

      const { signatureData, studentBirthday, ...rest } = parsed.data;

      // 将 base64 签名图片上传到 R2
      let signatureUrl = "";
      try {
        const base64Data = signatureData.replace(/^data:image\/\w+;base64,/, "");
        const buffer = Buffer.from(base64Data, "base64");
        const result = await uploadFile(buffer, "image/png", "vouchers/signatures");
        signatureUrl = result.url;
      } catch {
        // R2 未配置时，直接存 base64（开发环境兜底）
        signatureUrl = signatureData.slice(0, 500);
      }

      // 更新合同
      const updated = await prisma.agreement.update({
        where: { id },
        data: {
          ...rest,
          studentBirthday: studentBirthday ? new Date(studentBirthday) : undefined,
          signatureUrl,
          signedAt: new Date(),
          status: 1,
        },
      });

      // 异步生成 PDF（不阻塞签署响应）。在 bypass 上下文内发起，promise 链继承 bypass。
      void generateAgreementPdf(id).catch((err) =>
        console.error(`[合同PDF] 生成失败: ${id}`, err)
      );

      // 同步搜索索引（合同状态由 0 → 1）。upsertAgreementDoc 同样在 bypass 内发起。
      const { upsertAgreementDoc, fireSearchSync } = await import("@/services/search.service");
      fireSearchSync(`upsertAgreementDoc(sign-route:${id})`, upsertAgreementDoc(id));

      return success({ id: updated.id, status: updated.status, signedAt: updated.signedAt });
    } catch (e) {
      const message = e instanceof Error ? e.message : "签署失败";
      return error("INTERNAL_ERROR", message, 500);
    }
  });
}

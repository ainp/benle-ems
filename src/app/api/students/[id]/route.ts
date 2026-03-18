import { NextRequest } from "next/server";
import { updateStudentSchema, updateStudentDetailSchema } from "@/schemas/student";
import { getStudentById, updateStudent, updateStudentDetail, deleteStudent } from "@/services/student.service";
import { success, error, notFound } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/students/[id] — 学生详情 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const student = await getStudentById(id);
    if (!student) return notFound("学生不存在");
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "获取学生详情失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/students/[id] — 更新学生 */
async function handlePut(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();

    // 区分基础信息更新和详细信息更新
    if (body._type === "detail") {
      const parsed = updateStudentDetailSchema.safeParse(body);
      if (!parsed.success) {
        return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      }
      const result = await updateStudentDetail(id, parsed.data);
      return success(result);
    }

    const parsed = updateStudentSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }
    const student = await updateStudent(id, parsed.data);
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/students/[id] — 删除学生（软删除） */
async function handleDelete(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteStudent(id);
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "students:read" });
export const PUT = withAuth(handlePut, { permission: "students:write" });
export const DELETE = withAuth(handleDelete, { permission: "students:write" });

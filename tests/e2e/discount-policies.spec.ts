import { test, expect } from "@playwright/test";

test.describe("优惠政策 API", () => {
  test("simple=true 返回所有启用政策", async ({ request }) => {
    const res = await request.get("/api/discount-policies?simple=true");
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.length).toBeGreaterThanOrEqual(7);
    // 验证返回字段（code 已移除，新增 needApproval）
    const first = json.data[0];
    expect(first).toHaveProperty("id");
    expect(first).toHaveProperty("name");
    expect(first).toHaveProperty("type");
    expect(first).toHaveProperty("value");
    expect(first).toHaveProperty("needApproval");
  });

  test("完整列表返回分页数据", async ({ request }) => {
    const res = await request.get("/api/discount-policies");
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.length).toBeGreaterThanOrEqual(7);
    expect(json.meta).toHaveProperty("total");
  });

  test("员工子女政策数据正确", async ({ request }) => {
    const res = await request.get("/api/discount-policies?simple=true");
    const json = await res.json();
    const employeeChild = json.data.find((p: { name: string }) => p.name === "员工子女");
    expect(employeeChild).toBeTruthy();
    expect(employeeChild.type).toBe(2); // 特殊定价
    expect(employeeChild.value).toBe(80000); // 800元 = 80000分
    expect(employeeChild.needApproval).toBe(true);
  });

  test("特殊类别需指定审批人", async ({ request }) => {
    const res = await request.get("/api/discount-policies?simple=true");
    const json = await res.json();
    const special = json.data.find((p: { name: string }) => p.name === "特殊类别");
    expect(special).toBeTruthy();
    expect(special.approverType).toBe(2); // designated
    expect(special.needApproval).toBe(true);
  });
});

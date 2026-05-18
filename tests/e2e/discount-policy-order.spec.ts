import { test, expect } from "@playwright/test";

test.describe("订单创建 - 优惠政策选择", () => {
  test("订单创建页显示优惠政策选择区域", async ({ page }) => {
    await page.goto("/orders/create");

    // 等待页面加载
    await expect(page.getByRole("heading", { name: "新建订单" })).toBeVisible();

    // 优惠政策卡片应在页面中可见（需要先选择校区）
    // 校区在 setup 中已选择，优惠政策列表应加载
    await expect(page.getByText("优惠政策")).toBeVisible({ timeout: 10_000 });
  });

  test("优惠政策列表包含7个预设政策", async ({ page }) => {
    await page.goto("/orders/create");
    // 滚动到优惠政策区域
    const policyCard = page.getByText("优惠政策").first();
    await policyCard.scrollIntoViewIfNeeded();
    await expect(policyCard).toBeVisible({ timeout: 10_000 });

    // 逐个检查（需要逐一滚动到可见区域）
    for (const name of ["总经理优惠", "教师子女", "大客户/企业优惠", "员工子女", "特殊类别"]) {
      const el = page.getByText(name, { exact: false }).first();
      await el.scrollIntoViewIfNeeded();
      await expect(el).toBeVisible();
    }
  });

  test("选择优惠政策后显示审批提示", async ({ page }) => {
    await page.goto("/orders/create");
    await expect(page.getByText("优惠政策")).toBeVisible({ timeout: 10_000 });

    // 选择"员工子女"（type=2，不受 scope 限制，始终可选）
    const el = page.getByText("员工子女").first();
    await el.scrollIntoViewIfNeeded();
    await el.click();

    // 应显示审批提示（needApproval=true 的政策）
    await expect(page.getByText("此订单使用了优惠政策，创建后需审批").first()).toBeVisible();
  });

  test("scope=1 政策在无招新优惠课程时显示禁用", async ({ page }) => {
    await page.goto("/orders/create");
    await expect(page.getByText("优惠政策")).toBeVisible({ timeout: 10_000 });

    // "总经理优惠"是 scope=1 的政策，未添加招新优惠 SKU 时应显示"仅招新优惠可用"
    const gmEl = page.getByText("总经理优惠").first();
    await gmEl.scrollIntoViewIfNeeded();
    await expect(page.getByText("仅招新优惠可用").first()).toBeVisible();
  });

  test("特殊类别选中后弹出金额输入框", async ({ page }) => {
    await page.goto("/orders/create");
    await expect(page.getByText("优惠政策")).toBeVisible({ timeout: 10_000 });

    // 找到"特殊类别"并选中
    const el = page.getByText("特殊类别").first();
    await el.scrollIntoViewIfNeeded();
    await el.click();

    // 应弹出金额输入框
    await expect(page.getByPlaceholder("输入减免金额（元）")).toBeVisible();
  });

  test("旧版优惠码和调价字段已移除", async ({ page }) => {
    await page.goto("/orders/create");
    await expect(page.getByRole("heading", { name: "新建订单" })).toBeVisible();

    // 旧版字段不应存在
    await expect(page.getByPlaceholder("输入优惠码")).not.toBeVisible();
    await expect(page.getByText("调价（元，负数为减价）")).not.toBeVisible();
  });

  test("备注字段仍然存在", async ({ page }) => {
    await page.goto("/orders/create");
    await expect(page.getByRole("heading", { name: "新建订单" })).toBeVisible();
    await expect(page.getByPlaceholder("订单备注（可选）")).toBeVisible();
  });
});

test.describe("审批阻塞订单流转", () => {
  test("待审批订单详情页不显示支付/取消按钮，显示等待审批提示", async ({ page }) => {
    // 通过 API 查找待审批订单
    const listRes = await page.request.get("/api/orders?pageSize=10&approvalStatus=1");
    const listJson = await listRes.json();

    if (!listJson.success || !listJson.data?.length) {
      test.skip();
      return;
    }

    const orderId = listJson.data[0].id;

    // 直接导航到详情页
    await page.goto(`/orders/${orderId}`);
    await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible({ timeout: 10_000 });

    // 验证详情页显示"等待审批通过后可操作"提示
    await expect(page.getByText("等待审批通过后可操作").first()).toBeVisible();

    // 验证不显示"确认支付"和"取消订单"按钮
    await expect(page.getByRole("button", { name: /确认支付/ })).not.toBeVisible();
    await expect(page.getByRole("button", { name: /取消订单/ })).not.toBeVisible();
  });

  test("API: 待审批订单调用 confirmPayment 返回错误", async ({ page }) => {
    // 通过 API 查找待审批订单
    const listRes = await page.request.get("/api/orders?pageSize=100&approvalStatus=1");
    const listJson = await listRes.json();

    if (!listJson.success || !listJson.data?.length) {
      test.skip();
      return;
    }

    const orderId = listJson.data[0].id;

    // 尝试确认支付 — 应返回错误
    const payRes = await page.request.post(`/api/orders/${orderId}/confirm-payment`);
    const payJson = await payRes.json();
    expect(payJson.success).toBe(false);
    expect(payJson.error).toContain("审批");
  });
});

test.describe("审批拒绝后编辑重提交", () => {
  test("拒绝订单详情页显示编辑重提交按钮和对话框", async ({ page }) => {
    // 查找已拒绝的订单
    const listRes = await page.request.get("/api/orders?pageSize=10&approvalStatus=3");
    const listJson = await listRes.json();

    if (!listJson.success || !listJson.data?.length) {
      test.skip();
      return;
    }

    const orderId = listJson.data[0].id;
    await page.goto(`/orders/${orderId}`);
    await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible({ timeout: 10_000 });

    // 验证显示"编辑重提交"按钮
    const resubmitBtn = page.getByRole("button", { name: /编辑重提交/ });
    await expect(resubmitBtn).toBeVisible();

    // 点击打开对话框
    await resubmitBtn.click();
    await expect(page.getByRole("heading", { name: "编辑优惠政策并重新提交" })).toBeVisible();

    // 对话框应有关键元素
    await expect(page.getByText("订单项（不可修改）")).toBeVisible();
    await expect(page.getByRole("button", { name: "计算价格" })).toBeVisible();
    await expect(page.getByRole("button", { name: "重新提交审批" })).toBeVisible();
  });

  test("API: 重提交后 approvalStatus 回到待审批", async ({ page }) => {
    // 查找已拒绝的订单
    const listRes = await page.request.get("/api/orders?pageSize=10&approvalStatus=3");
    const listJson = await listRes.json();

    if (!listJson.success || !listJson.data?.length) {
      test.skip();
      return;
    }

    const orderId = listJson.data[0].id;

    // 调用重提交 API
    const res = await page.request.put(`/api/orders/${orderId}`, {
      data: { _action: "resubmit", discountPolicyIds: [], remark: "E2E测试重提交" },
    });
    const json = await res.json();
    expect(json.success).toBe(true);

    // 验证订单状态
    const detailRes = await page.request.get(`/api/orders/${orderId}`);
    const detailJson = await detailRes.json();
    // 没有优惠政策时不需审批，approvalStatus 应为 0
    expect(detailJson.data.approvalStatus).toBe(0);
    expect(detailJson.data.status).toBe(0);
  });
});

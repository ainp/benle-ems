import { test, expect } from "@playwright/test";

const CLASS_ID = "cmnikycmx0001qg01c41efujq";

test.describe("补课管理功能验证", () => {
  test("完整流程：点名请假→安排补课→查看补课记录→完成→取消", async ({ page }) => {
    await page.goto(`/classes/${CLASS_ID}`);
    await page.waitForLoadState("networkidle");

    // === 步骤1：点名，将学生标记为请假 ===
    // 等待排课列表加载
    await page.waitForTimeout(2000);

    const attendanceBtn = page.locator('button:has-text("点名")');
    const btnCount = await attendanceBtn.count();
    console.log(`步骤1：找到 ${btnCount} 个点名按钮`);
    expect(btnCount).toBeGreaterThan(0);

    await attendanceBtn.first().click();
    await page.waitForTimeout(2000);

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });

    const hasTable = await dialog.locator("table").count() > 0;
    if (!hasTable) {
      console.log("班级无学生，跳过测试");
      await dialog.locator('button:has-text("取消")').click();
      return;
    }

    // 将第一个学生切换到"请假"（到课→迟到→请假，点 2 次）
    const firstBadge = dialog.locator("table tbody tr").first().locator(".cursor-pointer");
    await firstBadge.first().click(); // 到课→迟到
    await firstBadge.first().click(); // 迟到→请假
    const statusText = await firstBadge.first().textContent();
    console.log(`步骤1：学生状态 = ${statusText}`);
    expect(statusText).toBe("请假");

    // 提交考勤
    await dialog.locator('button:has-text("确认提交")').click();
    await expect(dialog).not.toBeVisible({ timeout: 10000 });
    console.log("步骤1完成：考勤已提交（学生请假）");

    // === 步骤2：查看考勤，找"安排补课"按钮 ===
    await page.waitForTimeout(500);
    const completedFilter = page.locator("button").filter({ hasText: /^已完成$/ });
    await completedFilter.click();
    await page.waitForTimeout(1000);

    const viewBtns = page.locator('button:has-text("查看考勤")');
    const viewBtnCount = await viewBtns.count();
    expect(viewBtnCount).toBeGreaterThan(0);
    console.log(`步骤2：找到 ${viewBtnCount} 个查看考勤按钮，点击最后一个（最新）`);
    await viewBtns.last().click();
    await page.waitForTimeout(1000);

    const viewDialog = page.locator('[role="dialog"]');
    await expect(viewDialog).toBeVisible({ timeout: 5000 });

    // 应该有"安排补课"按钮
    const remedialBtn = viewDialog.locator('button:has-text("安排补课")');
    const remedialBtnCount = await remedialBtn.count();
    console.log(`步骤2：找到 ${remedialBtnCount} 个安排补课按钮`);
    expect(remedialBtnCount).toBeGreaterThan(0);

    // === 步骤3：点击安排补课，选择单独补课 ===
    await remedialBtn.first().click();
    await page.waitForTimeout(500);

    // 补课对话框（第二个 dialog）
    const remedialDialog = page.locator('[role="dialog"]').last();
    await expect(remedialDialog.locator("text=安排补课")).toBeVisible({ timeout: 5000 });

    // 选择"单独补课"
    await remedialDialog.locator('label:has-text("单独补课")').click();
    await page.waitForTimeout(300);

    // 填写补课信息
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = tomorrow.toISOString().slice(0, 10);

    await remedialDialog.locator('input[type="date"]').fill(dateStr);
    await remedialDialog.locator('input[type="time"]').first().fill("14:00");
    await remedialDialog.locator('input[type="time"]').last().fill("15:30");

    // 提交
    await remedialDialog.locator('button:has-text("确认安排")').click();
    await page.waitForTimeout(2000);

    console.log("步骤3完成：补课已安排");

    // === 步骤4：关闭考勤对话框，查看补课记录 Tab ===
    // 考勤对话框可能还在
    const closeBtn = page.locator('[role="dialog"]').first().getByRole("button", { name: "关闭" }).first();
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
      await page.waitForTimeout(500);
    }

    // 切换到补课记录 Tab
    const remedialTab = page.locator('button[role="tab"]:has-text("补课记录")');
    await remedialTab.click();
    await page.waitForTimeout(1000);

    // 应该有补课记录
    const remedialRows = page.locator("table tbody tr");
    const rowCount = await remedialRows.count();
    console.log(`步骤4：补课记录 Tab 中有 ${rowCount} 条记录`);
    expect(rowCount).toBeGreaterThan(0);

    // 检查"待补课"状态
    const pendingBadge = page.locator('table tbody tr').first().locator("text=待补课");
    expect(await pendingBadge.count()).toBeGreaterThan(0);

    // === 步骤5：标记补课完成 ===
    const completeBtn = page.locator('table tbody tr').first().locator('button:has-text("完成")');
    if (await completeBtn.count() > 0) {
      await completeBtn.click();
      await page.waitForTimeout(1000);
      console.log("步骤5完成：补课已标记完成");
    }

    // === 步骤6：撤销考勤（清理数据） ===
    // 切回排课列表的"已完成"
    const schedulesTab = page.locator('button[role="tab"]:has-text("排课列表")');
    await schedulesTab.click();
    await page.waitForTimeout(500);
    await completedFilter.click();
    await page.waitForTimeout(1000);

    await viewBtns.last().click();
    await page.waitForTimeout(1000);

    page.on("dialog", (d) => d.accept());
    const revokeBtn = page.locator('[role="dialog"]').first().locator('button:has-text("撤销全部考勤")');
    if (await revokeBtn.isVisible()) {
      await revokeBtn.click();
      await page.waitForTimeout(2000);
      console.log("步骤6完成：考勤已撤销（清理）");
    }

    console.log("全部测试通过！");
  });
});

/**
 * Phase 1.5 批次1补充 - 获取需要校区过滤的数据
 *
 * 补充探测：报读列表(需要deptId)、售后退款、钱包余额
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');
fs.mkdirSync(NETWORK_LOG_DIR, { recursive: true });

const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';

function saveJson(filename, data) {
  fs.writeFileSync(path.join(NETWORK_LOG_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  💾 已保存 ${filename}`);
}

function printFields(obj, label, indent = '  ') {
  if (!obj || typeof obj !== 'object') return;
  console.log(`\n${indent}${label} 字段:`);
  Object.entries(obj).forEach(([key, val]) => {
    if (val === null || val === undefined) {
      console.log(`${indent}  ${key}: null`);
      return;
    }
    if (Array.isArray(val)) {
      console.log(`${indent}  ${key}: Array[${val.length}]`);
      if (val.length > 0 && typeof val[0] === 'object') {
        console.log(`${indent}    [0]: ${JSON.stringify(val[0]).substring(0, 150)}`);
      } else if (val.length > 0) {
        console.log(`${indent}    values: ${JSON.stringify(val).substring(0, 120)}`);
      }
    } else if (typeof val === 'object') {
      console.log(`${indent}  ${key}: {Object}`);
      Object.entries(val).forEach(([k2, v2]) => {
        const s = v2 === null ? 'null' : typeof v2 === 'object' ? JSON.stringify(v2).substring(0, 100) : String(v2).substring(0, 80);
        console.log(`${indent}    ${k2}: ${s}`);
      });
    } else {
      const v = String(val);
      console.log(`${indent}  ${key}: ${v.length > 100 ? v.substring(0, 100) + '...' : v}`);
    }
  });
}

async function main() {
  const allApiLogs = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha') && !url.includes('dict-data')) {
      try {
        const body = await response.text();
        allApiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          body: body.substring(0, 500000)
        });
      } catch (e) {}
    }
  });

  // 登录
  console.log('=== 登录 ===');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  console.log('✅ 登录完成');

  // ============================================
  // 1. 报读列表 - 需要先选择校区
  // ============================================
  console.log('\n=== 1. 报读列表(带校区过滤) ===');
  let preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/student/enroll-list`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 尝试选择校区（东莞校区 deptId=120）
  try {
    // 查找校区下拉框并选择
    const deptSelects = await page.$$('.el-select');
    if (deptSelects.length > 0) {
      // 点击第一个下拉框（通常是校区选择）
      await deptSelects[0].click({ timeout: 3000 });
      await page.waitForTimeout(1000);
      // 选择 "东莞校区"
      const option = await page.$('.el-select-dropdown__item:has-text("东莞校区")');
      if (option) {
        await option.click({ timeout: 3000 });
        await page.waitForTimeout(1000);
        console.log('  已选择东莞校区');
      }
    }
  } catch (e) { console.log('  选择校区失败:', e.message); }

  // 点击搜索
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  // 提取报读数据
  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('enroll') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
          console.log(`  报读总数: ${data.data.total}`);
          printFields(data.data.list[0], '报读记录');
          break;
        } else {
          console.log(`  报读API返回: total=${data.data?.total}, list长度=${data.data?.list?.length}`);
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 2. 退款订单
  // ============================================
  console.log('\n=== 2. 退款订单 ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/pay/refund`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('refund') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_refund_page.json', data.data.list.slice(0, 10));
          console.log(`  退款总数: ${data.data.total}`);
          printFields(data.data.list[0], '退款记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 3. 手动退款
  // ============================================
  console.log('\n=== 3. 手动退款(矫正) ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/report-push/rectify/refund-manually`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 选校区并搜索
  try {
    const deptSelects = await page.$$('.el-select');
    if (deptSelects.length > 0) {
      await deptSelects[0].click({ timeout: 3000 });
      await page.waitForTimeout(1000);
      const option = await page.$('.el-select-dropdown__item:has-text("东莞校区")');
      if (option) {
        await option.click({ timeout: 3000 });
        await page.waitForTimeout(1000);
      }
    }
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of allApiLogs.slice(preCount)) {
    if ((api.url.includes('rectify') || api.url.includes('refund-manually')) && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_manual_refund.json', data.data.list.slice(0, 10));
          console.log(`  手动退款: ${data.data.total} 条`);
          printFields(data.data.list[0], '手动退款记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 4. 第三方支付核对
  // ============================================
  console.log('\n=== 4. 第三方支付核对 ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/trade/order-supervise-pay`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('supervise') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_supervise_pay.json', data.data.list.slice(0, 10));
          console.log(`  第三方支付核对: ${data.data.total} 条`);
          printFields(data.data.list[0], '支付核对记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 5. 支付对账记录
  // ============================================
  console.log('\n=== 5. 支付对账记录 ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/trade/reconciliation-record`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('reconciliation') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_reconciliation.json', data.data.list.slice(0, 10));
          console.log(`  对账记录: ${data.data.total} 条`);
          printFields(data.data.list[0], '对账记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 6. 家庭用户管理（包含钱包余额信息）
  // ============================================
  console.log('\n=== 6. 家庭用户管理(钱包) ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/member/user`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 尝试点击一个用户查看详情，看是否有钱包信息
  try {
    const firstRow = await page.$('.el-table__body tr:first-child');
    if (firstRow) {
      const detailBtn = await firstRow.$('button:has-text("详情"), button:has-text("编辑"), button:has-text("钱包"), button:has-text("查看")');
      if (detailBtn) {
        console.log(`  找到按钮: ${await detailBtn.textContent()}`);
        await detailBtn.click({ force: true, timeout: 3000 });
        await page.waitForTimeout(3000);
      }
    }
  } catch (e) {}

  // 查找钱包相关API
  for (const api of allApiLogs.slice(preCount)) {
    if ((api.url.includes('wallet') || api.url.includes('balance') || api.url.includes('recharge')) && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('15_wallet_detail.json', data.data);
          console.log(`  钱包API: ${api.url}`);
          printFields(data.data, '钱包详情');
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 7. 其它矫正（收入矫正）
  // ============================================
  console.log('\n=== 7. 收入矫正 ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/report-push/rectify/income-rectify-apply`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  try {
    const deptSelects = await page.$$('.el-select');
    if (deptSelects.length > 0) {
      await deptSelects[0].click({ timeout: 3000 });
      await page.waitForTimeout(1000);
      const option = await page.$('.el-select-dropdown__item:has-text("东莞校区")');
      if (option) {
        await option.click({ timeout: 3000 });
        await page.waitForTimeout(1000);
      }
    }
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('rectify') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_income_rectify.json', data.data.list.slice(0, 10));
          console.log(`  收入矫正: ${data.data.total} 条`);
          printFields(data.data.list[0], '收入矫正记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 保存API日志
  // ============================================
  const apiSummary = allApiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status, bodyLen: a.body?.length || 0
  }));
  saveJson('15b_all_api_summary.json', apiSummary);
  console.log(`\n共记录 ${allApiLogs.length} 个API请求`);
  saveJson('15b_all_api_logs.json', allApiLogs);

  console.log('\n=== 补充探测完成 ===');
  await browser.close();
}

main().catch(console.error);

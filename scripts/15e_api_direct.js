/**
 * 使用 Playwright request context 直接调用API获取缺失数据
 * 绕过 CORS 和 page.evaluate 限制
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');
const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';

function saveJson(filename, data) {
  fs.writeFileSync(path.join(NETWORK_LOG_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  💾 已保存 ${filename}`);
}

function printFields(obj, label) {
  if (!obj) return;
  console.log(`\n  ${label} 字段:`);
  Object.entries(obj).forEach(([key, val]) => {
    if (val === null || val === undefined) { console.log(`    ${key}: null`); return; }
    if (Array.isArray(val)) {
      console.log(`    ${key}: Array[${val.length}]`);
      if (val.length > 0 && typeof val[0] === 'object') console.log(`      [0]: ${JSON.stringify(val[0]).substring(0, 150)}`);
      else if (val.length > 0) console.log(`      values: ${JSON.stringify(val).substring(0, 120)}`);
    } else if (typeof val === 'object') {
      console.log(`    ${key}: ${JSON.stringify(val).substring(0, 200)}`);
    } else {
      console.log(`    ${key}: ${String(val).substring(0, 120)}`);
    }
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  // 登录获取token
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  console.log('✅ 登录完成');

  // 提取token
  const tokenData = await page.evaluate(() => {
    const stored = localStorage.getItem('ACCESS_TOKEN');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        return parsed.c || stored;
      } catch(e) { return stored; }
    }
    return null;
  });
  console.log(`  Token: ${tokenData ? tokenData.substring(0, 30) + '...' : 'null'}`);

  if (!tokenData) {
    console.log('❌ 无法获取Token');
    await browser.close();
    return;
  }

  const headers = {
    'Authorization': `Bearer ${tokenData}`,
    'tenant-id': '1',
    'Content-Type': 'application/json'
  };

  // 使用 Playwright 的 request API（不受CORS限制）
  const apiContext = await browser.newContext();

  async function apiGet(path, label) {
    try {
      const response = await page.request.get(`${API_BASE}${path}`, { headers });
      const data = await response.json();
      if (data.code === 0) {
        const list = data.data?.list || data.data?.records;
        if (list?.length > 0) {
          console.log(`\n✅ ${label}: ${data.data.total || list.length} 条`);
          printFields(list[0], label);
          return { success: true, data: data.data, list };
        } else if (data.data && !Array.isArray(data.data) && typeof data.data === 'object' && !data.data.list) {
          console.log(`\n✅ ${label}: 单条记录`);
          printFields(data.data, label);
          return { success: true, data: data.data };
        } else {
          console.log(`\n⚠️ ${label}: 空列表 (total=${data.data?.total})`);
          return { success: false };
        }
      } else {
        console.log(`\n❌ ${label}: code=${data.code}, msg=${data.msg}`);
        return { success: false };
      }
    } catch (e) {
      console.log(`\n❌ ${label}: ${e.message}`);
      return { success: false };
    }
  }

  // ============ 报读列表 ============
  let r = await apiGet('/admin-api/student/enroll/page?pageNo=1&pageSize=15&deptIds[0]=120', '报读列表(东莞)');
  if (r.success) saveJson('15_enroll_page.json', r.list.slice(0, 10));

  // 如果东莞没数据，试试不带校区
  if (!r.success) {
    r = await apiGet('/admin-api/student/enroll/page?pageNo=1&pageSize=15', '报读列表(全部)');
    if (r.success) saveJson('15_enroll_page.json', r.list.slice(0, 10));
  }

  // ============ 钱包交易记录 ============
  r = await apiGet('/admin-api/pay/wallet-transaction/page?pageNo=1&pageSize=15', '钱包交易');
  if (r.success) saveJson('15_wallet_transaction.json', r.list.slice(0, 10));

  // ============ 钱包充值记录 ============
  r = await apiGet('/admin-api/pay/wallet-recharge/page?pageNo=1&pageSize=15', '钱包充值');
  if (r.success) saveJson('15_wallet_recharge.json', r.list.slice(0, 10));

  // ============ 交易售后 ============
  r = await apiGet('/admin-api/trade/after-sale/page?pageNo=1&pageSize=15', '交易售后');
  if (r.success) saveJson('15_trade_after_sale.json', r.list.slice(0, 10));

  // ============ 收入矫正 ============
  r = await apiGet('/admin-api/student/income-rectify/page?pageNo=1&pageSize=15&deptIds[0]=120', '收入矫正(东莞)');
  if (r.success) saveJson('15_income_rectify.json', r.list.slice(0, 10));

  if (!r.success) {
    r = await apiGet('/admin-api/student/income-rectify/page?pageNo=1&pageSize=15', '收入矫正(全部)');
    if (r.success) saveJson('15_income_rectify.json', r.list.slice(0, 10));
  }

  // ============ 手动退款 ============
  r = await apiGet('/admin-api/student/income-rectify/page?pageNo=1&pageSize=15&type=1&deptIds[0]=120', '手动退款(东莞)');
  if (r.success) saveJson('15_manual_refund.json', r.list.slice(0, 10));

  // ============ 学生信息 - 带更多细节 ============
  r = await apiGet('/admin-api/student/info/page?pageNo=1&pageSize=5&deptIds[0]=120&rootCategoryId=65', '学生信息(东莞英语)');
  if (r.success) saveJson('15_student_info_dept.json', r.list.slice(0, 5));

  // ============ 补充：探测更多API端点 ============
  console.log('\n\n=== 批量探测可能的API端点 ===');

  const endpoints = [
    // 财务审计
    '/admin-api/finance/process-audit/page?pageNo=1&pageSize=5',
    '/admin-api/finance/process-audit-rule/page?pageNo=1&pageSize=5',
    '/admin-api/finance/movement-audit/page?pageNo=1&pageSize=5',
    '/admin-api/finance/frequently-pay/page?pageNo=1&pageSize=5',
    // 班级管理
    '/admin-api/classes/student/page?pageNo=1&pageSize=5',
    '/admin-api/classes/teacher/page?pageNo=1&pageSize=5',
    '/admin-api/classes/tag/page?pageNo=1&pageSize=5',
    '/admin-api/classes/feedback/page?pageNo=1&pageSize=5',
    // 作业
    '/admin-api/classes/homework-draft/page?pageNo=1&pageSize=5',
    '/admin-api/classes/homework-template/page?pageNo=1&pageSize=5',
    '/admin-api/classes/homework-reply/page?pageNo=1&pageSize=5',
    // 打卡
    '/admin-api/ai-assistant/practise/group/page?pageNo=1&pageSize=5',
    // 勋章
    '/admin-api/classes/badge/page?pageNo=1&pageSize=5',
    '/admin-api/student/badge-record/page?pageNo=1&pageSize=5',
    // 成长报告
    '/admin-api/classes/growing/page?pageNo=1&pageSize=5',
    // 学生端
    '/admin-api/member/visible-manage/list',
    '/admin-api/student/mp-unbind/page?pageNo=1&pageSize=5',
    // 知识库
    '/admin-api/knowledge/dictionary/page?pageNo=1&pageSize=5',
    '/admin-api/knowledge/library/page?pageNo=1&pageSize=5',
    '/admin-api/knowledge/badge/page?pageNo=1&pageSize=5',
    '/admin-api/knowledge/student-summary/page?pageNo=1&pageSize=5',
    '/admin-api/knowledge/rectify-categories/list',
    // 资源
    '/admin-api/resources/classroom-info/page?pageNo=1&pageSize=5',
    '/admin-api/resources/showing-season/page?pageNo=1&pageSize=5',
    // 优惠码
    '/admin-api/product/code-list/page?pageNo=1&pageSize=5',
    '/admin-api/promotion/code/page?pageNo=1&pageSize=5',
    // 公众号
    '/admin-api/mp/account/page?pageNo=1&pageSize=5',
    '/admin-api/mp/tag/page?pageNo=1&pageSize=5',
    // 通知
    '/admin-api/system/notify-template/page?pageNo=1&pageSize=5',
    '/admin-api/system/sms-template/page?pageNo=1&pageSize=5',
    // 排课模板
    '/admin-api/classes/schedule-interval/page?pageNo=1&pageSize=5',
    // 课程信息
    '/admin-api/classes/course-info/page?pageNo=1&pageSize=5',
    // 学生行为矫正
    '/admin-api/student/behavior-rectify/page?pageNo=1&pageSize=5',
    // 学生信息修改记录
    '/admin-api/student/info-modify/page?pageNo=1&pageSize=5',
    // 三方登录
    '/admin-api/system/social/user/page?pageNo=1&pageSize=5',
  ];

  const discovered = {};
  for (const ep of endpoints) {
    try {
      const response = await page.request.get(`${API_BASE}${ep}`, { headers });
      const data = await response.json();
      const label = ep.split('/admin-api/')[1].split('?')[0];

      if (data.code === 0) {
        const list = data.data?.list || data.data?.records || (Array.isArray(data.data) ? data.data : null);
        const total = data.data?.total;

        if (list?.length > 0) {
          discovered[label] = { total, fields: Object.keys(list[0]), sampleCount: list.length };
          console.log(`  ✅ ${label}: ${total || list.length} 条, 字段=${Object.keys(list[0]).length}`);
          saveJson(`15_probe_${label.replace(/\//g, '_')}.json`, list.slice(0, 5));
        } else if (total !== undefined) {
          discovered[label] = { total, fields: [], sampleCount: 0 };
          console.log(`  ⚠️ ${label}: total=${total} 但列表为空`);
        } else if (data.data && !Array.isArray(data.data)) {
          // 可能是非分页API
          discovered[label] = { type: 'single', fields: Object.keys(data.data) };
          console.log(`  ✅ ${label}: 单记录, 字段=${Object.keys(data.data).length}`);
          saveJson(`15_probe_${label.replace(/\//g, '_')}.json`, data.data);
        }
      } else {
        console.log(`  ❌ ${label}: code=${data.code} msg=${data.msg?.substring(0, 50)}`);
      }
    } catch (e) {
      const label = ep.split('/admin-api/')[1]?.split('?')[0] || ep;
      console.log(`  ❌ ${label}: ${e.message?.substring(0, 60)}`);
    }
  }

  // 保存发现结果
  saveJson('15_api_discovery.json', discovered);

  console.log('\n=== 完成 ===');
  await browser.close();
}

main().catch(console.error);

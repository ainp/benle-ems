/**
 * Phase 1 二次审查：通过页面导航+网络拦截，探测所有遗漏的 API 端点和数据结构
 *
 * 方法：登录后逐个导航到各路由页面，拦截浏览器发出的真实 API 请求
 * 这样 Token/Cookie/Headers 全部由浏览器自动处理，不会 401
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUTPUT_DIR = path.join(__dirname, '..', 'output', 'network_logs');
const SCREENSHOT_DIR = path.join(__dirname, '..', 'output', 'screenshots');
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';
const DEPT_ID_DG = 120;

function saveJson(filename, data) {
  fs.writeFileSync(path.join(OUTPUT_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  💾 ${filename}`);
}

function printSample(obj, label) {
  if (!obj) return;
  const entries = Object.entries(obj);
  console.log(`  📋 ${label} (${entries.length} 字段):`);
  entries.slice(0, 25).forEach(([key, val]) => {
    if (val === null || val === undefined) { console.log(`    ${key}: null`); return; }
    if (Array.isArray(val)) {
      console.log(`    ${key}: Array[${val.length}]${val.length > 0 ? ' → ' + JSON.stringify(val[0]).substring(0, 80) : ''}`);
    } else if (typeof val === 'object') {
      console.log(`    ${key}: ${JSON.stringify(val).substring(0, 120)}`);
    } else {
      console.log(`    ${key}: ${String(val).substring(0, 100)}`);
    }
  });
  if (entries.length > 25) console.log(`    ... 还有 ${entries.length - 25} 个字段`);
}

async function main() {
  console.log('🔍 Phase 1 二次审查 - 页面导航+网络拦截\n');

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  // 全局 API 日志
  const allApiLogs = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('dict-data/list-all-simple') && !url.includes('iconify') && !url.includes('captcha')) {
      try {
        const body = await response.text();
        allApiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          body: body.substring(0, 500000),
          timestamp: Date.now()
        });
      } catch (e) {}
    }
  });

  // === 登录 ===
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  console.log('✅ 登录完成\n');

  // 导航到页面并等待数据加载
  async function navigateTo(route, label) {
    const preCount = allApiLogs.length;
    console.log(`\n${'─'.repeat(50)}`);
    console.log(`🔗 导航: ${label} → ${route}`);
    try {
      await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 20000 });
    } catch(e) {
      // networkidle 超时通常是正常的
      console.log(`  (导航超时但继续)`);
    }
    await page.waitForTimeout(2000);
    return preCount;
  }

  // 从日志中提取特定API的数据
  function extractApiData(fromIndex, urlPattern, method = 'GET') {
    for (let i = allApiLogs.length - 1; i >= fromIndex; i--) {
      const log = allApiLogs[i];
      if (log.method === method && log.url.includes(urlPattern)) {
        try {
          const data = JSON.parse(log.body);
          if (data.code === 0) return data.data;
        } catch(e) {}
      }
    }
    return null;
  }

  // 从日志中提取所有新增的API调用摘要
  function extractNewApis(fromIndex) {
    const apis = [];
    for (let i = fromIndex; i < allApiLogs.length; i++) {
      const log = allApiLogs[i];
      apis.push({ method: log.method, url: log.url, status: log.status });
    }
    return apis;
  }

  // 尝试点击搜索按钮（有些页面需要先点搜索才加载数据）
  async function trySearch() {
    try {
      const btn = await page.$('button:has-text("搜索")');
      if (btn) {
        const pre = allApiLogs.length;
        await btn.click({ force: true, timeout: 3000 });
        await page.waitForTimeout(3000);
        return pre;
      }
    } catch(e) {}
    return allApiLogs.length;
  }

  // 尝试选择东莞校区并搜索
  async function selectDeptAndSearch() {
    try {
      // 尝试找到校区选择器
      const selectors = [
        '.el-select:first-of-type',
        'input[placeholder*="校区"]',
        'input[placeholder*="选择"]',
      ];
      for (const sel of selectors) {
        const el = await page.$(sel);
        if (el) {
          await el.click({ force: true });
          await page.waitForTimeout(500);
          // 尝试选择"东莞"
          const option = await page.$('.el-select-dropdown__item:has-text("东莞")');
          if (option) {
            await option.click();
            await page.waitForTimeout(500);
            console.log('  ✅ 选择了东莞校区');
            break;
          }
          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);
        }
      }
    } catch(e) {}
    return await trySearch();
  }

  const allResults = {};

  // ═══════════════════════════════════════════════════════════════
  // 模块1: 销售漏斗中间环节
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 模块1: 销售漏斗中间环节');
  console.log('═'.repeat(60));

  // 1.1 沟通记录
  let idx = await navigateTo('/marketing/follow', '沟通记录');
  let searchIdx = await selectDeptAndSearch();
  let data = extractApiData(idx, 'follow/page') || extractApiData(idx, 'follow');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 沟通记录: ${data.total} 条`);
    printSample(data.list[0], '沟通记录[0]');
    saveJson('16_follow_page.json', data.list.slice(0, 15));
    allResults['marketing_follow'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 沟通记录: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 1.2 到访录入
  idx = await navigateTo('/marketing/visit', '到访录入');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'visit/page') || extractApiData(idx, 'visit');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 到访录入: ${data.total} 条`);
    printSample(data.list[0], '到访记录[0]');
    saveJson('16_visit_page.json', data.list.slice(0, 15));
    allResults['marketing_visit'] = { total: data.total, fields: Object.keys(data.list[0]) };

    // 获取一个到访详情
    if (data.list[0]?.id) {
      try {
        const rows = await page.$$('.el-table__body tr');
        if (rows.length > 0) {
          const btns = await rows[0].$$('button');
          for (const btn of btns) {
            const text = await btn.textContent();
            if (text.includes('详') || text.includes('查看') || text.includes('编辑')) {
              const pre = allApiLogs.length;
              await btn.click({ force: true });
              await page.waitForTimeout(3000);
              const detailData = extractApiData(pre, 'visit/get') || extractApiData(pre, 'visit');
              if (detailData) {
                console.log('  ✅ 到访详情:');
                printSample(detailData, '到访详情');
                saveJson('16_visit_detail.json', detailData);
              }
              await page.keyboard.press('Escape');
              await page.waitForTimeout(500);
              break;
            }
          }
        }
      } catch(e) { console.log('  (获取详情失败)'); }
    }
  } else {
    console.log('  ⚠️ 到访录入: 未获取数据');
  }

  // 1.3 成交标签
  idx = await navigateTo('/marketing/achievement', '成交标签');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'order/page') || extractApiData(idx, 'achievement');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 成交标签: ${data.total} 条`);
    printSample(data.list[0], '成交订单[0]');
    saveJson('16_achievement_page.json', data.list.slice(0, 10));
    allResults['marketing_achievement'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 成交标签: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 1.4 转化标签记录
  idx = await navigateTo('/marketing/leads-level-log', '转化标签记录');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'leads-level-log') || extractApiData(idx, 'level-log');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 转化标签记录: ${data.total} 条`);
    printSample(data.list[0], '转化标签[0]');
    saveJson('16_leads_level_log.json', data.list.slice(0, 15));
    allResults['marketing_leads_level_log'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 转化标签记录: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 1.5 优惠申请列表（在销售管理下）
  idx = await navigateTo('/marketing/promotion-apply', '优惠申请列表');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'adjust-price') || extractApiData(idx, 'promotion-apply');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 优惠申请: ${data.total} 条`);
    printSample(data.list[0], '优惠申请[0]');
    saveJson('16_promotion_apply.json', data.list.slice(0, 10));
    allResults['marketing_promotion_apply'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // ═══════════════════════════════════════════════════════════════
  // 模块2: 报名入学流程
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 模块2: 报名入学流程');
  console.log('═'.repeat(60));

  // 2.1 报名办理
  idx = await navigateTo('/student/order/index', '报名办理');
  searchIdx = await selectDeptAndSearch();
  // 这个页面可能走 trade/order 或 student/order 的API
  data = extractApiData(idx, 'order/page') || extractApiData(idx, 'student/order');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 报名办理: ${data.total} 条`);
    printSample(data.list[0], '报名记录[0]');
    saveJson('16_student_order.json', data.list.slice(0, 10));
    allResults['student_order'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 报名办理: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 2.2 报读列表
  idx = await navigateTo('/student/enroll-list', '报读列表');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'enroll') || extractApiData(idx, 'enroll-list');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 报读列表: ${data.total} 条`);
    printSample(data.list[0], '报读记录[0]');
    saveJson('16_enroll_list.json', data.list.slice(0, 15));
    allResults['student_enroll'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 报读列表: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 2.3 学生课时管理
  idx = await navigateTo('/student/class-hour', '学生课时管理');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'class-hour/page') || extractApiData(idx, 'class-hour');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 学生课时: ${data.total} 条`);
    printSample(data.list[0], '课时记录[0]');
    saveJson('16_student_class_hour.json', data.list.slice(0, 15));
    allResults['student_class_hour'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 学生课时: 未获取数据');
  }

  // 2.4 学生信息修改记录
  idx = await navigateTo('/student/info-modify', '学生信息修改记录');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'info-modify') || extractApiData(idx, 'modify');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 信息修改记录: ${data.total} 条`);
    printSample(data.list[0], '修改记录[0]');
    saveJson('16_info_modify.json', data.list.slice(0, 10));
    allResults['student_info_modify'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // ═══════════════════════════════════════════════════════════════
  // 模块3: 优惠体系完整结构
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 模块3: 优惠体系完整结构');
  console.log('═'.repeat(60));

  // 3.1 组合优惠记录
  idx = await navigateTo('/product/combination-log', '组合优惠记录');
  await page.waitForTimeout(2000);
  searchIdx = await trySearch();
  data = extractApiData(idx, 'discount-log') || extractApiData(idx, 'combination');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 组合优惠记录: ${data.total} 条`);
    printSample(data.list[0], '组合优惠记录[0]');
    saveJson('16_combination_log.json', data.list.slice(0, 10));
    allResults['trade_combination_log'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 3.2 优惠券模板
  idx = await navigateTo('/product/course-concession', '优惠券模板');
  await page.waitForTimeout(2000);
  searchIdx = await trySearch();
  data = extractApiData(idx, 'course-concession') || extractApiData(idx, 'concession');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 优惠券模板: ${data.total} 条`);
    printSample(data.list[0], '优惠券模板[0]');
    saveJson('16_coupon_template.json', data.list.slice(0, 10));
    allResults['promotion_coupon_template'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 优惠券模板: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 3.3 优惠券申请
  idx = await navigateTo('/product/course-concession-plan', '优惠券申请');
  await page.waitForTimeout(2000);
  searchIdx = await trySearch();
  data = extractApiData(idx, 'concession-plan') || extractApiData(idx, 'concession');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 优惠券申请: ${data.total} 条`);
    printSample(data.list[0], '优惠券申请[0]');
    saveJson('16_coupon_plan.json', data.list.slice(0, 10));
    allResults['promotion_coupon_plan'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 3.4 优惠券列表（已发放/用户优惠券）
  idx = await navigateTo('/product/course-user-concession', '优惠券列表');
  await page.waitForTimeout(2000);
  searchIdx = await trySearch();
  data = extractApiData(idx, 'user-concession') || extractApiData(idx, 'concession');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 优惠券列表: ${data.total} 条`);
    printSample(data.list[0], '用户优惠券[0]');
    saveJson('16_coupon_user.json', data.list.slice(0, 10));
    allResults['promotion_coupon_user'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 3.5 优惠码列表
  idx = await navigateTo('/product/code', '优惠码列表');
  await page.waitForTimeout(2000);
  searchIdx = await trySearch();
  data = extractApiData(idx, 'code/page') || extractApiData(idx, 'code');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 优惠码: ${data.total} 条`);
    printSample(data.list[0], '优惠码[0]');
    saveJson('16_promo_code.json', data.list.slice(0, 10));
    allResults['promotion_code'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 3.6 调价申请列表
  idx = await navigateTo('/product/order-adjust-price', '调价申请列表');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'adjust-price') || extractApiData(idx, 'order-adjust');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 调价申请: ${data.total} 条`);
    printSample(data.list[0], '调价申请[0]');
    saveJson('16_adjust_price.json', data.list.slice(0, 10));
    allResults['trade_adjust_price'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 3.7 优惠统计
  idx = await navigateTo('/product/promotionStatistics', '优惠统计');
  await page.waitForTimeout(3000);
  data = extractApiData(idx, 'statistic') || extractApiData(idx, 'promotion');
  if (data) {
    console.log('  ✅ 优惠统计: 有数据');
    saveJson('16_promotion_statistics.json', data);
    allResults['promotion_statistics'] = { type: 'report' };
  }

  // ═══════════════════════════════════════════════════════════════
  // 模块4: 财务审计与收入矫正
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 模块4: 财务审计与收入矫正');
  console.log('═'.repeat(60));

  // 4.1 流程审计
  idx = await navigateTo('/finance/process-audit', '流程审计');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'process-audit') || extractApiData(idx, 'audit');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 流程审计: ${data.total} 条`);
    printSample(data.list[0], '审计记录[0]');
    saveJson('16_process_audit.json', data.list.slice(0, 10));
    allResults['finance_process_audit'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else {
    console.log('  ⚠️ 流程审计: 未获取数据');
    const apis = extractNewApis(idx);
    if (apis.length > 0) console.log('  发现的API:', apis.map(a => `${a.method} ${a.url.substring(0, 80)}`).join('\n    '));
  }

  // 4.2 审计规则
  idx = await navigateTo('/finance/process-audit-rule', '审计规则');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'audit-rule') || extractApiData(idx, 'rule');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 审计规则: ${data.total} 条`);
    printSample(data.list[0], '审计规则[0]');
    saveJson('16_audit_rule.json', data.list.slice(0, 10));
    allResults['finance_audit_rule'] = { total: data.total, fields: Object.keys(data.list[0]) };
  } else if (data && !Array.isArray(data)) {
    console.log('  ✅ 审计规则: 获取到配置数据');
    saveJson('16_audit_rule.json', data);
    allResults['finance_audit_rule'] = { type: 'config' };
  }

  // 4.3 动账监控
  idx = await navigateTo('/finance/movement-audit', '动账监控');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'movement') || extractApiData(idx, 'audit');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 动账监控: ${data.total} 条`);
    printSample(data.list[0], '动账记录[0]');
    saveJson('16_movement_audit.json', data.list.slice(0, 10));
    allResults['finance_movement_audit'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.4 频繁支付
  idx = await navigateTo('/finance/frequently-pay', '频繁支付');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'frequently') || extractApiData(idx, 'pay');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 频繁支付: ${data.total} 条`);
    printSample(data.list[0], '频繁支付[0]');
    saveJson('16_frequently_pay.json', data.list.slice(0, 10));
    allResults['finance_frequently_pay'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.5 手动退款
  idx = await navigateTo('/report-push/rectify/refund-manually', '手动退款');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'income-rectify') || extractApiData(idx, 'refund');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 手动退款: ${data.total} 条`);
    printSample(data.list[0], '手动退款[0]');
    saveJson('16_refund_manually.json', data.list.slice(0, 10));
    allResults['student_refund_manually'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.6 其它矫正
  idx = await navigateTo('/report-push/rectify/income-rectify-apply', '其他矫正');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'income-rectify') || extractApiData(idx, 'rectify');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 其他矫正: ${data.total} 条`);
    printSample(data.list[0], '矫正记录[0]');
    saveJson('16_income_rectify.json', data.list.slice(0, 10));
    allResults['student_income_rectify'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.7 收入统计-订单号
  idx = await navigateTo('/report-push/income/income-statistics', '收入统计-订单号');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'income') || extractApiData(idx, 'statistic');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 收入统计: ${data.total} 条`);
    printSample(data.list[0], '收入统计[0]');
    saveJson('16_income_statistics.json', data.list.slice(0, 10));
    allResults['income_statistics'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.8 第三方支付核对
  idx = await navigateTo('/trade/order-supervise-pay', '第三方支付核对');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'supervise') || extractApiData(idx, 'pay');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 第三方支付核对: ${data.total} 条`);
    printSample(data.list[0], '支付核对[0]');
    saveJson('16_supervise_pay_verify.json', data.list.slice(0, 10));
    allResults['trade_supervise_pay'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.9 支付对账记录
  idx = await navigateTo('/trade/reconciliation-record', '支付对账记录');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'reconciliation') || extractApiData(idx, 'record');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 对账记录: ${data.total} 条`);
    printSample(data.list[0], '对账记录[0]');
    saveJson('16_reconciliation_record.json', data.list.slice(0, 10));
    allResults['pay_reconciliation'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.10 支付应用配置
  idx = await navigateTo('/pay/app', '支付应用配置');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'app/page') || extractApiData(idx, 'app');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 支付应用: ${data.total} 条`);
    printSample(data.list[0], '支付应用[0]');
    saveJson('16_pay_app.json', data.list.slice(0, 10));
    allResults['pay_app'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 4.11 支付回调通知
  idx = await navigateTo('/pay/notify', '支付回调通知');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'notify');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 支付回调: ${data.total} 条`);
    printSample(data.list[0], '回调通知[0]');
    saveJson('16_pay_notify.json', data.list.slice(0, 10));
    allResults['pay_notify'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // ═══════════════════════════════════════════════════════════════
  // 模块5: 班级/学生/其他遗漏
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 模块5: 班级学生管理/教室/其他');
  console.log('═'.repeat(60));

  // 5.1 班级学生管理
  idx = await navigateTo('/classes/student', '班级学生管理');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'classes/student') || extractApiData(idx, 'student/page');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 班级学生: ${data.total} 条`);
    printSample(data.list[0], '班级学生[0]');
    saveJson('16_classes_student.json', data.list.slice(0, 15));
    allResults['classes_student'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.2 班级教师管理
  idx = await navigateTo('/classes/teacher', '班级教师管理');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'teacher');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 班级教师: ${data.total} 条`);
    printSample(data.list[0], '班级教师[0]');
    saveJson('16_classes_teacher.json', data.list.slice(0, 10));
    allResults['classes_teacher'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.3 班级标签
  idx = await navigateTo('/classes/tag', '班级标签');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'tag');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 班级标签: ${data.total} 条`);
    printSample(data.list[0], '班级标签[0]');
    saveJson('16_classes_tag.json', data.list.slice(0, 10));
    allResults['classes_tag'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.4 班级上课评价
  idx = await navigateTo('/classes/feedback', '上课评价');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'feedback');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 上课评价: ${data.total} 条`);
    printSample(data.list[0], '评价[0]');
    saveJson('16_classes_feedback.json', data.list.slice(0, 10));
    allResults['classes_feedback'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.5 排课模板
  idx = await navigateTo('/classes/schedule-interval', '排课模板');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'schedule-interval') || extractApiData(idx, 'interval');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 排课模板: ${data.total} 条`);
    printSample(data.list[0], '排课模板[0]');
    saveJson('16_schedule_interval.json', data.list.slice(0, 10));
    allResults['classes_schedule_interval'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.6 课程信息管理
  idx = await navigateTo('/classes/course-info', '课程信息管理');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'course-info') || extractApiData(idx, 'course');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 课程信息: ${data.total} 条`);
    printSample(data.list[0], '课程信息[0]');
    saveJson('16_course_info.json', data.list.slice(0, 10));
    allResults['classes_course_info'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.7 空间/教室信息
  idx = await navigateTo('/resources/classroom-info', '空间/教室信息');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'classroom') || extractApiData(idx, 'classroom-info');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 教室信息: ${data.total} 条`);
    printSample(data.list[0], '教室[0]');
    saveJson('16_classroom_info.json', data.list.slice(0, 10));
    allResults['classroom_info'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.8 季度限制中心
  idx = await navigateTo('/resources/showing-season', '季度限制中心');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'showing-season') || extractApiData(idx, 'season');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 季度限制: ${data.total} 条`);
    printSample(data.list[0], '季度限制[0]');
    saveJson('16_showing_season.json', data.list.slice(0, 10));
    allResults['showing_season'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.9 作业提交记录
  idx = await navigateTo('/classes/homework-reply', '作业提交记录');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'homework-reply') || extractApiData(idx, 'reply');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 作业提交: ${data.total} 条`);
    printSample(data.list[0], '作业提交[0]');
    saveJson('16_homework_reply.json', data.list.slice(0, 10));
    allResults['classes_homework_reply'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.10 学生勋章记录
  idx = await navigateTo('/student/badge-record', '学生勋章记录');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'badge') || extractApiData(idx, 'badge-record');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 学生勋章: ${data.total} 条`);
    printSample(data.list[0], '勋章记录[0]');
    saveJson('16_badge_record.json', data.list.slice(0, 10));
    allResults['student_badge_record'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.11 学生负向标签
  idx = await navigateTo('/student/behavior-rectify', '学生负向标签');
  searchIdx = await selectDeptAndSearch();
  data = extractApiData(idx, 'behavior-rectify') || extractApiData(idx, 'rectify');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 负向标签: ${data.total} 条`);
    printSample(data.list[0], '负向标签[0]');
    saveJson('16_behavior_rectify.json', data.list.slice(0, 10));
    allResults['student_behavior_rectify'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.12 家庭用户(小程序)
  idx = await navigateTo('/member/user', '家庭用户');
  await page.waitForTimeout(2000);
  searchIdx = await trySearch();
  data = extractApiData(idx, 'member/user') || extractApiData(idx, 'user/page');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 家庭用户: ${data.total} 条`);
    printSample(data.list[0], '家庭用户[0]');
    saveJson('16_member_user.json', data.list.slice(0, 10));
    allResults['member_user'] = { total: data.total, fields: Object.keys(data.list[0]) };
  }

  // 5.13 勋章类别管理
  idx = await navigateTo('/knowledge/badge/badge-categories', '勋章类别');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'badge-categories') || extractApiData(idx, 'badge');
  if (data) {
    const list = data.list || (Array.isArray(data) ? data : null);
    if (list?.length > 0) {
      console.log(`  ✅ 勋章类别: ${data.total || list.length} 条`);
      printSample(list[0], '勋章类别[0]');
      saveJson('16_badge_categories.json', list.slice(0, 10));
      allResults['badge_categories'] = { total: data.total || list.length, fields: Object.keys(list[0]) };
    }
  }

  // 5.14 成长待改进分类
  idx = await navigateTo('/knowledge/rectify-categories', '成长待改进分类');
  await page.waitForTimeout(2000);
  data = extractApiData(idx, 'rectify-categories') || extractApiData(idx, 'rectify');
  if (data) {
    const list = data.list || (Array.isArray(data) ? data : null);
    if (list?.length > 0) {
      console.log(`  ✅ 改进分类: ${data.total || list.length} 条`);
      printSample(list[0], '改进分类[0]');
      saveJson('16_rectify_categories.json', list.slice(0, 10));
      allResults['rectify_categories'] = { total: data.total || list.length, fields: Object.keys(list[0]) };
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 模块6: 数据分析（轻量探测）
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 模块6: 数据分析');
  console.log('═'.repeat(60));

  for (const [route, label, pattern] of [
    ['/analysis/follow-leads/index', '线索跟进数据', 'follow-leads'],
    ['/analysis/conversion/leads-conversion', '成交查询', 'leads-conversion'],
    ['/analysis/conversion/visit-conversion', '一级转化率', 'visit-conversion'],
    ['/analysis/conversion/second-level-conversion', '二级转化率', 'second-level'],
    ['/analysis/conversion/third-level-conversion', '三级转化率', 'third-level'],
    ['/analysis/conversion/level-tag-change-log', '转化标签变更', 'level-tag-change'],
    ['/analysis/campus-income', '校区收入统计', 'campus-income'],
    ['/report-push/statistic', '数据报表', 'report'],
  ]) {
    idx = await navigateTo(route, label);
    searchIdx = await selectDeptAndSearch();
    data = extractApiData(idx, pattern);
    if (data?.list?.length > 0) {
      console.log(`  ✅ ${label}: ${data.total} 条`);
      printSample(data.list[0], `${label}[0]`);
      saveJson(`16_analysis_${pattern.replace(/\//g, '_')}.json`, data.list.slice(0, 5));
      allResults[`analysis_${pattern}`] = { total: data.total, fields: Object.keys(data.list[0]) };
    } else {
      // 检查是否有任何API数据（可能是不同格式）
      const apis = extractNewApis(idx);
      const dataApis = apis.filter(a => a.status === 200 && !a.url.includes('dept') && !a.url.includes('dict') && !a.url.includes('auth') && !a.url.includes('notify-message'));
      if (dataApis.length > 0) {
        console.log(`  ℹ️  ${label}: 有API但格式不同`);
        dataApis.forEach(a => console.log(`    ${a.method} ${a.url.substring(0, 80)}`));
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // 保存汇总
  // ═══════════════════════════════════════════════════════════════
  console.log('\n' + '═'.repeat(60));
  console.log('📊 汇总');
  console.log('═'.repeat(60));

  const summary = {
    timestamp: new Date().toISOString(),
    totalEndpointsDiscovered: Object.keys(allResults).length,
    modules: allResults,
    allApisCaptured: allApiLogs.map(a => ({
      method: a.method,
      url: a.url,
      status: a.status,
      bodyLen: a.body?.length || 0
    }))
  };

  saveJson('16_second_pass_summary.json', summary);

  // 另外保存完整的API日志（用于后续分析）
  saveJson('16_all_api_logs.json', allApiLogs.map(a => ({
    method: a.method,
    url: a.url,
    status: a.status,
    bodyLen: a.body?.length || 0,
    bodyPreview: a.body?.substring(0, 200)
  })));

  console.log(`\n🎯 二次审查完成！共发现 ${Object.keys(allResults).length} 个有效数据端点`);
  console.log('\n各模块数据量:');
  Object.entries(allResults).forEach(([key, val]) => {
    console.log(`  ${key}: ${val.total !== undefined ? val.total + ' 条' : val.type || '有数据'}, ${val.fields?.length || '?'} 个字段`);
  });

  console.log(`\n共捕获 ${allApiLogs.length} 个 API 调用`);

  await browser.close();
}

main().catch(console.error);

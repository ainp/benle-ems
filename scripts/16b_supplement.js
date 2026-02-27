/**
 * 补充探测：填补最后的缝隙
 * - 班级学生关系（需要 classesInfoId）
 * - 上课评价（需要 classesInfoId）
 * - 调价申请（需要去掉校区过滤）
 * - 转化标签变更记录
 * - 报读相关API的正确路径
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUTPUT_DIR = path.join(__dirname, '..', 'output', 'network_logs');
const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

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
}

async function main() {
  console.log('🔍 补充探测\n');

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  const allApiLogs = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('dict-data/list-all-simple') && !url.includes('iconify')) {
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

  // 登录
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  console.log('✅ 登录完成\n');

  function extractApiData(fromIndex, urlPattern) {
    for (let i = allApiLogs.length - 1; i >= fromIndex; i--) {
      const log = allApiLogs[i];
      if (log.url.includes(urlPattern)) {
        try {
          const data = JSON.parse(log.body);
          if (data.code === 0) return data.data;
        } catch(e) {}
      }
    }
    return null;
  }

  // ============================================
  // 1. 先获取一个班级ID
  // ============================================
  console.log('─'.repeat(50));
  console.log('1. 获取班级列表(取classesInfoId)');
  let idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/classes/classes-info`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);

  // 选择东莞校区
  try {
    const el = await page.$('.el-select:first-of-type, input[placeholder*="校区"], input[placeholder*="选择"]');
    if (el) {
      await el.click({ force: true });
      await page.waitForTimeout(500);
      const option = await page.$('.el-select-dropdown__item:has-text("东莞")');
      if (option) { await option.click(); await page.waitForTimeout(500); }
      else { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
    }
  } catch(e) {}
  try {
    const btn = await page.$('button:has-text("搜索")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(3000); }
  } catch(e) {}

  let classesId = null;
  const classData = extractApiData(idx, 'classes/info');
  if (classData?.list?.length > 0) {
    classesId = classData.list[0].id;
    console.log(`  ✅ 找到班级 id=${classesId}: ${classData.list[0].name || classData.list[0].fullName}`);
  } else if (classData && Array.isArray(classData) && classData.length > 0) {
    classesId = classData[0].id;
    console.log(`  ✅ 找到班级(list) id=${classesId}`);
  }

  // ============================================
  // 2. 班级学生关系 (用 classesInfoId)
  // ============================================
  if (classesId) {
    console.log('\n' + '─'.repeat(50));
    console.log(`2. 班级学生关系 (classesInfoId=${classesId})`);
    idx = allApiLogs.length;
    await page.goto(`${TARGET_URL}/classes/student`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // 尝试通过URL参数直接带上 classesInfoId
    // 或者在页面上选择班级
    // 先检查默认加载的数据
    let data = extractApiData(idx, 'classes/student');
    if (!data?.list?.length) {
      // 可能需要选择班级，尝试直接在 URL 加参数
      idx = allApiLogs.length;
      await page.goto(`${TARGET_URL}/classes/student?classesInfoId=${classesId}`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(3000);
      data = extractApiData(idx, 'student/page');
    }
    if (data?.list?.length > 0) {
      console.log(`  ✅ 班级学生: ${data.total} 条`);
      printSample(data.list[0], '班级学生[0]');
      saveJson('16b_classes_student.json', data.list.slice(0, 15));
    } else {
      console.log('  ⚠️ 班级学生: 需要换个方式');
    }
  }

  // ============================================
  // 3. 上课评价
  // ============================================
  console.log('\n' + '─'.repeat(50));
  console.log('3. 上课评价');
  idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/classes/feedback`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  // 尝试选择东莞+搜索
  try {
    const el = await page.$('.el-select:first-of-type, input[placeholder*="校区"]');
    if (el) { await el.click({ force: true }); await page.waitForTimeout(500);
      const opt = await page.$('.el-select-dropdown__item:has-text("东莞")');
      if (opt) { await opt.click(); await page.waitForTimeout(500); }
      else { await page.keyboard.press('Escape'); }
    }
  } catch(e) {}
  try {
    const btn = await page.$('button:has-text("搜索")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(3000); }
  } catch(e) {}
  let data = extractApiData(idx, 'feedback');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 上课评价: ${data.total} 条`);
    printSample(data.list[0], '上课评价[0]');
    saveJson('16b_feedback.json', data.list.slice(0, 10));
  } else {
    console.log('  ⚠️ 上课评价: 没有数据或需要更多过滤条件');
  }

  // ============================================
  // 4. 学生详情页面（获取完整学生信息字段）
  // ============================================
  console.log('\n' + '─'.repeat(50));
  console.log('4. 学生信息详情');
  idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/student/info`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  try {
    const el = await page.$('.el-select:first-of-type, input[placeholder*="校区"]');
    if (el) { await el.click({ force: true }); await page.waitForTimeout(500);
      const opt = await page.$('.el-select-dropdown__item:has-text("东莞")');
      if (opt) { await opt.click(); await page.waitForTimeout(500); }
      else { await page.keyboard.press('Escape'); }
    }
  } catch(e) {}
  try {
    const btn = await page.$('button:has-text("搜索")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(3000); }
  } catch(e) {}

  // 点击第一个学生进入详情
  try {
    const rows = await page.$$('.el-table__body tr');
    if (rows.length > 0) {
      // 寻找"查看"或"详情"按钮
      const btns = await rows[0].$$('button');
      for (const btn of btns) {
        const text = await btn.textContent();
        if (text.includes('详') || text.includes('查看') || text.includes('学生详情')) {
          idx = allApiLogs.length;
          await btn.click({ force: true });
          await page.waitForTimeout(5000);

          // 收集所有学生详情相关的API
          const detailApis = [];
          for (let i = idx; i < allApiLogs.length; i++) {
            const log = allApiLogs[i];
            if (log.status === 200 && !log.url.includes('notify-message') && !log.url.includes('dept')) {
              detailApis.push({ url: log.url, bodyLen: log.body?.length || 0 });
              try {
                const d = JSON.parse(log.body);
                if (d.code === 0 && d.data) {
                  const apiName = log.url.split('/admin-api/')[1]?.split('?')[0] || 'unknown';
                  console.log(`  ✅ ${apiName}: ${typeof d.data === 'object' ? JSON.stringify(d.data).substring(0, 120) : d.data}`);
                }
              } catch(e) {}
            }
          }
          saveJson('16b_student_detail_apis.json', detailApis);

          // 关闭弹窗
          await page.keyboard.press('Escape');
          await page.waitForTimeout(500);
          break;
        }
      }
    }
  } catch(e) { console.log(`  (获取详情失败: ${e.message})`); }

  // ============================================
  // 5. 调价申请（宽松搜索）
  // ============================================
  console.log('\n' + '─'.repeat(50));
  console.log('5. 调价申请');
  idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/product/order-adjust-price`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(3000);
  // 不选校区，直接搜索
  try {
    const btn = await page.$('button:has-text("搜索")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(3000); }
  } catch(e) {}
  data = extractApiData(idx, 'adjust-price');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 调价申请: ${data.total} 条`);
    printSample(data.list[0], '调价申请[0]');
    saveJson('16b_adjust_price.json', data.list.slice(0, 10));
  } else {
    console.log(`  ⚠️ 调价申请: total=${data?.total || 0}`);
  }

  // ============================================
  // 6. 二/三级转化标签变更记录
  // ============================================
  console.log('\n' + '─'.repeat(50));
  console.log('6. 标签变更记录');
  idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/analysis/conversion/secend-level-list`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  try {
    const el = await page.$('.el-select:first-of-type, input[placeholder*="校区"]');
    if (el) { await el.click({ force: true }); await page.waitForTimeout(500);
      const opt = await page.$('.el-select-dropdown__item:has-text("东莞")');
      if (opt) { await opt.click(); await page.waitForTimeout(500); }
      else { await page.keyboard.press('Escape'); }
    }
  } catch(e) {}
  try {
    const btn = await page.$('button:has-text("搜索")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(3000); }
  } catch(e) {}
  data = extractApiData(idx, 'tag-change-log') || extractApiData(idx, 'level');
  if (data?.list?.length > 0) {
    console.log(`  ✅ 标签变更: ${data.total} 条`);
    printSample(data.list[0], '标签变更[0]');
    saveJson('16b_tag_change_log.json', data.list.slice(0, 10));
  } else {
    console.log(`  ⚠️ 标签变更: 空或格式不同`);
    // 检查捕获的API
    for (let i = idx; i < allApiLogs.length; i++) {
      if (!allApiLogs[i].url.includes('notify') && !allApiLogs[i].url.includes('dept')) {
        console.log(`    ${allApiLogs[i].method} ${allApiLogs[i].url.substring(0, 80)} (${allApiLogs[i].body?.length})`);
      }
    }
  }

  // ============================================
  // 7. 报读/入学（尝试直接搜索 student info 页面的"报读"tab）
  // ============================================
  console.log('\n' + '─'.repeat(50));
  console.log('7. 报读入学 - 探测实际API路径');
  idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/student/enroll-list`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  // 不选校区先看看加载了什么
  for (let i = idx; i < allApiLogs.length; i++) {
    if (!allApiLogs[i].url.includes('notify') && !allApiLogs[i].url.includes('dept/list')) {
      try {
        const d = JSON.parse(allApiLogs[i].body);
        console.log(`  ${allApiLogs[i].url.substring(0, 80)}: code=${d.code}, hasData=${!!d.data}`);
      } catch(e) {
        console.log(`  ${allApiLogs[i].url.substring(0, 80)}: bodyLen=${allApiLogs[i].body?.length}`);
      }
    }
  }

  // 选校区并搜索
  try {
    const el = await page.$('.el-select:first-of-type, input[placeholder*="校区"]');
    if (el) { await el.click({ force: true }); await page.waitForTimeout(500);
      const opt = await page.$('.el-select-dropdown__item:has-text("东莞")');
      if (opt) { await opt.click(); await page.waitForTimeout(500); }
      else { await page.keyboard.press('Escape'); }
    }
  } catch(e) {}
  idx = allApiLogs.length;
  try {
    const btn = await page.$('button:has-text("搜索")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(3000); }
  } catch(e) {}
  console.log('  搜索后捕获的API:');
  for (let i = idx; i < allApiLogs.length; i++) {
    if (!allApiLogs[i].url.includes('notify')) {
      try {
        const d = JSON.parse(allApiLogs[i].body);
        const list = d.data?.list;
        console.log(`  ${allApiLogs[i].url.substring(0, 80)}: total=${d.data?.total}, listLen=${list?.length || 0}`);
        if (list?.length > 0) {
          printSample(list[0], 'enroll[0]');
          saveJson('16b_enroll_data.json', list.slice(0, 10));
        }
      } catch(e) {}
    }
  }

  // ============================================
  // 8. 数据报表（POST API）
  // ============================================
  console.log('\n' + '─'.repeat(50));
  console.log('8. 数据报表(POST)');
  idx = allApiLogs.length;
  await page.goto(`${TARGET_URL}/report-push/statistic`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(3000);
  // 选校区
  try {
    const el = await page.$('.el-select:first-of-type, input[placeholder*="校区"]');
    if (el) { await el.click({ force: true }); await page.waitForTimeout(500);
      const opt = await page.$('.el-select-dropdown__item:has-text("东莞")');
      if (opt) { await opt.click(); await page.waitForTimeout(500); }
      else { await page.keyboard.press('Escape'); }
    }
  } catch(e) {}
  try {
    const btn = await page.$('button:has-text("搜索"), button:has-text("查询"), button:has-text("生成")');
    if (btn) { await btn.click({ force: true }); await page.waitForTimeout(5000); }
  } catch(e) {}
  console.log('  捕获的API:');
  for (let i = idx; i < allApiLogs.length; i++) {
    if (!allApiLogs[i].url.includes('notify') && !allApiLogs[i].url.includes('dept/list')) {
      console.log(`  ${allApiLogs[i].method} ${allApiLogs[i].url.substring(0, 80)} (${allApiLogs[i].body?.length})`);
      if (allApiLogs[i].body?.length > 100) {
        try {
          const d = JSON.parse(allApiLogs[i].body);
          if (d.code === 0 && d.data) {
            saveJson(`16b_report_${allApiLogs[i].url.split('/').pop().split('?')[0]}.json`,
              Array.isArray(d.data) ? d.data.slice(0, 5) : d.data);
          }
        } catch(e) {}
      }
    }
  }

  console.log('\n✅ 补充探测完成');
  await browser.close();
}

main().catch(console.error);

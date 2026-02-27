/**
 * Phase 1 任务 4.3 - Step 1: 探测教务执行闭环
 *
 * 目标：
 * 1. 班级信息管理 - 班级列表、班级详情
 * 2. 排课管理 - 排课列表、排课规则
 * 3. 点名&考勤 - 点名流程、考勤数据
 * 4. 请假管理 - 请假列表、补课
 * 5. 课时调整 - 调整申请、审批
 * 6. 报读列表 - 学生报读记录
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUTPUT_DIR = path.join(__dirname, '..', 'output', 'screenshots');
const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(NETWORK_LOG_DIR, { recursive: true });

const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';

function saveJson(filename, data) {
  fs.writeFileSync(path.join(NETWORK_LOG_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  💾 已保存 ${filename}`);
}

async function login(page) {
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  console.log('登录完成');
}

async function capturePageInfo(page, label) {
  const headers = await page.$$eval('th', ths =>
    ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
  );
  const uniqueHeaders = [...new Set(headers)];
  if (uniqueHeaders.length > 0) console.log(`  ${label} 表头: ${uniqueHeaders.join(', ')}`);

  const labels = await page.$$eval('.el-form-item__label', els =>
    els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
  );
  const uniqueLabels = [...new Set(labels)];
  if (uniqueLabels.length > 0) console.log(`  ${label} 筛选: ${uniqueLabels.join(', ')}`);

  const buttons = await page.$$eval('button', btns =>
    btns.map(b => b.innerText.trim()).filter(t => t.length > 0 && t.length < 20)
  );
  const uniqueButtons = [...new Set(buttons)];
  if (uniqueButtons.length > 0) console.log(`  ${label} 按钮: ${uniqueButtons.join(', ')}`);

  return { headers: uniqueHeaders, labels: uniqueLabels, buttons: uniqueButtons };
}

async function navigateByUrl(page, urls, label) {
  for (const url of urls) {
    await page.goto(`${TARGET_URL}${url}`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(3000);
    const currentUrl = page.url();
    if (!currentUrl.includes('index') && !currentUrl.includes('404') && !currentUrl.includes('login')) {
      console.log(`\n✅ ${label}: ${currentUrl}`);
      return true;
    }
  }
  console.log(`\n❌ ${label}: 未找到`);
  return false;
}

async function analyzeApis(apiLogs, startIdx, label) {
  const apis = apiLogs.slice(startIdx);
  console.log(`\n  ${label} 触发 ${apis.length} 个 API:`);
  for (const api of apis) {
    console.log(`    ${api.method} ${api.url.substring(0, 120)}`);
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        const keyword = api.url.split('?')[0].split('/').filter(s => s).pop();
        saveJson(`12_sample_${keyword}.json`, data.data.list.slice(0, 3));
        console.log(`      ↳ 列表 ${data.data.list.length}/${data.data.total} 条`);
      } else if (data.data && !Array.isArray(data.data) && typeof data.data === 'object' && !data.data.list) {
        // 非列表型数据也保存
        const keyword = api.url.split('?')[0].split('/').filter(s => s).pop();
        if (Object.keys(data.data).length > 3) {
          saveJson(`12_data_${keyword}.json`, data.data);
        }
      }
      if (Array.isArray(data.data) && data.data.length > 0) {
        const keyword = api.url.split('?')[0].split('/').filter(s => s).pop();
        saveJson(`12_array_${keyword}.json`, data.data.slice(0, 5));
        console.log(`      ↳ 数组 ${data.data.length} 条`);
      }
    } catch (e) {}
  }
  return apis;
}

async function main() {
  const apiLogs = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha') && !url.includes('dict-data')) {
      try {
        const body = await response.text();
        apiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          postData: response.request().postData() || null,
          body: body.substring(0, 200000)
        });
      } catch (e) {}
    }
  });

  await login(page);

  // ============================
  // PART 1: 班级信息管理
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 1: 班级信息管理');
  console.log('='.repeat(60));

  let preCount = apiLogs.length;
  const classFound = await navigateByUrl(page, [
    '/class/manage', '/class/info', '/class/list',
    '/education/class', '/schedule/class'
  ], '班级信息管理');

  if (!classFound) {
    // 通过菜单尝试
    try {
      const menu = await page.$('text=班级管理');
      if (menu) { await menu.click(); await page.waitForTimeout(1500); }
      const sub = await page.$('text=班级信息管理');
      if (sub) {
        await sub.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 班级信息管理 (菜单): ${page.url()}`);
      }
    } catch (e) { console.log(`菜单导航失败: ${e.message}`); }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '12_01_class_manage.png'), fullPage: true });
  await capturePageInfo(page, '班级');
  await analyzeApis(apiLogs, preCount, '班级管理');

  // ============================
  // PART 2: 排课管理
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 2: 排课管理');
  console.log('='.repeat(60));

  preCount = apiLogs.length;
  const scheduleFound = await navigateByUrl(page, [
    '/schedule/manage', '/schedule/list', '/schedule/course',
    '/education/schedule', '/class/schedule'
  ], '排课管理');

  if (!scheduleFound) {
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const menu = await page.$('text=排课管理');
      if (menu) {
        await menu.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 排课管理 (菜单): ${page.url()}`);
      }
    } catch (e) { console.log(`菜单导航失败: ${e.message}`); }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '12_02_schedule_manage.png'), fullPage: true });
  await capturePageInfo(page, '排课');
  await analyzeApis(apiLogs, preCount, '排课管理');

  // ============================
  // PART 3: 点名 - 未记录
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 3: 点名--未记录');
  console.log('='.repeat(60));

  preCount = apiLogs.length;
  const rollCallFound = await navigateByUrl(page, [
    '/rollcall/unrecorded', '/attendance/unrecorded', '/class/rollcall',
    '/education/rollcall', '/schedule/rollcall'
  ], '点名--未记录');

  if (!rollCallFound) {
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      // 展开点名&考勤
      const parentMenu = await page.$('text=点名&考勤数据下载');
      if (parentMenu) { await parentMenu.click(); await page.waitForTimeout(1500); }
      const sub = await page.$('text=点名--未记录');
      if (sub) {
        await sub.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 点名--未记录 (菜单): ${page.url()}`);
      }
    } catch (e) { console.log(`菜单导航失败: ${e.message}`); }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '12_03_rollcall_unrecorded.png'), fullPage: true });
  await capturePageInfo(page, '点名-未记录');
  await analyzeApis(apiLogs, preCount, '点名-未记录');

  // ============================
  // PART 4: 点名 - 完毕
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 4: 点名--完毕');
  console.log('='.repeat(60));

  preCount = apiLogs.length;
  const rollCallDoneFound = await navigateByUrl(page, [
    '/rollcall/done', '/rollcall/finished', '/attendance/done',
    '/schedule/rollcall-done'
  ], '点名--完毕');

  if (!rollCallDoneFound) {
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const sub = await page.$('text=点名--完毕');
      if (sub) {
        await sub.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 点名--完毕 (菜单): ${page.url()}`);
      }
    } catch (e) { console.log(`菜单导航失败: ${e.message}`); }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '12_04_rollcall_done.png'), fullPage: true });
  await capturePageInfo(page, '点名-完毕');
  await analyzeApis(apiLogs, preCount, '点名-完毕');

  // ============================
  // PART 5: 请假管理
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 5: 请假管理');
  console.log('='.repeat(60));

  preCount = apiLogs.length;
  const leaveFound = await navigateByUrl(page, [
    '/leave/list', '/leave/manage', '/schedule/leave',
    '/education/leave', '/class/leave'
  ], '请假管理');

  if (!leaveFound) {
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const parentMenu = await page.$('text=请假管理');
      if (parentMenu) { await parentMenu.click(); await page.waitForTimeout(1500); }
      const sub = await page.$('text=请假列表&点名');
      if (sub) {
        await sub.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 请假列表&点名 (菜单): ${page.url()}`);
      }
    } catch (e) { console.log(`菜单导航失败: ${e.message}`); }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '12_05_leave_manage.png'), fullPage: true });
  await capturePageInfo(page, '请假');
  await analyzeApis(apiLogs, preCount, '请假管理');

  // ============================
  // PART 6: 补课点名&记录
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 6: 补课点名&记录');
  console.log('='.repeat(60));

  preCount = apiLogs.length;
  const makeupFound = await navigateByUrl(page, [
    '/makeup/list', '/makeup/rollcall', '/schedule/makeup',
    '/education/makeup'
  ], '补课点名&记录');

  if (!makeupFound) {
    try {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const sub = await page.$('text=补课点名&记录');
      if (sub) {
        await sub.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 补课点名&记录 (菜单): ${page.url()}`);
      }
    } catch (e) { console.log(`菜单导航失败: ${e.message}`); }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '12_06_makeup.png'), fullPage: true });
  await capturePageInfo(page, '补课');
  await analyzeApis(apiLogs, preCount, '补课');

  // ============================
  // PART 7: 报名办理 & 报读列表
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 7: 报名办理 & 报读列表');
  console.log('='.repeat(60));

  // 报名办理
  preCount = apiLogs.length;
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const studentMenu = await page.$('text=学生管理');
    if (studentMenu) { await studentMenu.click(); await page.waitForTimeout(1500); }
    const enrollMenu = await page.$('text=报名办理');
    if (enrollMenu) {
      await enrollMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      console.log(`\n✅ 报名办理 (菜单): ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '12_07_enroll.png'), fullPage: true });
      await capturePageInfo(page, '报名办理');
    }
  } catch (e) { console.log(`报名办理导航失败: ${e.message}`); }
  await analyzeApis(apiLogs, preCount, '报名办理');

  // 报读列表
  preCount = apiLogs.length;
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const readingMenu = await page.$('text=报读列表');
    if (readingMenu) {
      await readingMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      console.log(`\n✅ 报读列表 (菜单): ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '12_07_reading_list.png'), fullPage: true });
      await capturePageInfo(page, '报读列表');
    }
  } catch (e) { console.log(`报读列表导航失败: ${e.message}`); }
  await analyzeApis(apiLogs, preCount, '报读列表');

  // ============================
  // PART 8: 课时调整申请 & 审批
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 8: 课时调整');
  console.log('='.repeat(60));

  // 课时调整申请
  preCount = apiLogs.length;
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const adjustMenu = await page.$('text=调整办理');
    if (adjustMenu) {
      await adjustMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      console.log(`\n✅ 调整办理 (菜单): ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '12_08_adjust.png'), fullPage: true });
      await capturePageInfo(page, '调整办理');
    }
  } catch (e) { console.log(`调整办理导航失败: ${e.message}`); }
  await analyzeApis(apiLogs, preCount, '调整办理');

  // 课时调整申请
  preCount = apiLogs.length;
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const periodMenu = await page.$('text=课时调整申请');
    if (periodMenu) {
      await periodMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      console.log(`\n✅ 课时调整申请 (菜单): ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '12_08_period_apply.png'), fullPage: true });
      await capturePageInfo(page, '课时调整申请');
    }
  } catch (e) { console.log(`课时调整申请导航失败: ${e.message}`); }
  await analyzeApis(apiLogs, preCount, '课时调整申请');

  // 学生课时修正管理
  preCount = apiLogs.length;
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const fixMenu = await page.$('text=学生课时修正管理');
    if (fixMenu) {
      await fixMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      console.log(`\n✅ 学生课时修正管理 (菜单): ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '12_08_period_fix.png'), fullPage: true });
      await capturePageInfo(page, '课时修正');
    }
  } catch (e) { console.log(`课时修正导航失败: ${e.message}`); }
  await analyzeApis(apiLogs, preCount, '课时修正');

  // ============================
  // PART 9: 人脸考勤
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 9: 人脸考勤');
  console.log('='.repeat(60));

  preCount = apiLogs.length;
  try {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const faceMenu = await page.$('text=人脸考勤&录入');
    if (faceMenu) { await faceMenu.click(); await page.waitForTimeout(1500); }
    const faceAttMenu = await page.$('text=人脸考勤');
    if (faceAttMenu) {
      // 可能有多个匹配，取第二个（子菜单）
      const faceItems = await page.$$('text=人脸考勤');
      const target = faceItems.length > 1 ? faceItems[1] : faceItems[0];
      if (target) {
        await target.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        console.log(`\n✅ 人脸考勤 (菜单): ${page.url()}`);
        await page.screenshot({ path: path.join(OUTPUT_DIR, '12_09_face_attendance.png'), fullPage: true });
        await capturePageInfo(page, '人脸考勤');
      }
    }
  } catch (e) { console.log(`人脸考勤导航失败: ${e.message}`); }
  await analyzeApis(apiLogs, preCount, '人脸考勤');

  // ============================
  // PART 10: 字典数据中的教务相关枚举
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 10: 教务相关字典数据');
  console.log('='.repeat(60));

  // 重新加载字典数据（通过刷新页面）
  // 从已有的 11_trade_dict_data.json 中补充教务相关的
  // 这里从登录时加载的字典中查找
  const dictApiLog = apiLogs.find(a => a.url.includes('dict-data'));
  // 如果没有（因为我们过滤了 dict-data），直接通过页面内 fetch

  // 用另一种方式：通过 page.goto 触发字典加载
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 解析已拦截到的字典数据
  // 由于我们过滤了 dict-data，需要单独请求
  const dictResponse = await page.evaluate(async () => {
    try {
      const res = await fetch('/admin-api/system/dict-data/list-all-simple', {
        headers: { 'tenant-id': '1' }
      });
      return await res.text();
    } catch (e) { return '{}'; }
  });

  // 但这个不带 auth，可能 401。改用 network log 方式重新加载
  // 实际上字典在登录后就加载了，但我们过滤掉了。让我再登录一次获取
  console.log('通过重新登录获取字典数据...');

  const apiLogs2 = [];
  const page2 = await context.newPage();
  page2.on('response', async (response) => {
    const url = response.url();
    if (url.includes('dict-data/list-all-simple')) {
      try {
        const body = await response.text();
        apiLogs2.push({ body });
      } catch (e) {}
    }
  });

  await page2.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
  await page2.waitForTimeout(3000);

  if (apiLogs2.length > 0) {
    try {
      const dictData = JSON.parse(apiLogs2[0].body);
      if (dictData.data) {
        const eduKeywords = ['class', 'schedule', 'rollcall', 'attendance', 'leave', 'makeup',
          'enroll', 'period', 'student_status', 'face', 'season', 'time_range',
          'report', 'homework', 'medal', 'grade'];
        const eduDicts = {};

        dictData.data.forEach(d => {
          for (const kw of eduKeywords) {
            if (d.dictType?.toLowerCase().includes(kw)) {
              if (!eduDicts[d.dictType]) eduDicts[d.dictType] = [];
              eduDicts[d.dictType].push({ label: d.label, value: d.value, status: d.status });
            }
          }
        });

        console.log('\n教务相关字典:');
        Object.entries(eduDicts).forEach(([type, items]) => {
          console.log(`\n  📋 ${type} (${items.length}项):`);
          items.forEach(item => console.log(`    ${item.value} = ${item.label} (status=${item.status})`));
        });

        saveJson('12_education_dict_data.json', eduDicts);
      }
    } catch (e) {
      console.log(`字典解析失败: ${e.message}`);
    }
  }

  await page2.close();

  // ============================
  // 保存全部 API 日志
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('全部 API 摘要');
  console.log('='.repeat(60));

  saveJson('12_all_api_summary.json', apiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status,
    bodyLength: a.body?.length || 0
  })));

  // 打印所有包含列表数据的 API
  console.log('\n包含列表数据的 API:');
  for (const api of apiLogs) {
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        console.log(`  ${api.method} ${api.url.substring(0, 100)} (${data.data.total} 条)`);
      }
    } catch (e) {}
  }

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);
  await browser.close();
}

main().catch(console.error);

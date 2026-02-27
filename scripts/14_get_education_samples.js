/**
 * Phase 1 任务 4.3 - Step 3: 获取关键教务数据样本
 * 排课详情、班级详情、考勤记录、课时调整记录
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
          body: body.substring(0, 300000)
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
  console.log('登录完成');

  // ============================
  // 1. 排课详情（含考勤列表）
  // ============================
  console.log('\n1. 排课详情');
  await page.goto(`${TARGET_URL}/classes/attendance-manage/schedule/batch`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 查找 schedule/page/detail API 的结果
  for (const api of apiLogs) {
    if (api.url.includes('classes/schedule/page/detail')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('14_schedule_detail_list.json', data.data.list.slice(0, 5));
          console.log(`  排课总数: ${data.data.total}`);

          // 打印第一条排课详情的完整字段
          const first = data.data.list[0];
          console.log('\n  排课详情字段:');
          const printObj = (obj, indent = '    ', depth = 0) => {
            if (!obj || typeof obj !== 'object' || depth > 3) return;
            Object.entries(obj).forEach(([key, val]) => {
              if (val === null || val === undefined) return;
              if (Array.isArray(val)) {
                console.log(`${indent}${key}: Array[${val.length}]`);
                if (val.length > 0 && typeof val[0] === 'object') {
                  printObj(val[0], indent + '  ', depth + 1);
                }
              } else if (typeof val === 'object') {
                console.log(`${indent}${key}: {Object}`);
                printObj(val, indent + '  ', depth + 1);
              } else {
                const v = String(val);
                console.log(`${indent}${key}: ${v.length > 60 ? v.substring(0,60)+'...' : v}`);
              }
            });
          };
          printObj(first);
          break;
        }
      } catch (e) {}
    }
  }

  // ============================
  // 2. 班级信息详情
  // ============================
  console.log('\n2. 班级信息');
  const preClassCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/classes/classes-info`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  for (const api of apiLogs.slice(preClassCount)) {
    if (api.url.includes('classes/info/page')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('14_classes_info_list.json', data.data.list.slice(0, 5));
          console.log(`  班级总数: ${data.data.total}`);

          const first = data.data.list[0];
          console.log('\n  班级信息字段:');
          Object.entries(first).forEach(([key, val]) => {
            if (val === null || val === undefined) return;
            if (Array.isArray(val)) {
              console.log(`    ${key}: Array[${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') {
                console.log(`      [0]: ${JSON.stringify(val[0]).substring(0, 100)}`);
              }
            } else if (typeof val === 'object') {
              console.log(`    ${key}: ${JSON.stringify(val).substring(0, 100)}`);
            } else {
              console.log(`    ${key}: ${String(val).substring(0, 80)}`);
            }
          });
          break;
        }
      } catch (e) {}
    }
  }

  // ============================
  // 3. 考勤记录（请假状态）
  // ============================
  console.log('\n3. 请假考勤记录');
  const preLeaveCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/classes/leave/leave-list`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  for (const api of apiLogs.slice(preLeaveCount)) {
    if (api.url.includes('classes/attendance/page/detail')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('14_attendance_leave.json', data.data.list.slice(0, 5));
          console.log(`  请假记录: ${data.data.total} 条`);

          const first = data.data.list[0];
          console.log('\n  考勤记录字段:');
          Object.entries(first).forEach(([key, val]) => {
            if (val === null || val === undefined) return;
            if (Array.isArray(val)) {
              console.log(`    ${key}: Array[${val.length}]`);
            } else if (typeof val === 'object') {
              console.log(`    ${key}: ${JSON.stringify(val).substring(0, 100)}`);
            } else {
              console.log(`    ${key}: ${String(val).substring(0, 80)}`);
            }
          });
          break;
        }
      } catch (e) {}
    }
  }

  // ============================
  // 4. 课时调整记录
  // ============================
  console.log('\n4. 课时调整记录');
  const preAdjustCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/student/class-hour-adjust`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  for (const api of apiLogs.slice(preAdjustCount)) {
    if (api.url.includes('class-hour-adjust/page')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('14_class_hour_adjust.json', data.data.list.slice(0, 5));
          console.log(`  课时调整: ${data.data.total} 条`);

          const first = data.data.list[0];
          console.log('\n  课时调整字段:');
          Object.entries(first).forEach(([key, val]) => {
            if (val === null || val === undefined) return;
            if (Array.isArray(val)) {
              console.log(`    ${key}: Array[${val.length}]`);
            } else if (typeof val === 'object') {
              console.log(`    ${key}: ${JSON.stringify(val).substring(0, 100)}`);
            } else {
              console.log(`    ${key}: ${String(val).substring(0, 80)}`);
            }
          });
          break;
        }
      } catch (e) {}
    }
  }

  // ============================
  // 5. 报读列表 (需要先搜索)
  // ============================
  console.log('\n5. 报读列表');
  const preEnrollCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/student/enroll-list`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 点击搜索
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of apiLogs.slice(preEnrollCount)) {
    if (api.url.includes('enroll') && api.url.includes('page')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('14_enroll_list.json', data.data.list.slice(0, 5));
          console.log(`  报读总数: ${data.data.total}`);

          const first = data.data.list[0];
          console.log('\n  报读记录字段:');
          Object.entries(first).forEach(([key, val]) => {
            if (val === null || val === undefined) return;
            if (Array.isArray(val)) {
              console.log(`    ${key}: Array[${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') {
                console.log(`      [0]: ${JSON.stringify(val[0]).substring(0, 120)}`);
              }
            } else if (typeof val === 'object') {
              console.log(`    ${key}: ${JSON.stringify(val).substring(0, 120)}`);
            } else {
              console.log(`    ${key}: ${String(val).substring(0, 80)}`);
            }
          });
          break;
        }
      } catch (e) {}
    }
  }

  // ============================
  // 6. 学生课时数据（英文戏剧学生列表）
  // ============================
  console.log('\n6. 学生课时数据');
  const preStudentCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/student/students-eng`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 搜索
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of apiLogs.slice(preStudentCount)) {
    if (api.url.includes('student/class-hour') && api.url.includes('page')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('14_student_class_hour.json', data.data.list.slice(0, 5));
          console.log(`  学生课时: ${data.data.total} 条`);

          const first = data.data.list[0];
          console.log('\n  学生课时字段:');
          Object.entries(first).forEach(([key, val]) => {
            if (val === null || val === undefined) return;
            if (Array.isArray(val)) {
              console.log(`    ${key}: Array[${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') {
                console.log(`      [0]: ${JSON.stringify(val[0]).substring(0, 120)}`);
              }
            } else if (typeof val === 'object') {
              console.log(`    ${key}: ${JSON.stringify(val).substring(0, 120)}`);
            } else {
              console.log(`    ${key}: ${String(val).substring(0, 80)}`);
            }
          });
          break;
        }
      } catch (e) {}
    }
  }

  console.log(`\n=== 完成 ===`);
  await browser.close();
}

main().catch(console.error);

/**
 * Phase 1.5 批次1 - 补齐核心业务链缺口
 *
 * 探测目标：
 * 1. 到访管理 (marketing/visit)
 * 2. 沟通/跟进记录 (marketing/follow)
 * 3. 报读完整流程 (student/enroll)
 * 4. 学生钱包/余额 (member/wallet)
 * 5. 学生详情 (student/info + studentDetail)
 * 6. 学生课时查询 (student/class-hour)
 * 7. 合同签署完整流程 (student/agreement)
 * 8. 售后/退款 (trade/after-sale)
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');
const SCREENSHOT_DIR = path.join(__dirname, '..', 'output', 'screenshots');
fs.mkdirSync(NETWORK_LOG_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';

function saveJson(filename, data) {
  fs.writeFileSync(path.join(NETWORK_LOG_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  💾 已保存 ${filename}`);
}

function saveScreenshot(page, filename) {
  return page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

// 打印对象字段结构（用于控制台分析）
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
        console.log(`${indent}    [0]: ${val[0]}`);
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

  // 拦截所有API请求/响应
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha') && !url.includes('dict-data')) {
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

  // ============ 登录 ============
  console.log('=== 开始登录 ===');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  console.log('✅ 登录完成\n');

  // ============================================
  // 1. 到访管理 (marketing/visit)
  // ============================================
  console.log('=== 1. 到访管理 ===');
  let preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/marketing/visit`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await saveScreenshot(page, '15_01_visit_page.png');

  // 尝试点击搜索获取数据
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  // 提取visit/page API的响应数据
  let visitData = null;
  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('visit') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          visitData = data.data;
          saveJson('15_visit_page.json', data.data.list.slice(0, 10));
          console.log(`  到访总数: ${data.data.total}`);
          printFields(data.data.list[0], '到访记录');
          break;
        }
      } catch (e) {}
    }
  }
  if (!visitData) console.log('  ⚠️ 未获取到到访数据，可能需要先选校区');

  // 尝试获取到访详情（点击第一条记录）
  try {
    const firstRow = await page.$('.el-table__body tr:first-child');
    if (firstRow) {
      // 查找详情或编辑按钮
      const detailBtn = await firstRow.$('button:has-text("详情"), button:has-text("编辑"), button:has-text("查看")');
      if (detailBtn) {
        await detailBtn.click({ force: true, timeout: 3000 });
        await page.waitForTimeout(3000);
        await saveScreenshot(page, '15_01_visit_detail.png');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      }
    }
  } catch (e) { console.log('  详情按钮未找到或点击失败'); }

  // ============================================
  // 2. 沟通/跟进记录 (marketing/follow)
  // ============================================
  console.log('\n=== 2. 沟通/跟进记录 ===');
  preCount = allApiLogs.length;
  await page.goto(`${TARGET_URL}/marketing/follow`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await saveScreenshot(page, '15_02_follow_page.png');

  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  let followData = null;
  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('follow') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          followData = data.data;
          saveJson('15_follow_page.json', data.data.list.slice(0, 10));
          console.log(`  跟进总数: ${data.data.total}`);
          printFields(data.data.list[0], '跟进记录');
          break;
        }
      } catch (e) {}
    }
  }
  if (!followData) console.log('  ⚠️ 未获取到跟进数据');

  // ============================================
  // 3. 报读完整流程 (student/enroll)
  // ============================================
  console.log('\n=== 3. 报读列表 ===');
  preCount = allApiLogs.length;

  // 尝试多个可能的路由
  const enrollRoutes = ['/student/enroll-list', '/student/enroll/page', '/student/enroll'];
  for (const route of enrollRoutes) {
    await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // 检查是否404
    const content = await page.textContent('body').catch(() => '');
    if (!content.includes('404') && !content.includes('not found')) {
      console.log(`  路由命中: ${route}`);
      await saveScreenshot(page, '15_03_enroll_page.png');
      break;
    }
  }

  // 搜索
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  let enrollData = null;
  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('enroll') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          enrollData = data.data;
          saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
          console.log(`  报读总数: ${data.data.total}`);
          printFields(data.data.list[0], '报读记录');
          break;
        }
      } catch (e) {}
    }
  }
  if (!enrollData) console.log('  ⚠️ 未获取到报读数据');

  // ============================================
  // 4. 学生钱包/余额
  // ============================================
  console.log('\n=== 4. 学生钱包/余额 ===');
  preCount = allApiLogs.length;

  // 钱包相关可能的路由
  const walletRoutes = ['/member/wallet', '/student/wallet', '/member/user'];
  for (const route of walletRoutes) {
    await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const content = await page.textContent('body').catch(() => '');
    if (!content.includes('404') && !content.includes('not found')) {
      console.log(`  路由命中: ${route}`);
      await saveScreenshot(page, '15_04_wallet_page.png');
      break;
    }
  }

  // 搜索
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  // 查找wallet相关API
  for (const api of allApiLogs.slice(preCount)) {
    if ((api.url.includes('wallet') || api.url.includes('member')) && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0 || data.data?.records?.length > 0) {
          const list = data.data.list || data.data.records;
          saveJson('15_wallet_data.json', list.slice(0, 10));
          console.log(`  钱包/会员数据: ${data.data.total || list.length} 条`);
          printFields(list[0], '钱包/会员记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 5. 学生详情 (直接API调用)
  // ============================================
  console.log('\n=== 5. 学生详情 ===');
  preCount = allApiLogs.length;

  // 学生信息页面
  const studentRoutes = ['/student/info-list', '/student/info/page', '/student/students-eng'];
  for (const route of studentRoutes) {
    await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const content = await page.textContent('body').catch(() => '');
    if (!content.includes('404')) {
      console.log(`  路由命中: ${route}`);
      await saveScreenshot(page, '15_05_student_info_page.png');
      break;
    }
  }

  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  // 尝试点击第一个学生查看详情
  try {
    const firstRow = await page.$('.el-table__body tr:first-child');
    if (firstRow) {
      const detailBtn = await firstRow.$('button:has-text("详情"), button:has-text("编辑"), button:has-text("查看")');
      if (detailBtn) {
        await detailBtn.click({ force: true, timeout: 3000 });
        await page.waitForTimeout(3000);
        await saveScreenshot(page, '15_05_student_detail.png');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      }
    }
  } catch (e) {}

  // 提取学生相关API
  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('student') && api.url.includes('page') && api.method === 'GET' && !api.url.includes('class-hour')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_student_info_page.json', data.data.list.slice(0, 5));
          console.log(`  学生列表: ${data.data.total} 条`);
          printFields(data.data.list[0], '学生信息');
          break;
        }
      } catch (e) {}
    }
  }

  // 查找studentDetail API
  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('student') && api.url.includes('detail') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('15_student_detail.json', data.data);
          printFields(data.data, '学生详情');
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 6. 学生课时查询 (student/class-hour)
  // ============================================
  console.log('\n=== 6. 学生课时查询 ===');
  preCount = allApiLogs.length;

  const classHourRoutes = ['/student/class-hour', '/student/class-hour/page', '/student/students-eng'];
  for (const route of classHourRoutes) {
    await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const content = await page.textContent('body').catch(() => '');
    if (!content.includes('404')) {
      console.log(`  路由命中: ${route}`);
      await saveScreenshot(page, '15_06_class_hour_page.png');
      break;
    }
  }

  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('class-hour') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_class_hour_page.json', data.data.list.slice(0, 10));
          console.log(`  课时记录: ${data.data.total} 条`);
          printFields(data.data.list[0], '课时记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 7. 合同签署完整流程 (student/agreement)
  // ============================================
  console.log('\n=== 7. 合同签署 ===');
  preCount = allApiLogs.length;

  const agreementRoutes = ['/student/agreement', '/student/agreement-list', '/trade/order-agreement'];
  for (const route of agreementRoutes) {
    await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const content = await page.textContent('body').catch(() => '');
    if (!content.includes('404')) {
      console.log(`  路由命中: ${route}`);
      await saveScreenshot(page, '15_07_agreement_page.png');
      break;
    }
  }

  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of allApiLogs.slice(preCount)) {
    if (api.url.includes('agreement') && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_agreement_page.json', data.data.list.slice(0, 5));
          console.log(`  合同总数: ${data.data.total}`);
          printFields(data.data.list[0], '合同记录');
          // 如果有formData，单独保存
          const first = data.data.list[0];
          if (first.formData) {
            try {
              const fd = typeof first.formData === 'string' ? JSON.parse(first.formData) : first.formData;
              saveJson('15_agreement_formdata.json', fd);
              printFields(fd, '合同formData');
            } catch(e) {}
          }
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 8. 售后/退款 (trade/after-sale)
  // ============================================
  console.log('\n=== 8. 售后/退款 ===');
  preCount = allApiLogs.length;

  const afterSaleRoutes = ['/trade/after-sale', '/trade/after-sale-list', '/student/refund'];
  for (const route of afterSaleRoutes) {
    await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const content = await page.textContent('body').catch(() => '');
    if (!content.includes('404')) {
      console.log(`  路由命中: ${route}`);
      await saveScreenshot(page, '15_08_after_sale_page.png');
      break;
    }
  }

  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  for (const api of allApiLogs.slice(preCount)) {
    if ((api.url.includes('after-sale') || api.url.includes('refund')) && api.url.includes('page') && api.method === 'GET') {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_after_sale_page.json', data.data.list.slice(0, 10));
          console.log(`  售后记录: ${data.data.total} 条`);
          printFields(data.data.list[0], '售后记录');
          break;
        }
      } catch (e) {}
    }
  }

  // ============================================
  // 9. 通过权限API获取完整菜单树（补充发现新路由）
  // ============================================
  console.log('\n=== 9. 获取完整菜单树用于路由发现 ===');
  preCount = allApiLogs.length;

  // 直接通过API获取权限信息（之前的脚本13已做过，但这次我们需要重新提取）
  // 检查已有的菜单数据
  let menuTree = null;
  for (const api of allApiLogs) {
    if (api.url.includes('get-permission-info')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.menus) {
          menuTree = data.data.menus;
          console.log(`  菜单总数: ${menuTree.length} 个顶级菜单`);
        }
      } catch (e) {}
    }
  }

  // 如果没有，重新访问首页触发权限加载
  if (!menuTree) {
    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(3000);
    for (const api of allApiLogs.slice(preCount)) {
      if (api.url.includes('get-permission-info')) {
        try {
          const data = JSON.parse(api.body);
          if (data.data?.menus) {
            menuTree = data.data.menus;
            console.log(`  菜单总数: ${menuTree.length} 个顶级菜单`);
          }
        } catch (e) {}
      }
    }
  }

  // 提取所有路由
  if (menuTree) {
    const routes = [];
    function extractRoutes(menus, parentPath = '') {
      for (const m of menus) {
        const fullPath = m.path?.startsWith('/') ? m.path : `${parentPath}/${m.path || ''}`;
        if (m.path) {
          routes.push({ name: m.name, path: fullPath, component: m.component || null });
        }
        if (m.children?.length > 0) {
          extractRoutes(m.children, fullPath);
        }
      }
    }
    extractRoutes(menuTree);
    saveJson('15_all_routes.json', routes);
    console.log(`  提取了 ${routes.length} 个路由`);
  }

  // ============================================
  // 10. 补充探测：使用直接API调用获取缺失数据
  // ============================================
  console.log('\n=== 10. 直接API补充探测 ===');

  // 获取token用于直接API调用
  const token = await page.evaluate(() => {
    const stored = localStorage.getItem('ACCESS_TOKEN');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        return parsed.c || parsed;
      } catch (e) {
        return stored;
      }
    }
    return null;
  });

  if (token) {
    console.log('  获取到Token，开始直接API调用');
    const headers = {
      'Authorization': `Bearer ${token}`,
      'tenant-id': '1',
      'Content-Type': 'application/json'
    };

    // 10.1 直接调用 marketing/follow/page
    if (!followData) {
      try {
        const resp = await page.evaluate(async (opts) => {
          const r = await fetch(`${opts.api}/admin-api/marketing/follow/page?pageNo=1&pageSize=15&deptIds[0]=120`, {
            headers: opts.headers
          });
          return await r.text();
        }, { api: API_BASE, headers });
        const data = JSON.parse(resp);
        if (data.data?.list?.length > 0) {
          saveJson('15_follow_page.json', data.data.list.slice(0, 10));
          console.log(`  跟进(API直调): ${data.data.total} 条`);
          printFields(data.data.list[0], '跟进记录');
        }
      } catch (e) { console.log('  跟进API直调失败:', e.message); }
    }

    // 10.2 直接调用 student/enroll/page
    if (!enrollData) {
      try {
        const resp = await page.evaluate(async (opts) => {
          const r = await fetch(`${opts.api}/admin-api/student/enroll/page?pageNo=1&pageSize=15`, {
            headers: opts.headers
          });
          return await r.text();
        }, { api: API_BASE, headers });
        const data = JSON.parse(resp);
        if (data.data?.list?.length > 0) {
          saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
          console.log(`  报读(API直调): ${data.data.total} 条`);
          printFields(data.data.list[0], '报读记录');
        }
      } catch (e) { console.log('  报读API直调失败:', e.message); }
    }

    // 10.3 直接调用 student/class-hour/page
    try {
      const resp = await page.evaluate(async (opts) => {
        const r = await fetch(`${opts.api}/admin-api/student/class-hour/page?pageNo=1&pageSize=15`, {
          headers: opts.headers
        });
        return await r.text();
      }, { api: API_BASE, headers });
      const data = JSON.parse(resp);
      if (data.data?.list?.length > 0) {
        saveJson('15_class_hour_api.json', data.data.list.slice(0, 10));
        console.log(`  课时(API直调): ${data.data.total} 条`);
        printFields(data.data.list[0], '课时记录');
      }
    } catch (e) { console.log('  课时API直调失败:', e.message); }

    // 10.4 wallet相关API探测
    const walletApis = [
      '/admin-api/member/wallet/page?pageNo=1&pageSize=15',
      '/admin-api/pay/wallet/page?pageNo=1&pageSize=15',
      '/admin-api/member/wallet-transaction/page?pageNo=1&pageSize=15',
      '/admin-api/student/wallet/page?pageNo=1&pageSize=15',
      '/admin-api/member/user/page?pageNo=1&pageSize=15'
    ];
    for (const walletApi of walletApis) {
      try {
        const resp = await page.evaluate(async (opts) => {
          const r = await fetch(`${opts.api}${opts.path}`, { headers: opts.headers });
          return await r.text();
        }, { api: API_BASE, path: walletApi, headers });
        const data = JSON.parse(resp);
        if (data.code === 0 && data.data) {
          const list = data.data.list || data.data.records || (Array.isArray(data.data) ? data.data : null);
          if (list?.length > 0) {
            const filename = `15_wallet_${walletApi.split('/').slice(-2, -1)[0]}.json`;
            saveJson(filename, list.slice(0, 10));
            console.log(`  钱包API命中: ${walletApi} (${list.length} 条)`);
            printFields(list[0], '钱包数据');
          }
        }
      } catch (e) {}
    }

    // 10.5 trade/after-sale/page
    try {
      const resp = await page.evaluate(async (opts) => {
        const r = await fetch(`${opts.api}/admin-api/trade/after-sale/page?pageNo=1&pageSize=15`, {
          headers: opts.headers
        });
        return await r.text();
      }, { api: API_BASE, headers });
      const data = JSON.parse(resp);
      if (data.data?.list?.length > 0) {
        saveJson('15_after_sale_api.json', data.data.list.slice(0, 10));
        console.log(`  售后(API直调): ${data.data.total} 条`);
        printFields(data.data.list[0], '售后记录');
      } else if (data.code === 0) {
        console.log(`  售后(API直调): 列表为空，数据量 ${data.data?.total || 0}`);
      } else {
        console.log(`  售后API: code=${data.code}, msg=${data.msg}`);
      }
    } catch (e) { console.log('  售后API直调失败:', e.message); }

    // 10.6 agreement/page 直接调用
    try {
      const resp = await page.evaluate(async (opts) => {
        const r = await fetch(`${opts.api}/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5`, {
          headers: opts.headers
        });
        return await r.text();
      }, { api: API_BASE, headers });
      const data = JSON.parse(resp);
      if (data.data?.list?.length > 0) {
        saveJson('15_agreement_api.json', data.data.list.slice(0, 5));
        console.log(`  合同(API直调): ${data.data.total} 条`);
        printFields(data.data.list[0], '合同记录');
        // 单独提取formData
        const first = data.data.list[0];
        if (first.formData) {
          try {
            const fd = typeof first.formData === 'string' ? JSON.parse(first.formData) : first.formData;
            saveJson('15_agreement_formdata_api.json', fd);
            printFields(fd, '合同formData');
          } catch(e) {}
        }
      }
    } catch (e) { console.log('  合同API直调失败:', e.message); }

    // 10.7 获取学生详情 - 通过具体studentId
    try {
      // 先从visit样本中获取一个studentId
      const visitSample = JSON.parse(fs.readFileSync(path.join(NETWORK_LOG_DIR, '07_05_visit_sample.json'), 'utf8'));
      const testStudentId = visitSample[0]?.studentId || 21833;

      const resp = await page.evaluate(async (opts) => {
        const r = await fetch(`${opts.api}/admin-api/student/info/get?id=${opts.studentId}`, {
          headers: opts.headers
        });
        return await r.text();
      }, { api: API_BASE, headers, studentId: testStudentId });
      const data = JSON.parse(resp);
      if (data.data) {
        saveJson('15_student_info_get.json', data.data);
        console.log(`  学生详情(API get): studentId=${testStudentId}`);
        printFields(data.data, '学生完整信息');
      }
    } catch (e) { console.log('  学生详情API失败:', e.message); }

    // 10.8 获取学生detail - 独立实体
    try {
      const resp = await page.evaluate(async (opts) => {
        const r = await fetch(`${opts.api}/admin-api/student/detail/get?studentId=21833`, {
          headers: opts.headers
        });
        return await r.text();
      }, { api: API_BASE, headers });
      const data = JSON.parse(resp);
      if (data.data) {
        saveJson('15_student_detail_entity.json', data.data);
        printFields(data.data, '学生Detail实体');
      }
    } catch (e) { console.log('  学生Detail API失败:', e.message); }
  }

  // ============================================
  // 保存完整API日志
  // ============================================
  console.log('\n=== 保存完整API日志 ===');
  const apiSummary = allApiLogs.map(a => ({
    method: a.method,
    url: a.url,
    status: a.status,
    bodyLen: a.body?.length || 0
  }));
  saveJson('15_all_api_summary.json', apiSummary);
  console.log(`  共记录 ${allApiLogs.length} 个API请求`);

  // 保存完整日志（用于后续分析）
  saveJson('15_all_api_logs.json', allApiLogs);

  console.log('\n=== 批次1探测完成 ===');
  await browser.close();
}

main().catch(console.error);

/**
 * Phase 1 任务 4.3 - Step 2: 通过权限 API 获取教务模块真实路由并探测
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

async function main() {
  const apiLogs = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  // 拦截权限信息 API
  let permissionData = null;
  page.on('response', async (response) => {
    const url = response.url();
    if (url.includes('get-permission-info')) {
      try {
        const body = await response.text();
        permissionData = JSON.parse(body);
      } catch (e) {}
    }
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha') && !url.includes('dict-data')) {
      try {
        const body = await response.text();
        apiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          body: body.substring(0, 200000)
        });
      } catch (e) {}
    }
  });

  await login(page);

  // ============================
  // 1. 从权限信息中提取所有教务相关路由
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('1. 提取教务相关路由');
  console.log('='.repeat(60));

  if (permissionData?.data?.menus) {
    const allMenus = [];
    const flattenMenus = (menus, parentPath = '') => {
      for (const menu of menus) {
        const fullPath = menu.path?.startsWith('/') ? menu.path : `${parentPath}/${menu.path || ''}`;
        allMenus.push({
          name: menu.name,
          path: fullPath,
          component: menu.component || '',
          id: menu.id
        });
        if (menu.children?.length > 0) {
          flattenMenus(menu.children, fullPath);
        }
      }
    };
    flattenMenus(permissionData.data.menus);

    // 查找教务相关菜单
    const eduKeywords = ['班级', 'class', '排课', 'schedule', '点名', 'rollcall', '考勤', 'attendance',
      '请假', 'leave', '补课', 'makeup', '报名', 'enroll', '报读', 'reading',
      '课时', 'period', 'adjust', '修正', 'fix', '人脸', 'face',
      '作业', 'homework', '勋章', 'medal', '学生报告', 'report'];

    console.log('\n教务相关路由:');
    const eduMenus = allMenus.filter(m => {
      const lower = (m.name + m.path + m.component).toLowerCase();
      return eduKeywords.some(kw => lower.includes(kw));
    });

    eduMenus.forEach(m => {
      console.log(`  ${m.name}: path=${m.path}, component=${m.component}`);
    });

    saveJson('13_edu_menus.json', eduMenus);
    saveJson('13_all_menus.json', allMenus);

    // ============================
    // 2. 逐个访问教务页面
    // ============================
    console.log('\n' + '='.repeat(60));
    console.log('2. 访问教务页面');
    console.log('='.repeat(60));

    // 优先访问这些关键页面
    const priorityPages = [
      '班级信息管理', '排课管理', '点名--未记录', '点名--完毕',
      '请假列表&点名', '补课点名&记录', '报名办理', '报读列表',
      '调整办理', '课时调整申请', '课时调整审批', '学生课时修正管理',
      '人脸考勤', '作业管理'
    ];

    for (const pageName of priorityPages) {
      const menu = eduMenus.find(m => m.name === pageName);
      if (!menu) {
        console.log(`\n⚠️ ${pageName}: 未在菜单中找到`);
        continue;
      }

      const preCount = apiLogs.length;
      const urlPath = menu.path.replace(/^\/+/, '/');

      try {
        await page.goto(`${TARGET_URL}${urlPath}`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(3000);

        const currentUrl = page.url();
        if (currentUrl.includes('404') || currentUrl.includes('login')) {
          console.log(`\n❌ ${pageName} (${urlPath}): 404/login`);
          continue;
        }

        console.log(`\n✅ ${pageName}: ${currentUrl}`);

        // 截图
        const safeName = pageName.replace(/[/&\s\-\(\)（）]/g, '_');
        await page.screenshot({ path: path.join(OUTPUT_DIR, `13_${safeName}.png`), fullPage: true });

        // 获取页面结构
        const headers = await page.$$eval('th', ths =>
          ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
        );
        const uniqueHeaders = [...new Set(headers)];
        if (uniqueHeaders.length > 0) console.log(`  表头: ${uniqueHeaders.join(', ')}`);

        const labels = await page.$$eval('.el-form-item__label', els =>
          els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
        );
        const uniqueLabels = [...new Set(labels)];
        if (uniqueLabels.length > 0) console.log(`  筛选: ${uniqueLabels.join(', ')}`);

        // 如果页面需要先选择校区再搜索
        try {
          const searchBtn = await page.$('button:has-text("搜索")');
          if (searchBtn) {
            await searchBtn.click({ force: true, timeout: 3000 });
            await page.waitForTimeout(3000);
          }
        } catch (e) {}

        // 分析 API
        const pageApis = apiLogs.slice(preCount);
        if (pageApis.length > 0) {
          console.log(`  API (${pageApis.length}):`);
          for (const api of pageApis) {
            console.log(`    ${api.method} ${api.url.substring(0, 120)}`);
            try {
              const data = JSON.parse(api.body);
              if (data.data?.list?.length > 0) {
                const keyword = api.url.split('?')[0].split('/').filter(s => s).pop();
                saveJson(`13_sample_${keyword}.json`, data.data.list.slice(0, 3));
                console.log(`      ↳ ${data.data.list.length}/${data.data.total} 条`);
              }
              if (Array.isArray(data.data) && data.data.length > 0) {
                const keyword = api.url.split('?')[0].split('/').filter(s => s).pop();
                saveJson(`13_array_${keyword}.json`, data.data.slice(0, 5));
                console.log(`      ↳ 数组 ${data.data.length} 条`);
              }
            } catch (e) {}
          }
        }
      } catch (e) {
        console.log(`\n❌ ${pageName}: 访问失败 - ${e.message}`);
      }
    }
  } else {
    console.log('未获取到权限信息');
  }

  // ============================
  // 保存
  // ============================
  saveJson('13_all_api_summary.json', apiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status,
    bodyLength: a.body?.length || 0
  })));

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);
  await browser.close();
}

main().catch(console.error);

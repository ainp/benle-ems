/**
 * 阶段一探测脚本 - Step 7: 探测"跟进记录"、"沟通记录"、"到访录入&回访"、"成交&续费&报名"模块
 *
 * 目标：
 * 1. 登录系统
 * 2. 展开"销售管理"侧边栏，逐个点击子菜单
 * 3. 拦截所有 API 请求/响应，记录路径和数据结构
 * 4. 截图每个页面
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
  console.log(`  [保存] ${filename}`);
}

// 打印对象字段结构（递归，限深度）
function printStructure(obj, indent = '    ', depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return;
  Object.entries(obj).forEach(([key, val]) => {
    if (val === null || val === undefined) {
      console.log(`${indent}${key}: null`);
    } else if (Array.isArray(val)) {
      console.log(`${indent}${key}: Array[${val.length}]`);
      if (val.length > 0 && typeof val[0] === 'object') printStructure(val[0], indent + '  ', depth + 1);
    } else if (typeof val === 'object') {
      console.log(`${indent}${key}: {Object}`);
      printStructure(val, indent + '  ', depth + 1);
    } else {
      const v = String(val);
      console.log(`${indent}${key}: ${v.length > 80 ? v.substring(0, 80) + '...' : v} (${typeof val})`);
    }
  });
}

async function main() {
  const allApiLogs = [];

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  // 全局 API 拦截
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha')) {
      try {
        const body = await response.text();
        allApiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          postData: response.request().postData() || null,
          body,
          timestamp: Date.now()
        });
      } catch (e) { /* 忽略读取失败 */ }
    }
  });

  // ========== 登录 ==========
  console.log('========== 登录 ==========');
  try {
    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2000);
    await page.fill('input[placeholder="请输入用户名"]', '13603079156');
    await page.fill('input[type="password"]', 'abc123');
    await page.click('button:has-text("登")', { force: true });
    await page.waitForTimeout(5000);
    await page.screenshot({ path: path.join(OUTPUT_DIR, '07_01_after_login.png') });
    console.log('登录完成，当前URL:', page.url());
  } catch (e) {
    console.log('登录失败:', e.message);
    await page.screenshot({ path: path.join(OUTPUT_DIR, '07_01_login_failed.png') });
    await browser.close();
    return;
  }

  // ========== 探测侧边栏结构 ==========
  console.log('\n========== 探测侧边栏结构 ==========');
  try {
    // 获取所有侧边栏菜单项
    const menuItems = await page.evaluate(() => {
      const items = document.querySelectorAll('.el-menu-item, .el-sub-menu__title');
      return Array.from(items).map(el => ({
        text: el.innerText?.trim() || '',
        className: el.className,
        tagName: el.tagName,
        isSubMenu: el.classList.contains('el-sub-menu__title'),
      }));
    });
    console.log('侧边栏菜单项:');
    menuItems.forEach(m => console.log(`  ${m.isSubMenu ? '[子菜单] ' : '  '}${m.text}`));
  } catch (e) {
    console.log('获取侧边栏失败:', e.message);
  }

  // ========== 展开"销售管理"侧边栏 ==========
  console.log('\n========== 展开"销售管理"子菜单 ==========');
  try {
    // 尝试点击"销售管理"来展开子菜单
    const salesMenu = await page.$('.el-sub-menu__title:has-text("销售管理")');
    if (salesMenu) {
      await salesMenu.click({ force: true });
      await page.waitForTimeout(1500);
      console.log('已点击"销售管理"');
    } else {
      console.log('未找到"销售管理"菜单，尝试其他方式...');
      // 尝试直接搜索包含文字的元素
      const allMenus = await page.$$('.el-sub-menu__title');
      for (const m of allMenus) {
        const t = await m.innerText().catch(() => '');
        if (t.includes('销售') || t.includes('营销')) {
          await m.click({ force: true });
          await page.waitForTimeout(1500);
          console.log(`已点击 "${t.trim()}"`);
          break;
        }
      }
    }

    // 再次获取展开后的菜单
    const expandedItems = await page.evaluate(() => {
      const items = document.querySelectorAll('.el-menu-item');
      return Array.from(items).map(el => ({
        text: el.innerText?.trim() || '',
        href: el.getAttribute('href') || '',
        visible: el.offsetHeight > 0,
      })).filter(i => i.visible && i.text);
    });
    console.log('展开后可见菜单项:');
    expandedItems.forEach(m => console.log(`  ${m.text} -> ${m.href || '(无href)'}`));

    await page.screenshot({ path: path.join(OUTPUT_DIR, '07_02_sidebar_expanded.png') });
  } catch (e) {
    console.log('展开侧边栏失败:', e.message);
  }

  // ========== 定义要探测的模块 ==========
  // 先尝试通过侧边栏点击导航，如果失败则尝试直接 URL 访问
  const modules = [
    {
      name: '沟通记录',
      keywords: ['沟通记录', '沟通'],
      possibleUrls: ['/marketing/follow', '/marketing/communication', '/marketing/contact-record', '/crm/communication'],
      filePrefix: '07_03_communication'
    },
    {
      name: '跟进记录',
      keywords: ['跟进记录', '跟进'],
      possibleUrls: ['/marketing/follow-up', '/marketing/follow-record', '/marketing/followup', '/crm/follow'],
      filePrefix: '07_04_followup'
    },
    {
      name: '到访录入',
      keywords: ['到访', '回访', '到访录入'],
      possibleUrls: ['/marketing/visit', '/marketing/visit-record', '/crm/visit'],
      filePrefix: '07_05_visit'
    },
    {
      name: '成交',
      keywords: ['成交', '续费', '报名', '成交&续费'],
      possibleUrls: ['/marketing/deal', '/marketing/transaction', '/marketing/enrollment', '/crm/deal'],
      filePrefix: '07_06_deal'
    },
  ];

  // ========== 逐个探测模块 ==========
  for (const mod of modules) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`探测模块: ${mod.name}`);
    console.log('='.repeat(60));

    const preLogCount = allApiLogs.length;
    let navigated = false;

    // 方式1：通过点击侧边栏菜单导航
    try {
      for (const keyword of mod.keywords) {
        const menuItem = await page.$(`.el-menu-item:has-text("${keyword}")`);
        if (menuItem) {
          const isVisible = await menuItem.isVisible().catch(() => false);
          if (isVisible) {
            await menuItem.click({ force: true });
            await page.waitForTimeout(3000);
            await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
            console.log(`  通过侧边栏点击 "${keyword}" 导航成功`);
            console.log(`  当前URL: ${page.url()}`);
            navigated = true;
            break;
          }
        }
      }
    } catch (e) {
      console.log(`  侧边栏导航失败: ${e.message}`);
    }

    // 如果侧边栏方式没成功，尝试展开更多子菜单
    if (!navigated) {
      try {
        // 尝试展开所有子菜单
        const subMenus = await page.$$('.el-sub-menu__title');
        for (const sm of subMenus) {
          const text = await sm.innerText().catch(() => '');
          if (text.includes('销售') || text.includes('营销') || text.includes('CRM')) {
            await sm.click({ force: true });
            await page.waitForTimeout(1000);
          }
        }

        // 再试一次点击
        for (const keyword of mod.keywords) {
          const items = await page.$$('.el-menu-item');
          for (const item of items) {
            const text = await item.innerText().catch(() => '');
            if (text.includes(keyword)) {
              const isVisible = await item.isVisible().catch(() => false);
              if (isVisible) {
                await item.click({ force: true });
                await page.waitForTimeout(3000);
                await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
                console.log(`  通过遍历菜单点击 "${text.trim()}" 导航成功`);
                console.log(`  当前URL: ${page.url()}`);
                navigated = true;
                break;
              }
            }
          }
          if (navigated) break;
        }
      } catch (e) {
        console.log(`  遍历菜单导航失败: ${e.message}`);
      }
    }

    // 方式2：直接 URL 访问
    if (!navigated) {
      for (const tryUrl of mod.possibleUrls) {
        try {
          const fullUrl = TARGET_URL + tryUrl;
          console.log(`  尝试直接访问: ${fullUrl}`);
          await page.goto(fullUrl, { waitUntil: 'networkidle', timeout: 15000 });
          await page.waitForTimeout(3000);

          // 检查是否成功加载（没有 404 或重定向回首页）
          const currentUrl = page.url();
          if (currentUrl.includes(tryUrl) || !currentUrl.endsWith('/')) {
            console.log(`  直接 URL 访问成功: ${currentUrl}`);
            navigated = true;
            break;
          }
        } catch (e) {
          console.log(`  访问 ${tryUrl} 失败: ${e.message}`);
        }
      }
    }

    if (!navigated) {
      console.log(`  [失败] 无法导航到 "${mod.name}" 模块`);
      continue;
    }

    // 截图当前页面
    try {
      await page.screenshot({ path: path.join(OUTPUT_DIR, `${mod.filePrefix}_page.png`) });
      console.log(`  截图已保存: ${mod.filePrefix}_page.png`);
    } catch (e) {
      console.log(`  截图失败: ${e.message}`);
    }

    // 分析捕获到的 API 请求
    const newApis = allApiLogs.slice(preLogCount);
    console.log(`\n  本模块触发 ${newApis.length} 个 API 请求:`);
    newApis.forEach(api => {
      console.log(`    ${api.method} ${api.url.substring(0, 150)}`);
    });

    // 找到列表 API（通常包含 page 关键字，或返回 list 数组的）
    const listApis = newApis.filter(a =>
      a.url.includes('page') || a.url.includes('list') || a.url.includes('query')
    );

    for (const listApi of listApis) {
      try {
        const data = JSON.parse(listApi.body);
        const listData = data?.data?.list || data?.data?.records || data?.data;

        if (Array.isArray(listData) && listData.length > 0) {
          console.log(`\n  [列表API] ${listApi.method} ${listApi.url}`);
          console.log(`  总记录数: ${data?.data?.total || listData.length}`);
          console.log(`  本页条数: ${listData.length}`);
          console.log(`  第一条数据字段结构:`);
          printStructure(listData[0]);

          // 保存样本数据
          saveJson(`${mod.filePrefix}_sample.json`, listData.slice(0, 3));
        }
      } catch (e) { /* 解析失败忽略 */ }
    }

    // 如果没找到列表 API，尝试点击搜索按钮触发
    if (listApis.length === 0) {
      console.log('\n  未发现列表API，尝试点击搜索按钮...');
      try {
        const searchPreCount = allApiLogs.length;
        const searchBtn = await page.$('button:has-text("搜索")') ||
                          await page.$('button:has-text("查询")');
        if (searchBtn) {
          await searchBtn.click({ force: true });
          await page.waitForTimeout(3000);
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

          const searchApis = allApiLogs.slice(searchPreCount);
          console.log(`  搜索触发 ${searchApis.length} 个 API:`);
          searchApis.forEach(api => {
            console.log(`    ${api.method} ${api.url.substring(0, 150)}`);
          });

          for (const api of searchApis) {
            try {
              const data = JSON.parse(api.body);
              const listData = data?.data?.list || data?.data?.records || data?.data;
              if (Array.isArray(listData) && listData.length > 0) {
                console.log(`\n  [列表API-搜索] ${api.method} ${api.url}`);
                console.log(`  总记录数: ${data?.data?.total || listData.length}`);
                console.log(`  第一条数据字段结构:`);
                printStructure(listData[0]);
                saveJson(`${mod.filePrefix}_search_sample.json`, listData.slice(0, 3));
              }
            } catch (e) { /* 忽略 */ }
          }
        } else {
          console.log('  未找到搜索/查询按钮');
        }
      } catch (e) {
        console.log(`  搜索按钮操作失败: ${e.message}`);
      }
    }

    // 分析页面表格结构
    try {
      const tableInfo = await page.evaluate(() => {
        // 获取表头
        const headers = Array.from(document.querySelectorAll('.el-table__header th .cell'))
          .map(el => el.innerText?.trim()).filter(Boolean);

        // 获取 tab 标签（如果有）
        const tabs = Array.from(document.querySelectorAll('.el-tabs__item'))
          .map(el => el.innerText?.trim()).filter(Boolean);

        // 获取表格行数
        const rows = document.querySelectorAll('.el-table__body .el-table__row');

        // 获取操作按钮
        const firstRow = rows[0];
        let actionBtns = [];
        if (firstRow) {
          actionBtns = Array.from(firstRow.querySelectorAll('button'))
            .map(el => el.innerText?.trim()).filter(Boolean);
        }

        // 获取搜索表单字段
        const formLabels = Array.from(document.querySelectorAll('.el-form-item__label'))
          .map(el => el.innerText?.trim()).filter(Boolean);

        return { headers, tabs, rowCount: rows.length, actionBtns, formLabels };
      });

      if (tableInfo.tabs.length > 0) {
        console.log(`\n  页面 Tab 标签: ${tableInfo.tabs.join(', ')}`);
      }
      if (tableInfo.formLabels.length > 0) {
        console.log(`  搜索表单字段: ${tableInfo.formLabels.join(', ')}`);
      }
      if (tableInfo.headers.length > 0) {
        console.log(`  表格列: ${tableInfo.headers.join(', ')}`);
      }
      console.log(`  表格行数: ${tableInfo.rowCount}`);
      if (tableInfo.actionBtns.length > 0) {
        console.log(`  操作按钮: ${tableInfo.actionBtns.join(', ')}`);
      }
    } catch (e) {
      console.log(`  页面结构分析失败: ${e.message}`);
    }

    // 如果有多个 Tab，逐个点击并截图
    try {
      const tabEls = await page.$$('.el-tabs__item');
      if (tabEls.length > 1) {
        for (let i = 0; i < tabEls.length; i++) {
          const tabText = await tabEls[i].innerText().catch(() => '');
          console.log(`\n  --- 切换到 Tab: "${tabText.trim()}" ---`);
          const tabPreCount = allApiLogs.length;

          await tabEls[i].click({ force: true });
          await page.waitForTimeout(2000);
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

          await page.screenshot({ path: path.join(OUTPUT_DIR, `${mod.filePrefix}_tab${i}.png`) });

          const tabApis = allApiLogs.slice(tabPreCount);
          if (tabApis.length > 0) {
            console.log(`  Tab 切换触发 ${tabApis.length} 个 API:`);
            tabApis.forEach(api => {
              console.log(`    ${api.method} ${api.url.substring(0, 150)}`);
            });

            // 解析列表数据
            for (const api of tabApis) {
              try {
                const data = JSON.parse(api.body);
                const listData = data?.data?.list || data?.data?.records || data?.data;
                if (Array.isArray(listData) && listData.length > 0) {
                  console.log(`  [Tab列表] 总数: ${data?.data?.total || listData.length}, 本页: ${listData.length}`);
                  console.log(`  第一条数据字段:`);
                  printStructure(listData[0]);
                  saveJson(`${mod.filePrefix}_tab${i}_sample.json`, listData.slice(0, 3));
                }
              } catch (e) { /* 忽略 */ }
            }
          }
        }
      }
    } catch (e) {
      console.log(`  Tab 切换失败: ${e.message}`);
    }
  }

  // ========== 额外探测：直接通过 URL 尝试更多路径 ==========
  console.log(`\n${'='.repeat(60)}`);
  console.log('额外探测：尝试更多可能的 URL 路径');
  console.log('='.repeat(60));

  const extraPaths = [
    '/marketing/follow',
    '/marketing/followUp',
    '/marketing/follow-up',
    '/marketing/follow-record',
    '/marketing/communication',
    '/marketing/visit',
    '/marketing/deal',
    '/marketing/transaction',
    '/marketing/enrollment',
    '/marketing/order',
    '/marketing/contract',
    '/marketing/renew',
    '/sales/follow',
    '/sales/communication',
    '/sales/visit',
    '/sales/deal',
    '/crm/follow',
    '/crm/communication',
  ];

  for (const tryPath of extraPaths) {
    try {
      const preCount = allApiLogs.length;
      await page.goto(TARGET_URL + tryPath, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await page.waitForTimeout(2000);

      const currentUrl = page.url();
      // 如果没有被重定向走，说明页面存在
      if (currentUrl.includes(tryPath)) {
        console.log(`  [存在] ${tryPath} -> ${currentUrl}`);

        const pageApis = allApiLogs.slice(preCount);
        if (pageApis.length > 0) {
          console.log(`    触发 ${pageApis.length} 个 API:`);
          pageApis.forEach(api => console.log(`      ${api.method} ${api.url.substring(0, 120)}`));
        }

        // 获取页面标题或内容
        const pageTitle = await page.evaluate(() => {
          const title = document.querySelector('.app-content-title, h1, h2, .el-page-header__title');
          return title ? title.innerText.trim() : '';
        });
        if (pageTitle) console.log(`    页面标题: ${pageTitle}`);

        const safeName = tryPath.replace(/\//g, '_');
        await page.screenshot({ path: path.join(OUTPUT_DIR, `07_extra${safeName}.png`) });
      }
    } catch (e) {
      // 超时或错误，忽略
    }
  }

  // ========== 汇总所有 API ==========
  console.log(`\n${'='.repeat(60)}`);
  console.log('API 请求汇总');
  console.log('='.repeat(60));

  // 按 URL 去重统计
  const apiSummary = {};
  allApiLogs.forEach(a => {
    const key = `${a.method} ${a.url.split('?')[0]}`;
    if (!apiSummary[key]) apiSummary[key] = { count: 0, lastStatus: a.status };
    apiSummary[key].count++;
    apiSummary[key].lastStatus = a.status;
  });

  Object.entries(apiSummary)
    .sort((a, b) => b[1].count - a[1].count)
    .forEach(([key, val]) => {
      console.log(`  ${key} (${val.count}次, 状态:${val.lastStatus})`);
    });

  // 保存完整 API 日志
  saveJson('07_all_api_logs.json', allApiLogs.map(a => ({
    method: a.method,
    url: a.url,
    status: a.status,
    bodyLength: a.body?.length || 0,
    postData: a.postData
  })));

  console.log(`\n========== 探测完成，共 ${allApiLogs.length} 个 API 请求 ==========`);
  await browser.close();
}

main().catch(console.error);

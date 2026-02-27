/**
 * Phase 1 任务 4.2 - Step 1: 探测订单中心与成交报名流程
 *
 * 目标：
 * 1. 探索"订单中心"模块的所有子菜单
 * 2. 探索"成交&续费&报名"模块
 * 3. 探索"支付管理"模块
 * 4. 拦截所有相关 API 并分析数据结构
 * 5. 获取订单列表的样本数据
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

async function navigateToMenu(page, menuName, subMenuName) {
  console.log(`\n导航到: ${menuName} -> ${subMenuName || ''}`);
  try {
    // 先点击一级菜单
    const menu = await page.$(`text=${menuName}`);
    if (menu) {
      await menu.click();
      await page.waitForTimeout(1500);
    }

    if (subMenuName) {
      // 再点击二级菜单
      const subMenu = await page.$(`text=${subMenuName}`);
      if (subMenu) {
        await subMenu.click();
        await page.waitForTimeout(3000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      }
    }

    console.log(`  当前 URL: ${page.url()}`);
    return true;
  } catch (e) {
    console.log(`  导航失败: ${e.message}`);
    return false;
  }
}

async function captureTableStructure(page, label) {
  try {
    // 获取表头
    const headers = await page.$$eval('th', ths =>
      ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
    );
    // 去重
    const uniqueHeaders = [...new Set(headers)];
    if (uniqueHeaders.length > 0) {
      console.log(`  ${label} 表格列头: ${uniqueHeaders.join(', ')}`);
    }

    // 获取按钮
    const buttons = await page.$$eval('.el-card button, .search-form button, .el-form button', btns =>
      btns.map(b => b.innerText.trim()).filter(t => t.length > 0 && t.length < 20)
    );
    const uniqueButtons = [...new Set(buttons)];
    if (uniqueButtons.length > 0) {
      console.log(`  ${label} 操作按钮: ${uniqueButtons.join(', ')}`);
    }

    // 获取筛选条件
    const labels = await page.$$eval('.el-form-item__label', els =>
      els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 20)
    );
    const uniqueLabels = [...new Set(labels)];
    if (uniqueLabels.length > 0) {
      console.log(`  ${label} 筛选条件: ${uniqueLabels.join(', ')}`);
    }

    return { headers: uniqueHeaders, buttons: uniqueButtons, labels: uniqueLabels };
  } catch (e) {
    console.log(`  获取表格结构失败: ${e.message}`);
    return {};
  }
}

async function findAndAnalyzeListApi(apiLogs, keyword) {
  // 查找包含 list 数组的 API 响应
  for (const api of apiLogs) {
    if (!api.url.includes(keyword)) continue;
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        console.log(`\n  ✅ 列表 API: ${api.method} ${api.url.substring(0, 150)}`);
        console.log(`     总数: ${data.data.total}, 本页: ${data.data.list.length}`);

        const sample = data.data.list[0];
        console.log('     第一条数据字段:');
        const printFields = (obj, indent = '     ') => {
          if (!obj || typeof obj !== 'object') return;
          Object.entries(obj).forEach(([key, val]) => {
            if (val === null || val === undefined) {
              console.log(`${indent}  ${key}: null`);
            } else if (Array.isArray(val)) {
              console.log(`${indent}  ${key}: Array[${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') {
                printFields(val[0], indent + '    ');
              }
            } else if (typeof val === 'object') {
              console.log(`${indent}  ${key}: {Object}`);
              printFields(val, indent + '  ');
            } else {
              const v = String(val);
              console.log(`${indent}  ${key}: ${v.length > 60 ? v.substring(0,60)+'...' : v} (${typeof val})`);
            }
          });
        };
        printFields(sample);

        return { api, sample, list: data.data.list };
      }
    } catch (e) {}
  }
  return null;
}

async function main() {
  const apiLogs = [];

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha')) {
      try {
        const body = await response.text();
        apiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          postData: response.request().postData() || null,
          body: body.substring(0, 100000)
        });
      } catch (e) {}
    }
  });

  await login(page);

  // ============================
  // PART 1: 探索"订单中心"
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 1: 探索"订单中心"');
  console.log('='.repeat(60));

  // 先展开订单中心菜单，看看有哪些子菜单
  const orderMenu = await page.$('text=订单中心');
  if (orderMenu) {
    await orderMenu.click();
    await page.waitForTimeout(1500);

    // 获取展开后的子菜单
    const subMenuTexts = await page.evaluate(() => {
      const menus = document.querySelectorAll('.el-menu-item, .el-sub-menu__title');
      return Array.from(menus).map(m => m.innerText.trim()).filter(t => t.length > 0 && t.length < 30);
    });
    console.log('订单中心子菜单:', subMenuTexts.join(', '));
  }

  // 尝试直接通过 URL 访问订单列表
  const orderUrls = [
    '/trade/order', '/order/list', '/trade/order/list',
    '/order/center', '/order-center'
  ];

  let orderPageFound = false;
  for (const url of orderUrls) {
    const preCount = apiLogs.length;
    await page.goto(`${TARGET_URL}${url}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(3000);

    // 检查是否跳转回了首页或 404
    const currentUrl = page.url();
    if (!currentUrl.includes('index') && !currentUrl.includes('404') && !currentUrl.includes('login')) {
      console.log(`\n找到订单页面: ${currentUrl}`);
      orderPageFound = true;

      await page.screenshot({ path: path.join(OUTPUT_DIR, '08_01_order_page.png') });
      await captureTableStructure(page, '订单');

      // 尝试搜索
      try {
        const searchBtn = await page.$('button:has-text("搜索")');
        if (searchBtn) {
          await searchBtn.click({ force: true });
          await page.waitForTimeout(5000);
        }
      } catch (e) {}

      break;
    }
  }

  if (!orderPageFound) {
    console.log('未通过常见 URL 找到订单页面，尝试通过菜单导航...');
    // 截图侧边栏看看订单中心下有什么
    await page.screenshot({ path: path.join(OUTPUT_DIR, '08_01_sidebar_order.png'), fullPage: true });
  }

  // 分析订单相关 API
  const orderApiResult = await findAndAnalyzeListApi(apiLogs, 'order');
  if (orderApiResult) {
    saveJson('08_order_sample.json', orderApiResult.list.slice(0, 3));
  }

  // ============================
  // PART 2: 探索"成交&续费&报名"
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 2: 探索"成交&续费&报名"');
  console.log('='.repeat(60));

  // 通过销售管理菜单进入
  const preP2Count = apiLogs.length;
  await navigateToMenu(page, '销售管理', '成交&续费&报名');
  // 也尝试直接 URL
  if (page.url().includes('index')) {
    const dealUrls = ['/marketing/deal', '/marketing/achievement', '/marketing/enroll'];
    for (const url of dealUrls) {
      await page.goto(`${TARGET_URL}${url}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(2000);
      if (!page.url().includes('index') && !page.url().includes('login')) {
        console.log(`找到成交页面: ${page.url()}`);
        break;
      }
    }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '08_02_deal_page.png') });
  await captureTableStructure(page, '成交&续费&报名');

  // 尝试搜索加载数据
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true });
      await page.waitForTimeout(5000);
    }
  } catch (e) {}

  const p2Apis = apiLogs.slice(preP2Count);
  console.log(`\n成交模块触发 ${p2Apis.length} 个 API:`);
  p2Apis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 120)}`));

  // ============================
  // PART 3: 探索"支付管理"
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 3: 探索"支付管理"');
  console.log('='.repeat(60));

  const preP3Count = apiLogs.length;
  const payMenu = await page.$('text=支付管理');
  if (payMenu) {
    await payMenu.click();
    await page.waitForTimeout(1500);

    // 获取子菜单
    const paySubMenus = await page.evaluate(() => {
      const items = document.querySelectorAll('.el-menu-item');
      return Array.from(items).map(i => i.innerText.trim())
        .filter(t => t.includes('支付') || t.includes('退款') || t.includes('对账') || t.includes('商户'));
    });
    console.log('支付管理子菜单:', paySubMenus.join(', '));

    // 逐个进入子菜单
    for (const subName of paySubMenus.slice(0, 5)) {
      try {
        const sub = await page.$(`text=${subName}`);
        if (sub) {
          const preSubCount = apiLogs.length;
          await sub.click();
          await page.waitForTimeout(3000);
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

          console.log(`\n  进入: ${subName} (URL: ${page.url()})`);
          await captureTableStructure(page, subName);
          await page.screenshot({ path: path.join(OUTPUT_DIR, `08_03_pay_${subName.replace(/[/&\s]/g, '_')}.png`) });

          const subApis = apiLogs.slice(preSubCount);
          if (subApis.length > 0) {
            console.log(`  触发 ${subApis.length} 个 API:`);
            subApis.forEach(api => console.log(`    ${api.method} ${api.url.substring(0, 120)}`));
          }
        }
      } catch (e) {
        console.log(`  进入 ${subName} 失败: ${e.message}`);
      }
    }
  }

  // ============================
  // PART 4: 探索"课程中心"（与订单关联）
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 4: 探索"课程中心"');
  console.log('='.repeat(60));

  const preP4Count = apiLogs.length;
  const courseMenu = await page.$('text=课程中心');
  if (courseMenu) {
    await courseMenu.click();
    await page.waitForTimeout(1500);

    const courseSubMenus = await page.evaluate(() => {
      const items = document.querySelectorAll('.el-menu-item');
      return Array.from(items).map(i => i.innerText.trim())
        .filter(t => t.includes('课程') || t.includes('商品') || t.includes('优惠'));
    });
    console.log('课程中心子菜单:', courseSubMenus.join(', '));

    for (const subName of courseSubMenus.slice(0, 5)) {
      try {
        const sub = await page.$(`text=${subName}`);
        if (sub) {
          await sub.click();
          await page.waitForTimeout(3000);
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

          console.log(`\n  进入: ${subName} (URL: ${page.url()})`);
          await captureTableStructure(page, subName);
          await page.screenshot({ path: path.join(OUTPUT_DIR, `08_04_course_${subName.replace(/[/&\s]/g, '_')}.png`) });
        }
      } catch (e) {}
    }
  }

  // ============================
  // PART 5: 保存所有 API 日志
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('保存所有数据');
  console.log('='.repeat(60));

  saveJson('08_all_api_summary.json', apiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status,
    bodyLength: a.body?.length || 0, postData: a.postData
  })));

  // 分析所有包含 list 的 API
  console.log('\n包含列表数据的 API:');
  for (const api of apiLogs) {
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        console.log(`  ${api.method} ${api.url.substring(0, 100)} (${data.data.total} 条)`);

        // 保存样本
        const keyword = api.url.split('/').filter(s => s && !s.includes('?'))[2] || 'unknown';
        saveJson(`08_sample_${keyword}.json`, data.data.list.slice(0, 2));
      }
    } catch (e) {}
  }

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);
  console.log('\n全部 API 摘要:');
  apiLogs.forEach((api, i) => console.log(`  [${i+1}] ${api.method} ${api.url.substring(0, 120)}`));

  await browser.close();
}

main().catch(console.error);

/**
 * Phase 1 任务 4.2 - Step 3: 通过 API 直接获取订单详情、课程SKU、支付渠道等关键数据
 * 使用 page.evaluate 内发 fetch（复用浏览器 session 的 cookie/token）
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');
const OUTPUT_DIR = path.join(__dirname, '..', 'output', 'screenshots');
fs.mkdirSync(NETWORK_LOG_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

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

// 通过浏览器内 fetch 调用 API
async function callApi(page, urlPath) {
  return await page.evaluate(async (apiUrl) => {
    // 从 cookie 或 localStorage 获取 token
    let token = '';
    try {
      const stored = localStorage.getItem('ACCESS_TOKEN');
      if (stored) {
        const parsed = JSON.parse(stored);
        token = typeof parsed === 'string' ? parsed : parsed.v || parsed;
      }
    } catch (e) {
      token = localStorage.getItem('ACCESS_TOKEN') || '';
    }

    const res = await fetch(`https://api.beloveddrama.com${apiUrl}`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'tenant-id': '1',
        'Content-Type': 'application/json'
      }
    });
    return await res.text();
  }, urlPath);
}

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  await login(page);

  // 测试 token 获取
  console.log('\n测试 API 调用...');
  const testResp = await callApi(page, '/admin-api/system/auth/get-permission-info');
  try {
    const testData = JSON.parse(testResp);
    console.log(`API 测试: code=${testData.code}, 用户=${testData.data?.user?.nickname || 'N/A'}`);
  } catch (e) {
    console.log(`API 测试失败: ${testResp.substring(0, 100)}`);
  }

  // ============================
  // 1. 获取订单详情（最新的一个已支付订单）
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('1. 订单详情 API');
  console.log('='.repeat(60));

  // 先获取订单列表
  const orderListResp = await callApi(page, '/admin-api/trade/order/page?pageNo=1&pageSize=3');
  try {
    const orderData = JSON.parse(orderListResp);
    if (orderData.data?.list?.length > 0) {
      const firstOrder = orderData.data.list[0];
      console.log(`最新订单: id=${firstOrder.id}, no=${firstOrder.no}, status=${firstOrder.status}`);

      // 获取该订单的详情
      const detailResp = await callApi(page, `/admin-api/trade/order/get-detail?id=${firstOrder.id}`);
      try {
        const detailData = JSON.parse(detailResp);
        if (detailData.data) {
          saveJson('10_order_detail_full.json', detailData.data);
          console.log('订单详情字段:');
          const printObj = (obj, indent = '  ') => {
            if (!obj || typeof obj !== 'object') return;
            Object.entries(obj).forEach(([key, val]) => {
              if (val === null || val === undefined) {
                // skip null
              } else if (Array.isArray(val)) {
                console.log(`${indent}${key}: Array[${val.length}]`);
                if (val.length > 0 && typeof val[0] === 'object') {
                  printObj(val[0], indent + '  ');
                }
              } else if (typeof val === 'object') {
                console.log(`${indent}${key}: {Object}`);
                printObj(val, indent + '  ');
              } else {
                const v = String(val);
                console.log(`${indent}${key}: ${v.length > 60 ? v.substring(0,60)+'...' : v}`);
              }
            });
          };
          printObj(detailData.data);
        }
      } catch (e) {}
    }
  } catch (e) {
    console.log(`订单列表获取失败: ${e.message}`);
  }

  // ============================
  // 2. 课程 SPU 详情（含 SKU）
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('2. 课程 SPU 详情（含 SKU 规格）');
  console.log('='.repeat(60));

  // 获取一个活跃的 SPU
  const spuResp = await callApi(page, '/admin-api/product/spu/page?pageNo=1&pageSize=3&tabType=0');
  try {
    const spuData = JSON.parse(spuResp);
    if (spuData.data?.list?.length > 0) {
      // 找一个有效的 SPU
      for (const spu of spuData.data.list) {
        console.log(`\nSPU: id=${spu.id}, name=${spu.name}, status=${spu.status}`);

        // 获取详情（含 SKU 列表）
        const spuDetailResp = await callApi(page, `/admin-api/product/spu/get-detail?id=${spu.id}`);
        try {
          const spuDetail = JSON.parse(spuDetailResp);
          if (spuDetail.data) {
            saveJson(`10_spu_detail_${spu.id}.json`, spuDetail.data);
            console.log('SPU 详情关键字段:');
            const d = spuDetail.data;
            console.log(`  name: ${d.name}`);
            console.log(`  categoryId: ${d.categoryId}`);
            console.log(`  specType: ${d.specType}`);
            console.log(`  seasonTag: ${d.seasonTag}`);
            console.log(`  periodType: ${d.periodType}`);

            if (d.skus?.length > 0) {
              console.log(`  SKU 数量: ${d.skus.length}`);
              d.skus.forEach(sku => {
                console.log(`    SKU id=${sku.id}: price=${sku.price}, stock=${sku.stock}, period=${sku.period}`);
                if (sku.properties?.length > 0) {
                  sku.properties.forEach(p => console.log(`      ${p.propertyName}=${p.valueName}`));
                }
              });
            }

            if (d.specNames) {
              console.log(`  规格名称: ${JSON.stringify(d.specNames)}`);
            }

            // 只保存第一个有 SKU 的就够了
            if (d.skus?.length > 0) break;
          }
        } catch (e) {}
      }
    }
  } catch (e) {
    console.log(`SPU 获取失败: ${e.message}`);
  }

  // ============================
  // 3. 支付应用列表
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('3. 支付应用与渠道');
  console.log('='.repeat(60));

  const payAppResp = await callApi(page, '/admin-api/pay/app/list');
  try {
    const payAppData = JSON.parse(payAppResp);
    if (payAppData.data) {
      saveJson('10_pay_app_list.json', payAppData.data);
      console.log(`支付应用数量: ${payAppData.data.length}`);
      payAppData.data.forEach(app => {
        console.log(`  id=${app.id}: ${app.name} (status=${app.status})`);
      });
    }
  } catch (e) {}

  // 获取支付渠道 - 使用第一个应用ID
  const payChannelResp = await callApi(page, '/admin-api/pay/channel/get-enable-code-list?appId=15');
  try {
    const channelData = JSON.parse(payChannelResp);
    if (channelData.data) {
      saveJson('10_pay_channels.json', channelData.data);
      console.log(`\n支付渠道(appId=15):`);
      if (Array.isArray(channelData.data)) {
        channelData.data.forEach(ch => console.log(`  ${JSON.stringify(ch)}`));
      } else {
        console.log(`  ${JSON.stringify(channelData.data).substring(0, 200)}`);
      }
    }
  } catch (e) {}

  // ============================
  // 4. 报名办理页面的侧边栏菜单结构
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('4. 报名办理页面');
  console.log('='.repeat(60));

  // 尝试获取菜单列表以找到报名办理的路由
  const menuResp = await callApi(page, '/admin-api/system/auth/get-permission-info');
  try {
    const menuData = JSON.parse(menuResp);
    if (menuData.data?.menus) {
      // 查找报名相关菜单
      const findMenus = (menus, keyword) => {
        const results = [];
        for (const menu of menus) {
          if (menu.name?.includes(keyword) || menu.path?.includes(keyword) || menu.component?.includes(keyword)) {
            results.push({ name: menu.name, path: menu.path, component: menu.component });
          }
          if (menu.children?.length > 0) {
            results.push(...findMenus(menu.children, keyword));
          }
        }
        return results;
      };

      console.log('报名相关菜单:');
      findMenus(menuData.data.menus, '报名').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));

      console.log('\n订单相关菜单:');
      findMenus(menuData.data.menus, 'order').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));
      findMenus(menuData.data.menus, '订单').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));

      console.log('\n合同相关菜单:');
      findMenus(menuData.data.menus, '合同').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));
      findMenus(menuData.data.menus, 'contract').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));

      console.log('\n成交相关菜单:');
      findMenus(menuData.data.menus, '成交').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));
      findMenus(menuData.data.menus, 'achievement').forEach(m => console.log(`  ${m.name}: path=${m.path}, component=${m.component}`));
    }
  } catch (e) {}

  // ============================
  // 5. 探测"报名办理"与"学生合同"页面
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('5. 探测报名办理与学生合同');
  console.log('='.repeat(60));

  // 先通过菜单结构推断 URL 并逐个尝试
  const pagesToTry = [
    { name: '报名办理', urls: ['/student/enroll-manage', '/student/register', '/student/enroll'] },
    { name: '学生合同', urls: ['/student/contract', '/student/agreement'] },
    { name: '调整办理', urls: ['/student/adjust', '/student/adjust-manage'] },
    { name: '课时调整申请', urls: ['/student/period-adjust', '/student/period-apply'] },
  ];

  const apiLogs = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha') && !url.includes('dict-data')) {
      try {
        const body = await response.text();
        apiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          body: body.substring(0, 100000)
        });
      } catch (e) {}
    }
  });

  for (const pageInfo of pagesToTry) {
    const preCount = apiLogs.length;
    let found = false;

    for (const url of pageInfo.urls) {
      await page.goto(`${TARGET_URL}${url}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(2000);
      const currentUrl = page.url();
      if (!currentUrl.includes('index') && !currentUrl.includes('404') && !currentUrl.includes('login')) {
        console.log(`\n✅ ${pageInfo.name}: ${currentUrl}`);
        found = true;

        await page.screenshot({ path: path.join(OUTPUT_DIR, `10_${pageInfo.name.replace(/[/&\s]/g, '_')}.png`), fullPage: true });

        // 获取表格结构
        const headers = await page.$$eval('th', ths =>
          ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
        );
        console.log(`  表格列头: ${[...new Set(headers)].join(', ')}`);

        const labels = await page.$$eval('.el-form-item__label', els =>
          els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
        );
        console.log(`  表单字段: ${[...new Set(labels)].join(', ')}`);

        break;
      }
    }

    if (!found) {
      // 通过侧边菜单导航
      try {
        const menuItem = await page.$(`text=${pageInfo.name}`);
        if (menuItem) {
          await menuItem.click({ timeout: 5000 });
          await page.waitForTimeout(3000);
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

          const currentUrl = page.url();
          if (!currentUrl.includes('index') && !currentUrl.includes('login')) {
            console.log(`\n✅ ${pageInfo.name} (菜单导航): ${currentUrl}`);
            found = true;

            const headers = await page.$$eval('th', ths =>
              ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
            );
            console.log(`  表格列头: ${[...new Set(headers)].join(', ')}`);
          }
        }
      } catch (e) {}
    }

    if (!found) {
      console.log(`\n❌ ${pageInfo.name}: 未找到`);
    }

    const pageApis = apiLogs.slice(preCount);
    if (pageApis.length > 0) {
      console.log(`  API (${pageApis.length}):`);
      pageApis.forEach(api => {
        console.log(`    ${api.method} ${api.url.substring(0, 120)}`);
        try {
          const data = JSON.parse(api.body);
          if (data.data?.list?.length > 0) {
            const keyword = api.url.split('?')[0].split('/').pop();
            saveJson(`10_sample_${keyword}.json`, data.data.list.slice(0, 2));
            console.log(`      ↳ 列表 ${data.data.list.length}/${data.data.total} 条`);
          }
        } catch (e) {}
      });
    }
  }

  // ============================
  // 6. 获取 achievement status 枚举 (订单成交状态)
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('6. 成交状态 (achievementStatus) 枚举');
  console.log('='.repeat(60));

  // 从字典数据中查找
  const dictResp = await callApi(page, '/admin-api/system/dict-data/list-all-simple');
  try {
    const dictData = JSON.parse(dictResp);
    if (dictData.data) {
      // 查找订单、成交、支付相关的字典
      const keywords = ['order', 'achievement', 'pay', 'trade', 'refund', 'contract', 'enroll', 'period', 'receipt'];
      const relevantDicts = {};

      dictData.data.forEach(d => {
        for (const kw of keywords) {
          if (d.dictType?.toLowerCase().includes(kw)) {
            if (!relevantDicts[d.dictType]) relevantDicts[d.dictType] = [];
            relevantDicts[d.dictType].push({ label: d.label, value: d.value, status: d.status });
          }
        }
      });

      console.log('订单/交易相关字典:');
      Object.entries(relevantDicts).forEach(([type, items]) => {
        console.log(`\n  ${type}:`);
        items.forEach(item => console.log(`    ${item.value} = ${item.label} (status=${item.status})`));
      });

      saveJson('10_trade_dict_data.json', relevantDicts);
    }
  } catch (e) {
    console.log(`字典获取失败: ${e.message}`);
  }

  console.log('\n=== 全部完成 ===');
  await browser.close();
}

main().catch(console.error);

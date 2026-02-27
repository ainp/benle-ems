/**
 * Phase 1 任务 4.2 - Step 4: 最终数据采集
 * 通过拦截网络请求方式获取：订单详情、SPU详情、支付渠道、成交标签、字典数据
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

async function main() {
  const apiLogs = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  // 拦截所有 API 响应
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha')) {
      try {
        const body = await response.text();
        apiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          body: body.substring(0, 500000)
        });
      } catch (e) {}
    }
  });

  await login(page);

  // ============================
  // 1. 获取字典数据中的交易/订单相关字典
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('1. 字典数据分析');
  console.log('='.repeat(60));

  // 字典数据已在登录时加载，分析 apiLogs
  for (const api of apiLogs) {
    if (api.url.includes('dict-data/list-all-simple')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          const keywords = ['order', 'achievement', 'pay', 'trade', 'refund', 'contract', 'enroll',
            'period', 'receipt', 'season', 'product', 'spu', 'promotion', 'coupon', 'discount',
            'adjust', 'wallet', 'supervise', 'agreement'];
          const relevantDicts = {};

          data.data.forEach(d => {
            for (const kw of keywords) {
              if (d.dictType?.toLowerCase().includes(kw)) {
                if (!relevantDicts[d.dictType]) relevantDicts[d.dictType] = [];
                relevantDicts[d.dictType].push({ label: d.label, value: d.value, status: d.status });
              }
            }
          });

          console.log('交易/订单相关字典:');
          Object.entries(relevantDicts).forEach(([type, items]) => {
            console.log(`\n  📋 ${type} (${items.length}项):`);
            items.forEach(item => console.log(`    ${item.value} = ${item.label} (status=${item.status})`));
          });

          saveJson('11_trade_dict_data.json', relevantDicts);
        }
      } catch (e) {
        console.log(`字典解析失败: ${e.message}`);
      }
    }
  }

  // ============================
  // 2. 订单详情 - 通过页面导航并拦截
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('2. 订单详情');
  console.log('='.repeat(60));

  // 直接通过 URL 访问订单详情（使用第一条订单的 ID）
  const preOrderCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/trade/order`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 使用 Escape 关闭可能的弹窗
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  // 找到"详情"按钮并点击（使用更精确的选择器）
  try {
    // 等待表格加载
    await page.waitForSelector('.el-table__row', { timeout: 10000 });

    // 获取第一行的操作按钮
    const firstRow = await page.$('.el-table__row');
    if (firstRow) {
      // 先看看"更多"按钮里有没有详情
      const moreBtn = await firstRow.$('button:has-text("更多")');
      const detailBtn = await firstRow.$('button:has-text("详情")');

      if (detailBtn) {
        await detailBtn.click({ timeout: 5000 });
        await page.waitForTimeout(5000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      } else if (moreBtn) {
        // 先点更多展开下拉菜单
        await moreBtn.click({ timeout: 5000 });
        await page.waitForTimeout(1000);
        const detailOption = await page.$('text=详情');
        if (detailOption) {
          await detailOption.click({ timeout: 5000 });
          await page.waitForTimeout(5000);
        }
      }

      console.log(`当前 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '11_01_order_detail.png'), fullPage: true });
    }
  } catch (e) {
    console.log(`详情点击失败: ${e.message}`);
  }

  // 分析拦截到的订单详情 API
  const orderApis = apiLogs.slice(preOrderCount);
  for (const api of orderApis) {
    if (api.url.includes('trade/order/get')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('11_order_detail_full.json', data.data);
          console.log('\n订单详情完整字段:');
          const printObj = (obj, indent = '  ', depth = 0) => {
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
                console.log(`${indent}${key}: ${v.length > 80 ? v.substring(0,80)+'...' : v}`);
              }
            });
          };
          printObj(data.data);
        }
      } catch (e) {}
    }
  }

  // ============================
  // 3. SPU 详情页 (含 SKU)
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('3. SPU 详情（含 SKU 规格）');
  console.log('='.repeat(60));

  const preSpuCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/product/spu`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 关闭可能的弹窗
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  // 点击第一个"编辑"按钮查看 SPU 详情
  try {
    await page.waitForSelector('.el-table__row', { timeout: 10000 });
    const editBtn = await page.$('.el-table__row button:has-text("编辑")');
    if (editBtn) {
      await editBtn.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`当前 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '11_03_spu_edit.png'), fullPage: true });
    }
  } catch (e) {
    console.log(`SPU 编辑点击失败: ${e.message}`);
  }

  // 分析 SPU 详情 API
  const spuApis = apiLogs.slice(preSpuCount);
  for (const api of spuApis) {
    if (api.url.includes('product/spu/get')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('11_spu_detail.json', data.data);
          const d = data.data;
          console.log(`\nSPU 详情: id=${d.id}, name=${d.name}`);
          console.log(`  categoryId=${d.categoryId}, brandId=${d.brandId}`);
          console.log(`  specType=${d.specType}, seasonTag=${d.seasonTag}`);
          console.log(`  periodType=${d.periodType}, unit=${d.unit}`);

          if (d.skus?.length > 0) {
            console.log(`  SKU 数量: ${d.skus.length}`);
            d.skus.forEach(sku => {
              console.log(`\n  SKU id=${sku.id}:`);
              console.log(`    price=${sku.price}, marketPrice=${sku.marketPrice}`);
              console.log(`    costPrice=${sku.costPrice}, stock=${sku.stock}`);
              console.log(`    period=${sku.period}, materialPrice=${sku.materialPrice}`);
              if (sku.properties?.length > 0) {
                sku.properties.forEach(p => console.log(`    规格: ${p.propertyName}=${p.valueName} (propId=${p.propertyId}, valId=${p.valueId})`));
              }
            });
          }
        }
      } catch (e) {}
    }
    // 保存属性列表
    if (api.url.includes('property/page') || api.url.includes('property/list')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('11_product_property.json', data.data);
        }
      } catch (e) {}
    }
  }

  // ============================
  // 4. 报名办理 - 通过菜单点击
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('4. 报名办理');
  console.log('='.repeat(60));

  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  const preEnrollCount = apiLogs.length;
  try {
    // 先展开"学生管理"菜单
    const studentMenu = await page.$('.el-menu-item:has-text("报名办理"), .el-sub-menu__title:has-text("报名办理")');
    if (!studentMenu) {
      // 通过学生管理父级进入
      const parentMenu = await page.$('text=学生管理');
      if (parentMenu) {
        await parentMenu.click();
        await page.waitForTimeout(1500);
      }
    }

    const enrollMenu = await page.$('text=报名办理');
    if (enrollMenu) {
      await enrollMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`报名办理 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '11_04_enroll.png'), fullPage: true });

      // 获取页面结构
      const labels = await page.$$eval('.el-form-item__label', els =>
        els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log(`表单字段: ${[...new Set(labels)].join(', ')}`);

      const buttons = await page.$$eval('button', btns =>
        btns.map(b => b.innerText.trim()).filter(t => t.length > 0 && t.length < 20)
      );
      console.log(`按钮: ${[...new Set(buttons)].join(', ')}`);
    }
  } catch (e) {
    console.log(`报名办理导航失败: ${e.message}`);
  }

  const enrollApis = apiLogs.slice(preEnrollCount);
  console.log(`\n报名办理触发 ${enrollApis.length} 个 API:`);
  enrollApis.forEach(api => {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        const keyword = api.url.split('?')[0].split('/').pop();
        saveJson(`11_sample_${keyword}.json`, data.data.list.slice(0, 2));
      }
    } catch (e) {}
  });

  // ============================
  // 5. 成交查询页面
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('5. 成交查询');
  console.log('='.repeat(60));

  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  const preAchCount = apiLogs.length;
  try {
    const dataMenu = await page.$('text=数据呈现');
    if (dataMenu) {
      await dataMenu.click();
      await page.waitForTimeout(1500);
    }
    const achMenu = await page.$('text=成交查询');
    if (achMenu) {
      await achMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`成交查询 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '11_05_achievement.png'), fullPage: true });

      const achHeaders = await page.$$eval('th', ths =>
        ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log(`表格列头: ${[...new Set(achHeaders)].join(', ')}`);

      const achLabels = await page.$$eval('.el-form-item__label', els =>
        els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log(`筛选条件: ${[...new Set(achLabels)].join(', ')}`);
    }
  } catch (e) {
    console.log(`成交查询导航失败: ${e.message}`);
  }

  const achApis = apiLogs.slice(preAchCount);
  console.log(`\n成交查询触发 ${achApis.length} 个 API:`);
  achApis.forEach(api => {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        const keyword = api.url.split('?')[0].split('/').pop();
        saveJson(`11_sample_${keyword}.json`, data.data.list.slice(0, 2));
        console.log(`    ↳ ${data.data.list.length}/${data.data.total} 条`);
      }
    } catch (e) {}
  });

  // ============================
  // 6. 收入统计页面
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('6. 收入统计');
  console.log('='.repeat(60));

  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  const preIncomeCount = apiLogs.length;
  try {
    const incomeMenu = await page.$('text=收入统计');
    if (incomeMenu) {
      await incomeMenu.click();
      await page.waitForTimeout(1500);
    }
    // 进入"收入统计--订单号"
    const orderIncomeMenu = await page.$('text=收入统计--订单号');
    if (orderIncomeMenu) {
      await orderIncomeMenu.click({ timeout: 5000 });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`收入统计-订单号 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '11_06_income.png'), fullPage: true });

      const incomeHeaders = await page.$$eval('th', ths =>
        ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log(`表格列头: ${[...new Set(incomeHeaders)].join(', ')}`);
    }
  } catch (e) {
    console.log(`收入统计导航失败: ${e.message}`);
  }

  const incomeApis = apiLogs.slice(preIncomeCount);
  console.log(`\n收入统计触发 ${incomeApis.length} 个 API:`);
  incomeApis.forEach(api => {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        const keyword = api.url.split('?')[0].split('/').pop();
        saveJson(`11_sample_${keyword}.json`, data.data.list.slice(0, 2));
        console.log(`    ↳ ${data.data.list.length}/${data.data.total} 条`);
      }
    } catch (e) {}
  });

  // ============================
  // 保存汇总
  // ============================
  saveJson('11_all_api_summary.json', apiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status,
    bodyLength: a.body?.length || 0
  })));

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);
  await browser.close();
}

main().catch(console.error);

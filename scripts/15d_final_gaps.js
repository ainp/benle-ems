/**
 * 最终补充 - 获取报读数据、钱包交易、收入矫正
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');
const TARGET_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com';

function saveJson(filename, data) {
  fs.writeFileSync(path.join(NETWORK_LOG_DIR, filename), JSON.stringify(data, null, 2));
  console.log(`  💾 已保存 ${filename}`);
}

function printFields(obj, label) {
  if (!obj) return;
  console.log(`\n  ${label} 字段:`);
  Object.entries(obj).forEach(([key, val]) => {
    if (val === null || val === undefined) { console.log(`    ${key}: null`); return; }
    if (Array.isArray(val)) {
      console.log(`    ${key}: Array[${val.length}]`);
      if (val.length > 0 && typeof val[0] === 'object') console.log(`      [0]: ${JSON.stringify(val[0]).substring(0, 150)}`);
    } else if (typeof val === 'object') {
      console.log(`    ${key}: ${JSON.stringify(val).substring(0, 150)}`);
    } else {
      console.log(`    ${key}: ${String(val).substring(0, 100)}`);
    }
  });
}

async function main() {
  const apiLogs = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha') && !url.includes('dict-data') && !url.includes('notify-message')) {
      try {
        const body = await response.text();
        apiLogs.push({ method: response.request().method(), url: url.replace(API_BASE, ''), status: response.status(), body: body.substring(0, 500000) });
      } catch (e) {}
    }
  });

  // 登录
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);
  console.log('✅ 登录完成');

  // ============ 1. 报读列表 ============
  console.log('\n=== 1. 报读列表 ===');
  let preCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/student/enroll-list`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 选择校区
  try {
    const selects = await page.$$('.el-select');
    if (selects.length > 0) {
      await selects[0].click({ timeout: 2000 });
      await page.waitForTimeout(1000);
      const option = await page.$('.el-select-dropdown__item:has-text("东莞校区")');
      if (option) {
        await option.click({ timeout: 2000 });
        await page.waitForTimeout(1000);
        console.log('  已选择东莞校区');
      }
    }
  } catch (e) {}

  // 点击"查询"按钮（不是"搜索"）
  try {
    const queryBtn = await page.$('button:has-text("查询")');
    if (queryBtn) {
      await queryBtn.click({ force: true, timeout: 3000 });
      console.log('  已点击查询');
      await page.waitForTimeout(8000);
    }
  } catch (e) {}

  // 提取数据
  for (const api of apiLogs.slice(preCount)) {
    if (api.url.includes('enroll') && api.url.includes('page')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
          console.log(`  报读总数: ${data.data.total}`);
          printFields(data.data.list[0], '报读记录');
        } else {
          console.log(`  报读API返回空: ${api.body.substring(0, 200)}`);
        }
      } catch (e) {}
    }
  }

  // 打印所有新API
  console.log('\n  新增API:');
  for (const api of apiLogs.slice(preCount)) {
    if (!api.url.includes('permission') && !api.url.includes('tenant')) {
      console.log(`    ${api.method} ${api.url} (${api.body?.length}b)`);
    }
  }

  // 也试试"查看全部"按钮
  try {
    const viewAllBtn = await page.$('button:has-text("查看全部")');
    if (viewAllBtn) {
      const preAll = apiLogs.length;
      await viewAllBtn.click({ force: true, timeout: 3000 });
      console.log('  已点击查看全部');
      await page.waitForTimeout(8000);

      for (const api of apiLogs.slice(preAll)) {
        if (api.url.includes('enroll') && api.url.includes('page')) {
          try {
            const data = JSON.parse(api.body);
            if (data.data?.list?.length > 0) {
              saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
              console.log(`  报读(全部): ${data.data.total}`);
              printFields(data.data.list[0], '报读记录');
            }
          } catch (e) {}
        }
      }

      console.log('  查看全部后API:');
      for (const api of apiLogs.slice(preAll)) {
        if (!api.url.includes('permission') && !api.url.includes('tenant') && !api.url.includes('notify')) {
          console.log(`    ${api.method} ${api.url} (${api.body?.length}b)`);
        }
      }
    }
  } catch (e) {}

  // ============ 2. 使用page.evaluate + 完整URL ============
  console.log('\n=== 2. 直接API调用(完整URL) ===');

  // 报读
  try {
    const result = await page.evaluate(async (apiBase) => {
      const r = await fetch(`${apiBase}/admin-api/student/enroll/page?pageNo=1&pageSize=15&deptIds[0]=120`, {
        credentials: 'include'
      });
      return await r.text();
    }, API_BASE);
    const data = JSON.parse(result);
    if (data.code === 0 && data.data?.list?.length > 0) {
      saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
      console.log(`  报读(直接API): ${data.data.total}`);
      printFields(data.data.list[0], '报读记录');
    } else {
      console.log(`  报读API: code=${data.code}, msg=${data.msg}, total=${data.data?.total}`);
    }
  } catch (e) { console.log(`  报读失败: ${e.message}`); }

  // 钱包交易
  try {
    const result = await page.evaluate(async (apiBase) => {
      const r = await fetch(`${apiBase}/admin-api/pay/wallet-transaction/page?pageNo=1&pageSize=15`, {
        credentials: 'include'
      });
      return await r.text();
    }, API_BASE);
    const data = JSON.parse(result);
    if (data.code === 0 && data.data?.list?.length > 0) {
      saveJson('15_wallet_transaction.json', data.data.list.slice(0, 10));
      console.log(`  钱包交易: ${data.data.total}`);
      printFields(data.data.list[0], '钱包交易');
    } else {
      console.log(`  钱包交易API: code=${data.code}, msg=${data.msg}`);
    }
  } catch (e) { console.log(`  钱包交易失败: ${e.message}`); }

  // 钱包充值
  try {
    const result = await page.evaluate(async (apiBase) => {
      const r = await fetch(`${apiBase}/admin-api/pay/wallet-recharge/page?pageNo=1&pageSize=15`, {
        credentials: 'include'
      });
      return await r.text();
    }, API_BASE);
    const data = JSON.parse(result);
    if (data.code === 0 && data.data?.list?.length > 0) {
      saveJson('15_wallet_recharge.json', data.data.list.slice(0, 10));
      console.log(`  钱包充值: ${data.data.total}`);
      printFields(data.data.list[0], '钱包充值');
    } else {
      console.log(`  钱包充值API: code=${data.code}, msg=${data.msg}`);
    }
  } catch (e) { console.log(`  钱包充值失败: ${e.message}`); }

  // 收入矫正
  try {
    const result = await page.evaluate(async (apiBase) => {
      const r = await fetch(`${apiBase}/admin-api/student/income-rectify/page?pageNo=1&pageSize=15&deptIds[0]=120`, {
        credentials: 'include'
      });
      return await r.text();
    }, API_BASE);
    const data = JSON.parse(result);
    if (data.code === 0 && data.data?.list?.length > 0) {
      saveJson('15_income_rectify.json', data.data.list.slice(0, 10));
      console.log(`  收入矫正: ${data.data.total}`);
      printFields(data.data.list[0], '收入矫正');
    } else {
      console.log(`  收入矫正API: code=${data.code}, msg=${data.msg}`);
    }
  } catch (e) { console.log(`  收入矫正失败: ${e.message}`); }

  // trade after-sale
  try {
    const result = await page.evaluate(async (apiBase) => {
      const r = await fetch(`${apiBase}/admin-api/trade/after-sale/page?pageNo=1&pageSize=15`, {
        credentials: 'include'
      });
      return await r.text();
    }, API_BASE);
    const data = JSON.parse(result);
    if (data.code === 0) {
      if (data.data?.list?.length > 0) {
        saveJson('15_trade_after_sale.json', data.data.list.slice(0, 10));
        console.log(`  交易售后: ${data.data.total}`);
        printFields(data.data.list[0], '交易售后');
      } else {
        console.log(`  交易售后: 空列表 total=${data.data?.total}`);
      }
    } else {
      console.log(`  交易售后API: code=${data.code}, msg=${data.msg}`);
    }
  } catch (e) { console.log(`  交易售后失败: ${e.message}`); }

  // 手动退款
  try {
    const result = await page.evaluate(async (apiBase) => {
      const r = await fetch(`${apiBase}/admin-api/student/income-rectify/page?pageNo=1&pageSize=15&type=1&deptIds[0]=120`, {
        credentials: 'include'
      });
      return await r.text();
    }, API_BASE);
    const data = JSON.parse(result);
    if (data.code === 0 && data.data?.list?.length > 0) {
      saveJson('15_manual_refund.json', data.data.list.slice(0, 10));
      console.log(`  手动退款: ${data.data.total}`);
      printFields(data.data.list[0], '手动退款');
    } else {
      console.log(`  手动退款API: code=${data.code}, total=${data.data?.total}`);
    }
  } catch (e) { console.log(`  手动退款失败: ${e.message}`); }

  console.log('\n=== 完成 ===');
  await browser.close();
}

main().catch(console.error);

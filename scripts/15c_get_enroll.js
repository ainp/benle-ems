/**
 * 专门获取报读数据 - 通过页面交互获取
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
          body: body.substring(0, 500000)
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
  console.log('✅ 登录完成');

  // 获取报读页面
  console.log('\n=== 报读列表 ===');
  await page.goto(`${TARGET_URL}/student/enroll-list`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 截图看看当前页面状态
  await page.screenshot({ path: path.join(NETWORK_LOG_DIR, '..', 'screenshots', '15c_enroll_page.png'), fullPage: false });

  // 打印页面标题和可见文本
  const title = await page.title();
  console.log(`  页面标题: ${title}`);

  // 查看是否有表格
  const tableRows = await page.$$('.el-table__body tr');
  console.log(`  表格行数: ${tableRows.length}`);

  // 列出所有按钮和下拉框
  const buttons = await page.$$eval('button', els => els.map(e => e.textContent?.trim()).filter(t => t));
  console.log(`  按钮: ${JSON.stringify(buttons.slice(0, 10))}`);

  const selects = await page.$$('.el-select');
  console.log(`  下拉框数量: ${selects.length}`);

  // 如果有下拉框，逐个尝试
  for (let i = 0; i < Math.min(selects.length, 3); i++) {
    try {
      await selects[i].click({ timeout: 2000 });
      await page.waitForTimeout(1000);
      const options = await page.$$eval('.el-select-dropdown__item', els =>
        els.map(e => e.textContent?.trim()).filter(t => t).slice(0, 10)
      );
      console.log(`  下拉框${i}选项: ${JSON.stringify(options)}`);

      // 如果有东莞校区选项，选中它
      const deptOption = await page.$('.el-select-dropdown__item:has-text("东莞校区")');
      if (deptOption) {
        await deptOption.click({ timeout: 2000 });
        console.log('  -> 已选择东莞校区');
        await page.waitForTimeout(1000);
        break;
      }
      // 否则按Escape关闭
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    } catch (e) {}
  }

  // 搜索
  try {
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      await searchBtn.click({ force: true, timeout: 3000 });
      console.log('  -> 已点击搜索');
      await page.waitForTimeout(8000);
    }
  } catch (e) {}

  // 打印所有API请求
  console.log('\n  所有API请求:');
  for (const api of apiLogs) {
    if (!api.url.includes('dict-data') && !api.url.includes('notify') && !api.url.includes('permission') && !api.url.includes('tenant') && !api.url.includes('auth/login')) {
      const bodyPreview = api.body?.substring(0, 200) || '';
      console.log(`    ${api.method} ${api.url} (${api.body?.length || 0}b)`);
      if (api.url.includes('enroll') || api.url.includes('student')) {
        console.log(`      body: ${bodyPreview}`);
      }
    }
  }

  // 再次检查表格
  const tableRows2 = await page.$$('.el-table__body tr');
  console.log(`\n  搜索后表格行数: ${tableRows2.length}`);

  // 提取数据
  for (const api of apiLogs) {
    if (api.url.includes('enroll') && api.url.includes('page')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
          console.log(`  报读总数: ${data.data.total}`);
          break;
        } else {
          console.log(`  报读API返回但列表为空: total=${data.data?.total}`);
        }
      } catch (e) {}
    }
  }

  // 如果还没有数据，试试直接用 page.evaluate fetch
  let enrollFound = fs.existsSync(path.join(NETWORK_LOG_DIR, '15_enroll_page.json'));
  if (!enrollFound) {
    console.log('\n  尝试通过page.evaluate直接请求...');
    try {
      const result = await page.evaluate(async () => {
        // 从cookie或header中获取认证信息
        const r = await fetch('/admin-api/student/enroll/page?pageNo=1&pageSize=15&deptIds[0]=120', {
          credentials: 'include'
        });
        return await r.text();
      });
      const data = JSON.parse(result);
      if (data.data?.list?.length > 0) {
        saveJson('15_enroll_page.json', data.data.list.slice(0, 10));
        console.log(`  报读(页面fetch): ${data.data.total} 条`);
      } else {
        console.log(`  页面fetch结果: ${result.substring(0, 200)}`);
      }
    } catch (e) { console.log(`  页面fetch失败: ${e.message}`); }
  }

  // 也尝试获取 income-rectify (收入矫正)
  console.log('\n=== 收入矫正 ===');
  try {
    const result = await page.evaluate(async () => {
      const r = await fetch('/admin-api/student/income-rectify/page?pageNo=1&pageSize=15&deptIds[0]=120', {
        credentials: 'include'
      });
      return await r.text();
    });
    const data = JSON.parse(result);
    if (data.data?.list?.length > 0) {
      saveJson('15_income_rectify.json', data.data.list.slice(0, 10));
      console.log(`  收入矫正: ${data.data.total} 条`);
      const first = data.data.list[0];
      console.log('  字段:', Object.keys(first).join(', '));
    } else {
      console.log(`  结果: ${result.substring(0, 200)}`);
    }
  } catch (e) { console.log(`  失败: ${e.message}`); }

  // 尝试获取 wallet transaction list
  console.log('\n=== 钱包交易记录 ===');
  try {
    const result = await page.evaluate(async () => {
      const r = await fetch('/admin-api/pay/wallet-transaction/page?pageNo=1&pageSize=15', {
        credentials: 'include'
      });
      return await r.text();
    });
    const data = JSON.parse(result);
    if (data.data?.list?.length > 0) {
      saveJson('15_wallet_transaction.json', data.data.list.slice(0, 10));
      console.log(`  钱包交易: ${data.data.total} 条`);
      const first = data.data.list[0];
      console.log('  字段:', Object.keys(first).join(', '));
    } else {
      console.log(`  结果: ${result.substring(0, 200)}`);
    }
  } catch (e) { console.log(`  失败: ${e.message}`); }

  // 尝试获取 wallet recharge list
  console.log('\n=== 钱包充值记录 ===');
  try {
    const result = await page.evaluate(async () => {
      const r = await fetch('/admin-api/pay/wallet-recharge/page?pageNo=1&pageSize=15', {
        credentials: 'include'
      });
      return await r.text();
    });
    const data = JSON.parse(result);
    if (data.data?.list?.length > 0) {
      saveJson('15_wallet_recharge.json', data.data.list.slice(0, 10));
      console.log(`  钱包充值: ${data.data.total} 条`);
      const first = data.data.list[0];
      console.log('  字段:', Object.keys(first).join(', '));
    } else {
      console.log(`  结果: ${result.substring(0, 200)}`);
    }
  } catch (e) { console.log(`  失败: ${e.message}`); }

  console.log('\n=== 完成 ===');
  await browser.close();
}

main().catch(console.error);

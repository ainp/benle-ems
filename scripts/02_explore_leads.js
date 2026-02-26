/**
 * 阶段一探测脚本 - Step 2: 深度探索销售线索管理模块
 *
 * 目标：
 * 1. 登录系统并导航到 销售管理 -> 销售线索管理
 * 2. 拦截并记录所有 API 请求（列表查询、新增线索表单等）
 * 3. 分析"新增线索"表单的所有字段
 * 4. 区分学生信息与销售信息
 * 5. 捕获状态枚举值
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
const USERNAME = '13603079156';
const PASSWORD = 'abc123';

async function main() {
  const allRequests = [];
  const apiResponses = {};

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox']
  });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    locale: 'zh-CN'
  });

  const page = await context.newPage();

  // 拦截所有 API 请求和响应
  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith(API_BASE)) {
      allRequests.push({
        timestamp: new Date().toISOString(),
        method: request.method(),
        url: url,
        postData: request.postData() || null,
      });
    }
  });

  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify')) {
      try {
        const body = await response.text();
        apiResponses[`${response.request().method()} ${url}`] = {
          status: response.status(),
          body: body.substring(0, 10000)
        };
      } catch (e) { /* 忽略 */ }
    }
  });

  // === 登录 ===
  console.log('=== 登录系统 ===');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });

  // 填写租户（如果需要）、用户名和密码
  const usernameInput = await page.$('input[placeholder="请输入用户名"]');
  const passwordInput = await page.$('input[type="password"]');

  if (usernameInput && passwordInput) {
    await usernameInput.fill(USERNAME);
    await passwordInput.fill(PASSWORD);
    const loginBtn = await page.$('button[type="submit"]') ||
                     await page.$('button:has-text("登录")') ||
                     await page.$('button:has-text("登 录")');
    if (loginBtn) await loginBtn.click();
    await page.waitForURL('**/index', { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    console.log(`登录成功，当前 URL: ${page.url()}`);
  }

  // === 导航到销售管理 ===
  console.log('\n=== 导航到销售管理 -> 销售线索管理 ===');
  await page.waitForTimeout(2000);

  // 查找并点击"销售管理"菜单
  const salesMenu = await page.$('text=销售管理');
  if (salesMenu) {
    await salesMenu.click();
    await page.waitForTimeout(1500);
    console.log('已点击"销售管理"菜单');

    // 查找并点击"销售线索管理"子菜单
    const leadsMenu = await page.$('text=销售线索管理');
    if (leadsMenu) {
      await leadsMenu.click();
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(2000);
      console.log('已点击"销售线索管理"子菜单');
      console.log(`当前 URL: ${page.url()}`);
    } else {
      console.log('未找到"销售线索管理"子菜单');
      // 尝试获取销售管理下的所有子菜单
      const subMenus = await page.$$('.el-menu .el-sub-menu .el-menu-item');
      for (const item of subMenus) {
        const text = await item.innerText().catch(() => '');
        console.log(`  子菜单项: ${text.trim()}`);
      }
    }
  } else {
    console.log('未找到"销售管理"菜单，尝试直接导航...');
    // 尝试直接通过 URL 导航
    await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '06_leads_page.png'), fullPage: true });

  // === 分析销售线索列表页面 ===
  console.log('\n=== 分析销售线索列表页面 ===');

  // 获取页面上的表格头（表字段）
  const tableHeaders = await page.$$eval('th', (ths) =>
    ths.map(th => th.innerText.trim()).filter(t => t.length > 0)
  );
  console.log('表格列头:', JSON.stringify(tableHeaders, null, 2));

  // 获取搜索/过滤区域的所有标签和输入框
  const filterLabels = await page.$$eval('.el-form-item__label, label', (labels) =>
    labels.map(l => l.innerText.trim()).filter(t => t.length > 0)
  );
  console.log('筛选条件标签:', JSON.stringify(filterLabels, null, 2));

  // 获取按钮文本
  const buttons = await page.$$eval('button', (btns) =>
    btns.map(b => b.innerText.trim()).filter(t => t.length > 0)
  );
  console.log('页面按钮:', JSON.stringify(buttons, null, 2));

  // === 探测"新增线索"表单 ===
  console.log('\n=== 探测"新增线索"表单 ===');

  // 查找并点击"新增"或"新增线索"按钮
  const addBtnSelectors = [
    'button:has-text("新增线索")',
    'button:has-text("新增")',
    'button:has-text("添加")',
    'button:has-text("新建")',
    'button:has-text("创建线索")'
  ];

  let addBtn = null;
  for (const sel of addBtnSelectors) {
    addBtn = await page.$(sel);
    if (addBtn) {
      console.log(`找到按钮: ${sel}`);
      break;
    }
  }

  if (addBtn) {
    // 清除之前的请求记录，只捕获新增表单相关的
    const preFormRequestCount = allRequests.length;

    await addBtn.click();
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

    await page.screenshot({ path: path.join(OUTPUT_DIR, '07_add_lead_form.png'), fullPage: true });
    console.log(`点击新增按钮后 URL: ${page.url()}`);

    // 分析弹窗/表单中的所有字段
    // 检查是否有 Dialog 弹窗
    const dialog = await page.$('.el-dialog, .el-drawer, [class*="dialog"], [class*="drawer"]');
    if (dialog) {
      console.log('\n检测到弹窗/抽屉表单');

      // 获取弹窗标题
      const dialogTitle = await dialog.$eval('.el-dialog__title, .el-drawer__title, [class*="title"]', el => el.innerText.trim()).catch(() => '未知');
      console.log(`弹窗标题: ${dialogTitle}`);

      // 获取弹窗中所有的表单标签
      const formLabels = await dialog.$$eval('.el-form-item__label, label', (labels) =>
        labels.map(l => ({
          text: l.innerText.trim(),
          required: l.classList.contains('is-required') || l.closest('.el-form-item')?.classList.contains('is-required') || false
        }))
      );
      console.log('\n表单字段:');
      formLabels.forEach(l => console.log(`  ${l.required ? '[必填]' : '[选填]'} ${l.text}`));

      // 获取所有输入框的详细信息
      const inputs = await dialog.$$('input, textarea, select');
      console.log('\n输入控件详情:');
      for (const input of inputs) {
        const type = await input.getAttribute('type') || 'text';
        const name = await input.getAttribute('name') || '';
        const placeholder = await input.getAttribute('placeholder') || '';
        const value = await input.getAttribute('value') || '';
        const className = await input.getAttribute('class') || '';
        console.log(`  type=${type}, name=${name}, placeholder="${placeholder}", value="${value}"`);
      }

      // 获取所有下拉选择框（el-select）
      const selects = await dialog.$$('.el-select');
      console.log(`\n下拉选择框数量: ${selects.length}`);
      for (let i = 0; i < selects.length; i++) {
        const selectPlaceholder = await selects[i].$eval('input', el => el.getAttribute('placeholder') || '').catch(() => '');
        console.log(`  选择框 ${i+1}: placeholder="${selectPlaceholder}"`);

        // 尝试点击选择框获取选项
        try {
          await selects[i].click();
          await page.waitForTimeout(500);
          const options = await page.$$eval('.el-select-dropdown__item, .el-scrollbar .el-select-dropdown__item', (items) =>
            items.map(item => ({
              text: item.innerText.trim(),
              value: item.getAttribute('data-value') || item.getAttribute('value') || ''
            }))
          );
          if (options.length > 0) {
            console.log(`    选项: ${JSON.stringify(options.slice(0, 20))}`);
          }
          // 点击空白处关闭下拉
          await page.click('body', { position: { x: 10, y: 10 } });
          await page.waitForTimeout(300);
        } catch (e) {
          console.log(`    无法获取选项: ${e.message}`);
        }
      }

      // 获取弹窗完整 HTML 用于深入分析
      const dialogHtml = await dialog.innerHTML();
      fs.writeFileSync(path.join(NETWORK_LOG_DIR, 'add_lead_dialog.html'), dialogHtml);
      console.log('\n已保存新增线索弹窗 HTML');

    } else {
      console.log('未检测到弹窗，可能是跳转到了新页面');

      // 分析当前页面上所有表单字段
      const allFormItems = await page.$$eval('.el-form-item', (items) =>
        items.map(item => {
          const label = item.querySelector('.el-form-item__label');
          const input = item.querySelector('input, textarea, select, .el-select, .el-radio-group, .el-checkbox-group');
          return {
            label: label ? label.innerText.trim() : '',
            required: item.classList.contains('is-required'),
            inputType: input ? input.tagName.toLowerCase() : 'unknown',
            placeholder: input ? (input.getAttribute('placeholder') || '') : '',
          };
        })
      );
      console.log('\n页面表单字段:');
      allFormItems.forEach(item => {
        console.log(`  ${item.required ? '[必填]' : '[选填]'} ${item.label} (${item.inputType}, placeholder="${item.placeholder}")`);
      });

      // 保存页面 HTML
      const pageHtml = await page.content();
      fs.writeFileSync(path.join(NETWORK_LOG_DIR, 'add_lead_page.html'), pageHtml);
    }

    // 记录新增表单触发的 API 请求
    const newFormRequests = allRequests.slice(preFormRequestCount);
    console.log(`\n新增表单触发的 API 请求 (${newFormRequests.length} 个):`);
    newFormRequests.forEach((req, i) => {
      console.log(`  [${i+1}] ${req.method} ${req.url}`);
      if (req.postData) console.log(`       PostData: ${req.postData.substring(0, 500)}`);
    });
  } else {
    console.log('未找到"新增线索"按钮');
  }

  // === 保存所有网络日志 ===
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '02_leads_requests.json'),
    JSON.stringify(allRequests, null, 2)
  );
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '02_leads_responses.json'),
    JSON.stringify(apiResponses, null, 2)
  );

  console.log(`\n=== 共捕获 ${allRequests.length} 个 API 请求 ===`);

  // 打印所有 API 请求摘要
  const apiOnlyRequests = allRequests.filter(r => r.url.startsWith(API_BASE) && !r.url.includes('iconify'));
  console.log(`\nAPI 请求摘要 (${apiOnlyRequests.length} 个):`);
  apiOnlyRequests.forEach((req, i) => {
    console.log(`  [${i+1}] ${req.method} ${req.url.replace(API_BASE, '')}`);
  });

  await browser.close();
  console.log('\n=== 探测完成 ===');
}

main().catch(console.error);

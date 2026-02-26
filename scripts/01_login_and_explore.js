/**
 * 阶段一探测脚本 - Step 1: 登录系统并探索导航结构
 *
 * 目标：
 * 1. 登录 https://ems.beloveddrama.com
 * 2. 捕获登录过程中的所有网络请求
 * 3. 探索主页面的导航结构（侧边栏菜单）
 * 4. 截图记录系统界面
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUTPUT_DIR = path.join(__dirname, '..', 'output', 'screenshots');
const NETWORK_LOG_DIR = path.join(__dirname, '..', 'output', 'network_logs');

// 确保输出目录存在
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(NETWORK_LOG_DIR, { recursive: true });

const TARGET_URL = 'https://ems.beloveddrama.com';
const USERNAME = '13603079156';
const PASSWORD = 'abc123';

async function main() {
  const allRequests = [];

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox']
  });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    locale: 'zh-CN'
  });

  const page = await context.newPage();

  // 拦截所有网络请求
  page.on('request', (request) => {
    const url = request.url();
    // 只记录 API 请求，过滤掉静态资源
    if (url.includes('/api/') || url.includes('/v1/') || url.includes('/v2/') ||
        request.resourceType() === 'xhr' || request.resourceType() === 'fetch') {
      allRequests.push({
        timestamp: new Date().toISOString(),
        method: request.method(),
        url: url,
        resourceType: request.resourceType(),
        postData: request.postData() || null,
        headers: request.headers()
      });
    }
  });

  page.on('response', async (response) => {
    const url = response.url();
    if (url.includes('/api/') || url.includes('/v1/') || url.includes('/v2/') ||
        response.request().resourceType() === 'xhr' || response.request().resourceType() === 'fetch') {
      try {
        const body = await response.text();
        const matchingReq = allRequests.find(r => r.url === url && !r.responseBody);
        if (matchingReq) {
          matchingReq.responseStatus = response.status();
          matchingReq.responseBody = body.substring(0, 5000); // 限制大小
        }
      } catch (e) {
        // 忽略无法读取的响应体
      }
    }
  });

  console.log('=== 步骤 1: 访问系统首页 ===');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.screenshot({ path: path.join(OUTPUT_DIR, '01_landing_page.png'), fullPage: true });
  console.log(`当前 URL: ${page.url()}`);
  console.log(`页面标题: ${await page.title()}`);

  // 等待页面加载并分析登录表单
  console.log('\n=== 步骤 2: 分析登录表单 ===');

  // 尝试查找登录相关的输入框
  const inputs = await page.$$('input');
  console.log(`发现 ${inputs.length} 个输入框`);
  for (const input of inputs) {
    const type = await input.getAttribute('type');
    const name = await input.getAttribute('name');
    const placeholder = await input.getAttribute('placeholder');
    const id = await input.getAttribute('id');
    console.log(`  输入框: type=${type}, name=${name}, placeholder=${placeholder}, id=${id}`);
  }

  // 截取登录页
  await page.screenshot({ path: path.join(OUTPUT_DIR, '02_login_form.png'), fullPage: true });

  console.log('\n=== 步骤 3: 执行登录 ===');

  // 查找并填写用户名和密码
  // 先尝试常见的选择器模式
  const usernameSelectors = [
    'input[name="username"]', 'input[name="account"]', 'input[name="phone"]',
    'input[name="mobile"]', 'input[name="loginName"]', 'input[type="text"]',
    'input[placeholder*="账号"]', 'input[placeholder*="手机"]', 'input[placeholder*="用户名"]'
  ];

  const passwordSelectors = [
    'input[name="password"]', 'input[type="password"]',
    'input[placeholder*="密码"]'
  ];

  let usernameInput = null;
  let passwordInput = null;

  for (const sel of usernameSelectors) {
    usernameInput = await page.$(sel);
    if (usernameInput) {
      console.log(`找到用户名输入框: ${sel}`);
      break;
    }
  }

  for (const sel of passwordSelectors) {
    passwordInput = await page.$(sel);
    if (passwordInput) {
      console.log(`找到密码输入框: ${sel}`);
      break;
    }
  }

  if (usernameInput && passwordInput) {
    await usernameInput.fill(USERNAME);
    await passwordInput.fill(PASSWORD);
    await page.screenshot({ path: path.join(OUTPUT_DIR, '03_credentials_filled.png'), fullPage: true });

    // 查找并点击登录按钮
    const loginButton = await page.$('button[type="submit"]') ||
                        await page.$('button:has-text("登录")') ||
                        await page.$('button:has-text("登 录")') ||
                        await page.$('.login-btn') ||
                        await page.$('button:has-text("Login")');

    if (loginButton) {
      console.log('找到登录按钮，执行点击...');
      await loginButton.click();

      // 等待页面跳转或响应
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(3000);

      console.log(`登录后 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '04_after_login.png'), fullPage: true });
    } else {
      console.log('未找到登录按钮，尝试回车提交...');
      await passwordInput.press('Enter');
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(3000);
      console.log(`登录后 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '04_after_login.png'), fullPage: true });
    }
  } else {
    console.log('未找到标准登录表单，尝试分析页面结构...');
    const html = await page.content();
    fs.writeFileSync(path.join(NETWORK_LOG_DIR, 'login_page_html.html'), html);
    console.log('已保存登录页 HTML 到 login_page_html.html');
  }

  console.log('\n=== 步骤 4: 探索导航结构 ===');

  // 等待主页面完全加载
  await page.waitForTimeout(2000);

  // 获取页面完整 HTML 用于结构分析
  const pageHtml = await page.content();
  fs.writeFileSync(path.join(NETWORK_LOG_DIR, 'main_page_html.html'), pageHtml);

  // 尝试提取侧边栏/导航菜单
  const menuSelectors = [
    '.sidebar', '.side-menu', '.nav-menu', '.menu', '.ant-menu',
    '.el-menu', '.ivu-menu', '[class*="menu"]', '[class*="sidebar"]',
    '[class*="nav"]', 'nav', 'aside'
  ];

  for (const sel of menuSelectors) {
    const menuEl = await page.$(sel);
    if (menuEl) {
      const text = await menuEl.innerText().catch(() => '');
      if (text.trim().length > 0) {
        console.log(`\n导航菜单 (${sel}):`);
        console.log(text.substring(0, 2000));
      }
    }
  }

  // 截取主页面全貌
  await page.screenshot({ path: path.join(OUTPUT_DIR, '05_main_page.png'), fullPage: true });

  // 保存所有捕获的网络请求
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '01_login_requests.json'),
    JSON.stringify(allRequests, null, 2)
  );
  console.log(`\n=== 共捕获 ${allRequests.length} 个 API 请求 ===`);

  // 打印关键请求摘要
  allRequests.forEach((req, i) => {
    console.log(`  [${i+1}] ${req.method} ${req.url} -> ${req.responseStatus || 'pending'}`);
  });

  await browser.close();
  console.log('\n=== 探测完成 ===');
}

main().catch(console.error);

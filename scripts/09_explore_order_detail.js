/**
 * Phase 1 任务 4.2 - Step 2: 深入探测订单详情、报名办理、支付渠道
 *
 * 目标：
 * 1. 查看订单详情页面的完整数据结构
 * 2. 探测"报名办理"流程的表单和 API
 * 3. 探测课程列表（SPU/SKU 模型）
 * 4. 分析支付订单详情
 * 5. 探测订单状态流转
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
          body: body.substring(0, 200000)
        });
      } catch (e) {}
    }
  });

  await login(page);

  // ============================
  // PART 1: 订单详情页
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 1: 订单详情页面');
  console.log('='.repeat(60));

  // 进入订单列表
  await page.goto(`${TARGET_URL}/trade/order`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 点击第一个"详情"按钮
  const preDetailCount = apiLogs.length;
  try {
    const detailBtn = await page.$('button:has-text("详情")');
    if (detailBtn) {
      await detailBtn.click();
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`当前 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '09_01_order_detail.png'), fullPage: true });

      // 获取详情页的所有文本内容
      const detailContent = await page.evaluate(() => {
        const labels = document.querySelectorAll('.el-descriptions__label, .el-descriptions-item__label');
        const values = document.querySelectorAll('.el-descriptions__content, .el-descriptions-item__content');
        const items = [];
        labels.forEach((label, i) => {
          items.push({
            label: label.innerText.trim(),
            value: values[i]?.innerText.trim() || ''
          });
        });
        return items;
      });
      console.log('订单详情字段:');
      detailContent.forEach(item => console.log(`  ${item.label}: ${item.value.substring(0, 80)}`));
    }
  } catch (e) {
    console.log(`获取订单详情失败: ${e.message}`);
  }

  // 保存详情页触发的 API
  const detailApis = apiLogs.slice(preDetailCount);
  console.log(`\n详情页触发 ${detailApis.length} 个 API:`);
  detailApis.forEach(api => {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    // 保存订单详情 API 响应
    if (api.url.includes('trade/order/get')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('09_order_detail.json', data.data);
        }
      } catch (e) {}
    }
  });

  // ============================
  // PART 2: 报名办理页面
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 2: 报名办理页面');
  console.log('='.repeat(60));

  const preEnrollCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/marketing/enroll`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  let enrollUrl = page.url();
  console.log(`报名办理 URL: ${enrollUrl}`);

  // 如果直接 URL 不行，尝试通过菜单
  if (enrollUrl.includes('index') || enrollUrl.includes('404')) {
    // 尝试其他可能的 URL
    const enrollUrls = [
      '/marketing/enroll', '/student/enroll', '/trade/enroll',
      '/student/register', '/marketing/register'
    ];
    for (const url of enrollUrls) {
      await page.goto(`${TARGET_URL}${url}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(2000);
      if (!page.url().includes('index') && !page.url().includes('404') && !page.url().includes('login')) {
        console.log(`找到报名办理页面: ${page.url()}`);
        break;
      }
    }
  }

  await page.screenshot({ path: path.join(OUTPUT_DIR, '09_02_enroll_page.png'), fullPage: true });

  // 获取报名办理页面结构
  const enrollHeaders = await page.$$eval('th', ths =>
    ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
  );
  console.log('报名办理表格列头:', [...new Set(enrollHeaders)].join(', '));

  const enrollLabels = await page.$$eval('.el-form-item__label', els =>
    els.map(e => e.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
  );
  console.log('报名办理表单字段:', [...new Set(enrollLabels)].join(', '));

  const enrollApis = apiLogs.slice(preEnrollCount);
  console.log(`\n报名办理触发 ${enrollApis.length} 个 API:`);
  enrollApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 120)}`));

  // ============================
  // PART 3: 课程列表（SPU/SKU 模型）
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 3: 课程列表（SPU/SKU）');
  console.log('='.repeat(60));

  const preProductCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/product/spu`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);
  console.log(`课程列表 URL: ${page.url()}`);

  await page.screenshot({ path: path.join(OUTPUT_DIR, '09_03_product_list.png'), fullPage: true });

  const productHeaders = await page.$$eval('th', ths =>
    ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
  );
  console.log('课程列表表格列头:', [...new Set(productHeaders)].join(', '));

  const productApis = apiLogs.slice(preProductCount);
  console.log(`\n课程列表触发 ${productApis.length} 个 API:`);
  for (const api of productApis) {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    // 保存课程列表数据
    if (api.url.includes('product/spu/page') || api.url.includes('product/spu/list')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data?.list?.length > 0) {
          console.log(`  课程总数: ${data.data.total}`);
          saveJson('09_product_spu_sample.json', data.data.list.slice(0, 3));
        }
      } catch (e) {}
    }
    // 保存课程分类数据
    if (api.url.includes('product/category')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('09_product_category.json', data.data);
        }
      } catch (e) {}
    }
  }

  // ============================
  // PART 4: 支付订单详情
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 4: 支付订单详情');
  console.log('='.repeat(60));

  const prePayCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/pay/order`, { waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // 点击第一个详情按钮
  try {
    const payDetailBtn = await page.$('button:has-text("详情")');
    if (payDetailBtn) {
      await payDetailBtn.click();
      await page.waitForTimeout(3000);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

      await page.screenshot({ path: path.join(OUTPUT_DIR, '09_04_pay_detail.png'), fullPage: true });

      // 获取支付详情内容
      const payContent = await page.evaluate(() => {
        const labels = document.querySelectorAll('.el-descriptions__label, .el-descriptions-item__label');
        const values = document.querySelectorAll('.el-descriptions__content, .el-descriptions-item__content');
        const items = [];
        labels.forEach((label, i) => {
          items.push({
            label: label.innerText.trim(),
            value: values[i]?.innerText.trim() || ''
          });
        });
        return items;
      });
      console.log('支付详情字段:');
      payContent.forEach(item => console.log(`  ${item.label}: ${item.value.substring(0, 80)}`));
    }
  } catch (e) {
    console.log(`获取支付详情失败: ${e.message}`);
  }

  // 保存支付 API
  const payApis = apiLogs.slice(prePayCount);
  console.log(`\n支付详情触发 ${payApis.length} 个 API:`);
  for (const api of payApis) {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    if (api.url.includes('pay/order/get')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          saveJson('09_pay_order_detail.json', data.data);
        }
      } catch (e) {}
    }
  }

  // ============================
  // PART 5: 直接请求关键 API 获取更多数据
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 5: 直接请求关键 API');
  console.log('='.repeat(60));

  // 获取当前的 auth token
  const cookies = await context.cookies();
  const authToken = await page.evaluate(() => {
    return localStorage.getItem('ACCESS_TOKEN') || sessionStorage.getItem('ACCESS_TOKEN') || '';
  });
  console.log(`Auth Token: ${authToken ? authToken.substring(0, 30) + '...' : '未找到'}`);

  // 通过 page.evaluate 直接调 API
  const apiCalls = [
    { name: '支付应用列表', url: '/admin-api/pay/app/list' },
    { name: '支付渠道列表', url: '/admin-api/pay/channel/list?appId=7' },
    { name: '课程分类列表', url: '/admin-api/product/category/list' },
    { name: '课程SPU列表(前3)', url: '/admin-api/product/spu/page?pageNo=1&pageSize=3' },
    { name: '订单统计', url: '/admin-api/trade/order/summary' },
  ];

  for (const call of apiCalls) {
    try {
      const resp = await page.evaluate(async (apiUrl) => {
        const token = localStorage.getItem('ACCESS_TOKEN') || '';
        const res = await fetch(`https://api.beloveddrama.com${apiUrl}`, {
          headers: {
            'Authorization': `Bearer ${token}`,
            'tenant-id': '1'
          }
        });
        return await res.text();
      }, call.url);

      try {
        const data = JSON.parse(resp);
        if (data.code === 0 && data.data) {
          const sanitizedName = call.name.replace(/[/&\s()（）]/g, '_');
          saveJson(`09_api_${sanitizedName}.json`, data.data);
          console.log(`\n${call.name}: 成功`);
          if (Array.isArray(data.data)) {
            console.log(`  返回 ${data.data.length} 条数据`);
          } else if (data.data.list) {
            console.log(`  返回 ${data.data.list.length}/${data.data.total} 条数据`);
          }
        } else {
          console.log(`\n${call.name}: code=${data.code}, msg=${data.msg}`);
        }
      } catch (e) {
        console.log(`\n${call.name}: 解析失败`);
      }
    } catch (e) {
      console.log(`\n${call.name}: 请求失败 - ${e.message}`);
    }
  }

  // ============================
  // PART 6: 探测"成交标签&词条"页面（与成交状态相关）
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 6: 成交标签&词条');
  console.log('='.repeat(60));

  const preAchievementCount = apiLogs.length;

  // 尝试通过菜单导航
  try {
    const salesMenu = await page.$('text=销售管理');
    if (salesMenu) {
      await salesMenu.click();
      await page.waitForTimeout(1500);
    }

    const achievementMenu = await page.$('text=成交标签&词条');
    if (achievementMenu) {
      await achievementMenu.click();
      await page.waitForTimeout(3000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`成交标签页面 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '09_06_achievement_tags.png'), fullPage: true });

      const tagHeaders = await page.$$eval('th', ths =>
        ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log('成交标签表格列头:', [...new Set(tagHeaders)].join(', '));
    }
  } catch (e) {
    console.log(`成交标签导航失败: ${e.message}`);
  }

  const achievementApis = apiLogs.slice(preAchievementCount);
  console.log(`\n成交标签触发 ${achievementApis.length} 个 API:`);
  achievementApis.forEach(api => {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    if (api.url.includes('achievement') || api.url.includes('tag') || api.url.includes('word')) {
      try {
        const data = JSON.parse(api.body);
        if (data.data) {
          const keyword = api.url.split('/').filter(s => s && !s.includes('?'))[2] || 'unknown';
          saveJson(`09_achievement_${keyword}.json`, data.data);
        }
      } catch (e) {}
    }
  });

  // ============================
  // PART 7: 探测订单相关的更多页面
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('PART 7: 其他订单相关页面');
  console.log('='.repeat(60));

  // 学生合同页面
  const contractUrls = ['/student/contract', '/trade/contract', '/marketing/contract'];
  for (const url of contractUrls) {
    const preCount = apiLogs.length;
    await page.goto(`${TARGET_URL}${url}`, { waitUntil: 'networkidle', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    if (!page.url().includes('index') && !page.url().includes('404') && !page.url().includes('login')) {
      console.log(`\n找到合同页面: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '09_07_contract.png'), fullPage: true });

      const contractHeaders = await page.$$eval('th', ths =>
        ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log('合同表格列头:', [...new Set(contractHeaders)].join(', '));

      const contractApis = apiLogs.slice(preCount);
      console.log(`触发 ${contractApis.length} 个 API:`);
      contractApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 120)}`));
      break;
    }
  }

  // 报读列表页面
  const preReadingCount = apiLogs.length;
  try {
    const studentMenu = await page.$('text=学生管理');
    if (studentMenu) {
      await studentMenu.click();
      await page.waitForTimeout(1500);
    }
    const readingMenu = await page.$('text=报读列表');
    if (readingMenu) {
      await readingMenu.click();
      await page.waitForTimeout(3000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      console.log(`\n报读列表 URL: ${page.url()}`);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '09_07_reading_list.png'), fullPage: true });

      const readingHeaders = await page.$$eval('th', ths =>
        ths.map(th => th.innerText.trim()).filter(t => t.length > 0 && t.length < 30)
      );
      console.log('报读列表表格列头:', [...new Set(readingHeaders)].join(', '));
    }
  } catch (e) {
    console.log(`报读列表导航失败: ${e.message}`);
  }

  const readingApis = apiLogs.slice(preReadingCount);
  console.log(`报读列表触发 ${readingApis.length} 个 API:`);
  readingApis.forEach(api => {
    console.log(`  ${api.method} ${api.url.substring(0, 120)}`);
    try {
      const data = JSON.parse(api.body);
      if (data.data?.list?.length > 0) {
        const keyword = api.url.split('?')[0].split('/').pop();
        saveJson(`09_sample_${keyword}.json`, data.data.list.slice(0, 2));
      }
    } catch (e) {}
  });

  // ============================
  // 保存全部 API 摘要
  // ============================
  console.log('\n' + '='.repeat(60));
  console.log('全部 API 摘要');
  console.log('='.repeat(60));

  saveJson('09_all_api_summary.json', apiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status,
    bodyLength: a.body?.length || 0, postData: a.postData
  })));

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);

  await browser.close();
}

main().catch(console.error);

/**
 * 合同模块深度探测 v3
 * 已确认：
 * - API: /trade/order-agreement/page
 * - 菜单: 学生合同 → /student/agreement
 * - 合同列表表头: 合同内容 | 合同编号 | 合同名称 | 合同状态 | 创建时间 | 备注 | 操作
 * - 操作按钮: 查看、下载、弃用
 * - formData 是 JSON 字符串存储的合同表单数据
 *
 * 本次目标：
 * 1. 获取斗门校区的合同列表完整数据
 * 2. 获取单个合同详情（formData完整解析）
 * 3. 点击"查看"按钮查看合同渲染页面
 * 4. 探测合同生成/签署的 API
 * 5. 探测二维码相关功能
 */

import { chromium, Page } from 'playwright';
import * as fs from 'fs';

const BASE_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com/admin-api';

let authToken: string | null = null;
const capturedApis: { method: string; path: string; body?: any; postData?: string | null }[] = [];

async function setup(page: Page) {
  page.on('request', (req) => {
    const h = req.headers()['authorization'];
    if (h?.startsWith('Bearer ') && !authToken) authToken = h.replace('Bearer ', '');
  });
  page.on('response', async (resp) => {
    if (!resp.url().includes('/admin-api/')) return;
    const path = resp.url().replace(API_BASE, '');
    try {
      const text = await resp.text();
      capturedApis.push({
        method: resp.request().method(),
        path,
        body: JSON.parse(text.substring(0, 200000)),
        postData: resp.request().postData(),
      });
    } catch {
      capturedApis.push({ method: resp.request().method(), path });
    }
  });
}

async function login(page: Page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(2000);
  await page.locator('input[placeholder="请输入用户名"]').fill('13603079156');
  await page.locator('input[placeholder="请输入密码"]').fill('abc123');
  await page.locator('button:has-text("登录")').click();
  await page.waitForTimeout(8000);
  console.log(`✅ 登录, Token: ${authToken?.substring(0, 20)}...`);
}

async function api(page: Page, path: string): Promise<any> {
  return page.evaluate(async ({ url, token }) => {
    const resp = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}`, 'tenant-id': '1' }
    });
    const text = await resp.text();
    try { return JSON.parse(text.substring(0, 500000)); }
    catch { return { code: -1, msg: text.substring(0, 500) }; }
  }, { url: `${API_BASE}${path}`, token: authToken! });
}

async function main() {
  console.log('🚀 合同模块深度探测 v3\n');

  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await setup(page);
  await login(page);

  // ===== 1. 获取斗门校区合同列表 =====
  console.log('\n=== 1. 斗门校区合同列表 ===');

  // deptId=113 是斗门井岸校区
  const agreementPage = await api(page, '/trade/order-agreement/page?pageNo=1&pageSize=10&deptId=113&paid=true');
  if (agreementPage?.code === 0) {
    const data = agreementPage.data;
    console.log(`  总数: ${data.total}`);
    console.log(`  列表字段: ${data.list?.length > 0 ? Object.keys(data.list[0]).join(', ') : '空'}`);

    // 打印前3个合同的概要
    for (const ag of (data.list || []).slice(0, 3)) {
      console.log(`\n  📋 合同 #${ag.agreementNo}:`);
      for (const [k, v] of Object.entries(ag)) {
        if (k === 'formData') {
          // 解析 formData
          try {
            const fd = typeof v === 'string' ? JSON.parse(v as string) : v;
            console.log(`    formData 字段: ${Object.keys(fd).join(', ')}`);
            console.log(`    formData 完整数据: ${JSON.stringify(fd, null, 2).substring(0, 5000)}`);
          } catch {
            console.log(`    formData (原始): ${String(v).substring(0, 500)}`);
          }
        } else {
          console.log(`    ${k}: ${JSON.stringify(v)}`);
        }
      }
    }
  } else {
    console.log(`  ❌ 获取合同列表失败: ${agreementPage?.code}:${agreementPage?.msg}`);
  }

  // ===== 2. 探测更多合同 API =====
  console.log('\n=== 2. 合同相关 API 探测 ===');
  const morePaths = [
    '/trade/order-agreement/get?id=1',
    '/trade/order-agreement/list',
    '/trade/order-agreement/config',
    '/trade/order-agreement/template/list',
    '/trade/order-agreement/status-count',
    // 用第一个合同的 orderId
    ...(agreementPage?.data?.list?.length > 0 ? [
      `/trade/order-agreement/get?orderId=${agreementPage.data.list[0].orderId}`,
      `/trade/order-agreement/list?orderId=${agreementPage.data.list[0].orderId}`,
      `/trade/order-agreement/page?pageNo=1&pageSize=10&orderId=${agreementPage.data.list[0].orderId}`,
      `/trade/order-agreement/get?agreementNo=${agreementPage.data.list[0].agreementNo}`,
    ] : []),
    // 签署相关
    '/trade/order-agreement/sign',
    '/trade/order-agreement/qrcode',
    // 模板
    '/trade/agreement-template/list',
    '/trade/agreement-template/page?pageNo=1&pageSize=10',
  ];

  for (const p of morePaths) {
    const r = await api(page, p);
    if (r?.code === 0) {
      console.log(`  ✅ ${p}`);
      console.log(`    → ${JSON.stringify(r.data).substring(0, 500)}`);
    } else {
      console.log(`  ❌ ${p} → ${r?.code}:${r?.msg?.substring(0, 100)}`);
    }
  }

  // ===== 3. 获取不同状态的合同 =====
  console.log('\n=== 3. 不同状态的合同 ===');
  for (const status of [0, 1, 2, 3, 4, 5]) {
    const r = await api(page, `/trade/order-agreement/page?pageNo=1&pageSize=3&deptId=113&status=${status}`);
    if (r?.code === 0 && r.data?.total > 0) {
      console.log(`  状态 ${status}: ${r.data.total} 条`);
      for (const ag of r.data.list.slice(0, 1)) {
        console.log(`    ${ag.agreementNo} - ${ag.name} - status:${ag.status}`);
      }
    }
  }

  // 不带 deptId 也试试
  const allAgreements = await api(page, '/trade/order-agreement/page?pageNo=1&pageSize=5');
  if (allAgreements?.code === 0) {
    console.log(`\n  全部校区合同数: ${allAgreements.data.total}`);

    // 收集所有不同的 status 值
    const statuses = new Set<number>();
    for (const ag of allAgreements.data.list) {
      statuses.add(ag.status);
    }
    console.log(`  本页 status 值: ${[...statuses].join(', ')}`);
  }

  // ===== 4. UI: 点击"查看"按钮 =====
  console.log('\n=== 4. UI: 查看合同详情 ===');

  // 导航到合同页面
  await page.goto(`${BASE_URL}/student/agreement`, { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(5000);

  // 选择斗门校区
  const firstSelect = page.locator('.el-select').first();
  if (await firstSelect.isVisible({ timeout: 3000 }).catch(() => false)) {
    await firstSelect.click();
    await page.waitForTimeout(1000);

    const options = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.el-select-dropdown__item')).map(o => o.textContent?.trim() || '')
    );
    console.log(`  校区选项: ${options.join(', ')}`);

    const douMen = page.locator('.el-select-dropdown__item:has-text("斗门井岸")').first();
    if (await douMen.isVisible({ timeout: 2000 }).catch(() => false)) {
      await douMen.click();
      await page.waitForTimeout(500);
    } else {
      await page.keyboard.press('Escape');
    }
  }

  // 搜索
  const searchBtn = page.locator('button:has-text("搜索")').first();
  if (await searchBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await searchBtn.click();
    await page.waitForTimeout(5000);
  }

  await page.screenshot({ path: '/tmp/contract_v3_01_list.png', fullPage: true });

  // 点击"查看"按钮
  const viewBtn = page.locator('.el-table__body-wrapper .el-link:has-text("查看")').first();
  if (await viewBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    console.log('  点击"查看"...');
    const beforeClick = capturedApis.length;
    await viewBtn.click();
    await page.waitForTimeout(5000);

    const viewApis = capturedApis.slice(beforeClick);
    console.log(`  触发 API (${viewApis.length}):`);
    for (const a of viewApis) {
      console.log(`    ${a.method} ${a.path}`);
      if (a.body?.code === 0) {
        console.log(`      数据: ${JSON.stringify(a.body.data).substring(0, 1000)}`);
      }
    }

    await page.screenshot({ path: '/tmp/contract_v3_02_view.png', fullPage: true });

    // 检查是否打开了新页面/对话框
    const pages = page.context().pages();
    console.log(`  页面数: ${pages.length}`);
    if (pages.length > 1) {
      const newPage = pages[pages.length - 1];
      await newPage.waitForLoadState('networkidle').catch(() => {});
      console.log(`  新页面 URL: ${newPage.url()}`);
      await newPage.screenshot({ path: '/tmp/contract_v3_03_new_page.png', fullPage: true });

      // 新页面内容
      const newContent = await newPage.evaluate(() => document.body.innerText.substring(0, 3000));
      console.log(`  新页面内容: ${newContent.substring(0, 1000)}`);

      // 查找图片/二维码
      const imgs = await newPage.evaluate(() =>
        Array.from(document.querySelectorAll('img')).map(img => ({
          src: img.src.substring(0, 200),
          alt: img.alt,
          w: img.clientWidth,
          h: img.clientHeight,
        }))
      );
      console.log(`  新页面图片: ${JSON.stringify(imgs)}`);

      await newPage.close();
    }

    // 检查对话框
    const dialog = page.locator('.el-dialog').first();
    if (await dialog.isVisible({ timeout: 2000 }).catch(() => false)) {
      const dialogContent = await dialog.innerText();
      console.log(`  对话框内容: ${dialogContent.substring(0, 2000)}`);

      // 查找图片
      const dialogImgs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.el-dialog img')).map(img => ({
          src: img.src.substring(0, 300),
          alt: img.alt,
        }))
      );
      console.log(`  对话框图片: ${JSON.stringify(dialogImgs)}`);

      await page.keyboard.press('Escape');
      await page.waitForTimeout(1000);
    }

    // 检查抽屉
    const drawer = page.locator('.el-drawer').first();
    if (await drawer.isVisible({ timeout: 2000 }).catch(() => false)) {
      const drawerContent = await drawer.innerText();
      console.log(`  抽屉内容: ${drawerContent.substring(0, 2000)}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1000);
    }
  }

  // ===== 5. 点击"下载" =====
  console.log('\n=== 5. 下载按钮 ===');
  const downloadBtn = page.locator('.el-table__body-wrapper .el-link:has-text("下载")').first();
  if (await downloadBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    console.log('  点击"下载"...');
    const beforeDown = capturedApis.length;

    // 监听下载事件
    const downloadPromise = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
    await downloadBtn.click();
    await page.waitForTimeout(5000);

    const download = await downloadPromise;
    if (download) {
      console.log(`  ✅ 下载文件: ${download.suggestedFilename()}`);
      console.log(`  下载 URL: ${download.url()}`);
    }

    const downApis = capturedApis.slice(beforeDown);
    for (const a of downApis) {
      console.log(`  API: ${a.method} ${a.path}`);
    }
  }

  // ===== 6. 获取第一个合同的完整 formData =====
  console.log('\n=== 6. 完整 formData 解析 ===');
  if (agreementPage?.data?.list?.length > 0) {
    const firstAg = agreementPage.data.list[0];
    try {
      const formData = typeof firstAg.formData === 'string' ? JSON.parse(firstAg.formData) : firstAg.formData;
      console.log('  📋 formData 完整字段解析:');
      for (const [k, v] of Object.entries(formData)) {
        const type = Array.isArray(v) ? `array[${v.length}]` : typeof v;
        const val = typeof v === 'object' ? JSON.stringify(v).substring(0, 200) : String(v).substring(0, 200);
        console.log(`    ${k} (${type}): ${val}`);
      }
    } catch (e) {
      console.log(`  ❌ formData 解析失败: ${e}`);
    }
  }

  // ===== 7. 尝试查看订单与合同的关系 =====
  console.log('\n=== 7. 订单→合同关系 ===');
  if (agreementPage?.data?.list?.length > 0) {
    const orderIds = [...new Set(agreementPage.data.list.map((a: any) => a.orderId))];
    console.log(`  合同关联的 orderIds: ${orderIds.join(', ')}`);

    // 检查同一个订单有多少个合同
    for (const orderId of orderIds.slice(0, 3)) {
      const r = await api(page, `/trade/order-agreement/page?pageNo=1&pageSize=50&orderId=${orderId}`);
      if (r?.code === 0) {
        console.log(`  订单 #${orderId}: ${r.data.total} 个合同`);
        for (const ag of (r.data.list || []).slice(0, 5)) {
          console.log(`    ${ag.agreementNo} - ${ag.name} - status:${ag.status}`);
        }
      }
    }
  }

  // ===== 8. 尝试获取不同页的合同，看全部字段 =====
  console.log('\n=== 8. 更多合同样本 ===');
  const page2 = await api(page, '/trade/order-agreement/page?pageNo=2&pageSize=5&deptId=113');
  if (page2?.code === 0 && page2.data?.list?.length > 0) {
    for (const ag of page2.data.list.slice(0, 2)) {
      const fd = typeof ag.formData === 'string' ? JSON.parse(ag.formData) : ag.formData;
      console.log(`\n  合同 ${ag.agreementNo}:`);
      console.log(`    status: ${ag.status}, name: ${ag.name}`);
      // 检查 signatureUrl 等签名相关字段
      if (fd.signatureUrl) console.log(`    signatureUrl: ${fd.signatureUrl}`);
      if (fd.signature) console.log(`    signature: ${String(fd.signature).substring(0, 200)}`);
      if (fd.signDate) console.log(`    signDate: ${fd.signDate}`);
      if (fd.qrcode) console.log(`    qrcode: ${fd.qrcode}`);
      if (fd.qr_code) console.log(`    qr_code: ${fd.qr_code}`);
      if (fd.qrcodeUrl) console.log(`    qrcodeUrl: ${fd.qrcodeUrl}`);
    }
  }

  // ===== 9. 寻找已签署的合同 =====
  console.log('\n=== 9. 已签署的合同 ===');
  // status=2 可能是已签署
  for (const s of [2, 3, 4]) {
    const r = await api(page, `/trade/order-agreement/page?pageNo=1&pageSize=5&status=${s}`);
    if (r?.code === 0 && r.data?.total > 0) {
      console.log(`  状态 ${s}: ${r.data.total} 条`);
      const firstAg = r.data.list[0];
      const fd = typeof firstAg.formData === 'string' ? JSON.parse(firstAg.formData) : firstAg.formData;
      console.log(`    ${firstAg.agreementNo} - ${firstAg.name}`);
      // 找签名相关
      const signFields = Object.entries(fd).filter(([k]) =>
        k.toLowerCase().includes('sign') || k.toLowerCase().includes('qr') || k.toLowerCase().includes('url')
      );
      for (const [k, v] of signFields) {
        console.log(`    ${k}: ${String(v).substring(0, 300)}`);
      }
    }
  }

  // ===== 10. 寻找合同创建/生成的 API =====
  console.log('\n=== 10. 合同创建 API ===');
  const createPaths = [
    '/trade/order-agreement/create',
    '/trade/order-agreement/generate',
    '/trade/order-agreement/batch-create',
    '/trade/order-agreement/auto-create',
  ];
  for (const p of createPaths) {
    const r = await api(page, p);
    // 如果返回 405 说明这是 POST 端点
    console.log(`  ${p} → ${r?.code}:${r?.msg?.substring(0, 100)}`);
  }

  // ===== 汇总 =====
  console.log('\n\n========================================');
  console.log('=== 完整汇总 ===');
  console.log('========================================');

  // 保存完整结果
  const results = {
    agreementApi: '/trade/order-agreement/page',
    sampleData: agreementPage?.data?.list?.slice(0, 3)?.map((ag: any) => {
      const fd = typeof ag.formData === 'string' ? JSON.parse(ag.formData) : ag.formData;
      return { ...ag, formData: fd };
    }),
    capturedApis: capturedApis.map(a => ({
      method: a.method,
      path: a.path.split('?')[0],
      status: a.body?.code,
    })),
  };

  fs.writeFileSync('/tmp/contract_v3_results.json', JSON.stringify(results, null, 2));
  console.log('\n📁 保存至 /tmp/contract_v3_results.json');

  await browser.close();
}

main().catch(console.error);

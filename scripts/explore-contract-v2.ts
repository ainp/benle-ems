/**
 * 深度探测合同模块 v2
 * 已知：菜单名"学生合同"，路由 /student/agreement，组件 StudentAgreement
 * API 路径猜测应该是 /student/agreement/*
 */

import { chromium, Page } from 'playwright';
import * as fs from 'fs';

const BASE_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com/admin-api';

let authToken: string | null = null;
const capturedApis: { method: string; path: string; body?: any }[] = [];

async function setup(page: Page) {
  page.on('request', (req) => {
    const h = req.headers()['authorization'];
    if (h?.startsWith('Bearer ') && !authToken) {
      authToken = h.replace('Bearer ', '');
    }
  });

  page.on('response', async (resp) => {
    const url = resp.url();
    if (!url.includes('/admin-api/')) return;
    const path = url.replace(API_BASE, '');
    try {
      const text = await resp.text();
      capturedApis.push({ method: resp.request().method(), path, body: JSON.parse(text.substring(0, 100000)) });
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
  console.log(`✅ 登录成功, Token: ${authToken?.substring(0, 20)}...`);
}

async function api(page: Page, path: string, method = 'GET', body?: any): Promise<any> {
  return page.evaluate(async ({ url, token, method, body }) => {
    const opts: any = {
      method,
      headers: { 'Authorization': `Bearer ${token}`, 'tenant-id': '1', 'Content-Type': 'application/json' }
    };
    if (body) opts.body = JSON.stringify(body);
    const resp = await fetch(url, opts);
    const text = await resp.text();
    try { return JSON.parse(text.substring(0, 200000)); }
    catch { return { code: -1, msg: text.substring(0, 500) }; }
  }, { url: `${API_BASE}${path}`, token: authToken!, method, body });
}

async function main() {
  console.log('🚀 合同模块深度探测 v2\n');

  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await setup(page);
  await login(page);

  // ===== 1. 探测 agreement API =====
  console.log('\n=== 1. Agreement API 探测 ===');
  const agreementPaths = [
    '/student/agreement/page?pageNo=1&pageSize=10',
    '/student/agreement/page?pageNo=1&pageSize=10&deptId=113',
    '/student/agreement/list',
    '/student/agreement/get?id=1',
    '/student/agreement/config',
    '/student/agreement-template/list',
    '/student/agreement-template/page?pageNo=1&pageSize=10',
    '/student/agreement/create',
    '/student/agreement/generate',
    // trade 版本
    '/trade/agreement/page?pageNo=1&pageSize=10',
    '/trade/agreement/get?id=1',
    // ems
    '/ems/agreement/page?pageNo=1&pageSize=10',
  ];

  const validApis: { path: string; data: any }[] = [];

  for (const p of agreementPaths) {
    const r = await api(page, p);
    if (r?.code === 0) {
      console.log(`  ✅ ${p}`);
      console.log(`    → ${JSON.stringify(r.data).substring(0, 500)}`);
      validApis.push({ path: p, data: r.data });
    } else {
      console.log(`  ❌ ${p} → ${r?.code}:${r?.msg?.substring(0, 100)}`);
    }
  }

  // ===== 2. 如果 agreement 也找不到，搜索更广 =====
  if (validApis.length === 0) {
    console.log('\n  合同 API 未找到，尝试更多路径...');
    const morePaths = [
      '/student/student-agreement/page?pageNo=1&pageSize=10',
      '/student/student-agreement/page?pageNo=1&pageSize=10&deptId=113',
      '/education/agreement/page?pageNo=1&pageSize=10',
      '/crm/agreement/page?pageNo=1&pageSize=10',
      '/student/enrollment-agreement/page?pageNo=1&pageSize=10',
      '/ems/student-agreement/page?pageNo=1&pageSize=10',
      // form-data 相关
      '/student/form-data/page?pageNo=1&pageSize=10',
      '/student/form-data/page?pageNo=1&pageSize=10&deptId=113',
      '/student/form/page?pageNo=1&pageSize=10',
      // 签署相关
      '/student/sign-record/page?pageNo=1&pageSize=10',
      '/student/enrollment/page?pageNo=1&pageSize=10',
      '/student/enrollment/page?pageNo=1&pageSize=10&deptId=113',
    ];

    for (const p of morePaths) {
      const r = await api(page, p);
      if (r?.code === 0) {
        console.log(`  ✅ ${p}`);
        console.log(`    → ${JSON.stringify(r.data).substring(0, 500)}`);
        validApis.push({ path: p, data: r.data });
      } else {
        console.log(`  ❌ ${p} → ${r?.code}:${r?.msg?.substring(0, 100)}`);
      }
    }
  }

  // ===== 3. 通过 UI 导航到学生合同页面 =====
  console.log('\n=== 3. UI 导航到学生合同 ===');

  // 导航到首页
  await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(3000);

  // 点击"学生管理"展开子菜单
  const studentMenu = page.locator('.el-sub-menu__title:has-text("学生管理")').first();
  if (await studentMenu.isVisible({ timeout: 3000 }).catch(() => false)) {
    await studentMenu.click();
    await page.waitForTimeout(1000);
    console.log('  展开"学生管理"菜单');

    // 获取子菜单项
    await page.waitForTimeout(1000);
    const subItems = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.el-menu-item'))
        .filter(el => (el as HTMLElement).offsetParent !== null)
        .map(el => el.textContent?.trim() || '')
    );
    console.log(`  子菜单: ${subItems.join(', ')}`);

    // 找到"学生合同"
    const contractItem = page.locator('.el-menu-item:has-text("学生合同")').first();
    if (await contractItem.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log('  ✅ 找到"学生合同"菜单项');

      // 清空之前捕获的 API
      const beforeLen = capturedApis.length;

      await contractItem.click();
      await page.waitForTimeout(8000);

      // 捕获页面导航触发的 API
      const newApis = capturedApis.slice(beforeLen);
      console.log(`  页面加载触发的 API (${newApis.length}):`);
      for (const a of newApis) {
        console.log(`    ${a.method} ${a.path.split('?')[0]} → code:${a.body?.code}`);
        if (a.body?.code === 0 && a.body?.data) {
          console.log(`      数据: ${JSON.stringify(a.body.data).substring(0, 500)}`);
        }
      }

      await page.screenshot({ path: '/tmp/contract_v2_01_agreement_page.png', fullPage: true });

      const currentUrl = page.url();
      console.log(`  当前 URL: ${currentUrl}`);

      // 获取页面结构
      const headers = await page.evaluate(() =>
        Array.from(document.querySelectorAll('th')).map(th => th.textContent?.trim() || '').filter(h => h)
      );
      console.log(`  表头: ${headers.join(' | ')}`);

      // 页面文字
      const bodyText = await page.evaluate(() => document.body.innerText.substring(0, 3000));
      console.log(`  页面内容: ${bodyText.substring(0, 1000)}`);

      // 选择校区
      const selects = page.locator('.el-select');
      const selectCount = await selects.count();
      console.log(`  下拉框数: ${selectCount}`);
      for (let i = 0; i < Math.min(selectCount, 8); i++) {
        const ph = await selects.nth(i).locator('input').first().getAttribute('placeholder').catch(() => '');
        console.log(`    下拉框${i}: "${ph}"`);
      }

      // 选择斗门校区
      for (let i = 0; i < Math.min(selectCount, 8); i++) {
        const ph = await selects.nth(i).locator('input').first().getAttribute('placeholder').catch(() => '');
        if (ph?.includes('校区') || ph?.includes('部门') || ph?.includes('门店') || ph?.includes('选择')) {
          await selects.nth(i).click();
          await page.waitForTimeout(1000);

          const options = await page.evaluate(() =>
            Array.from(document.querySelectorAll('.el-select-dropdown__item')).map(o => o.textContent?.trim() || '')
          );
          console.log(`  校区选项: ${options.join(', ')}`);

          const opt = page.locator('.el-select-dropdown__item:has-text("斗门")').first();
          if (await opt.isVisible({ timeout: 2000 }).catch(() => false)) {
            await opt.click();
            await page.waitForTimeout(500);
          }
          await page.keyboard.press('Escape');
          await page.waitForTimeout(500);
          break;
        }
      }

      // 搜索
      const searchBtn = page.locator('button:has-text("搜索"), button:has-text("查询")').first();
      if (await searchBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        const beforeSearch = capturedApis.length;
        await searchBtn.click();
        await page.waitForTimeout(5000);

        const searchApis = capturedApis.slice(beforeSearch);
        console.log(`\n  搜索触发的 API (${searchApis.length}):`);
        for (const a of searchApis) {
          console.log(`    ${a.method} ${a.path}`);
          if (a.body?.code === 0 && a.body?.data) {
            console.log(`      数据: ${JSON.stringify(a.body.data).substring(0, 1000)}`);
          }
        }
      }

      await page.screenshot({ path: '/tmp/contract_v2_02_searched.png', fullPage: true });

      // 重新获取表头
      const headers2 = await page.evaluate(() =>
        Array.from(document.querySelectorAll('th')).map(th => th.textContent?.trim() || '').filter(h => h)
      );
      console.log(`\n  搜索后表头: ${headers2.join(' | ')}`);

      // 获取第一行数据
      const rows = await page.evaluate(() => {
        const trs = document.querySelectorAll('.el-table__body-wrapper tr');
        return Array.from(trs).slice(0, 3).map(tr => {
          const cells = tr.querySelectorAll('td');
          return Array.from(cells).map(cell => cell.textContent?.trim() || '');
        });
      });

      if (rows.length > 0) {
        for (let i = 0; i < rows.length; i++) {
          console.log(`  行${i}: ${rows[i].join(' | ')}`);
        }
      }

      // 获取操作按钮
      const rowBtns = await page.evaluate(() =>
        [...new Set(Array.from(document.querySelectorAll('.el-table__body-wrapper .el-link, .el-table__body-wrapper button, .el-table__body-wrapper .el-button'))
          .map(e => e.textContent?.trim() || '').filter(t => t))]
      );
      console.log(`  操作按钮: ${rowBtns.join(', ')}`);

      // 点击详情/查看
      const viewLink = page.locator('.el-table__body-wrapper .el-link').filter({ hasText: /详情|查看|编辑|预览|二维码|QR/ }).first();
      if (await viewLink.isVisible({ timeout: 3000 }).catch(() => false)) {
        const linkText = await viewLink.textContent();
        console.log(`\n  点击: ${linkText?.trim()}`);

        const beforeClick = capturedApis.length;
        await viewLink.click();
        await page.waitForTimeout(5000);

        const clickApis = capturedApis.slice(beforeClick);
        console.log(`  点击触发的 API (${clickApis.length}):`);
        for (const a of clickApis) {
          console.log(`    ${a.method} ${a.path}`);
          if (a.body?.code === 0 && a.body?.data) {
            console.log(`      数据: ${JSON.stringify(a.body.data).substring(0, 3000)}`);
          }
        }

        await page.screenshot({ path: '/tmp/contract_v2_03_detail.png', fullPage: true });

        // 对话框/抽屉内容
        const dialog = page.locator('.el-dialog, .el-drawer').first();
        if (await dialog.isVisible({ timeout: 2000 }).catch(() => false)) {
          const dialogContent = await dialog.innerText();
          console.log(`  对话框内容: ${dialogContent.substring(0, 2000)}`);

          // 查找二维码
          const qrElements = await page.evaluate(() => {
            const imgs = Array.from(document.querySelectorAll('.el-dialog img, .el-drawer img, .el-dialog canvas, .el-drawer canvas'));
            return imgs.map(el => ({
              tag: el.tagName,
              src: (el as HTMLImageElement).src?.substring(0, 300) || '',
              width: el.clientWidth,
              height: el.clientHeight,
            }));
          });
          if (qrElements.length > 0) {
            console.log(`  二维码/图片元素: ${JSON.stringify(qrElements)}`);
          }
        }

        await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      }

      // 尝试点击其他操作按钮
      for (const btnText of rowBtns) {
        if (btnText.includes('生成') || btnText.includes('合同') || btnText.includes('二维码') || btnText.includes('签') || btnText.includes('预览') || btnText.includes('QR')) {
          const btn = page.locator(`.el-table__body-wrapper .el-link:has-text("${btnText}"), .el-table__body-wrapper button:has-text("${btnText}")`).first();
          if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
            console.log(`\n  点击操作按钮: ${btnText}`);
            const beforeBtn = capturedApis.length;
            await btn.click();
            await page.waitForTimeout(5000);

            const btnApis = capturedApis.slice(beforeBtn);
            console.log(`  触发 API (${btnApis.length}):`);
            for (const a of btnApis) {
              console.log(`    ${a.method} ${a.path}`);
              if (a.body?.code === 0 && a.body?.data) {
                console.log(`      数据: ${JSON.stringify(a.body.data).substring(0, 2000)}`);
              }
            }

            await page.screenshot({ path: `/tmp/contract_v2_btn_${btnText}.png`, fullPage: true });
            await page.keyboard.press('Escape');
            await page.waitForTimeout(1000);
          }
        }
      }

    } else {
      console.log('  ❌ 未找到"学生合同"菜单项');

      // 试试展开其他菜单
      const allSubMenus = page.locator('.el-sub-menu__title');
      const count = await allSubMenus.count();
      for (let i = 0; i < count; i++) {
        const text = await allSubMenus.nth(i).textContent();
        if (text?.includes('订单') || text?.includes('学生')) {
          await allSubMenus.nth(i).click();
          await page.waitForTimeout(1000);
        }
      }

      const allItems = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.el-menu-item'))
          .filter(el => (el as HTMLElement).offsetParent !== null)
          .map(el => el.textContent?.trim() || '')
      );
      console.log(`  所有可见菜单: ${allItems.join(', ')}`);
    }
  } else {
    console.log('  ❌ 未找到"学生管理"菜单');
  }

  // ===== 4. 通过订单详情找合同 =====
  console.log('\n=== 4. 订单详情中的合同信息 ===');

  // 获取已支付订单
  const ordersResult = await api(page, '/trade/order/page?pageNo=1&pageSize=20&deptId=113&payStatus=true');
  const orders = ordersResult?.data?.list || [];
  console.log(`  已支付订单数: ${ordersResult?.data?.total}`);

  // 获取订单详情，检查 formData/contract
  for (const o of orders.slice(0, 5)) {
    const detail = await api(page, `/trade/order/get-detail?id=${o.id}`);
    if (detail?.code === 0) {
      const d = detail.data;
      // 打印所有字段和值类型
      const fieldTypes: Record<string, string> = {};
      for (const [k, v] of Object.entries(d)) {
        fieldTypes[k] = `${typeof v}${Array.isArray(v) ? `[${v.length}]` : ''}${v === null ? '(null)' : ''}`;
      }

      // 特别关注 formData 和合同字段
      const hasFormData = 'formData' in d;
      const hasContract = Object.keys(d).some(k => k.toLowerCase().includes('contract') || k.toLowerCase().includes('agreement'));

      console.log(`  订单 #${o.id} (status:${o.status}): formData=${hasFormData}, contract=${hasContract}`);
      if (hasFormData) {
        console.log(`    formData: ${JSON.stringify(d.formData).substring(0, 2000)}`);
      }
    }
  }

  // ===== 5. 尝试 get 带 orderId 参数 =====
  console.log('\n=== 5. 按 orderId 查询合同 ===');
  if (orders.length > 0) {
    const testOrderId = orders[0].id;
    const contractByOrderPaths = [
      `/student/agreement/get-by-order?orderId=${testOrderId}`,
      `/student/agreement/list?orderId=${testOrderId}`,
      `/student/agreement/page?pageNo=1&pageSize=10&orderId=${testOrderId}`,
      `/student/agreement/get?orderId=${testOrderId}`,
      `/trade/agreement/get-by-order?orderId=${testOrderId}`,
    ];

    for (const p of contractByOrderPaths) {
      const r = await api(page, p);
      if (r?.code === 0) {
        console.log(`  ✅ ${p}`);
        console.log(`    → ${JSON.stringify(r.data).substring(0, 1000)}`);
      } else {
        console.log(`  ❌ ${p} → ${r?.code}:${r?.msg?.substring(0, 100)}`);
      }
    }
  }

  // ===== 汇总 =====
  console.log('\n\n========================================');
  console.log('=== 所有捕获的 API ===');
  console.log('========================================');
  const uniquePaths = [...new Set(capturedApis.map(a => `${a.method} ${a.path.split('?')[0]}`))].sort();
  for (const p of uniquePaths) console.log(`  ${p}`);

  // 保存
  const results = {
    validApis,
    capturedApis: capturedApis.filter(a =>
      a.path.toLowerCase().includes('agreement') ||
      a.path.toLowerCase().includes('contract') ||
      a.path.toLowerCase().includes('form')
    ),
    allApiPaths: uniquePaths,
  };
  fs.writeFileSync('/tmp/contract_v2_results.json', JSON.stringify(results, null, 2));
  console.log('\n📁 结果保存至 /tmp/contract_v2_results.json');

  await browser.close();
}

main().catch(console.error);

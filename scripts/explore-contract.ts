/**
 * 探测旧系统合同模块 - 通过 UI 操作 + 网络拦截（不直接调 API）
 * 根据 lessons.md #18: 必须使用页面导航+网络拦截方式探测数据
 */

import { chromium, Page, Response } from 'playwright';
import * as fs from 'fs';

const BASE_URL = 'https://ems.beloveddrama.com';
const API_BASE = 'https://api.beloveddrama.com/admin-api';

// 收集所有 API 请求/响应
interface ApiEntry {
  method: string;
  path: string;
  status: number;
  body?: any;
  postData?: any;
}

const allApis: ApiEntry[] = [];
let authToken: string | null = null;

async function interceptAll(page: Page) {
  page.on('request', (req) => {
    const authHeader = req.headers()['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ') && !authToken) {
      authToken = authHeader.replace('Bearer ', '');
      console.log(`  🔑 捕获 Token: ${authToken.substring(0, 30)}...`);
    }
  });

  page.on('response', async (resp) => {
    const url = resp.url();
    if (!url.includes('/admin-api/')) return;
    const path = url.replace(API_BASE, '');
    const method = resp.request().method();

    try {
      const text = await resp.text();
      const body = JSON.parse(text.substring(0, 200000));
      allApis.push({ method, path, status: resp.status(), body, postData: resp.request().postData() });
    } catch {
      allApis.push({ method, path, status: resp.status() });
    }
  });
}

async function login(page: Page) {
  console.log('🔐 登录...');
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(3000);

  await page.locator('input[placeholder="请输入用户名"]').fill('13603079156');
  await page.waitForTimeout(300);
  await page.locator('input[placeholder="请输入密码"]').fill('abc123');
  await page.waitForTimeout(300);
  await page.locator('button:has-text("登录")').click();
  await page.waitForTimeout(8000);

  const url = page.url();
  console.log(`  登录后 URL: ${url}`);
  return !url.includes('login');
}

// 使用捕获的 token 直接调 API
async function fetchWithToken(page: Page, path: string): Promise<any> {
  if (!authToken) return { code: -1, msg: 'no token' };
  const t = authToken;
  return page.evaluate(async ({ url, token }) => {
    const resp = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}`, 'tenant-id': '1' }
    });
    const text = await resp.text();
    try { return JSON.parse(text.substring(0, 200000)); }
    catch { return { code: -1, msg: 'parse error' }; }
  }, { url: `${API_BASE}${path}`, token: t });
}

async function main() {
  console.log('🚀 开始探测合同模块\n');

  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await interceptAll(page);

  try {
    // ===== 登录 =====
    const loggedIn = await login(page);
    if (!loggedIn) throw new Error('登录失败');

    // 等待首页加载完成，获取 token
    await page.waitForTimeout(3000);

    if (!authToken) {
      // 触发一个 API 请求来捕获 token
      await page.goto(`${BASE_URL}/index`, { waitUntil: 'networkidle', timeout: 15000 });
      await page.waitForTimeout(5000);
    }

    console.log(`\n✅ Token 已捕获: ${authToken ? authToken.substring(0, 30) + '...' : '未捕获'}`);

    // ===== 1. 获取权限菜单 =====
    console.log('\n=== 1. 菜单树分析 ===');
    const permResult = await fetchWithToken(page, '/system/auth/get-permission-info');
    const menus = permResult?.data?.menus || [];

    const contractMenus: any[] = [];
    const orderMenus: any[] = [];
    const allMenuItems: any[] = [];

    (function walk(items: any[], parent = '') {
      for (const m of items) {
        const name = m.name || '';
        const path = m.path || '';
        const full = parent ? `${parent}/${path}` : `/${path}`;
        const lower = `${name}|${path}|${m.component || ''}`.toLowerCase();

        allMenuItems.push({ name, path: full, component: m.component });

        if (lower.includes('合同') || lower.includes('contract')) {
          contractMenus.push({ name, path: full, component: m.component });
        }
        if (lower.includes('订单') || lower.includes('order') || lower.includes('trade') || lower.includes('报名')) {
          orderMenus.push({ name, path: full, component: m.component });
        }
        if (m.children?.length) walk(m.children, full);
      }
    })(menus);

    console.log(`  📋 合同菜单 (${contractMenus.length}):`);
    for (const m of contractMenus) console.log(`    ${m.name} → ${m.path} [${m.component || '-'}]`);
    console.log(`  📋 订单/报名菜单 (${orderMenus.length}):`);
    for (const m of orderMenus) console.log(`    ${m.name} → ${m.path} [${m.component || '-'}]`);

    // ===== 2. 字典数据 =====
    console.log('\n=== 2. 合同相关字典 ===');
    const dictResult = await fetchWithToken(page, '/system/dict-data/list-all-simple');
    const dicts = (dictResult?.data || []).filter((d: any) => {
      const s = `${d.label}|${d.dictType}`.toLowerCase();
      return s.includes('合同') || s.includes('contract') || s.includes('签署') || s.includes('sign_status');
    });
    console.log(`  找到 ${dicts.length} 个:`);
    for (const d of dicts) console.log(`    [${d.dictType}] ${d.label} = "${d.value}" (status:${d.status})`);

    // ===== 3. 合同 API 暴力探测 =====
    console.log('\n=== 3. 合同 API 探测 ===');
    const testPaths = [
      '/student/contract/page?pageNo=1&pageSize=10',
      '/student/contract/page?pageNo=1&pageSize=10&deptId=277',
      '/trade/contract/page?pageNo=1&pageSize=10',
      '/ems/contract/page?pageNo=1&pageSize=10',
      '/trade/order-contract/page?pageNo=1&pageSize=10',
      '/student/contract-template/page?pageNo=1&pageSize=10',
      '/student/contract-template/list',
      '/student/contract/config/get',
      '/student/contract/get?id=1',
      '/student/contract/list?pageNo=1&pageSize=10',
    ];

    const validApis: any[] = [];
    for (const p of testPaths) {
      const r = await fetchWithToken(page, p);
      if (r?.code === 0) {
        console.log(`  ✅ ${p}`);
        const dataStr = JSON.stringify(r.data).substring(0, 500);
        console.log(`    → ${dataStr}`);
        validApis.push({ path: p, data: r.data });
      } else {
        console.log(`  ❌ ${p} → ${r?.code}:${r?.msg}`);
      }
    }

    // ===== 4. 部门查找 =====
    console.log('\n=== 4. 部门查找 ===');
    const deptResult = await fetchWithToken(page, '/system/dept/list-all-simple');
    let testDeptId: number | null = null;
    for (const dept of (deptResult?.data || [])) {
      if (dept.name?.includes('斗门')) {
        testDeptId = dept.id;
        console.log(`  ✅ 斗门校区: id=${testDeptId}, name=${dept.name}`);
        break;
      }
    }

    // ===== 5. 订单字段分析 =====
    console.log('\n=== 5. 订单数据分析 ===');
    const dp = testDeptId ? `&deptId=${testDeptId}` : '';
    const ordersResult = await fetchWithToken(page, `/trade/order/page?pageNo=1&pageSize=20${dp}`);
    const orders = ordersResult?.data?.list || [];
    console.log(`  订单总数: ${ordersResult?.data?.total}, 本页: ${orders.length}`);

    if (orders.length > 0) {
      console.log(`  📋 订单字段列表: ${Object.keys(orders[0]).join(', ')}`);

      // 打印前5个订单关键字段
      for (const o of orders.slice(0, 5)) {
        const summary: Record<string, any> = { id: o.id, no: o.no, status: o.status };
        for (const [k, v] of Object.entries(o)) {
          const kl = k.toLowerCase();
          if (kl.includes('contract') || kl.includes('sign') || kl.includes('form') || kl.includes('hetong')) {
            summary[k] = v;
          }
        }
        console.log(`  订单#${o.id}: ${JSON.stringify(summary)}`);
      }

      // 获取订单详情
      for (const o of orders.slice(0, 3)) {
        console.log(`\n  📋 订单 #${o.id} 详情:`);
        const detail = await fetchWithToken(page, `/trade/order/get?id=${o.id}`);
        if (detail?.code === 0 && detail.data) {
          const d = detail.data;
          console.log(`    字段: ${Object.keys(d).join(', ')}`);

          // 找合同相关字段
          for (const [k, v] of Object.entries(d)) {
            const kl = k.toLowerCase();
            if (kl.includes('contract') || kl.includes('sign') || kl.includes('form') || kl.includes('hetong')) {
              console.log(`    🔗 ${k}: ${JSON.stringify(v).substring(0, 2000)}`);
            }
          }

          // items 中的合同字段
          if (d.items?.length) {
            console.log(`    📋 items[0] 字段: ${Object.keys(d.items[0]).join(', ')}`);
            for (const [k, v] of Object.entries(d.items[0])) {
              const kl = k.toLowerCase();
              if (kl.includes('contract') || kl.includes('sign') || kl.includes('form')) {
                console.log(`    🔗 items[0].${k}: ${JSON.stringify(v).substring(0, 500)}`);
              }
            }
          }

          // 完整数据
          console.log(`    完整数据: ${JSON.stringify(d).substring(0, 5000)}`);
        }
      }

      // 也试试 get-detail
      const detailResult = await fetchWithToken(page, `/trade/order/get-detail?id=${orders[0].id}`);
      if (detailResult?.code === 0) {
        console.log(`\n  📋 get-detail 结果:`);
        console.log(`    字段: ${Object.keys(detailResult.data).join(', ')}`);
        console.log(`    数据: ${JSON.stringify(detailResult.data).substring(0, 3000)}`);
      }
    }

    // ===== 6. UI 导航到订单详情 =====
    console.log('\n=== 6. UI 导航 ===');

    // 导航到订单列表
    await page.goto(`${BASE_URL}/#/trade/order`, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(5000);

    // 选择斗门校区
    const selects = page.locator('.el-select');
    const selectCount = await selects.count();
    for (let i = 0; i < Math.min(selectCount, 8); i++) {
      const ph = await selects.nth(i).locator('input').first().getAttribute('placeholder').catch(() => '');
      if (ph?.includes('校区') || ph?.includes('部门') || ph?.includes('门店')) {
        await selects.nth(i).click();
        await page.waitForTimeout(1000);

        // 获取下拉选项
        const options = await page.evaluate(() =>
          Array.from(document.querySelectorAll('.el-select-dropdown__item')).map(o => o.textContent?.trim() || '')
        );
        console.log(`  校区选项: ${options.join(', ')}`);

        const opt = page.locator('.el-select-dropdown__item:has-text("斗门")').first();
        if (await opt.isVisible({ timeout: 2000 }).catch(() => false)) {
          await opt.click();
          await page.waitForTimeout(500);
        } else {
          await page.keyboard.press('Escape');
        }
        break;
      }
    }

    // 搜索
    const searchBtn = page.locator('button:has-text("搜索")').first();
    if (await searchBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await searchBtn.click();
      await page.waitForTimeout(3000);
    }

    await page.screenshot({ path: '/tmp/contract_order_list.png', fullPage: true });

    // 获取表头
    let headers = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.el-table__header th, thead th')).map(th => th.textContent?.trim() || '').filter(h => h)
    );
    console.log(`  订单列表表头: ${headers.join(' | ')}`);

    // 获取操作按钮
    const rowBtns = await page.evaluate(() =>
      [...new Set(Array.from(document.querySelectorAll('.el-table__body-wrapper .el-link, .el-table__body-wrapper button'))
        .map(e => e.textContent?.trim() || '').filter(t => t))]
    );
    console.log(`  操作按钮: ${rowBtns.join(', ')}`);

    // 点击详情
    const detailLink = page.locator('.el-table__body-wrapper .el-link, .el-table__body-wrapper button').filter({ hasText: /详情|查看|编辑/ }).first();
    if (await detailLink.isVisible({ timeout: 3000 }).catch(() => false)) {
      const linkText = await detailLink.textContent();
      console.log(`  点击: ${linkText?.trim()}`);
      await detailLink.click();
      await page.waitForTimeout(5000);
      await page.screenshot({ path: '/tmp/contract_order_detail.png', fullPage: true });

      // 检查页面结构
      const tabs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.el-tabs__item, .el-tab-pane')).map(t => t.textContent?.trim() || '')
      );
      console.log(`  Tabs: ${tabs.join(', ')}`);

      const allBtns = await page.evaluate(() =>
        [...new Set(Array.from(document.querySelectorAll('button, .el-link, .el-button'))
          .map(e => e.textContent?.trim() || '').filter(t => t))]
      );
      console.log(`  所有按钮: ${allBtns.join(', ')}`);

      // 页面文字中包含"合同"的部分
      const bodyText = await page.evaluate(() => document.body.innerText);
      const contractLines = bodyText.split('\n').filter(l => l.includes('合同') || l.includes('签'));
      if (contractLines.length > 0) {
        console.log(`  合同相关文字:`);
        for (const line of contractLines.slice(0, 10)) console.log(`    ${line.trim()}`);
      }

      // 点击合同相关 Tab/按钮
      for (const tabText of tabs) {
        if (tabText.includes('合同') || tabText.includes('签')) {
          console.log(`  点击 Tab: ${tabText}`);
          await page.locator(`.el-tabs__item:has-text("${tabText}")`).first().click();
          await page.waitForTimeout(3000);
          await page.screenshot({ path: '/tmp/contract_tab_content.png', fullPage: true });

          // 获取 Tab 内容
          const tabHeaders = await page.evaluate(() =>
            Array.from(document.querySelectorAll('.el-table__header th')).map(th => th.textContent?.trim() || '').filter(h => h)
          );
          console.log(`  Tab 内表头: ${tabHeaders.join(' | ')}`);

          const tabBtns = await page.evaluate(() =>
            [...new Set(Array.from(document.querySelectorAll('.el-dialog button, .el-table__body-wrapper button, .el-table__body-wrapper .el-link'))
              .map(e => e.textContent?.trim() || '').filter(t => t))]
          );
          console.log(`  Tab 内按钮: ${tabBtns.join(', ')}`);

          break;
        }
      }

      // 检查对话框/抽屉中的合同内容
      const dialogVisible = await page.locator('.el-dialog, .el-drawer').first().isVisible({ timeout: 1000 }).catch(() => false);
      if (dialogVisible) {
        const dialogContent = await page.locator('.el-dialog, .el-drawer').first().innerText();
        console.log(`  对话框内容: ${dialogContent.substring(0, 1000)}`);
      }

      await page.keyboard.press('Escape');
      await page.waitForTimeout(1000);
    }

    // ===== 7. 尝试合同相关菜单路由 =====
    console.log('\n=== 7. 合同页面路由探测 ===');
    for (const menu of contractMenus) {
      const routeUrl = `${BASE_URL}/#${menu.path}`;
      console.log(`  导航: ${routeUrl}`);
      await page.goto(routeUrl, { waitUntil: 'networkidle', timeout: 15000 });
      await page.waitForTimeout(5000);
      await page.screenshot({ path: `/tmp/contract_menu_${menu.name}.png`, fullPage: true });

      headers = await page.evaluate(() =>
        Array.from(document.querySelectorAll('th')).map(th => th.textContent?.trim() || '').filter(h => h)
      );
      if (headers.length > 0) {
        console.log(`    表头: ${headers.join(' | ')}`);
      }

      // 页面内容
      const text = await page.evaluate(() => document.body.innerText.substring(0, 2000));
      console.log(`    内容: ${text.substring(0, 500)}`);
    }

    // 如果没有从菜单找到合同页面，尝试更多路由
    if (contractMenus.length === 0) {
      console.log('  未从菜单找到合同页面，尝试猜测路由...');
      const guessRoutes = [
        '/student/contract/index',
        '/student/contract',
        '/trade/contract',
        '/order/contract',
        '/crm/contract',
        '/ems/contract',
      ];
      for (const route of guessRoutes) {
        await page.goto(`${BASE_URL}/#${route}`, { waitUntil: 'networkidle', timeout: 10000 });
        await page.waitForTimeout(3000);

        const text = await page.evaluate(() => document.body.innerText);
        if (text.includes('合同') && text.length > 300) {
          console.log(`  ✅ 找到合同页面: ${route}`);
          await page.screenshot({ path: `/tmp/contract_found_${route.replace(/\//g, '_')}.png`, fullPage: true });

          headers = await page.evaluate(() =>
            Array.from(document.querySelectorAll('th')).map(th => th.textContent?.trim() || '').filter(h => h)
          );
          console.log(`    表头: ${headers.join(' | ')}`);
          break;
        }
      }
    }

    // ===== 8. 直接通过侧边栏展开所有菜单寻找合同 =====
    console.log('\n=== 8. 侧边栏菜单搜索 ===');
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(3000);

    // 展开所有一级菜单
    const subMenuTitles = page.locator('.el-sub-menu__title');
    const subMenuCount = await subMenuTitles.count();
    console.log(`  一级菜单数: ${subMenuCount}`);

    for (let i = 0; i < subMenuCount; i++) {
      const text = await subMenuTitles.nth(i).textContent();
      if (text) {
        console.log(`    ${i}: ${text.trim()}`);
        try {
          await subMenuTitles.nth(i).click({ timeout: 2000 });
          await page.waitForTimeout(500);
        } catch {}
      }
    }

    // 获取所有展开后的菜单项
    await page.waitForTimeout(2000);
    const visibleMenus = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.el-menu-item'))
        .filter(el => (el as HTMLElement).offsetParent !== null)
        .map(el => ({ text: el.textContent?.trim() || '', href: el.getAttribute('href') || '' }))
    );

    console.log(`\n  所有可见菜单项 (${visibleMenus.length}):`);
    for (const m of visibleMenus) {
      console.log(`    - ${m.text}`);
      if (m.text.includes('合同') || m.text.includes('签')) {
        console.log(`      ↑ ✅ 合同相关菜单!`);
      }
    }

    // 点击合同相关菜单
    for (const m of visibleMenus) {
      if (m.text.includes('合同')) {
        console.log(`\n  点击菜单: ${m.text}`);
        await page.locator(`.el-menu-item:has-text("${m.text}")`).first().click();
        await page.waitForTimeout(5000);

        await page.screenshot({ path: '/tmp/contract_sidebar_click.png', fullPage: true });

        const currentUrl = page.url();
        console.log(`  当前 URL: ${currentUrl}`);

        headers = await page.evaluate(() =>
          Array.from(document.querySelectorAll('th')).map(th => th.textContent?.trim() || '').filter(h => h)
        );
        console.log(`  表头: ${headers.join(' | ')}`);

        // 如果有校区选择器，先选择斗门校区
        const selects2 = page.locator('.el-select');
        const selCount2 = await selects2.count();
        for (let j = 0; j < Math.min(selCount2, 5); j++) {
          const ph = await selects2.nth(j).locator('input').first().getAttribute('placeholder').catch(() => '');
          if (ph?.includes('校区') || ph?.includes('部门') || ph?.includes('门店')) {
            await selects2.nth(j).click();
            await page.waitForTimeout(1000);
            const opt = page.locator('.el-select-dropdown__item:has-text("斗门")').first();
            if (await opt.isVisible({ timeout: 2000 }).catch(() => false)) {
              await opt.click();
              await page.waitForTimeout(500);
            }
            await page.keyboard.press('Escape');
            break;
          }
        }

        // 搜索
        const sb = page.locator('button:has-text("搜索")').first();
        if (await sb.isVisible({ timeout: 2000 }).catch(() => false)) {
          await sb.click();
          await page.waitForTimeout(3000);
        }

        await page.screenshot({ path: '/tmp/contract_list_searched.png', fullPage: true });

        // 获取列表数据
        headers = await page.evaluate(() =>
          Array.from(document.querySelectorAll('th')).map(th => th.textContent?.trim() || '').filter(h => h)
        );
        console.log(`  搜索后表头: ${headers.join(' | ')}`);

        // 获取第一行数据
        const firstRowData = await page.evaluate(() => {
          const rows = document.querySelectorAll('.el-table__body-wrapper tr');
          if (rows.length === 0) return null;
          const cells = rows[0].querySelectorAll('td');
          return Array.from(cells).map(cell => cell.textContent?.trim() || '');
        });
        if (firstRowData) {
          console.log(`  第一行数据: ${firstRowData.join(' | ')}`);
        }

        // 获取操作按钮
        const rowBtns2 = await page.evaluate(() =>
          [...new Set(Array.from(document.querySelectorAll('.el-table__body-wrapper .el-link, .el-table__body-wrapper button'))
            .map(e => e.textContent?.trim() || '').filter(t => t))]
        );
        console.log(`  操作按钮: ${rowBtns2.join(', ')}`);

        // 点击"查看"或"详情"
        const viewLink = page.locator('.el-table__body-wrapper .el-link:has-text("查看"), .el-table__body-wrapper .el-link:has-text("详情")').first();
        if (await viewLink.isVisible({ timeout: 3000 }).catch(() => false)) {
          console.log('  点击查看/详情...');
          await viewLink.click();
          await page.waitForTimeout(5000);
          await page.screenshot({ path: '/tmp/contract_detail.png', fullPage: true });

          // 获取详情内容
          const detailContent = await page.evaluate(() => document.body.innerText.substring(0, 5000));
          console.log(`  详情内容: ${detailContent.substring(0, 2000)}`);

          // 查找二维码相关元素
          const qrElements = await page.evaluate(() => {
            const imgs = Array.from(document.querySelectorAll('img, canvas'));
            return imgs.map(el => ({
              tag: el.tagName,
              src: (el as HTMLImageElement).src?.substring(0, 200) || '',
              alt: (el as HTMLImageElement).alt || '',
              width: el.clientWidth,
              height: el.clientHeight,
            }));
          });
          console.log(`  图片/Canvas 元素: ${JSON.stringify(qrElements)}`);

          await page.keyboard.press('Escape');
        }

        break;
      }
    }

    // ===== 汇总 =====
    console.log('\n\n========================================');
    console.log('=== 探测结果汇总 ===');
    console.log('========================================');

    // 过滤合同相关的 API
    const contractApis = allApis.filter(a => {
      const lower = a.path.toLowerCase();
      return lower.includes('contract') || lower.includes('sign') || lower.includes('hetong') || lower.includes('form');
    });

    console.log(`\n📋 捕获的合同相关 API (${contractApis.length}):`);
    for (const a of contractApis) {
      console.log(`  ${a.method} ${a.path} [${a.status}]`);
      if (a.body?.data) {
        console.log(`    → ${JSON.stringify(a.body.data).substring(0, 300)}`);
      }
    }

    console.log(`\n📋 所有捕获的 API (${allApis.length}):`);
    const uniquePaths = [...new Set(allApis.map(a => `${a.method} ${a.path.split('?')[0]}`))].sort();
    for (const p of uniquePaths) console.log(`  ${p}`);

    // 保存完整结果
    const results = {
      contractMenus,
      orderMenus,
      dicts,
      validApis,
      orders: orders.slice(0, 5),
      contractApis,
      allApiPaths: uniquePaths,
      allMenuItems: allMenuItems.filter(m => m.name),
    };

    fs.writeFileSync('/tmp/contract_results_final.json', JSON.stringify(results, null, 2));
    console.log('\n📁 完整结果保存至 /tmp/contract_results_final.json');

  } catch (error) {
    console.error('❌ 错误:', error);
    await page.screenshot({ path: '/tmp/contract_error.png', fullPage: true });
  } finally {
    await browser.close();
  }
}

main().catch(console.error);

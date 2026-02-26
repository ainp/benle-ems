/**
 * 补充探测：线索跟进--学生数据 模块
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
  console.log(`  [保存] ${filename}`);
}

function printStructure(obj, indent = '    ', depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return;
  Object.entries(obj).forEach(([key, val]) => {
    if (val === null || val === undefined) {
      console.log(`${indent}${key}: null`);
    } else if (Array.isArray(val)) {
      console.log(`${indent}${key}: Array[${val.length}]`);
      if (val.length > 0 && typeof val[0] === 'object') printStructure(val[0], indent + '  ', depth + 1);
    } else if (typeof val === 'object') {
      console.log(`${indent}${key}: {Object}`);
      printStructure(val, indent + '  ', depth + 1);
    } else {
      const v = String(val);
      console.log(`${indent}${key}: ${v.length > 80 ? v.substring(0, 80) + '...' : v} (${typeof val})`);
    }
  });
}

async function main() {
  const allApiLogs = [];
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha')) {
      try {
        const body = await response.text();
        allApiLogs.push({
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          postData: response.request().postData() || null,
          body
        });
      } catch (e) {}
    }
  });

  // 登录
  console.log('========== 登录 ==========');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(2000);
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")', { force: true });
  await page.waitForTimeout(5000);
  console.log('登录完成');

  // ========== 探测"线索跟进--学生数据" ==========
  console.log('\n========== 探测"线索跟进--学生数据" ==========');
  try {
    // 展开"线索跟进"菜单
    const subMenus = await page.$$('.el-sub-menu__title');
    for (const sm of subMenus) {
      const text = await sm.innerText().catch(() => '');
      if (text.includes('线索跟进')) {
        await sm.click({ force: true });
        await page.waitForTimeout(1000);
        console.log('已展开"线索跟进"菜单');
        break;
      }
    }

    const preCount = allApiLogs.length;
    // 点击"线索跟进--学生数据"
    const menuItems = await page.$$('.el-menu-item');
    for (const item of menuItems) {
      const text = await item.innerText().catch(() => '');
      if (text.includes('线索跟进') && text.includes('学生')) {
        const isVisible = await item.isVisible().catch(() => false);
        if (isVisible) {
          await item.click({ force: true });
          await page.waitForTimeout(3000);
          await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
          console.log(`点击 "${text.trim()}" 成功`);
          console.log(`当前URL: ${page.url()}`);
          break;
        }
      }
    }

    await page.screenshot({ path: path.join(OUTPUT_DIR, '07b_leads_follow_page.png') });

    const newApis = allApiLogs.slice(preCount);
    console.log(`\n触发 ${newApis.length} 个 API:`);
    newApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 150)}`));

    // 解析列表数据
    for (const api of newApis) {
      try {
        const data = JSON.parse(api.body);
        const listData = data?.data?.list || data?.data?.records || data?.data;
        if (Array.isArray(listData) && listData.length > 0) {
          console.log(`\n[列表API] ${api.method} ${api.url}`);
          console.log(`总记录数: ${data?.data?.total || listData.length}`);
          console.log(`第一条数据字段结构:`);
          printStructure(listData[0]);
          saveJson('07b_leads_follow_sample.json', listData.slice(0, 3));
        }
      } catch (e) {}
    }

    // 页面表格结构
    const tableInfo = await page.evaluate(() => {
      const headers = Array.from(document.querySelectorAll('.el-table__header th .cell'))
        .map(el => el.innerText?.trim()).filter(Boolean);
      const tabs = Array.from(document.querySelectorAll('.el-tabs__item'))
        .map(el => el.innerText?.trim()).filter(Boolean);
      const rows = document.querySelectorAll('.el-table__body .el-table__row');
      const firstRow = rows[0];
      let actionBtns = [];
      if (firstRow) {
        actionBtns = Array.from(firstRow.querySelectorAll('button'))
          .map(el => el.innerText?.trim()).filter(Boolean);
      }
      const formLabels = Array.from(document.querySelectorAll('.el-form-item__label'))
        .map(el => el.innerText?.trim()).filter(Boolean);
      return { headers, tabs, rowCount: rows.length, actionBtns, formLabels };
    });

    if (tableInfo.tabs.length > 0) console.log(`\nTab 标签: ${tableInfo.tabs.join(', ')}`);
    if (tableInfo.formLabels.length > 0) console.log(`搜索表单字段: ${tableInfo.formLabels.join(', ')}`);
    if (tableInfo.headers.length > 0) console.log(`表格列: ${tableInfo.headers.join(', ')}`);
    console.log(`表格行数: ${tableInfo.rowCount}`);
    if (tableInfo.actionBtns.length > 0) console.log(`操作按钮: ${tableInfo.actionBtns.join(', ')}`);

  } catch (e) {
    console.log(`探测失败: ${e.message}`);
  }

  // ========== 探测"到访录入&词条" 的编辑/详情弹窗 ==========
  console.log('\n========== 探测"到访录入&词条"的编辑弹窗 ==========');
  try {
    await page.goto(`${TARGET_URL}/marketing/visit`, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(3000);

    // 点击第一行的"详情"
    const rows = await page.$$('.el-table__body .el-table__row');
    if (rows.length > 0) {
      const detailBtn = await rows[0].$('button:has-text("详情")');
      if (detailBtn) {
        const preCount = allApiLogs.length;
        await detailBtn.click({ force: true });
        await page.waitForTimeout(2000);
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});

        const detailApis = allApiLogs.slice(preCount);
        console.log(`详情弹窗触发 ${detailApis.length} 个 API:`);
        detailApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 150)}`));

        for (const api of detailApis) {
          try {
            const data = JSON.parse(api.body);
            if (data?.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
              console.log(`\n[详情API] ${api.url}`);
              printStructure(data.data);
              saveJson('07b_visit_detail.json', data.data);
            }
          } catch (e) {}
        }

        await page.screenshot({ path: path.join(OUTPUT_DIR, '07b_visit_detail.png') });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
    }
  } catch (e) {
    console.log(`探测失败: ${e.message}`);
  }

  // ========== 探测"沟通记录"的编辑弹窗 ==========
  console.log('\n========== 探测"沟通记录"的编辑弹窗 ==========');
  try {
    await page.goto(`${TARGET_URL}/marketing/follow`, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(3000);

    const rows = await page.$$('.el-table__body .el-table__row');
    if (rows.length > 0) {
      // 先点编辑
      const editBtn = await rows[0].$('button:has-text("编辑")');
      if (editBtn) {
        const preCount = allApiLogs.length;
        await editBtn.click({ force: true });
        await page.waitForTimeout(2000);

        await page.screenshot({ path: path.join(OUTPUT_DIR, '07b_communication_edit.png') });

        // 获取编辑表单字段
        const formFields = await page.evaluate(() => {
          const items = document.querySelectorAll('.el-dialog .el-form-item, .el-overlay .el-form-item, .el-drawer .el-form-item');
          return Array.from(items).map(item => {
            const label = item.querySelector('.el-form-item__label');
            return {
              label: label ? label.innerText.trim() : '',
              required: item.classList.contains('is-required')
            };
          }).filter(i => i.label);
        });

        if (formFields.length > 0) {
          console.log(`编辑表单字段 (${formFields.length} 个):`);
          formFields.forEach(f => console.log(`  ${f.required ? '[必填] ' : '       '} ${f.label}`));
        }

        const editApis = allApiLogs.slice(preCount);
        if (editApis.length > 0) {
          console.log(`\n编辑弹窗触发 ${editApis.length} 个 API:`);
          editApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 150)}`));
        }

        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }

      // 再点详情
      const detailBtn = await rows[0].$('button:has-text("详情")');
      if (detailBtn) {
        const preCount = allApiLogs.length;
        await detailBtn.click({ force: true });
        await page.waitForTimeout(2000);

        await page.screenshot({ path: path.join(OUTPUT_DIR, '07b_communication_detail.png') });

        const detailApis = allApiLogs.slice(preCount);
        console.log(`\n详情弹窗触发 ${detailApis.length} 个 API:`);
        detailApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 150)}`));

        for (const api of detailApis) {
          try {
            const data = JSON.parse(api.body);
            if (data?.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
              console.log(`[详情API] ${api.url}`);
              printStructure(data.data);
              saveJson('07b_communication_detail.json', data.data);
            }
          } catch (e) {}
        }

        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
    }
  } catch (e) {
    console.log(`探测失败: ${e.message}`);
  }

  // ========== 探测"成交标签&词条"的填写弹窗 ==========
  console.log('\n========== 探测"成交标签&词条"的填写弹窗 ==========');
  try {
    await page.goto(`${TARGET_URL}/marketing/achievement`, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(3000);

    const rows = await page.$$('.el-table__body .el-table__row');
    if (rows.length > 0) {
      const fillBtn = await rows[0].$('button:has-text("填写")');
      if (fillBtn) {
        const preCount = allApiLogs.length;
        await fillBtn.click({ force: true });
        await page.waitForTimeout(2000);

        await page.screenshot({ path: path.join(OUTPUT_DIR, '07b_deal_fill.png') });

        const formFields = await page.evaluate(() => {
          const items = document.querySelectorAll('.el-dialog .el-form-item, .el-overlay .el-form-item, .el-drawer .el-form-item');
          return Array.from(items).map(item => {
            const label = item.querySelector('.el-form-item__label');
            return {
              label: label ? label.innerText.trim() : '',
              required: item.classList.contains('is-required')
            };
          }).filter(i => i.label);
        });

        if (formFields.length > 0) {
          console.log(`填写表单字段 (${formFields.length} 个):`);
          formFields.forEach(f => console.log(`  ${f.required ? '[必填] ' : '       '} ${f.label}`));
        }

        const fillApis = allApiLogs.slice(preCount);
        if (fillApis.length > 0) {
          console.log(`\n填写弹窗触发 ${fillApis.length} 个 API:`);
          fillApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 150)}`));
        }

        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
    }
  } catch (e) {
    console.log(`探测失败: ${e.message}`);
  }

  // ========== 探测"成交查询"模块（在转化率下面） ==========
  console.log('\n========== 探测"成交查询"模块 ==========');
  try {
    const subMenus = await page.$$('.el-sub-menu__title');
    for (const sm of subMenus) {
      const text = await sm.innerText().catch(() => '');
      if (text.includes('转化率')) {
        await sm.click({ force: true });
        await page.waitForTimeout(1000);
        break;
      }
    }

    const preCount = allApiLogs.length;
    const menuItems = await page.$$('.el-menu-item');
    for (const item of menuItems) {
      const text = await item.innerText().catch(() => '');
      if (text.includes('成交查询')) {
        const isVisible = await item.isVisible().catch(() => false);
        if (isVisible) {
          await item.click({ force: true });
          await page.waitForTimeout(3000);
          await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
          console.log(`当前URL: ${page.url()}`);
          break;
        }
      }
    }

    await page.screenshot({ path: path.join(OUTPUT_DIR, '07b_deal_query.png') });

    const newApis = allApiLogs.slice(preCount);
    console.log(`触发 ${newApis.length} 个 API:`);
    newApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 150)}`));

    for (const api of newApis) {
      try {
        const data = JSON.parse(api.body);
        const listData = data?.data?.list || data?.data?.records || data?.data;
        if (Array.isArray(listData) && listData.length > 0) {
          console.log(`\n[列表API] ${api.method} ${api.url}`);
          console.log(`总记录数: ${data?.data?.total || listData.length}`);
          console.log(`第一条数据字段:`);
          printStructure(listData[0]);
          saveJson('07b_deal_query_sample.json', listData.slice(0, 3));
        }
      } catch (e) {}
    }

    const tableInfo = await page.evaluate(() => {
      const headers = Array.from(document.querySelectorAll('.el-table__header th .cell'))
        .map(el => el.innerText?.trim()).filter(Boolean);
      const formLabels = Array.from(document.querySelectorAll('.el-form-item__label'))
        .map(el => el.innerText?.trim()).filter(Boolean);
      return { headers, formLabels };
    });
    if (tableInfo.formLabels.length > 0) console.log(`搜索表单字段: ${tableInfo.formLabels.join(', ')}`);
    if (tableInfo.headers.length > 0) console.log(`表格列: ${tableInfo.headers.join(', ')}`);
  } catch (e) {
    console.log(`探测失败: ${e.message}`);
  }

  console.log(`\n========== 补充探测完成 ==========`);
  await browser.close();
}

main().catch(console.error);

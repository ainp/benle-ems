/**
 * 阶段一探测脚本 - Step 5: 获取线索列表API + 完整字典 + 依赖下拉选项
 *
 * 策略：
 * 1. 增大响应体捕获上限
 * 2. 在列表页面等待足够长的时间，观察 lazy-load 的 API
 * 3. 在新增表单中先选择校区，再获取依赖下拉选项
 * 4. 尝试查看/编辑一条现有线索获取详情 API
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

async function main() {
  const apiLogs = [];

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const page = await context.newPage();

  // 捕获所有 API（增大 body 上限到 100KB）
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
          body: body.substring(0, 100000)
        });
      } catch (e) {}
    }
  });

  // === 登录 ===
  console.log('=== 登录 ===');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await page.fill('input[placeholder="请输入用户名"]', '13603079156');
  await page.fill('input[type="password"]', 'abc123');
  await page.click('button:has-text("登")');
  await page.waitForTimeout(5000);

  // === PART 1: 导航到线索页面，仔细观察所有 API ===
  console.log('\n=== PART 1: 导航到线索列表页 ===');
  const preNavCount = apiLogs.length;
  await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 20000 });
  await page.waitForTimeout(5000);

  // 看看导航后触发了哪些新 API
  const navApis = apiLogs.slice(preNavCount);
  console.log(`导航后新增 ${navApis.length} 个 API:`);
  navApis.forEach(api => console.log(`  ${api.method} ${api.url.substring(0, 120)}`));

  // 检查页面中是否有表格数据
  const rowCount = await page.$$eval('.el-table__row', rows => rows.length);
  console.log(`表格行数: ${rowCount}`);

  // 如果没有数据，可能需要先选择校区再搜索
  if (rowCount === 0) {
    console.log('\n列表为空，尝试选择校区后搜索...');

    // 检查筛选条件中的校区是否已默认选择
    const filterArea = await page.$('.el-card, .search-form, [class*="filter"], [class*="search"]');

    // 查找校区筛选框
    const deptSelect = await page.$('.el-form-item:has(.el-form-item__label:has-text("校区")) .el-select');
    if (deptSelect) {
      // 如果有默认值，直接点搜索
      console.log('找到校区筛选框');
    }

    // 直接点击搜索按钮
    const searchBtn = await page.$('button:has-text("搜索")');
    if (searchBtn) {
      const preSearchCount = apiLogs.length;
      await searchBtn.click({ force: true });
      await page.waitForTimeout(5000);
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

      const searchApis = apiLogs.slice(preSearchCount);
      console.log(`\n搜索触发 ${searchApis.length} 个 API:`);
      searchApis.forEach(api => {
        console.log(`  ${api.method} ${api.url.substring(0, 150)}`);
      });

      const newRowCount = await page.$$eval('.el-table__row', rows => rows.length);
      console.log(`搜索后表格行数: ${newRowCount}`);
    }
  }

  // 截图列表
  await page.screenshot({ path: path.join(OUTPUT_DIR, '13_leads_list_after_search.png') });

  // === PART 2: 尝试"查看全部"按钮 ===
  console.log('\n=== PART 2: 尝试"查看全部" ===');
  const viewAllBtn = await page.$('button:has-text("查看全部")');
  if (viewAllBtn) {
    const preViewAllCount = apiLogs.length;
    await viewAllBtn.click({ force: true });
    await page.waitForTimeout(5000);
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

    const viewAllApis = apiLogs.slice(preViewAllCount);
    console.log(`查看全部触发 ${viewAllApis.length} 个 API:`);
    viewAllApis.forEach(api => {
      console.log(`  ${api.method} ${api.url.substring(0, 150)}`);
    });

    const allRowCount = await page.$$eval('.el-table__row', rows => rows.length);
    console.log(`查看全部后表格行数: ${allRowCount}`);
    await page.screenshot({ path: path.join(OUTPUT_DIR, '14_leads_view_all.png') });
  }

  // === PART 3: 找到线索列表 API 并分析数据结构 ===
  console.log('\n=== PART 3: 分析所有捕获的 API，寻找线索列表数据 ===');

  // 查找包含 list 数组的 API 响应
  for (const api of apiLogs) {
    try {
      const data = JSON.parse(api.body);
      if (data.data && data.data.list && Array.isArray(data.data.list) && data.data.list.length > 0) {
        console.log(`\n✅ 找到列表 API: ${api.method} ${api.url}`);
        console.log(`   总数: ${data.data.total}, 当前页数量: ${data.data.list.length}`);

        // 分析第一条数据的字段结构
        const sample = data.data.list[0];
        console.log('\n   第一条数据字段:');
        const printFields = (obj, indent = '   ') => {
          Object.entries(obj).forEach(([key, val]) => {
            if (val === null) {
              console.log(`${indent}  ${key}: null`);
            } else if (Array.isArray(val)) {
              console.log(`${indent}  ${key}: Array[${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') {
                console.log(`${indent}    [0]:`);
                printFields(val[0], indent + '    ');
              } else if (val.length > 0) {
                console.log(`${indent}    [0]: ${String(val[0]).substring(0, 80)}`);
              }
            } else if (typeof val === 'object') {
              console.log(`${indent}  ${key}: {Object}`);
              printFields(val, indent + '  ');
            } else {
              console.log(`${indent}  ${key}: ${String(val).substring(0, 80)} (${typeof val})`);
            }
          });
        };
        printFields(sample);

        // 保存前 3 条完整数据
        fs.writeFileSync(
          path.join(NETWORK_LOG_DIR, '05_lead_samples.json'),
          JSON.stringify(data.data.list.slice(0, 3), null, 2)
        );
        break; // 找到第一个就够了
      }
    } catch (e) { /* 不是 JSON 或解析失败 */ }
  }

  // === PART 4: 查看/编辑线索详情 ===
  console.log('\n=== PART 4: 尝试查看线索详情 ===');
  const tableRows = await page.$$('.el-table__row');
  if (tableRows.length > 0) {
    // 找到第一行的操作按钮
    const row = tableRows[0];
    const allBtns = await row.$$('button, a, .el-button');
    console.log(`第一行有 ${allBtns.length} 个操作按钮:`);
    for (const btn of allBtns) {
      const text = await btn.innerText().catch(() => '');
      console.log(`  - "${text.trim()}"`);
    }

    // 尝试点击第一行进入详情
    const detailBtns = [
      row.$('button:has-text("编辑")'),
      row.$('button:has-text("详情")'),
      row.$('button:has-text("查看")'),
      row.$('a:has-text("编辑")'),
      row.$('a:has-text("详情")')
    ];

    for (const btnPromise of detailBtns) {
      const btn = await btnPromise;
      if (btn) {
        const text = await btn.innerText();
        console.log(`\n点击 "${text.trim()}" 查看详情...`);
        const preDetailCount = apiLogs.length;
        await btn.click({ force: true });
        await page.waitForTimeout(3000);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

        const detailApis = apiLogs.slice(preDetailCount);
        console.log(`详情触发 ${detailApis.length} 个 API:`);
        detailApis.forEach(api => {
          console.log(`  ${api.method} ${api.url.substring(0, 150)}`);
          // 如果是 GET 请求且响应较短，直接打印
          if (api.body.length < 2000) {
            console.log(`  响应: ${api.body.substring(0, 500)}`);
          }
        });

        await page.screenshot({ path: path.join(OUTPUT_DIR, '15_lead_detail.png') });
        break;
      }
    }
  }

  // === PART 5: 在新增表单中选择校区后获取依赖下拉 ===
  console.log('\n=== PART 5: 选择校区后获取依赖下拉选项 ===');

  // 先关闭可能存在的弹窗
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);

  // 回到列表页
  await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(3000);

  // 点新增
  const addBtn2 = await page.$('button:has-text("新增")');
  if (addBtn2) {
    await addBtn2.click({ force: true });
    await page.waitForTimeout(3000);

    // 先选择一个校区（例如"吉大校区"）
    const selectInfos = await page.evaluate(() => {
      const selects = document.querySelectorAll('.el-dialog .el-select, .el-overlay .el-select');
      return Array.from(selects).map((sel, idx) => {
        const formItem = sel.closest('.el-form-item');
        const label = formItem?.querySelector('.el-form-item__label')?.innerText?.trim() || '';
        return { label, index: idx };
      });
    });

    // 找到校区下拉框
    const campusIdx = selectInfos.findIndex(s => s.label === '校区');
    if (campusIdx >= 0) {
      console.log(`校区下拉框索引: ${campusIdx}`);
      const selectEls = await page.$$('.el-dialog .el-select, .el-overlay .el-select');
      const campusInput = await selectEls[campusIdx].$('input');
      if (campusInput) {
        await campusInput.click({ force: true });
        await page.waitForTimeout(800);

        // 选择"吉大校区"
        const option = await page.$('.el-select-dropdown__item:has-text("吉大校区")');
        if (option) {
          const preSelectCount = apiLogs.length;
          await option.click();
          await page.waitForTimeout(2000);
          await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});

          // 选择校区后触发的 API
          const selectApis = apiLogs.slice(preSelectCount);
          console.log(`\n选择校区后触发 ${selectApis.length} 个 API:`);
          selectApis.forEach(api => {
            console.log(`  ${api.method} ${api.url}`);
          });

          // 现在逐个获取课程顾问、班主任等依赖下拉的选项
          const dependentFields = ['课程顾问', '班主任', '电话销售', '地推人员'];
          for (const fieldName of dependentFields) {
            const fieldIdx = selectInfos.findIndex(s => s.label === fieldName);
            if (fieldIdx >= 0 && selectEls[fieldIdx]) {
              const input = await selectEls[fieldIdx].$('input');
              if (input) {
                await input.click({ force: true });
                await page.waitForTimeout(800);

                const options = await page.evaluate(() => {
                  const poppers = document.querySelectorAll('.el-popper.is-pure, .el-select__popper, .el-select-dropdown');
                  let visiblePopper = null;
                  poppers.forEach(p => {
                    if (p.offsetHeight > 0 && p.offsetParent !== null) visiblePopper = p;
                  });
                  if (!visiblePopper) return [];
                  const items = visiblePopper.querySelectorAll('.el-select-dropdown__item');
                  return Array.from(items).map(item => item.innerText.trim()).filter(t => t.length > 0);
                });

                console.log(`\n  📋 ${fieldName} (选择吉大校区后): ${options.length} 个选项`);
                options.forEach(opt => console.log(`    - ${opt}`));

                await page.keyboard.press('Escape');
                await page.waitForTimeout(300);
              }
            }
          }

          // 获取"与学生关系"的完整选项（之前只有2个，可能没加载完）
          const relIdx = selectInfos.findIndex(s => s.label === '与学生关系');
          if (relIdx >= 0 && selectEls[relIdx]) {
            const input = await selectEls[relIdx].$('input');
            if (input) {
              await input.click({ force: true });
              await page.waitForTimeout(800);
              const options = await page.evaluate(() => {
                const poppers = document.querySelectorAll('.el-popper, .el-select-dropdown');
                let visiblePopper = null;
                poppers.forEach(p => {
                  if (p.offsetHeight > 0 && p.offsetParent !== null) visiblePopper = p;
                });
                if (!visiblePopper) return [];
                return Array.from(visiblePopper.querySelectorAll('.el-select-dropdown__item'))
                  .map(item => item.innerText.trim()).filter(t => t.length > 0);
              });
              console.log(`\n  📋 与学生关系 (完整): ${options.length} 个选项`);
              options.forEach(opt => console.log(`    - ${opt}`));
              await page.keyboard.press('Escape');
              await page.waitForTimeout(300);
            }
          }
        }
      }
    }
  }

  // === 保存完整字典数据 ===
  console.log('\n=== 保存完整字典数据 ===');
  const dictApi = apiLogs.find(l => l.url.includes('dict-data/list-all-simple'));
  if (dictApi) {
    try {
      const dictData = JSON.parse(dictApi.body);
      if (dictData.data) {
        const grouped = {};
        dictData.data.forEach(item => {
          if (!grouped[item.dictType]) grouped[item.dictType] = [];
          grouped[item.dictType].push({
            value: item.value,
            optionValue: item.optionValue,
            label: item.label,
            sort: item.sort,
            status: item.status,
            remark: item.remark || ''
          });
        });
        fs.writeFileSync(
          path.join(NETWORK_LOG_DIR, '05_dict_grouped.json'),
          JSON.stringify(grouped, null, 2)
        );
        console.log(`字典类型: ${Object.keys(grouped).length} 种`);
        Object.keys(grouped).forEach(k => console.log(`  ${k}: ${grouped[k].length} 项`));
      }
    } catch (e) {
      console.log(`字典数据解析失败: ${e.message}`);
      // 保存原始数据
      fs.writeFileSync(path.join(NETWORK_LOG_DIR, '05_dict_raw.txt'), dictApi.body);
      console.log('已保存原始字典数据');
    }
  }

  // === 保存所有 API 日志 ===
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '05_all_api_logs.json'),
    JSON.stringify(apiLogs.map(a => ({ ...a, body: a.body.substring(0, 5000) })), null, 2)
  );

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);
  await browser.close();
}

main().catch(console.error);

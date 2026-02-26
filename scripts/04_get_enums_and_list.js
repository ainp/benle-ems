/**
 * 阶段一探测脚本 - Step 4: 获取下拉枚举值 + 列表 API 数据
 *
 * 策略：
 * 1. 先在列表页搜索获取线索列表的 API 响应数据
 * 2. 再打开新增表单，逐个点击下拉框获取枚举值
 * 3. 使用 force: true 避免弹窗遮挡问题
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

  // 收集所有 API 响应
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
          body: body.substring(0, 30000)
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

  // === PART 1: 获取线索列表 API 数据 ===
  console.log('\n=== PART 1: 获取线索列表数据 ===');
  await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(5000);

  // 查找包含 page 的 API（分页列表）
  let leadsListApi = apiLogs.find(l => l.url.includes('page') && (l.url.includes('lead') || l.url.includes('marketing')));

  // 如果没找到，打印所有 API 看看实际路径
  if (!leadsListApi) {
    console.log('未匹配到线索列表 API，打印所有 API:');
    apiLogs.forEach(api => console.log(`  ${api.method} ${api.url}`));

    // 尝试更宽泛的匹配
    leadsListApi = apiLogs.find(l => l.method === 'GET' && l.body.includes('"list"'));
  }

  if (leadsListApi) {
    console.log(`\n线索列表 API: ${leadsListApi.method} ${leadsListApi.url}`);
    try {
      const data = JSON.parse(leadsListApi.body);
      if (data.data?.list?.length > 0) {
        const sample = data.data.list[0];
        console.log(`列表总数: ${data.data.total}`);
        console.log('\n第一条线索数据的所有字段:');
        const printObj = (obj, prefix = '') => {
          Object.entries(obj).forEach(([key, val]) => {
            if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
              console.log(`  ${prefix}${key}: {对象}`);
              printObj(val, prefix + '  ');
            } else if (Array.isArray(val)) {
              console.log(`  ${prefix}${key}: [数组, 长度=${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') {
                printObj(val[0], prefix + '  [0].');
              }
            } else {
              console.log(`  ${prefix}${key}: ${String(val).substring(0, 80)} (${typeof val})`);
            }
          });
        };
        printObj(sample);

        // 保存完整样本
        fs.writeFileSync(
          path.join(NETWORK_LOG_DIR, '04_lead_sample.json'),
          JSON.stringify(data.data.list.slice(0, 3), null, 2)
        );
        console.log('\n已保存前 3 条线索样本');
      }
    } catch (e) {
      console.log(`解析失败: ${e.message}`);
      console.log(`响应体前200字符: ${leadsListApi.body.substring(0, 200)}`);
    }
  }

  // === PART 2: 获取字典数据（枚举值的来源） ===
  console.log('\n=== PART 2: 分析字典数据（dict-data） ===');
  const dictApi = apiLogs.find(l => l.url.includes('dict-data/list-all-simple'));
  if (dictApi) {
    try {
      const dictData = JSON.parse(dictApi.body);
      if (dictData.data) {
        // 按 dictType 分组
        const grouped = {};
        dictData.data.forEach(item => {
          if (!grouped[item.dictType]) grouped[item.dictType] = [];
          grouped[item.dictType].push({
            value: item.value,
            label: item.label,
            sort: item.sort,
            status: item.status
          });
        });

        console.log(`\n字典类型数量: ${Object.keys(grouped).length}`);
        Object.entries(grouped).forEach(([type, items]) => {
          console.log(`\n  📋 ${type} (${items.length} 个选项):`);
          items.forEach(item => {
            console.log(`    - value="${item.value}" label="${item.label}" sort=${item.sort}`);
          });
        });

        // 保存完整字典数据
        fs.writeFileSync(
          path.join(NETWORK_LOG_DIR, '04_dict_data_grouped.json'),
          JSON.stringify(grouped, null, 2)
        );
        console.log('\n已保存完整字典数据');
      }
    } catch (e) {
      console.log(`解析字典数据失败: ${e.message}`);
    }
  }

  // === PART 3: 获取校区列表（dept） ===
  console.log('\n=== PART 3: 分析校区/部门列表 ===');
  const deptApis = apiLogs.filter(l => l.url.includes('dept'));
  for (const deptApi of deptApis) {
    console.log(`\n部门 API: ${deptApi.url}`);
    try {
      const deptData = JSON.parse(deptApi.body);
      if (deptData.data && Array.isArray(deptData.data)) {
        console.log(`  返回 ${deptData.data.length} 条部门数据`);
        // 只输出前 20 条
        deptData.data.slice(0, 30).forEach(d => {
          console.log(`    id=${d.id}, name="${d.name}", parentId=${d.parentId || 'N/A'}`);
        });

        fs.writeFileSync(
          path.join(NETWORK_LOG_DIR, '04_dept_data.json'),
          JSON.stringify(deptData.data, null, 2)
        );
      }
    } catch (e) {}
  }

  // === PART 4: 打开新增表单获取下拉选项 ===
  console.log('\n=== PART 4: 打开新增表单获取下拉枚举 ===');
  const addBtn = await page.$('button:has-text("新增")');
  if (addBtn) {
    await addBtn.click();
    await page.waitForTimeout(3000);

    // 截图完整表单
    await page.screenshot({ path: path.join(OUTPUT_DIR, '11_add_lead_full.png') });

    // 获取所有 el-select 组件并逐个展开
    const selectResults = {};

    // 用 evaluate 找到所有 select 及其父 form-item 的 label
    const selectInfos = await page.evaluate(() => {
      const selects = document.querySelectorAll('.el-dialog .el-select, .el-overlay .el-select');
      return Array.from(selects).map((sel, idx) => {
        const formItem = sel.closest('.el-form-item');
        const label = formItem?.querySelector('.el-form-item__label')?.innerText?.trim() || `unknown_${idx}`;
        const input = sel.querySelector('input');
        const placeholder = input?.getAttribute('placeholder') || '';
        return { label, placeholder, index: idx };
      });
    });

    console.log(`\n找到 ${selectInfos.length} 个下拉框:`);
    selectInfos.forEach(s => console.log(`  - ${s.label} (placeholder: "${s.placeholder}")`));

    // 逐个点击获取选项
    for (const info of selectInfos) {
      try {
        // 使用 nth-match 选择器
        const selectEl = await page.$$(`.el-dialog .el-select, .el-overlay .el-select`);
        if (selectEl[info.index]) {
          const input = await selectEl[info.index].$('input');
          if (input) {
            await input.click({ force: true });
            await page.waitForTimeout(1000);

            // 获取可见的下拉选项
            const options = await page.evaluate(() => {
              // 获取最后一个（最新弹出的）下拉面板
              const poppers = document.querySelectorAll('.el-popper.is-pure, .el-select__popper');
              let visiblePopper = null;
              poppers.forEach(p => {
                if (p.style.display !== 'none' && p.offsetHeight > 0) {
                  visiblePopper = p;
                }
              });

              if (!visiblePopper) {
                // 尝试另一种选择器
                const allDropdowns = document.querySelectorAll('.el-select-dropdown');
                allDropdowns.forEach(d => {
                  if (d.offsetHeight > 0 && d.offsetParent !== null) {
                    visiblePopper = d;
                  }
                });
              }

              if (!visiblePopper) return [];

              const items = visiblePopper.querySelectorAll('.el-select-dropdown__item');
              return Array.from(items).map(item => item.innerText.trim()).filter(t => t.length > 0);
            });

            selectResults[info.label] = options;
            console.log(`\n  📋 ${info.label}: ${options.length} 个选项`);
            options.slice(0, 30).forEach(opt => console.log(`    - ${opt}`));
            if (options.length > 30) console.log(`    ... 还有 ${options.length - 30} 个`);

            // 关闭下拉
            await page.keyboard.press('Escape');
            await page.waitForTimeout(300);
          }
        }
      } catch (e) {
        console.log(`  获取 "${info.label}" 选项失败: ${e.message}`);
      }
    }

    // 保存下拉选项
    fs.writeFileSync(
      path.join(NETWORK_LOG_DIR, '04_select_options.json'),
      JSON.stringify(selectResults, null, 2)
    );

    // 滚动到底部截图
    const dialogBody = await page.$('.el-dialog__body');
    if (dialogBody) {
      await dialogBody.evaluate(el => el.scrollTop = el.scrollHeight);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUTPUT_DIR, '12_add_lead_bottom.png') });
    }
  }

  // 保存所有 API 日志
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '04_all_api_logs.json'),
    JSON.stringify(apiLogs, null, 2)
  );

  console.log(`\n=== 完成，共 ${apiLogs.length} 个 API ===`);
  console.log('\n所有 API 摘要:');
  apiLogs.forEach((api, i) => console.log(`  [${i+1}] ${api.method} ${api.url}`));

  await browser.close();
}

main().catch(console.error);

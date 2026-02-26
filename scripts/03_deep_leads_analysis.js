/**
 * 阶段一探测脚本 - Step 3: 深度分析新增线索表单的所有字段与枚举值
 *
 * 目标：
 * 1. 完整抓取新增线索表单的每个字段（包括滚动后的隐藏字段）
 * 2. 逐一点开每个下拉框，记录所有枚举选项
 * 3. 拦截线索列表的 API 请求并分析响应数据结构
 * 4. 分析列表中一条现有线索的详情数据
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
  const apiLogs = [];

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
  page.on('response', async (response) => {
    const url = response.url();
    if (url.startsWith(API_BASE) && !url.includes('iconify') && !url.includes('captcha')) {
      try {
        const body = await response.text();
        apiLogs.push({
          timestamp: new Date().toISOString(),
          method: response.request().method(),
          url: url.replace(API_BASE, ''),
          status: response.status(),
          postData: response.request().postData() || null,
          responseBody: body.substring(0, 20000)
        });
      } catch (e) { /* 忽略 */ }
    }
  });

  // === 登录 ===
  console.log('=== 登录系统 ===');
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 30000 });
  const usernameInput = await page.$('input[placeholder="请输入用户名"]');
  const passwordInput = await page.$('input[type="password"]');
  if (usernameInput && passwordInput) {
    await usernameInput.fill(USERNAME);
    await passwordInput.fill(PASSWORD);
    const loginBtn = await page.$('button:has-text("登")');
    if (loginBtn) await loginBtn.click();
    await page.waitForTimeout(5000);
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    console.log(`当前 URL: ${page.url()}`);
  }

  // === 导航到销售线索管理 ===
  console.log('\n=== 导航到销售线索管理 ===');
  await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(3000);
  console.log(`当前 URL: ${page.url()}`);

  // === 捕获线索列表 API 响应 ===
  console.log('\n=== 分析线索列表数据 ===');

  // 找到列表中的数据相关 API
  const listApis = apiLogs.filter(l => l.url.includes('lead') || l.url.includes('marketing'));
  console.log(`线索相关 API (${listApis.length} 个):`);
  listApis.forEach(api => {
    console.log(`  ${api.method} ${api.url}`);
  });

  // 截图列表页
  await page.screenshot({ path: path.join(OUTPUT_DIR, '08_leads_list.png'), fullPage: true });

  // 检查表格中是否有数据行
  const tableRows = await page.$$('tr.el-table__row');
  console.log(`表格行数: ${tableRows.length}`);

  // 如果有数据行，尝试点击第一行查看详情
  if (tableRows.length > 0) {
    console.log('\n=== 尝试查看第一条线索详情 ===');

    // 先查找操作列中的按钮
    const firstRowBtns = await tableRows[0].$$('button');
    for (const btn of firstRowBtns) {
      const text = await btn.innerText().catch(() => '');
      console.log(`  操作按钮: "${text.trim()}"`);
    }

    // 查找"编辑"或类似操作按钮
    const editBtn = await tableRows[0].$('button:has-text("编辑")') ||
                    await tableRows[0].$('button:has-text("详情")') ||
                    await tableRows[0].$('button:has-text("查看")');
    if (editBtn) {
      const btnText = await editBtn.innerText();
      console.log(`点击 "${btnText.trim()}" 按钮...`);
    }
  }

  // === 打开"新增"表单并深度分析 ===
  console.log('\n=== 打开新增线索表单 ===');
  const addBtn = await page.$('button:has-text("新增")');
  if (!addBtn) {
    console.log('未找到新增按钮');
    await browser.close();
    return;
  }

  // 记录打开表单前的 API 数量
  const preFormApiCount = apiLogs.length;
  await addBtn.click();
  await page.waitForTimeout(3000);
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

  // 查找弹窗
  const dialog = await page.$('.el-dialog__body');
  if (!dialog) {
    console.log('未找到弹窗 body');
    // 尝试其他选择器
    const anyDialog = await page.$('.el-dialog, .el-overlay-dialog');
    if (anyDialog) {
      console.log('找到 el-dialog 容器');
    }
  }

  // 使用更通用的方式捕获表单字段
  console.log('\n=== 捕获所有表单字段（通过 evaluate） ===');
  const formData = await page.evaluate(() => {
    const result = {
      sections: [],
      allInputs: [],
      allSelects: [],
      allRadios: [],
      allCheckboxes: []
    };

    // 查找所有表单分组标题
    const sectionHeaders = document.querySelectorAll('.el-dialog h3, .el-dialog h4, .el-dialog .title, .el-dialog [class*="title"], .el-dialog [class*="header"], .el-dialog [class*="section"]');
    sectionHeaders.forEach(h => {
      if (h.innerText.trim().length > 0 && h.innerText.trim().length < 50) {
        result.sections.push(h.innerText.trim());
      }
    });

    // 获取所有 el-form-item
    const formItems = document.querySelectorAll('.el-dialog .el-form-item, .el-overlay .el-form-item');
    formItems.forEach(item => {
      const label = item.querySelector('.el-form-item__label');
      const isRequired = item.classList.contains('is-required');
      const content = item.querySelector('.el-form-item__content');

      if (!label && !content) return;

      const info = {
        label: label ? label.innerText.trim() : '',
        required: isRequired,
        inputType: '',
        placeholder: '',
        options: [],
        value: ''
      };

      // 检测输入类型
      const input = content?.querySelector('input');
      const textarea = content?.querySelector('textarea');
      const select = content?.querySelector('.el-select');
      const radio = content?.querySelector('.el-radio-group');
      const checkbox = content?.querySelector('.el-checkbox-group');
      const datepicker = content?.querySelector('.el-date-editor');
      const cascader = content?.querySelector('.el-cascader');

      if (radio) {
        info.inputType = 'radio';
        const radioLabels = content.querySelectorAll('.el-radio__label, .el-radio-button__inner');
        radioLabels.forEach(rl => info.options.push(rl.innerText.trim()));
      } else if (checkbox) {
        info.inputType = 'checkbox';
        const cbLabels = content.querySelectorAll('.el-checkbox__label');
        cbLabels.forEach(cl => info.options.push(cl.innerText.trim()));
      } else if (cascader) {
        info.inputType = 'cascader';
        info.placeholder = cascader.querySelector('input')?.getAttribute('placeholder') || '';
      } else if (select) {
        info.inputType = 'select';
        info.placeholder = select.querySelector('input')?.getAttribute('placeholder') || '';
      } else if (datepicker) {
        info.inputType = 'datepicker';
        info.placeholder = datepicker.querySelector('input')?.getAttribute('placeholder') || '';
      } else if (textarea) {
        info.inputType = 'textarea';
        info.placeholder = textarea.getAttribute('placeholder') || '';
      } else if (input) {
        info.inputType = input.getAttribute('type') || 'text';
        info.placeholder = input.getAttribute('placeholder') || '';
        info.value = input.value || '';
      }

      result.allInputs.push(info);
    });

    return result;
  });

  console.log('\n--- 表单分组标题 ---');
  formData.sections.forEach(s => console.log(`  📁 ${s}`));

  console.log('\n--- 所有表单字段 ---');
  formData.allInputs.forEach(input => {
    const req = input.required ? '⭐[必填]' : '  [选填]';
    const type = input.inputType ? `(${input.inputType})` : '';
    const placeholder = input.placeholder ? ` placeholder="${input.placeholder}"` : '';
    const options = input.options.length > 0 ? ` 选项: [${input.options.join(', ')}]` : '';
    const value = input.value ? ` 默认值="${input.value}"` : '';
    console.log(`  ${req} ${input.label} ${type}${placeholder}${value}${options}`);
  });

  // === 截取完整表单（滚动） ===
  await page.screenshot({ path: path.join(OUTPUT_DIR, '09_add_lead_form_top.png'), fullPage: false });

  // 滚动弹窗到底部
  const dialogBody = await page.$('.el-dialog__body');
  if (dialogBody) {
    await dialogBody.evaluate(el => el.scrollTop = el.scrollHeight);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUTPUT_DIR, '10_add_lead_form_bottom.png'), fullPage: false });

    // 再滚回顶部
    await dialogBody.evaluate(el => el.scrollTop = 0);
    await page.waitForTimeout(300);
  }

  // === 逐个点开下拉框获取选项 ===
  console.log('\n=== 逐个点开下拉框获取枚举值 ===');

  // 找到弹窗中所有可点击的下拉框
  const selectInputs = await page.$$('.el-dialog .el-select .el-input__wrapper, .el-overlay .el-select .el-input__wrapper');
  console.log(`找到 ${selectInputs.length} 个下拉选择框`);

  const selectOptions = {};

  for (let i = 0; i < selectInputs.length; i++) {
    // 获取最近的 el-form-item 的 label
    const parentFormItem = await selectInputs[i].evaluateHandle(el => {
      let parent = el;
      while (parent && !parent.classList?.contains('el-form-item')) {
        parent = parent.parentElement;
      }
      return parent;
    });

    let fieldLabel = '';
    if (parentFormItem) {
      fieldLabel = await parentFormItem.evaluate(el => {
        const label = el?.querySelector('.el-form-item__label');
        return label ? label.innerText.trim() : '';
      }).catch(() => '');
    }

    // 获取 placeholder
    const placeholder = await selectInputs[i].$eval('input', el => el.getAttribute('placeholder') || '').catch(() => '');

    const label = fieldLabel || placeholder || `select_${i}`;
    console.log(`\n  [${i+1}] 下拉框: "${label}" (placeholder: "${placeholder}")`);

    try {
      // 点击打开下拉框
      await selectInputs[i].click();
      await page.waitForTimeout(800);

      // 获取下拉选项
      const options = await page.evaluate(() => {
        const dropdowns = document.querySelectorAll('.el-select-dropdown, .el-popper[role="tooltip"]');
        const lastDropdown = dropdowns[dropdowns.length - 1];
        if (!lastDropdown) return [];

        const items = lastDropdown.querySelectorAll('.el-select-dropdown__item');
        return Array.from(items).map(item => ({
          text: item.innerText.trim(),
          disabled: item.classList.contains('is-disabled'),
          selected: item.classList.contains('selected') || item.classList.contains('is-selected')
        }));
      });

      if (options.length > 0) {
        console.log(`    选项数量: ${options.length}`);
        options.forEach(opt => {
          const flags = [];
          if (opt.disabled) flags.push('禁用');
          if (opt.selected) flags.push('已选');
          console.log(`      - "${opt.text}" ${flags.length > 0 ? `[${flags.join(',')}]` : ''}`);
        });
        selectOptions[label] = options;
      } else {
        console.log('    未获取到选项（可能需要先选择前置字段）');
      }

      // 按 Escape 关闭下拉
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    } catch (e) {
      console.log(`    获取选项失败: ${e.message}`);
    }
  }

  // === 分析手机号地区的单选按钮组 ===
  console.log('\n=== 分析单选按钮组 ===');
  const radioGroups = await page.$$('.el-dialog .el-radio-group');
  for (let i = 0; i < radioGroups.length; i++) {
    const labels = await radioGroups[i].$$eval('.el-radio__label, .el-radio-button__inner', (els) =>
      els.map(el => el.innerText.trim())
    );
    console.log(`  单选组 ${i+1}: [${labels.join(', ')}]`);
  }

  // === 记录新增表单触发的 API ===
  const formApis = apiLogs.slice(preFormApiCount);
  console.log(`\n=== 新增表单触发的 API (${formApis.length} 个) ===`);
  formApis.forEach(api => {
    console.log(`  ${api.method} ${api.url}`);
  });

  // === 现在关闭弹窗，回到列表页面尝试获取线索列表 API 数据 ===
  console.log('\n=== 关闭弹窗，分析列表 API 数据 ===');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);

  // 在列表页执行搜索获取数据
  const searchBtn = await page.$('button:has-text("搜索")');
  if (searchBtn) {
    await searchBtn.click();
    await page.waitForTimeout(3000);
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  }

  // 寻找线索列表 API
  const leadsListApis = apiLogs.filter(l =>
    l.url.includes('lead') && l.method === 'GET' && l.url.includes('page')
  );

  if (leadsListApis.length > 0) {
    const latestListApi = leadsListApis[leadsListApis.length - 1];
    console.log(`\n线索列表 API: ${latestListApi.method} ${latestListApi.url}`);

    // 解析并输出响应结构
    try {
      const responseData = JSON.parse(latestListApi.responseBody);
      if (responseData.data) {
        if (responseData.data.list && responseData.data.list.length > 0) {
          const firstItem = responseData.data.list[0];
          console.log('\n第一条线索的数据字段:');
          Object.keys(firstItem).forEach(key => {
            const val = firstItem[key];
            const valStr = typeof val === 'object' ? JSON.stringify(val)?.substring(0, 100) : String(val).substring(0, 100);
            console.log(`  ${key}: ${valStr} (${typeof val})`);
          });

          // 保存完整的第一条记录
          fs.writeFileSync(
            path.join(NETWORK_LOG_DIR, '03_lead_sample.json'),
            JSON.stringify(firstItem, null, 2)
          );
          console.log('\n已保存第一条线索样本数据到 03_lead_sample.json');
        }

        // 保存分页信息
        console.log(`\n列表分页: total=${responseData.data.total || 'N/A'}`);
      }
    } catch (e) {
      console.log(`解析列表响应失败: ${e.message}`);
    }
  } else {
    console.log('未找到线索列表分页 API');
    // 打印所有包含 marketing 或 lead 的 API
    const marketingApis = apiLogs.filter(l => l.url.includes('marketing') || l.url.includes('lead'));
    console.log(`Marketing 相关 API (${marketingApis.length} 个):`);
    marketingApis.forEach(api => {
      console.log(`  ${api.method} ${api.url}`);
    });
  }

  // === 保存所有 API 日志 ===
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '03_all_api_logs.json'),
    JSON.stringify(apiLogs, null, 2)
  );

  // === 保存下拉选项汇总 ===
  fs.writeFileSync(
    path.join(NETWORK_LOG_DIR, '03_select_options.json'),
    JSON.stringify(selectOptions, null, 2)
  );

  console.log(`\n=== 探测完成，共捕获 ${apiLogs.length} 个 API 日志 ===`);

  // 打印所有 API 摘要
  console.log('\n所有 API 请求摘要:');
  apiLogs.forEach((api, i) => {
    console.log(`  [${i+1}] ${api.method} ${api.url}`);
  });

  await browser.close();
}

main().catch(console.error);

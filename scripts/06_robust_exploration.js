/**
 * 阶段一探测脚本 - Step 6: 健壮版完整探测
 *
 * 所有操作都有 try-catch 保护，确保不会因单个操作失败而中断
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
          body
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
  console.log('登录完成');

  // === PART 1: 获取线索列表数据 ===
  console.log('\n=== PART 1: 获取线索列表数据 ===');
  await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(3000);

  // 点击搜索获取列表
  try {
    await page.click('button:has-text("搜索")', { force: true });
    await page.waitForTimeout(5000);
  } catch (e) { console.log('搜索点击失败:', e.message); }

  // 找到列表 API
  const leadsApis = apiLogs.filter(l => l.url.includes('marketing/leads/page'));
  if (leadsApis.length > 0) {
    const latest = leadsApis[leadsApis.length - 1];
    console.log(`✅ 线索列表 API: ${latest.url.substring(0, 120)}`);
    try {
      const data = JSON.parse(latest.body);
      if (data.data?.list?.length > 0) {
        console.log(`  总数: ${data.data.total}, 本页: ${data.data.list.length}`);
        saveJson('06_lead_samples.json', data.data.list.slice(0, 5));

        // 打印字段结构
        const sample = data.data.list[0];
        console.log('\n  第一条线索字段结构:');
        const printObj = (obj, indent = '  ') => {
          if (!obj || typeof obj !== 'object') return;
          Object.entries(obj).forEach(([key, val]) => {
            if (val === null || val === undefined) {
              console.log(`${indent}${key}: null`);
            } else if (Array.isArray(val)) {
              console.log(`${indent}${key}: Array[${val.length}]`);
              if (val.length > 0 && typeof val[0] === 'object') printObj(val[0], indent + '  ');
            } else if (typeof val === 'object') {
              console.log(`${indent}${key}: {Object}`);
              printObj(val, indent + '  ');
            } else {
              const v = String(val);
              console.log(`${indent}${key}: ${v.length > 60 ? v.substring(0,60)+'...' : v} (${typeof val})`);
            }
          });
        };
        printObj(sample);
      }
    } catch (e) { console.log(`解析失败: ${e.message}`); }
  } else {
    console.log('❌ 未找到线索列表 API');
  }

  // === PART 2: 查看线索详情（点击编辑） ===
  console.log('\n=== PART 2: 查看线索详情 ===');
  try {
    await page.screenshot({ path: path.join(OUTPUT_DIR, '16_leads_list.png') });
    const rows = await page.$$('.el-table__row');
    if (rows.length > 0) {
      // 获取第一行操作列的所有按钮
      const btns = await rows[0].$$('button');
      for (const btn of btns) {
        const text = (await btn.innerText().catch(() => '')).trim();
        if (text) console.log(`  操作按钮: "${text}"`);
      }

      // 尝试点击"编辑"或"跟进"
      const editBtn = await rows[0].$('button:has-text("编辑")') ||
                      await rows[0].$('button:has-text("跟进")') ||
                      await rows[0].$('button:has-text("详情")');
      if (editBtn) {
        const preCount = apiLogs.length;
        await editBtn.click({ force: true });
        await page.waitForTimeout(3000);
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

        const newApis = apiLogs.slice(preCount);
        console.log(`  编辑/详情触发 ${newApis.length} 个 API:`);
        newApis.forEach(api => {
          console.log(`    ${api.method} ${api.url.substring(0, 120)}`);
        });

        await page.screenshot({ path: path.join(OUTPUT_DIR, '17_lead_edit.png') });

        // 分析编辑表单的字段
        const editFormData = await page.evaluate(() => {
          const items = document.querySelectorAll('.el-dialog .el-form-item, .el-overlay .el-form-item');
          return Array.from(items).map(item => {
            const label = item.querySelector('.el-form-item__label');
            return {
              label: label ? label.innerText.trim() : '',
              required: item.classList.contains('is-required')
            };
          }).filter(i => i.label);
        });

        if (editFormData.length > 0) {
          console.log(`\n  编辑表单字段 (${editFormData.length} 个):`);
          editFormData.forEach(f => console.log(`    ${f.required ? '⭐' : '  '} ${f.label}`));
        }

        // 关闭弹窗
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
    }
  } catch (e) { console.log(`查看详情失败: ${e.message}`); }

  // === PART 3: 新增表单 - 选校区后获取依赖下拉 ===
  console.log('\n=== PART 3: 新增表单 - 选校区后获取依赖下拉 ===');
  try {
    // 回到列表页
    await page.goto(`${TARGET_URL}/marketing/leads`, { waitUntil: 'networkidle', timeout: 15000 });
    await page.waitForTimeout(2000);

    await page.click('button:has-text("新增")', { force: true });
    await page.waitForTimeout(3000);

    // 获取所有 el-select 的位置信息
    const selects = await page.$$('.el-dialog .el-select, .el-overlay .el-select');
    const selectLabels = await page.evaluate(() => {
      const sels = document.querySelectorAll('.el-dialog .el-select, .el-overlay .el-select');
      return Array.from(sels).map((sel, i) => {
        const fi = sel.closest('.el-form-item');
        return fi?.querySelector('.el-form-item__label')?.innerText?.trim() || `sel_${i}`;
      });
    });

    console.log(`下拉框: ${selectLabels.join(', ')}`);

    // 找到校区并选择"吉大校区"
    const campusIdx = selectLabels.indexOf('校区');
    if (campusIdx >= 0) {
      const campusInput = await selects[campusIdx].$('input');
      await campusInput.click({ force: true });
      await page.waitForTimeout(800);

      const jidaOption = await page.$('.el-select-dropdown__item:has-text("吉大校区")');
      if (jidaOption) {
        const preCount = apiLogs.length;
        await jidaOption.click({ force: true });
        await page.waitForTimeout(2000);

        const newApis = apiLogs.slice(preCount);
        console.log(`\n选择"吉大校区"后触发 ${newApis.length} 个 API:`);
        newApis.forEach(api => console.log(`  ${api.method} ${api.url}`));

        // 保存校区切换后的 API 响应
        for (const api of newApis) {
          if (api.url.includes('user') || api.url.includes('staff')) {
            try {
              const d = JSON.parse(api.body);
              if (d.data && Array.isArray(d.data)) {
                console.log(`\n  ${api.url} 返回 ${d.data.length} 条:`);
                d.data.slice(0, 10).forEach(item => {
                  console.log(`    id=${item.id}, name="${item.nickname || item.name || ''}"` +
                    (item.deptId ? `, deptId=${item.deptId}` : '') +
                    (item.deptName ? `, dept="${item.deptName}"` : ''));
                });
              }
            } catch (e) {}
          }
        }

        // 逐个获取依赖字段的选项
        const dependentFields = ['课程顾问', '班主任', '电话销售', '地推人员'];
        const dependentOptions = {};
        for (const field of dependentFields) {
          const idx = selectLabels.indexOf(field);
          if (idx >= 0) {
            try {
              const input = await selects[idx].$('input');
              await input.click({ force: true });
              await page.waitForTimeout(800);

              const opts = await page.evaluate(() => {
                const all = document.querySelectorAll('.el-popper, .el-select-dropdown');
                let visible = null;
                all.forEach(p => { if (p.offsetHeight > 0) visible = p; });
                if (!visible) return [];
                return Array.from(visible.querySelectorAll('.el-select-dropdown__item'))
                  .map(i => i.innerText.trim()).filter(t => t);
              });

              dependentOptions[field] = opts;
              console.log(`\n  📋 ${field}: ${opts.length} 个选项`);
              opts.forEach(o => console.log(`    - ${o}`));

              await page.keyboard.press('Escape');
              await page.waitForTimeout(300);
            } catch (e) { console.log(`  ${field} 获取失败: ${e.message}`); }
          }
        }

        saveJson('06_dependent_options.json', dependentOptions);
      }
    }

    // === 获取完整的"与学生关系"和"住宅小区"选项 ===
    // 住宅小区可能很多，需要滚动
    const relIdx = selectLabels.indexOf('与学生关系');
    if (relIdx >= 0) {
      try {
        const input = await selects[relIdx].$('input');
        await input.click({ force: true });
        await page.waitForTimeout(800);
        const opts = await page.evaluate(() => {
          const all = document.querySelectorAll('.el-popper, .el-select-dropdown');
          let visible = null;
          all.forEach(p => { if (p.offsetHeight > 0) visible = p; });
          if (!visible) return [];
          return Array.from(visible.querySelectorAll('.el-select-dropdown__item'))
            .map(i => i.innerText.trim()).filter(t => t);
        });
        console.log(`\n📋 与学生关系: ${opts.length} 个`);
        opts.forEach(o => console.log(`  - ${o}`));
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      } catch (e) {}
    }

    const areaIdx = selectLabels.indexOf('住宅小区');
    if (areaIdx >= 0) {
      try {
        const input = await selects[areaIdx].$('input');
        await input.click({ force: true });
        await page.waitForTimeout(800);

        // 住宅小区可能是搜索型下拉，先获取已有选项
        const opts = await page.evaluate(() => {
          const all = document.querySelectorAll('.el-popper, .el-select-dropdown');
          let visible = null;
          all.forEach(p => { if (p.offsetHeight > 0) visible = p; });
          if (!visible) return [];
          return Array.from(visible.querySelectorAll('.el-select-dropdown__item'))
            .map(i => i.innerText.trim()).filter(t => t);
        });
        console.log(`\n📋 住宅小区: ${opts.length} 个 (前20)`);
        opts.slice(0, 20).forEach(o => console.log(`  - ${o}`));
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      } catch (e) {}
    }
  } catch (e) { console.log(`新增表单探测失败: ${e.message}`); }

  // === PART 4: 保存完整字典数据 ===
  console.log('\n=== PART 4: 保存完整字典数据 ===');
  const dictApi = apiLogs.find(l => l.url.includes('dict-data/list-all-simple'));
  if (dictApi) {
    try {
      const dictData = JSON.parse(dictApi.body);
      const grouped = {};
      dictData.data.forEach(item => {
        if (!grouped[item.dictType]) grouped[item.dictType] = [];
        grouped[item.dictType].push({
          value: item.value, label: item.label,
          optionValue: item.optionValue,
          sort: item.sort, status: item.status, remark: item.remark
        });
      });
      saveJson('06_dict_grouped.json', grouped);
      console.log(`字典类型: ${Object.keys(grouped).length} 种`);

      // 只列出与线索/营销相关的字典类型
      const relevantTypes = Object.keys(grouped).filter(k =>
        k.toLowerCase().includes('lead') || k.toLowerCase().includes('market') ||
        k.includes('student') || k.includes('gender') || k.includes('grade') ||
        k.includes('channel') || k.includes('follow') || k.includes('relation') ||
        k.includes('referral') || k.includes('status')
      );
      if (relevantTypes.length > 0) {
        console.log('\n  与线索相关的字典类型:');
        relevantTypes.forEach(type => {
          console.log(`\n  📋 ${type}:`);
          grouped[type].forEach(item => console.log(`    ${item.value} = "${item.label}"`));
        });
      }

      // 也列出所有类型名称
      console.log('\n  所有字典类型名称:');
      Object.keys(grouped).forEach(k => console.log(`    ${k} (${grouped[k].length}项)`));
    } catch (e) { console.log(`字典解析失败: ${e.message}`); }
  }

  // === 保存所有 API 日志 ===
  saveJson('06_api_summary.json', apiLogs.map(a => ({
    method: a.method, url: a.url, status: a.status,
    bodyLength: a.body?.length || 0,
    postData: a.postData
  })));

  console.log(`\n=== 全部完成，共 ${apiLogs.length} 个 API ===`);
  await browser.close();
}

main().catch(console.error);

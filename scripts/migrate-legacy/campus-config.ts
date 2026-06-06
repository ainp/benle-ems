/**
 * campus-config - 校区迁移参数表（产品化迁移工具的单一配置源）
 *
 * 每个旧库 dept 一条配置，消除脚本里硬编码的 TARGET_DEPT=114 / HQ_CODE。
 * 迁新校区 = 这里加一条 + 跑编排器 `migrate-campus.ts --dept=N`。
 *
 * 关键语义：
 *  - franchise=0 直营 → 共用总部 org（orgCode=HQ，dataOwnership=hq_only）
 *  - franchise≠0 加盟 → 独立 org（orgCode 唯一，dataOwnership=franchisee_only），触发多租户 RLS 隔离
 *  - priceTier：1=标准档 / 2=优惠档（影响价格引擎取 price 还是 priceB）
 */

export interface CampusConfig {
  deptId: number;
  /** 1=标准档 2=优惠档 */
  priceTier: 1 | 2;
  /** 旧库 system_dept.franchise：0=直营，非 0=加盟 */
  franchise: number;
  /** 运营主体（Organization）：直营统一 HQ；加盟各自独立 code */
  orgCode: string;
  orgName: string;
  orgShortName: string;
  /**
   * 校区显示名（迁移脚本运行时日志/归属校验文案用）。**校区维度**，区别于 org 维度的 orgName/orgShortName：
   * 直营校区共用 org「总部」但各自是不同校区（斗门珠峰 vs 斗门井岸），故必须独立于 orgShortName。
   * 加盟单校区恰好 org≈campus（武汉中南），值可与 orgShortName 相同。
   */
  campusName: string;
  /** Organization.type */
  orgType: "direct" | "franchisee";
  /** 数据归属：直营 hq_only / 加盟 franchisee_only */
  dataOwnership: "hq_only" | "franchisee_only" | "shared";
  /** 校区所在城市（用于 03_students 学校字典 SchoolDict 按城市匹配） */
  city: string;
  /**
   * 03_students 学校命中退化门禁下限：实际命中 < 此值 → 疑似别名表/字典退化，回滚不写库。
   * 按各校区字典覆盖度设定（珠海全量字典实测 749 → 740）。
   * ⚠️ 0 = 门禁关闭，仅作【新校区 dev 标定期】临时占位（dev 先跑出真实命中）。
   *    03_students 有 prod 守卫：prod+apply 时 minSchoolHits<=0 直接拒绝，
   *    强制按「dev 命中 × ~0.9」回填后才能投产，防 0 静默流入 prod。
   */
  minSchoolHits: number;
  /**
   * 全噪声占位校区显式标记（默认 undefined=false）。置 true 时：
   *  - 旧库该校区学生校名 100% 是 QS/ZW 噪声占位、零真实校名 → 学校命中必然=0（字典再全也无用）。
   *  - 跳过 minSchoolHits 两道门禁（L60 prod ≤0 拒绝 + L195 命中<基线回滚）——因 reviewed 为空、无「别名表退化」可防，
   *    0 命中是经探查+人工核实的真实值而非退化。须同时显式 minSchoolHits=0（语义自洽）。
   *  - 仅此一个 flag 控制；不置则对所有既有校区零行为变化（默认严格门禁不变）。
   */
  noiseOnly?: boolean;
}

export const CAMPUS_CONFIG: Record<number, CampusConfig> = {
  // 斗门珠峰（已迁，模板）：直营、优惠档、挂总部 HQ
  114: {
    deptId: 114, priceTier: 2, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "斗门珠峰",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海", minSchoolHits: 740,
  },
  // 武汉中南（首加盟·首个真实双租户 RLS 隔离）：独立 org=WHZN
  // priceTier=1 标准档（用户拍板 2026-06-04）。priceTier 仅写入 Campus 单字段、不影响已迁历史订单金额（逐字拷旧库）。
  122: {
    deptId: 122, priceTier: 1, franchise: 1,
    orgCode: "WHZN", orgName: "武汉中南校区", orgShortName: "武汉中南", campusName: "武汉中南",
    orgType: "franchisee", dataOwnership: "franchisee_only", city: "武汉",
    // 字典换版（2026-06-04）：旧 1875 富字典 → 官方整理版 3166（幼2106/小722/初338）。旧 reviewed 127 条对新字典全失配，
    // 本轮复核做透：filled 121（58 fullpy/cn_exact 可靠桶 + 12 cn_contains 具体校 + 51 ACCEPT/换版改正）+ discard 35
    //   （cn_contains「武汉」核心词退化误配武汉小学 + 保育院/裸名/培训机构）。
    // dev 预演实测命中 565/802（旧 1875 字典仅 460，+23%），reviewed 121 全命中 SchoolDict。门禁取 508（565×0.9）。lessons #248
    minSchoolHits: 508,
  },
  // 西安曲江（第二加盟·外省）：独立 org=XAQJ，franchise=1 + location=西安市曲江新区（00s_verify_franchise4 只读核实）
  // priceTier=1 标准档（用户拍板 2026-06-04）。priceTier 仅写 Campus 单字段、不影响已迁历史订单金额（逐字拷旧库）。
  123: {
    deptId: 123, priceTier: 1, franchise: 1,
    orgCode: "XAQJ", orgName: "西安曲江校区", orgShortName: "西安曲江", campusName: "西安曲江",
    orgType: "franchisee", dataOwnership: "franchisee_only", city: "西安",
    // 官方整理版字典 3644（初372/小1279/幼1993，2026-06-04 UI 导入跳过 0=空库首灌）→ prod→dev 镜像。
    // 待迁 539 学生（去重 536）；校名绝大多数为 QS/ZW 噪声占位 468 条，真实校名仅 ~71、复核做透映射 58。
    // dev 预演命中 58（==filled 27 条 freq 之和），门禁取 52（58×0.9）。复核 filled 27/discard 13，lessons #248
    minSchoolHits: 52,
  },
  // 榆林高新（第三加盟·外省·陕西）：独立 org=YLGX，franchise=1。旧库 location/company/address 全空，
  // city=榆林 由用户导入「榆林市学校字典.xlsx」(新增 96/跳过 0=空库首灌) 锁定（00s_verify_franchise4 只读核实 name=榆林高新校区）。
  // priceTier=1 标准档（用户拍板 2026-06-04）。priceTier 仅写 Campus 单字段、不影响已迁历史订单金额（逐字拷旧库）。
  126: {
    deptId: 126, priceTier: 1, franchise: 1,
    orgCode: "YLGX", orgName: "榆林高新校区", orgShortName: "榆林高新", campusName: "榆林高新",
    orgType: "franchisee", dataOwnership: "franchisee_only", city: "榆林",
    // 字典扩充后定稿（2026-06-04）：用户补还原 33 条校名（旧库高新区/榆林市序号校拼音码）→ prod 字典 96→129（初41/小45/幼43）。
    // prod→dev 重镜像 + 重跑 03b/复核：dev 命中 42→143（==filled 45 条 freq 之和，精确对账）。真实校名命中 143/145=98.6%。
    // 未命中仅 QS/ZW 噪声 44 + 2 条不可还原拼音码。复核 filled 45/discard 4。门禁取 128（143×0.9）。lessons #249
    minSchoolHits: 128,
  },
  // 神木黄庄 / 神木新村（第四加盟·外省陕西·同一加盟商两校区**共享 org=SM**·首个「一 org 多加盟校区」+ 首个五租户）：
  // franchise=1 + location=陕西省神木市（00s_verify_franchise4 核实）。priceTier=1 标准档（用户拍板 2026-06-05）。
  // 共享机制：01_org_campus org 按 code=SM upsert（已存在不覆盖）、campus 按 name 各建 → 先迁 124 建 org+神木黄庄、
  //   再迁 125 复用同 org+加神木新村（与 HQ 挂双直营校区同机制）。RLS 隔离落加盟商层（SM 上下文见两校区 119+100=219 学生）。
  // ⚠️ noiseOnly=true：旧库两校区学生校名 100% QS/ZW 噪声占位（124:QS63+ZW2幼/QS45+ZW9小；125:QS49幼/QS52小），
  //   零真实校名 → 命中必然=0（神木字典 81 条无用武之地）。reviewed 仅 QS/ZW discard=空。lessons #251。
  124: {
    deptId: 124, priceTier: 1, franchise: 1,
    orgCode: "SM", orgName: "神木校区", orgShortName: "神木", campusName: "神木黄庄",
    orgType: "franchisee", dataOwnership: "franchisee_only", city: "神木",
    minSchoolHits: 0, noiseOnly: true,
  },
  125: {
    deptId: 125, priceTier: 1, franchise: 1,
    orgCode: "SM", orgName: "神木校区", orgShortName: "神木", campusName: "神木新村",
    orgType: "franchisee", dataOwnership: "franchisee_only", city: "神木",
    minSchoolHits: 0, noiseOnly: true,
  },
  // 斗门井岸（第三校区·大规模性能验证，直营）：同城同体系，挂总部 HQ，sharedB1 复用全局产品目录
  // priceTier=2（用户拍板 2026-05-31，与珠峰同城同标价 ¥3098）
  113: {
    deptId: 113, priceTier: 2, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "斗门井岸",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海",
    // 探查（口径对齐 03_students）：5240 待迁学生 / 有校名脏名 4383。
    // P6.3 复核完成（2026-05-31）：reviewed.d113 = 88 条（珠峰基底 51 + d113-exact 17 + 用户终审增量 20）。
    // 00g 投影实测命中 3724 / 4383 = 85.0%，全命中字典零误配（珠峰69%/武汉76% 对照，同城同区生源最高）。
    // 门禁取 3724 减 ~9% margin（参武汉 460→420 逻辑）：容忍微漂移又能拦别名表退化。
    minSchoolHits: 3400,
  },

  // ===== 横向批量投产 A 批：珠海直营（标准档 1，挂 HQ，珠海字典已导）=====
  // franchise=0 + location 珠海市香洲区，均经 _explore/00s_verify_pending_depts.ts 只读核实。
  // priceTier=1（用户拍板 2026-06-01：珠海未迁校区均标准档；已迁珠峰/井岸为历史优惠档）。
  // minSchoolHits 先置 0（关闭退化门禁）→ dev 首跑拿到实际命中后回填（参 113：投影命中 - ~9% margin）。
  117: {
    deptId: 117, priceTier: 1, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "湾仔沙",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海", minSchoolHits: 957, // dev 命中 1064(含人工A/B)×0.9
  },
  115: {
    deptId: 115, priceTier: 1, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "中珠",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海", minSchoolHits: 429, // dev 命中 477×0.9
  },
  119: {
    deptId: 119, priceTier: 1, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "印象城旗舰",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海", minSchoolHits: 566, // dev 命中 629×0.9
  },
  116: {
    deptId: 116, priceTier: 1, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "吉大",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海", minSchoolHits: 1091, // dev 命中 1213×0.9（复核做透 lessons #239：auto碰撞8裁决/7弃 + low多候选19采纳/19弃 + low唯一候选30采纳/景园幼儿园+园林2弃·学段不符）
  },
  118: {
    deptId: 118, priceTier: 1, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "体育中心",
    orgType: "direct", dataOwnership: "hq_only", city: "珠海", minSchoolHits: 685, // dev 命中 762×0.9（复核后放弃3 auto命中：778→762，lessons #238）
  },

  // ===== B 批：中山·南朗（优惠档 2，挂 HQ，中山字典已导）=====
  // franchise=0 + location 中山市南朗镇，经 00s 核实（修正 plan 旧表误标「珠海」）。
  // priceTier=2（用户拍板 2026-06-01：南朗为优惠档）。
  121: {
    deptId: 121, priceTier: 2, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "南朗",
    orgType: "direct", dataOwnership: "hq_only", city: "中山", minSchoolHits: 81, // dev 命中 91×0.9（无基底纯 auto，待复核）
  },

  // ===== C 批：东莞（标准档 1，挂 HQ，东莞字典已导）=====
  // franchise=0 + location 东莞市南城区，经 00s 核实。
  120: {
    deptId: 120, priceTier: 1, franchise: 0,
    orgCode: "HQ", orgName: "本乐戏剧教育总部", orgShortName: "总部", campusName: "东莞",
    orgType: "direct", dataOwnership: "hq_only", city: "东莞", minSchoolHits: 544, // dev 命中 605×0.9（复核做透 59 条 reviewed：78auto→37 + worklist freq≥5 高频拼音码 22，lessons #247）
  },

  // 东莞星河城（第五加盟商·独立 org=DGXHC·首个六租户 RLS）：旧库 name=东莞星河城校区 + franchise=1 加盟。
  // 00t_verify_127 只读核实：location/company 空但 address=「东莞市东城街道…星河城…」→ city 锁定东莞（旧 todo 因 location 空误判跳过）。
  // priceTier=1 标准档（用户拍板 2026-06-05）。priceTier 仅写 Campus 单字段、不影响已迁历史订单金额（逐字拷旧库）。
  // ⚠️ 复用 120 东莞直营已导入的东莞字典（school_dicts city=东莞 1024 条），无需用户再导字典——与 123/126/124/125（新城市先导字典）的最大区别。
  // 非 noiseOnly：155 学生含 22 条真实校名（混 QS83/ZW39 噪声 + 拼音码 DZSGMXX/莞师附小/附小/dongguanshi…）→ 走正常复核做透 SOP（类 123 西安）。
  127: {
    deptId: 127, priceTier: 1, franchise: 1,
    orgCode: "DGXHC", orgName: "东莞星河城校区", orgShortName: "东莞星河城", campusName: "东莞星河城",
    orgType: "franchisee", dataOwnership: "franchisee_only", city: "东莞",
    // 复核 filled 5（auto 3：东城虎英小 freq9/机关幼/高埗镇实验幼 + 人工 fix 2：莞师附小→东莞师范学校附属小学/中海未来全拼码）
    // discard 19（QS83+ZW39 噪声 + 民办园字典未收录 16 + 拼音首字母码 DZSGMXX/DZSDCXX + 附小裸名）。
    // dev 预演命中 13（==filled freq 之和 9+1+1+1+1，精确对账）。真实可救校名全数命中。门禁取 11（13×0.9）。lessons #252
    minSchoolHits: 11,
  },
};

export function getCampusConfig(deptId: number): CampusConfig {
  const c = CAMPUS_CONFIG[deptId];
  if (!c) {
    throw new Error(
      `campus-config 未配置 dept=${deptId}。请先在 campus-config.ts 添加该校区配置` +
        `（priceTier/franchise/orgCode 等），再运行迁移。`
    );
  }
  return c;
}

/** 是否直营（挂总部 HQ）；加盟走独立 org + 多租户隔离 */
export function isDirect(c: CampusConfig): boolean {
  return c.franchise === 0;
}

import { PrismaClient, AdjustType, LedgerEntryType } from "@prisma/client";
import { hash } from "bcryptjs";
import { createRequire } from "node:module";

// 课程目录种子（优惠政策 + 课程/SKU/期模板 + 系统配置）：单一真相源 prisma/seed-data/*.cjs，
// 与 prod seed-prod.cjs 共享同一批 .cjs。createRequire 在 ESM(tsx) 下加载 CommonJS 模块。
const requireCjs = createRequire(import.meta.url);
const { seedCatalog } = requireCjs("./seed-data/index.cjs") as {
  seedCatalog: (prisma: PrismaClient) => Promise<void>;
};

// M2.6 阶段 7（lessons #209 根治）：seed 走 superuser DIRECT_URL，避免 ems_app 非 superuser 连接
// 在 deny-by-default 下被 RLS policy 0 行阻断；fallback DATABASE_URL 保持向后兼容
const prisma = new PrismaClient({
  datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
});

// ============================================
// 工具函数
// ============================================

/** 随机整数 [min, max] */
function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/** 从数组中随机选一个 */
function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** 生成随机手机号 */
function randomMobile(): string {
  const prefixes = ["138", "139", "150", "151", "186", "187", "135", "136"];
  return pick(prefixes) + String(randInt(10000000, 99999999));
}

/** 生成唯一订单号 */
function orderNo(index: number): string {
  return `o${Date.now()}${String(index).padStart(4, "0")}`;
}

/** 生成唯一排课编号 */
function scheduleNo(index: number): string {
  return `s${Date.now()}${String(index).padStart(4, "0")}`;
}

/** 生成唯一考勤编号 */
function attendanceNo(index: number): string {
  return `a${Date.now()}${String(index).padStart(4, "0")}`;
}

/** 生成随机日期（过去 N 天内） */
function randomPastDate(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - randInt(0, days));
  return d;
}

/** 生成未来日期（未来 N 天内） */
function randomFutureDate(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + randInt(1, days));
  return d;
}

// 中国姓名生成
const SURNAMES = ["张", "李", "王", "刘", "陈", "杨", "赵", "黄", "周", "吴", "徐", "孙", "朱", "马", "胡", "郭", "林", "何", "高", "梁"];
const GIVEN_NAMES = ["欣怡", "子轩", "梓涵", "浩宇", "雨桐", "宇轩", "可馨", "诗涵", "皓轩", "梓萱", "一诺", "奕辰", "语桐", "雨泽", "思源", "沐阳", "芷晴", "昊然", "雅婷", "子墨", "若曦", "俊杰", "心怡", "博文", "嘉欣", "天佑", "文博", "子琪", "瑞霖", "紫萱", "铭轩", "佳琪", "宇航", "思彤", "浩然", "雅琪", "皓天", "梦琪", "志远", "诗雅", "睿智", "美琪", "文轩", "欣彤", "子豪", "若瑄", "逸飞", "佳怡", "宏达", "雪莹"];

function randomName(): string {
  return pick(SURNAMES) + pick(GIVEN_NAMES);
}

const CHANNELS = ["natural", "online", "offline", "referral", "partner", "telemarketing", "other"];
const CONTACT_TYPES = [1, 2, 3, 4];
const GENDERS = [1, 2];
const SEASON_TAGS = ["2025_fall", "2026_spring", "2026_summer", "2026_fall"];

async function main() {
  console.log("开始导入种子数据（含 50+ 测试数据）...\n");

  // ========================================
  // 0. HQ 总部 Organization（M2.6 多租户最顶层）
  // Why: 重置后必须先有 HQ，下游 13 张 RLS 业务表 organizationId 才能挂载；
  //   service 层禁止 UI 创建 code='HQ'，所以由 seed 兜底保证可用
  // ========================================
  const hqOrg = await prisma.organization.upsert({
    where: { code: "HQ" },
    update: {},
    create: {
      code: "HQ",
      name: "本乐戏剧教育总部",
      shortName: "总部",
      type: "direct",
      status: 1,
      dataOwnership: "hq_only",
    },
  });
  console.log(`✓ HQ 总部已就绪 (id=${hqOrg.id})`);

  // ========================================
  // 1. 角色定义
  // ========================================
  const roles = [
    { name: "超级管理员", code: "super_admin", description: "拥有所有权限", sort: 0 },
    { name: "校区管理员", code: "campus_admin", description: "管理单个校区的所有业务", sort: 1 },
    { name: "课程顾问", code: "sales", description: "负责线索跟进和订单创建", sort: 2 },
    { name: "教师", code: "teacher", description: "负责排课、考勤和作业", sort: 3 },
    { name: "前台", code: "receptionist", description: "负责来访登记和信息查询", sort: 4 },
    { name: "财务", code: "finance", description: "负责支付核对和对账", sort: 5 },
  ];

  for (const role of roles) {
    await prisma.role.upsert({
      where: { code: role.code },
      update: { name: role.name, description: role.description, sort: role.sort },
      create: role,
    });
  }
  console.log(`✓ 已导入 ${roles.length} 个角色`);

  // ========================================
  // 2. 校区数据
  // ========================================
  const campusData = [
    { name: "东莞东城校区", shortName: "东城", address: "东莞市东城区莞长路128号", contactName: "张校长", contactMobile: "13800001001" },
    { name: "东莞南城校区", shortName: "南城", address: "东莞市南城区鸿福路66号", contactName: "李校长", contactMobile: "13800001002" },
    { name: "东莞厚街校区", shortName: "厚街", address: "东莞市厚街镇康乐南路88号", contactName: "王主任", contactMobile: "13800001003" },
    { name: "东莞松山湖校区", shortName: "松山湖", address: "东莞市松山湖科技产业园区创新路12号", contactName: "赵主任", contactMobile: "13800001004" },
    { name: "深圳龙华校区", shortName: "龙华", address: "深圳市龙华区民治大道218号", contactName: "陈校长", contactMobile: "13800001005" },
    { name: "深圳福田校区", shortName: "福田", address: "深圳市福田区益田路58号", contactName: "刘校长", contactMobile: "13800001006" },
    { name: "广州天河校区", shortName: "天河", address: "广州市天河区体育西路103号", contactName: "黄主任", contactMobile: "13800001007" },
    { name: "佛山禅城校区", shortName: "禅城", address: "佛山市禅城区祖庙路33号", contactName: "周校长", contactMobile: "13800001008" },
    { name: "深圳宝安校区", shortName: "宝安", address: "深圳市宝安区新安街道前进路168号", contactName: "吴主任", contactMobile: "13800001009" },
    { name: "广州番禺校区", shortName: "番禺", address: "广州市番禺区市桥街道大北路99号", contactName: "郑校长", contactMobile: "13800001010" },
    { name: "东莞虎门校区", shortName: "虎门", address: "东莞市虎门镇太平路200号", contactName: "孙主任", contactMobile: "13800001011" },
    { name: "深圳南山校区", shortName: "南山", address: "深圳市南山区南海大道1063号", contactName: "林校长", contactMobile: "13800001012" },
    { name: "广州白云校区", shortName: "白云", address: "广州市白云区白云大道北368号", contactName: "何主任", contactMobile: "13800001013" },
    { name: "东莞长安校区", shortName: "长安", address: "东莞市长安镇长盛路55号", contactName: "马校长", contactMobile: "13800001014" },
    { name: "佛山南海校区", shortName: "南海", address: "佛山市南海区桂城街道桂澜路28号", contactName: "高主任", contactMobile: "13800001015" },
    { name: "广州海珠校区", shortName: "海珠", address: "广州市海珠区江南大道中88号", contactName: "梁校长", contactMobile: "13800001016" },
    { name: "深圳罗湖校区", shortName: "罗湖", address: "深圳市罗湖区深南东路2028号", contactName: "谢主任", contactMobile: "13800001017" },
    { name: "东莞莞城校区", shortName: "莞城", address: "东莞市莞城区旗峰路168号", contactName: "宋校长", contactMobile: "13800001018" },
    { name: "深圳龙岗校区", shortName: "龙岗", address: "深圳市龙岗区龙城广场路1号", contactName: "唐校长", contactMobile: "13800001019" },
    { name: "广州越秀校区", shortName: "越秀", address: "广州市越秀区中山四路316号", contactName: "韩主任", contactMobile: "13800001020" },
    { name: "东莞大朗校区", shortName: "大朗", address: "东莞市大朗镇富民南路56号", contactName: "冯校长", contactMobile: "13800001021" },
    { name: "佛山顺德校区", shortName: "顺德", address: "佛山市顺德区大良街道清晖路88号", contactName: "曹主任", contactMobile: "13800001022" },
    { name: "深圳光明校区", shortName: "光明", address: "深圳市光明区光明大街68号", contactName: "彭校长", contactMobile: "13800001023" },
    { name: "广州荔湾校区", shortName: "荔湾", address: "广州市荔湾区康王路388号", contactName: "邓主任", contactMobile: "13800001024" },
    { name: "东莞常平校区", shortName: "常平", address: "东莞市常平镇东兴路198号", contactName: "许校长", contactMobile: "13800001025" },
    { name: "深圳坪山校区", shortName: "坪山", address: "深圳市坪山区坪山大道333号", contactName: "傅主任", contactMobile: "13800001026" },
    { name: "广州黄埔校区", shortName: "黄埔", address: "广州市黄埔区开创大道688号", contactName: "沈校长", contactMobile: "13800001027" },
    { name: "佛山三水校区", shortName: "三水", address: "佛山市三水区西南街道文锋西路28号", contactName: "曾主任", contactMobile: "13800001028" },
    { name: "东莞塘厦校区", shortName: "塘厦", address: "东莞市塘厦镇花园街58号", contactName: "吕校长", contactMobile: "13800001029" },
    { name: "深圳盐田校区", shortName: "盐田", address: "深圳市盐田区海景二路1018号", contactName: "苏主任", contactMobile: "13800001030" },
    { name: "广州花都校区", shortName: "花都", address: "广州市花都区新华街道公益大道36号", contactName: "卢校长", contactMobile: "13800001031" },
    { name: "东莞凤岗校区", shortName: "凤岗", address: "东莞市凤岗镇雁田路99号", contactName: "蒋主任", contactMobile: "13800001032" },
    { name: "佛山高明校区", shortName: "高明", address: "佛山市高明区荷城街道文华路128号", contactName: "蔡校长", contactMobile: "13800001033" },
    { name: "深圳大鹏校区", shortName: "大鹏", address: "深圳市大鹏新区葵涌街道金业大道88号", contactName: "丁主任", contactMobile: "13800001034" },
    { name: "广州增城校区", shortName: "增城", address: "广州市增城区荔城街道荔乡路56号", contactName: "魏校长", contactMobile: "13800001035" },
    { name: "东莞樟木头校区", shortName: "樟木头", address: "东莞市樟木头镇樟罗路168号", contactName: "薛主任", contactMobile: "13800001036" },
    { name: "东莞清溪校区", shortName: "清溪", address: "东莞市清溪镇香芒中路88号", contactName: "叶校长", contactMobile: "13800001037" },
    { name: "广州从化校区", shortName: "从化", address: "广州市从化区街口街道新城路68号", contactName: "阎主任", contactMobile: "13800001038" },
    { name: "深圳福永校区", shortName: "福永", address: "深圳市宝安区福永街道福园路128号", contactName: "余校长", contactMobile: "13800001039" },
    { name: "东莞石龙校区", shortName: "石龙", address: "东莞市石龙镇中山东路200号", contactName: "潘主任", contactMobile: "13800001040" },
    { name: "佛山狮山校区", shortName: "狮山", address: "佛山市南海区狮山镇博爱路66号", contactName: "杜校长", contactMobile: "13800001041" },
    { name: "广州南沙校区", shortName: "南沙", address: "广州市南沙区进港大道36号", contactName: "戴主任", contactMobile: "13800001042" },
    { name: "东莞石碣校区", shortName: "石碣", address: "东莞市石碣镇崇焕中路88号", contactName: "夏校长", contactMobile: "13800001043" },
    { name: "深圳沙井校区", shortName: "沙井", address: "深圳市宝安区沙井街道壆岗路56号", contactName: "钟主任", contactMobile: "13800001044" },
    { name: "东莞寮步校区", shortName: "寮步", address: "东莞市寮步镇香市路128号", contactName: "田校长", contactMobile: "13800001045" },
    { name: "广州天河北校区", shortName: "天河北", address: "广州市天河区天河北路368号", contactName: "任主任", contactMobile: "13800001046" },
    { name: "深圳西乡校区", shortName: "西乡", address: "深圳市宝安区西乡街道宝源路66号", contactName: "姜校长", contactMobile: "13800001047" },
    { name: "东莞横沥校区", shortName: "横沥", address: "东莞市横沥镇中山路200号", contactName: "范主任", contactMobile: "13800001048" },
    { name: "佛山大沥校区", shortName: "大沥", address: "佛山市南海区大沥镇盐步大道88号", contactName: "方校长", contactMobile: "13800001049" },
    { name: "广州萝岗校区", shortName: "萝岗", address: "广州市黄埔区科学大道中166号", contactName: "石主任", contactMobile: "13800001050" },
  ];

  const campuses: { id: string; name: string }[] = [];
  for (let i = 0; i < campusData.length; i++) {
    const campus = await prisma.campus.upsert({
      where: { id: `campus_${i + 1}` },
      update: { name: campusData[i].name, shortName: campusData[i].shortName, address: campusData[i].address, contactName: campusData[i].contactName, contactMobile: campusData[i].contactMobile },
      create: {
        id: `campus_${i + 1}`,
        name: campusData[i].name,
        shortName: campusData[i].shortName,
        address: campusData[i].address,
        contactName: campusData[i].contactName,
        contactMobile: campusData[i].contactMobile,
        sort: i,
        organizationId: hqOrg.id,
      },
    });
    campuses.push(campus);
  }
  console.log(`✓ 已导入 ${campuses.length} 个校区`);

  // ========================================
  // 3. 系统用户（管理员 + 销售 + 教师）
  // ========================================
  const passwordHash = await hash("abc123", 12);
  const superAdminRole = await prisma.role.findUnique({ where: { code: "super_admin" } });
  const salesRole = await prisma.role.findUnique({ where: { code: "sales" } });
  const teacherRole = await prisma.role.findUnique({ where: { code: "teacher" } });

  // 管理员（username 已改为 partial unique，upsert 不再适用）
  const existingAdmin = await prisma.user.findFirst({ where: { username: "admin", deletedAt: null } });
  const admin = existingAdmin
    ? existingAdmin
    : await prisma.user.create({
        data: {
          username: "admin",
          passwordHash,
          nickname: "系统管理员",
          mobile: "13600000000",
          campusId: campuses[0].id,
        },
      });
  if (superAdminRole) {
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: superAdminRole.id } },
      update: {},
      create: { userId: admin.id, roleId: superAdminRole.id },
    });
  }
  // super_admin 无需 UserCampus（代码中自动跨所有校区）

  // 销售顾问（每校区 1 名）
  const salesUsers: { id: string; campusId: string }[] = [];
  for (let i = 0; i < campuses.length; i++) {
    const username = `sales_${i + 1}`;
    const existing = await prisma.user.findFirst({ where: { username, deletedAt: null } });
    const user = existing
      ? existing
      : await prisma.user.create({
          data: {
            username,
            passwordHash,
            nickname: `${campusData[i].shortName}顾问`,
            mobile: `1370000${String(i + 1).padStart(4, "0")}`,
            campusId: campuses[i].id,
          },
        });
    if (salesRole) {
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: salesRole.id } },
        update: {},
        create: { userId: user.id, roleId: salesRole.id },
      });
    }
    // 写入 UserCampus 关联
    await prisma.userCampus.upsert({
      where: { userId_campusId: { userId: user.id, campusId: campuses[i].id } },
      update: {},
      create: { userId: user.id, campusId: campuses[i].id },
    });
    salesUsers.push({ id: user.id, campusId: campuses[i].id });
  }

  // 教师（每校区 2 名）
  const teacherUsers: { id: string; campusId: string }[] = [];
  for (let i = 0; i < campuses.length; i++) {
    for (let j = 0; j < 2; j++) {
      const username = `teacher_${i + 1}_${j + 1}`;
      const existingT = await prisma.user.findFirst({ where: { username, deletedAt: null } });
      const user = existingT
        ? existingT
        : await prisma.user.create({
        data: {
          username,
          passwordHash,
          nickname: `${campusData[i].shortName}教师${j + 1}`,
          mobile: `1380000${String(i * 2 + j + 1).padStart(4, "0")}`,
          campusId: campuses[i].id,
        },
      });
      if (teacherRole) {
        await prisma.userRole.upsert({
          where: { userId_roleId: { userId: user.id, roleId: teacherRole.id } },
          update: {},
          create: { userId: user.id, roleId: teacherRole.id },
        });
      }
      // 写入 UserCampus 关联
      await prisma.userCampus.upsert({
        where: { userId_campusId: { userId: user.id, campusId: campuses[i].id } },
        update: {},
        create: { userId: user.id, campusId: campuses[i].id },
      });
      teacherUsers.push({ id: user.id, campusId: campuses[i].id });
    }
  }
  console.log(`✓ 已创建 1 管理员 + ${salesUsers.length} 销售 + ${teacherUsers.length} 教师`);

  // ========================================
  // 3.1 RBAC 专用测试用户（mustChangePassword: false，密码固定 abc123）
  // 用于 E2E 测试可重复运行，不影响现有业务用户
  // ========================================
  const testUsers = [
    { username: "test_sales", nickname: "测试顾问", campusId: campuses[0].id, roleCode: "sales" },
    { username: "test_teacher", nickname: "测试教师", campusId: campuses[0].id, roleCode: "teacher" },
    { username: "test_sales_5", nickname: "测试顾问5", campusId: campuses[4].id, roleCode: "sales" },
  ];

  for (const tu of testUsers) {
    const role = await prisma.role.findUnique({ where: { code: tu.roleCode } });
    const existing = await prisma.user.findFirst({ where: { username: tu.username, deletedAt: null } });
    const user = existing
      ? existing
      : await prisma.user.create({
          data: {
            username: tu.username,
            passwordHash,
            nickname: tu.nickname,
            mobile: `199${tu.username.replace(/[^0-9]/g, "").padStart(8, "0")}`,
            campusId: tu.campusId,
            mustChangePassword: false,
          },
        });
    if (role) {
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
    }
    await prisma.userCampus.upsert({
      where: { userId_campusId: { userId: user.id, campusId: tu.campusId } },
      update: {},
      create: { userId: user.id, campusId: tu.campusId },
    });
  }
  console.log(`✓ 已创建 ${testUsers.length} 个 RBAC 专用测试用户`);

  // ========================================
  // 4. 课程分类 + 课程 + SKU
  // ========================================
  const categories = [
    { id: "cat_drama", name: "戏剧表演", sort: 0 },
    { id: "cat_english", name: "英语", sort: 1 },
    { id: "cat_dance", name: "舞蹈", sort: 2 },
    { id: "cat_music", name: "音乐", sort: 3 },
    { id: "cat_art", name: "美术", sort: 4 },
    { id: "cat_sports", name: "体育", sort: 5 },
  ];

  for (const cat of categories) {
    await prisma.courseCategory.upsert({
      where: { id: cat.id },
      update: { name: cat.name, sort: cat.sort },
      create: cat,
    });
  }

  // 每分类 3 门课程，每课程 2 个 SKU
  const courseNames: Record<string, string[]> = {
    cat_drama: ["英文戏剧启蒙", "中文戏剧表演", "音乐剧基础"],
    cat_english: ["自然拼读", "绘本阅读", "口语交际"],
    cat_dance: ["芭蕾启蒙", "中国舞", "街舞入门"],
    cat_music: ["钢琴入门", "声乐基础", "尤克里里"],
    cat_art: ["创意美术", "素描基础", "水彩画"],
    cat_sports: ["篮球训练营", "跆拳道", "游泳课"],
  };

  const allCourses: { id: string; name: string; categoryId: string }[] = [];
  const allSkus: { id: string; courseId: string; price: number; period: number }[] = [];

  for (const cat of categories) {
    const names = courseNames[cat.id];
    for (let i = 0; i < names.length; i++) {
      const courseId = `course_${cat.id}_${i}`;
      const course = await prisma.course.upsert({
        where: { id: courseId },
        update: { name: names[i] },
        create: {
          id: courseId,
          name: names[i],
          categoryId: cat.id,
          seasonTag: pick(SEASON_TAGS),
          description: `${names[i]}课程，适合 4-12 岁学生`,
          status: 1,
          sort: i,
        },
      });
      allCourses.push(course);

      // 两种 SKU：标准包 + 优惠包
      const skuConfigs = [
        { name: "16课时标准包", price: 320000, period: 16 },
        { name: "32课时优惠包", price: 560000, period: 32 },
      ];
      for (let j = 0; j < skuConfigs.length; j++) {
        const skuId = `sku_${courseId}_${j}`;
        await prisma.courseSku.upsert({
          where: { id: skuId },
          update: {},
          create: {
            id: skuId,
            courseId: course.id,
            name: skuConfigs[j].name,
            price: skuConfigs[j].price,
            period: skuConfigs[j].period,
            status: 1,
          },
        });
        allSkus.push({ id: skuId, courseId: course.id, ...skuConfigs[j] });
      }
    }
  }
  console.log(`✓ 已导入 ${categories.length} 分类 + ${allCourses.length} 课程 + ${allSkus.length} SKU（通用占位）`);

  // ========================================
  // 4.1 课程目录种子（真实业务课程，独立于上面的通用占位课程）
  // rolling/multi-seasonal 双课程体系 + 招新/续费优惠政策 + 续费门槛/月目标
  // 单一真相源 prisma/seed-data/*.cjs，与 prod seed-prod.cjs 共享；语义固定 id 幂等
  // ========================================
  await seedCatalog(prisma);

  // ========================================
  // 5. 字典数据
  // ========================================
  const dictionaries = [
    { dictType: "follow_up_progress", label: "首咨新增", value: "1", sort: 0 },
    { dictType: "follow_up_progress", label: "跟进中", value: "2", sort: 1 },
    { dictType: "follow_up_progress", label: "已约访", value: "3", sort: 2 },
    { dictType: "follow_up_progress", label: "已到访", value: "4", sort: 3 },
    { dictType: "follow_up_progress", label: "已成交", value: "5", sort: 4 },
    { dictType: "follow_up_progress", label: "无效线索", value: "6", sort: 5 },
    { dictType: "follow_up_progress", label: "流失", value: "7", sort: 6 },
    { dictType: "lead_channel", label: "自然到访", value: "natural", sort: 0 },
    { dictType: "lead_channel", label: "线上推广", value: "online", sort: 1 },
    { dictType: "lead_channel", label: "线下活动", value: "offline", sort: 2 },
    { dictType: "lead_channel", label: "转介绍", value: "referral", sort: 3 },
    { dictType: "lead_channel", label: "合作渠道", value: "partner", sort: 4 },
    { dictType: "lead_channel", label: "电销", value: "telemarketing", sort: 5 },
    { dictType: "lead_channel", label: "其他", value: "other", sort: 6 },
    { dictType: "contact_type", label: "电话", value: "1", sort: 0 },
    { dictType: "contact_type", label: "微信", value: "2", sort: 1 },
    { dictType: "contact_type", label: "到访", value: "3", sort: 2 },
    { dictType: "contact_type", label: "面谈", value: "4", sort: 3 },
    { dictType: "gender", label: "男", value: "1", sort: 0 },
    { dictType: "gender", label: "女", value: "2", sort: 1 },
    { dictType: "order_status", label: "待支付", value: "0", sort: 0 },
    { dictType: "order_status", label: "已支付", value: "10", sort: 1 },
    { dictType: "order_status", label: "已完成", value: "20", sort: 2 },
    { dictType: "order_status", label: "已取消", value: "30", sort: 3 },
    { dictType: "attendance_status", label: "到课", value: "1", sort: 0 },
    { dictType: "attendance_status", label: "迟到", value: "2", sort: 1 },
    { dictType: "attendance_status", label: "请假", value: "3", sort: 2 },
    { dictType: "attendance_status", label: "缺课", value: "4", sort: 3 },
    { dictType: "season_tag", label: "2025秋季", value: "2025_fall", sort: 0 },
    { dictType: "season_tag", label: "2026春季", value: "2026_spring", sort: 1 },
    { dictType: "season_tag", label: "2026暑假", value: "2026_summer", sort: 2 },
    { dictType: "season_tag", label: "2026秋季", value: "2026_fall", sort: 3 },
    { dictType: "concession_type", label: "满减", value: "1", sort: 0 },
    { dictType: "concession_type", label: "折扣", value: "2", sort: 1 },
    { dictType: "adjust_status", label: "待审核", value: "1", sort: 0 },
    { dictType: "adjust_status", label: "已通过", value: "2", sort: 1 },
    { dictType: "adjust_status", label: "已拒绝", value: "3", sort: 2 },
    { dictType: "parent_relation", label: "爸爸", value: "father", sort: 0 },
    { dictType: "parent_relation", label: "妈妈", value: "mother", sort: 1 },
    { dictType: "parent_relation", label: "爷爷", value: "grandfather", sort: 2 },
    { dictType: "parent_relation", label: "奶奶", value: "grandmother", sort: 3 },
    { dictType: "parent_relation", label: "其他", value: "other", sort: 4 },
    // 课程级别（与 Class.level 字段对应，value 就是 Class.level 字符串）
    { dictType: "class_level", label: "KP1", value: "KP1", sort: 1 },
    { dictType: "class_level", label: "KP2", value: "KP2", sort: 2 },
    { dictType: "class_level", label: "KP3", value: "KP3", sort: 3 },
    { dictType: "class_level", label: "SD1", value: "SD1", sort: 4 },
    { dictType: "class_level", label: "SD1E", value: "SD1E", sort: 5 },
    { dictType: "class_level", label: "SD2", value: "SD2", sort: 6 },
    { dictType: "class_level", label: "LD1", value: "LD1", sort: 7 },
    { dictType: "class_level", label: "LD1E", value: "LD1E", sort: 8 },
    { dictType: "class_level", label: "LD2", value: "LD2", sort: 9 },
    { dictType: "class_level", label: "TL1", value: "TL1", sort: 10 },
    { dictType: "class_level", label: "TL2", value: "TL2", sort: 11 },
    { dictType: "class_level", label: "TL3", value: "TL3", sort: 12 },
  ];

  await prisma.dictionary.deleteMany({});
  await prisma.dictionary.createMany({ data: dictionaries });
  console.log(`✓ 已导入 ${dictionaries.length} 条字典数据`);

  // ========================================
  // 6. 学生 + 线索 (60 条)
  // ========================================
  const STUDENT_COUNT = 60;
  const studentIds: string[] = [];
  const leadIds: string[] = [];

  for (let i = 0; i < STUDENT_COUNT; i++) {
    const campus = pick(campuses);
    const sales = salesUsers.find((s) => s.campusId === campus.id) || pick(salesUsers);
    const name = randomName();
    const mobile = randomMobile();
    const gender = pick(GENDERS);
    const progress = randInt(1, 7);

    // 检查是否已存在（幂等）
    const existingStudent = await prisma.student.findFirst({
      where: { name, mobile },
    });

    if (existingStudent) {
      studentIds.push(existingStudent.id);
      const existingLead = await prisma.lead.findFirst({ where: { studentId: existingStudent.id } });
      if (existingLead) leadIds.push(existingLead.id);
      continue;
    }

    const student = await prisma.student.create({
      data: {
        name,
        nickname: name.substring(1),
        mobile,
        gender,
        birthday: new Date(randInt(2014, 2021), randInt(0, 11), randInt(1, 28)),
        campusId: campus.id,
        organizationId: hqOrg.id,
      },
    });
    studentIds.push(student.id);

    // 创建关联详情
    await prisma.studentDetail.create({
      data: {
        studentId: student.id,
        parentName: pick(SURNAMES) + pick(["先生", "女士"]),
        parentRelation: pick(["father", "mother"]),
        grade: `${randInt(1, 6)}年级`,
      },
    });

    // 创建线索
    const lead = await prisma.lead.create({
      data: {
        studentId: student.id,
        campusId: campus.id,
        channel: pick(CHANNELS),
        followUpProgress: progress,
        intention: randInt(1, 5),
        salesUserId: sales.id,
        createdAt: randomPastDate(180),
        organizationId: hqOrg.id,
      },
    });
    leadIds.push(lead.id);
  }
  console.log(`✓ 已创建 ${studentIds.length} 学生 + ${leadIds.length} 线索`);

  // ========================================
  // 7. 跟进记录 (60 条)
  // ========================================
  const FOLLOWUP_COUNT = 60;
  for (let i = 0; i < FOLLOWUP_COUNT; i++) {
    const studentId = pick(studentIds);
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { campusId: true, lead: { select: { id: true } } } });
    if (!student?.campusId) continue;

    await prisma.followUp.create({
      data: {
        studentId,
        leadId: student.lead?.id,
        campusId: student.campusId,
        contactType: pick(CONTACT_TYPES),
        intention: randInt(1, 5),
        followUpProgress: randInt(1, 5),
        detail: `第 ${i + 1} 次跟进：${pick(["电话沟通了解需求", "微信发送课程介绍", "家长来校参观咨询", "面谈讨论课程方案", "约定体验课时间", "发送优惠活动信息"])}`,
        result: pick(["有意向，继续跟进", "已约访", "暂无意向", "考虑中", "已报名"]),
        followTime: randomPastDate(90),
        booked: Math.random() > 0.6,
        createdById: pick(salesUsers).id,
        createdAt: randomPastDate(90),
      },
    });
  }
  console.log(`✓ 已创建 ${FOLLOWUP_COUNT} 条跟进记录`);

  // ========================================
  // 8. 到访记录 (55 条)
  // ========================================
  const VISIT_COUNT = 55;
  for (let i = 0; i < VISIT_COUNT; i++) {
    const studentId = pick(studentIds);
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { campusId: true, lead: { select: { id: true } } } });
    if (!student?.campusId) continue;

    await prisma.visit.create({
      data: {
        studentId,
        leadId: student.lead?.id,
        campusId: student.campusId,
        visitedTime: randomPastDate(90),
        validTurn: Math.random() > 0.3,
        parentName: pick(SURNAMES) + pick(["先生", "女士"]),
        parentRelation: pick(["father", "mother", "grandfather", "grandmother"]),
        remark: pick(["体验课后很满意", "需要再考虑", "已确认报名意向", "对价格有疑虑", "孩子很喜欢"]),
        createdById: pick(salesUsers).id,
        createdAt: randomPastDate(90),
        organizationId: hqOrg.id,
      },
    });
  }
  console.log(`✓ 已创建 ${VISIT_COUNT} 条到访记录`);

  // ========================================
  // 9. 教室 (每校区 7 间，共 56 间)
  // ========================================
  const classroomNames = ["A 教室", "B 教室", "C 教室", "D 教室", "E 教室", "F 教室", "G 教室"];
  const allClassrooms: { id: string; campusId: string }[] = [];

  for (const campus of campuses) {
    for (let i = 0; i < 7; i++) {
      const id = `room_${campus.id}_${i}`;
      const room = await prisma.classroom.upsert({
        where: { id },
        update: {},
        create: {
          id,
          name: classroomNames[i],
          campusId: campus.id,
          maxStudent: randInt(15, 30),
          maxOccupancy: randInt(20, 40),
          status: 1,
          sort: i,
        },
      });
      allClassrooms.push(room);
    }
  }
  console.log(`✓ 已创建 ${allClassrooms.length} 间教室`);

  // ========================================
  // 10. 班级 (55 个)
  // ========================================
  const CLASS_COUNT = 55;
  const allClasses: { id: string; campusId: string; courseId: string }[] = [];

  for (let i = 0; i < CLASS_COUNT; i++) {
    const campus = pick(campuses);
    const course = pick(allCourses);
    const classroom = allClassrooms.find((r) => r.campusId === campus.id) || pick(allClassrooms);
    const teacher = teacherUsers.find((t) => t.campusId === campus.id) || pick(teacherUsers);
    const classNo = `CLS${String(i + 1).padStart(4, "0")}`;

    const existing = await prisma.class.findUnique({ where: { no: classNo } });
    if (existing) {
      allClasses.push({ id: existing.id, campusId: campus.id, courseId: course.id });
      continue;
    }

    const cls = await prisma.class.create({
      data: {
        no: classNo,
        name: `${course.name}-${String(i + 1).padStart(2, "0")}班`,
        campusId: campus.id,
        courseId: course.id,
        categoryId: course.categoryId,
        classroomId: classroom.id,
        seasonTag: pick(SEASON_TAGS),
        deduct: 1,
        maxStudent: randInt(10, 25),
        status: 1,
        organizationId: hqOrg.id,
      },
    });

    // 关联教师
    await prisma.classTeacher.create({
      data: { classId: cls.id, userId: teacher.id, type: 1 },
    }).catch(() => {}); // 忽略重复

    allClasses.push({ id: cls.id, campusId: campus.id, courseId: course.id });
  }
  console.log(`✓ 已创建 ${allClasses.length} 个班级`);

  // ========================================
  // 11. 订单 (100 笔) + 课时
  // ========================================
  const ORDER_COUNT = 100;
  const paidOrders: { id: string; studentId: string; campusId: string }[] = [];

  for (let i = 0; i < ORDER_COUNT; i++) {
    const studentId = studentIds[i % studentIds.length];
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { campusId: true, lead: { select: { id: true } } } });
    if (!student?.campusId) continue;

    const sku = pick(allSkus);
    const course = allCourses.find((c) => c.id === sku.courseId)!;
    const status = pick([0, 10, 10, 10, 10, 20]); // 80% 已支付
    const no = orderNo(i);

    const order = await prisma.order.create({
      data: {
        no,
        status,
        studentId,
        leadId: student.lead?.id,
        campusId: student.campusId,
        sellerId: pick(salesUsers).id,
        totalPrice: sku.price,
        discountPrice: randInt(0, 5000),
        adjustPrice: 0,
        walletPrice: 0, // 历史字段保留
        payPrice: sku.price - randInt(0, 5000),
        payTime: status >= 10 ? randomPastDate(60) : null,
        createdAt: randomPastDate(90),
        organizationId: hqOrg.id,
        items: {
          create: {
            courseId: course.id,
            skuId: sku.id,
            courseName: course.name,
            skuName: sku.period + "课时",
            period: sku.period,
            seasonTag: pick(SEASON_TAGS),
            originalPrice: sku.price,
            payPrice: sku.price,
          },
        },
      },
    });

    // 已支付的订单生成课时
    if (status >= 10) {
      paidOrders.push({ id: order.id, studentId, campusId: student.campusId });

      const classHour = await prisma.classHour.create({
        data: {
          studentId,
          campusId: student.campusId,
          leadId: student.lead?.id,
          orderId: order.id,
          courseId: course.id,
          rootCategoryId: course.categoryId,
          seasonTag: pick(SEASON_TAGS),
          period: sku.period,
          periodRemains: sku.period - randInt(0, 5),
          tuition: sku.price,
          tuitionRemains: sku.price - randInt(0, 50000),
          unitPrice: Math.floor(sku.price / sku.period),
          organizationId: hqOrg.id,
        },
      });

      // 写入 Ledger
      await prisma.classHourLedger.create({
        data: {
          classHourId: classHour.id,
          entryType: LedgerEntryType.PURCHASE,
          delta: sku.period,
          balanceAfter: sku.period,
          sourceType: "order",
          sourceId: order.id,
          description: `购课 ${course.name} ${sku.period} 课时`,
          operatorId: pick(salesUsers).id,
        },
      });
    }
  }
  console.log(`✓ 已创建 ${ORDER_COUNT} 笔订单 + ${paidOrders.length} 条课时`);

  // ========================================
  // 12. 排课 (60 条)
  // ========================================
  const SCHEDULE_COUNT = 60;
  const allSchedules: { id: string; classId: string; campusId: string }[] = [];

  for (let i = 0; i < SCHEDULE_COUNT; i++) {
    const cls = pick(allClasses);
    const teacher = teacherUsers.find((t) => t.campusId === cls.campusId) || pick(teacherUsers);
    const classroom = allClassrooms.find((r) => r.campusId === cls.campusId) || pick(allClassrooms);
    const date = new Date();
    date.setDate(date.getDate() + randInt(-30, 30));
    const startHour = randInt(9, 17);
    const no = scheduleNo(i);

    const schedule = await prisma.schedule.create({
      data: {
        no,
        classId: cls.id,
        campusId: cls.campusId,
        scheduleDate: date,
        startTime: `${String(startHour).padStart(2, "0")}:00`,
        endTime: `${String(startHour + 1).padStart(2, "0")}:30`,
        teacherId: teacher.id,
        classroomId: classroom.id,
        deduct: 1,
        status: date < new Date() ? 1 : 0, // 过去的已完成
        organizationId: hqOrg.id,
      },
    });
    allSchedules.push(schedule);
  }
  console.log(`✓ 已创建 ${SCHEDULE_COUNT} 条排课`);

  // ========================================
  // 13. 优惠码 (55 条)
  // ========================================
  const CODE_COUNT = 55;
  const batchId = `batch_${Date.now()}`;

  for (let i = 0; i < CODE_COUNT; i++) {
    const code = `E2E${String(i + 1).padStart(5, "0")}`;
    await prisma.promotionCode.upsert({
      where: { code },
      update: {},
      create: {
        code,
        batchId,
        campusId: pick(campuses).id,
        managerId: pick(salesUsers).id,
        concessionType: 1,
        fullAmount: pick([100000, 200000, 300000]),
        deductAmount: pick([10000, 20000, 50000]),
        endDate: randomFutureDate(180),
        status: i < 50 ? 1 : 2, // 前 50 个待使用，后 5 个已使用
      },
    });
  }
  console.log(`✓ 已创建 ${CODE_COUNT} 条优惠码`);

  // ========================================
  // 15. 组合优惠 (55 条)
  // ========================================
  const COMBINATION_COUNT = 55;
  const combNames = ["新学期", "暑假", "双十一", "寒假", "开学季", "国庆", "元旦", "春季", "秋季", "周年庆"];
  for (let i = 0; i < COMBINATION_COUNT; i++) {
    const campus = pick(campuses);
    const combId = `comb_${i + 1}`;
    const comb = await prisma.combination.upsert({
      where: { id: combId },
      update: {},
      create: {
        id: combId,
        name: `${pick(combNames)}组合优惠 ${i + 1}`,
        campusId: campus.id,
        status: pick([1, 1, 1, 0]), // 75% 启用
        startTime: randomPastDate(60),
        endTime: randomFutureDate(120),
      },
    });

    // 每个组合关联 2-3 个 SKU
    const skuCount = randInt(2, 3);
    const usedSkuIds = new Set<string>();
    for (let j = 0; j < skuCount; j++) {
      const sku = pick(allSkus);
      if (usedSkuIds.has(sku.id)) continue;
      usedSkuIds.add(sku.id);
      await prisma.combinationSku.create({
        data: {
          combinationId: comb.id,
          skuId: sku.id,
          combinationPrice: Math.floor(sku.price * 0.85),
        },
      }).catch(() => {}); // 忽略重复
    }
  }
  console.log(`✓ 已创建 ${COMBINATION_COUNT} 条组合优惠`);

  // ========================================
  // 16. 优惠券模板 (8 条) + 优惠券 (50 条)
  // ========================================
  const templateConfigs = [
    { name: "新生满 1000 减 100", concessionType: 1, fullAmount: 100000, deductAmount: 10000 },
    { name: "新生满 2000 减 300", concessionType: 1, fullAmount: 200000, deductAmount: 30000 },
    { name: "老生续费九折", concessionType: 2, fullAmount: 0, deductAmount: 0, discount: 0.9 },
    { name: "暑假特惠满 3000 减 500", concessionType: 1, fullAmount: 300000, deductAmount: 50000 },
    { name: "转介绍满 1000 减 200", concessionType: 1, fullAmount: 100000, deductAmount: 20000 },
    { name: "寒假特惠八五折", concessionType: 2, fullAmount: 0, deductAmount: 0, discount: 0.85 },
    { name: "生日优惠满 500 减 100", concessionType: 1, fullAmount: 50000, deductAmount: 10000 },
    { name: "国庆活动满 2000 减 200", concessionType: 1, fullAmount: 200000, deductAmount: 20000 },
  ];

  const templateIds: string[] = [];
  for (let i = 0; i < templateConfigs.length; i++) {
    const tplId = `tpl_${i + 1}`;
    const cfg = templateConfigs[i];
    await prisma.couponTemplate.upsert({
      where: { id: tplId },
      update: {},
      create: {
        id: tplId,
        name: cfg.name,
        campusId: pick(campuses).id,
        lifespanType: 1,
        startDate: randomPastDate(30),
        endDate: randomFutureDate(90),
        concessionType: cfg.concessionType,
        fullAmount: cfg.fullAmount,
        deductAmount: cfg.deductAmount,
        discount: cfg.discount,
      },
    });
    templateIds.push(tplId);
  }

  // 为部分学生发券
  let couponCount = 0;
  for (let i = 0; i < 50; i++) {
    const studentId = pick(studentIds);
    const tplId = pick(templateIds);
    const tpl = templateConfigs[templateIds.indexOf(tplId)];

    await prisma.coupon.create({
      data: {
        templateId: tplId,
        name: tpl.name,
        studentId,
        campusId: pick(campuses).id,
        status: pick([1, 1, 1, 2, 3]), // 60% 待使用
        startDate: randomPastDate(30),
        endDate: randomFutureDate(90),
        concessionType: tpl.concessionType,
        fullAmount: tpl.fullAmount,
        deductAmount: tpl.deductAmount,
        discount: tpl.discount,
      },
    });
    couponCount++;
  }
  console.log(`✓ 已创建 ${templateConfigs.length} 优惠券模板 + ${couponCount} 张优惠券`);

  // ========================================
  // 17. 支付记录（为已支付订单创建）
  // ========================================
  let paymentCount = 0;
  for (const order of paidOrders) {
    const existing = await prisma.payment.findUnique({ where: { orderId: order.id } });
    if (existing) continue;

    await prisma.payment.create({
      data: {
        no: `PAY${Date.now()}${String(paymentCount).padStart(4, "0")}`,
        orderId: order.id,
        price: randInt(100000, 600000),
        status: 10,
        channelCode: pick(["wechat", "alipay", "cash", "supervise"]),
        successTime: randomPastDate(60),
        organizationId: hqOrg.id,
      },
    });
    paymentCount++;
  }
  console.log(`✓ 已创建 ${paymentCount} 条支付记录`);

  // ========================================
  // 18. 合同记录 (为已支付订单创建)
  // ========================================
  let agreementCount = 0;
  for (const order of paidOrders) {
    const orderData = await prisma.order.findUnique({
      where: { id: order.id },
      include: { student: true, items: { include: { course: true } } },
    });
    if (!orderData) continue;

    const agreementNo = `AGR${Date.now()}${String(agreementCount).padStart(4, "0")}`;
    await prisma.agreement.create({
      data: {
        orderId: order.id,
        agreementNo,
        status: pick([0, 1, 1, 1]), // 75% 已签署
        studentName: orderData.student?.name,
        parentName: pick(SURNAMES) + pick(["先生", "女士"]),
        parentMobile: randomMobile(),
        courseName: orderData.items[0]?.courseName || "课程",
        totalPeriod: orderData.items[0]?.period || 16,
        totalAmount: orderData.payPrice,
        createdAt: randomPastDate(60),
        organizationId: hqOrg.id,
      },
    });
    agreementCount++;
  }
  console.log(`✓ 已创建 ${agreementCount} 条合同记录`);

  // ========================================
  // 19. 退款记录 (55 条)
  // ========================================
  const REFUND_COUNT = 55;
  const allPayments = await prisma.payment.findMany({ take: REFUND_COUNT });
  let refundCount = 0;
  for (let i = 0; i < Math.min(REFUND_COUNT, allPayments.length); i++) {
    const payment = allPayments[i];
    await prisma.refund.create({
      data: {
        no: `REF${Date.now()}${String(i).padStart(4, "0")}`,
        paymentId: payment.id,
        refundPrice: Math.floor(payment.price * pick([0.2, 0.3, 0.5, 0.8, 1.0])),
        reason: pick(["学生转学", "课程不满意", "家长申请退费", "搬家无法继续", "重复缴费退回", "课程取消退费"]),
        status: pick([0, 10, 10, 10, 20]), // 60% 已退款
        successTime: Math.random() > 0.4 ? randomPastDate(30) : null,
        createdAt: randomPastDate(60),
        organizationId: hqOrg.id,
      },
    });
    refundCount++;
  }
  console.log(`✓ 已创建 ${refundCount} 条退款记录`);

  // ========================================
  // 20. 监管核对记录 (55 条)
  // ========================================
  const SUPERVISE_COUNT = 55;
  for (let i = 0; i < SUPERVISE_COUNT; i++) {
    const order = pick(paidOrders);
    const orderData = await prisma.order.findUnique({ where: { id: order.id }, select: { no: true } });
    await prisma.supervisePay.create({
      data: {
        orderId: order.id,
        campusId: order.campusId,
        orderNo: orderData?.no || `ORD${i}`,
        paymentNo: `SP${Date.now()}${String(i).padStart(4, "0")}`,
        payTime: randomPastDate(60),
        payPrice: randInt(100000, 600000),
        platform: pick(["supervise_wechat", "supervise_alipay"]),
        platformName: pick(["微信监管", "支付宝监管"]),
        sellerId: pick(salesUsers).id,
        sellerName: pick(campusData).shortName + "顾问",
        checkStatus: pick([1, 1, 2, 2, 2, 3]), // 50% 已通过
        content: pick(["线上缴费", "现场扫码", "银行转账", "对公付款"]),
        createdAt: randomPastDate(60),
      },
    });
  }
  console.log(`✓ 已创建 ${SUPERVISE_COUNT} 条监管核对记录`);

  // ========================================
  // 21. 对账记录 (55 条)
  // ========================================
  const RECON_COUNT = 55;
  for (let i = 0; i < RECON_COUNT; i++) {
    const totalAmount = randInt(100000, 600000);
    const fee = Math.floor(totalAmount * 0.006); // 0.6% 手续费
    await prisma.reconciliationRecord.create({
      data: {
        tradeNo: `4200${Date.now()}${String(i).padStart(6, "0")}`,
        orderNo: `o${Date.now() - randInt(1000, 9999)}${String(i).padStart(4, "0")}`,
        bizType: pick(["收入", "收入", "收入", "支出"]),
        productName: pick(["课程购买", "续费缴纳", "充值", "退费"]),
        totalAmount,
        receivedAmount: totalAmount - fee,
        fee,
        channel: pick(["wechat", "alipay"]),
        payChannelName: pick(["微信支付", "支付宝"]),
        orderCreateTime: randomPastDate(60),
        finishTime: randomPastDate(30),
        createdAt: randomPastDate(30),
      },
    });
  }
  console.log(`✓ 已创建 ${RECON_COUNT} 条对账记录`);

  // ========================================
  // 22. 考勤记录 (60 条)
  // ========================================
  const ATTENDANCE_COUNT = 60;
  const pastSchedules = allSchedules.filter((s) => {
    // 我们在创建排课时有过去和未来的，这里取已完成的
    return true; // 所有排课都生成考勤
  });
  let attendCount = 0;
  for (let i = 0; i < ATTENDANCE_COUNT; i++) {
    const schedule = pick(pastSchedules);
    const studentId = pick(studentIds);
    const no = attendanceNo(i);

    await prisma.attendance.create({
      data: {
        no,
        scheduleId: schedule.id,
        studentId,
        status: pick([1, 1, 1, 1, 2, 3, 4]), // 57% 到课
        deduct: 1,
        snapPeriodRemains: randInt(5, 30),
        snapTuitionRemains: randInt(50000, 500000),
        remark: pick([null, "正常上课", "迟到 5 分钟", "家长请假", "未到未请假"]),
        createdAt: randomPastDate(60),
        organizationId: hqOrg.id,
      },
    });
    attendCount++;
  }
  console.log(`✓ 已创建 ${attendCount} 条考勤记录`);

  // ========================================
  // 23. 课时调整记录 (55 条)
  // ========================================
  const ADJUST_COUNT = 55;
  const allClassHours = await prisma.classHour.findMany({ take: 100 });
  for (let i = 0; i < ADJUST_COUNT; i++) {
    const classHour = allClassHours.length > 0 ? pick(allClassHours) : null;
    const studentId = pick(studentIds);
    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { campusId: true } });
    if (!student?.campusId) continue;

    const adjustType = pick([AdjustType.ADD, AdjustType.ADD, AdjustType.DEDUCT, AdjustType.TRANSFER_OUT]);
    const operatePeriod = adjustType === AdjustType.ADD ? randInt(1, 10) :
                          adjustType === AdjustType.DEDUCT ? -randInt(1, 5) :
                          -randInt(1, 8);
    const unitPrice = randInt(15000, 25000);

    await prisma.classHourAdjust.create({
      data: {
        no: `ADJ${Date.now()}${String(i).padStart(4, "0")}`,
        studentId,
        classHourId: classHour?.id,
        campusId: student.campusId,
        adjustType,
        operatePeriod,
        operateTuition: operatePeriod * unitPrice,
        status: pick([1, 2, 2, 2, 3]), // 60% 已通过
        checkerId: admin.id,
        checkTime: Math.random() > 0.3 ? randomPastDate(30) : null,
        checkComment: pick([null, "审批通过", "同意调整", "已核实"]),
        remark: pick(["赠课补偿", "转课申请", "退课扣减", "活动赠送", "老生续费赠课", "投诉补偿"]),
        createdAt: randomPastDate(60),
      },
    });
  }
  console.log(`✓ 已创建 ${ADJUST_COUNT} 条课时调整记录`);

  // ========================================
  // 24. 作业 (55 条)
  // ========================================
  const HOMEWORK_COUNT = 55;
  const homeworkTitles = [
    "课后练习：角色扮演", "台词背诵作业", "舞蹈动作复习", "歌曲练习",
    "绘画作品创作", "阅读理解练习", "口语对话练习", "拼读音素练习",
    "钢琴曲目练习", "篮球运球训练", "跆拳道套路复习", "素描静物练习",
    "街舞编排练习", "声乐发声训练", "尤克里里弹奏", "水彩技法练习",
  ];
  for (let i = 0; i < HOMEWORK_COUNT; i++) {
    const cls = pick(allClasses);
    const schedule = allSchedules.find((s) => s.classId === cls.id);

    // 找到该班级所属校区的教师
    const classTeacher = teacherUsers.find((t) => t.campusId === cls.campusId) || pick(teacherUsers);
    const homework = await prisma.homework.create({
      data: {
        classId: cls.id,
        scheduleId: schedule?.id,
        creatorId: classTeacher.id,
        title: `${pick(homeworkTitles)} #${i + 1}`,
        content: pick([
          "请在家完成练习并录制视频提交",
          "完成教材第 3 章练习题",
          "准备下次课的表演展示",
          "复习本节课所学内容，家长签字确认",
          "完成配套练习册相关章节",
        ]),
        expiryDate: randomFutureDate(14),
        status: pick([0, 1, 1]), // 67% 已发布
        createdAt: randomPastDate(30),
        organizationId: hqOrg.id,
      },
    });

    // 为每个作业关联 3-5 个学生
    const hwStudentCount = randInt(3, 5);
    const usedStudentIds = new Set<string>();
    for (let j = 0; j < hwStudentCount; j++) {
      const sid = pick(studentIds);
      if (usedStudentIds.has(sid)) continue;
      usedStudentIds.add(sid);
      await prisma.homeworkStudent.create({
        data: {
          homeworkId: homework.id,
          studentId: sid,
          submitted: Math.random() > 0.4,
          score: Math.random() > 0.5 ? randInt(60, 100) : null,
          feedback: Math.random() > 0.5 ? pick(["很棒！继续保持", "需要加强练习", "有进步", "表现优秀"]) : null,
        },
      }).catch(() => {}); // 忽略重复
    }
  }
  console.log(`✓ 已创建 ${HOMEWORK_COUNT} 条作业记录`);

  // ========================================
  // 完成
  // ========================================
  console.log("\n========================================");
  console.log("种子数据导入完成！数据量汇总：");
  console.log(`  角色: ${roles.length}`);
  console.log(`  校区: ${campuses.length}`);
  console.log(`  用户: ${1 + salesUsers.length + teacherUsers.length}`);
  console.log(`  课程分类: ${categories.length}`);
  console.log(`  课程: ${allCourses.length}`);
  console.log(`  SKU: ${allSkus.length}`);
  console.log(`  字典: ${dictionaries.length}`);
  console.log(`  学生: ${studentIds.length}`);
  console.log(`  线索: ${leadIds.length}`);
  console.log(`  跟进记录: ${FOLLOWUP_COUNT}`);
  console.log(`  到访记录: ${VISIT_COUNT}`);
  console.log(`  教室: ${allClassrooms.length}`);
  console.log(`  班级: ${allClasses.length}`);
  console.log(`  订单: ${ORDER_COUNT}`);
  console.log(`  排课: ${SCHEDULE_COUNT}`);
  console.log(`  优惠码: ${CODE_COUNT}`);
  console.log(`  组合优惠: ${COMBINATION_COUNT}`);
  console.log(`  优惠券模板: ${templateConfigs.length}`);
  console.log(`  优惠券: ${couponCount}`);
  console.log(`  支付记录: ${paymentCount}`);
  console.log(`  合同: ${agreementCount}`);
  console.log(`  退款: ${refundCount}`);
  console.log(`  监管核对: ${SUPERVISE_COUNT}`);
  console.log(`  对账记录: ${RECON_COUNT}`);
  console.log(`  考勤: ${attendCount}`);
  console.log(`  课时调整: ${ADJUST_COUNT}`);
  console.log(`  作业: ${HOMEWORK_COUNT}`);
  console.log("========================================");
}

main()
  .catch((e) => {
    console.error("种子数据导入失败:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

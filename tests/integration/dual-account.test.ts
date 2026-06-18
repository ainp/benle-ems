/**
 * 双账户模型端到端：现行体系(英文戏剧课程 seed-cat-en-drama)完整链路
 *  - 下单(春+暑+秋 SKU) → generateClassHoursForOrder → 按 season 拆 正规(春+秋=60h)/假期(暑=30h) 两条 ClassHour
 *  - 建正规班 / 假期班(accountType)
 *  - 选班按账户余额匹配(正规班只认正规账户)
 *  - 点名扣账户(正规账户扣减,假期账户不动 — 跨账户隔离)
 *
 * 测试数据全部以 [TAG] 标记,afterAll 清理,不污染 prod 镜像。
 * RLS：dev 已启用,测试体用 runWithRlsBypass(脚本/cron 同款)绕过 RLS WITH CHECK,
 *      service 内部 runScopedTx 读 ALS bypass 同样直通。
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { runScopedTx, runWithRlsBypass } from "@/lib/prisma-rls-context";
import { createOrder } from "@/services/order-crud.service";
import { generateClassHoursForOrder } from "@/services/class-hour-generator";
import { createClass, enrollStudents } from "@/services/class.service";
import { batchAttendance } from "@/services/schedule-attendance";
import { createPeriodRefundRequest, approvePeriodRefund } from "@/services/finance-refund.service";
import { previewTransfer } from "@/services/period-transfer.service";
import { listPendingAttendances } from "@/services/remedial.service";
import { getBalanceBuckets, deduct } from "@/services/class-hour-balance.service";
import { getOrderById } from "@/services/order-query.service";
import { getAllCoursesSimple } from "@/services/course-spu.service";
import { ACCOUNT_TYPE } from "@/lib/account-type";
import * as accountTypeMod from "@/lib/account-type";

const inBypass = <T>(fn: () => Promise<T>): Promise<T> => runWithRlsBypass(fn);
const SYS = { orgIds: [] as string[], orgScopeAll: true };
const TAG = `int_dual_${Date.now().toString(36)}`;
const DRAMA_CAT = "seed-cat-en-drama"; // 现行品类(白名单)
const YEAR = 2026;

let campusId: string;
let orgId: string | null;
let userId: string;
let studentId: string;
let courseId: string;
let skuId: string;
let regularClassId: string;
let holidayClassId: string;
const orderIds: string[] = [];
const classIds: string[] = [];
// 隔离回归(最高优)用:非白名单品类 → 历史路径(accountType=NULL,走老 courseId FIFO)
let histCategoryId: string;
let histCourseId: string;
let histSkuId: string;
let histClassHourId: string;

beforeAll(async () => {
  await inBypass(async () => {
    const cat = await prisma.courseCategory.findUnique({ where: { id: DRAMA_CAT } });
    if (!cat) throw new Error(`缺现行品类 ${DRAMA_CAT}(seed 未就绪)`);

    const camp = await prisma.campus.findFirst({ where: { organizationId: { not: null } } });
    if (!camp) throw new Error("缺有 organizationId 的 campus");
    campusId = camp.id;
    orgId = camp.organizationId;

    const user = await prisma.user.findFirst({ select: { id: true } });
    if (!user) throw new Error("缺 user(退费 operator/approver 需真实 User)");
    userId = user.id;

    const stu = await prisma.student.create({
      data: { name: `[${TAG}] s`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId, organizationId: orgId },
    });
    studentId = stu.id;

    const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId: DRAMA_CAT, status: 1 } });
    courseId = course.id;

    const sku = await prisma.courseSku.create({
      data: {
        courseId,
        name: `[${TAG}] 90课时春暑秋`,
        price: 899700,
        priceB: 899700,
        period: 90,
        kind: "normal",
        seasonality: "seasonal",
        periodTemplates: {
          create: [
            { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 349900, tuitionB: 349900, textbookPrice: 0 },
            { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 199900, tuitionB: 199900, textbookPrice: 0 },
            { seqNo: 3, allowedSeasons: "autumn", periodHours: 30, tuition: 349900, tuitionB: 349900, textbookPrice: 0 },
          ],
        },
      },
    });
    skuId = sku.id;
  });
});

afterAll(async () => {
  await inBypass(async () => {
    for (const cid of classIds) {
      await prisma.attendance.deleteMany({ where: { schedule: { classId: cid } } });
      await prisma.schedule.deleteMany({ where: { classId: cid } });
      await prisma.classStudent.deleteMany({ where: { classId: cid } });
      await prisma.classTeacher.deleteMany({ where: { classId: cid } });
      await prisma.class.delete({ where: { id: cid } }).catch(() => {});
    }
    for (const id of orderIds) {
      const chs = await prisma.classHour.findMany({ where: { orderId: id }, select: { id: true } });
      const chIds = chs.map((c) => c.id);
      if (chIds.length > 0) await prisma.classHourLedger.deleteMany({ where: { classHourId: { in: chIds } } });
      await prisma.classHour.deleteMany({ where: { orderId: id } });
      await prisma.orderItemPeriod.deleteMany({ where: { orderItem: { orderId: id } } });
      await prisma.orderItem.deleteMany({ where: { orderId: id } });
      await prisma.order.delete({ where: { id } }).catch(() => {});
    }
    // ⚠️ 守卫:beforeAll 失败时 skuId/courseId/studentId 可能 undefined,
    //    deleteMany({ where: { skuId: undefined } }) 会被当空 where 删全表 — 必须先判存在
    if (skuId) {
      await prisma.courseSkuPeriodTemplate.deleteMany({ where: { skuId } });
      await prisma.courseSku.delete({ where: { id: skuId } }).catch(() => {});
    }
    if (courseId) await prisma.course.delete({ where: { id: courseId } }).catch(() => {});
    // 隔离回归造的历史品类数据(order 已随 orderIds 清理,这里清 sku/course/category)
    if (histSkuId) {
      await prisma.courseSkuPeriodTemplate.deleteMany({ where: { skuId: histSkuId } });
      await prisma.courseSku.delete({ where: { id: histSkuId } }).catch(() => {});
    }
    if (histCourseId) await prisma.course.delete({ where: { id: histCourseId } }).catch(() => {});
    if (histCategoryId) await prisma.courseCategory.delete({ where: { id: histCategoryId } }).catch(() => {});
    if (studentId) await prisma.student.delete({ where: { id: studentId } }).catch(() => {});
  });
});

describe("P1 下单生成课时：现行体系按 season 拆双账户", () => {
  it("一笔春+暑+秋订单 → 正规(60h)+假期(30h) 两条 ClassHour", async () => {
    await inBypass(async () => {
      const order = await createOrder({
        studentId, campusId,
        items: [{
          skuId, quantity: 1,
          periods: [
            { seqNo: 1, season: "spring", seasonYear: YEAR },
            { seqNo: 2, season: "summer", seasonYear: YEAR },
            { seqNo: 3, season: "autumn", seasonYear: YEAR },
          ],
        }],
        goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [], transferIds: [],
      }, { orgScope: SYS });
      orderIds.push(order.id);

      await runScopedTx(async (tx) => {
        await generateClassHoursForOrder(tx, order.id, "order", order.id);
      });

      const chs = await prisma.classHour.findMany({ where: { orderId: order.id } });
      expect(chs).toHaveLength(2);

      const regular = chs.find((c) => c.accountType === ACCOUNT_TYPE.REGULAR)!;
      const holiday = chs.find((c) => c.accountType === ACCOUNT_TYPE.HOLIDAY)!;
      expect(regular).toBeTruthy();
      expect(holiday).toBeTruthy();

      expect(regular.period).toBe(60);
      expect(regular.periodRemains).toBe(60);
      expect(regular.tuition).toBe(699800);
      expect(regular.rootCategoryId).toBe(DRAMA_CAT);

      expect(holiday.period).toBe(30);
      expect(holiday.periodRemains).toBe(30);
      expect(holiday.tuition).toBe(199900);
      expect(holiday.rootCategoryId).toBe(DRAMA_CAT);
    });
  }, 30000);

  it("P6(1) getOrderById 返回 classHours 含 accountType(订单详情页分组渲染数据源)", async () => {
    await inBypass(async () => {
      const detail = await getOrderById(orderIds[0], SYS);
      const accts = (detail?.classHours ?? []).map((c) => c.accountType);
      expect(accts).toContain(ACCOUNT_TYPE.REGULAR);
      expect(accts).toContain(ACCOUNT_TYPE.HOLIDAY);
    });
  }, 30000);
});

describe("P3 建班：现行体系班级带 accountType", () => {
  it("建正规课班 + 假期课班", async () => {
    await inBypass(async () => {
      // 现行体系建班:只传品类 categoryId + accountType(不传 courseId,模拟真实表单)
      const reg = await createClass(
        { name: `[${TAG}] 正规班`, campusId, categoryId: DRAMA_CAT, accountType: "regular", deduct: 2, teacherDeduct: 1, totalPeriod: 0, maxStudent: 10 },
        { orgScope: SYS },
      );
      regularClassId = reg.id; classIds.push(reg.id);
      expect(reg.accountType).toBe("regular");
      expect(reg.season).toBeNull();
      expect(reg.courseId).toBeNull();      // 现行体系不绑具体子课程
      expect(reg.categoryId).toBe(DRAMA_CAT); // 绑品类

      const hol = await createClass(
        { name: `[${TAG}] 假期班`, campusId, categoryId: DRAMA_CAT, accountType: "holiday", deduct: 2, teacherDeduct: 1, totalPeriod: 0, maxStudent: 10 },
        { orgScope: SYS },
      );
      holidayClassId = hol.id; classIds.push(hol.id);
      expect(hol.accountType).toBe("holiday");
      expect(hol.courseId).toBeNull();
    });
  }, 30000);

  it("现行体系建班缺 accountType → 抛错(fail-closed)", async () => {
    await inBypass(async () => {
      await expect(createClass(
        { name: `[${TAG}] 无账户班`, campusId, categoryId: DRAMA_CAT, deduct: 2, teacherDeduct: 1, totalPeriod: 0, maxStudent: 10 },
        { orgScope: SYS },
      )).rejects.toThrow(/账户类型/);
    });
  }, 30000);
});

describe("P3 选班：按账户余额池化匹配", () => {
  it("正规班入班(正规账户 60≥2) + 假期班入班(假期账户 30≥2)", async () => {
    await inBypass(async () => {
      // 诊断:确认账户余额可被 groupBy 命中
      const regBal = await prisma.classHour.aggregate({
        where: { studentId, rootCategoryId: DRAMA_CAT, accountType: "regular", deprecated: false },
        _sum: { periodRemains: true },
      });
      expect(regBal._sum.periodRemains).toBe(60);

      const r1 = await enrollStudents(regularClassId, [studentId], SYS);
      expect(r1).toMatchObject({ enrolled: 1, skippedDetail: [] });
      const r2 = await enrollStudents(holidayClassId, [studentId], SYS);
      expect(r2).toMatchObject({ enrolled: 1, skippedDetail: [] });
    });
  }, 30000);
});

describe("P2 点名：扣对应账户，跨账户隔离", () => {
  it("正规班点名扣 2 节 → 正规账户 60→58，假期账户 30 不变", async () => {
    await inBypass(async () => {
      const sch = await prisma.schedule.create({
        data: {
          no: `${TAG}_sch1`, classId: regularClassId, campusId, organizationId: orgId,
          scheduleDate: new Date(`${YEAR}-04-10`), startTime: "10:00", endTime: "11:00", deduct: 2, status: 0,
        },
      });

      await batchAttendance({ scheduleId: sch.id, records: [{ studentId, status: 1, deduct: 2 }] }, SYS);

      const chs = await prisma.classHour.findMany({ where: { orderId: orderIds[0] } });
      const regular = chs.find((c) => c.accountType === ACCOUNT_TYPE.REGULAR)!;
      const holiday = chs.find((c) => c.accountType === ACCOUNT_TYPE.HOLIDAY)!;
      expect(regular.periodRemains).toBe(58); // 正规账户被扣
      expect(holiday.periodRemains).toBe(30); // 假期账户纹丝不动(跨账户隔离)
    });
  }, 30000);
});

describe("P4 退费：现行体系按期退扣对应账户", () => {
  it("退暑期(假期) → 假期账户清零，正规账户不动(不扣错账户)", async () => {
    await inBypass(async () => {
      // 订单推到已对账(status=10)才允许退费
      await prisma.order.update({ where: { id: orderIds[0] }, data: { status: 10 } });
      const item = await prisma.orderItem.findFirst({ where: { orderId: orderIds[0], courseId } });
      // 退暑期(seqNo=2);理论值=暑期 tuition 199900(全退未消耗、无教材)
      const refund = await createPeriodRefundRequest(
        { orderItemId: item!.id, seqNos: [2], actualAmount: 199900 },
        { userId, isSuperAdmin: true, roles: [], orgScope: SYS },
      );
      await approvePeriodRefund(refund.id, userId, "test", SYS);

      const chs = await prisma.classHour.findMany({ where: { orderId: orderIds[0] } });
      const regular = chs.find((c) => c.accountType === ACCOUNT_TYPE.REGULAR)!;
      const holiday = chs.find((c) => c.accountType === ACCOUNT_TYPE.HOLIDAY)!;
      expect(holiday.periodRemains).toBe(0);  // 暑30 全退 → 假期账户清零
      expect(regular.periodRemains).toBe(58); // 正规账户纹丝不动(P2 点名后 58,退暑期不碰它)
    });
  }, 30000);
});

describe("P5 转期禁用：现行体系不支持转期", () => {
  it("现行体系期调 previewTransfer 被拒(应同账户换班)", async () => {
    await inBypass(async () => {
      const period = await prisma.orderItemPeriod.findFirst({
        where: { orderItem: { orderId: orderIds[0] }, seqNo: 1 }, // 春期(未退)
      });
      await expect(previewTransfer({
        fromPeriodId: period!.id, toSeason: "autumn", toSeasonYear: YEAR, operatorId: userId,
      })).rejects.toThrow(/现行体系/);
    });
  }, 30000);
});

describe("P7.6 补课列表余额：现行班级 courseId=null 按账户键查(不阻断批量补课)", () => {
  it("正规班缺课考勤 → listPendingAttendances 返回正规账户余额(非0,反映账户池)", async () => {
    await inBypass(async () => {
      // 正规班造一条「缺课」考勤(status=4),不扣课时 → 进待补课列表
      const sch = await prisma.schedule.create({
        data: {
          no: `${TAG}_sch_remedial`, classId: regularClassId, campusId, organizationId: orgId,
          scheduleDate: new Date(`${YEAR}-04-20`), startTime: "10:00", endTime: "11:00", deduct: 2, status: 1,
        },
      });
      await prisma.attendance.create({
        data: { no: `${TAG}_att_absent`, scheduleId: sch.id, studentId, status: 4, deduct: 0, organizationId: orgId },
      });

      const res = await listPendingAttendances({ classId: regularClassId, page: 1, pageSize: 20 }, SYS);
      const row = res.data.find((r) => r.studentId === studentId);
      expect(row).toBeTruthy();
      // 关键:现行班级 courseId=null,旧逻辑会返回 0(阻断补课);新逻辑按正规账户池返回 58
      expect(row!.remainPeriods).toBe(58);
    });
  }, 30000);
});

describe("P7.5 通知分桶 getBalanceBuckets：现行按账户、口径用账户池", () => {
  it("现行体系账户键 → 返回单账户桶(正规课),余额=账户池(跨子课程)", async () => {
    await inBypass(async () => {
      // 正规账户 = rolling 课时(若有) + 春秋;此单只有 seasonal 春秋60(P2 扣2 → 58)
      const buckets = await getBalanceBuckets(prisma, studentId, {
        courseId: null, accountType: "regular", rootCategoryId: DRAMA_CAT,
      });
      expect(buckets).toHaveLength(1);
      expect(buckets[0].key).toBe("regular");
      expect(buckets[0].label).toBe("正规课");
      expect(buckets[0].totalRemains).toBe(58); // 账户池余额(P2 点名扣2后)
    });
  }, 30000);

  it("历史体系(courseId)→ 返回 rolling/seasonal 双桶", async () => {
    await inBypass(async () => {
      const buckets = await getBalanceBuckets(prisma, studentId, { courseId: "seed-course-rolling" });
      expect(buckets.map((b) => b.key).sort()).toEqual(["rolling", "seasonal"]);
    });
  }, 30000);
});

describe("P6(2) 课程列表 isDualAccount 标记(班级表单分流数据源)", () => {
  it("现行体系课程(英文戏剧)标 isDualAccount=true", async () => {
    await inBypass(async () => {
      const all = await getAllCoursesSimple();
      const seasonal = all.find((c) => c.id === "seed-course-seasonal");
      const rolling = all.find((c) => c.id === "seed-course-rolling");
      expect(seasonal?.isDualAccount).toBe(true);
      expect(rolling?.isDualAccount).toBe(true);
    });
  }, 30000);
});

// ⚠️ 最高优:证明双账户改造对历史课程(accountType=NULL)零侵入 —— 行为与改造前 1:1 等价。
describe("隔离回归(最高优):历史课程 accountType=NULL 行为不变,双账户改造零侵入", () => {
  it("非白名单品类下单 → 单条 ClassHour、accountType=NULL(走老 courseId FIFO,不按 season 拆账户)", async () => {
    await inBypass(async () => {
      // 造一个不在白名单的历史顶级品类(parentId=null,模拟迁移【历史】品类)
      const histCat = await prisma.courseCategory.create({ data: { name: `[${TAG}] 历史品类` } });
      histCategoryId = histCat.id;
      const histCourse = await prisma.course.create({ data: { name: `[${TAG}] 历史课`, categoryId: histCategoryId, status: 1 } });
      histCourseId = histCourse.id;
      const histSku = await prisma.courseSku.create({
        data: {
          courseId: histCourseId, name: `[${TAG}] 历史60课时春暑`, price: 600000, priceB: 600000,
          period: 60, kind: "normal", seasonality: "seasonal",
          periodTemplates: {
            create: [
              { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 300000, tuitionB: 300000, textbookPrice: 0 },
              { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 300000, tuitionB: 300000, textbookPrice: 0 },
            ],
          },
        },
      });
      histSkuId = histSku.id;

      const order = await createOrder({
        studentId, campusId,
        items: [{
          skuId: histSkuId, quantity: 1,
          periods: [
            { seqNo: 1, season: "spring", seasonYear: YEAR },
            { seqNo: 2, season: "summer", seasonYear: YEAR },
          ],
        }],
        goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [], transferIds: [],
      }, { orgScope: SYS });
      orderIds.push(order.id);
      await runScopedTx(async (tx) => { await generateClassHoursForOrder(tx, order.id, "order", order.id); });

      const chs = await prisma.classHour.findMany({ where: { orderId: order.id } });
      // 历史路径:春+暑不拆账户 → 单条(对比现行体系 P1 同结构拆 2 条),accountType=NULL
      expect(chs).toHaveLength(1);
      expect(chs[0].accountType).toBeNull();   // 关键:NULL → 走老 courseId FIFO,不进双账户
      expect(chs[0].courseId).toBe(histCourseId);
      expect(chs[0].period).toBe(60);          // 60 课时整条,不按 season 拆
      histClassHourId = chs[0].id;
    });
  }, 30000);

  it("deduct 历史 courseId 分支 → 只扣历史课时;现行(英文戏剧)账户余额纹丝不动", async () => {
    await inBypass(async () => {
      // 快照现行账户余额(只验证不被历史 deduct 影响,不耦合绝对值)
      const before = await prisma.classHour.aggregate({
        where: { studentId, rootCategoryId: DRAMA_CAT, accountType: { not: null }, deprecated: false },
        _sum: { periodRemains: true },
      });
      // 历史 deduct:不传 accountType → 按 courseId FIFO(改造前的老逻辑)
      await runScopedTx(async (tx) => {
        await deduct(tx, {
          studentId, courseId: histCourseId, periods: 2,
          entryType: "ADJUST_DEDUCT", sourceType: "test", sourceId: "iso-hist", orgScope: SYS,
        });
      });
      const hist = await prisma.classHour.findUnique({ where: { id: histClassHourId } });
      expect(hist!.periodRemains).toBe(58); // 60→58:历史 courseId FIFO 正常扣
      const after = await prisma.classHour.aggregate({
        where: { studentId, rootCategoryId: DRAMA_CAT, accountType: { not: null }, deprecated: false },
        _sum: { periodRemains: true },
      });
      expect(after._sum.periodRemains).toBe(before._sum.periodRemains); // 现行账户完全不动(零侵入)
    });
  }, 30000);

  it("反向:deduct 现行账户键 → 只扣现行正规账户;历史课时纹丝不动", async () => {
    await inBypass(async () => {
      const histBefore = (await prisma.classHour.findUnique({ where: { id: histClassHourId } }))!.periodRemains;
      // 现行 deduct:传 (rootCategoryId, accountType) → 按账户池 FIFO(新逻辑)
      await runScopedTx(async (tx) => {
        await deduct(tx, {
          studentId, courseId: null, rootCategoryId: DRAMA_CAT, accountType: ACCOUNT_TYPE.REGULAR, periods: 2,
          entryType: "ADJUST_DEDUCT", sourceType: "test", sourceId: "iso-cur", orgScope: SYS,
        });
      });
      const histAfter = (await prisma.classHour.findUnique({ where: { id: histClassHourId } }))!.periodRemains;
      expect(histAfter).toBe(histBefore); // 历史课时不被现行账户 deduct 触碰
    });
  }, 30000);
});

// fail-closed(Codex medium):白名单运行时解析失败时,命中现行品类的下单必须拒绝,绝不退回老逻辑生成 accountType=NULL 脏数据。
// 用 vi.spyOn 进程内 mock generator 直接依赖的 isDualAccountRootCategory 抛错(模拟白名单解析失败),
// **不改全局 DB 白名单** —— 否则 vitest 文件并行时其他读白名单的 integration 测试会在损坏窗口期误失败(零副作用铁律)。
describe("fail-closed 集成层:白名单解析失败 → 命中现行品类下单拒绝且零脏数据", () => {
  it("isDualAccountRootCategory 抛错(模拟白名单损坏)→ generateClassHoursForOrder 整事务回滚、零 ClassHour", async () => {
    await inBypass(async () => {
      // createOrder 不读白名单(只建 Order/Item/Period);白名单只在 generator 打 accountType 时读
      // skuId = 90课时春暑秋(3 模板),期数须 = 模板数 × 数量
      const order = await createOrder({
        studentId, campusId,
        items: [{
          skuId, quantity: 1,
          periods: [
            { seqNo: 1, season: "spring", seasonYear: YEAR },
            { seqNo: 2, season: "summer", seasonYear: YEAR },
            { seqNo: 3, season: "autumn", seasonYear: YEAR },
          ],
        }],
        goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [], transferIds: [],
      }, { orgScope: SYS });
      orderIds.push(order.id);

      // 注入「白名单解析失败」:generator line 70 调 isDualAccountRootCategory → 抛错 → 整单 fail-closed
      const spy = vi
        .spyOn(accountTypeMod, "isDualAccountRootCategory")
        .mockRejectedValue(new Error("双账户白名单解析失败(fail-closed 测试注入)"));
      try {
        await expect(runScopedTx(async (tx) => {
          await generateClassHoursForOrder(tx, order.id, "order", order.id);
        })).rejects.toThrow();

        // 关键:绝不退回老逻辑生成 accountType=NULL 脏数据(事务回滚 → 该订单零 ClassHour)
        const chs = await prisma.classHour.findMany({ where: { orderId: order.id } });
        expect(chs).toHaveLength(0);
      } finally {
        spy.mockRestore(); // 进程内、自动恢复,不污染同文件后续 / 其他文件
      }
    });
  }, 30000);
});

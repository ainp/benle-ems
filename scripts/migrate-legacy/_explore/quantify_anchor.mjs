/**
 * 只读：印象城"订单页显示0"的课程单里，有多少有订单绑定 ClassHour 占位(可作账户锚点)，
 *       多少连占位都没有(order.classHours=0,需改挂订单项推导账户)。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient({ datasourceUrl: (process.env.DIRECT_URL ?? process.env.DATABASE_URL)?.replace("postgres-claude:5432","127.0.0.1:20432") });

const campus = await prisma.campus.findFirst({ where:{ name:{contains:"印象城"} }, select:{id:true} });
const orders = await prisma.order.findMany({
  where:{ campusId:campus.id, items:{ some:{ courseId:{not:null} } } },
  select:{ id:true, items:{ select:{ period:true } } },
});
const chAgg = await prisma.classHour.groupBy({ by:["orderId"], where:{ orderId:{not:null}, deprecated:false }, _sum:{ period:true }, _count:{ _all:true } });
const boundPeriod = new Map(chAgg.map(r=>[r.orderId, r._sum.period??0]));
const boundCount = new Map(chAgg.map(r=>[r.orderId, r._count._all]));
// 全量 accountType≠null 的订单绑定 CH 计数（锚点必须是双账户占位，不是 _legacy）
const dualAgg = await prisma.classHour.groupBy({ by:["orderId"], where:{ orderId:{not:null}, deprecated:false, accountType:{not:null} }, _count:{_all:true} });
const dualCount = new Map(dualAgg.map(r=>[r.orderId, r._count._all]));

let show0=0, hasDualAnchor=0, hasAnyCH=0, noCH=0;
for (const o of orders) {
  const ih=o.items.reduce((s,it)=>s+(it.period??0),0); if(ih<=0) continue;
  if ((boundPeriod.get(o.id)??0)!==0) continue; // 只看显示0
  show0++;
  if ((dualCount.get(o.id)??0)>0) hasDualAnchor++;       // 有双账户占位锚点
  if ((boundCount.get(o.id)??0)>0) hasAnyCH++;           // 有任意订单绑定CH
  if ((boundCount.get(o.id)??0)===0) noCH++;             // 连占位都没有
}
const pct=(a,b)=>(b?((a/b)*100).toFixed(1):"0")+"%";
console.log(`印象城"显示0"课程单 ${show0}`);
console.log(`  有双账户占位(可锚点) ${hasDualAnchor}(${pct(hasDualAnchor,show0)})`);
console.log(`  有任意订单绑定CH     ${hasAnyCH}(${pct(hasAnyCH,show0)})`);
console.log(`  无任何订单绑定CH(缺锚) ${noCH}(${pct(noCH,show0)})`);
await prisma.$disconnect();

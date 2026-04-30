# 合同模块逆向研究报告

## 1. 旧系统 API 端点

| 方法 | 端点 | 说明 |
|------|------|------|
| GET | `/admin-api/trade/order-agreement/page` | 合同列表（分页） |
| GET | `/admin-api/trade/order-agreement/get?id=xxx` | 合同详情 |
| POST | `/admin-api/trade/order-agreement/create` | 创建合同 |
| POST | `/admin-api/trade/order-agreement/update` | 更新合同 |
| POST | `/admin-api/trade/order-agreement/sign` | 签署合同 |
| POST | `/admin-api/trade/order-agreement/generate` | 生成合同 |
| GET | `/admin-api/trade/order-agreement/pdf` | 导出 PDF |
| POST | `/admin-api/trade/order-agreement/send-email` | 邮件发送 |
| POST | `/admin-api/trade/order-agreement/delete` | 删除合同 |

**前端路由**: `/student/agreement`（学生合同列表页）

## 2. 数据模型

### Agreement 记录字段

| 字段 | 类型 | 说明 |
|------|------|------|
| id | number | 主键 |
| userId | number | 家庭用户ID |
| studentId | number | 学生ID |
| orderId | number | 订单ID |
| orderItemId | number | 订单项ID（**关键：合同与订单项关联**） |
| agreementNo | string | 合同编号 |
| name | string | 合同名称 |
| status | number | 合同状态（见下方枚举） |
| formData | JSON string | 合同表单数据（核心） |
| receiverMail | string | 接收邮箱 |
| remark | string | 备注 |
| sendStatus | number | 发送状态 |
| sentTime | number | 发送时间 |
| createTime | number | 创建时间 |
| updateTime | number | 更新时间 |

### 合同状态枚举

| status | 含义 | 数量(当前) |
|--------|------|-----------|
| 0 | 待生成 | 0 |
| 1 | 已签署 | 12011 |
| 3 | 已作废/重签 | 333 |
| 4 | 历史版本 | 86 |

注意：status=2 和 5 没有数据。

### 合同编号规则
格式: `o{订单号}-{orderId}-{orderItemId}-{序号}`
示例: `o202603271915411-20628-35420-1`

### 合同名称规则
格式: `{学生姓名}-{课程名称}{课时数}课时-{序号}`
示例: `江定恒-2026年英文戏剧课程40课时-1`

## 3. 关联关系

- **Order → Agreement**: 一对多。一个订单可有多个合同
- **OrderItem → Agreement**: 一对多。一个订单项可有多个合同（不同版本或不同份数）
- 实际数据显示：一个 orderItemId=35527 的订单项有3份合同（编号后缀 -1, -2, -3）
- **合同份数规则**: 似乎和课程的 `spuPeriodType`/阶段有关，每个阶段一份合同

## 4. formData 字段详解

formData 是核心，存储了合同文本中需要的所有信息：

### 学生信息
| 字段 | 说明 | 示例 |
|------|------|------|
| student_name | 学生姓名 | 江定恒 |
| gender | 性别 | 男 |
| id_no | 身份证号 | 440402201906199034 |
| day_of_birth | 出生日期 | 2019-06-19 |
| grade | 年级 | 一年级 |
| school_name | 学校 | 珠海吉莲小学 |

### 家长/购买方信息
| 字段 | 说明 | 示例 |
|------|------|------|
| buyer | 购买方姓名 | 郑小梅 |
| buyer_id_no | 购买方身份证 | 441703198309172428 |
| buyer_phone | 购买方手机 | 13542679222 |
| buyer_address | 购买方地址 | 广东省 珠海市 香洲区 吉大 |
| parent_name | 家长姓名 | 郑小梅 |
| parent_relation | 与学生关系 | 母亲 |
| mobileList | 联系电话列表 | [{mobile, mobileRelation}] |

### 课程/订单信息
| 字段 | 说明 | 示例 |
|------|------|------|
| course_name | 课程名称 | 2026年英文戏剧课程 |
| course_year | 课程年份 | 26 |
| period | 课时数 | 40 |
| period_price | 课时费（分） | 3698 |
| material_price | 教材费 | 200.00 |
| activity_price | 活动费 | 0 |
| pay_price | 实付金额 | 3898.00 |
| total_price | 总价 | 3898.00 |
| season | 季节 | 年 |
| classes | 班数 | 1 |
| spuId | SPU ID | 741 |
| spuPeriodType | 课时类型 | 2 |
| stage | 阶段 | 1 |
| orderItemId | 订单项ID | 35420 |

### 各类优惠
| 字段 | 说明 |
|------|------|
| adjustPrice | 调价金额 |
| adjustDiscountPrice | 调价优惠 |
| codeDiscountPrice | 优惠码优惠 |
| walletDiscountPrice | 钱包优惠 |
| materialDiscountPrice | 教材优惠 |
| concessionDiscountPrice | 让步优惠 |
| combinationDiscountPrice | 组合优惠 |

### 校区信息
| 字段 | 说明 | 示例 |
|------|------|------|
| campus | 校区全称（公司名） | 珠海市香洲区本乐创意教育培训有限公司 |
| address | 校区地址 | 广东省珠海市香洲区景乐路36号新华书城3-4楼 |
| campus_phone | 校区电话 | 13424839038 |
| location | 区域 | 珠海市香洲区 |
| representative | 销售代表 | 杨春柔kira |
| areaCode | 区域代码 | 440402 |

### 签署信息
| 字段 | 说明 | 示例 |
|------|------|------|
| signDate | 签署时间(ISO) | 2026-03-29T06:45:10.698Z |
| sign_year / sign_month / sign_date | 签署日期拆分 | 2026/03/29 |
| buyer_sign_year / buyer_sign_month / buyer_sign_date | 购买方签署日期 | 2026/03/29 |
| pay_year / pay_month / pay_date | 支付日期拆分 | 2026/03/29 |
| pay_date1 | 支付日期完整 | 2026-03-29 |
| agreement_no | 合同编号 | o202603271915411-20628-35420-1 |
| seal | 公章图片URL | https://statics.beloveddrama.com/xxx.png |

## 5. 业务流程

### 流程概览
```
订单已支付 → 合同待生成(status=0) → 扫二维码 → 手机端填写表单 → 签署 → 已签署(status=1)
                                    → 如需重签 → 作废(status=3) → 重新生成
```

### 二维码内容
从截图中看，二维码是前端根据 `agreementNo` 或订单信息生成的，扫码后跳转到手机端填写页面（小程序或H5），家长在手机上填写购买方信息、确认课程信息、电子签名后提交。

### 合同份数
一个订单项可能对应多份合同（编号后缀 -1, -2, -3）。从截图和数据来看，合同份数可能和课程的阶段(stage)有关。

## 6. 新系统已有模型

新系统 `prisma/schema.prisma` 已有基础 Agreement 模型，包含：
- orderId（订单关联）
- agreementNo、status
- 结构化字段：studentName, parentName, parentIdNo, parentMobile, courseName, totalPeriod, totalAmount, signatureUrl
- formDataJson（JSON，兼容旧数据）

### 需要扩展的内容
1. **orderItemId 关联**：旧系统合同与订单项关联，新系统只有订单级关联
2. **二维码生成机制**：前端生成 or 后端生成
3. **手机端填写页面**：H5 或小程序
4. **PDF 生成**：合同文本模板 + 填充 formData → PDF
5. **邮件发送**：合同签署后发送邮件
6. **合同状态扩展**：待生成(0)、已签署(1)、作废(3)、历史版本(4)

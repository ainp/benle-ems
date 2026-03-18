// 统一重导出，保持向后兼容
export { queryCombinations, createCombination, deleteCombination } from "./combination.service";
export { queryCouponTemplates, createCouponTemplate, issueCoupons, queryCoupons } from "./coupon.service";
export { batchCreateCodes, queryCodes } from "./promotion-code.service";
export { createAgreement, queryAgreements, signAgreement } from "./agreement.service";

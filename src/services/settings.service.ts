// 向后兼容：从拆分后的子模块统一导出
export { queryCampuses, createCampus, updateCampus, deleteCampus } from "./campus.service";
export { queryCampusSchools, enableSchoolForCampus, disableSchoolForCampus, addToDictAndEnable } from "./campus-school.service";
export { queryUsers, createUser, updateUser, deleteUser, queryRoles, updateRoleName } from "./user.service";
export {
  querySchoolDicts, getSchoolDictCities, getSchoolDictDistricts,
  createSchoolDict, updateSchoolDict, deleteSchoolDict, importSchoolDicts,
  queryDictionaries,
} from "./school-dict.service";

// 课程服务 - 统一导出入口
// 拆分为分类和课程/SKU 两个子模块

export { getCategoryTree, createCategory, updateCategory, deleteCategory } from "./course-category.service";
export {
  queryCourses, getCourseById, createCourse, updateCourse, deleteCourse,
  createSku, updateSku, deleteSku, getAllCoursesSimple,
} from "./course-spu.service";

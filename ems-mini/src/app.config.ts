export default defineAppConfig({
  pages: [
    "pages/workbench/index",
    "pages/settings/index",
    "pages/approval/list",
    "pages/approval/detail",
    "pages/homework/list",
    "pages/homework/detail",
    "pages/homework/submit",
    "pages/homework/teacher-list",
    "pages/homework/teacher-detail",
    "pages/homework/grade",
    "pages/homework/annotate",
    "pages/schoolin/school-picker",
    "pages/schoolin/class-list",
    "pages/schoolin/classmates",
    "pages/login/index",
    "pages/agreement/user-service",
    "pages/agreement/privacy-policy",
  ],
  window: {
    backgroundTextStyle: "light",
    navigationBarBackgroundColor: "#fff",
    navigationBarTitleText: "本乐宇宙",
    navigationBarTextStyle: "black",
  },
  tabBar: {
    color: "#999",
    selectedColor: "#333",
    list: [
      {
        pagePath: "pages/workbench/index",
        text: "工作台",
      },
      {
        pagePath: "pages/settings/index",
        text: "设置",
      },
    ],
  },
});

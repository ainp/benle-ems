export default defineAppConfig({
  pages: [
    "pages/approval/list",
    "pages/approval/detail",
    "pages/homework/index",
    "pages/homework/list",
    "pages/homework/detail",
    "pages/homework/submit",
    "pages/homework/teacher-list",
    "pages/homework/teacher-detail",
    "pages/homework/grade",
    "pages/homework/annotate",
    "pages/login/index",
    "pages/mine/index",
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
        pagePath: "pages/approval/list",
        text: "审批",
      },
      {
        pagePath: "pages/mine/index",
        text: "我的",
      },
    ],
  },
});

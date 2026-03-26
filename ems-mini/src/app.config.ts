export default defineAppConfig({
  pages: [
    "pages/approval/list",
    "pages/approval/detail",
    "pages/login/index",
    "pages/mine/index",
  ],
  window: {
    backgroundTextStyle: "light",
    navigationBarBackgroundColor: "#fff",
    navigationBarTitleText: "EMS审批",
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

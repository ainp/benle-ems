import { PropsWithChildren } from "react";
import { useLaunch } from "@tarojs/taro";
import { autoLogin } from "./utils/auth";
import "./app.scss";

function App({ children }: PropsWithChildren) {
  useLaunch(() => {
    // 启动时自动登录（authReady promise 会在完成后 resolve）
    autoLogin();
  });

  return children;
}

export default App;

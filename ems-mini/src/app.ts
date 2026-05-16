import { PropsWithChildren } from "react";
import { useLaunch } from "@tarojs/taro";
import { autoLogin, authReady } from "./utils/auth";
import { refreshWorkbenchTab } from "./utils/workbench";
import "./app.scss";

function App({ children }: PropsWithChildren) {
  useLaunch(() => {
    autoLogin();
    authReady.then((ok) => {
      if (ok) void refreshWorkbenchTab();
    });
  });

  return children;
}

export default App;

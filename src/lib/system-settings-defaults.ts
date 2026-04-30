/**
 * 系统配置默认值
 *
 * 当 DB 中无对应记录时，getSetting() 回退到这里的默认值。
 * 新增配置项：在这里加一行 + 启动时通过 seed 同步到 DB（不会覆盖已修改值）。
 */

export interface SystemSettingDefault {
  value: string;
  category: "proxy" | "system" | "wechat";
  label: string;
  description: string;
}

export const SYSTEM_SETTING_DEFAULTS: Record<string, SystemSettingDefault> = {
  "proxy.holiday_cn_base": {
    value: "https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master",
    category: "proxy",
    label: "节假日数据源",
    description:
      "拉取 holiday-cn 仓库的 CDN 基地址。失败时可改为 https://raw.githubusercontent.com/NateScarlet/holiday-cn/master 或国内镜像（如 https://gitee.com/mirrors/holiday-cn/raw/master）",
  },
};

export type SystemSettingKey = keyof typeof SYSTEM_SETTING_DEFAULTS;

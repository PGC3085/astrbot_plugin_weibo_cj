# 更新日志 (CHANGELOG)

## v1.0.0

首个独立版本。

- **插件重命名**：由 `astrbot_plugin_weibo_monitor` 重命名为 `astrbot_plugin_weibo_cj`，版本号重新从 `v1.0.0` 开始。
- **WebUI Cookie 管理**：订阅分组页面新增 Cookie 粘贴卡片，自动解析 `SUB`/`SUBP`/`ALF`/`XSRF-TOKEN`/`_T_WM` 等字段（仅回显掩码），在线验证后一键保存，无需重启插件。
- **浏览器伪装**：新增随机移动/桌面 UA 与 Accept-Language 池，补齐 `Accept-Encoding`、`Sec-Fetch-*` 等浏览器元数据头；可配置关闭。
- **Cookie 预热**：每轮抓取前访问 m.weibo.cn 首页，合并服务器下发的 `_T_WM`/`XSRF-TOKEN` 等新指纹，核心登录字段不覆盖。
- **域名限流冷却**：429/418 触发同域名冷却（默认 600 秒）并持久化；冷却期间所有请求统一等待，429 仅重试 1 次。
- **动态请求延迟**：会话请求数超过 20/50 次时，账号间延迟额外增加 5/10 秒。
- **强制休息**：连续 API 错误达到阈值或随机概率命中时，执行 ±10% 抖动的休息。
- **状态展示**：`/weibo_status` 与页面运行状态展示风控冷却和请求压力。
- **配置迁移**：首次启动自动从旧插件名迁移配置与 `monitor_data.json`。
- **项目初始化**：重写 README、重置 CHANGELOG、版本 `v1.0.0`。

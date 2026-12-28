# astrbot_plugin_weibo_cj

微博更新推送插件（AstrBot）。定时监控微博用户的动态更新，并把新微博（文字、原图、视频）推送到指定会话；同时支持热搜榜、每日总结、按会话的订阅分组，以及基于浏览器伪装的防封禁策略。

- **插件 ID**：`astrbot_plugin_weibo_cj`
- **版本**：`v1.0.2`
- **运行依赖**：`httpx`、`beautifulsoup4`
- **上游来源**：本项目在 `astrbot_plugin_weibo_monitor` 的基础上重命名、重新初始化版本，并加入防封禁与 WebUI Cookie 管理能力。反封禁策略参考本地 `dataabc/weibo-crawler`。

---

## 1. 功能特性

- **更新监控**：每次查询博主最新 10 条微博并写入 SQLite；只把 `last_id` 之后的新内容推送给订阅会话，自动过滤置顶。
- **启动防刷屏**：插件启动/重启后的首轮只同步游标和数据库、不推送，避免长时间停机或首次启动时历史微博刷屏。
- **多账号 / 多订阅**：支持 UID、主页链接、`/n/用户名` 三种输入；一个会话可收全部博主或只收指定博主。
- **订阅页面增强**：每个监控博主词条显示最近一条微博的发布时间，并提供「推送测试」按钮，把最近一条已入库微博推给该博主的订阅会话。
- **Cookie WebUI 管理**：在插件详情页粘贴 Cookie，自动解析 `SUB`/`SUBP`/`ALF` 等字段（只显示掩码）、在线验证，验证通过后一键保存。
- **浏览器伪装**：随机轮换移动/桌面 UA 与 `Accept-Language`，补齐 `Sec-Fetch-*` 等浏览器元数据头。
- **防封禁退避**：Cookie 预热刷新设备指纹、429/418 域名级冷却、动态请求延迟、连续错误/随机概率强制休息。
- **图文视频推送**：自动下载原图与视频（720p/HD/LD 自动选择），文字与媒体分别发送；推送消息参考 B 站监控插件格式，附带发布时间与链接。
- **热搜监控**：定时推送热搜 Top N，可过滤广告位、配置间隔与消息模板。
- **过滤规则**：屏蔽词（黑名单）优先，再按白名单关键词过滤，可分别控制原创/转发推送。
- **可靠投递**：新微博先持久化到 outbox 再推送；失败正文指数退避重试，重启不丢待办。
- **运行状态与统计**：页面展示 Cookie 健康、下次检查、风控冷却、近 7 天推送统计与博主排行。
- **配置迁移**：首次启动自动从旧插件名 `astrbot_plugin_weibo_monitor` 迁移配置和数据。

---

## 2. 安装

### 2.1 插件市场

在 AstrBot WebUI 的插件市场搜索 `astrbot_plugin_weibo_cj`，安装并启用。

### 2.2 手动安装

1. 把本目录复制到 AstrBot 插件目录：

```text
data/plugins/astrbot_plugin_weibo_cj/
├── main.py
├── db.py
├── metadata.yaml
├── _conf_schema.json
├── requirements.txt
├── logo.png
├── README.md
├── CHANGELOG.md
└── pages/subscription-mappings/
    ├── index.html
    ├── app.js
    └── style.css
```

2. 安装依赖并重启/重载插件：

```bash
pip install httpx beautifulsoup4
```

---

## 3. 首次配置（三步）

### 第 1 步：配置 Cookie

打开插件详情页 →「订阅分组管理」→ 顶部 **Cookie 登录凭据** 卡片：

1. 浏览器登录 [m.weibo.cn](https://m.weibo.cn/)，F12 → Network，复制任意 `m.weibo.cn` 请求头里的完整 `Cookie`；
2. 粘贴到页面文本框（支持 `Cookie: ...` 前缀、多行、JSON 引号）；
3. 点击 **解析并验证**，页面显示字段解析结果、ALF 有效期与登录验证结果；
4. 点击 **验证通过后保存**，无需重启即可生效。

AstrBot 管理员也可通过私聊执行以下命令。请勿将 Cookie 或配置导出串发到群聊。

```text
/weibo_cookie <完整 Cookie>
```

#### Cookie 刷新与恢复

开启 `enable_cookie_warmup` 后，每轮动态监控和 `/weibo_verify` 会先用 `SUB` 访问移动端首页。插件只合并白名单中的设备指纹和短期令牌，保留原有 `SUB`、`SUBP`。预热失败时沿用原 Cookie。新指纹被明确判为未登录时，会再次验证原 Cookie。网络异常时保留原配置，等待下次检查。

WebUI 和 `/weibo_cookie` 验证通过后才替换凭据。主配置保存成功后，插件将 Cookie、指纹和最近验证状态写入 `monitor_data.json`。启动时优先使用主配置，主配置为空时可恢复匹配的备份，兼容没有指纹的旧版备份。主配置和备份均含明文凭据，导出串仅作 Base64 编码，请限制访问。

刷新不能重新登录。若原 Cookie 也被判定为未登录，请在浏览器重新登录并更新凭据。

### 第 2 步：获取会话 ID

在要接收推送的群聊或私聊执行：

```text
/weibo_umo
```

只复制命令返回的完整会话 ID；不要填平台原始群号、QQ 群号或用户号。

### 第 3 步：添加监控与订阅

在「订阅分组管理」页面：

1. 在“监控博主”中添加 UID 或主页链接：
   - `1234567890`
   - `https://weibo.com/u/1234567890`
   - `https://m.weibo.cn/u/1234567890`
   - `https://weibo.com/n/用户名`
2. 添加一行会话订阅，粘贴第 2 步得到的会话 ID。
3. 选择“全部微博博主”或“仅指定博主”并勾选。
4. 按需勾选热搜、每日总结，点击保存。

推送就绪条件：**Cookie 有效 + 至少一个监控博主 + 至少一个有效订阅分组**。

---

## 4. 常用命令

| 命令 | 说明 |
| --- | --- |
| `/weibo_umo` | 获取当前会话 ID |
| `/weibo_verify` | 验证当前 Cookie 并显示登录用户 |
| `/weibo_cookie <cookie>` | 仅管理员，验证通过后更换 Cookie，立即生效 |
| `/weibo_check` | 立即检查第一个监控账号并推送最新一条 |
| `/weibo_check_all` | 立即检查全部账号 |
| `/weibo_status` | 查看监控状态、Cookie、风控冷却与配置缺口 |
| `/weibo_hot` | 手动查询热搜榜 |
| `/weibo_summary` | 手动触发昨日总结 |
| `/weibo_get <链接>` | 抓取并推送单条微博（weibo.com / m.weibo.cn） |
| `/weibo_export` | 仅管理员，导出全部配置为 Base64 字符串 |
| `/weibo_import <串>` | 仅管理员，从导出串恢复配置 |

---

## 5. 配置说明

AstrBot WebUI → 插件设置 → `astrbot_plugin_weibo_cj`。

### 5.1 账号与认证

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `weibo_cookie` | 空 | **必填**，m.weibo.cn Cookie |
| `cookie_notification_target` | 空 | Cookie 失效/配置缺口的提醒会话 ID |

### 5.2 监控频率

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `check_interval` | 10 分钟 | 每轮检查基础间隔 |
| `check_interval_jitter` | 2 分钟 | 检查间隔随机浮动 |
| `request_interval` | 5 秒 | 多账号之间请求间隔 |
| `request_interval_jitter` | 1 秒 | 请求间隔随机浮动 |

### 5.3 防封禁与浏览器伪装

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `enable_browser_masquerade` | true | 随机 UA/Accept-Language/Fetch 元数据头 |
| `enable_cookie_warmup` | true | 每轮抓取前访问首页，合并服务器下发的新指纹 |
| `enable_dynamic_request_delay` | true | 请求超过 20/50 次后账号间延迟 +5/+10 秒 |
| `rate_limit_cooldown_sec` | 600 | 429/418 同域名冷却时长 |
| `consecutive_errors_before_rest` | 8 | 连续 API 错误强制休息阈值 |
| `random_rest_probability_percent` | 1 | 每账号随机休息概率 |
| `rest_duration_sec` | 180 | 强制休息基础时长（±10% 抖动） |

### 5.4 内容、媒体与投递

- 内容：消息模板（`{name}` `{created_at}` `{weibo}` `{link}`）、原创/转发开关。
- 媒体：图片下载、单条图片上限、视频下载、视频大小上限、临时文件保留时长。
- 投递：普通消息发送超时（默认 60 秒）。
- 过滤：屏蔽词 → 白名单，顺序为黑名单优先。
- 日志：滚动日志、每日记录、每日总结及时间。
- 热搜：开关、间隔、Top N、过滤广告、显示链接、消息模板。

---

## 6. 数据与日志

- 配置：`AstrBot/data/config/astrbot_plugin_weibo_cj_config.json`
- 数据：`AstrBot/data/plugin_data/astrbot_plugin_weibo_cj/`
  - `monitor_data.json`：`last_id_<uid>` 游标、待投递 outbox、Cookie 健康状态、风控冷却、订阅备份。
  - `weibo_posts.db`：SQLite 数据库，每个博主保留最近 10 条微博（正文、时间、链接、图片列表）。
  - `logs/YYYYMMDD.log`：每日推送/热搜记录。
  - `plugin.log`：滚动运行日志。
  - `temp_images/`：图片/视频临时目录。

> 从旧插件 `astrbot_plugin_weibo_monitor` 升级时，插件会自动读取旧配置文件和 `monitor_data.json` 并迁移，无需手工复制。

---

## 7. 消息格式与过滤

### 消息模板

默认格式参考 B 站监控插件，包含博主、发布时间、正文与链接：

```text
【微博更新】{name}
时间：{created_at}
{weibo}
链接：{link}
```

支持变量：`{name}`、`{created_at}`、`{weibo}`、`{link}`。

### 过滤顺序

```text
微博正文
  ↓ 命中屏蔽词？          → 不推送
  ↓ 白名单为空？          → 推送
  ↓ 包含任一白名单词？    → 推送
  ↓ 否则                  → 不推送
```

---

## 8. 常见问题

**Q：Cookie 验证通过但抓不到微博？**
执行 `/weibo_status`，确认“监控博主”和“有效订阅分组”已配置；检查链接格式与检查间隔。

**Q：群聊收不到推送？**
在目标群聊执行 `/weibo_umo`，核对订阅分组里填写的是命令返回的完整会话 ID；同时检查机器人主动消息权限和适配器连接。

**Q：出现 429 后多久恢复？**
插件会对该域名进入冷却（默认 600 秒，可配置），冷却状态持久化；冷却结束后只自动重试 1 次。

**Q：如何提高稳定性？**
检查间隔保持 10 分钟以上；开启浏览器伪装、Cookie 预热与动态延迟；监控账号数量控制在合理范围；定期更换 Cookie。

**Q：日志在哪里？**
`AstrBot/data/plugin_data/astrbot_plugin_weibo_cj/plugin.log`。

---

## 9. 开发与本地验证

```bash
python -m py_compile main.py db.py
ruff check main.py db.py
node --check pages/subscription-mappings/app.js
python -c "import json; json.load(open('_conf_schema.json', encoding='utf-8'))"
```

---

## 10. 致谢与参考

- 上游插件：`astrbot_plugin_weibo_monitor`（本项目的功能基础）。
- 防封禁策略：`dataabc/weibo-crawler`（Cookie 预热、动态延迟、随机休息、随机请求头）。
- WebUI 凭据管理思路：`astrbot_plugin_bilibili_cj`。
- API 文档：`docs/` 目录下 `01`–`06` 号文档。

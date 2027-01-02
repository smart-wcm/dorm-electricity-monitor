# 宿舍电费自动监控

> 西安交大宿舍电费自动监控：**v2.1 起推荐直接使用 Edge / Chrome 浏览器扩展**（静默抓取 + 定时保活 + 趋势图 + **Server 酱** / Bark / 飞书等提醒），也可搭配 **Windows 桌面端**保留 SMTP 邮件与 matplotlib 周/月报。
>
> **需处于校园网环境**（`ssn.xjtu.edu.cn` 是校内系统，公网不可达）。

![趋势图示例](assets/preview.png)

---

## 一、两种使用方式（按需选择）

| 方式 | 适合谁 | 核心特点 |
|---|---|---|
| **Edge / Chrome 浏览器扩展 v2.1**（**推荐**） | 浏览器常开、想要免桌面常驻、微信/iOS 秒级提醒 | **静默抓取 + 25 分钟会话保活**、3 步初始化向导、浅色天空蓝/米白 4 标签仪表盘（含深色模式）、双层交互式趋势图与高清 PNG 导出、电价折算、**充值到账提醒**、低余额防刷屏冷却（充值自动复位）、Markdown 周/月报、**Server 酱（微信免费推荐）** / Bark / 飞书 / 企微 / 钉钉 / PushPlus / 自定义 Webhook |
| **Windows 桌面端** | 需要 SMTP 邮件预警与 matplotlib 周/月报趋势图 | 支持 **插件联动模式（`XJTU_BRIDGE_MODE=1`，推荐）**、内置 WebView2 登录模式及手动 `cid` 模式；单进程含托盘、本地网页报告与任务计划开机自启 |

> 两种方式共享兼容的 `dorm_balance.json` 历史存档格式，既可独立使用，也可在扩展「设置」最底部开启可选的 **桌面端联动（方案 A）** 同时运行。详细扩展教程见 [Edge插件使用说明.md](Edge插件使用说明.md)。

---

## 二、快速开始

### 第 1 步 · 下载（[Releases 页面](https://github.com/smart-wcm/dorm-electricity-monitor/releases)）

| 资产 | 形态 | 说明 |
|---|---|---|
| `dorm-elec-monitor_v2.1.0_extension.zip` | 浏览器扩展（**推荐**） | 解压后在 `edge://extensions` / `chrome://extensions` 开启开发者模式，加载含 `manifest.json` 的文件夹 |
| `dorm-elec-monitor_v2.1.0_onedir.zip` | 桌面端目录版 | 解压后是一整个文件夹（启动快、误报低），**不能只拿 exe** |
| `dorm-elec-monitor_v2.1.0_onefile.exe` | 桌面端单文件版 | 单个 exe，拷到任意目录双击即用（首启解压稍慢） |

> 桌面端两个形态功能完全相同，**不要放在同一目录**（数据与锁文件会互相干扰）。

### 第 2 步 · 初始化配置

- **浏览器扩展（推荐）**：
  1. 加载扩展后打开图标，按 **3 步初始化向导**填写本人 `roomId`、低余额预警线和可选电价（元/度）。
  2. 第二步选填 **Server 酱 SendKey**（`sct.ftqq.com` 微信扫码登录免费获取；也支持后续在「推送」页改用 Bark / 飞书 / 企微 / 钉钉等）。
  3. 点击「保存并登录查询」：若浏览器已登录交大账号会自动静默取数，否则自动打开 `login.xjtu.edu.cn` 完成认证即可。
  4. 已有桌面端历史记录的话，可在「记录」页一键导入 `dorm_balance.json`。

- **Windows 桌面端**：
  - 首次双击 exe 会弹出图形配置向导，填写 `roomId`、查询方式（**用浏览器插件推送** / **用学校网页登录** / 手填 `cid`）、收件邮箱与 SMTP 授权码（**注意：授权码不是邮箱登录密码**）。
  - 启用 **插件联动模式（方案 A）** 时：在桌面端托盘右键 → **「复制插件联动密钥」**，再贴入扩展「设置」最底部折叠区「桌面端联动」并测试连通即可。

### 第 3 步 · 日常使用

#### 浏览器扩展（v2.1）
- **概览**：当前余额、4 格 KPI（近 24h 用电与度数 / 日均与预计可用 / 近 N 天充值 / 会话保活状态与一键检测）、双层交互式 Canvas 趋势图（7/30 天切换、异常红柱、封顶充值绿柱、鼠标悬停 Tooltip、**保存高清 PNG**）。
- **记录**：带差额/度数/充值标色的历史明细，支持导入导出 `dorm_balance.json`。
- **推送**：浏览器桌面弹窗（点击「登录失效」通知直达重登）+ Webhook 推送（低余额默认 24h 冷却防刷屏、充值自动复位、**充值到账提醒**、异常用电、持续失败、Markdown 周/月报）。
- **设置**：完整迁移桌面端配置向导的全部高级参数（抓取/保活间隔、电价、周/月报周期、保留天数、异常检测 4 项、充值柱封顶倍数、连续失败时长等），最底部折叠保留可选方案 A 桌面端联动。

#### Windows 桌面端托盘菜单

右键右下角托盘图标：

![托盘右键菜单](assets/tray-menu.png)

| 菜单项 | 说明 |
|---|---|
| **余额 ¥xx · 更新于 …** | 当前余额和**最后一次成功抓取**的时间 |
| **上次运行：… · 存档 N 条** | 上一轮抓取时间；N = 本地累计的余额记录条数 |
| **立即抓取** | 不等 6 小时，现在就去查一次余额（联动模式下仍优先等待插件推送） |
| **登录学校账号** | 打开内置 WebView2 窗口完成学校认证（认证完成后自动隐藏） |
| **复制插件联动密钥** | 复制 32 位随机密钥（保存在 `.bridge_token`），用于与浏览器扩展方案 A 配对 |
| **打开网页报告** | 浏览器打开趋势图（`http://127.0.0.1:8765/`） |
| **开机自启** | 开关登录后自动启动，默认已开启 |
| **查看运行日志** | 用记事本打开 `dorm_monitor.log` |
| **退出监控** | 完全退出 |

托盘图标颜色 = 当前状态：🟦 正在抓取　🟩 最近一次成功　🟥 最近一次出错　⬜️ 刚启动还没抓到

![托盘图标](assets/tray-icon.png)

### 桌面端什么时候会发邮件

| 邮件 | 触发条件 | 频率 |
|---|---|---|
| 低余额预警 | 余额 ≤ 10 元 | ⚠️ **每轮都发**，即余额没充值前每 6 小时一封 |
| 用电异常 | 日耗电 ≥ 历史基线的 3 倍且单次 ≥ 5 元 | 最短间隔 1 天 |
| 周报 | 距上次满 7 天，且已积累 7 天数据 | 每 7 天 |
| 月报 | 距上次满 30 天，且已积累 30 天数据 | 每 30 天 |
| 抓取持续失败 / 插件未上报 | 连续失败或插件超 24 小时未上报 | 每 24 小时 |

> 周报/月报按**数据积累天数**触发，和抓取频率无关。桌面端网页报告（`http://127.0.0.1:8765/`）每 60 秒自动重载页面，但余额仅随抓取/上报更新；默认只绑定 `127.0.0.1`（仅本机可访问）。

### 停止 / 升级 / 迁移（桌面端）

- **停止**：托盘右键「退出监控」，或双击 `stop_dorm.bat`。
- **升级**：用新版 exe 直接覆盖旧版即可。`.env`、`.bridge_token` 和 `dorm_balance.json` 都在 exe 同目录，**不会被覆盖**。
- **迁移**：把整个文件夹拷过去即可（`.school-webview/` 与 `.env` 均属私人数据，勿公开分享）。

### 数据存在哪

全部落在 **exe（或脚本）同目录**，便携可迁移：

| 文件 | 作用 | 该不该给别人 |
|---|---|---|
| `.env` | 你的配置，**含 SMTP 授权码 / 可选 cid** | ❌ 绝不能提交/分享 |
| `.bridge_token` | 桌面端与浏览器扩展方案 A 的 32 位联动密钥 | ❌ 绝不能提交/分享 |
| `.school-webview/` | 内置 WebView2 独立浏览器会话目录 | ❌ 含登录会话 |
| `dorm_balance.json` | 历史余额存档 | ❌ 含你的用电记录 |
| `dorm_monitor.log` | 运行日志（滚动保留 3 份） | 一般不用 |
| `deploy/` | 网页报告（`index.html` + `chart.png`） | 一般不用 |

---

## 三、配置与源码运行

<details>
<summary><b>全部桌面端配置项（.env）</b></summary>

配置优先级：`.env` > 系统环境变量 > 代码内置默认值。更改配置后请退出并重启。

**必填（向导会自动写好）**

| 变量 | 含义 |
|---|---|
| `XJTU_BRIDGE_MODE` | `1` 启用浏览器插件联动模式（不主动弹 WebView2，仅接收插件上报并监测超时） |
| `XJTU_BRIDGE_TOKEN` | 可选；留空则首次启动自动生成 32 位随机密钥并保存至 `.bridge_token` |
| `XJTU_WEB_LOGIN` | `1` 使用内嵌 WebView2 网页登录，`0` 使用手动 `cid` |
| `XJTU_CID` | 仅手动模式需要，按敏感信息保管 |
| `XJTU_ROOM_ID` | 宿舍房间号，必须是正整数 |
| `XJTU_RECIPIENT` | 收件邮箱 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_TLS` | 发件 SMTP 服务器 / 端口（SSL 一般 465，STARTTLS 587）/ 加密方式（`ssl`\|`starttls`\|`none`） |
| `SMTP_USER` | 发件邮箱账号 |
| `SMTP_PASS` | SMTP 授权码（非登录密码） |

**可选**

| 变量 | 默认 | 含义 |
|---|---|---|
| `SMTP_FROM` | 空 | 发件人地址，留空则用 `SMTP_USER` |
| `THRESHOLD` | `10` | 低余额预警线（元） |
| `REPORT_CYCLE_DAYS` | `7` | 周报周期（天） |
| `MONTHLY_CYCLE_DAYS` | `30` | 月报周期（天） |
| `RETENTION_DAYS` | `100` | 历史存档保留天数 |
| `PRICE_PER_KWH` | `0` | 电价（元/度），填了会把金额折算成「度」 |
| `ANOMALY_MIN_SAMPLES` | `20` | 启用异常检测所需的最少记录数 |
| `ANOMALY_MULTIPLE` | `3.0` | 日耗电达到基线多少倍算异常 |
| `ANOMALY_MIN_USAGE` | `5.0` | 单次消耗低于此值不报异常（元） |
| `ANOMALY_COOLDOWN_DAYS` | `1` | 异常邮件最短间隔（天） |
| `RECHARGE_CAP_MULT` | `2.0` | 图中充值柱的封顶倍数 |
| `XJTU_INTERVAL_HOURS` | `6` | 抓取间隔（小时），最小 0.5 |
| `XJTU_SERVE_PORT` | `8765` | 网页服务端口 |
| `XJTU_SERVE_HOST` | `127.0.0.1` | 网页服务绑定地址，改 `0.0.0.0` 可让同网段设备访问（**无鉴权，请自行权衡**） |

</details>

<details>
<summary><b>不用向导，手工填 .env</b></summary>

```bash
cp .env.example .env
# 用记事本打开 .env，填上面「必填」那几项
```

**发件人 vs 收件人**：发件人 = `SMTP_USER`（你开了 SMTP 服务的那个邮箱），收件人 = `XJTU_RECIPIENT`（你平时看邮件的邮箱，可以和发件人相同）。

</details>

<details>
<summary><b>源码运行与测试</b></summary>

```bash
git clone https://github.com/smart-wcm/dorm-electricity-monitor.git
cd dorm-electricity-monitor
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt

python build_webview.py     # 编译内嵌 WebView2 组件（需 .NET Framework 4.8）
python config_wizard.py     # 图形向导（和 exe 首启同一个界面）
python dorm_elec_auto.py    # 启动托盘 + 后台常驻
```

调试与测试命令：

```bash
python dorm_elec_auto.py --dry-run      # 校验配置 + 预览将做什么，不抓不发
python dorm_elec_auto.py --test-email   # 发测试邮件
python dorm_elec_auto.py --once         # 跑一次就退出
python dorm_elec_auto.py --no-tray      # 不显示托盘
python test_core.py                     # Python 单元测试（30 项）
node --test test_extension.cjs          # 浏览器扩展单元测试（11 项）
```

> ⚠️ 请用项目自带的 `.venv` 跑，别用 anaconda 等其它环境——其它环境的 matplotlib 生成图表时可能直接崩溃。

</details>

---

## 四、遇到问题

<details>
<summary><b>浏览器扩展提示「需重登」或返回 500002</b></summary>

学校增加了短期有效的 `cid` 认证。扩展默认每 25 分钟静默保活一次，但若电脑长期休眠或学校强制踢出登录，会话仍会过期。点击扩展图标里的「立即查询并启用定时」或在桌面通知里点「登录失效」通知，在学校官网（`login.xjtu.edu.cn`）完成一次登录即可自动恢复。

</details>

<details>
<summary><b>双击桌面端没反应 / 一闪就没了</b></summary>

程序是「无控制台」模式，崩溃不会弹窗。先看日志：托盘右键 →「查看运行日志」，或直接打开 exe 同目录的 `dorm_monitor.log`。如遇残留锁（旧版强杀后偶发），删掉 exe 同目录的 `.dorm_elec.lock` 再启动即可（v2.0.2 起已根治）。

</details>

<details>
<summary><b>日志里报 ProxyError / WinError 10061</b></summary>

抓包类软件关掉后可能残留系统代理。程序已强制直连（v2.0.1 修复）。若仍出现：到「设置 → 网络和 Internet → 代理」把手动代理关掉。

</details>

<details>
<summary><b>日志里报 401 / 403 / 接口拒绝访问</b></summary>

接口要求校园网环境，请确认当前能访问 `ssn.xjtu.edu.cn`。

</details>

<details>
<summary><b>一直不发周报 / 月报</b></summary>

周报/月报要**同时**满足：已积累 ≥7（或 30）天数据，且距上次发送 ≥7（或 30）天。刚装上或换机后历史不够，先攒几天（也可直接导入已有 `dorm_balance.json`）。

</details>

<details>
<summary><b>杀毒软件报毒 / 启动被拦</b></summary>

PyInstaller 打包的 exe 常被误报，可加信任名单；或改用 `onedir` 版（或直接用纯浏览器扩展，零 exe 误报）。

</details>

---

## 五、它是怎么工作的

<details>
<summary><b>数据反推原理</b></summary>

学校不提供用电量接口，只给余额。所以用电量是**反推**出来的：

> 相邻两次采样的余额差 = 这段时间的用电量。余额下降 = 耗电，余额上升 = 充值。

异常检测不直接比较单次消耗（采样间隔不均匀时容易误判），而是把任意时间段的耗电**折算成「元/天」速率**，再和历史基线（中位数）比——这样偶尔漏跑几轮也不影响判定。

</details>

<details>
<summary><b>架构</b></summary>

```mermaid
flowchart LR
    S["学校 cems 页面与接口<br/>/cems/index/mobile/pay → electricity"] --> EXT["Edge / Chrome 扩展 v2.1<br/>静默 fetch + 25m 保活"]
    EXT -->|方案 B 独立运行| B1["Canvas 趋势图 / PNG 导出<br/>桌面通知 + Server酱/Bark/群机器人"]
    EXT -->|方案 A POST /api/balance<br/>X-Bridge-Token| D["dorm_elec_auto.py<br/>单进程桌面端"]
    S -.->|WebView2 / 手动 cid| D
    D --> STORE[("dorm_balance.json<br/>本地存档")]
    D --> MAIL["SMTP 邮件预警 / 周报 / 月报"]
    D --> WEB["deploy/chart.png + index.html<br/>127.0.0.1:8765"]
```

</details>

<details>
<summary><b>接口与鉴权</b></summary>

- **浏览器扩展**：每轮先后台 `fetch` 学校缴费入口 `/cems/index/mobile/pay`，若返回页面内 `loginUrl === ""` 且包含 32 位 `cid`，则直接带本次下发的 `cid` 请求 `electricity`（全程不弹新标签页、不持久化 `cid`）；仅在登录过期时回退打开官网登录页。
- **桌面端**：推荐启用 `XJTU_BRIDGE_MODE=1` 接收扩展推送；也可启用内置 WebView2 登录模式或手动填写 `XJTU_CID`（旧版手动抓取步骤见 [抓包指南](抓包指南.md)）。三种模式均无需在配置里保存学号或校园密码。

</details>

<details>
<summary><b>文件结构</b></summary>

```
dorm-electricity-monitor/
├── extension/            # Edge / Chrome 浏览器扩展 v2.1（推荐独立运行）
│   ├── manifest.json     # MV3 清单（按需申请 Webhook 域名权限）
│   ├── helpers.js        # 共享纯函数：解析/统计/异常/充值/周月报/Webhook
│   ├── read.js           # 页面注入读取 + 后台静默抓取与保活心跳
│   ├── ready.js          # 登录回退内容脚本
│   ├── worker.js         # 后台调度、保活、通知、Webhook、方案 A 桥接
│   ├── panel.html/.css/.js  # 浅色天空蓝/米白 4 标签仪表盘 + 3 步向导
│   └── icons/            # 16 / 48 / 128 px 蓝白渐变闪电图标
├── dorm_elec_auto.py     # 桌面端核心：采集/接收接口/存档/绘图/邮件/网页服务
├── school_web.py         # 内置 WebView2 子进程管理
├── SchoolWindow.cs       # WebView2 登录窗口源码（C# / .NET Framework 4.8）
├── build_webview.py      # 编译 WebView2 组件
├── tray_ui.py            # Windows 托盘：状态、立即抓取、登录、复制联动密钥、自启
├── autostart.py          # 任务计划自启管理（无权限时退回 HKCU Run）
├── config_wizard.py      # 首次配置图形向导（tkinter）
├── build_exe.py          # 一键打包 exe
├── setup.py              # 命令行配置工具
├── test_core.py          # Python 单元测试（30 项）
├── test_extension.cjs    # 浏览器扩展单元测试（11 项）
├── Edge插件使用说明.md   # 浏览器扩展详细使用说明
├── 抓包指南.md           # 旧版手动抓取 roomId 和 cid 教程
├── assets/               # README 配图（合成数据）
└── .env / .bridge_token / .school-webview/ / dorm_balance.json / deploy/ / release_assets/  # 本地生成，已 gitignore
```

</details>

<details>
<summary><b>自己打包 exe</b></summary>

```bash
pip install -r requirements.txt
python build_exe.py              # onedir（默认）：启动快（自动先编译 WebView2）
python build_exe.py --onefile    # 单文件：首启稍慢
```

产物在 `dist/`。数据文件不进包，运行时落在 exe 同目录。

</details>

---

## 六、安全与隐私

- 本项目**不含任何登录凭证**。但 `.env`（含 cid、SMTP 授权码、房间号、邮箱）、`.bridge_token`、`.school-webview/` 和 `dorm_balance.json` **属于你的隐私**，已在 `.gitignore` 中排除，**请不要提交或分享**。
- 所有数据只存在你本机，除你主动配置的邮件收件人或 Webhook 通道外不上传任何第三方。
- 浏览器扩展的 Webhook 域名使用 `optional_host_permissions`，仅在你点击「保存并授权」或「发送测试」时按目标域名申请。
- README 配图使用合成数据，不含任何真实用电记录。

---

## 七、免责声明

接口与字段为抓包逆向所得，学校可能随时调整。本项目仅供学习与个人用电管理之用，使用产生的任何后果由使用者自行承担，与学校及本仓库作者无关。请合理使用，不要对校园系统造成额外负担。

---

## 八、许可证

[MIT](LICENSE) — 自由使用、修改、分发，但需保留版权声明。

欢迎提 issue 和 PR。本人是第一次写这种工具，欢迎大佬指正 🙏

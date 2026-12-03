# TAPD 需求抓取器

把一条 TAPD 链接交给 AI（Qoder / Trae / Cursor 等），自动拿到需求标题、字段、描述、评论，并把描述和评论里的图片下载到本地，AI 可以直接看图、读 Markdown，不用再手工复制粘贴。

TAPD 的需求页和图片都需要登录态，AI 直接访问链接会被拦截。本仓库通过 TAPD 开放平台 API（`/stories`、`/comments`、`/files/get_image`）解决这个问题，提供两种用法：

| | 方案一：自建 MCP（本仓库） | 方案二：官方 TAPD MCP |
|---|---|---|
| 调用次数 | 一次 `tapd_fetch_story` 完成全部 | 需多轮：查详情 → 取图片链接 → 下载 → 评论 → 附件 |
| 图片 | 自动下载并写入 Markdown | 需 AI 自己串接口，临时链接 300 秒过期 |
| 输出 | Markdown 文件 + 本地图片目录 | 原始 JSON / HTML |
| 功能范围 | 只读：需求/缺陷/任务 + 评论 + 附件 | 全功能：读写需求、缺陷、任务、迭代、测试用例、工时等 |
| 依赖 | Node.js ≥ 18，零第三方包 | uv（uvx 自动管理 Python 环境） |
| 维护方 | 本仓库 | 腾讯云 TAPD 团队 |

日常「贴链接让 AI 干活」选方案一；需要 AI 回写 TAPD、建缺陷、填工时，用方案二。

---

## 获取 TAPD 凭证（两种方案通用）

1. 登录 TAPD，打开 [我的设置 → 个人访问令牌](https://www.tapd.cn/personal_settings/index?tab=personal_token)。
2. 点「创建个人访问令牌」，复制令牌（只显示一次，妥善保存）。

如果你的环境只能用 API 账号密码：进入「公司管理 → API 账号管理」，复制 API 账号和 API 密钥，用 `TAPD_API_USER` / `TAPD_API_PASSWORD` 代替 `TAPD_ACCESS_TOKEN`。

> 令牌等同于账号权限，不要写进代码仓库或公开分享。

---

## 方案一：自建 MCP（推荐）

### 1. 环境要求

Node.js 18 及以上（`node -v` 检查）。无需 `npm install`。

### 2. 配置到 Qoder / Trae

**Qoder**：`Ctrl+Shift+,` 打开设置 → 扩展管理 → 连接器 → 添加，粘贴下面的 JSON → 保存。

**Trae**：设置 → `MCP` → `添加` → `手动添加`，粘贴同样的 JSON → 确认。也可以写进项目根目录的 `.trae/mcp.json`。

```json
{
  "mcpServers": {
    "tapd": {
      "command": "node",
      "args": ["<仓库路径>/src/mcp-server.js"],
      "env": {
        "TAPD_ACCESS_TOKEN": "粘贴你的个人访问令牌",
        "TAPD_OUTPUT_DIR": "<仓库路径>/.tapd-fetcher"
      }
    }
  }
}
```

把 `<仓库路径>` 换成你克隆本仓库的位置，`/src/mcp-server.js` 不要改。Windows 用正斜杠，如 `D:/code/tapd-plug-in`；macOS / Linux 用绝对路径，如 `/Users/you/code/tapd-plug-in`。

假设仓库克隆在 `D:/code/tapd-plug-in`，`args` 就写成：

```json
"args": ["D:/code/tapd-plug-in/src/mcp-server.js"]
```

上面的 `env` 已把输出目录放进仓库（默认是 `~/.tapd-fetcher`），这一行就是：

```json
"TAPD_OUTPUT_DIR": "<仓库路径>/.tapd-fetcher"
```

同样把 `<仓库路径>` 换成你克隆本仓库的位置。Windows 用正斜杠，如 `D:/code/tapd-plug-in/.tapd-fetcher`；macOS / Linux 用绝对路径，如 `/Users/you/code/tapd-plug-in/.tapd-fetcher`。

假设仓库克隆在 `D:/code/tapd-plug-in`，`TAPD_OUTPUT_DIR` 就写成：

```json
"TAPD_OUTPUT_DIR": "D:/code/tapd-plug-in/.tapd-fetcher"
```

该目录已加入 `.gitignore`，不会误提交。不加这一行则使用默认值 `~/.tapd-fetcher`，Windows 下即 `C:\Users\用户名\.tapd-fetcher`。

可选环境变量：

| 变量 | 说明 | 默认值 |
|---|---|---|
| `TAPD_ACCESS_TOKEN` | 个人访问令牌（推荐） | — |
| `TAPD_API_USER` / `TAPD_API_PASSWORD` | API 账号 + 密钥，替代令牌 | — |
| `TAPD_OUTPUT_DIR` | Markdown 与图片的输出根目录 | `~/.tapd-fetcher`（Windows 如 `C:\Users\用户名\.tapd-fetcher`） |
| `TAPD_API_BASE_URL` | API 地址 | `https://api.tapd.cn` |

保存后展开 `tapd` 服务，能看到 `tapd_fetch_story` 工具即连接成功。

### 3. 使用

直接发一句话：

```
按这个需求实现：
https://www.tapd.cn/tapd_fe/12345678/story/detail/1190000000000000001
```

AI 会调用 `tapd_fetch_story`，拿到：

- 需求标题、状态、处理人、迭代、优先级等字段
- 描述和评论转成的 Markdown（表格、列表、链接、代码块都保留）
- 图片下载到本地，Markdown 中以 `images/01.png` 相对路径引用；需要看图时 AI 直接读取这些文件

也支持缺陷和任务链接，类型会按链接路径自动识别。

工具参数：

| 参数 | 必填 | 说明 |
|---|---|---|
| `url` | 是 | TAPD 需求/缺陷/任务完整链接，或仅 19 位工作项 ID（此时需传 `workspace_id`） |
| `workspace_id` | 否 | 项目 ID，链接已包含时不用传 |
| `download_images` | 否 | 是否下载图片，默认 `true` |
| `include_comments` | 否 | 是否抓取评论，默认 `true` |

### 4. 命令行用法

不想配 MCP，或想手动导出：

```bash
cd <仓库路径>
TAPD_ACCESS_TOKEN=你的令牌 node src/cli.js "https://www.tapd.cn/tapd_fe/12345678/story/detail/1190000000000000001"
```

```text
用法：tapd-fetch <TAPD链接> [选项]

选项：
  --out <目录>        输出根目录，默认 ~/.tapd-fetcher
  --no-images         不下载图片
  --no-comments       不抓取评论
  --json              只输出结果元信息 JSON
```

Windows 下可用 `npm link` 安装全局命令 `tapd-fetch`，或直接 `node src/cli.js`。

### 5. 输出结构

```text
~/.tapd-fetcher/
└── 1190000000000000001/
    ├── story.md          # 完整 Markdown，图片用相对路径引用
    └── images/
        ├── 01.png
        └── 02.jpg
```

想放进当前项目，把 `TAPD_OUTPUT_DIR` 设为项目的 `.tapd` 目录即可。

### 6. 故障排查

| 现象 | 原因与处理 |
|---|---|
| `未配置 TAPD 凭证` | MCP 配置的 `env` 里没填 `TAPD_ACCESS_TOKEN`，改完保存并重连服务 |
| `401 Unauthorized` | 令牌无效或已过期。工具会先试 `Authorization: Bearer`，再回退 `access_token` 查询参数；仍失败就重新生成令牌 |
| `链接里没有项目 ID` | 用的不是完整链接。需要 `https://www.tapd.cn/tapd_fe/<项目ID>/story/detail/<需求ID>` |
| `没有返回需求数据` | 令牌对项目没有权限，或需求 ID 属于其他项目 |
| 图片提示「未能下载（保留原链接）」 | 个别图片地址不受 `files/get_image` 支持，Markdown 里会保留原始链接，不影响正文 |
| MCP 服务连不上 | `command` 里的 `node` 不在客户端 PATH，改成 `node.exe` 的绝对路径（`where node` 查询） |

---

## 方案二：官方 TAPD MCP

由腾讯云 TAPD 团队维护（PyPI 包 [`mcp-server-tapd`](https://pypi.org/project/mcp-server-tapd/)，源码在 [cnb.cool/tapd_mcp/mcp-server-tapd](https://cnb.cool/tapd_mcp/mcp-server-tapd)），覆盖需求、缺陷、任务、迭代、测试用例、评论、工时、Wiki 等全量读写接口。

### 1. 安装 uv

Windows 任选一种：

```powershell
# PowerShell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"

# 或 winget
winget install --id=astral-sh.uv -e
```

macOS / Linux：

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
# 或
brew install uv
```

安装后重开终端，`uvx --version` 能输出版本号即可。首次运行 `uvx mcp-server-tapd` 会自动下载包和 Python 3.13 环境。

### 2. 配置到 Qoder / Trae

和方案一相同的位置，粘贴：

```json
{
  "mcpServers": {
    "mcp-server-tapd": {
      "command": "uvx",
      "args": ["mcp-server-tapd"],
      "env": {
        "TAPD_ACCESS_TOKEN": "粘贴你的个人访问令牌",
        "TAPD_API_BASE_URL": "https://api.tapd.cn",
        "TAPD_BASE_URL": "https://www.tapd.cn"
      }
    }
  }
}
```

只用令牌即可，`TAPD_API_USER` / `TAPD_API_PASSWORD` 二选一。`BOT_URL`（企业微信机器人）不填。

Windows 上如果客户端找不到 `uvx`，把 `command` 改成绝对路径：

```json
"command": "C:/Users/你的用户名/.local/bin/uvx.exe"
```

保存后展开服务，应能看到 `get_stories_or_tasks`、`get_image`、`get_comments` 等一批工具。

### 3. 让 AI 按链接拉需求

官方 MCP 没有「一个链接搞定」的工具，需要在提示词里把流程说清楚：

```
按这个 TAPD 需求实现：
https://www.tapd.cn/tapd_fe/12345678/story/detail/1190000000000000001

步骤：
1. 从链接解析 workspace_id=12345678，需求 id=1190000000000000001
2. 用 get_stories_or_tasks 拉详情，entity_type=stories，fields 要包含 description
3. 描述里的每张图片，先调 get_image 换 download_url，再立刻下载（链接 300 秒过期）
4. 用 get_comments 拉评论，entry_type=stories，评论里的图片同样处理
5. 全部看完再开始改代码
```

AI 内部实际调用的接口：

| 步骤 | 工具 | 关键参数 |
|---|---|---|
| 1. 查需求 | `get_stories_or_tasks` | `workspace_id`，`options: { entity_type: "stories", id, fields: "id,name,description,status,owner,created" }` |
| 2. 图片换下载地址 | `get_image` | `workspace_id`，`options: { image_path: "<img src 原值>" }` → 返回 `download_url` |
| 3. 查评论 | `get_comments` | `workspace_id`，`options: { entry_id, entry_type: "stories" }` |
| 4. 查附件 | `get_story_attachments` | `workspace_id`，`options: { entry_id }` |
| 5. 查项目 | `get_user_participant_projects` | 不知道 `workspace_id` 时先调这个 |

缺陷和任务把 `entity_type` 换成 `bugs` / `tasks`，评论 `entry_type` 换成 `bugs` / `tasks`，附件工具换成对应的接口。

### 4. 与自建方案的取舍

- 官方 MCP 胜在能力全：能建需求、改状态、加评论、填工时，适合让 AI 直接操作 TAPD。
- 但「读一条需求给 AI 写代码」这个场景，它要 5 次以上工具调用，图片还得 AI 自己下载、自己判断过期，长会话里容易漏图。
- 两个 MCP 可以同时安装，互不冲突：自建版负责快速拉需求，官方版负责回写和批量查询。

---

## 典型使用场景（TAPD + ShowDoc）

前后端一起提需求、后端先完成、你只做前端时，最省事的做法是把「后端状态」和「接口来源」一次说清楚，剩下的交给两个 MCP 协作。

### 准备（一次）

1. 同时配置 `tapd` 和 `showdoc` 两个 MCP（ShowDoc 侧见 [showdocMCP](https://github.com/ak3489/showdocMCP)）。
2. 可选：把「只做前端、不改后端」写进项目根 `AGENTS.md`（见文末附录），之后提示词里不用每次重复职责范围。

### 场景一：接口文档在 ShowDoc

后端在需求评论里贴了 ShowDoc 链接，直接这样发：

> 按这个 TAPD 需求实现前端：
> https://www.tapd.cn/tapd_fe/&lt;项目ID&gt;/story/detail/&lt;需求ID&gt;
>
> 后端接口已完成，接口文档在需求评论的 ShowDoc 链接里。
> 只改前端；接口字段以文档为准，缺失的先列假设再实现。
> 完成后列出改动文件和需要我确认的点。

AI 会依次：

1. `tapd_fetch_story` 拉取需求正文、字段和评论；
2. 从评论中识别 ShowDoc 链接，调用 `showdoc_fetch_page` 读取接口定义；
3. 评论里的接口截图会随 TAPD 抓取一起下载，AI 直接看图；
4. 按前端范围实现，最后给出改动清单和待确认项。

### 场景二：接口信息直接贴在评论里

没有 ShowDoc，只有文字或截图：

> 按这个 TAPD 任务做前端：
> https://www.tapd.cn/tapd_fe/&lt;项目ID&gt;/task/detail/&lt;任务ID&gt;
>
> 后端已完成，接口参数和返回值在评论里（有截图），以评论为准。
> 只改前端，不改后端接口和数据库。

AI 会从 `tapd_fetch_story` 返回的评论 Markdown 和本地图片中提取字段。

### 场景三：后端完成了，但没有文档

> 按这个需求做前端：
> https://www.tapd.cn/tapd_fe/&lt;项目ID&gt;/story/detail/&lt;需求ID&gt;
>
> 后端接口已完成但没有文档，按项目现有接口风格推断；
> 不确定的字段先列假设，不要编造字段名。只改前端。

这种情况下 AI 会把假设单独列出来，方便你找后端确认。

### 提示词要点

- **后端状态**：已完成 / 联调中 / 未开始。
- **接口来源**：ShowDoc 链接 / 评论截图 / 无文档，以及「以谁为准」。
- **改动范围**：只改哪些目录，哪些不动（后端、数据库、公共组件）。
- **完成标准**：改动清单、自测方式、待确认项。

反例是只说「这个需求做一下」——AI 无法判断接口来源和端分工，容易把后端一起规划。

### 任务和缺陷链接同样支持

TAPD 任务（`/task/detail/...`、`/prong/tasks/view/...`）和缺陷链接都能被 `tapd_fetch_story` 识别，类型按链接自动判断。

## 项目结构

```text
src/
├── mcp-server.js    # MCP stdio 服务，暴露 tapd_fetch_story
├── tapd.js          # 链接解析、API 请求、图片下载、Markdown 组装
├── html-to-md.js    # TAPD 富文本 → GFM Markdown
└── cli.js           # 命令行入口
test/
└── e2e-mock.mjs     # 本地 mock TAPD 的端到端测试
```

## 测试

```bash
node test/e2e-mock.mjs
```

测试会起一个本地 mock TAPD 服务，验证链接解析、Bearer 鉴权、需求/评论/附件抓取、图片去重下载、Markdown 转换和文件落盘，不需要真实令牌。

## 附：前后端混合需求，如何让 AI 只做前端

TAPD 需求经常前后端一起提，而 MCP 抓回来的是整条需求。AI 不会自动知道「你只负责前端」——需求的「开发人员」字段只到人，不区分端；描述里没写端分工时，它会把接口、表结构、服务端逻辑一起规划。

两个办法：

1. **每次说一句**：「这次只做前端，后端接口不在范围内，缺少接口先用 mock。」可控，但要重复。
2. **写进 AI 规则（推荐）**：一次配置，长期生效。

### Qoder

- 最省事：在项目根目录创建 `AGENTS.md`，Qoder 会自动识别，不需要任何设置入口。想让所有项目都生效，可以放到用户级目录 `~/.qoder-cn/rules/`。
- 也可以写项目级文件 `.qoder/rules/<规则名>.md`（随 Git 共享）。部分版本的设置里有「规则」页（`Ctrl+Shift+,` → 规则）；没有这个入口时直接建文件即可。
- 注意：设置里的「记忆」（`MEMORY.md` 和主题记忆文件）是 Qoder 自动积累的项目知识，不是规则，不要把职责约束写进去——它可能被自动整理，也不保证每轮都作为强指令生效。

### Trae

- 项目规则文件：`.trae/rules/project_rules.md`，保存后对当前项目生效。

### 规则示例

```md
## TAPD 需求分工
- 我只负责前端（技术栈：<填写>）。
- 从 TAPD 需求中只提取前端范围；后端接口、数据表、服务端逻辑不在本次实现内。
- 需求未明确接口时，按现有 API 约定推断，开始前列出假设；没有接口先 mock。
- 不修改后端目录或服务代码。
```

需求本身如果拆成了「前端/后端」子需求，或描述里明确标注了端，AI 能按子项识别；否则一律需要上面的说明。

## 安全

- 令牌只放在 MCP 配置的 `env` 或环境变量里，不要提交到仓库。
- 抓取到的需求内容可能包含敏感信息，输出目录（`~/.tapd-fetcher`）按需清理。
- 工具只做只读 GET 请求，不会修改 TAPD 数据。

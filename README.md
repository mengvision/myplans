# 项目计划

个人计划与日志。项目计划、感想、草稿本和 Daily 写在同一套页面里，正文用 Markdown，数据保存在本机 SQLite 文件中。浏览器之外，也可以用访问令牌通过 CLI 或 Cursor MCP 读写。

## 功能

- **看板**：按状态分列。列可以新建、改名、改色、删除。卡片可拖到其他列或调整顺序，列内可直接改标题。
- **表格**：同一批任务的列表。可按标题、状态、分类、截止日期排序。
- **分类**：默认有工作、生活、娱乐。可筛选、新建、改名、删除。删掉分类后，原任务归到剩下的分类。
- **搜索**：匹配标题、正文、标签、分类名和状态名。
- **任务页**：半屏或全屏打开。可改标题、状态、分类、截止日期和标签。正文由 Milkdown Crepe 编辑，支持标题、列表、任务清单、表格等 Markdown。可导出为 `.md`。从网页或表格粘贴表格时，会尽量转成 Markdown 表格。
- **感想 / 草稿本**：和计划页分开存放。正文同样用 Markdown，页面之间可以互相链接。
- **Daily**：按天记录。可在源码里编辑，支持搜索、下载，以及按周、月、年回看。
- **删除**：删除任务后短时间内可以撤销。
- **计算器**：任意页面都可以打开，用法接近 Python 命令行。输入表达式后回车出结果，`_` 是上次结果，也可以给变量赋值。
- **快捷键**：`N` 新建任务，`Ctrl/⌘ Shift =` 打开或关闭计算器，`Esc` 关闭任务页或退出全屏。
- **日期**：未完成且已过期的任务标为逾期；当天显示「今天」，次日显示「明天」。
- **登录**：第一次打开时设置用户名和密码。之后用访问令牌和刷新令牌保持登录，关掉页面再打开不用重输密码。点右上角账号打开设置，可改密码、编辑器样式，并管理令牌、审计和历史。
- **访问令牌**：在账号设置里创建 Personal Access Token，给 CLI、MCP 或脚本使用。可按 Daily、计划、感想、草稿、分组分类、分享、审计和历史分别授权。创建后会给出 Cursor MCP 配置。
- **历史版本**：浏览器、CLI 和 Agent 的写入会形成版本。可以按版本或时间回看，也可以恢复；恢复会生成新版本，旧历史还在。
- **审计日志**：浏览器、CLI 和 MCP 的访问会记下来，便于以后追查。
- **分享**：任务页或感想页可以单独开放。对方凭链接和认证码只能阅读这一页，不能从这里进入其他页面。

## 分享一页

在任务页或感想页点分享，打开「开放访问」，会得到链接和认证码。关掉开放访问后，链接立刻打不开；再次打开会沿用原来的链接和认证码。更换认证码后，链接不变，旧认证码立刻失效。

链接用的是你打开这个应用时的地址。给局域网里的人时，用电脑的局域网地址打开后再复制。开发时用 `npm run dev:lan`。放到 NAS，或用内网穿透暴露到公网时，用那个域名打开再复制，认证方式不变。

看板、分组、分类和分享管理都要登录。发给别人的页面仍只用认证码，不需要这个账号。密码忘了，在服务器上运行 `npm run reset-auth`，任务不会删，下次打开重新设置账号。访问令牌会一并失效，审计和历史版本会保留。

## 访问令牌、CLI 和 MCP

点右上角账号，打开设置里的「访问令牌」，填写名称并勾选权限。明文只显示一次。创建成功后，页面会给出 Cursor MCP 配置和 CLI 登录命令。更完整的说明见 [docs/mcp-cli.md](docs/mcp-cli.md)，设置里也有「MCP 与 CLI」一页。

CLI 先登录，再查 Daily 或改计划：

```bash
npm run myplans -- login --url http://127.0.0.1:5173 --token mpat_...
npm run myplans -- daily week
npm run myplans -- daily month
npm run myplans -- daily year
npm run myplans -- plans list
npm run myplans -- history list
```

不写周、月、年时，分别取当前周、当前月和今年。读命令可加 `--at <版本号或时间>`，输出可加 `--json`。登录信息保存在 `~/.config/myplans/config.json`，也可以改用环境变量 `MYPLANS_URL` 和 `MYPLANS_TOKEN`。

本机 Cursor 可用 stdio MCP：

```json
{
  "mcpServers": {
    "myplans": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/path/to/myplans",
      "env": {
        "MYPLANS_URL": "http://127.0.0.1:5173",
        "MYPLANS_TOKEN": "mpat_..."
      }
    }
  }
}
```

远程或 Docker 部署时，用 HTTP MCP。开发服务器和 preview 都会提供 `/mcp`：

```json
{
  "mcpServers": {
    "myplans": {
      "url": "https://你的域名/mcp",
      "headers": {
        "Authorization": "Bearer mpat_..."
      }
    }
  }
}
```

把上述内容写入 `~/.cursor/mcp.json`，或当前项目的 `.cursor/mcp.json`，然后在 Cursor 里重载 MCP。HTTP 方式必须带访问令牌，网页登录 Cookie 不能代替它。

默认状态列是计划、进行中、完成、放弃。数据库还没有初始化时，会先尝试读浏览器里旧的本地数据，没有则写入一份内置示例任务。

## 技术架构

浏览器里是 React 单页应用。读写不走独立后端进程，而是挂在 Vite 开发服务器和 `vite preview` 上的中间件。构建产物 `dist/` 只有静态页面，不能单独当成完整服务。

```
浏览器 (React)          CLI / Cursor MCP
  看板 / Daily / 设置         │
        │  fetch              │  PAT
        ▼                     ▼
Vite 开发服务器 或 vite preview
  server/plugin.ts    /api/*    /mcp
        │
        ▼
server/store.ts       Node.js 内置 node:sqlite
        │
        ▼
data/anye.db          单文件 SQLite（WAL）
```

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 界面 | `src/` | React 19。任务、分组、分类的筛选、排序和编辑都在内存里进行，变更后按条写回。 |
| 设置 | `src/components/SettingsDialog.tsx` | 账号、编辑器、访问令牌、审计、历史，以及 MCP 与 CLI 说明。 |
| 正文编辑 | `src/components/PageEditor.tsx` | Milkdown Crepe，把 Markdown 回写到任务正文。 |
| 接口 | `server/plugin.ts` | Vite 插件。开发服务器和 preview 服务器共用同一套路由，包括 `/mcp`。 |
| 存储 | `server/store.ts` | `node:sqlite` 的 `DatabaseSync`。库文件是进程工作目录下的 `data/anye.db`。 |
| 版本 | `server/history.ts` | 写入形成 revision；Daily 用 diff，并定期打 snapshot。 |
| CLI | `cli/myplans.ts` | 用访问令牌调用同一套 HTTP 接口。 |
| MCP | `mcp/server.ts` | stdio 与 HTTP 共用同一组工具，覆盖 Daily、计划、感想、草稿、历史和审计。 |

接口只接受 JSON，单次请求体上限约 2 MB。页面启动仍可用 `GET /api/tasks`。之后按资源读写，例如 `/api/plans`、`/api/daily/weeks/current`。读接口可加 `?at=<版本号或时间>` 回看过去。

库内表包括 `tasks`、`groups`、`categories`、`meta`、`shares`、`owner`、`sessions`、`pats`、`revisions`、`changes`、`blobs`、`snapshots`、`audit_log`。只有一个账号。浏览器访问令牌大约 15 分钟，放在内存里；刷新令牌大约 30 天，放在 `HttpOnly` Cookie 里。分享页不走这套登录。CLI 和 MCP 使用账号设置里创建的 `mpat_` 令牌。

`node:sqlite` 从 Node.js 22.5 起提供，启动时需要 `--experimental-sqlite`。`package.json` 里的 `dev` 和 `preview` 已经带上这个参数。

## 环境

- Node.js 22.5 或更高版本
- npm（随 Node.js 提供）
- Docker 部署另需 Docker Engine

## 本地开发

```bash
npm install
npm run dev
```

开发服务器监听 `http://127.0.0.1:5173`。修改前端会热更新；任务数据在 `data/anye.db`，该目录已被 Git 忽略。

要让局域网里的人打开分享链接，改用 `npm run dev:lan`，然后用这台电脑的局域网地址访问。

## 构建

```bash
npm run build
```

`npm run build` 先执行 `tsc -b` 做类型检查，再执行 `vite build`。静态文件输出到 `dist/`。这一步不启动接口，也不能代替下面的部署命令。

## Git 部署

在服务器上拉取仓库，安装依赖，构建，然后用 Vite preview 同时提供页面和 `/api`。数据库留在服务器的 `data/` 目录，不进入 Git。

```bash
git clone <仓库地址> myplans
cd myplans
npm ci
npm run build
node --experimental-sqlite ./node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port 4173
```

浏览器访问 `http://<服务器>:4173`。

更新时保留 `data/`，只更新代码并重启 preview 进程：

```bash
git pull
npm ci
npm run build
```

构建完成后停掉原来的 preview 进程，再用同一条 `node --experimental-sqlite ... preview` 命令启动。`data/anye.db` 以及旁边的 `anye.db-wal`、`anye.db-shm` 不要删。

用 Nginx 或其他反向代理转发到 `127.0.0.1:4173` 即可。需要同时转发页面、`/api` 和 `/mcp`。不要把 `dist/` 配成纯静态站点，否则页面能打开，读写接口和 MCP 会失败。

## Docker 部署

镜像里执行的是同一套构建和 preview。数据库放在命名卷里，重建容器不会清掉任务。

在项目根目录保存 `Dockerfile`：

```dockerfile
FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 4173

CMD ["node", "--experimental-sqlite", "./node_modules/vite/bin/vite.js", "preview", "--host", "0.0.0.0", "--port", "4173"]
```

以及 `.dockerignore`，避免把本机依赖、构建产物和数据库打进镜像：

```gitignore
node_modules
dist
data
.git
```

构建并运行：

```bash
docker build -t myplans .
docker run -d --name myplans -p 4173:4173 -v myplans-data:/app/data --restart unless-stopped myplans
```

更新：

```bash
git pull
docker build -t myplans .
docker rm -f myplans
docker run -d --name myplans -p 4173:4173 -v myplans-data:/app/data --restart unless-stopped myplans
```

卷名 `myplans-data` 要保持不变，它对应容器内的 `/app/data`，也就是 `anye.db` 的位置。容器起来后，网页在 `http://<服务器>:4173`，MCP 在同一地址的 `/mcp`。

## 数据文件

| 文件 | 说明 |
| --- | --- |
| `data/anye.db` | 主库 |
| `data/anye.db-wal` | 预写日志，进程运行时可能存在 |
| `data/anye.db-shm` | WAL 索引，进程运行时可能存在 |

备份时先停掉 preview 进程或容器，再复制这三个文件。Git 部署复制备份到 `data/` 旁；Docker 部署备份对应的命名卷。

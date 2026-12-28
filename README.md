# 项目计划

个人任务页。同一份任务可以在看板和表格里查看、编辑，正文用 Markdown，数据写在本机 SQLite 文件里。

## 功能

- **看板**：按状态分列。列可以新建、改名、改色、删除。卡片可拖到其他列或调整顺序，列内可直接改标题。
- **表格**：同一批任务的列表。可按标题、状态、分类、截止日期排序。
- **分类**：默认有工作、生活、娱乐。可筛选、新建、改名、删除。删掉分类后，原任务归到剩下的分类。
- **搜索**：匹配标题、正文、标签、分类名和状态名。
- **任务页**：半屏或全屏打开。可改标题、状态、分类、截止日期和标签。正文由 Milkdown Crepe 编辑，支持标题、列表、任务清单、表格等 Markdown。可导出为 `.md`。
- **删除**：删除任务后短时间内可以撤销。
- **计算器**：任意页面都可以打开，用法接近 Python 命令行。输入表达式后回车出结果，`_` 是上次结果，也可以给变量赋值。
- **快捷键**：`N` 新建任务，`Ctrl/⌘ Shift =` 打开或关闭计算器，`Esc` 关闭任务页或退出全屏。
- **日期**：未完成且已过期的任务标为逾期；当天显示「今天」，次日显示「明天」。
- **登录**：第一次打开时设置用户名和密码。之后用访问令牌和刷新令牌保持登录，关掉页面再打开不用重输密码。
- **分享**：任务页或感想页可以单独开放。对方凭链接和认证码只能阅读这一页，不能从这里进入其他页面。

## 分享一页

在任务页或感想页点分享，打开「开放访问」，会得到链接和认证码。关掉开放访问后，链接立刻打不开；再次打开会沿用原来的链接和认证码。更换认证码后，链接不变，旧认证码立刻失效。

链接用的是你打开这个应用时的地址。给局域网里的人时，用电脑的局域网地址打开后再复制。开发时用 `npm run dev:lan`。放到 NAS，或用内网穿透暴露到公网时，用那个域名打开再复制，认证方式不变。

看板、分组、分类和分享管理都要登录。发给别人的页面仍只用认证码，不需要这个账号。密码忘了，在服务器上运行 `npm run reset-auth`，任务不会删，下次打开重新设置账号。

默认状态列是计划、进行中、完成、放弃。数据库还没有初始化时，会先尝试读浏览器里旧的本地数据，没有则写入一份内置示例任务。

## 技术架构

浏览器里是 React 单页应用。读写不走独立后端进程，而是挂在 Vite 开发服务器和 `vite preview` 上的中间件。构建产物 `dist/` 只有静态页面，不能单独当成完整服务。

```
浏览器 (React)
  看板 / 表格 / 任务页
        │  fetch
        ▼
Vite 开发服务器 或 vite preview
  server/plugin.ts    /api/tasks  /api/groups  /api/categories
        │
        ▼
server/store.ts       Node.js 内置 node:sqlite
        │
        ▼
data/anye.db          单文件 SQLite（WAL）
```

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 界面 | `src/` | React 19。任务、分组、分类的筛选、排序和编辑都在内存里进行，变更后整表写回。 |
| 正文编辑 | `src/components/PageEditor.tsx` | Milkdown Crepe，把 Markdown 回写到任务正文。 |
| 接口 | `server/plugin.ts` | Vite 插件。开发服务器和 preview 服务器共用同一套路由。 |
| 存储 | `server/store.ts` | `node:sqlite` 的 `DatabaseSync`。库文件是进程工作目录下的 `data/anye.db`。 |

接口只接受 JSON，单次请求体上限约 2 MB。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/api/tasks` | 返回是否已初始化，以及任务、分组、分类。 |
| `PUT` | `/api/tasks` | 整表替换任务，并标记数据库已初始化。 |
| `PUT` | `/api/groups` | 整表替换分组。 |
| `PUT` | `/api/categories` | 整表替换分类。 |

库内表：`tasks`、`groups`、`categories`、`meta`、`shares`、`owner`、`sessions`。任务、分组和分类的写入用事务，先清空再按当前顺序插入。只有一个账号。访问令牌大约 15 分钟，放在内存里；刷新令牌大约 30 天，放在 `HttpOnly` Cookie 里，每次使用都会更换。分享页不走这套登录。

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

用 Nginx 或其他反向代理转发到 `127.0.0.1:4173` 即可。不要把 `dist/` 配成纯静态站点，否则页面能打开，读写接口会失败。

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

卷名 `myplans-data` 要保持不变，它对应容器内的 `/app/data`，也就是 `anye.db` 的位置。

## 数据文件

| 文件 | 说明 |
| --- | --- |
| `data/anye.db` | 主库 |
| `data/anye.db-wal` | 预写日志，进程运行时可能存在 |
| `data/anye.db-shm` | WAL 索引，进程运行时可能存在 |

备份时先停掉 preview 进程或容器，再复制这三个文件。Git 部署复制备份到 `data/` 旁；Docker 部署备份对应的命名卷。

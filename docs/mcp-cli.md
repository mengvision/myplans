# MCP 与 CLI

不用打开网页，也可以让 Cursor Agent 或命令行读写 Daily、计划、感想、草稿和历史。

## 1. 创建访问令牌

登录网页，打开账号设置里的「访问令牌」，填写名称并勾选权限。明文只显示一次。

- 只让 Agent 写周报、月报：勾选 Daily 读取
- 还要改计划或补 Daily：再勾选对应写入
- 查看审计或回看历史：勾选审计读取、历史读取
- 恢复某一版：再勾选历史恢复

## 2. 配置 Cursor MCP

如果应用部署在 Docker 或服务器上，用 HTTP。开发服务器和 preview 都会提供 `/mcp`，地址与网页相同：

```json
{
  "mcpServers": {
    "myplans": {
      "url": "https://你的域名/mcp",
      "headers": {
        "Authorization": "Bearer mpat_你的令牌"
      }
    }
  }
}
```

把上述内容写入 `~/.cursor/mcp.json`，或当前项目的 `.cursor/mcp.json`，然后在 Cursor 里重载 MCP。

如果是在本机开发，也可以用 stdio：

```json
{
  "mcpServers": {
    "myplans": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/path/to/myplans",
      "env": {
        "MYPLANS_URL": "http://127.0.0.1:5173",
        "MYPLANS_TOKEN": "mpat_你的令牌"
      }
    }
  }
}
```

创建令牌成功后，设置页会按当前网站地址生成一份可直接复制的 MCP 配置。

## 3. 使用 CLI

在项目目录执行：

```bash
npm run myplans -- login --url https://你的域名 --token mpat_你的令牌
npm run myplans -- help
npm run myplans -- daily week
npm run myplans -- daily month
npm run myplans -- daily year
npm run myplans -- plans list
npm run myplans -- history list
```

不写周、月、年时，分别取当前周、当前月和今年。读命令可加 `--at <版本号或时间>` 回看过去，加 `--json` 方便脚本处理。

## 4. 常用能力

- Daily：按周、月、年读取，适合写周报、月报、年报；也可以按天补记
- 计划 / 感想 / 草稿：列出、查看、新建、更新、删除
- 历史：列出、查看、恢复
- 审计：查看浏览器、CLI、MCP 的访问记录

缺权限时，接口会返回没有这项权限。吊销令牌后，CLI 和 MCP 会立即失效。

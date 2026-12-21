# OmniBox 海报横竖设置服务（多源版）

一个轻量 Docker 服务：拉取 OmniBox 生成的订阅 JSON，给每个站点注入 `style` 字段，让 TVBox/FongMi/OK 等客户端按横版/竖版显示海报。带 Web 管理界面，可同时管理多条 JSON 源、为每条源的每个站点单独设置横竖。

## 镜像

GitHub Actions 会自动把本仓库构建成镜像并推送到 GHCR：

```
ghcr.io/<你的GitHub用户名>/<仓库名>:latest
```

每次 push 到 main/master 或手动触发工作流都会重新构建，支持 `linux/amd64` 和 `linux/arm64`（兼容 x86 与 ARM 架构 NAS）。

## 在 NAS 上部署（docker compose）

1. 新建一个文件夹，放入本仓库的 `docker-compose.yml`、`config.example.json`，以及 `.github` 之外的文件（可选）。
2. 生成真实配置（含订阅地址，不入库）：
   ```bash
   cp config.example.json config.json
   ```
   编辑 `config.json`，把 `originUrl` 换成你的 OmniBox 订阅链接；也可以什么都不填，直接在 Web 界面里添加源。
3. 设置 GitHub 用户名后启动：
   ```bash
   export GITHUB_USER=你的GitHub用户名
   docker compose pull
   docker compose up -d
   ```
   如果 GHCR 镜像是私有的，先 `docker login ghcr.io`（用 GitHub Personal Access Token，需 `read:packages` 权限）。

4. 打开管理界面：`http://<NAS_IP>:7024/admin`

## 订阅地址

- Web 界面里每条源都会显示自己的订阅地址：`http://<NAS_IP>:7024/s/<源ID>`
- 不带 ID 访问根路径 `/` 默认用第一条源。

## 安全说明

- `config.json` 含订阅 token，已加入 `.gitignore`，不会入库；镜像里只放脱敏的 `config.example.json`，真实配置通过卷挂载。
- 建议仓库保持私有；若设公开，请勿把任何含 token 的文件提交进去。

## 本地构建（可选）

```bash
docker build -t omnibox-style:latest .
```

## 文件说明

| 文件 | 作用 |
|---|---|
| `server.js` | 服务主程序（原生 Node http，无第三方依赖），内嵌 Web 管理界面 |
| `Dockerfile` | 基于 node:22-alpine |
| `config.example.json` | 脱敏配置模板 |
| `docker-compose.yml` | NAS 部署编排（从 GHCR 拉镜像） |
| `.github/workflows/docker-publish.yml` | 自动构建并推送镜像到 GHCR |

# OmniBox 海报横竖设置服务（多源版）

一个轻量 Docker 服务：拉取 OmniBox 生成的订阅 JSON，给每个站点注入 `style` 字段，让 TVBox/FongMi/OK 等客户端按横版/竖版显示海报。带 Web 管理界面，可同时管理多条 JSON 源、为每条源的每个站点单独设置横竖、上传本地 PY 脚本置顶注入，以及删除/恢复原始 JSON 里的站点。

## 镜像

GitHub Actions 会自动把本仓库构建成镜像并推送到 GHCR：

```
ghcr.io/<你的GitHub用户名>/<仓库名>:latest
```

每次 push 到 main/master 或手动触发工作流都会重新构建，支持 `linux/amd64` 和 `linux/arm64`（兼容 x86 与 ARM 架构 NAS）。

## 在 NAS 上部署（docker compose）

1. 新建一个文件夹，放入本仓库的 `docker-compose.yml`、`config.example.json`，以及 `.github` 之外的文件（可选）。
2. 生成真实配置（含订阅地址，不入库）：

   ```
   cp config.example.json config.json
   ```

   编辑 `config.json`，把 `originUrl` 换成你的 OmniBox 订阅链接；也可以什么都不填，直接在 Web 界面里添加源。
3. 设置 GitHub 用户名后启动：

   ```
   export GITHUB_USER=你的GitHub用户名
   docker compose pull
   docker compose up -d
   ```

   如果 GHCR 镜像是私有的，先 `docker login ghcr.io`（用 GitHub Personal Access Token，需 `read:packages` 权限）。
4. 打开管理界面：`http://<NAS_IP>:7024/admin`

> 从旧版本升级时，请在 `docker-compose.yml` 中补上 `./scripts:/app/scripts` 卷挂载，用于持久化 Web 上传的 `.py` 脚本。

## 订阅地址

- Web 界面里每条源都会显示自己的订阅地址：`http://<NAS_IP>:7024/s/<源ID>`
- 不带 ID 访问根路径 `/` 默认用第一条源。

## Web 管理功能

- **海报比例**：每条源可设默认比例，也可按站点单独指定（横版 4:3 / 竖版 3:4 / 宽屏 / 自定义），支持一键批量设置。
- **本地 PY 脚本注入**：选择本地 `.py` 文件上传，服务将其保存到 `scripts/<源ID>/` 并通过 `http://<NAS_IP>:7024/py/<源ID>/<文件名>` 提供访问；同时在**当前选中源**的 `sites` 数组最上方插入一个 `type: 3` 的插件站点（`api` 指向上述脚本地址，`searchable/quickSearch/filterable` 默认为 1）。可自定义站点名称与 KEY，比例为 `ratioByKey` 中的 KEY 时同样可单独设置，也可一键移除。再次上传会替换该源原有脚本。
- **删除/恢复原始站点**：站点列表每行有「删除」按钮，删除后仅记录在 `config.json` 的 `deletedKeys` 中、不修改上游订阅；页面下方「已删除站点」可逐个恢复或全部恢复。
- **站点排序**：站点列表提供 `↑` / `↓` 上移下移按钮，**包括注入的 PY 站点**，排序结果保存在 `config.json` 的 `siteOrder` 中，订阅输出按该顺序返回；「恢复默认排序」可清空排序（PY 站点仍置顶，其余按上游原顺序）。上游新增的站点会排在已排序站点之后。

## 安全说明

- `config.json` 含订阅 token，`scripts/` 含用户上传的 `.py` 脚本，均已加入 `.gitignore`，不会入库；镜像里只放脱敏的 `config.example.json`，真实配置与脚本通过卷挂载。
- 本服务会把上传的 `.py` 脚本原样托管给客户端执行，仅部署在受信任的局域网/私有网络中，请勿把管理端口暴露到公网。
- `MAX_SCRIPT_SIZE` 环境变量可限制单个脚本大小，默认 2MB。

## 本地构建（可选）

```
docker build -t omnibox-style:latest .
```

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `server.js` | 服务主程序（原生 Node http，无第三方依赖），内嵌 Web 管理界面 |
| `Dockerfile` | 基于 node:22-alpine，预建 `/app/scripts` 目录 |
| `config.example.json` | 脱敏配置模板 |
| `docker-compose.yml` | NAS 部署编排（从 GHCR 拉镜像，挂载 config.json 与 scripts/） |
| `.github/workflows/docker-publish.yml` | 自动构建并推送镜像到 GHCR |

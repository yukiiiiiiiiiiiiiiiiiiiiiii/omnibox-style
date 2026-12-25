# JSON影视源WEB管理系统

一个轻量 Docker 服务，具体功能包括：py脚本注入，影视源各站点顺序调整，失效站点删除及恢复，各个站点海报方向调整。支持同时管理多个影视源，整理好的源给出新的托管地址，直接导入该地址，就可以加载修改后的源了。

## 镜像

GitHub Actions 会自动把本仓库构建成镜像并推送到 GHCR：

```
ghcr.io/<你的GitHub用户名>/<仓库名>:latest
```

每次 push 到 main/master 或手动触发工作流都会重新构建，支持 `linux/amd64` 和 `linux/arm64`（兼容 x86 与 ARM 架构 NAS）。

## 在 NAS 上部署（docker compose）

1. 新建一个文件夹，放入本仓库的 `docker-compose.yml` 与 `config.example.json`。
2. 设置 GitHub 用户名后启动（**无需手动复制 config.json**，首次启动会自动从模板初始化到 `./data/config.json`）：

   ```
   export GITHUB_USER=你的GitHub用户名
   docker compose pull
   docker compose up -d
   ```

   如果 GHCR 镜像是私有的，先 `docker login ghcr.io`（用 GitHub Personal Access Token，需 `read:packages` 权限）。
3. 打开管理界面：`http://<NAS_IP>:7024/admin`，在 Web 界面添加源即可。

### 数据持久化（重要）

所有 Web 端新增的源、比例设置、已删除站点、排序、PY 脚本都保存在宿主机 `./data/` 目录（`config.json` + `scripts/`），由 `docker-compose.yml` 中的 `- ./data:/app/data` 挂载：

- **必须在 compose 文件所在目录执行 `docker compose`**，`./data` 是相对路径；换目录执行会指向另一个空目录，看起来像「数据丢了」。
- 镜像内**不再烘焙 `config.json`**，只有脱敏模板 `config.example.json`；首次启动自动初始化配置，因此即使某次忘了挂载，也不会再出现「只剩默认源」的假象，容器日志会打印 `[警告] 若未挂载持久化卷，容器重建后新增的源和 PY 脚本会丢失！`。
- 更新镜像后想确认挂载是否正常：

  ```
  docker inspect omnibox-style --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'
  docker logs omnibox-style | head -20
  ```

  应看到 `.../data -> /app/data`，且日志中的「配置文件」为 `/app/data/config.json`。

### 从旧版（挂载 `./config.json` 与 `./scripts`）迁移

旧的挂载方式仍然兼容；若要切换到新的单目录挂载，先停容器再迁移数据：

```
docker compose down
mkdir -p data
cp config.json data/config.json      # 若文件存在
cp -r scripts/. data/scripts/        # 若目录存在
# 然后换成新版 docker-compose.yml
docker compose up -d
```

> 如果旧容器里还有没来得及备份的配置，可在删除容器前用 `docker cp omnibox-style:/app/config.json ./config.json` 与 `docker cp omnibox-style:/app/scripts ./scripts-old` 把容器内数据抢救出来。

## 订阅地址

- Web 界面里每条源都会显示自己的订阅地址：`http://<NAS_IP>:7024/s/<源ID>`
- 不带 ID 访问根路径 `/` 默认用第一条源。

## Web 管理功能

- **海报比例**：每条源可设默认比例，也可按站点单独指定（横版 4:3 / 竖版 3:4 / 宽屏 / 自定义），支持一键批量设置。
- **本地 PY 脚本注入**：选择本地 `.py` 文件上传，服务将其保存到 `scripts/<源ID>/` 并通过 `http://<NAS_IP>:7024/py/<源ID>/<文件名>` 提供访问；同时在**当前选中源**的 `sites` 数组最上方插入一个 `type: 3` 的插件站点（`api` 指向上述脚本地址，`searchable/quickSearch/filterable` 默认为 1）。可自定义站点名称与 KEY，比例为 `ratioByKey` 中的 KEY 时同样可单独设置，也可一键移除。再次上传会替换该源原有脚本。
- **删除/恢复原始站点**：站点列表每行有「删除」按钮，删除后仅记录在 `config.json` 的 `deletedKeys` 中、不修改上游订阅；页面下方「已删除站点」可逐个恢复或全部恢复。
- **站点排序**：站点列表提供 `↑` / `↓` 上移下移按钮，**包括注入的 PY 站点**，排序结果保存在 `config.json` 的 `siteOrder` 中，订阅输出按该顺序返回；「恢复默认排序」可清空排序（PY 站点仍置顶，其余按上游原顺序）。上游新增的站点会排在已排序站点之后。

## 安全说明

- `config.json` 含订阅 token，`scripts/` 含用户上传的 `.py` 脚本，`data/` 是持久化目录，均已加入 `.gitignore`，不会入库；镜像里只放脱敏的 `config.example.json`，真实配置与脚本通过卷挂载。
- 本服务会把上传的 `.py` 脚本原样托管给客户端执行，仅部署在受信任的局域网/私有网络中，请勿把管理端口暴露到公网。
- `MAX_SCRIPT_SIZE` 环境变量可限制单个脚本大小，默认 2MB。

## cloudflare部署（功能一致，多一种选择）

1，建库：Workers & Pages → D1 SQL Database → Create Database，名称 json-source-manager-db<br>
2，建表：进入该库 → Console → 粘贴 schema.sql 全文执行<br>
3，建 Worker：Create Worker，名称 json-source-web-manager → Deploy → Edit code → 全选替换为 worker.bundle.js → Deploy<br>
4，绑 D1：Worker → Settings → Variables and Resources → D1 Database Bindings → Add binding，变量名必须精确为 DB，选上述库 → Deploy<br>
5，绑域名<br>
6，访问域名/admin，进入管理界面<br>

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `server.js` | 服务主程序（原生 Node http，无第三方依赖），内嵌 Web 管理界面，首次启动自动初始化配置 |
| `Dockerfile` | 基于 node:22-alpine，只放脱敏模板，预建 `/app/data` 与 `/app/scripts` |
| `config.example.json` | 脱敏配置模板 |
| `docker-compose.yml` | NAS 部署编排，目录挂载 `./data:/app/data` 持久化配置与脚本 |
| `.github/workflows/docker-publish.yml` | 自动构建并推送镜像到 GHCR |

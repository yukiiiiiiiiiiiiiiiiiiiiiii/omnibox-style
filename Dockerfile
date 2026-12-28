FROM node:22-alpine
WORKDIR /app
COPY server.js /app/server.js
# 核心逻辑与 Web 管理界面与 Cloudflare 版共用，必须一并复制进镜像
COPY shared/ /app/shared/
# 只放脱敏模板，不烘焙 config.json；首次启动时由 server.js 自动初始化到持久化目录
COPY config.example.json /app/config.example.json
RUN mkdir -p /app/data /app/scripts
EXPOSE 3000
CMD ["node", "/app/server.js"]

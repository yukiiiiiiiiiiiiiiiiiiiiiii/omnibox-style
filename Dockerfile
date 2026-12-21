FROM node:22-alpine
WORKDIR /app
COPY server.js /app/server.js
COPY config.example.json /app/config.json
EXPOSE 3000
CMD ["node", "/app/server.js"]

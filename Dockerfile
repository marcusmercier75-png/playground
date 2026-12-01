FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY web ./web
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/data
EXPOSE 10000
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]

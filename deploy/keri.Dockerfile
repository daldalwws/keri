FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
# ponytail: runs as root so it can write into the volume shared with telegram-bot-api
CMD ["npm", "start"]

FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

RUN mkdir -p uploads/avatars uploads/products

ENV NODE_ENV=production
EXPOSE 5000

CMD ["node", "server.js"]

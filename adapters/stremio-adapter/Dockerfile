FROM node:22-alpine AS build
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY web ./web
RUN npm install && npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
ENV NODE_ENV=production
ENV PORT=7000
ENV CORE_URL=http://core:8080
ENV STREMIO_ID=org.streamhub
ENV STREMIO_NAME="StreamHub"
CMD ["node", "dist/index.js"]

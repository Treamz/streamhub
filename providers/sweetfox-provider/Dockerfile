FROM node:20-alpine AS build
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
RUN npm install && npm run build

FROM node:20-alpine
# curl fetches the VidRift page: Cloudflare there refuses Node's TLS fingerprint.
RUN apk add --no-cache curl
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
ENV NODE_ENV=production
ENV PORT=5100
CMD ["node", "dist/index.js"]

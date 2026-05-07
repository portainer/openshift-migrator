# Stage 1: build the React client
FROM node:20-alpine AS client-builder
WORKDIR /build/client
COPY client/package*.json ./
RUN npm install
COPY client/ ./
RUN npm run build

# Stage 2: production server
FROM node:20-alpine
WORKDIR /app

# Server dependencies
COPY server/package*.json ./
RUN npm install --omit=dev

# Server source
COPY server/ ./

# Copy built client into server
COPY --from=client-builder /build/client/dist ./client/dist

# Data volume — DB, certs, all persistent state
VOLUME ["/data"]

EXPOSE 4550

ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV PORT=4550

CMD ["node", "index.js"]

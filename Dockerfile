# Node 18 LTS
FROM node:18-alpine

# Create app directory
WORKDIR /opt/app

# Install dependencies first (leverage layer cache)
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

# Copy app sources
COPY . .

# Ensure uploads dir exists
RUN mkdir -p /opt/app/uploads

# Environment defaults (can be overridden by platform)
ENV PORT=3000 \
    NODE_ENV=production

EXPOSE 3000

CMD ["node", "server.js"]

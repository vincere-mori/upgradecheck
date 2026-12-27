FROM mcr.microsoft.com/playwright:v1.60.0-noble
WORKDIR /opt/upgradecheck
COPY package*.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund \
    && git --version && git config --system --add safe.directory /app
WORKDIR /app
ENTRYPOINT ["node", "/opt/upgradecheck/dist/cli.js"]

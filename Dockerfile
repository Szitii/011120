# The API server for Fly.io (see docs/manual/DEPLOY.md). Runs the TypeScript sources directly.
# One exact version, so that two deploys of one commit are the same: raise it here, in Dockerfile.admin and in Dockerfile.web.
FROM node:24.24.0-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY contracts contracts
COPY backend/config backend/config
COPY backend/src backend/src
# Handed out to the Owners who connect their own computer (backend/src/agent/connector-package.ts).
COPY connectors/openclaw connectors/openclaw
# The node user runs this and reads every file, whatever the umask of whoever checked the sources out: COPY keeps their modes.
RUN chmod -R a+rX package.json package-lock.json contracts backend connectors

USER node
ENV MOBILE_API_HOST=0.0.0.0 MOBILE_API_PORT=8080
EXPOSE 8080
# For a machine of 256 MB (fly.toml): little room for what is new, so that Node cleans up often instead of growing.
CMD ["node", "--max-semi-space-size=4", "--max-old-space-size=160", "--experimental-strip-types", "backend/src/http/supabase-mobile-server.ts"]

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 BACKUP_DIR=/backups
# Database backups: the client must match the postgres image's major version.
# iptables is for runner/firewall.sh, on a computer that runs this image as a runner.
RUN apk add --no-cache postgresql17-client iptables iptables-legacy && mkdir -m 700 /backups && chown node:node /backups
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/public ./public
COPY --from=build /app/reset-password.mjs ./
COPY --from=build /app/egress/proxy.mjs ./egress/proxy.mjs
COPY --from=build /app/docker-proxy/proxy.mjs ./docker-proxy/proxy.mjs
COPY --from=build /app/runner ./runner
COPY --from=build /app/sandbox/firewall.sh ./runner/sandbox-firewall.sh
USER node
EXPOSE 3000 3001
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
# Lets automatic cleanup remove old builds of Plenum's images, and no one else's.
LABEL plenum.image=1

FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY bunfig.toml tsconfig.json ./
COPY src ./src
# The program people download for their macro PC. It is built on Windows with link/build.cmd.
COPY link/dist ./link/dist
ENV NODE_ENV=production COBALT_DATA=/data
USER bun
CMD ["bun", "src/server/index.ts"]

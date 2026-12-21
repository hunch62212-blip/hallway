# Same folder as Vercel builds in: script file names depend on the path, and both hosts must produce the same ones.
FROM node:22-slim AS build
WORKDIR /vercel/path0
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG HALLWAY_BUILD NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV HOME_NODE=1 NEXT_TELEMETRY_DISABLED=1 HALLWAY_BUILD=$HALLWAY_BUILD NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOME_NODE=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /vercel/path0/.next/standalone ./
COPY --from=build --chown=node:node /vercel/path0/.next/static ./.next/static
COPY --from=build --chown=node:node /vercel/path0/public ./public
USER node
CMD ["node", "server.js"]

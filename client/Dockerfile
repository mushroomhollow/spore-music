# Spore-Music web client — container image (multi-stage)
#
#   docker build -f client/Dockerfile -t spore-music-web .
#
# Stage 1 builds the Vite bundle; stage 2 serves it with nginx and proxies
# /api/ to the server container, so the UI and the API are same-origin and no
# CORS configuration is involved.
FROM node:22-slim AS build

# The client lives at /app/client so that /app is the repository root, exactly as
# it is in a checkout: vite.config.js reads VERSION from its own parent
# directory.
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./

# The one version number, at the path the config looks for it. Without this the
# image build fails outright — ENOENT on /VERSION — because the repository root
# resolves to / for a client copied to the filesystem root.
COPY VERSION /app/VERSION

RUN npm run build

FROM nginx:alpine
COPY deploy/nginx/docker.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 80

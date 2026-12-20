# The runtime as it stands alone (ARCHITECTURE.md, "On its own"): the image of deploy/runtime.Dockerfile with the
# built shell in it, started as one process that needs a PostgreSQL and a spec file and nothing else.
# Build from the repository root: docker build -f standalone/Dockerfile -t inferdopt-standalone:local .
FROM ghcr.io/astral-sh/uv:0.11.25 AS uv

# the shell's files are the same for every platform: built once, on the machine that builds
FROM --platform=$BUILDPLATFORM mirror.gcr.io/library/node:22-trixie-slim AS shell
WORKDIR /shell
COPY shell/package.json shell/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY shell ./
RUN npm run build

FROM mirror.gcr.io/library/python:3.13-slim AS build
COPY --from=uv /uv /bin/uv
# Core's and the factory's own libraries never run in a runtime.
ARG CORE_ONLY="--no-install-package claude-agent-sdk --no-install-package mcp --no-install-package kubernetes --no-install-package aiohttp --no-install-package aiohttp-retry --no-install-package factur-x"
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project $CORE_ONLY
COPY src src
RUN uv sync --frozen --no-dev --no-editable $CORE_ONLY

FROM mirror.gcr.io/library/python:3.13-slim
COPY --from=build /app/.venv /app/.venv
COPY --from=shell /shell/dist /app/shell
# the files people upload, in the volume mounted here
RUN mkdir /data && chown 10001:10001 /data
ENV PATH=/app/.venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp RUNTIME_SHELL=/app/shell
USER 10001:10001
WORKDIR /tmp
CMD ["python", "-m", "module_platform.runtime.standalone"]

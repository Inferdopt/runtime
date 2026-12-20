# One image for every organization's runtime: platform code only. Module code arrives as a package set
# (the init container fetches it), so the root stays read-only; only /tmp and /data are written.
# Build from the repository root: docker build -f deploy/runtime.Dockerfile -t inferdopt-runtime:local .
FROM ghcr.io/astral-sh/uv:0.11.25 AS uv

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
ENV PATH=/app/.venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp
USER 10001:10001
WORKDIR /tmp
CMD ["python", "-m", "module_platform.runtime.web"]

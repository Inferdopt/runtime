from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from starlette.datastructures import MutableHeaders
from starlette.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from module_platform.activity.requests import Steps
from module_platform.activity.router import router as activity_router
from module_platform.exchange.router import router as exchange_router
from module_platform.files.router import router as files_router
from module_platform.graph.router import router as graph_router
from module_platform.jobs.router import router as jobs_router
from module_platform.rights.api import router as admin_router
from module_platform.runtime import batch, hooks, routes
from module_platform.runtime.calendar import router as calendar_router
from module_platform.runtime.config import SLOT_HEADER, RuntimeConfig
from module_platform.runtime.grid import router as grid_router
from module_platform.runtime.http import add_error_handlers
from module_platform.runtime.state import Runtime

# Routers of the other parts (graph, activity, files, notes, admin, record timeline). Each part
# appends its router here; handlers take `session: Signed` (runtime/http.py) and find the
# runtime at `request.app.state.runtime`.
EXTRA_ROUTERS: list[APIRouter] = [
    admin_router, graph_router, files_router, activity_router, jobs_router, calendar_router,
    grid_router,
]  # fmt: skip


def create_app(config: RuntimeConfig) -> FastAPI:
    runtime = Runtime(config, hooks.recorders)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        yield
        runtime.close()

    app = FastAPI(
        title=f"inferdopt runtime: {config.organization}",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.runtime = runtime
    # the exchange's `/api/data/{module}/{entity}/export` before the data routes' record address
    for router in (exchange_router, routes.router, batch.router, *EXTRA_ROUTERS):
        app.include_router(router)
    app.add_middleware(Steps)
    compress = runtime.settings.runtime.compress
    app.add_middleware(GZipMiddleware, minimum_size=compress.minimum_bytes,
                       compresslevel=compress.level)  # fmt: skip
    app.add_middleware(Stamped, slot=config.slot)
    add_error_handlers(app)
    return app


# Every answer names the slot it came from. JSON under /api/ is about one person and stays out of
# every cache, unless its route says otherwise (a module's screens, kept with their package set).
class Stamped:
    def __init__(self, app: ASGIApp, slot: str) -> None:
        self.app, self.slot = app, slot

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        personal = scope["type"] == "http" and scope["path"].startswith("/api/")

        async def stamped(message: Message) -> None:
            if message["type"] == "http.response.start":
                message["headers"] = list(message.get("headers", ()))
                headers = MutableHeaders(raw=message["headers"])
                headers.append(SLOT_HEADER, self.slot)
                is_json = headers.get("content-type", "").startswith("application/json")
                if personal and is_json and "cache-control" not in headers:
                    headers["Cache-Control"] = "no-store"
            await send(message)

        await self.app(scope, receive, stamped if scope["type"] == "http" else send)

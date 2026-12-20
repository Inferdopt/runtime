from __future__ import annotations

import logging
import socket

import uvicorn

from module_platform.runtime.app import create_app
from module_platform.runtime.config import RuntimeConfig
from module_platform.settings import load_settings


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    config = RuntimeConfig.from_env()
    if not config.port:
        raise SystemExit("The web process needs RUNTIME_PORT")
    server = uvicorn.Server(
        uvicorn.Config(
            create_app(config),
            host=config.host,
            port=config.port,
            timeout_keep_alive=load_settings().runtime.keepalive_seconds,
        )
    )
    server.run(sockets=[socket.socket(fileno=config.socket)] if config.socket is not None else None)


if __name__ == "__main__":
    main()

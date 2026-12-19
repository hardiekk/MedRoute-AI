"""Tracks connected WebSocket clients and broadcasts hospital updates."""
import asyncio
import logging
from typing import Set

from fastapi import WebSocket

log = logging.getLogger("hospital-api")


class ConnectionManager:
    def __init__(self) -> None:
        self._clients: Set[WebSocket] = set()

    @property
    def count(self) -> int:
        return len(self._clients)

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    async def broadcast(self, message: dict) -> None:
        clients = list(self._clients)

        async def _send(ws: WebSocket):
            try:
                await ws.send_json(message)
            except Exception:  # noqa: BLE001 - dead connection, drop it
                self.disconnect(ws)

        if clients:
            await asyncio.gather(*(_send(c) for c in clients))


manager = ConnectionManager()

"""Authenticated Streamable HTTP client for storefront MCP calls."""

from asyncio import Lock
from contextlib import AsyncExitStack
from urllib.parse import urlsplit

import httpx
from fastapi import Depends, HTTPException, Request
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

from .config import settings
from .security import _bearer, get_current_user


def store_mcp_url() -> str:
    url = (settings.store_mcp_url or settings.mcp_public_url or "http://localhost:8002").rstrip("/")
    parsed = urlsplit(url)
    loopback = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if (
        not parsed.hostname
        or (parsed.scheme != "https" and not (parsed.scheme == "http" and loopback))
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Store MCP requires HTTPS or a loopback HTTP endpoint.")
    return url if parsed.path.endswith("/mcp") else f"{url}/mcp"


def http_client(**kwargs) -> httpx.AsyncClient:
    kwargs["follow_redirects"] = False
    return httpx.AsyncClient(**kwargs)


class StoreMCP:
    def __init__(self, token: str) -> None:
        self._token = token
        self._stack = AsyncExitStack()
        self._lock = Lock()
        self._client: Client | None = None

    async def close(self) -> None:
        await self._stack.aclose()

    async def call(self, tool: str, **arguments) -> dict:
        try:
            async with self._lock:
                if self._client is None:
                    transport = StreamableHttpTransport(
                        store_mcp_url(), auth=self._token, httpx_client_factory=http_client,
                    )
                    self._client = await self._stack.enter_async_context(
                        Client(transport, timeout=15, init_timeout=10)
                    )
            result = await self._client.call_tool_mcp(tool, arguments, timeout=20)
        except Exception:
            raise HTTPException(502, "I couldn’t reach the Umon MCP server. Please try again.") from None

        payload = result.structuredContent
        if result.isError or not isinstance(payload, dict):
            raise HTTPException(502, "The Umon MCP server couldn’t complete this action.")
        if payload.get("success") is False and "error" in payload:
            error = payload["error"]
            if not isinstance(error, dict):
                raise HTTPException(502, "The Umon MCP server couldn’t complete this action.")
            code = error.get("code")
            if code == "CHECKOUT_FAILED":
                raise HTTPException(502, "Checkout could not be completed. Check your orders before trying again.")
            raise HTTPException(400, str(error.get("message") or "Umon couldn’t complete this action."))
        return payload


async def get_store_mcp(request: Request, _user=Depends(get_current_user)):
    client = StoreMCP(_bearer(request))
    try:
        yield client
    finally:
        await client.close()

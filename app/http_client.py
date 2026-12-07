from __future__ import annotations

import os
import httpx

from app.db import get_setting


def _normalize_proxy(raw: str | None) -> str | None:
    if not raw:
        return None
    val = raw.strip()
    if not val:
        return None
    if val.startswith("socks://"):
        return "socks5://" + val[len("socks://"):]
    return val


def resolve_proxy() -> str | None:
    db_val = get_setting("proxy_url")
    if db_val is not None:
        return _normalize_proxy(db_val)

    raw = (
        os.environ.get("NPR_PROXY_URL")
        or os.environ.get("HTTPS_PROXY")
        or os.environ.get("https_proxy")
        or os.environ.get("HTTP_PROXY")
        or os.environ.get("http_proxy")
        or os.environ.get("ALL_PROXY")
        or os.environ.get("all_proxy")
    )
    return _normalize_proxy(raw)


def apply_proxy_env() -> str | None:
    """Sync resolved proxy to process env so third-party libs (e.g. huggingface_hub) use it."""
    proxy = resolve_proxy()
    for key in ("ALL_PROXY", "all_proxy"):
        os.environ.pop(key, None)
    if proxy:
        os.environ["HTTP_PROXY"] = proxy
        os.environ["HTTPS_PROXY"] = proxy
        os.environ["http_proxy"] = proxy
        os.environ["https_proxy"] = proxy
    else:
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
            os.environ.pop(key, None)
    return proxy


def make_async_client(
    timeout: float = 20.0,
    user_agent: str = "NPR-Transcript-Player/1.0",
    headers: dict[str, str] | None = None,
) -> httpx.AsyncClient:
    merged_headers = {"User-Agent": user_agent}
    if headers:
        merged_headers.update(headers)
    return httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=True,
        headers=merged_headers,
        proxy=resolve_proxy(),
        trust_env=False,
    )


def make_sync_client(
    timeout: float = 20.0,
    user_agent: str = "NPR-Transcript-Player/1.0",
) -> httpx.Client:
    return httpx.Client(
        timeout=timeout,
        follow_redirects=True,
        headers={"User-Agent": user_agent},
        proxy=resolve_proxy(),
        trust_env=False,
    )

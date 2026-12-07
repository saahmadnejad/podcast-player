from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.db import AUDIO_CACHE_DIR, dict_from_row, get_conn, get_setting, init_db, set_setting
from app.feeds import (
    fetch_and_store_feed,
    normalize_feed_input,
    seed_curated_shows_if_empty,
)
from app.http_client import apply_proxy_env, make_async_client, resolve_proxy
from app.transcriber import enqueue_transcription

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    apply_proxy_env()
    await seed_curated_shows_if_empty()
    yield


app = FastAPI(title="Podcasts & Transcripts", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class AddShowRequest(BaseModel):
    input: str
    accent: str = ""


class ProgressRequest(BaseModel):
    position: float


class ProxySettingsRequest(BaseModel):
    proxy_url: str = ""
    reset_to_env: bool = False


@app.get("/")
async def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/settings/proxy")
async def get_proxy_settings() -> dict[str, Any]:
    db_val = get_setting("proxy_url")
    return {
        "proxy_url": resolve_proxy() or "",
        "overridden_in_db": db_val is not None,
    }


@app.post("/api/settings/proxy")
async def update_proxy_settings(req: ProxySettingsRequest) -> dict[str, Any]:
    if req.reset_to_env:
        set_setting("proxy_url", None)
    else:
        set_setting("proxy_url", req.proxy_url.strip())
    effective = apply_proxy_env()
    return {
        "proxy_url": effective or "",
        "overridden_in_db": not req.reset_to_env,
    }


@app.get("/api/shows")
async def list_shows() -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT s.*,
                   COUNT(e.id) AS episode_count,
                   SUM(CASE WHEN e.transcript_status = 'ready' THEN 1 ELSE 0 END) AS transcript_count
            FROM shows s
            LEFT JOIN episodes e ON e.show_id = s.id
            GROUP BY s.id
            ORDER BY s.id ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


@app.post("/api/shows/add")
async def add_show(req: AddShowRequest) -> dict[str, Any]:
    if not req.input.strip():
        raise HTTPException(status_code=400, detail="Please enter a podcast RSS URL or NPR show ID.")
    npr_id, feed_url = normalize_feed_input(req.input)
    try:
        return await fetch_and_store_feed(feed_url, npr_id=npr_id, accent=req.accent or None)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not load feed: {exc}") from exc


@app.post("/api/shows/{show_id}/refresh")
async def refresh_show(show_id: int) -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM shows WHERE id = ?", (show_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Show not found")
    try:
        return await fetch_and_store_feed(row["feed_url"], npr_id=row["npr_id"])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Refresh failed: {exc}") from exc


@app.delete("/api/shows/{show_id}")
async def delete_show(show_id: int) -> dict[str, str]:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM shows WHERE id = ?", (show_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Show not found")
    return {"status": "deleted"}


@app.get("/api/shows/{show_id}/episodes")
async def list_episodes(
    show_id: str,
    q: str = Query(default="", description="Search query"),
    only_transcribed: bool = Query(default=False),
    accent: str = Query(default=""),
    limit: int = Query(default=40, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[dict[str, Any]]:
    sql = """
        SELECT e.id, e.show_id, s.title AS show_title, s.accent AS show_accent,
               e.title, e.description, e.pub_date, e.pub_ts, e.duration_sec,
               e.audio_url, e.link, e.image_url, e.official_transcript_url,
               e.transcript_status, e.transcript_progress, e.transcript_error, e.playback_pos
        FROM episodes e
        JOIN shows s ON s.id = e.show_id
        WHERE 1=1
    """
    params: list[Any] = []
    if show_id != "all":
        try:
            sid = int(show_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid show_id") from exc
        sql += " AND e.show_id = ?"
        params.append(sid)

    if accent.strip() and accent.strip().upper() != "ALL":
        sql += " AND UPPER(s.accent) = ?"
        params.append(accent.strip().upper())

    if only_transcribed:
        sql += " AND e.transcript_status = 'ready'"

    if q.strip():
        like = f"%{q.strip()}%"
        sql += " AND (e.title LIKE ? OR e.description LIKE ? OR e.transcript_text LIKE ?)"
        params.extend([like, like, like])

    sql += " ORDER BY e.pub_ts DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])

    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]


@app.get("/api/episodes/{episode_id}")
async def get_episode(episode_id: int) -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT e.*, s.title AS show_title, s.accent AS show_accent
            FROM episodes e
            JOIN shows s ON s.id = e.show_id
            WHERE e.id = ?
            """,
            (episode_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Episode not found")
    return dict_from_row(row)  # type: ignore[return-value]


@app.post("/api/episodes/{episode_id}/transcribe")
async def transcribe_episode(episode_id: int) -> dict[str, str]:
    try:
        status = enqueue_transcription(episode_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"status": status}


@app.post("/api/episodes/{episode_id}/progress")
async def save_progress(episode_id: int, req: ProgressRequest) -> dict[str, str]:
    with get_conn() as conn:
        conn.execute(
            "UPDATE episodes SET playback_pos = ? WHERE id = ?",
            (max(0.0, req.position), episode_id),
        )
    return {"status": "ok"}


@app.get("/api/episodes/{episode_id}/audio")
async def stream_audio(episode_id: int, request: Request):
    cached = AUDIO_CACHE_DIR / f"{episode_id}.mp3"
    if cached.exists() and cached.stat().st_size > 10_000:
        return FileResponse(cached, media_type="audio/mpeg")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT audio_url FROM episodes WHERE id = ?", (episode_id,)
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Episode not found")

    req_headers: dict[str, str] = {}
    if range_hdr := request.headers.get("range"):
        req_headers["Range"] = range_hdr

    client = make_async_client(timeout=60.0, headers=req_headers)
    upstream_req = client.build_request("GET", row["audio_url"])
    upstream_resp = await client.send(upstream_req, stream=True)

    resp_headers: dict[str, str] = {"Cache-Control": "no-store"}
    for h in ("content-length", "content-range", "accept-ranges"):
        if h in upstream_resp.headers:
            resp_headers[h] = upstream_resp.headers[h]

    async def iter_stream():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream_resp.aclose()
            await client.aclose()

    return StreamingResponse(
        iter_stream(),
        status_code=upstream_resp.status_code,
        media_type=upstream_resp.headers.get("content-type", "audio/mpeg"),
        headers=resp_headers,
    )

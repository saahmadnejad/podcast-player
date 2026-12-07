from __future__ import annotations

import email.utils
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any

from bs4 import BeautifulSoup

from app.db import get_conn
from app.http_client import make_async_client

CURATED_NPR_SHOWS: list[dict[str, str]] = [
    {"npr_id": "510318", "title": "Up First from NPR"},
    {"npr_id": "500005", "title": "NPR News Now"},
    {"npr_id": "510289", "title": "Planet Money"},
    {"npr_id": "510325", "title": "The Indicator from Planet Money"},
    {"npr_id": "381444908", "title": "Fresh Air"},
    {"npr_id": "510333", "title": "Throughline"},
    {"npr_id": "510351", "title": "Short Wave"},
    {"npr_id": "510312", "title": "Code Switch"},
    {"npr_id": "510311", "title": "Embedded"},
    {"npr_id": "510355", "title": "Consider This from NPR"},
    {"npr_id": "344098539", "title": "Wait Wait... Don't Tell Me!"},
]

CURATED_ACCENT_SHOWS: list[dict[str, str]] = [
    {"feed_url": "https://podcasts.files.bbci.co.uk/p02pc9tn.rss", "title": "BBC 6 Minute English", "accent": "UK"},
    {"feed_url": "https://podcasts.files.bbci.co.uk/p02nq0gn.rss", "title": "BBC Global News Podcast", "accent": "UK"},
    {"feed_url": "https://podcasts.files.bbci.co.uk/p02nq0lx.rss", "title": "BBC The Documentary Podcast", "accent": "UK"},
    {"feed_url": "https://www.theguardian.com/news/series/todayinfocus/podcast.xml", "title": "Today in Focus", "accent": "UK"},
    {"feed_url": "https://www.abc.net.au/feeds/7711104/podcast.xml", "title": "ABC Conversations", "accent": "AU"},
    {"feed_url": "https://www.rte.ie/radio1/podcast/podcast_morningireland.xml", "title": "RTÉ Morning Ireland", "accent": "IE"},
    {"feed_url": "https://feeds.megaphone.fm/hubermanlab", "title": "Huberman Lab", "accent": "US"},
    {"feed_url": "https://rss.libsyn.com/shows/91647/destinations/458496.xml", "title": "The Seen and the Unseen", "accent": "IN"},
    {"feed_url": "https://www.spreaker.com/show/5008053/episodes/feed", "title": "3 Things (Indian Express)", "accent": "IN"},
    {"feed_url": "https://feeds.buzzsprout.com/1822052.rss", "title": "Nigeria Daily", "accent": "NG"},
]


def infer_accent(feed_url: str, npr_id: str | None = None) -> str:
    if npr_id:
        return "US"
    low = feed_url.lower()
    if "npr.org" in low or "hubermanlab" in low:
        return "US"
    if "bbci.co.uk" in low or "bbc.co.uk" in low or "theguardian.com" in low:
        return "UK"
    if "abc.net.au" in low:
        return "AU"
    if "rte.ie" in low:
        return "IE"
    if "cbc.ca" in low:
        return "CA"
    return "EN"

USER_AGENT = "NPR-Transcript-Player/1.0 (+https://github.com)"
ITUNES_NS = "{http://www.itunes.com/dtds/podcast-1.0.dtd}"


def normalize_feed_input(raw: str) -> tuple[str | None, str]:
    """Accept an NPR show ID, an npr.org/podcasts/<id> URL, or any RSS feed URL."""
    val = raw.strip()
    if re.fullmatch(r"\d{5,12}", val):
        return val, f"https://feeds.npr.org/{val}/podcast.xml"

    m = re.search(r"npr\.org/podcasts/(\d+)", val)
    if m:
        npr_id = m.group(1)
        return npr_id, f"https://feeds.npr.org/{npr_id}/podcast.xml"

    m2 = re.search(r"feeds\.npr\.org/(\d+)/podcast\.xml", val)
    if m2:
        return m2.group(1), val

    return None, val


def parse_duration(raw: str | None) -> int:
    if not raw:
        return 0
    s = raw.strip()
    if s.isdigit():
        return int(s)
    parts = s.split(":")
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return 0
    if len(nums) == 3:
        return nums[0] * 3600 + nums[1] * 60 + nums[2]
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    return 0


def parse_pub_date(raw: str | None) -> tuple[str, int]:
    if not raw:
        return "", 0
    try:
        dt = email.utils.parsedate_to_datetime(raw.strip())
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat(), int(dt.timestamp())
    except Exception:
        return raw.strip(), 0


def clean_html_text(raw: str | None) -> str:
    if not raw:
        return ""
    if "<" not in raw:
        return raw.strip()
    soup = BeautifulSoup(raw, "lxml")
    return soup.get_text("\n", strip=True)


async def fetch_and_store_feed(
    feed_url: str,
    npr_id: str | None = None,
    limit: int | None = None,
    accent: str | None = None,
) -> dict[str, Any]:
    resolved_accent = (accent or "").strip().upper() or infer_accent(feed_url, npr_id)
    async with make_async_client(timeout=60.0, user_agent=USER_AGENT) as client:
        resp = await client.get(feed_url)
        resp.raise_for_status()
        xml_bytes = resp.content

    root = ET.fromstring(xml_bytes)
    channel = root.find("channel")
    if channel is None:
        raise ValueError("Invalid RSS feed: missing <channel>")

    show_title = (channel.findtext("title") or "Untitled Podcast").strip()
    show_desc = clean_html_text(channel.findtext("description"))
    show_link = (channel.findtext("link") or "").strip()

    show_img = ""
    itunes_img = channel.find(f"{ITUNES_NS}image")
    if itunes_img is not None and itunes_img.attrib.get("href"):
        show_img = itunes_img.attrib["href"]
    else:
        img_el = channel.find("image/url")
        if img_el is not None and img_el.text:
            show_img = img_el.text.strip()

    now_iso = datetime.now(timezone.utc).isoformat()

    with get_conn() as conn:
        existing = conn.execute(
            "SELECT id FROM shows WHERE feed_url = ?", (feed_url,)
        ).fetchone()
        if existing:
            show_id = existing["id"]
            conn.execute(
                """
                UPDATE shows
                SET title = ?, description = ?, image_url = ?, link = ?, last_fetched = ?,
                    npr_id = COALESCE(npr_id, ?),
                    accent = CASE WHEN ? != '' THEN ? WHEN accent = '' THEN ? ELSE accent END
                WHERE id = ?
                """,
                (
                    show_title,
                    show_desc,
                    show_img,
                    show_link,
                    now_iso,
                    npr_id,
                    (accent or "").strip().upper(),
                    (accent or "").strip().upper(),
                    resolved_accent,
                    show_id,
                ),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO shows (npr_id, feed_url, title, description, image_url, link, accent, last_fetched)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (npr_id, feed_url, show_title, show_desc, show_img, show_link, resolved_accent, now_iso),
            )
            show_id = cur.lastrowid

        raw_items = channel.findall("item")
        items = raw_items[:limit] if limit is not None else raw_items
        rows_to_upsert: list[tuple[Any, ...]] = []
        for item in items:
            enclosure = item.find("enclosure")
            if enclosure is None or not enclosure.attrib.get("url"):
                continue
            audio_url = enclosure.attrib["url"].strip()
            title = (item.findtext("title") or "Untitled Episode").strip()
            guid = (item.findtext("guid") or audio_url).strip()
            desc = clean_html_text(
                item.findtext("description") or item.findtext(f"{ITUNES_NS}summary")
            )
            pub_iso, pub_ts = parse_pub_date(item.findtext("pubDate"))
            duration_sec = parse_duration(item.findtext(f"{ITUNES_NS}duration"))
            ep_link = (item.findtext("link") or "").strip()

            ep_img = show_img
            ep_itunes_img = item.find(f"{ITUNES_NS}image")
            if ep_itunes_img is not None and ep_itunes_img.attrib.get("href"):
                ep_img = ep_itunes_img.attrib["href"]

            rows_to_upsert.append(
                (
                    show_id,
                    guid,
                    title,
                    desc,
                    pub_iso,
                    pub_ts,
                    duration_sec,
                    audio_url,
                    ep_link,
                    ep_img,
                )
            )

        conn.executemany(
            """
            INSERT INTO episodes (
                show_id, guid, title, description, pub_date, pub_ts,
                duration_sec, audio_url, link, image_url
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(show_id, guid) DO UPDATE SET
                title = excluded.title,
                description = excluded.description,
                pub_date = excluded.pub_date,
                pub_ts = excluded.pub_ts,
                duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE episodes.duration_sec END,
                audio_url = excluded.audio_url,
                link = excluded.link,
                image_url = excluded.image_url
            """,
            rows_to_upsert,
        )

        show_row = conn.execute("SELECT * FROM shows WHERE id = ?", (show_id,)).fetchone()
        return {**dict(show_row), "episodes_synced": len(rows_to_upsert)}


def backfill_show_accents() -> None:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, feed_url, npr_id FROM shows WHERE accent IS NULL OR accent = ''"
        ).fetchall()
        for row in rows:
            acc = infer_accent(row["feed_url"], row["npr_id"])
            conn.execute("UPDATE shows SET accent = ? WHERE id = ?", (acc, row["id"]))


async def seed_curated_shows_if_empty() -> None:
    with get_conn() as conn:
        count = conn.execute("SELECT COUNT(*) FROM shows").fetchone()[0]
    if count > 0:
        backfill_show_accents()
        return

    for entry in CURATED_NPR_SHOWS:
        npr_id = entry["npr_id"]
        feed_url = f"https://feeds.npr.org/{npr_id}/podcast.xml"
        try:
            await fetch_and_store_feed(feed_url, npr_id=npr_id, accent="US")
        except Exception as exc:
            print(f"[seed] Failed to fetch {entry['title']} ({feed_url}): {exc}")

    for entry in CURATED_ACCENT_SHOWS:
        try:
            await fetch_and_store_feed(
                entry["feed_url"], npr_id=None, accent=entry.get("accent")
            )
        except Exception as exc:
            print(f"[seed] Failed to fetch {entry['title']} ({entry['feed_url']}): {exc}")

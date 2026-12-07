# Podcasts & Transcripts

A self-hosted web app for listening to English-language podcasts across accents (`US`, `UK`, `AU`, `IE`, `IN`, `NG`, `CA`), generating local timestamped transcripts, and practicing **language shadowing** with sentence and phrase looping.

Built with **FastAPI**, **SQLite**, **faster-whisper**, **ffmpeg**, and a zero-build **HTML/CSS/JS** frontend.

---

## Features

- **Multi-Accent Podcast Library**: Pre-loaded with 21 shows across accents:
  - **US**: NPR (*Up First*, *NPR News Now*, *Planet Money*, *The Indicator*, *Fresh Air*, *Throughline*, *Short Wave*, *Code Switch*, *Embedded*, *Consider This*, *Wait Wait... Don't Tell Me!*), *Huberman Lab*
  - **UK**: BBC *6 Minute English*, BBC *Global News Podcast*, BBC *The Documentary Podcast*, The Guardian *Today in Focus*
  - **AU**: ABC *Conversations*
  - **IE**: RTÉ *Morning Ireland*
  - **IN**: *The Seen and the Unseen*, *3 Things* (The Indian Express)
  - **NG**: *Nigeria Daily*
- **Add Any RSS Feed**: Subscribe to any podcast via RSS URL, NPR show ID, or `npr.org/podcasts/...` URL, with automatic or manual accent tagging.
- **Infinite Scroll & Search**: Syncs full RSS episode history and loads episodes infinitely as you scroll; search across episode titles, show notes, and generated transcripts.
- **Local Timestamped Transcription**:
  - One-click **Transcribe** (from the episode card or player stage) using `faster-whisper` (`base.en`).
  - **Pinned live progress bar** showing download MB/percentage and transcription timestamp progress.
  - **Streaming partial segments**: Start reading and following audio while long episodes are still transcribing.
  - **Resumable**: Interrupted transcriptions resume from the last saved timestamp instead of restarting from `0:00`.
- **Shadowing & Audio Player**:
  - Click any transcript line to jump the audio to that timestamp.
  - **Follow audio** auto-scrolls and highlights the active line in real time.
  - **Sentence & A–B phrase loop**: Click `🔁` on any sentence (or press `R`), **Shift+Click** another sentence for an A–B phrase loop, and set a **Gap** (`0s`–`3s`) between repeats so you have time to shadow aloud.
  - **Quick card actions**: Play/Pause, Transcribe, and open episode links directly from episode cards; Refresh or Remove shows from the sidebar.
  - Variable speed (`1x`–`2x`), `-15s` / `+30s`, `Space` to play/pause, `[` / `]` for previous/next sentence, and saved resume position.
- **Full Proxy Support**: Routes all RSS fetches, MP3 downloads/streams, and Whisper model downloads through your configured HTTP/HTTPS/SOCKS5 proxy (editable in the UI via **Proxy Settings**).

---

## How It Works

1. **Feed Sync**: RSS feeds are parsed and stored in SQLite (`data/npr.db`).
2. **Audio & DAI Sync**: Podcast CDNs often insert dynamic ads (DAI) per request. Uncached audio streams are proxied with `Cache-Control: no-store`; once an episode is transcribed, `data/audio/<id>.mp3` is cached locally and the player automatically switches to that exact file so timestamps stay in sync.
3. **Local Transcription**: `ffmpeg` decodes the cached MP3 to 16 kHz mono PCM, and `faster-whisper` transcribes it in a background worker, flushing segments to SQLite every ~3 seconds.

---

## Installation

### Prerequisites

- **Linux** (tested with `systemd --user`)
- **Python 3.14+**
- [`uv`](https://docs.astral.sh/uv/)
- **`ffmpeg`** on `PATH`

### 1. Install Dependencies

```bash
uv sync
```

### 2. Run Directly (Quick Start)

```bash
uv run python run.py
```

Open **http://127.0.0.1:8000** in your browser.

### 3. Install as a `systemd --user` Service

1. Review [deploy/podcasts.service](file:///home/ali/Projects/npr/deploy/podcasts.service) and update `WorkingDirectory`, `ExecStart`, or proxy `Environment=` lines if needed.
2. Install, enable, and start the service:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/podcasts.service ~/.config/systemd/user/podcasts.service
systemctl --user daemon-reload
systemctl --user enable --now podcasts.service
```

Useful service commands:

```bash
systemctl --user status podcasts.service
systemctl --user restart podcasts.service
systemctl --user stop podcasts.service
journalctl --user -u podcasts.service -f
```

> **Tip:** To keep the service running after logging out, run `loginctl enable-linger "$USER"`.

---

## Development

```bash
# Stop the background service if using port 8000
systemctl --user stop podcasts.service

# Run with auto-reload on backend changes
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

- Frontend edits in `static/` apply on browser refresh.
- Add Python packages with `uv add <package-name>`.
- When finished, start the service again: `systemctl --user start podcasts.service`.

---

## Project Structure

```
npr/
├── AGENTS.md                 # Setup & architecture notes for AI agents
├── README.md                 # Human documentation
├── pyproject.toml            # uv / Python dependencies
├── run.py                    # Uvicorn entrypoint (127.0.0.1:8000)
├── deploy/
│   └── podcasts.service      # systemd user service template
├── app/
│   ├── __init__.py           # Proxy env normalization at startup
│   ├── db.py                 # SQLite schema, migrations & helpers
│   ├── feeds.py              # RSS parsing, accent inference & curated feeds
│   ├── http_client.py        # Shared httpx client & proxy resolution
│   ├── main.py               # FastAPI app, REST API & audio streaming
│   └── transcriber.py        # Resumable Whisper worker + ffmpeg decoding
├── static/
│   ├── index.html            # Three-pane UI & modals
│   ├── style.css             # Styling & responsive layout
│   └── app.js                # Player, shadowing loop, scroll & polling
└── data/                     # Runtime data (gitignored)
    ├── npr.db                # SQLite database
    └── audio/                # Cached episode MP3s (<episode_id>.mp3)
```

---

## API Reference

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | Serves the web UI (`static/index.html`) |
| `GET` | `/api/shows` | List all shows with accent, episode, and transcript counts |
| `POST` | `/api/shows/add` | Add a show (`{"input": "url \| npr_id", "accent": "UK"}`) |
| `POST` | `/api/shows/{show_id}/refresh` | Sync all episodes from a show's RSS feed |
| `DELETE` | `/api/shows/{show_id}` | Remove a show and its episodes |
| `GET` | `/api/shows/{show_id}/episodes` | Paginated episodes (`q`, `only_transcribed`, `accent`, `limit`, `offset`) |
| `GET` | `/api/episodes/{episode_id}` | Full episode details, transcript segments, progress, and playback position |
| `POST` | `/api/episodes/{episode_id}/transcribe` | Enqueue or resume local Whisper transcription |
| `POST` | `/api/episodes/{episode_id}/progress` | Save playback position (`{"position": 42.5}`) |
| `GET` | `/api/episodes/{episode_id}/audio` | Stream cached local MP3 or proxy remote audio with Range support |
| `GET` | `/api/settings/proxy` | Get the current effective proxy URL and source |
| `POST` | `/api/settings/proxy` | Set or reset the proxy URL (`{"proxy_url": "...", "reset_to_env": false}`) |

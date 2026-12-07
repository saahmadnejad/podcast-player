# AGENTS.md

Instructions for AI coding agents installing, running, or modifying **Podcasts & Transcripts**.

## Stack & Layout

- **Backend**: Python 3.14+, FastAPI, Uvicorn, SQLite (`data/npr.db`), `httpx` (+ `socksio`), `faster-whisper`, `ffmpeg`.
- **Frontend**: Vanilla HTML/CSS/JS served from `static/` (`index.html`, `style.css`, `app.js`). No Node build step.
- **Entrypoint**: `run.py` (`127.0.0.1:8000`).
- **Systemd user unit**: `deploy/podcasts.service` -> `~/.config/systemd/user/podcasts.service`.

## Installation Steps (for Agents)

1. **Verify prerequisites**:
   - `uv --version`
   - `ffmpeg -version`
   - `python3 --version` (3.14+)
2. **Install Python dependencies**:
   ```bash
   uv sync
   ```
3. **Configure proxy (only if required by host network)**:
   - Set `NPR_PROXY_URL`, `HTTP_PROXY`, and `HTTPS_PROXY` in `deploy/podcasts.service` (e.g. `http://127.0.0.1:10808/`), or configure at runtime via `POST /api/settings/proxy`.
   - Note: `app/__init__.py` strips `ALL_PROXY=socks://...` when HTTP/HTTPS proxies are set so `httpx` and `huggingface_hub` do not crash on the non-standard `socks://` scheme.
4. **Install and start `systemd --user` service**:
   ```bash
   mkdir -p ~/.config/systemd/user
   cp deploy/podcasts.service ~/.config/systemd/user/podcasts.service
   systemctl --user daemon-reload
   systemctl --user enable --now podcasts.service
   ```
5. **Verify**:
   ```bash
   systemctl --user is-active podcasts.service
   curl -sf http://127.0.0.1:8000/api/shows | head -c 200
   ```

## Key Implementation Notes

- **Audio decoding**: `app/transcriber.py` decodes MP3s via `ffmpeg` to 16 kHz mono `float32` NumPy arrays before calling `WhisperModel.transcribe()`. Do not pass file paths directly to `faster-whisper` because `av>=19` removed `metadata_errors` from `av.open()`.
- **CUDA fallback**: `_get_whisper_model()` checks `ctypes.CDLL("libcublas.so.12")` before attempting CUDA `int8` and falls back to CPU `int8` (`cpu_threads=8`).
- **Resumable transcription**: `_transcribe_job()` reads existing `transcript_segments` from SQLite, slices `audio_array` from the last segment's `end` timestamp, and appends new segments. `init_db()` resets interrupted `transcribing`/`queued` rows to `none` on startup without deleting saved segments.
- **DAI sync**: `GET /api/episodes/{id}/audio` returns `Cache-Control: no-store` for uncached upstream streams; `static/app.js` reloads the audio element with `?s=ready` once transcription finishes so playback matches the cached `data/audio/{id}.mp3`.

from __future__ import annotations

import json
import re
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np

from app.db import AUDIO_CACHE_DIR, get_conn
from app.http_client import make_sync_client

_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="whisper")
_model_lock = threading.Lock()
_whisper_model: Any = None
_model_device: str = "cpu"


def _get_whisper_model(force_cpu: bool = False):
    global _whisper_model, _model_device
    with _model_lock:
        if _whisper_model is not None and not (force_cpu and _model_device != "cpu"):
            return _whisper_model

        from faster_whisper import WhisperModel

        if not force_cpu:
            try:
                import ctypes
                import ctranslate2

                if ctranslate2.get_cuda_device_count() > 0:
                    ctypes.CDLL("libcublas.so.12")
                    try:
                        _whisper_model = WhisperModel(
                            "base.en", device="cuda", compute_type="int8"
                        )
                        _model_device = "cuda"
                        return _whisper_model
                    except Exception as cuda_err:
                        print(f"[transcriber] CUDA init failed ({cuda_err}), using CPU int8")
            except Exception:
                pass

        _whisper_model = WhisperModel(
            "base.en", device="cpu", compute_type="int8", cpu_threads=8
        )
        _model_device = "cpu"
        return _whisper_model


def check_official_transcript_url(episode_link: str) -> str:
    """Check if the NPR episode page links to an official npr.org/transcripts/... page."""
    if not episode_link or "npr.org" not in episode_link:
        return ""
    try:
        with make_sync_client(timeout=10.0, user_agent="Mozilla/5.0") as client:
            resp = client.get(episode_link)
            if resp.status_code != 200:
                return ""
            m = re.search(
                r'https?://www\.npr\.org/transcripts/[A-Za-z0-9_-]+', resp.text
            )
            return m.group(0) if m else ""
    except Exception:
        return ""


def _fmt_sec(sec: float) -> str:
    s = max(0, int(sec))
    h, rem = divmod(s, 3600)
    m, r = divmod(rem, 60)
    return f"{h}:{m:02d}:{r:02d}" if h > 0 else f"{m}:{r:02d}"


def _update_progress(
    episode_id: int,
    phase: str,
    progress: float,
    detail: str,
    segments: list[dict[str, Any]] | None = None,
) -> None:
    with get_conn() as conn:
        if segments is not None:
            conn.execute(
                """
                UPDATE episodes
                SET transcript_phase = ?, transcript_progress = ?, transcript_detail = ?,
                    transcript_segments = ?
                WHERE id = ?
                """,
                (phase, round(progress, 1), detail, json.dumps(segments), episode_id),
            )
        else:
            conn.execute(
                """
                UPDATE episodes
                SET transcript_phase = ?, transcript_progress = ?, transcript_detail = ?
                WHERE id = ?
                """,
                (phase, round(progress, 1), detail, episode_id),
            )


def _download_audio(audio_url: str, dest: Path, episode_id: int) -> None:
    if dest.exists() and dest.stat().st_size > 10_000:
        _update_progress(episode_id, "downloading", 100.0, "Using cached audio")
        return
    tmp = dest.with_suffix(".tmp")
    _update_progress(episode_id, "downloading", 0.0, "Connecting...")
    with make_sync_client(timeout=300.0, user_agent="NPR-Transcript-Player/1.0") as client:
        with client.stream("GET", audio_url) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("content-length") or 0)
            downloaded = 0
            last_report = 0.0
            with tmp.open("wb") as f:
                for chunk in resp.iter_bytes(chunk_size=65536):
                    f.write(chunk)
                    downloaded += len(chunk)
                    now = time.monotonic()
                    if now - last_report >= 0.5:
                        last_report = now
                        mb_done = downloaded / (1024 * 1024)
                        if total > 0:
                            mb_tot = total / (1024 * 1024)
                            pct = min(100.0, (downloaded / total) * 100.0)
                            _update_progress(
                                episode_id,
                                "downloading",
                                pct,
                                f"{mb_done:.1f} / {mb_tot:.1f} MB",
                            )
                        else:
                            _update_progress(
                                episode_id,
                                "downloading",
                                0.0,
                                f"{mb_done:.1f} MB downloaded",
                            )
    tmp.replace(dest)
    _update_progress(episode_id, "downloading", 100.0, "Download complete")


def _decode_audio_ffmpeg(audio_path: Path) -> np.ndarray:
    """Decode audio file to 16kHz mono float32 PCM using ffmpeg."""
    proc = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-threads",
            "0",
            "-i",
            str(audio_path),
            "-f",
            "f32le",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32)


def _transcribe_job(episode_id: int) -> None:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT id, audio_url, link, official_transcript_url, transcript_segments
            FROM episodes WHERE id = ?
            """,
            (episode_id,),
        ).fetchone()
        if not row:
            return
        audio_url = row["audio_url"]
        ep_link = row["link"]
        official_url = row["official_transcript_url"]
        try:
            existing_segments: list[dict[str, Any]] = json.loads(
                row["transcript_segments"] or "[]"
            )
            if not isinstance(existing_segments, list):
                existing_segments = []
        except json.JSONDecodeError:
            existing_segments = []

    try:
        if not official_url and ep_link:
            found_url = check_official_transcript_url(ep_link)
            if found_url:
                with get_conn() as conn:
                    conn.execute(
                        "UPDATE episodes SET official_transcript_url = ? WHERE id = ?",
                        (found_url, episode_id),
                    )

        audio_path = AUDIO_CACHE_DIR / f"{episode_id}.mp3"
        _download_audio(audio_url, audio_path, episode_id)
        _update_progress(episode_id, "decoding", 0.0, "Decoding audio...")
        audio_array = _decode_audio_ffmpeg(audio_path)
        total_dur = max(1.0, len(audio_array) / 16000.0)

        resume_offset = 0.0
        if existing_segments:
            last_end = float(existing_segments[-1].get("end", 0.0) or 0.0)
            if 0.0 < last_end < total_dur - 1.0:
                resume_offset = last_end

        audio_slice = (
            audio_array[int(resume_offset * 16000) :]
            if resume_offset > 0.0
            else audio_array
        )

        def _run_transcribe(model) -> list[dict[str, Any]]:
            init_pct = min(99.0, (resume_offset / total_dur) * 100.0)
            _update_progress(
                episode_id,
                "transcribing",
                init_pct,
                f"{_fmt_sec(resume_offset)} / {_fmt_sec(total_dur)}",
                segments=existing_segments,
            )
            segments_iter, _info = model.transcribe(
                audio_slice,
                beam_size=1,
                condition_on_previous_text=False,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
            )
            out: list[dict[str, Any]] = list(existing_segments)
            last_flush = time.monotonic()
            for seg in segments_iter:
                txt = seg.text.strip()
                if not txt:
                    continue
                abs_start = round(float(seg.start) + resume_offset, 2)
                abs_end = round(float(seg.end) + resume_offset, 2)
                out.append(
                    {
                        "start": abs_start,
                        "end": abs_end,
                        "text": txt,
                    }
                )
                now = time.monotonic()
                if now - last_flush >= 3.0:
                    last_flush = now
                    pct = min(99.0, (abs_end / total_dur) * 100.0)
                    _update_progress(
                        episode_id,
                        "transcribing",
                        pct,
                        f"{_fmt_sec(abs_end)} / {_fmt_sec(total_dur)}",
                        segments=out,
                    )
            return out

        model = _get_whisper_model()
        try:
            segments = _run_transcribe(model)
        except Exception as exc:
            if _model_device == "cuda":
                print(f"[transcriber] CUDA inference failed ({exc}), falling back to CPU int8")
                model = _get_whisper_model(force_cpu=True)
                segments = _run_transcribe(model)
            else:
                raise

        full_text = "\n\n".join(s["text"] for s in segments)

        with get_conn() as conn:
            conn.execute(
                """
                UPDATE episodes
                SET transcript_status = 'ready',
                    transcript_error = '',
                    transcript_phase = 'ready',
                    transcript_progress = 100.0,
                    transcript_detail = '',
                    transcript_segments = ?,
                    transcript_text = ?
                WHERE id = ?
                """,
                (json.dumps(segments), full_text, episode_id),
            )
    except Exception as exc:
        with get_conn() as conn:
            conn.execute(
                """
                UPDATE episodes
                SET transcript_status = 'error',
                    transcript_phase = 'error',
                    transcript_error = ?
                WHERE id = ?
                """,
                (str(exc), episode_id),
            )


def enqueue_transcription(episode_id: int) -> str:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT transcript_status FROM episodes WHERE id = ?", (episode_id,)
        ).fetchone()
        if not row:
            raise ValueError("Episode not found")
        status = row["transcript_status"]
        if status in ("queued", "transcribing"):
            return status
        conn.execute(
            """
            UPDATE episodes
            SET transcript_status = 'transcribing',
                transcript_phase = 'queued',
                transcript_progress = 0.0,
                transcript_detail = 'Queued...',
                transcript_error = ''
            WHERE id = ?
            """,
            (episode_id,),
        )

    _executor.submit(_transcribe_job, episode_id)
    return "transcribing"

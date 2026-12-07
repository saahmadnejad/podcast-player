const state = {
  shows: [],
  currentShowId: "all",
  currentAccent: "ALL",
  episodes: [],
  episodesOffset: 0,
  episodesHasMore: true,
  loadingMoreEpisodes: false,
  currentEpisode: null,
  pollTimer: null,
  progressTimer: null,
  activeSegIndex: -1,
  activeTab: "transcript",
  loopRange: null, // { startIdx, endIdx, start, end }
  gapTimer: null,
};

const els = {
  accentFilters: document.getElementById("accent-filters"),
  showsList: document.getElementById("shows-list"),
  currentShowTitle: document.getElementById("current-show-title"),
  refreshShowBtn: document.getElementById("refresh-show-btn"),
  episodeSearch: document.getElementById("episode-search"),
  onlyTranscribed: document.getElementById("only-transcribed"),
  episodesList: document.getElementById("episodes-list"),

  emptyStage: document.getElementById("empty-stage"),
  activeStage: document.getElementById("active-stage"),
  epArtwork: document.getElementById("ep-artwork"),
  epShowName: document.getElementById("ep-show-name"),
  epAccentBadge: document.getElementById("ep-accent-badge"),
  epDate: document.getElementById("ep-date"),
  epTitle: document.getElementById("ep-title"),
  epNprLink: document.getElementById("ep-npr-link"),
  epOfficialLink: document.getElementById("ep-official-transcript-link"),

  audio: document.getElementById("audio-el"),
  playPauseBtn: document.getElementById("play-pause-btn"),
  skipBackBtn: document.getElementById("skip-back-btn"),
  skipFwdBtn: document.getElementById("skip-fwd-btn"),
  scrubber: document.getElementById("scrubber"),
  timeCurrent: document.getElementById("time-current"),
  timeTotal: document.getElementById("time-total"),
  speedSelect: document.getElementById("speed-select"),

  tabTranscript: document.getElementById("tab-transcript"),
  tabNotes: document.getElementById("tab-notes"),
  transcriptTools: document.getElementById("transcript-tools"),
  prevSegBtn: document.getElementById("prev-seg-btn"),
  loopSegBtn: document.getElementById("loop-seg-btn"),
  nextSegBtn: document.getElementById("next-seg-btn"),
  shadowGapSelect: document.getElementById("shadow-gap-select"),
  loopRangePill: document.getElementById("loop-range-pill"),
  transcriptSearch: document.getElementById("transcript-search"),
  followAudio: document.getElementById("follow-audio"),
  copyTranscriptBtn: document.getElementById("copy-transcript-btn"),
  transcriptProgress: document.getElementById("transcript-progress"),
  transcriptView: document.getElementById("transcript-view"),
  notesView: document.getElementById("notes-view"),

  addShowBtn: document.getElementById("add-show-btn"),
  addShowModal: document.getElementById("add-show-modal"),
  addShowForm: document.getElementById("add-show-form"),
  addShowInput: document.getElementById("add-show-input"),
  addShowAccent: document.getElementById("add-show-accent"),
  addShowError: document.getElementById("add-show-error"),
  cancelAddShow: document.getElementById("cancel-add-show"),
  submitAddShow: document.getElementById("submit-add-show"),

  proxySettingsBtn: document.getElementById("proxy-settings-btn"),
  proxyModal: document.getElementById("proxy-modal"),
  proxyForm: document.getElementById("proxy-form"),
  proxyUrlInput: document.getElementById("proxy-url-input"),
  proxyStatusMsg: document.getElementById("proxy-status-msg"),
  resetProxyBtn: document.getElementById("reset-proxy-btn"),
  cancelProxyBtn: document.getElementById("cancel-proxy-btn"),
  saveProxyBtn: document.getElementById("save-proxy-btn"),
};

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

function accentBadge(accent) {
  if (!accent) return "";
  const code = escapeHtml(accent.toUpperCase());
  return `<span class="accent-pill accent-${code}">${code}</span>`;
}

async function loadShows() {
  state.shows = await api("/api/shows");
  renderAccentFilters();
  renderShows();
}

function renderAccentFilters() {
  const accents = Array.from(
    new Set(state.shows.map((s) => (s.accent || "").toUpperCase()).filter(Boolean))
  );
  const items = ["ALL", ...accents];
  els.accentFilters.innerHTML = items
    .map(
      (acc) =>
        `<button class="accent-filter-btn ${state.currentAccent === acc ? "active" : ""}" data-accent="${acc}">${acc === "ALL" ? "All" : acc}</button>`
    )
    .join("");

  for (const btn of els.accentFilters.querySelectorAll(".accent-filter-btn")) {
    btn.addEventListener("click", () => {
      state.currentAccent = btn.dataset.accent;
      state.currentShowId = "all";
      els.currentShowTitle.textContent =
        state.currentAccent === "ALL" ? "All Shows" : `${state.currentAccent} Shows`;
      els.refreshShowBtn.hidden = true;
      renderAccentFilters();
      renderShows();
      loadEpisodes();
    });
  }
}

function renderShows() {
  const filteredShows =
    state.currentAccent === "ALL"
      ? state.shows
      : state.shows.filter((s) => (s.accent || "").toUpperCase() === state.currentAccent);

  const totalEps = filteredShows.reduce((acc, s) => acc + (s.episode_count || 0), 0);
  let html = `
    <button class="show-item ${state.currentShowId === "all" ? "active" : ""}" data-show-id="all">
      <div class="show-thumb show-thumb-all">ALL</div>
      <span class="show-name">${state.currentAccent === "ALL" ? "All Shows" : `All ${state.currentAccent}`}</span>
      <span class="show-count">${totalEps}</span>
    </button>
  `;
  for (const show of filteredShows) {
    const active = String(state.currentShowId) === String(show.id) ? "active" : "";
    const thumb = show.image_url
      ? `<img class="show-thumb" src="${escapeHtml(show.image_url)}" alt="" loading="lazy" />`
      : `<div class="show-thumb show-thumb-all">POD</div>`;
    html += `
      <div class="show-item ${active}" data-show-id="${show.id}" role="button" tabindex="0">
        ${thumb}
        <span class="show-name">${escapeHtml(show.title)}</span>
        ${accentBadge(show.accent)}
        <span class="show-count">${show.episode_count || 0}</span>
        <span class="show-actions">
          <button class="show-action-btn show-refresh-btn" data-show-id="${show.id}" title="Refresh feed">&#x21bb;</button>
          <button class="show-action-btn danger show-delete-btn" data-show-id="${show.id}" data-show-title="${escapeHtml(show.title)}" title="Remove show">&times;</button>
        </span>
      </div>
    `;
  }
  els.showsList.innerHTML = html;

  for (const btn of els.showsList.querySelectorAll(".show-item")) {
    btn.addEventListener("click", () => {
      state.currentShowId = btn.dataset.showId;
      const showObj = state.shows.find((s) => String(s.id) === String(state.currentShowId));
      els.currentShowTitle.textContent = showObj
        ? showObj.title
        : state.currentAccent === "ALL"
        ? "All Shows"
        : `${state.currentAccent} Shows`;
      els.refreshShowBtn.hidden = state.currentShowId === "all";
      renderShows();
      loadEpisodes();
    });
  }

  for (const rBtn of els.showsList.querySelectorAll(".show-refresh-btn")) {
    rBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const sid = rBtn.dataset.showId;
      rBtn.disabled = true;
      try {
        await api(`/api/shows/${sid}/refresh`, { method: "POST" });
        await loadShows();
        if (String(state.currentShowId) === String(sid) || state.currentShowId === "all") {
          await loadEpisodes();
        }
      } finally {
        rBtn.disabled = false;
      }
    });
  }

  for (const dBtn of els.showsList.querySelectorAll(".show-delete-btn")) {
    dBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const sid = dBtn.dataset.showId;
      const title = dBtn.dataset.showTitle;
      if (!confirm(`Remove "${title}" and its cached episodes from your library?`)) return;
      await api(`/api/shows/${sid}`, { method: "DELETE" });
      if (String(state.currentShowId) === String(sid)) {
        state.currentShowId = "all";
        els.currentShowTitle.textContent = "All Shows";
        els.refreshShowBtn.hidden = true;
      }
      await loadShows();
      await loadEpisodes();
    });
  }
}

const EPISODES_PAGE_SIZE = 40;

async function loadEpisodes(append = false) {
  if (append && (state.loadingMoreEpisodes || !state.episodesHasMore)) return;
  if (!append) {
    state.episodesOffset = 0;
    state.episodesHasMore = true;
    els.episodesList.scrollTop = 0;
  }
  state.loadingMoreEpisodes = true;
  try {
    const q = encodeURIComponent(els.episodeSearch.value.trim());
    const onlyT = els.onlyTranscribed.checked ? "true" : "false";
    const accent = encodeURIComponent(state.currentAccent);
    const batch = await api(
      `/api/shows/${state.currentShowId}/episodes?q=${q}&only_transcribed=${onlyT}&accent=${accent}&limit=${EPISODES_PAGE_SIZE}&offset=${state.episodesOffset}`
    );
    if (append) {
      state.episodes = state.episodes.concat(batch);
    } else {
      state.episodes = batch;
    }
    state.episodesOffset += batch.length;
    state.episodesHasMore = batch.length === EPISODES_PAGE_SIZE;
    renderEpisodes();
  } finally {
    state.loadingMoreEpisodes = false;
  }
}

function statusBadge(ep) {
  const status = ep.transcript_status;
  if (status === "ready") return `<span class="badge badge-ready">Transcript Ready</span>`;
  if (status === "transcribing" || status === "queued") {
    const pct = Math.round(Number(ep.transcript_progress || 0));
    return `<span class="badge badge-busy">Transcribing${pct > 0 ? ` ${pct}%` : "..."}</span>`;
  }
  if (status === "error") return `<span class="badge badge-error">Error</span>`;
  return "";
}

function renderEpisodes() {
  if (!state.episodes.length) {
    els.episodesList.innerHTML = `<p style="padding:16px;color:var(--text-muted);text-align:center;">No episodes found.</p>`;
    return;
  }
  let html = "";
  for (const ep of state.episodes) {
    const isCurrent = state.currentEpisode && state.currentEpisode.id === ep.id;
    const active = isCurrent ? "active" : "";
    const isPlaying = isCurrent && !els.audio.paused;
    const dur = ep.duration_sec ? fmtTime(ep.duration_sec) : "";
    const canTranscribe = ep.transcript_status === "none" || ep.transcript_status === "error";
    const transcribeBtn = canTranscribe
      ? `<button class="ep-action-btn ep-card-transcribe" data-ep-id="${ep.id}" title="Generate transcript">Transcribe</button>`
      : "";
    const linkBtn = ep.link
      ? `<a class="ep-action-btn ep-card-link" href="${escapeHtml(ep.link)}" target="_blank" rel="noopener" title="Open episode page">&#8599;</a>`
      : "";
    html += `
      <div class="episode-card ${active}" data-ep-id="${ep.id}" role="button" tabindex="0">
        <div class="ep-card-top">
          <span>${escapeHtml(ep.show_title || "")} ${accentBadge(ep.show_accent)}</span>
          <span>${fmtDate(ep.pub_date)}</span>
        </div>
        <div class="ep-card-title">${escapeHtml(ep.title)}</div>
        <div class="ep-card-bottom">
          <span class="ep-card-meta-left">
            <span>${dur}</span>
            ${statusBadge(ep)}
          </span>
          <span class="ep-card-actions">
            <button class="ep-action-btn primary ep-card-play" data-ep-id="${ep.id}" title="${isPlaying ? "Pause" : "Play"}">${isPlaying ? "&#10074;&#10074;" : "&#9654;"}</button>
            ${transcribeBtn}
            ${linkBtn}
          </span>
        </div>
      </div>
    `;
  }
  if (state.episodesHasMore) {
    html += `<div id="episodes-load-more" style="padding:12px;text-align:center;font-size:12px;color:var(--text-muted);">Scroll for older episodes...</div>`;
  }
  els.episodesList.innerHTML = html;

  for (const card of els.episodesList.querySelectorAll(".episode-card")) {
    card.addEventListener("click", () => selectEpisode(Number(card.dataset.epId)));
  }

  for (const pBtn of els.episodesList.querySelectorAll(".ep-card-play")) {
    pBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = Number(pBtn.dataset.epId);
      if (state.currentEpisode && state.currentEpisode.id === id) {
        els.playPauseBtn.click();
      } else {
        await selectEpisode(id, { autoPlay: true });
      }
    });
  }

  for (const tBtn of els.episodesList.querySelectorAll(".ep-card-transcribe")) {
    tBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = Number(tBtn.dataset.epId);
      tBtn.disabled = true;
      await api(`/api/episodes/${id}/transcribe`, { method: "POST" });
      const epObj = state.episodes.find((item) => item.id === id);
      if (epObj) {
        epObj.transcript_status = "transcribing";
        epObj.transcript_progress = 0;
      }
      if (state.currentEpisode && state.currentEpisode.id === id) {
        state.currentEpisode.transcript_status = "transcribing";
        renderTranscript();
        startPolling(id);
      }
      renderEpisodes();
    });
  }

  for (const lBtn of els.episodesList.querySelectorAll(".ep-card-link")) {
    lBtn.addEventListener("click", (e) => e.stopPropagation());
  }
}

els.episodesList.addEventListener("scroll", () => {
  if (!state.episodesHasMore || state.loadingMoreEpisodes) return;
  const nearBottom =
    els.episodesList.scrollTop + els.episodesList.clientHeight >=
    els.episodesList.scrollHeight - 160;
  if (nearBottom) {
    loadEpisodes(true);
  }
});

async function selectEpisode(episodeId, { autoPlay = false } = {}) {
  stopPolling();
  clearLoop();
  const ep = await api(`/api/episodes/${episodeId}`);
  state.currentEpisode = ep;
  state.activeSegIndex = -1;
  renderEpisodes();

  els.emptyStage.hidden = true;
  els.activeStage.hidden = false;

  els.epArtwork.src = ep.image_url || "";
  els.epShowName.textContent = ep.show_title || "";
  if (ep.show_accent) {
    const acc = ep.show_accent.toUpperCase();
    els.epAccentBadge.className = `accent-pill accent-${acc}`;
    els.epAccentBadge.textContent = acc;
    els.epAccentBadge.hidden = false;
  } else {
    els.epAccentBadge.hidden = true;
  }
  els.epDate.textContent = fmtDate(ep.pub_date);
  els.epTitle.textContent = ep.title;

  if (ep.link) {
    els.epNprLink.href = ep.link;
    els.epNprLink.hidden = false;
  } else {
    els.epNprLink.hidden = true;
  }

  if (ep.official_transcript_url) {
    els.epOfficialLink.href = ep.official_transcript_url;
    els.epOfficialLink.hidden = false;
  } else {
    els.epOfficialLink.hidden = true;
  }

  // Load audio (include transcript_status so switching to cached MP3 bypasses stale DAI stream)
  const audioSrc = `/api/episodes/${ep.id}/audio?s=${encodeURIComponent(ep.transcript_status)}`;
  if (!els.audio.src.includes(`/api/episodes/${ep.id}/audio`) || (ep.transcript_status === "ready" && !els.audio.src.includes("s=ready"))) {
    els.audio.pause();
    els.playPauseBtn.innerHTML = "&#9654;";
    els.scrubber.value = 0;
    els.timeCurrent.textContent = "0:00";
    els.timeTotal.textContent = fmtTime(ep.duration_sec || 0);
    els.audio.src = audioSrc;
    els.audio.playbackRate = Number(els.speedSelect.value);
    const savedPos = Number(ep.playback_pos || 0);
    els.audio.addEventListener(
      "loadedmetadata",
      () => {
        if (savedPos > 1 && savedPos < (els.audio.duration || Infinity) - 2) {
          els.audio.currentTime = savedPos;
        }
        updateScrubberUI();
        if (autoPlay) {
          els.audio.play().catch(() => {});
        }
      },
      { once: true }
    );
  } else if (autoPlay && els.audio.paused) {
    els.audio.play().catch(() => {});
  }

  // Notes
  els.notesView.innerHTML = `<div class="notes-card">${escapeHtml(
    ep.description || "No show notes available."
  )}</div>`;

  renderTranscript();

  if (ep.transcript_status === "transcribing" || ep.transcript_status === "queued") {
    startPolling(ep.id);
  }
}

function renderProgressBanner(ep) {
  const phaseMap = {
    queued: "Queued",
    downloading: "Downloading audio",
    decoding: "Decoding audio",
    transcribing: "Transcribing",
  };
  const label = phaseMap[ep.transcript_phase] || "Working";
  const pct = Math.max(0, Math.min(100, Number(ep.transcript_progress || 0)));
  const pctStr = pct > 0 ? `${Math.round(pct)}%` : "";
  const detail = ep.transcript_detail ? `(${escapeHtml(ep.transcript_detail)})` : "";
  return `
    <div class="progress-banner">
      <div class="progress-banner-top">
        <span>${label}${pctStr ? ` &bull; ${pctStr}` : ""}</span>
        <span class="progress-detail">${detail}</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill" style="width: ${pct}%"></div>
      </div>
    </div>
  `;
}

function updatePinnedProgress(ep) {
  const isBusy = ep && (ep.transcript_status === "transcribing" || ep.transcript_status === "queued");
  if (isBusy && state.activeTab === "transcript") {
    els.transcriptProgress.innerHTML = renderProgressBanner(ep);
    els.transcriptProgress.hidden = false;
  } else {
    els.transcriptProgress.hidden = true;
    els.transcriptProgress.innerHTML = "";
  }
}

function renderTranscript() {
  const ep = state.currentEpisode;
  if (!ep) return;

  const isBusy = ep.transcript_status === "transcribing" || ep.transcript_status === "queued";
  const hasSegs = Array.isArray(ep.transcript_segments) && ep.transcript_segments.length > 0;
  updatePinnedProgress(ep);

  if (hasSegs) {
    els.copyTranscriptBtn.hidden = ep.transcript_status !== "ready";
    const query = els.transcriptSearch.value.trim().toLowerCase();
    const lastEnd = ep.transcript_segments[ep.transcript_segments.length - 1]?.end || 0;
    let html = "";
    if (ep.transcript_status !== "ready" && !isBusy) {
      const errNote =
        ep.transcript_status === "error" && ep.transcript_error
          ? ` (${escapeHtml(ep.transcript_error)})`
          : "";
      html += `
        <div class="progress-banner" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <span style="font-size:13px;">Partial transcript saved up to <strong>${fmtTime(lastEnd)}</strong>${errNote}</span>
          <button id="generate-transcript-btn" class="btn btn-primary btn-small">Resume Transcript</button>
        </div>
      `;
    }
    html += `<div class="segments-container">`;
    ep.transcript_segments.forEach((seg, idx) => {
      const hit = query && seg.text.toLowerCase().includes(query) ? "search-hit" : "";
      const active = idx === state.activeSegIndex ? "active" : "";
      const looped =
        state.loopRange && idx >= state.loopRange.startIdx && idx <= state.loopRange.endIdx
          ? "looped"
          : "";
      html += `
        <div class="seg-row ${active} ${looped} ${hit}" data-idx="${idx}" data-start="${seg.start}">
          <span class="seg-time">${fmtTime(seg.start)}</span>
          <span class="seg-text">${escapeHtml(seg.text)}</span>
          <button class="seg-loop-btn" data-idx="${idx}" title="Repeat this sentence (Shift+click for A-B phrase)">&#x1F501;</button>
        </div>
      `;
    });
    html += `</div>`;
    els.transcriptView.innerHTML = html;

    for (const row of els.transcriptView.querySelectorAll(".seg-row")) {
      row.addEventListener("click", (e) => {
        const idx = Number(row.dataset.idx);
        if (e.shiftKey && state.loopRange) {
          setLoopRange(state.loopRange.startIdx, idx);
          return;
        }
        const start = Number(row.dataset.start);
        cancelGapTimer();
        els.audio.currentTime = start;
        if (state.loopRange) {
          setLoopRange(idx, idx);
        }
        if (els.audio.paused) {
          els.audio.play().catch(() => {});
        }
      });
    }

    for (const btn of els.transcriptView.querySelectorAll(".seg-loop-btn")) {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.idx);
        if (e.shiftKey && state.loopRange) {
          setLoopRange(state.loopRange.startIdx, idx);
          return;
        }
        if (
          state.loopRange &&
          state.loopRange.startIdx === idx &&
          state.loopRange.endIdx === idx
        ) {
          clearLoop();
        } else {
          setLoopRange(idx, idx);
        }
      });
    }
    const genBtn = document.getElementById("generate-transcript-btn");
    if (genBtn) {
      genBtn.addEventListener("click", async () => {
        await api(`/api/episodes/${ep.id}/transcribe`, { method: "POST" });
        ep.transcript_status = "transcribing";
        renderTranscript();
        loadEpisodes();
        startPolling(ep.id);
      });
    }
    return;
  }

  els.copyTranscriptBtn.hidden = true;

  if (isBusy) {
    els.transcriptView.innerHTML = `
      <div class="transcript-prompt">
        <h3>Preparing transcript...</h3>
        <p>You can listen right now. Partial sentences will appear here as soon as transcription begins.</p>
      </div>
    `;
    return;
  }

  const errNote =
    ep.transcript_status === "error" && ep.transcript_error
      ? `<p style="color:#b91c1c;font-size:12.5px;">Previous attempt failed: ${escapeHtml(ep.transcript_error)}</p>`
      : "";

  els.transcriptView.innerHTML = `
    <div class="transcript-prompt">
      <h3>No transcript yet for this episode</h3>
      <p>Generate a local, timestamped transcript so you can read along and click any sentence to jump the audio.</p>
      ${errNote}
      <button id="generate-transcript-btn" class="btn btn-primary">Generate Transcript</button>
    </div>
  `;

  document.getElementById("generate-transcript-btn").addEventListener("click", async () => {
    await api(`/api/episodes/${ep.id}/transcribe`, { method: "POST" });
    ep.transcript_status = "transcribing";
    renderTranscript();
    loadEpisodes();
    startPolling(ep.id);
  });
}

function startPolling(episodeId) {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    if (!state.currentEpisode || state.currentEpisode.id !== episodeId) {
      stopPolling();
      return;
    }
    try {
      const updated = await api(`/api/episodes/${episodeId}`);
      const prev = state.currentEpisode;
      const statusChanged = updated.transcript_status !== prev.transcript_status;
      const segsChanged =
        (updated.transcript_segments?.length || 0) !== (prev.transcript_segments?.length || 0);
      const progressChanged =
        updated.transcript_phase !== prev.transcript_phase ||
        updated.transcript_progress !== prev.transcript_progress ||
        updated.transcript_detail !== prev.transcript_detail;

      if (statusChanged || segsChanged || progressChanged) {
        state.currentEpisode = updated;
        if (statusChanged && updated.transcript_status === "ready") {
          const curTime = els.audio.currentTime || 0;
          const wasPlaying = !els.audio.paused;
          const rate = Number(els.speedSelect.value);
          els.audio.src = `/api/episodes/${episodeId}/audio?s=ready&t=${Date.now()}`;
          els.audio.playbackRate = rate;
          els.audio.addEventListener(
            "loadedmetadata",
            () => {
              if (curTime > 0 && curTime < (els.audio.duration || Infinity)) {
                els.audio.currentTime = curTime;
              }
              if (wasPlaying) els.audio.play().catch(() => {});
              updateScrubberUI();
            },
            { once: true }
          );
        }

        updatePinnedProgress(updated);
        if (statusChanged || segsChanged) {
          const prevScroll = els.transcriptView.scrollTop;
          renderTranscript();
          if (!els.followAudio.checked) {
            els.transcriptView.scrollTop = prevScroll;
          } else if (state.activeSegIndex >= 0) {
            const activeRow = els.transcriptView.querySelector(
              `.seg-row[data-idx="${state.activeSegIndex}"]`
            );
            if (activeRow) activeRow.scrollIntoView({ block: "center" });
          }
          syncTranscriptHighlight();
        }

        if (statusChanged) {
          loadEpisodes();
        }
        if (updated.transcript_status === "ready" || updated.transcript_status === "error") {
          stopPolling();
        }
      }
    } catch {
      // ignore transient errors
    }
  }, 1500);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function updateScrubberUI() {
  const cur = els.audio.currentTime || 0;
  const dur = els.audio.duration || state.currentEpisode?.duration_sec || 0;
  els.timeCurrent.textContent = fmtTime(cur);
  els.timeTotal.textContent = fmtTime(dur);
  if (dur > 0) {
    els.scrubber.max = dur;
    els.scrubber.value = cur;
  }
}

function syncTranscriptHighlight() {
  const ep = state.currentEpisode;
  if (!ep || !ep.transcript_segments?.length) return;
  const t = els.audio.currentTime;
  const segs = ep.transcript_segments;

  let idx = -1;
  for (let i = 0; i < segs.length; i++) {
    if (t >= segs[i].start) {
      idx = i;
    } else {
      break;
    }
  }

  if (idx !== state.activeSegIndex) {
    const prev = els.transcriptView.querySelector(".seg-row.active");
    if (prev) prev.classList.remove("active");
    state.activeSegIndex = idx;
    if (idx >= 0) {
      const next = els.transcriptView.querySelector(`.seg-row[data-idx="${idx}"]`);
      if (next) {
        next.classList.add("active");
        if (els.followAudio.checked && state.activeTab === "transcript") {
          next.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    }
  }
}

function cancelGapTimer() {
  if (state.gapTimer) {
    clearTimeout(state.gapTimer);
    state.gapTimer = null;
  }
}

function updateLoopUI() {
  if (!state.loopRange) {
    els.loopSegBtn.classList.remove("active");
    els.loopRangePill.hidden = true;
    els.loopRangePill.textContent = "";
  } else {
    els.loopSegBtn.classList.add("active");
    els.loopRangePill.hidden = false;
    els.loopRangePill.innerHTML = `${fmtTime(state.loopRange.start)}–${fmtTime(state.loopRange.end)} &times;`;
  }
  for (const row of els.transcriptView.querySelectorAll(".seg-row")) {
    const idx = Number(row.dataset.idx);
    const inLoop =
      state.loopRange && idx >= state.loopRange.startIdx && idx <= state.loopRange.endIdx;
    row.classList.toggle("looped", Boolean(inLoop));
  }
}

function setLoopRange(idxA, idxB) {
  const segs = state.currentEpisode?.transcript_segments;
  if (!segs?.length) return;
  const startIdx = Math.max(0, Math.min(idxA, idxB));
  const endIdx = Math.min(segs.length - 1, Math.max(idxA, idxB));
  const start = segs[startIdx].start;
  const end = segs[endIdx].end;

  cancelGapTimer();
  state.loopRange = { startIdx, endIdx, start, end };
  updateLoopUI();

  if (els.audio.currentTime < start || els.audio.currentTime >= end) {
    els.audio.currentTime = start;
  }
  if (els.audio.paused) {
    els.audio.play().catch(() => {});
  }
}

function clearLoop() {
  cancelGapTimer();
  state.loopRange = null;
  updateLoopUI();
}

function jumpToSegment(idx) {
  const segs = state.currentEpisode?.transcript_segments;
  if (!segs?.length) return;
  const clamped = Math.max(0, Math.min(segs.length - 1, idx));
  cancelGapTimer();
  els.audio.currentTime = segs[clamped].start;
  if (state.loopRange) {
    setLoopRange(clamped, clamped);
  } else if (els.audio.paused) {
    els.audio.play().catch(() => {});
  }
}

function handleLoopPlayback() {
  if (!state.loopRange || state.gapTimer || els.audio.paused) return;
  if (els.audio.currentTime >= state.loopRange.end) {
    const gapSec = Number(els.shadowGapSelect.value || 0);
    if (gapSec > 0) {
      els.audio.pause();
      state.gapTimer = setTimeout(() => {
        state.gapTimer = null;
        if (!state.loopRange) return;
        els.audio.currentTime = state.loopRange.start;
        els.audio.play().catch(() => {});
      }, gapSec * 1000);
    } else {
      els.audio.currentTime = state.loopRange.start;
    }
  }
}

// Audio event listeners
els.playPauseBtn.addEventListener("click", () => {
  if (els.audio.paused) {
    els.audio.play().catch(() => {});
  } else {
    els.audio.pause();
  }
});

function syncPlayButtons() {
  const icon = els.audio.paused ? "&#9654;" : "&#10074;&#10074;";
  els.playPauseBtn.innerHTML = icon;
  for (const btn of els.episodesList.querySelectorAll(".ep-card-play")) {
    const isCurrent =
      state.currentEpisode && Number(btn.dataset.epId) === state.currentEpisode.id;
    btn.innerHTML = isCurrent && !els.audio.paused ? "&#10074;&#10074;" : "&#9654;";
  }
}

els.audio.addEventListener("play", syncPlayButtons);

els.audio.addEventListener("pause", () => {
  syncPlayButtons();
  savePlaybackProgress();
});

els.audio.addEventListener("ended", () => {
  syncPlayButtons();
  savePlaybackProgress();
});

els.audio.addEventListener("emptied", syncPlayButtons);

els.audio.addEventListener("timeupdate", () => {
  handleLoopPlayback();
  updateScrubberUI();
  syncTranscriptHighlight();
});

els.skipBackBtn.addEventListener("click", () => {
  els.audio.currentTime = Math.max(0, (els.audio.currentTime || 0) - 15);
});

els.skipFwdBtn.addEventListener("click", () => {
  els.audio.currentTime = Math.min(
    els.audio.duration || Infinity,
    (els.audio.currentTime || 0) + 30
  );
});

els.scrubber.addEventListener("input", () => {
  els.audio.currentTime = Number(els.scrubber.value);
});

els.speedSelect.addEventListener("change", () => {
  els.audio.playbackRate = Number(els.speedSelect.value);
});

function savePlaybackProgress() {
  if (!state.currentEpisode) return;
  const pos = els.audio.currentTime || 0;
  fetch(`/api/episodes/${state.currentEpisode.id}/progress`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ position: pos }),
  }).catch(() => {});
}

setInterval(() => {
  if (!els.audio.paused) savePlaybackProgress();
}, 10000);

// Tabs
els.tabTranscript.addEventListener("click", () => {
  state.activeTab = "transcript";
  els.tabTranscript.classList.add("active");
  els.tabNotes.classList.remove("active");
  els.transcriptView.hidden = false;
  els.notesView.hidden = true;
  els.transcriptTools.hidden = false;
  updatePinnedProgress(state.currentEpisode);
});

els.tabNotes.addEventListener("click", () => {
  state.activeTab = "notes";
  els.tabNotes.classList.add("active");
  els.tabTranscript.classList.remove("active");
  els.transcriptView.hidden = true;
  els.notesView.hidden = false;
  els.transcriptTools.hidden = true;
  updatePinnedProgress(state.currentEpisode);
});

// Search & filter
let searchDebounce = null;
els.episodeSearch.addEventListener("input", () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(loadEpisodes, 220);
});

els.onlyTranscribed.addEventListener("change", loadEpisodes);
els.transcriptSearch.addEventListener("input", renderTranscript);

els.copyTranscriptBtn.addEventListener("click", async () => {
  if (!state.currentEpisode?.transcript_text) return;
  await navigator.clipboard.writeText(state.currentEpisode.transcript_text);
  const old = els.copyTranscriptBtn.textContent;
  els.copyTranscriptBtn.textContent = "Copied!";
  setTimeout(() => {
    els.copyTranscriptBtn.textContent = old;
  }, 1500);
});

// Refresh show
els.refreshShowBtn.addEventListener("click", async () => {
  if (state.currentShowId === "all") return;
  els.refreshShowBtn.disabled = true;
  try {
    await api(`/api/shows/${state.currentShowId}/refresh`, { method: "POST" });
    await loadShows();
    await loadEpisodes();
  } finally {
    els.refreshShowBtn.disabled = false;
  }
});

// Add show modal
els.addShowBtn.addEventListener("click", () => {
  els.addShowInput.value = "";
  els.addShowAccent.value = "";
  els.addShowError.hidden = true;
  els.addShowModal.showModal();
});

els.cancelAddShow.addEventListener("click", () => els.addShowModal.close());

els.addShowForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.addShowError.hidden = true;
  els.submitAddShow.disabled = true;
  els.submitAddShow.textContent = "Adding...";
  try {
    const show = await api("/api/shows/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: els.addShowInput.value,
        accent: els.addShowAccent.value,
      }),
    });
    els.addShowModal.close();
    await loadShows();
    state.currentShowId = String(show.id);
    els.currentShowTitle.textContent = show.title;
    els.refreshShowBtn.hidden = false;
    renderShows();
    await loadEpisodes();
  } catch (err) {
    els.addShowError.textContent = err.message;
    els.addShowError.hidden = false;
  } finally {
    els.submitAddShow.disabled = false;
    els.submitAddShow.textContent = "Add Show";
  }
});

// Proxy settings modal
els.proxySettingsBtn.addEventListener("click", async () => {
  els.proxyStatusMsg.hidden = true;
  const info = await api("/api/settings/proxy");
  els.proxyUrlInput.value = info.proxy_url || "";
  els.proxyStatusMsg.textContent = info.overridden_in_db
    ? "Source: Saved in app settings"
    : "Source: Environment variable";
  els.proxyStatusMsg.hidden = false;
  els.proxyModal.showModal();
});

els.cancelProxyBtn.addEventListener("click", () => els.proxyModal.close());

els.resetProxyBtn.addEventListener("click", async () => {
  const info = await api("/api/settings/proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reset_to_env: true }),
  });
  els.proxyUrlInput.value = info.proxy_url || "";
  els.proxyStatusMsg.textContent = "Reset to environment default.";
  els.proxyStatusMsg.hidden = false;
});

els.proxyForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.saveProxyBtn.disabled = true;
  try {
    await api("/api/settings/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proxy_url: els.proxyUrlInput.value.trim(), reset_to_env: false }),
    });
    els.proxyModal.close();
  } finally {
    els.saveProxyBtn.disabled = false;
  }
});

// Shadowing controls
els.prevSegBtn.addEventListener("click", () => {
  const cur = state.activeSegIndex >= 0 ? state.activeSegIndex : 0;
  jumpToSegment(cur - 1);
});

els.nextSegBtn.addEventListener("click", () => {
  const cur = state.activeSegIndex >= 0 ? state.activeSegIndex : -1;
  jumpToSegment(cur + 1);
});

els.loopSegBtn.addEventListener("click", () => {
  if (state.loopRange) {
    clearLoop();
  } else {
    const idx = state.activeSegIndex >= 0 ? state.activeSegIndex : 0;
    setLoopRange(idx, idx);
  }
});

els.loopRangePill.addEventListener("click", clearLoop);

// Keyboard shortcuts: Space play/pause, R toggle loop, [ / ] prev/next sentence
document.addEventListener("keydown", (e) => {
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
  if (!state.currentEpisode) return;

  if (e.code === "Space") {
    e.preventDefault();
    els.playPauseBtn.click();
  } else if (e.key === "r" || e.key === "R") {
    e.preventDefault();
    els.loopSegBtn.click();
  } else if (e.key === "[") {
    e.preventDefault();
    els.prevSegBtn.click();
  } else if (e.key === "]") {
    e.preventDefault();
    els.nextSegBtn.click();
  }
});

// Boot
(async function init() {
  await loadShows();
  await loadEpisodes();
})();

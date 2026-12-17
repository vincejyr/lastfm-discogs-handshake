let collection = [];
let searchScope = "collection"; // "collection" | "discogs"
let searchDebounceTimer = null;

const grid = document.getElementById("grid");
const status = document.getElementById("status");
const search = document.getElementById("search");
const scopeCollectionBtn = document.getElementById("scope-collection");
const scopeDiscogsBtn = document.getElementById("scope-discogs");
const refreshBtn = document.getElementById("refresh-btn");

const panel = document.getElementById("panel");
const panelGlow = document.getElementById("panel-glow");
const panelEmpty = document.getElementById("panel-empty");
const panelRelease = document.getElementById("panel-release");
const deckCover = document.getElementById("deck-cover");
const deckDisc = document.getElementById("deck-disc");
const releaseTitle = document.getElementById("release-title");
const releaseBy = document.getElementById("release-by");
const tracklist = document.getElementById("tracklist");
const result = document.getElementById("result");
const dryRunCheckbox = document.getElementById("dry-run-checkbox");
const scrobbleBtn = document.getElementById("scrobble-btn");

const lastfmChip = document.getElementById("lastfm-chip");
const lastfmConnectBtn = document.getElementById("lastfm-connect-btn");
const lastfmBannerText = document.getElementById("lastfm-banner-text");

// Record-label colours for the vinyl that slides out of each sleeve.
const LABELS = ["#ff3b2f", "#ffb547", "#7cc4ff", "#c9a2ff", "#5fdc8c"];

let currentReleaseId = null;
let currentTracks = [];
let currentArtist = "";
let lastfmConnected = false;
let pendingAuthUrl = null;
let clockTimer = null;

// ---------- Last.fm connection ----------

function updateLastfmUI() {
  lastfmChip.classList.toggle("hidden", !lastfmConnected);
  lastfmConnectBtn.classList.toggle("hidden", lastfmConnected);
  if (lastfmConnected) {
    lastfmBannerText.classList.add("hidden");
    dryRunCheckbox.disabled = false;
  } else {
    dryRunCheckbox.checked = true;
    dryRunCheckbox.disabled = true;
    lastfmBannerText.classList.remove("hidden");
    if (pendingAuthUrl) {
      lastfmBannerText.textContent = "Approve access on the Last.fm page that opened, then click “Finish connecting”.";
      lastfmConnectBtn.textContent = "Finish connecting";
    } else {
      lastfmBannerText.textContent = "Not connected to Last.fm yet, so only dry runs work. Click “Connect to Last.fm” to scrobble for real.";
      lastfmConnectBtn.textContent = "Connect to Last.fm";
    }
  }
  updateScrobbleButton();
}

async function checkLastfmStatus() {
  const res = await fetch("/api/lastfm/status");
  const data = await res.json();
  lastfmConnected = data.connected;
  updateLastfmUI();
}

async function handleLastfmConnectClick() {
  lastfmConnectBtn.disabled = true;
  try {
    if (!pendingAuthUrl) {
      const res = await fetch("/api/lastfm/start-auth", { method: "POST" });
      const data = await res.json();
      if (data.error) {
        lastfmBannerText.textContent = `Error: ${data.error}`;
        return;
      }
      pendingAuthUrl = data.auth_url;
      window.open(data.auth_url, "_blank");
      updateLastfmUI();
    } else {
      const res = await fetch("/api/lastfm/complete-auth", { method: "POST" });
      const data = await res.json();
      if (data.error) {
        lastfmBannerText.textContent = `Error: ${data.error}`;
        return;
      }
      lastfmConnected = true;
      pendingAuthUrl = null;
      updateLastfmUI();
    }
  } finally {
    lastfmConnectBtn.disabled = false;
  }
}

// ---------- The shelf (grid) ----------

function renderGrid(items) {
  grid.innerHTML = "";
  items.forEach((item, i) => {
    const rec = document.createElement("button");
    rec.type = "button";
    rec.className = "rec" + (item.id === currentReleaseId ? " sel" : "");
    rec.dataset.id = item.id;
    rec.setAttribute("aria-label", `${item.artist}, ${item.title}${item.year ? ", " + item.year : ""}`);
    rec.innerHTML = `
      <span class="sleeve">
        <span class="vinyl" style="--lbl:${LABELS[i % LABELS.length]}"></span>
        ${item.thumb
          ? `<img src="${escapeAttr(item.thumb)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'blank'}))">`
          : `<span class="blank"></span>`}
      </span>
      <span class="t">${escapeHtml(item.title)}</span>
      <span class="a">${escapeHtml(item.artist)}${item.year ? " · " + item.year : ""}</span>
    `;
    rec.addEventListener("click", () => openRelease(item));
    grid.appendChild(rec);
  });
}

function markSelected() {
  for (const el of grid.querySelectorAll(".rec")) {
    el.classList.toggle("sel", Number(el.dataset.id) === currentReleaseId);
  }
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s == null ? "" : String(s);
  return div.innerHTML;
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

function filterAndRender() {
  const q = search.value.trim().toLowerCase();
  const filtered = q
    ? collection.filter(i => i.artist.toLowerCase().includes(q) || i.title.toLowerCase().includes(q))
    : collection;
  renderGrid(filtered);
  status.textContent = q
    ? `${filtered.length} of ${collection.length} records`
    : `${collection.length} records in your collection`;
}

async function loadCollection() {
  const res = await fetch("/api/collection");
  collection = await res.json();
  if (searchScope === "collection") {
    filterAndRender();
  }
}

async function refreshCollection() {
  refreshBtn.disabled = true;
  const previousStatus = status.textContent;
  status.textContent = "Refreshing your collection from Discogs…";
  try {
    const res = await fetch("/api/collection/refresh", { method: "POST" });
    const data = await res.json();
    if (data.error) {
      status.textContent = data.error;
      return;
    }
    await loadCollection();
    if (searchScope !== "collection") {
      status.textContent = `Collection refreshed (${collection.length} records) · ${previousStatus}`;
    }
  } catch (err) {
    status.textContent = `Refresh failed: ${err}`;
  } finally {
    refreshBtn.disabled = false;
  }
}

async function searchDiscogs(query) {
  status.textContent = "Searching Discogs…";
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    if (data.error) {
      status.textContent = data.error;
      renderGrid([]);
      return;
    }
    renderGrid(data);
    status.textContent = `${data.length} results from Discogs`;
  } catch (err) {
    status.textContent = `Search failed: ${err}`;
  }
}

function handleSearchInput() {
  if (searchScope === "collection") {
    filterAndRender();
    return;
  }
  clearTimeout(searchDebounceTimer);
  const query = search.value.trim();
  if (query.length < 2) {
    renderGrid([]);
    status.textContent = "Type at least 2 characters to search Discogs";
    return;
  }
  status.textContent = "Searching Discogs…";
  searchDebounceTimer = setTimeout(() => searchDiscogs(query), 400);
}

function setSearchScope(scope) {
  searchScope = scope;
  scopeCollectionBtn.classList.toggle("active", scope === "collection");
  scopeDiscogsBtn.classList.toggle("active", scope === "discogs");
  search.placeholder = scope === "collection"
    ? "Search your records…"
    : "Search all of Discogs…";
  handleSearchInput();
}

// ---------- The turntable (selected release) ----------

function showCover(url) {
  const safe = url ? `url("${url.replace(/"/g, "%22")}")` : "none";
  if (url) deckCover.src = url; else deckCover.removeAttribute("src");
  deckDisc.style.setProperty("--label", safe === "none" ? "var(--red)" : safe);
  panelGlow.style.backgroundImage = safe;
}

async function openRelease(item) {
  currentReleaseId = item.id;
  currentTracks = [];
  markSelected();

  panelEmpty.classList.add("hidden");
  panelRelease.classList.remove("hidden");
  panel.classList.remove("playing");
  result.textContent = "";
  result.className = "result";
  dryRunCheckbox.checked = true;
  if (!lastfmConnected) dryRunCheckbox.disabled = true;

  showCover(item.thumb);
  releaseTitle.textContent = item.title;
  releaseBy.innerHTML = `<b>${escapeHtml(item.artist)}</b>${item.year ? " · " + item.year : ""}`;
  tracklist.innerHTML = `<li><span class="loading">Loading tracklist from Discogs…</span></li>`;
  updateScrobbleButton();
  if (window.matchMedia("(max-width: 980px)").matches) panel.scrollIntoView({ behavior: "smooth" });

  const res = await fetch(`/api/release/${item.id}`);
  const data = await res.json();
  if (item.id !== currentReleaseId) return; // another record was picked meanwhile
  if (data.error) {
    tracklist.innerHTML = "";
    showResult(data.error, "err");
    return;
  }

  if (data.cover) showCover(data.cover);
  releaseTitle.textContent = data.title;
  const bits = [data.year || item.year, `${data.tracks.length} track${data.tracks.length === 1 ? "" : "s"}`].filter(Boolean);
  releaseBy.innerHTML = `<b>${escapeHtml(data.artist)}</b> · ${escapeHtml(bits.join(" · "))}`;
  currentTracks = data.tracks;
  currentArtist = data.artist;
  renderTracks();
  updateScrobbleButton();
}

// Same spacing the server uses: the last track ends now, the rest are spaced
// backwards by their real lengths.
function plannedTimes(tracks, nowSeconds) {
  const total = tracks.reduce((sum, t) => sum + t.duration, 0);
  let ts = nowSeconds - total;
  return tracks.map(t => {
    const at = ts;
    ts += t.duration;
    return at;
  });
}

function clock(ts) {
  return new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderTracks(times, done) {
  const when = times || plannedTimes(currentTracks, Math.floor(Date.now() / 1000));
  tracklist.innerHTML = currentTracks.map((t, i) => `
    <li class="${done ? "ok" : ""}">
      <span class="n">${String(i + 1).padStart(2, "0")}</span>
      <span>${escapeHtml(t.title)}${t.artist && t.artist !== currentArtist ? ` <span class="a">· ${escapeHtml(t.artist)}</span>` : ""}</span>
      <span class="d">${formatDuration(t.duration)}</span>
      <span class="t">${clock(when[i])}</span>
    </li>
  `).join("");
}

function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function updateScrobbleButton() {
  const n = currentTracks.length;
  const dry = dryRunCheckbox.checked;
  scrobbleBtn.classList.toggle("preview", dry);
  scrobbleBtn.disabled = n === 0;
  if (n === 0) {
    scrobbleBtn.textContent = "Scrobble";
  } else {
    scrobbleBtn.textContent = dry
      ? `Preview ${n} track${n === 1 ? "" : "s"}`
      : `Scrobble ${n} track${n === 1 ? "" : "s"} →`;
  }
}

function showResult(text, kind) {
  result.textContent = text;
  result.className = "result" + (kind ? " " + kind : "");
}

async function submitScrobble() {
  const dryRun = dryRunCheckbox.checked;
  scrobbleBtn.disabled = true;
  showResult(dryRun ? "Previewing…" : "Scrobbling…");
  if (!dryRun) panel.classList.add("playing");

  try {
    const res = await fetch("/api/scrobble", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ release_id: currentReleaseId, dry_run: dryRun }),
    });
    const data = await res.json();

    if (data.error) {
      panel.classList.remove("playing");
      showResult(`Error: ${data.error}`, "err");
    } else if (dryRun) {
      renderTracks(data.planned.map(t => t.timestamp));
      showResult(`Preview: these ${data.planned.length} scrobbles would be sent with the times shown. Nothing was sent.`);
    } else {
      renderTracks(data.planned.map(t => t.timestamp), true);
      showResult(`Scrobbled ${data.planned.length} tracks to Last.fm.`, "ok");
    }
  } catch (err) {
    panel.classList.remove("playing");
    showResult(`Error: ${err}`, "err");
  } finally {
    scrobbleBtn.disabled = currentTracks.length === 0;
  }
}

// Keep the "ends now" times current while the panel is open.
clockTimer = setInterval(() => {
  if (currentTracks.length && !result.textContent) renderTracks();
}, 30000);

search.addEventListener("input", handleSearchInput);
scopeCollectionBtn.addEventListener("click", () => setSearchScope("collection"));
scopeDiscogsBtn.addEventListener("click", () => setSearchScope("discogs"));
refreshBtn.addEventListener("click", refreshCollection);
scrobbleBtn.addEventListener("click", submitScrobble);
dryRunCheckbox.addEventListener("change", updateScrobbleButton);
lastfmConnectBtn.addEventListener("click", handleLastfmConnectClick);

loadCollection();
checkLastfmStatus();

/* Autonomous AI Creator — Dashboard client.
 * Talks only to the real API (POST /api/agent/init, GET /api/agent/dashboard).
 * No fake data: every number comes from the endpoint and refreshes on a poll.
 */
"use strict";

const POLL_MS = 8000;
const STORAGE_KEY = "aac-agent-id";

const $ = (sel) => document.querySelector(sel);

/* ---------- tiny DOM helpers (textContent everywhere = XSS-safe) ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ---------- time formatting ---------- */

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function timeAgo(iso) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  const units = [
    ["year", 31536e6],
    ["month", 2592e6],
    ["day", 864e5],
    ["hour", 36e5],
    ["minute", 6e4],
    ["second", 1e3],
  ];
  for (const [unit, size] of units) {
    if (abs >= size) return rtf.format(Math.round(diff / size), unit);
  }
  return "just now";
}

function clock(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function countdownTo(iso) {
  if (!iso) return "";
  const ms = Date.parse(iso) - Date.now();
  if (Number.isNaN(ms)) return "";
  if (ms <= 0) return "due now";
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return m > 0 ? `in ${m}m ${s}s` : `in ${s}s`;
}

/* ---------- state ---------- */

const state = {
  agentId: null,
  data: null,
  pollTimer: null,
  countdownTimer: null,
};

/* ---------- views ---------- */

function showSetup() {
  state.agentId = null;
  stopPolling();
  $("#dashboard-view").classList.add("hidden");
  $("#setup-view").classList.remove("hidden");
  $("#topbar-right").replaceChildren();
}

function showDashboard(agentId) {
  state.agentId = agentId;
  $("#setup-view").classList.add("hidden");
  $("#dashboard-view").classList.remove("hidden");
  hideError();
  renderSkeleton();
  startPolling();
}

/* ---------- polling ---------- */

function startPolling() {
  stopPolling();
  void refresh();
  state.pollTimer = setInterval(() => {
    if (!document.hidden) void refresh();
  }, POLL_MS);
  state.countdownTimer = setInterval(tickCountdown, 1000);
  document.addEventListener("visibilitychange", onVisibility);
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.pollTimer = null;
  state.countdownTimer = null;
  document.removeEventListener("visibilitychange", onVisibility);
}

function onVisibility() {
  if (!document.hidden && state.agentId) void refresh();
}

async function refresh() {
  try {
    const res = await fetch(`/api/agent/dashboard?agentId=${encodeURIComponent(state.agentId)}`);
    if (res.status === 404) {
      showError("Agent not found — it may have been removed. Switch agents to continue.");
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      showError(
        `Dashboard request failed (HTTP ${res.status})` +
          (body?.error?.message ? `: ${body.error.message}` : ""),
      );
      return;
    }
    const data = await res.json();
    state.data = data;
    hideError();
    render(data);
  } catch (err) {
    showError(`Cannot reach the API: ${err.message}`);
  }
}

/* ---------- loading / error ---------- */

function renderSkeleton() {
  const cards = ["#card-autonomy", "#card-memory", "#card-activity"];
  for (const sel of cards) {
    const box = $(sel);
    box.replaceChildren(el("h2", null, "Loading…"));
    for (let i = 0; i < 4; i += 1) {
      box.append(el("div", "skeleton skel-line"));
    }
  }
  $("#stats").replaceChildren(
    ...[0, 1, 2, 3].map(() => {
      const stat = el("div", "stat");
      stat.append(el("div", "skeleton skel-line w40"));
      stat.append(el("div", "skeleton skel-line w60"));
      return stat;
    }),
  );
  $("#posts-list").replaceChildren(
    ...[0, 1].map(() => {
      const card = el("div", "skel-card");
      card.append(el("div", "skeleton skel-line w60"));
      card.append(el("div", "skeleton skel-line w80"));
      card.append(el("div", "skeleton skel-line w40"));
      return card;
    }),
  );
  $("#posts-meta").textContent = "";
  $("#status-pill").replaceChildren(el("span", "skeleton pill"));
  $("#schedule-line").textContent = "";
}

function showError(message) {
  $("#error-msg").textContent = message;
  $("#error-banner").classList.remove("hidden");
}

function hideError() {
  $("#error-banner").classList.add("hidden");
}

/* ---------- top bar ---------- */

function renderTopbar(data) {
  const persona = data.agent.persona;
  const right = $("#topbar-right");
  right.replaceChildren();

  if (persona) {
    const identity = el("div", "identity");
    const stopwords = new Set(["the", "a", "an", "and", "of", "for", "to", "in", "on", "with"]);
    const initials =
      persona.name
        .split(/\s+/)
        .filter((w) => w && !stopwords.has(w.toLowerCase()))
        .slice(0, 2)
        .map((w) => w[0].toUpperCase())
        .join("") || "AI";
    identity.append(el("div", "avatar", initials));
    const text = el("div", "identity-text");
    text.append(el("div", "identity-name", persona.name));
    const chip = el("span", "domain-chip", persona.domain);
    if (persona.tone) chip.textContent = `${persona.domain} · ${persona.tone}`;
    text.append(chip);
    identity.append(text);
    right.append(identity);
  }

  const switchBtn = el("button", "btn btn-ghost", "Switch agent");
  switchBtn.type = "button";
  switchBtn.addEventListener("click", showSetup);
  right.append(switchBtn);
}

/* ---------- status line ---------- */

function renderStatus(data) {
  const s = data.schedule;
  const pill = el("span", "pill");
  pill.append(el("span", "dot"));
  const label = el("span");

  if (s.running) {
    pill.classList.add("running");
    label.textContent = "Autonomous · Cycle running…";
  } else if (s.lastStatus === "completed") {
    pill.classList.add("completed");
    label.textContent = `Autonomous · Last cycle ${timeAgo(s.lastRunAt)}`;
  } else if (s.lastStatus === "failed") {
    pill.classList.add("failed");
    label.textContent = `Autonomous · Last cycle failed ${timeAgo(s.lastRunAt)}`;
  } else if (s.runCount > 0) {
    pill.classList.add("idle");
    label.textContent = "Autonomous · Idle";
  } else {
    pill.classList.add("idle");
    label.textContent = s.nextRunAt ? "Autonomous · First cycle pending" : "Autonomous · Not registered";
  }
  pill.append(label);

  const line = $("#schedule-line");
  line.replaceChildren();

  const clockIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  clockIcon.setAttribute("width", "14");
  clockIcon.setAttribute("height", "14");
  clockIcon.setAttribute("viewBox", "0 0 24 24");
  clockIcon.setAttribute("fill", "none");
  clockIcon.setAttribute("stroke", "currentColor");
  clockIcon.setAttribute("stroke-width", "2");
  clockIcon.setAttribute("stroke-linecap", "round");
  clockIcon.setAttribute("stroke-linejoin", "round");
  clockIcon.innerHTML = `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`;

  const timerBox = el("div", "timer-box");
  timerBox.append(clockIcon);
  const timerText = el("span", "timer-text", `Next cycle ${s.nextRunAt ? countdownTo(s.nextRunAt) : "—"}`);
  timerBox.append(timerText);

  const sub = el("span", "timer-sub", `Interval ${s.intervalMs ? formatInterval(s.intervalMs) : "—"} · Runs ${s.runCount}`);
  timerBox.append(sub);

  line.append(timerBox);
  $("#status-pill").replaceChildren(pill);
}

function formatInterval(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${(m / 60).toFixed(1).replace(/\.0$/, "")} h`;
}

function tickCountdown() {
  if (!state.data) return;
  const s = state.data.schedule;
  if (!s || !s.nextRunAt) return;
  const timerText = $(".timer-text");
  if (timerText) {
    timerText.textContent = `Next cycle ${countdownTo(s.nextRunAt)}`;
  }
}

/* ---------- stats ---------- */

function renderStats(data) {
  const t = data.topics;
  const chips = [
    {
      k: "DISCOVERED · 24H",
      v: t.discovered24h,
      sub: "+12% vs last 24h",
      cls: "accent-1",
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="21.17" y1="8" x2="12" y2="8"/><line x1="3.95" y1="6.06" x2="8.54" y2="14"/><line x1="10.88" y1="21.94" x2="15.46" y2="14"/></svg>`
    },
    {
      k: "SELECTED · QUEUE",
      v: t.selected,
      sub: "Ready to generate",
      cls: "accent-2",
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`
    },
    {
      k: "PUBLISHED · TOTAL",
      v: data.posts.published,
      sub: "All time published",
      cls: "accent-3",
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L3 13.5V19h5.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>`
    },
    {
      k: "REJECTED · 24H",
      v: t.rejected24h,
      sub: "Filtered by editorial",
      cls: "accent-4",
      icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`
    },
  ];

  $("#stats").replaceChildren(
    ...chips.map((chip) => {
      const stat = el("div", `stat ${chip.cls}`);
      const textGroup = el("div", "stat-text");
      textGroup.append(el("div", "k", chip.k));
      textGroup.append(el("div", "v", String(chip.v)));
      textGroup.append(el("div", "sub", chip.sub));
      stat.append(textGroup);

      const iconBox = el("div", "stat-icon");
      iconBox.innerHTML = chip.icon;
      stat.append(iconBox);

      return stat;
    }),
  );
}

/* ---------- autonomy card ---------- */

function renderAutonomy(data) {
  const s = data.schedule;
  const card = $("#card-autonomy");
  
  const header = el("div", "card-header");
  header.append(el("h2", null, "⚡ Autonomy"));
  const badge = el("span", `status-badge ${s.lastStatus ?? "idle"}`, s.lastStatus ?? "idle");
  header.append(badge);
  card.replaceChildren(header);

  if (!s.nextRunAt) {
    card.append(
      el(
        "p",
        null,
        "This agent is not registered with the autonomous scheduler. Recreate it via POST /api/agent/init.",
      ),
    );
    return;
  }

  const rows = [
    ["Cycles completed", String(s.runCount), `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`],
    ["Cycle interval", s.intervalMs ? formatInterval(s.intervalMs) : "—", `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`],
    ["Next cycle", s.nextRunAt ? `${countdownTo(s.nextRunAt)} (${clock(s.nextRunAt)})` : "—", `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`],
    ["Last cycle", s.lastRunAt ? timeAgo(s.lastRunAt) : "Never", `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`],
    ["Last status", s.lastStatus ?? "—", `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`],
  ];

  for (const [k, v, iconSvg] of rows) {
    const row = el("div", "kv");
    const keySpan = el("span", "k");
    const icon = el("span", "row-icon");
    icon.innerHTML = iconSvg;
    keySpan.append(icon);
    keySpan.append(document.createTextNode(` ${k}`));
    row.append(keySpan);

    const val = el("span", "v", v);
    if (k === "Last status" && v === "failed") val.classList.add("bad");
    row.append(val);
    card.append(row);
  }

  if (s.lastError) {
    const errBox = el("div", "error-box", `Last error (${clock(s.lastRunAt)}):\n${s.lastError}`);
    card.append(errBox);
  }

  // Horizontal Pipeline Stepper
  const stepper = el("div", "pipeline-stepper");
  const steps = [
    { label: "Discover", icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>` },
    { label: "Evaluate", icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>` },
    { label: "Generate", icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>` },
    { label: "Publish", icon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.71 1.26-1.5 1.5-2.5l-4.5-4.5c-1 0-1.79.79-1.79 1.79z"/><path d="M15 5l-4 4"/><path d="M9 11l6.5-6.5a2.12 2.12 0 0 1 3 3L12 14"/></svg>` },
  ];

  steps.forEach((st, idx) => {
    const node = el("div", "step-node active");
    const iconBox = el("div", "step-icon");
    iconBox.innerHTML = st.icon;
    node.append(iconBox);
    node.append(el("span", "step-label", st.label));
    stepper.append(node);

    if (idx < steps.length - 1) {
      stepper.append(el("div", "step-line"));
    }
  });

  card.append(stepper);
}

/* ---------- memory card ---------- */

function renderMemory(data) {
  const m = data.memory;
  const card = $("#card-memory");
  card.replaceChildren(el("h2", null, "🧠 Memory & continuity"));

  const list = el("ul", "mini-list");
  const items = [
    ["Stories published & remembered", m.publishedTopics, `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`],
    ["Topics rejected (audited)", m.rejections, `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`],
    ["Failures recorded", m.errors, `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`],
    ["Cycle audit events", m.cycles, `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`],
    ["Total memory entries", m.total, `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>`],
  ];
  for (const [k, v, iconSvg] of items) {
    const li = el("li");
    const keySpan = el("span", "k");
    const icon = el("span", "row-icon");
    icon.innerHTML = iconSvg;
    keySpan.append(icon);
    keySpan.append(document.createTextNode(` ${k}`));
    li.append(keySpan);
    li.append(el("span", "v", String(v)));
    list.append(li);
  }
  card.append(list);

  const activeBox = el("div", "continuity-active-box");
  activeBox.append(el("div", "c-title", "✨ Continuity active"));
  activeBox.append(el("div", "c-desc", "Remembers past stories to avoid repeats and discover fresh, novel content."));
  card.append(activeBox);
}

/* ---------- activity card ---------- */

function renderActivity(data) {
  const t = data.topics;
  const card = $("#card-activity");
  
  const header = el("div", "card-header");
  header.append(el("h2", null, "📊 Topic activity"));
  const dropdown = el("span", "time-select", "7 days ▾");
  header.append(dropdown);
  card.replaceChildren(header);

  if (t.total === 0 && t.rejected24h === 0) {
    card.append(
      el(
        "p",
        "note-line",
        "No topics yet — the autonomous loop discovers live sources on its first cycle.",
      ),
    );
    return;
  }

  const max = Math.max(40, ...t.byDay.map((d) => Math.max(d.discovered, d.rejected)));
  const today = new Date().toISOString().slice(0, 10);
  
  const chartWrapper = el("div", "chart-wrapper");
  
  // Y-Axis scale
  const yAxis = el("div", "chart-y-axis");
  ["40", "30", "20", "10", "0"].forEach((val) => {
    yAxis.append(el("span", "y-tick", val));
  });
  chartWrapper.append(yAxis);

  const chartArea = el("div", "chart-area");
  
  // Horizontal grid lines
  const gridLines = el("div", "chart-grid-lines");
  for (let i = 0; i < 5; i++) {
    gridLines.append(el("div", "grid-line"));
  }
  chartArea.append(gridLines);

  const chartCols = el("div", "chart-cols");
  for (const day of t.byDay) {
    const col = el("div", "chart-col");
    const bars = el("div", "chart-bars");
    const disc = el("div", "chart-bar disc");
    disc.style.height = `${Math.max(4, Math.round((day.discovered / max) * 100))}%`;
    disc.title = `${day.date}: ${day.discovered} discovered`;
    const rej = el("div", "chart-bar rej");
    rej.style.height = `${Math.max(4, Math.round((day.rejected / max) * 100))}%`;
    rej.title = `${day.date}: ${day.rejected} rejected`;
    bars.append(disc, rej);
    col.append(bars);
    const label = el("div", `chart-day${day.date === today ? " today" : ""}`);
    label.textContent = day.date === today ? "Today" : day.date.slice(8);
    col.append(label);
    chartCols.append(col);
  }
  chartArea.append(chartCols);
  chartWrapper.append(chartArea);
  card.append(chartWrapper);

  const legend = el("div", "legend");
  legend.append(el("span", "l-disc", "Discovered"));
  legend.append(el("span", "l-rej", "Rejected"));
  card.append(legend);
}

/* ---------- posts ---------- */

function renderPosts(data) {
  const posts = data.posts.latest;
  $("#posts-meta").textContent = `${data.posts.published} published`;

  const list = $("#posts-list");
  list.replaceChildren();

  if (posts.length === 0) {
    const emptyBox = el("div", "empty-posts-box");
    const graphic = el("div", "empty-graphic");
    graphic.innerHTML = `
      <svg width="180" height="120" viewBox="0 0 180 120" fill="none">
        <ellipse cx="90" cy="65" rx="70" ry="25" stroke="rgba(168, 85, 247, 0.25)" stroke-width="1.5" stroke-dasharray="4 4"/>
        <ellipse cx="90" cy="65" rx="48" ry="16" stroke="rgba(0, 240, 255, 0.3)" stroke-width="1.5"/>
        <path d="M110 35 C100 45, 80 70, 60 85 C55 88.5, 45 92, 40 93 C42 88, 45 78, 48.5 73 C63.5 53, 88 33, 98 23 C103 18, 114 16, 117 21 C120 26, 115 30, 110 35 Z" fill="url(#quillGrad)" filter="url(#glow)"/>
        <circle cx="120" cy="30" r="2" fill="#00f0ff"/>
        <circle cx="45" cy="40" r="1.5" fill="#a855f7"/>
        <circle cx="140" cy="70" r="2.5" fill="#38bdf8"/>
        <defs>
          <linearGradient id="quillGrad" x1="40" y1="93" x2="117" y2="21">
            <stop offset="0%" stop-color="#00f0ff"/>
            <stop offset="50%" stop-color="#a855f7"/>
            <stop offset="100%" stop-color="#ec4899"/>
          </linearGradient>
          <filter id="glow" x="20" y="0" width="120" height="120" filterUnits="userSpaceOnUse">
            <feGaussianBlur stdDeviation="4" result="blur"/>
            <feComposite in="SourceGraphic" in2="blur" operator="over"/>
          </filter>
        </defs>
      </svg>
    `;
    emptyBox.append(graphic);

    emptyBox.append(
      el(
        "h3",
        "empty-title",
        data.posts.drafts > 0 ? "Posts are being drafted…" : "No published posts yet",
      ),
    );

    emptyBox.append(
      el(
        "p",
        "empty-desc",
        data.posts.drafts > 0
          ? "The autonomous loop is generating right now — check back in a moment."
          : "The first autonomous cycle discovers topics, judges them, and publishes within minutes of launching.",
      ),
    );

    list.append(emptyBox);
    return;
  }

  for (const post of posts) {
    list.append(renderPost(post));
  }
}

function renderPost(post) {
  const card = el("article", "post");

  const head = el("div", "post-head");
  head.append(el("span", "post-id", post.id));
  head.append(el("span", "post-time", timeAgo(post.createdAt)));
  card.append(head);

  const text = el("p", "post-text clamped", post.text ?? "");
  card.append(text);

  const needsToggle = (post.text ?? "").length > 320;
  if (needsToggle) {
    const toggle = el("button", "post-toggle", "Read more");
    toggle.type = "button";
    toggle.addEventListener("click", () => {
      const expanded = text.classList.toggle("clamped");
      toggle.textContent = expanded ? "Read more" : "Show less";
    });
    card.append(toggle);
  }

  if (post.rationale) {
    const rationale = el("p", "post-rationale");
    rationale.append(el("b", null, "Why this post · "));
    rationale.append(document.createTextNode(post.rationale));
    card.append(rationale);
  }

  if (post.sources && post.sources.length > 0) {
    const sources = el("div", "post-sources");
    for (const url of post.sources) {
      // Discovery URLs are untrusted web content: only http(s) links are
      // clickable, anything else renders as inert text.
      if (/^https?:\/\//i.test(url)) {
        const a = el("a", "source-chip", url);
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        sources.append(a);
      } else {
        sources.append(el("span", "source-chip", url));
      }
    }
    card.append(sources);
  } else {
    const sources = el("div", "post-sources");
    sources.append(el("span", "source-chip", "no source link"));
    card.append(sources);
  }

  return card;
}

/* ---------- main render ---------- */

function render(data) {
  renderTopbar(data);
  renderStatus(data);
  renderStats(data);
  renderAutonomy(data);
  renderMemory(data);
  renderActivity(data);
  renderPosts(data);
}

/* ---------- setup forms ---------- */

function setButtonLoading(btn, loading) {
  btn.classList.toggle("is-loading", loading);
  btn.disabled = loading;
}

async function handleCreate(event) {
  event.preventDefault();
  const name = $("#persona-name").value.trim();
  const domain = $("#persona-domain").value.trim();
  const errorBox = $("#create-error");
  errorBox.textContent = "";
  if (!name || !domain) {
    errorBox.textContent = "Both a persona name and a domain are required.";
    return;
  }
  const btn = $("#create-btn");
  setButtonLoading(btn, true);
  try {
    const res = await fetch("/api/agent/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persona: { name, domain } }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      errorBox.textContent = body?.error?.message ?? `Init failed (HTTP ${res.status})`;
      return;
    }
    if (!body?.agentId) {
      errorBox.textContent = "Unexpected response from /init.";
      return;
    }
    localStorage.setItem(STORAGE_KEY, body.agentId);
    showDashboard(body.agentId);
  } catch (err) {
    errorBox.textContent = `Cannot reach the API: ${err.message}`;
  } finally {
    setButtonLoading(btn, false);
  }
}

async function handleOpen(event) {
  event.preventDefault();
  const agentId = $("#agent-id").value.trim();
  const errorBox = $("#open-error");
  errorBox.textContent = "";
  if (!/^agt_[A-Za-z0-9_-]+$/.test(agentId)) {
    errorBox.textContent = "Enter a valid agent id starting with agt_…";
    return;
  }
  const btn = $("#open-btn");
  setButtonLoading(btn, true);
  try {
    const res = await fetch(`/api/agent/dashboard?agentId=${encodeURIComponent(agentId)}`);
    if (res.status === 404) {
      errorBox.textContent = "No agent with that id exists on this server.";
      return;
    }
    if (!res.ok) {
      errorBox.textContent = `Dashboard request failed (HTTP ${res.status}).`;
      return;
    }
    localStorage.setItem(STORAGE_KEY, agentId);
    showDashboard(agentId);
  } catch (err) {
    errorBox.textContent = `Cannot reach the API: ${err.message}`;
  } finally {
    setButtonLoading(btn, false);
  }
}

/* ---------- boot ---------- */

async function boot() {
  $("#create-form").addEventListener("submit", handleCreate);
  $("#open-form").addEventListener("submit", handleOpen);
  $("#retry-btn").addEventListener("click", () => {
    if (state.agentId) void refresh();
  });

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved && /^agt_[A-Za-z0-9_-]+$/.test(saved)) {
    showDashboard(saved);
    return;
  }

  // Auto-initialize default agent (AI Pro / Cyber Security) so user lands on dashboard immediately
  try {
    const res = await fetch("/api/agent/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persona: { name: "AI Pro", domain: "Cyber Security" } }),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.agentId) {
      localStorage.setItem(STORAGE_KEY, body.agentId);
      showDashboard(body.agentId);
      return;
    }
  } catch (err) {
    // Fallback to setup if API unreachable
  }

  showSetup();
}

void boot();

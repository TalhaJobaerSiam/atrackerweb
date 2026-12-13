const THEME_KEY = "atracker_theme_v1";
const ACTIVE_DAYS = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];
const JS_DAY_TO_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseLocalDate(yyyyMmDd) {
  if (!yyyyMmDd) return null;
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function daysBetween(a, b) {
  const msPerDay = 86400000;
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((db - da) / msPerDay);
}

const DAYS = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

function getActiveWeekNumber(dateObj, semCfg) {
  const semStart = parseLocalDate(semCfg?.semesterStartDate);
  if (!semStart) return 1;
  const satOffset = DAYS.indexOf(JS_DAY_TO_NAME[semStart.getDay()]);
  const week1Sat = new Date(semStart.getFullYear(), semStart.getMonth(), semStart.getDate() - satOffset);
  const rawElapsed = daysBetween(week1Sat, dateObj);
  if (rawElapsed < 0) return 1;
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  let activeElapsed = rawElapsed;
  if (midStart && daysBetween(midStart, dateObj) > 6) {
    activeElapsed -= 7;
  }
  return Math.min(14, Math.max(1, Math.floor(activeElapsed / 7) + 1));
}

function getTier(pct, target = 75) {
  if (pct >= target) return { cls: "good", color: "var(--good)", label: "On Track" };
  if (pct >= target - 10) return { cls: "warn", color: "var(--warn)", label: "Careful" };
  return { cls: "bad", color: "var(--bad)", label: "Low" };
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  const btn = document.getElementById("theme-toggle-btn");
  btn.textContent = saved === "dark" ? "☀" : "🌙";
  btn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
    btn.textContent = next === "dark" ? "☀" : "🌙";
  });
}

function renderKPIs(state, currentWeek) {
  const logs = state.attendanceLogs || [];
  const present = logs.filter((l) => l.status === "Present").length;
  const absent = logs.filter((l) => l.status === "Absent").length;
  const cancelled = logs.filter((l) => l.status === "Cancelled").length;
  const active = present + absent;
  const overallPct = active > 0 ? Math.round((present / active) * 100) : 0;
  const tier = getTier(overallPct, 75);

  document.getElementById("kpi-overall-pct").textContent = `${overallPct}%`;
  const overallBadge = document.getElementById("kpi-overall-badge");
  overallBadge.textContent = tier.label;
  overallBadge.className = `badge badge-${tier.cls}`;
  document.getElementById("kpi-overall-sub").textContent = `${present} / ${active} active classes`;

  document.getElementById("kpi-weeks").textContent = `Week ${currentWeek}`;
  document.getElementById("kpi-cancelled-sub").textContent = `${cancelled} cancelled class${cancelled === 1 ? "" : "es"}`;

  const subjects = [
    ...(state.courses || []).map((c) => ({ code: c.code, title: c.title, target: c.targetPercentage || 75 })),
    ...(state.sessionals || []).map((s) => ({ code: s.code, title: s.title, target: 75 })),
  ].map((sub) => {
    const subLogs = logs.filter((l) => l.subjectCode === sub.code);
    const p = subLogs.filter((l) => l.status === "Present").length;
    const a = subLogs.filter((l) => l.status === "Absent").length;
    const act = p + a;
    return { ...sub, present: p, active: act, pct: act > 0 ? Math.round((p / act) * 100) : null };
  }).filter((s) => s.pct !== null);

  if (subjects.length > 0) {
    subjects.sort((a, b) => b.pct - a.pct);
    const best = subjects[0];
    const low = subjects[subjects.length - 1];

    document.getElementById("kpi-best-pct").textContent = `${best.pct}%`;
    document.getElementById("kpi-best-code").textContent = best.code;
    document.getElementById("kpi-best-sub").textContent = `${best.present} / ${best.active} · ${best.title}`;

    document.getElementById("kpi-low-pct").textContent = `${low.pct}%`;
    const lowBadge = document.getElementById("kpi-low-code");
    lowBadge.textContent = low.code;
    lowBadge.className = `badge badge-${getTier(low.pct, low.target).cls}`;
    document.getElementById("kpi-low-sub").textContent = `${low.present} / ${low.active} · ${low.title}`;
  }
}

function renderWeeklyTrend(state, currentWeek) {
  const wrap = document.getElementById("weekly-chart-wrap");
  document.getElementById("trend-pill").textContent = `Week 1 – Week ${currentWeek}`;

  const weekBuckets = [];
  for (let w = 1; w <= currentWeek; w++) {
    weekBuckets.push({ week: w, present: 0, absent: 0 });
  }

  for (const log of state.attendanceLogs || []) {
    const d = parseLocalDate(log.date);
    if (!d) continue;
    const w = getActiveWeekNumber(d, state.semesterConfig);
    const bucket = weekBuckets[w - 1];
    if (!bucket) continue;
    if (log.status === "Present") bucket.present++;
    else if (log.status === "Absent") bucket.absent++;
  }

  const width = 820;
  const height = 250;
  const padL = 44;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yForPct = (pct) => padT + plotH - (pct / 100) * plotH;
  const xForIdx = (i) =>
    weekBuckets.length === 1 ? padL + plotW / 2 : padL + (i / (weekBuckets.length - 1)) * plotW;

  // Grid lines
  const gridLines = [0, 25, 50, 75, 100]
    .map((pct) => {
      const y = yForPct(pct);
      const isTarget = pct === 75;
      return `
        <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}"
          stroke="${isTarget ? "var(--warn)" : "var(--border)"}"
          stroke-dasharray="${isTarget ? "6 4" : "none"}"
          stroke-width="${isTarget ? "1.5" : "1"}" opacity="${isTarget ? "0.85" : "0.6"}" />
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11">${pct}%</text>
      `;
    })
    .join("");

  const activePoints = weekBuckets
    .map((b, i) => {
      const act = b.present + b.absent;
      const pct = act > 0 ? Math.round((b.present / act) * 100) : null;
      return { ...b, i, x: xForIdx(i), act, pct, y: pct !== null ? yForPct(pct) : null };
    });

  const validPts = activePoints.filter((p) => p.pct !== null);
  let pathHtml = "";
  if (validPts.length > 0) {
    const linePath = validPts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    const areaPath = `${linePath} L ${validPts[validPts.length - 1].x} ${padT + plotH} L ${validPts[0].x} ${padT + plotH} Z`;
    pathHtml = `
      <defs>
        <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.35" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <path d="${areaPath}" fill="url(#areaGrad)" />
      <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    `;
  }

  const dotsAndLabels = activePoints
    .map((p) => {
      const xLabel = `<text x="${p.x}" y="${height - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="11">W${p.week}</text>`;
      if (p.pct === null) {
        return `${xLabel}<circle cx="${p.x}" cy="${padT + plotH}" r="3.5" fill="var(--border)" />`;
      }
      const tier = getTier(p.pct, 75);
      return `
        ${xLabel}
        <circle cx="${p.x}" cy="${p.y}" r="5.5" fill="${tier.color}" stroke="var(--surface)" stroke-width="2">
          <title>Week ${p.week}: ${p.pct}% (${p.present}/${p.act})</title>
        </circle>
        <text x="${p.x}" y="${p.y - 10}" text-anchor="middle" fill="var(--text)" font-size="11" font-weight="700">${p.pct}%</text>
      `;
    })
    .join("");

  wrap.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Weekly attendance trend chart">
      ${gridLines}
      ${pathHtml}
      ${dotsAndLabels}
    </svg>
  `;
}

function renderDonut(state) {
  const wrap = document.getElementById("donut-wrap");
  const logs = state.attendanceLogs || [];
  const present = logs.filter((l) => l.status === "Present").length;
  const absent = logs.filter((l) => l.status === "Absent").length;
  const cancelled = logs.filter((l) => l.status === "Cancelled").length;
  const total = present + absent + cancelled;

  if (total === 0) {
    wrap.innerHTML = `<div class="empty-state">No attendance logs yet.</div>`;
    return;
  }

  const r = 64;
  const c = 2 * Math.PI * r;
  const segs = [
    { label: "Present", count: present, color: "var(--good)" },
    { label: "Absent", count: absent, color: "var(--bad)" },
    { label: "Cancelled", count: cancelled, color: "var(--warn)" },
  ];

  let offset = 0;
  const circles = segs
    .map((s) => {
      const len = (s.count / total) * c;
      const html = `<circle cx="90" cy="90" r="${r}" fill="none" stroke="${s.color}" stroke-width="22"
        stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}" />`;
      offset += len;
      return html;
    })
    .join("");

  const active = present + absent;
  const activePct = active > 0 ? Math.round((present / active) * 100) : 0;

  wrap.innerHTML = `
    <svg width="180" height="180" viewBox="0 0 180 180" aria-label="Attendance distribution donut">
      <g transform="rotate(-90 90 90)">${circles}</g>
      <text x="90" y="88" text-anchor="middle" fill="var(--text)" font-size="24" font-weight="800">${activePct}%</text>
      <text x="90" y="106" text-anchor="middle" fill="var(--text-muted)" font-size="11">Active Rate</text>
    </svg>
    <div class="legend-list">
      ${segs
        .map(
          (s) => `
          <div class="legend-item">
            <span class="legend-left"><span class="legend-dot" style="background:${s.color}"></span>${s.label}</span>
            <strong>${s.count}</strong>
          </div>
        `
        )
        .join("")}
    </div>
  `;
}

function renderSubjectBars(state) {
  const container = document.getElementById("subject-bars");
  const logs = state.attendanceLogs || [];
  const all = [
    ...(state.courses || []).map((c) => ({ code: c.code, title: c.title, target: c.targetPercentage || 75 })),
    ...(state.sessionals || []).map((s) => ({ code: s.code, title: s.title, target: 75 })),
  ];

  if (all.length === 0) {
    container.innerHTML = `<div class="empty-state">No courses or sessionals yet.</div>`;
    return;
  }

  container.innerHTML = all
    .map((sub) => {
      const subLogs = logs.filter((l) => l.subjectCode === sub.code);
      const p = subLogs.filter((l) => l.status === "Present").length;
      const a = subLogs.filter((l) => l.status === "Absent").length;
      const act = p + a;
      const pct = act > 0 ? Math.round((p / act) * 100) : 0;
      const tier = getTier(pct, sub.target);

      return `
        <div class="bar-row">
          <div class="bar-row-head">
            <span><strong>${escapeHtml(sub.code)}</strong> · ${escapeHtml(sub.title)}</span>
            <span>${act > 0 ? `${pct}% (${p}/${act})` : "No logs"}</span>
          </div>
          <div class="bar-track">
            <div class="bar-target-line" style="left: ${sub.target}%" title="Target ${sub.target}%"></div>
            <div class="progress-fill fill-${tier.cls}" style="width: ${Math.min(100, pct)}%"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderDayHeatmap(state) {
  const container = document.getElementById("day-heatmap");
  const logs = state.attendanceLogs || [];

  container.innerHTML = ACTIVE_DAYS.map((day) => {
    let p = 0;
    let a = 0;
    for (const log of logs) {
      const d = parseLocalDate(log.date);
      if (!d) continue;
      if (JS_DAY_TO_NAME[d.getDay()] !== day) continue;
      if (log.status === "Present") p++;
      else if (log.status === "Absent") a++;
    }
    const act = p + a;
    const pct = act > 0 ? Math.round((p / act) * 100) : null;
    const tier = pct !== null ? getTier(pct, 75) : { cls: "neutral", color: "var(--text-muted)" };

    return `
      <div class="heatmap-cell">
        <span class="heatmap-day">${day.slice(0, 3).toUpperCase()}</span>
        <span class="heatmap-pct" style="color:${tier.color}">${pct !== null ? `${pct}%` : "--"}</span>
        <span class="stack-meta">${act > 0 ? `${p}/${act} active` : "No logs"}</span>
      </div>
    `;
  }).join("");
}

async function boot() {
  initTheme();
  const res = await fetch("/api/state");
  const state = await res.json();
  const currentWeek = getActiveWeekNumber(new Date(), state.semesterConfig);
  document.getElementById("analytics-subtitle").textContent =
    `Week ${currentWeek} of 14 · ${(state.attendanceLogs || []).length} total attendance logs`;

  renderKPIs(state, currentWeek);
  renderWeeklyTrend(state, currentWeek);
  renderDonut(state);
  renderSubjectBars(state);
  renderDayHeatmap(state);
}

boot();

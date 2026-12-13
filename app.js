const THEME_KEY = "atracker_theme_v1";

const DAYS = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const JS_DAY_TO_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const HOLIDAY_DAYS = new Set(["Thursday", "Friday"]);

const THEORY_SLOTS = {
  1: { name: "1st Period", label: "08:00 AM – 08:50 AM", startMinutes: 8 * 60 },
  2: { name: "2nd Period", label: "08:50 AM – 09:40 AM", startMinutes: 8 * 60 + 50 },
  3: { name: "3rd Period", label: "09:40 AM – 10:30 AM", startMinutes: 9 * 60 + 40 },
  4: { name: "4th Period", label: "10:50 AM – 11:40 AM", startMinutes: 10 * 60 + 50 },
  5: { name: "5th Period", label: "11:40 AM – 12:30 PM", startMinutes: 11 * 60 + 40 },
  6: { name: "6th Period", label: "12:30 PM – 01:20 PM", startMinutes: 12 * 60 + 30 },
};

const LAB_BLOCKS = {
  1: { name: "Block 1", label: "08:00 AM – 10:30 AM", startMinutes: 8 * 60 },
  2: { name: "Block 2", label: "10:50 AM – 01:20 PM", startMinutes: 10 * 60 + 50 },
  3: { name: "Block 3", label: "02:30 PM – 05:00 PM", startMinutes: 14 * 60 + 30 },
};

let state = null;
let selectedDay = JS_DAY_TO_NAME[new Date().getDay()];
let selectedWeek = null;
let modalMode = "task";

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

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function daysBetween(startDate, endDate) {
  const msPerDay = 86400000;
  const a = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const b = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  return Math.round((b - a) / msPerDay);
}

function formatShortDate(d) {
  return d.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}

function getCurrentActiveWeek(semCfg) {
  const semStart = parseLocalDate(semCfg?.semesterStartDate);
  if (!semStart) return 1;
  const today = new Date();
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  const rawElapsed = daysBetween(semStart, today);
  if (rawElapsed < 0) return 1;

  if (midStart && isInMidBreak(today, semCfg)) {
    const preBreakDays = Math.max(0, daysBetween(semStart, midStart));
    return Math.min(14, Math.max(1, Math.floor(preBreakDays / 7)));
  }

  let activeElapsed = rawElapsed;
  if (midStart && daysBetween(midStart, today) > 6) {
    activeElapsed -= 7;
  }
  return Math.min(14, Math.max(1, Math.floor(activeElapsed / 7) + 1));
}

function getWeekStartDate(weekNum, semCfg) {
  const semStart = parseLocalDate(semCfg?.semesterStartDate);
  if (!semStart) {
    const today = new Date();
    const todayIdx = DAYS.indexOf(JS_DAY_TO_NAME[today.getDay()]);
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() - todayIdx);
  }
  const offsetDays = (weekNum - 1) * 7;
  let start = new Date(semStart.getFullYear(), semStart.getMonth(), semStart.getDate() + offsetDays);
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  if (midStart && daysBetween(midStart, start) >= 0) {
    start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  }
  return start;
}

function getDateForWeekAndDay(weekNum, dayName, semCfg) {
  const weekStart = getWeekStartDate(weekNum, semCfg);
  const dayIdx = DAYS.indexOf(dayName);
  return new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + dayIdx);
}

function isInMidBreak(dateObj, semCfg) {
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  if (!midStart) return false;
  const diff = daysBetween(midStart, dateObj);
  return diff >= 0 && diff <= 6;
}

function getSemesterInfo(dateObj, semCfg) {
  const semStart = parseLocalDate(semCfg?.semesterStartDate);
  if (!semStart) return { label: "14-Week Semester", inBreak: false };
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  const rawElapsed = daysBetween(semStart, dateObj);
  if (rawElapsed < 0) return { label: `Starts ${semCfg.semesterStartDate}`, inBreak: false };

  if (isInMidBreak(dateObj, semCfg)) {
    return { label: "Mid-Break (7-day pause)", inBreak: true };
  }

  let activeElapsed = rawElapsed;
  if (midStart && daysBetween(midStart, dateObj) > 6) {
    activeElapsed -= 7;
  }

  const week = Math.min(14, Math.floor(activeElapsed / 7) + 1);
  if (activeElapsed >= 98) {
    return { label: "Semester Complete (14/14 wks)", inBreak: false };
  }
  return { label: `Week ${week} of 14 · Active`, inBreak: false };
}

function doesSessionalRunOnDate(sessional, dateObj, semCfg) {
  if (isInMidBreak(dateObj, semCfg)) return false;
  const repeat = sessional.repeatType || "Every Week";
  if (repeat === "Every Week") return true;

  if (repeat === "Custom") {
    const targetStr = formatDate(dateObj);
    const dates = String(sessional.customDates || "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    return dates.includes(targetStr);
  }

  if (repeat === "Every 2 Weeks") {
    const anchor = parseLocalDate(sessional.startDate || semCfg?.semesterStartDate);
    if (!anchor) return true;
    let elapsed = daysBetween(anchor, dateObj);
    if (elapsed < 0) return false;
    const midStart = parseLocalDate(semCfg?.midBreakStartDate);
    if (midStart && daysBetween(anchor, midStart) >= 0 && daysBetween(midStart, dateObj) > 6) {
      elapsed -= 7;
    }
    return Math.floor(elapsed / 7) % 2 === 0;
  }
  return true;
}

function canLogSlot(dateStr, startMinutes) {
  const now = new Date();
  const todayStr = formatDate(now);
  if (dateStr > todayStr) return false;
  if (dateStr < todayStr) return true;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return nowMinutes >= startMinutes;
}

function getAllSubjects() {
  const courses = (state.courses || []).map((c) => ({ ...c, isSessional: false }));
  const sessionals = (state.sessionals || []).map((s) => ({
    ...s,
    targetPercentage: 75,
    isSessional: true,
  }));
  return [...courses, ...sessionals];
}

function computeSubjectStats(code, targetPct) {
  const logs = (state.attendanceLogs || []).filter((l) => l.subjectCode === code);
  const present = logs.filter((l) => l.status === "Present").length;
  const absent = logs.filter((l) => l.status === "Absent").length;
  const cancelled = logs.filter((l) => l.status === "Cancelled").length;
  const active = present + absent;
  const pct = active > 0 ? Math.round((present / active) * 100) : 0;

  const t = (targetPct || 75) / 100;
  let hint = "No active logs yet";
  if (active > 0) {
    if (present / active >= t) {
      const safeToSkip = Math.floor((present - t * active) / t);
      hint = safeToSkip > 0 ? `Safe to skip ${safeToSkip}` : "Don't skip next";
    } else {
      const mustAttend = t >= 1 ? active : Math.ceil((t * active - present) / (1 - t));
      hint = `Must attend ${mustAttend} straight`;
    }
  }
  return { present, absent, cancelled, active, pct, hint };
}

function getStatusTier(pct, target) {
  if (pct >= target) return { cls: "good", label: "On Track" };
  if (pct >= target - 10) return { cls: "warn", label: "Careful" };
  return { cls: "bad", label: "Low" };
}

function getRoutineForDay(dayName, dateObj) {
  const items = [];
  const semCfg = state.semesterConfig || {};

  if (HOLIDAY_DAYS.has(dayName) || isInMidBreak(dateObj, semCfg)) {
    return items;
  }

  for (const c of state.courses || []) {
    const slots = String(c.scheduleSlots || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const slot of slots) {
      const [d, pStr] = slot.split("-");
      const pNum = Number(pStr);
      if (d === dayName && THEORY_SLOTS[pNum]) {
        const meta = THEORY_SLOTS[pNum];
        items.push({
          subjectCode: c.code,
          title: c.title,
          teacher: [c.teacher1, c.teacher2].filter(Boolean).join(" / "),
          periodOrBlock: meta.name,
          timeLabel: meta.label,
          startMinutes: meta.startMinutes,
          isSessional: false,
        });
      }
    }
  }

  for (const s of state.sessionals || []) {
    if (s.dayOfWeek === dayName && LAB_BLOCKS[s.labBlock]) {
      if (!doesSessionalRunOnDate(s, dateObj, semCfg)) continue;
      const meta = LAB_BLOCKS[s.labBlock];
      items.push({
        subjectCode: s.code,
        title: `${s.title} (${s.repeatType})`,
        teacher: [s.teacher1, s.teacher2].filter(Boolean).join(" / "),
        periodOrBlock: meta.name,
        timeLabel: meta.label,
        startMinutes: meta.startMinutes,
        isSessional: true,
      });
    }
  }

  items.sort((a, b) => a.startMinutes - b.startMinutes);
  return items;
}

function renderSummary() {
  const semInfo = getSemesterInfo(new Date(), state.semesterConfig);
  document.getElementById("semester-status-line").textContent =
    `${semInfo.label} · ${state.courses.length} courses, ${state.sessionals.length} labs`;

  const syncMillis = state._meta?.lastSyncMillis || 0;
  const syncPill = document.getElementById("sync-status-pill");
  if (syncMillis > 0) {
    syncPill.textContent = `Synced ${new Date(syncMillis).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    syncPill.className = "badge badge-good";
  } else {
    syncPill.textContent = "Local SQLite";
    syncPill.className = "badge badge-neutral";
  }

  const allLogs = state.attendanceLogs || [];
  const present = allLogs.filter((l) => l.status === "Present").length;
  const absent = allLogs.filter((l) => l.status === "Absent").length;
  const cancelled = allLogs.filter((l) => l.status === "Cancelled").length;
  const active = present + absent;
  const overallPct = active > 0 ? Math.round((present / active) * 100) : 0;
  const tier = getStatusTier(overallPct, 75);

  document.getElementById("overall-attendance-pct").textContent = `${overallPct}%`;
  const overallBadge = document.getElementById("overall-status-badge");
  overallBadge.textContent = tier.label;
  overallBadge.className = `badge badge-${tier.cls}`;
  document.getElementById("overall-classes-sub").textContent =
    `${present} / ${active} active (${cancelled} cancelled)`;

  // Selected day summary
  const activeWeek = getCurrentActiveWeek(state.semesterConfig);
  if (selectedWeek === null || selectedWeek > activeWeek) {
    selectedWeek = activeWeek;
  }
  const dateObj = getDateForWeekAndDay(selectedWeek, selectedDay, state.semesterConfig);
  const dateStr = formatDate(dateObj);
  const routine = getRoutineForDay(selectedDay, dateObj);
  const loggedPresent = routine.filter((r) =>
    allLogs.some(
      (l) => l.subjectCode === r.subjectCode && l.date === dateStr && l.periodOrBlock === r.periodOrBlock && l.status === "Present"
    )
  ).length;

  document.getElementById("today-summary-count").textContent = `${loggedPresent} / ${routine.length}`;
  document.getElementById("today-day-badge").textContent = `W${selectedWeek} · ${selectedDay.slice(0, 3)}`;
  document.getElementById("today-next-sub").textContent = HOLIDAY_DAYS.has(selectedDay)
    ? "Weekly holiday (Thu–Fri)"
    : `${dateStr} · ${routine.length} scheduled`;
  const routineLink = document.getElementById("routine-card-link");
  if (routineLink) {
    routineLink.href = `/routine.html?week=${selectedWeek}&day=${encodeURIComponent(selectedDay)}`;
  }

  // Tasks
  const tasks = state.tasks || [];
  const doneTasks = tasks.filter((t) => t.isCompleted).length;
  const pendingTasks = tasks.length - doneTasks;
  const taskPct = tasks.length ? Math.round((doneTasks / tasks.length) * 100) : 0;
  document.getElementById("tasks-pct").textContent = `${taskPct}%`;
  const taskBadge = document.getElementById("tasks-pending-badge");
  taskBadge.textContent = `${pendingTasks} pending`;
  taskBadge.className = `badge ${pendingTasks > 0 ? "badge-warn" : "badge-good"}`;
  document.getElementById("tasks-sub").textContent = `${doneTasks} / ${tasks.length} completed`;

  // CTs
  const cts = state.ctRoutine || [];
  const upcomingCts = cts.filter((ct) => !ct.isCompleted);
  document.getElementById("ct-upcoming-count").textContent = String(upcomingCts.length);
  document.getElementById("ct-total-badge").textContent = `${cts.length} total`;
  const nextCt = upcomingCts[0];
  document.getElementById("ct-next-sub").textContent = nextCt
    ? `Next: ${nextCt.courseCode} CT${nextCt.ctNumber} (${nextCt.date})`
    : "All CTs completed";
}

function renderDayTabs() {
  const container = document.getElementById("day-tabs");
  container.innerHTML = DAYS.map(
    (day) => `
      <button
        type="button"
        class="day-tab ${day === selectedDay ? "active" : ""}"
        data-day="${day}"
        role="tab"
        aria-selected="${day === selectedDay}"
      >${day.slice(0, 3)}</button>
    `
  ).join("");

  container.querySelectorAll(".day-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedDay = btn.dataset.day;
      renderAll();
    });
  });
}

async function setAttendance(subjectCode, date, periodOrBlock, isSessional, nextStatus) {
  const existing = (state.attendanceLogs || []).find(
    (l) => l.subjectCode === subjectCode && l.date === date && l.periodOrBlock === periodOrBlock
  );
  const statusToSend = existing?.status === nextStatus ? "None" : nextStatus;

  const res = await fetch("/api/attendance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      subjectCode,
      date,
      periodOrBlock,
      isSessional,
      status: statusToSend,
    }),
  });
  state = await res.json();
  renderAll();
}

function renderWeekDropdown() {
  const activeWeek = getCurrentActiveWeek(state.semesterConfig);
  if (selectedWeek === null || selectedWeek > activeWeek) {
    selectedWeek = activeWeek;
  }

  document.getElementById("week-btn-label").textContent =
    selectedWeek === activeWeek ? `Week ${selectedWeek} (Current)` : `Week ${selectedWeek}`;

  const menu = document.getElementById("week-menu");
  const options = [];
  for (let w = 1; w <= activeWeek; w++) {
    const start = getWeekStartDate(w, state.semesterConfig);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    options.push(`
      <button
        type="button"
        class="week-option ${w === selectedWeek ? "active" : ""}"
        data-week="${w}"
        role="option"
        aria-selected="${w === selectedWeek}"
      >
        <span>Week ${w}${w === activeWeek ? " (Current)" : ""}</span>
        <span class="week-option-dates">${formatShortDate(start)} – ${formatShortDate(end)}</span>
      </button>
    `);
  }
  menu.innerHTML = options.join("");

  menu.querySelectorAll(".week-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedWeek = Number(btn.dataset.week);
      menu.classList.add("hidden");
      document.getElementById("week-toggle-btn").setAttribute("aria-expanded", "false");
      renderAll();
    });
  });
}

function renderWeekHistoryBar() {
  const bar = document.getElementById("week-history-bar");
  const activeWeek = getCurrentActiveWeek(state.semesterConfig);
  let present = 0;
  let absent = 0;
  let cancelled = 0;
  let unmarked = 0;

  for (const dayName of DAYS) {
    if (HOLIDAY_DAYS.has(dayName)) continue;
    const dObj = getDateForWeekAndDay(selectedWeek, dayName, state.semesterConfig);
    const dStr = formatDate(dObj);
    const slots = getRoutineForDay(dayName, dObj);
    for (const s of slots) {
      const log = (state.attendanceLogs || []).find(
        (l) => l.subjectCode === s.subjectCode && l.date === dStr && l.periodOrBlock === s.periodOrBlock
      );
      if (!log) unmarked++;
      else if (log.status === "Present") present++;
      else if (log.status === "Absent") absent++;
      else if (log.status === "Cancelled") cancelled++;
    }
  }

  const label = selectedWeek < activeWeek
    ? `Past History · Week ${selectedWeek}`
    : `Current Week · Week ${selectedWeek}`;

  bar.innerHTML = `
    <span><strong>${label}</strong></span>
    <div class="week-history-pills">
      <span class="badge badge-good">${present} Present</span>
      <span class="badge badge-bad">${absent} Absent</span>
      ${cancelled > 0 ? `<span class="badge badge-warn">${cancelled} Cancelled</span>` : ""}
      <span class="badge badge-neutral">${unmarked} Unmarked</span>
    </div>
  `;
}

function renderRoutine() {
  const activeWeek = getCurrentActiveWeek(state.semesterConfig);
  if (selectedWeek === null || selectedWeek > activeWeek) {
    selectedWeek = activeWeek;
  }
  const dateObj = getDateForWeekAndDay(selectedWeek, selectedDay, state.semesterConfig);
  const dateStr = formatDate(dateObj);
  document.getElementById("routine-date-label").textContent =
    `Week ${selectedWeek} · ${selectedDay}, ${dateStr} · Sat–Wed active`;

  const container = document.getElementById("routine-list");
  if (HOLIDAY_DAYS.has(selectedDay)) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(selectedDay)} is a weekly holiday. No regular classes.</div>`;
    return;
  }
  if (isInMidBreak(dateObj, state.semesterConfig)) {
    container.innerHTML = `<div class="empty-state">Mid-Break week — no classes scheduled.</div>`;
    return;
  }

  const list = getRoutineForDay(selectedDay, dateObj);
  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state">No classes or labs scheduled for ${escapeHtml(selectedDay)}.</div>`;
    return;
  }

  container.innerHTML = list
    .map((item) => {
      const log = (state.attendanceLogs || []).find(
        (l) =>
          l.subjectCode === item.subjectCode &&
          l.date === dateStr &&
          l.periodOrBlock === item.periodOrBlock
      );
      const status = log?.status || "";
      const allowed = canLogSlot(dateStr, item.startMinutes);
      const disabledAttr = allowed ? "" : 'disabled title="Cannot log future or unstarted class"';

      return `
        <div class="routine-item">
          <div class="routine-left">
            <span class="routine-time">${escapeHtml(item.periodOrBlock)}<br><small>${escapeHtml(item.timeLabel)}</small></span>
            <div>
              <div class="routine-title">${escapeHtml(item.subjectCode)} — ${escapeHtml(item.title)}</div>
              <div class="routine-meta">${escapeHtml(item.teacher || "Instructor TBA")}${item.isSessional ? " · Sessional" : ""}</div>
            </div>
          </div>
          <div class="routine-actions">
            <button type="button" ${disabledAttr}
              class="pill-btn ${status === "Present" ? "active-present" : ""}"
              data-code="${escapeHtml(item.subjectCode)}"
              data-slot="${escapeHtml(item.periodOrBlock)}"
              data-sessional="${item.isSessional}"
              data-action="Present">Present</button>
            <button type="button" ${disabledAttr}
              class="pill-btn ${status === "Absent" ? "active-absent" : ""}"
              data-code="${escapeHtml(item.subjectCode)}"
              data-slot="${escapeHtml(item.periodOrBlock)}"
              data-sessional="${item.isSessional}"
              data-action="Absent">Absent</button>
            <button type="button" ${disabledAttr}
              class="pill-btn ${status === "Cancelled" ? "active-cancelled" : ""}"
              data-code="${escapeHtml(item.subjectCode)}"
              data-slot="${escapeHtml(item.periodOrBlock)}"
              data-sessional="${item.isSessional}"
              data-action="Cancelled">Cancelled</button>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setAttendance(
        btn.dataset.code,
        dateStr,
        btn.dataset.slot,
        btn.dataset.sessional === "true",
        btn.dataset.action
      );
    });
  });
}

function renderSubjects() {
  const container = document.getElementById("subjects-grid");
  const all = getAllSubjects();
  if (all.length === 0) {
    container.innerHTML = `<div class="empty-state">No courses or sessionals synced yet.</div>`;
    return;
  }

  container.innerHTML = all
    .map((sub) => {
      const target = sub.targetPercentage || 75;
      const stats = computeSubjectStats(sub.code, target);
      const tier = stats.active > 0 ? getStatusTier(stats.pct, target) : { cls: "neutral", label: "--" };

      return `
        <article class="subject-card">
          <div class="subject-top">
            <div>
              <div class="subject-name">${escapeHtml(sub.code)} · ${escapeHtml(sub.title)}</div>
              <div class="subject-code">${sub.isSessional ? "Sessional" : `Target ${target}%`} ${sub.teacher1 ? `· ${escapeHtml(sub.teacher1)}` : ""}</div>
            </div>
            <span class="badge badge-${tier.cls}">${stats.active > 0 ? `${stats.pct}%` : "--"}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill fill-${tier.cls === "neutral" ? "good" : tier.cls}" style="width: ${Math.min(100, stats.pct)}%"></div>
          </div>
          <div class="subject-foot">
            <span>${stats.present} / ${stats.active} active${stats.cancelled ? ` (${stats.cancelled} canc.)` : ""}</span>
            <span>${escapeHtml(stats.hint)}</span>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderTasks() {
  const container = document.getElementById("tasks-list");
  const tasks = state.tasks || [];
  if (tasks.length === 0) {
    container.innerHTML = `<div class="empty-state">No academic tasks yet.</div>`;
    return;
  }

  container.innerHTML = tasks
    .map(
      (t, idx) => `
        <div class="stack-item">
          <div class="stack-top">
            <div>
              <div class="stack-title">${escapeHtml(t.title)}</div>
              <div class="stack-meta">${escapeHtml(t.subjectCode)} · Due ${escapeHtml(t.dueDate)}</div>
            </div>
            <button type="button" class="badge ${t.isCompleted ? "badge-good" : "badge-warn"} status-toggle" data-task-idx="${idx}">
              ${t.isCompleted ? "Completed" : "Pending"}
            </button>
          </div>
        </div>
      `
    )
    .join("");

  container.querySelectorAll("[data-task-idx]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const task = state.tasks[Number(btn.dataset.taskIdx)];
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...task, isCompleted: !task.isCompleted }),
      });
      state = await res.json();
      renderAll();
    });
  });
}

function renderCTs() {
  const container = document.getElementById("ct-list");
  const cts = state.ctRoutine || [];
  if (cts.length === 0) {
    container.innerHTML = `<div class="empty-state">No CTs scheduled yet.</div>`;
    return;
  }

  container.innerHTML = cts
    .map(
      (ct, idx) => `
        <div class="stack-item">
          <div class="stack-top">
            <div>
              <div class="stack-title">${escapeHtml(ct.courseCode)} · T${ct.teacherIndex} CT${ct.ctNumber}</div>
              <div class="stack-meta">${escapeHtml(ct.date)} · ${escapeHtml(ct.classPeriod)}${ct.teacherName ? ` · ${escapeHtml(ct.teacherName)}` : ""}</div>
              ${ct.syllabus ? `<div class="stack-meta">Syllabus: ${escapeHtml(ct.syllabus)}</div>` : ""}
            </div>
            <button type="button" class="badge ${ct.isCompleted ? "badge-good" : "badge-info"} status-toggle" data-ct-idx="${idx}">
              ${ct.isCompleted ? "Done" : "Upcoming"}
            </button>
          </div>
        </div>
      `
    )
    .join("");

  container.querySelectorAll("[data-ct-idx]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ct = state.ctRoutine[Number(btn.dataset.ctIdx)];
      const res = await fetch("/api/ct", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...ct, isCompleted: !ct.isCompleted }),
      });
      state = await res.json();
      renderAll();
    });
  });
}

function renderAll() {
  if (!state) return;
  renderSummary();
  renderWeekDropdown();
  renderDayTabs();
  renderWeekHistoryBar();
  renderRoutine();
  renderSubjects();
  renderTasks();
  renderCTs();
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

function initControls() {
  const weekToggleBtn = document.getElementById("week-toggle-btn");
  const weekMenu = document.getElementById("week-menu");
  const weekDropdown = document.getElementById("week-dropdown");

  weekToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = weekMenu.classList.toggle("hidden");
    weekToggleBtn.setAttribute("aria-expanded", String(!isHidden));
  });

  document.addEventListener("click", (e) => {
    if (!weekDropdown.contains(e.target)) {
      weekMenu.classList.add("hidden");
      weekToggleBtn.setAttribute("aria-expanded", "false");
    }
  });

  const syncModal = document.getElementById("sync-modal");
  const jsonEditor = document.getElementById("json-editor");
  const jsonError = document.getElementById("json-error");
  const tokenDisplay = document.getElementById("api-token-display");

  document.getElementById("sync-modal-btn").addEventListener("click", () => {
    tokenDisplay.textContent = state._meta?.apiToken || "(see server_config.json)";
    const clean = { ...state };
    delete clean._meta;
    jsonEditor.value = JSON.stringify(clean, null, 2);
    jsonError.classList.add("hidden");
    syncModal.classList.remove("hidden");
  });

  document.getElementById("close-sync-modal").addEventListener("click", () => {
    syncModal.classList.add("hidden");
  });

  document.getElementById("copy-token-btn").addEventListener("click", async () => {
    const token = state._meta?.apiToken || "";
    await navigator.clipboard.writeText(token);
    const btn = document.getElementById("copy-token-btn");
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy"), 1200);
  });

  document.getElementById("copy-json-btn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(jsonEditor.value);
    const btn = document.getElementById("copy-json-btn");
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy JSON"), 1200);
  });

  document.getElementById("apply-json-btn").addEventListener("click", async () => {
    try {
      const parsed = JSON.parse(jsonEditor.value);
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      state = await res.json();
      renderAll();
      syncModal.classList.add("hidden");
    } catch (err) {
      jsonError.textContent = err.message;
      jsonError.classList.remove("hidden");
    }
  });

  document.getElementById("reset-demo-btn").addEventListener("click", async () => {
    const res = await fetch("/api/reset-demo", { method: "POST", body: "{}" });
    state = await res.json();
    const clean = { ...state };
    delete clean._meta;
    jsonEditor.value = JSON.stringify(clean, null, 2);
    renderAll();
  });

  // Add Modal
  const addModal = document.getElementById("add-modal");
  const addForm = document.getElementById("add-form");
  const titleLabel = document.getElementById("form-title-label");
  const ctFields = document.getElementById("form-ct-fields");
  const subjectSelect = document.getElementById("form-subject");

  function openAddModal(mode) {
    modalMode = mode;
    document.getElementById("add-modal-title").textContent =
      mode === "task" ? "Add Academic Task" : "Add Class Test (CT)";
    titleLabel.classList.toggle("hidden", mode === "ct");
    ctFields.classList.toggle("hidden", mode === "task");

    const list = mode === "task" ? getAllSubjects() : state.courses || [];
    subjectSelect.innerHTML = list
      .map((s) => `<option value="${escapeHtml(s.code)}">${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`)
      .join("");
    addForm.reset();
    document.getElementById("form-date").value = formatDate(new Date());
    addModal.classList.remove("hidden");
  }

  document.getElementById("add-task-btn").addEventListener("click", () => openAddModal("task"));
  document.getElementById("add-ct-btn").addEventListener("click", () => openAddModal("ct"));
  document.getElementById("close-add-modal").addEventListener("click", () => addModal.classList.add("hidden"));
  document.getElementById("cancel-add-btn").addEventListener("click", () => addModal.classList.add("hidden"));

  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = subjectSelect.value;
    const date = document.getElementById("form-date").value;

    if (modalMode === "task") {
      const title = document.getElementById("form-title").value.trim();
      if (!title) return;
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, subjectCode: code, dueDate: date, isCompleted: false }),
      });
      state = await res.json();
    } else {
      const course = (state.courses || []).find((c) => c.code === code) || {};
      const teacherIndex = Number(document.getElementById("form-teacher-idx").value);
      const ctNumber = Number(document.getElementById("form-ct-num").value);
      const classPeriod = document.getElementById("form-ct-period").value;
      const syllabus = document.getElementById("form-ct-syllabus").value.trim();
      const teacherName = teacherIndex === 1 ? course.teacher1 || "" : course.teacher2 || "";
      const res = await fetch("/api/ct", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: `${code}_T${teacherIndex}_CT${ctNumber}`,
          courseCode: code,
          courseTitle: course.title || code,
          teacherIndex,
          teacherName,
          ctNumber,
          date,
          classPeriod,
          syllabus,
          isCompleted: false,
        }),
      });
      state = await res.json();
    }
    renderAll();
    addModal.classList.add("hidden");
  });
}

async function boot() {
  initTheme();
  initControls();
  const res = await fetch("/api/state");
  state = await res.json();
  renderAll();
}

boot();

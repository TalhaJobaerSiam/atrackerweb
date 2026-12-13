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
const params = new URLSearchParams(window.location.search);
let selectedDay = DAYS.includes(params.get("day")) ? params.get("day") : JS_DAY_TO_NAME[new Date().getDay()];
let selectedWeek = params.get("week") ? Number(params.get("week")) : null;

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

function formatShortDate(d) {
  return d.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}

function daysBetween(a, b) {
  const msPerDay = 86400000;
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((db - da) / msPerDay);
}

function isInMidBreak(dateObj, semCfg) {
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  if (!midStart) return false;
  const diff = daysBetween(midStart, dateObj);
  return diff >= 0 && diff <= 6;
}

function getCurrentActiveWeek(semCfg) {
  if (semCfg?.runningWeek) return Math.min(14, Math.max(1, Number(semCfg.runningWeek)));
  if (semCfg?.currentWeek) return Math.min(14, Math.max(1, Number(semCfg.currentWeek)));
  const semStart = parseLocalDate(semCfg?.semesterStartDate);
  if (!semStart) return 1;
  const satOffset = DAYS.indexOf(JS_DAY_TO_NAME[semStart.getDay()]);
  const week1Sat = new Date(semStart.getFullYear(), semStart.getMonth(), semStart.getDate() - satOffset);
  const today = new Date();
  const midStart = parseLocalDate(semCfg?.midBreakStartDate);
  const rawElapsed = daysBetween(week1Sat, today);
  if (rawElapsed < 0) return 1;
  if (midStart && isInMidBreak(today, semCfg)) {
    const preBreakDays = Math.max(0, daysBetween(week1Sat, midStart));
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
  const satOffset = DAYS.indexOf(JS_DAY_TO_NAME[semStart.getDay()]);
  const week1Sat = new Date(semStart.getFullYear(), semStart.getMonth(), semStart.getDate() - satOffset);
  let start = new Date(week1Sat.getFullYear(), week1Sat.getMonth(), week1Sat.getDate() + (weekNum - 1) * 7);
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

function doesSessionalRunOnDate(sessional, dateObj, semCfg) {
  if (isInMidBreak(dateObj, semCfg)) return false;
  const repeat = sessional.repeatType || "Every Week";
  if (repeat === "Every Week") return true;
  if (repeat === "Custom") {
    const targetStr = formatDate(dateObj);
    return String(sessional.customDates || "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .includes(targetStr);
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
  return now.getHours() * 60 + now.getMinutes() >= startMinutes;
}

function getRoutineForDay(dayName, dateObj) {
  const items = [];
  const semCfg = state.semesterConfig || {};
  if (HOLIDAY_DAYS.has(dayName) || isInMidBreak(dateObj, semCfg)) return items;

  for (const c of state.courses || []) {
    const slots = String(c.scheduleSlots || "").split(",").map((s) => s.trim()).filter(Boolean);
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
    if (s.dayOfWeek === dayName && LAB_BLOCKS[s.labBlock] && doesSessionalRunOnDate(s, dateObj, semCfg)) {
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

function findSlotMeta(periodOrBlock, isSessional) {
  const dict = isSessional ? LAB_BLOCKS : THEORY_SLOTS;
  for (const key of Object.keys(dict)) {
    if (dict[key].name.toLowerCase() === String(periodOrBlock || "").toLowerCase()) {
      return dict[key];
    }
  }
  return { name: periodOrBlock || "Extra", label: "Logged Slot", startMinutes: 9999 };
}

function getRoutineWithLoggedExtras(dayName, dateObj) {
  const items = getRoutineForDay(dayName, dateObj);
  const dateStr = formatDate(dateObj);
  const logs = (state.attendanceLogs || []).filter((l) => l.date === dateStr);

  for (const log of logs) {
    const exists = items.some(
      (i) => i.subjectCode === log.subjectCode && i.periodOrBlock === log.periodOrBlock
    );
    if (!exists) {
      const course = (state.courses || []).find((c) => c.code === log.subjectCode);
      const sess = (state.sessionals || []).find((s) => s.code === log.subjectCode);
      const src = course || sess || {};
      const meta = findSlotMeta(log.periodOrBlock, Boolean(log.isSessional));
      items.push({
        subjectCode: log.subjectCode,
        title: src.title || log.subjectCode,
        teacher: [src.teacher1, src.teacher2].filter(Boolean).join(" / "),
        periodOrBlock: log.periodOrBlock,
        timeLabel: meta.label,
        startMinutes: meta.startMinutes,
        isSessional: Boolean(log.isSessional),
        isExtraLog: true,
      });
    }
  }

  items.sort((a, b) => a.startMinutes - b.startMinutes);
  return items;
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

function renderWeekDropdown() {
  const activeWeek = getCurrentActiveWeek(state.semesterConfig);
  if (!selectedWeek || selectedWeek < 1 || selectedWeek > activeWeek) {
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
      <button type="button" class="week-option ${w === selectedWeek ? "active" : ""}" data-week="${w}" role="option">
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

function renderCalendarRibbon() {
  const container = document.getElementById("calendar-ribbon");
  container.innerHTML = DAYS.map((day) => {
    const dObj = getDateForWeekAndDay(selectedWeek, day, state.semesterConfig);
    const slots = getRoutineForDay(day, dObj);
    const isHoliday = HOLIDAY_DAYS.has(day) || isInMidBreak(dObj, state.semesterConfig);
    const dots = slots.slice(0, 4).map(() => `<span class="cal-dot"></span>`).join("");
    return `
      <button type="button" class="cal-day-pill ${day === selectedDay ? "active" : ""} ${isHoliday ? "holiday" : ""}" data-day="${day}">
        <span class="cal-day-name">${day.slice(0, 3)}</span>
        <span class="cal-day-num">${dObj.getDate()}</span>
        <span class="cal-day-dots">${dots}</span>
      </button>
    `;
  }).join("");

  container.querySelectorAll(".cal-day-pill").forEach((btn) => {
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
    body: JSON.stringify({ subjectCode, date, periodOrBlock, isSessional, status: statusToSend }),
  });
  state = await res.json();
  renderAll();
}

function renderAll() {
  if (!state) return;
  renderWeekDropdown();
  renderCalendarRibbon();

  const dateObj = getDateForWeekAndDay(selectedWeek, selectedDay, state.semesterConfig);
  const dateStr = formatDate(dateObj);
  const routine = getRoutineWithLoggedExtras(selectedDay, dateObj);
  const logs = state.attendanceLogs || [];

  let present = 0;
  let absent = 0;
  let cancelled = 0;
  let unmarked = 0;
  for (const item of routine) {
    const log = logs.find(
      (l) => l.subjectCode === item.subjectCode && l.date === dateStr && l.periodOrBlock === item.periodOrBlock
    );
    if (log?.status === "Present") present++;
    else if (log?.status === "Absent") absent++;
    else if (log?.status === "Cancelled") cancelled++;
    else unmarked++;
  }

  const dueTasks = (state.tasks || []).filter((t) => t.dueDate === dateStr);
  const dueCts = (state.ctRoutine || []).filter((ct) => ct.date === dateStr);

  document.getElementById("planner-date-heading").textContent =
    `${selectedDay}, ${dateObj.toLocaleDateString("en-US", { month: "long", day: "numeric" })}`;
  document.getElementById("routine-page-sub").textContent =
    `Week ${selectedWeek} · ${dateStr} · ${routine.length} scheduled slot${routine.length === 1 ? "" : "s"}`;

  // Banner with stats & due chips
  const dueChips = [
    ...dueCts.map((ct) => `<span class="badge badge-info">CT: ${escapeHtml(ct.courseCode)} CT${ct.ctNumber}</span>`),
    ...dueTasks.map((t) => `<span class="badge ${t.isCompleted ? "badge-good" : "badge-warn"}">Task: ${escapeHtml(t.title)}</span>`),
  ].join("");

  document.getElementById("day-banner").innerHTML = `
    <div class="day-banner-stats">
      <span class="badge badge-good">${present} Present</span>
      <span class="badge badge-bad">${absent} Absent</span>
      ${cancelled > 0 ? `<span class="badge badge-warn">${cancelled} Cancelled</span>` : ""}
      <span class="badge badge-neutral">${unmarked} Unmarked</span>
    </div>
    <div class="day-banner-due">
      ${dueChips || `<span class="stack-meta">No CTs or tasks due on ${dateStr}</span>`}
    </div>
  `;

  // Vertical Time-Rail
  const timeline = document.getElementById("timeline-list");
  if (routine.length === 0 && HOLIDAY_DAYS.has(selectedDay)) {
    timeline.innerHTML = `<div class="empty-state">${escapeHtml(selectedDay)} is a weekly holiday (Thu–Fri). Enjoy your day off!</div>`;
    return;
  }
  if (routine.length === 0 && isInMidBreak(dateObj, state.semesterConfig)) {
    timeline.innerHTML = `<div class="empty-state">Mid-Break week — no classes scheduled.</div>`;
    return;
  }
  if (routine.length === 0) {
    timeline.innerHTML = `<div class="empty-state">No classes or labs scheduled for ${escapeHtml(selectedDay)}, ${dateStr}.</div>`;
    return;
  }

  let breakInserted = false;
  const rows = [];
  for (const item of routine) {
    if (!breakInserted && item.startMinutes >= 10 * 60 + 50) {
      rows.push(`
        <div class="rail-row">
          <div class="rail-time">10:30 AM<span>10:50 AM</span></div>
          <div class="rail-spine"><span class="rail-node break-node"></span></div>
          <div class="rail-break-pill"><span>☕ Mid-Morning Break</span><span>20 min</span></div>
        </div>
      `);
      breakInserted = true;
    }

    const [startTime, endTime] = item.timeLabel.split("–").map((s) => s.trim());
    const log = logs.find(
      (l) => l.subjectCode === item.subjectCode && l.date === dateStr && l.periodOrBlock === item.periodOrBlock
    );
    const status = log?.status || "";
    const allowed = canLogSlot(dateStr, item.startMinutes);
    const disabledAttr = allowed ? "" : 'disabled title="Cannot log future or unstarted class"';

    rows.push(`
      <div class="rail-row">
        <div class="rail-time">${escapeHtml(startTime)}<span>${escapeHtml(endTime || "")}</span></div>
        <div class="rail-spine"><span class="rail-node ${item.isSessional ? "lab" : ""}"></span></div>
        <div class="rail-card ${item.isSessional ? "lab" : ""}">
          <div>
            <div class="rail-card-title">${escapeHtml(item.subjectCode)} — ${escapeHtml(item.title)}</div>
            <div class="rail-card-meta">${escapeHtml(item.periodOrBlock)} · ${escapeHtml(item.teacher || "Instructor TBA")}${item.isSessional ? " · Lab Block" : ""}</div>
          </div>
          <div class="routine-actions">
            <button type="button" ${disabledAttr} class="pill-btn ${status === "Present" ? "active-present" : ""}"
              data-code="${escapeHtml(item.subjectCode)}" data-slot="${escapeHtml(item.periodOrBlock)}"
              data-sessional="${item.isSessional}" data-action="Present">Present</button>
            <button type="button" ${disabledAttr} class="pill-btn ${status === "Absent" ? "active-absent" : ""}"
              data-code="${escapeHtml(item.subjectCode)}" data-slot="${escapeHtml(item.periodOrBlock)}"
              data-sessional="${item.isSessional}" data-action="Absent">Absent</button>
            <button type="button" ${disabledAttr} class="pill-btn ${status === "Cancelled" ? "active-cancelled" : ""}"
              data-code="${escapeHtml(item.subjectCode)}" data-slot="${escapeHtml(item.periodOrBlock)}"
              data-sessional="${item.isSessional}" data-action="Cancelled">Cancelled</button>
          </div>
        </div>
      </div>
    `);
  }

  timeline.innerHTML = rows.join("");
  timeline.querySelectorAll(".pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setAttendance(btn.dataset.code, dateStr, btn.dataset.slot, btn.dataset.sessional === "true", btn.dataset.action);
    });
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
}

async function boot() {
  initTheme();
  initControls();
  const res = await fetch("/api/state");
  state = await res.json();
  renderAll();
}

boot();

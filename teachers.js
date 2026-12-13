const THEME_KEY = "atracker_theme_v1";
let state = null;
let searchQuery = "";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(name) {
  const parts = String(name || "")
    .replace(/\b(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s*/gi, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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

function buildFacultyList() {
  const map = new Map();
  const profiles = new Map((state.facultyProfiles || []).map((p) => [p.name, p]));

  function ensureTeacher(name) {
    const clean = String(name || "").trim();
    if (!clean) return null;
    if (!map.has(clean)) {
      const prof = profiles.get(clean) || {};
      map.set(clean, {
        name: clean,
        photoUrl: prof.photoUrl || "",
        profileUrl: prof.profileUrl || "",
        designation: prof.designation || "",
        email: prof.email || "",
        courses: [],
        cts: [],
      });
    }
    return map.get(clean);
  }

  for (const c of state.courses || []) {
    for (const tName of [c.teacher1, c.teacher2]) {
      const t = ensureTeacher(tName);
      if (t) {
        t.courses.push({
          code: c.code,
          title: c.title,
          kind: "Theory",
          schedule: c.scheduleSlots || "Schedule TBA",
        });
      }
    }
  }

  for (const s of state.sessionals || []) {
    for (const tName of [s.teacher1, s.teacher2]) {
      const t = ensureTeacher(tName);
      if (t) {
        t.courses.push({
          code: s.code,
          title: s.title,
          kind: "Sessional",
          schedule: `${s.dayOfWeek} · Block ${s.labBlock} (${s.repeatType})`,
        });
      }
    }
  }

  for (const ct of state.ctRoutine || []) {
    const t = ensureTeacher(ct.teacherName);
    if (t) {
      t.cts.push(ct);
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function openEditModal(teacher) {
  document.getElementById("faculty-modal-title").textContent = teacher.name;
  document.getElementById("fac-name").value = teacher.name;
  document.getElementById("fac-designation").value = teacher.designation || "";
  document.getElementById("fac-photo").value = teacher.photoUrl || "";
  document.getElementById("fac-url").value = teacher.profileUrl || "";
  document.getElementById("fac-email").value = teacher.email || "";
  document.getElementById("faculty-modal").classList.remove("hidden");
}

function renderFaculty() {
  const all = buildFacultyList();
  const q = searchQuery.trim().toLowerCase();
  const filtered = q
    ? all.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.designation.toLowerCase().includes(q) ||
          t.courses.some((c) => c.code.toLowerCase().includes(q) || c.title.toLowerCase().includes(q))
      )
    : all;

  document.getElementById("faculty-count-badge").textContent = `${filtered.length} instructor${filtered.length === 1 ? "" : "s"}`;
  document.getElementById("faculty-sub").textContent =
    `${all.length} faculty members linked to ${(state.courses || []).length} courses & ${(state.sessionals || []).length} labs`;
  document.getElementById("search-key-btn").textContent =
    state._meta?.hasSerperKey ? "Search Key ✓" : "Set Search Key";

  const grid = document.getElementById("faculty-grid");
  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-state">No matching faculty found.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((t) => {
      const avatarHtml = t.photoUrl
        ? `<img src="${escapeHtml(t.photoUrl)}" alt="${escapeHtml(t.name)}" referrerpolicy="no-referrer" onerror="this.remove();" />`
        : escapeHtml(getInitials(t.name));

      const courseHtml = t.courses
        .map(
          (c) => `
          <div class="faculty-course-pill">
            <strong>${escapeHtml(c.code)}</strong> · ${escapeHtml(c.title)}
            <div class="stack-meta">${escapeHtml(c.kind)} · ${escapeHtml(c.schedule)}</div>
          </div>
        `
        )
        .join("");

      const webBtn = t.profileUrl
        ? `<a href="${escapeHtml(t.profileUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-small">Visit Webpage ↗</a>`
        : `<button type="button" class="btn btn-secondary btn-small" disabled title="Click Edit to attach personal webpage">No Webpage Set</button>`;

      return `
        <article class="faculty-card">
          <div class="faculty-head">
            <div class="faculty-avatar">${avatarHtml}</div>
            <div>
              <div class="faculty-name">${escapeHtml(t.name)}</div>
              <div class="faculty-role">${escapeHtml(t.designation || "Course Instructor")}</div>
              ${t.email ? `<div class="stack-meta">${escapeHtml(t.email)}</div>` : ""}
            </div>
          </div>

          <div class="faculty-courses">${courseHtml}</div>

          ${t.cts.length ? `<div class="stack-meta">Assigned CTs: ${t.cts.map((ct) => `${escapeHtml(ct.courseCode)} CT${ct.ctNumber}`).join(", ")}</div>` : ""}

          <div class="faculty-actions">
            ${webBtn}
            <button type="button" class="btn btn-secondary btn-small edit-fac-btn" data-name="${escapeHtml(t.name)}">Edit</button>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll(".edit-fac-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const teacher = all.find((t) => t.name === btn.dataset.name);
      if (teacher) openEditModal(teacher);
    });
  });
}

function initControls() {
  document.getElementById("faculty-search").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    renderFaculty();
  });

  const modal = document.getElementById("faculty-modal");
  document.getElementById("close-faculty-modal").addEventListener("click", () => modal.classList.add("hidden"));
  document.getElementById("cancel-faculty-btn").addEventListener("click", () => modal.classList.add("hidden"));

  const keyModal = document.getElementById("key-modal");
  document.getElementById("search-key-btn").addEventListener("click", () => keyModal.classList.remove("hidden"));
  document.getElementById("close-key-modal").addEventListener("click", () => keyModal.classList.add("hidden"));
  document.getElementById("cancel-key-btn").addEventListener("click", () => keyModal.classList.add("hidden"));

  document.getElementById("key-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const key = document.getElementById("serper-key-input").value.trim();
    if (!key) return;
    const res = await fetch("/api/faculty/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serperApiKey: key }),
    });
    state = await res.json();
    keyModal.classList.add("hidden");
    renderFaculty();
  });

  document.getElementById("auto-fill-btn").addEventListener("click", async () => {
    if (!state._meta?.hasSerperKey) {
      keyModal.classList.remove("hidden");
      return;
    }
    const btn = document.getElementById("auto-fill-btn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Searching RUET...";
    try {
      const res = await fetch("/api/faculty/auto-fill", { method: "POST", body: "{}" });
      const data = await res.json();
      if (res.ok) {
        state = data;
        renderFaculty();
        btn.textContent = `Filled ${data.autoFilledCount || 0} ✓`;
      } else {
        btn.textContent = "Error";
      }
    } finally {
      btn.disabled = false;
      setTimeout(() => (btn.textContent = orig), 1800);
    }
  });

  document.getElementById("faculty-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await fetch("/api/faculty", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: document.getElementById("fac-name").value,
        designation: document.getElementById("fac-designation").value,
        photoUrl: document.getElementById("fac-photo").value,
        profileUrl: document.getElementById("fac-url").value,
        email: document.getElementById("fac-email").value,
      }),
    });
    state = await res.json();
    modal.classList.add("hidden");
    renderFaculty();
  });
}

async function boot() {
  initTheme();
  initControls();
  const res = await fetch("/api/state");
  state = await res.json();
  renderFaculty();
}

boot();

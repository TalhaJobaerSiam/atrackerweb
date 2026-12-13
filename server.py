import json
import os
import re
import secrets
import sqlite3
import threading
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("ATRACKER_DB_PATH", str(BASE_DIR / "atracker.db")))
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
CONFIG_PATH = BASE_DIR / "server_config.json"
UPSTASH_KEY = "atracker_snapshot_v1"


def load_or_create_config():
    env_token = os.environ.get("ATRACKER_API_TOKEN", "").strip()
    env_serper = os.environ.get("SERPER_API_KEY", "").strip()
    if CONFIG_PATH.exists():
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            cfg = json.load(f)
    else:
        cfg = {
            "apiToken": env_token or f"atrk_{secrets.token_urlsafe(24)}",
            "serperApiKey": env_serper,
            "port": 8080,
        }
        try:
            with open(CONFIG_PATH, "w", encoding="utf-8") as f:
                json.dump(cfg, f, indent=2)
        except OSError:
            pass
    if env_token:
        cfg["apiToken"] = env_token
    if env_serper:
        cfg["serperApiKey"] = env_serper
    return cfg


def save_config(cfg):
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except OSError:
        pass


CONFIG = load_or_create_config()


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS courses (
                code TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                teacher1 TEXT DEFAULT '',
                teacher2 TEXT DEFAULT '',
                targetPercentage INTEGER DEFAULT 75,
                scheduleSlots TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS sessionals (
                code TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                teacher1 TEXT DEFAULT '',
                teacher2 TEXT DEFAULT '',
                dayOfWeek TEXT NOT NULL,
                labBlock INTEGER NOT NULL,
                repeatType TEXT DEFAULT 'Every Week',
                customDates TEXT DEFAULT '',
                startDate TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS attendance_logs (
                subjectCode TEXT NOT NULL,
                date TEXT NOT NULL,
                periodOrBlock TEXT NOT NULL,
                status TEXT NOT NULL,
                isSessional INTEGER DEFAULT 0,
                timestamp INTEGER DEFAULT 0,
                PRIMARY KEY (subjectCode, date, periodOrBlock)
            );

            CREATE TABLE IF NOT EXISTS academic_tasks (
                mergeKey TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                subjectCode TEXT NOT NULL,
                dueDate TEXT NOT NULL,
                isCompleted INTEGER DEFAULT 0,
                timestamp INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS ct_routine (
                id TEXT PRIMARY KEY,
                courseCode TEXT NOT NULL,
                courseTitle TEXT DEFAULT '',
                teacherIndex INTEGER DEFAULT 1,
                teacherName TEXT DEFAULT '',
                ctNumber INTEGER DEFAULT 1,
                date TEXT DEFAULT '',
                classPeriod TEXT DEFAULT '',
                syllabus TEXT DEFAULT '',
                isCompleted INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS metrics (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS faculty_profiles (
                name TEXT PRIMARY KEY,
                photoUrl TEXT DEFAULT '',
                profileUrl TEXT DEFAULT '',
                designation TEXT DEFAULT '',
                email TEXT DEFAULT ''
            );
            """
        )

        conn.execute("INSERT OR REPLACE INTO metrics (key, value) VALUES ('initialized', '1')")
    restore_from_upstash_if_empty()


def _upstash_creds():
    url = os.environ.get("UPSTASH_REDIS_REST_URL", "").strip().rstrip("/")
    token = os.environ.get("UPSTASH_REDIS_REST_TOKEN", "").strip()
    return url, token


def save_to_upstash():
    url, token = _upstash_creds()
    if not url or not token:
        return
    try:
        snapshot = export_payload(include_meta=True)
        snapshot.pop("_meta", None)
        req = urllib.request.Request(
            f"{url}/set/{UPSTASH_KEY}",
            data=json.dumps(snapshot).encode("utf-8"),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=8)
    except Exception:
        pass


def restore_from_upstash_if_empty():
    url, token = _upstash_creds()
    if not url or not token:
        return
    with get_db() as conn:
        has_data = (
            conn.execute("SELECT COUNT(*) FROM courses").fetchone()[0] > 0
            or conn.execute("SELECT COUNT(*) FROM attendance_logs").fetchone()[0] > 0
            or conn.execute("SELECT COUNT(*) FROM faculty_profiles").fetchone()[0] > 0
        )
    if has_data:
        return
    try:
        req = urllib.request.Request(
            f"{url}/get/{UPSTASH_KEY}",
            headers={"Authorization": f"Bearer {token}"},
        )
        res = json.loads(urllib.request.urlopen(req, timeout=8).read().decode("utf-8"))
        raw = res.get("result")
        if not raw:
            return
        data = json.loads(raw) if isinstance(raw, str) else raw
        if isinstance(data, dict):
            apply_push_payload(data, replace_all=True, sync_cloud=False)
            with get_db() as conn:
                for fp in data.get("facultyProfiles", []):
                    name = str(fp.get("name", "")).strip()
                    if not name:
                        continue
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO faculty_profiles (name, photoUrl, profileUrl, designation, email)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (
                            name,
                            fp.get("photoUrl", ""),
                            fp.get("profileUrl", ""),
                            fp.get("designation", ""),
                            fp.get("email", ""),
                        ),
                    )
    except Exception:
        pass


def seed_demo_data(conn):
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    conn.execute(
        "INSERT OR REPLACE INTO metrics (key, value) VALUES (?, ?)",
        (
            "semesterConfig",
            json.dumps(
                {
                    "semesterStartDate": "2026-10-03",
                    "midBreakStartDate": "2026-11-21",
                }
            ),
        ),
    )
    conn.execute(
        "INSERT OR REPLACE INTO metrics (key, value) VALUES (?, ?)",
        ("lastSyncMillis", "0"),
    )

    courses = [
        ("CSE 311", "Database Systems", "Dr. Rahman", "Ms. Tasnim", 75, "Saturday-1,Monday-3,Wednesday-2"),
        ("CSE 313", "Operating Systems", "Prof. Karim", "", 75, "Sunday-2,Tuesday-1,Wednesday-4"),
        ("EEE 315", "Microprocessors", "Dr. Hasan", "Mr. Nafis", 75, "Saturday-4,Monday-1,Tuesday-5"),
        ("HUM 317", "Engineering Economics", "Ms. Farhana", "", 75, "Sunday-5,Wednesday-1"),
    ]
    conn.executemany(
        """
        INSERT OR REPLACE INTO courses (code, title, teacher1, teacher2, targetPercentage, scheduleSlots)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        courses,
    )

    sessionals = [
        ("CSE 312", "Database Systems Lab", "Dr. Rahman", "Ms. Tasnim", "Sunday", 1, "Every Week", "", "2026-10-03"),
        ("CSE 314", "Operating Systems Lab", "Prof. Karim", "", "Tuesday", 2, "Every 2 Weeks", "", "2026-10-03"),
    ]
    conn.executemany(
        """
        INSERT OR REPLACE INTO sessionals
        (code, title, teacher1, teacher2, dayOfWeek, labBlock, repeatType, customDates, startDate)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        sessionals,
    )

    logs = [
        ("CSE 311", "2026-12-05", "1st Period", "Present", 0, now_ms),
        ("CSE 311", "2026-12-07", "3rd Period", "Present", 0, now_ms),
        ("CSE 311", "2026-12-09", "2nd Period", "Absent", 0, now_ms),
        ("CSE 311", "2026-12-12", "1st Period", "Present", 0, now_ms),
        ("CSE 313", "2026-12-06", "2nd Period", "Present", 0, now_ms),
        ("CSE 313", "2026-12-08", "1st Period", "Absent", 0, now_ms),
        ("CSE 313", "2026-12-09", "4th Period", "Absent", 0, now_ms),
        ("EEE 315", "2026-12-05", "4th Period", "Present", 0, now_ms),
        ("EEE 315", "2026-12-07", "1st Period", "Present", 0, now_ms),
        ("EEE 315", "2026-12-08", "5th Period", "Cancelled", 0, now_ms),
        ("HUM 317", "2026-12-06", "5th Period", "Present", 0, now_ms),
        ("HUM 317", "2026-12-09", "1st Period", "Present", 0, now_ms),
        ("CSE 312", "2026-12-06", "Block 1", "Present", 1, now_ms),
        ("CSE 314", "2026-12-08", "Block 2", "Present", 1, now_ms),
    ]
    conn.executemany(
        """
        INSERT OR REPLACE INTO attendance_logs
        (subjectCode, date, periodOrBlock, status, isSessional, timestamp)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        logs,
    )

    tasks = [
        ("er diagram normalization|CSE 311|2026-12-15", "ER Diagram Normalization", "CSE 311", "2026-12-15", 1, now_ms),
        ("cpu scheduling lab report|CSE 314|2026-12-16", "CPU Scheduling Lab Report", "CSE 314", "2026-12-16", 0, now_ms),
        ("8086 assembly worksheet|EEE 315|2026-12-18", "8086 Assembly Worksheet", "EEE 315", "2026-12-18", 0, now_ms),
    ]
    conn.executemany(
        """
        INSERT OR REPLACE INTO academic_tasks
        (mergeKey, title, subjectCode, dueDate, isCompleted, timestamp)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        tasks,
    )

    cts = [
        ("CSE 311_T1_CT1", "CSE 311", "Database Systems", 1, "Dr. Rahman", 1, "2026-12-14", "1st Period", "Ch 1-3: ER Model & Relational Algebra", 0),
        ("CSE 313_T1_CT1", "CSE 313", "Operating Systems", 1, "Prof. Karim", 1, "2026-12-10", "2nd Period", "Processes, Threads & Scheduling", 1),
        ("EEE 315_T2_CT1", "EEE 315", "Microprocessors", 2, "Mr. Nafis", 1, "2026-12-17", "5th Period", "8086 Architecture & Pinout", 0),
    ]
    conn.executemany(
        """
        INSERT OR REPLACE INTO ct_routine
        (id, courseCode, courseTitle, teacherIndex, teacherName, ctNumber, date, classPeriod, syllabus, isCompleted)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        cts,
    )


def make_task_key(title, subject_code, due_date):
    return f"{title.strip().lower()}|{subject_code.strip().upper()}|{due_date.strip()}"


def export_payload(include_meta=True):
    with get_db() as conn:
        sem_row = conn.execute("SELECT value FROM metrics WHERE key = 'semesterConfig'").fetchone()
        sync_row = conn.execute("SELECT value FROM metrics WHERE key = 'lastSyncMillis'").fetchone()

        semester_config = json.loads(sem_row["value"]) if sem_row else {
            "semesterStartDate": "",
            "midBreakStartDate": "",
        }
        last_sync = int(sync_row["value"]) if sync_row else 0

        courses = [
            dict(r)
            for r in conn.execute(
                "SELECT code, title, teacher1, teacher2, targetPercentage, scheduleSlots FROM courses ORDER BY code"
            ).fetchall()
        ]
        sessionals = [
            dict(r)
            for r in conn.execute(
                "SELECT code, title, teacher1, teacher2, dayOfWeek, labBlock, repeatType, customDates, startDate FROM sessionals ORDER BY code"
            ).fetchall()
        ]
        logs = [
            {
                "subjectCode": r["subjectCode"],
                "date": r["date"],
                "periodOrBlock": r["periodOrBlock"],
                "status": r["status"],
                "isSessional": bool(r["isSessional"]),
                "timestamp": r["timestamp"],
            }
            for r in conn.execute(
                "SELECT subjectCode, date, periodOrBlock, status, isSessional, timestamp FROM attendance_logs ORDER BY date DESC, periodOrBlock"
            ).fetchall()
        ]
        tasks = [
            {
                "title": r["title"],
                "subjectCode": r["subjectCode"],
                "dueDate": r["dueDate"],
                "isCompleted": bool(r["isCompleted"]),
            }
            for r in conn.execute(
                "SELECT title, subjectCode, dueDate, isCompleted FROM academic_tasks ORDER BY dueDate ASC"
            ).fetchall()
        ]
        ct_routine = [
            {
                "id": r["id"],
                "courseCode": r["courseCode"],
                "courseTitle": r["courseTitle"],
                "teacherIndex": r["teacherIndex"],
                "teacherName": r["teacherName"],
                "ctNumber": r["ctNumber"],
                "date": r["date"],
                "classPeriod": r["classPeriod"],
                "syllabus": r["syllabus"],
                "isCompleted": bool(r["isCompleted"]),
            }
            for r in conn.execute(
                "SELECT id, courseCode, courseTitle, teacherIndex, teacherName, ctNumber, date, classPeriod, syllabus, isCompleted FROM ct_routine ORDER BY date ASC"
            ).fetchall()
        ]

    payload = {
        "app": "ATRACKER",
        "schemaVersion": 1,
        "exportedAtMillis": int(datetime.now(timezone.utc).timestamp() * 1000),
        "semesterConfig": semester_config,
        "courses": courses,
        "sessionals": sessionals,
        "attendanceLogs": logs,
        "tasks": tasks,
        "ctRoutine": ct_routine,
    }
    if include_meta:
        with get_db() as conn:
            faculty_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT name, photoUrl, profileUrl, designation, email FROM faculty_profiles ORDER BY name"
                ).fetchall()
            ]
        payload["facultyProfiles"] = faculty_rows
        payload["_meta"] = {
            "lastSyncMillis": last_sync,
            "apiToken": CONFIG["apiToken"],
            "hasSerperKey": bool(CONFIG.get("serperApiKey")),
            "hasUpstash": bool(_upstash_creds()[0] and _upstash_creds()[1]),
        }
    return payload


def serper_request(endpoint, query, api_key):
    req = urllib.request.Request(
        f"https://google.serper.dev/{endpoint}",
        data=json.dumps({"q": query, "num": 5}).encode("utf-8"),
        headers={"X-API-KEY": api_key, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _force_https_ruet(url):
    if url and url.startswith("http://") and "ruet.ac.bd" in url:
        return "https://" + url[len("http://"):]
    return url


def auto_lookup_ruet_teacher(name, dept_hint="", api_key=""):
    if not api_key or not name:
        return None
    clean_name = re.sub(r"\b(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s*", "", name, flags=re.I).strip()
    dept = re.match(r"^[A-Za-z]+", dept_hint or "")
    dept_str = dept.group(0) if dept else ""
    queries = [f'site:ruet.ac.bd "{clean_name}" {dept_str}'.strip(), f"site:ruet.ac.bd {clean_name}"]

    profile_url = ""
    designation = ""
    photo_url = ""
    email = ""

    for q in queries:
        try:
            web_res = serper_request("search", q, api_key)
            organic = web_res.get("organic", [])
            if organic:
                top = organic[0]
                profile_url = _force_https_ruet(top.get("link", ""))
                snippet = top.get("snippet", "")
                for role in ("Professor", "Associate Professor", "Assistant Professor", "Lecturer"):
                    if role.lower() in snippet.lower() or role.lower() in top.get("title", "").lower():
                        designation = role + (f", {dept_str.upper()}" if dept_str else ", RUET")
                        break
                em = re.search(r"[A-Za-z0-9._%+-]+@ruet\.ac\.bd", snippet)
                if em:
                    email = em.group(0)
                break
        except Exception:
            pass

    try:
        img_res = serper_request("images", f'site:ruet.ac.bd {clean_name}', api_key)
        images = img_res.get("images", [])
        if images:
            photo_url = _force_https_ruet(images[0].get("imageUrl", ""))
    except Exception:
        pass

    if not profile_url and not photo_url:
        return None
    return {
        "name": name,
        "photoUrl": photo_url,
        "profileUrl": profile_url,
        "designation": designation,
        "email": email,
    }


def auto_fill_missing_faculty(limit=10):
    api_key = CONFIG.get("serperApiKey", "").strip()
    if not api_key:
        return 0
    updated = 0
    with get_db() as conn:
        existing = {
            r["name"]: dict(r)
            for r in conn.execute("SELECT name, profileUrl, photoUrl FROM faculty_profiles").fetchall()
        }
        teachers = {}
        for row in conn.execute("SELECT code, teacher1, teacher2 FROM courses").fetchall():
            for t in (row["teacher1"], row["teacher2"]):
                if t and t.strip():
                    teachers.setdefault(t.strip(), row["code"])
        for row in conn.execute("SELECT code, teacher1, teacher2 FROM sessionals").fetchall():
            for t in (row["teacher1"], row["teacher2"]):
                if t and t.strip():
                    teachers.setdefault(t.strip(), row["code"])

        for name, code in teachers.items():
            if updated >= limit:
                break
            cur = existing.get(name)
            if cur and cur.get("profileUrl"):
                continue
            found = auto_lookup_ruet_teacher(name, code, api_key)
            if found:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO faculty_profiles (name, photoUrl, profileUrl, designation, email)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        name,
                        found["photoUrl"],
                        found["profileUrl"],
                        found["designation"],
                        found["email"],
                    ),
                )
                updated += 1
    if updated > 0:
        save_to_upstash()
    return updated


def apply_push_payload(data, replace_all=False, sync_cloud=True):
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    with get_db() as conn:
        if replace_all:
            conn.executescript(
                """
                DELETE FROM courses;
                DELETE FROM sessionals;
                DELETE FROM attendance_logs;
                DELETE FROM academic_tasks;
                DELETE FROM ct_routine;
                """
            )

        if isinstance(data.get("semesterConfig"), dict):
            conn.execute(
                "INSERT OR REPLACE INTO metrics (key, value) VALUES (?, ?)",
                ("semesterConfig", json.dumps(data["semesterConfig"])),
            )

        for c in data.get("courses", []):
            code = str(c.get("code", "")).strip().upper()
            if not code:
                continue
            conn.execute(
                """
                INSERT OR REPLACE INTO courses (code, title, teacher1, teacher2, targetPercentage, scheduleSlots)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    code,
                    c.get("title", code),
                    c.get("teacher1", ""),
                    c.get("teacher2", ""),
                    int(c.get("targetPercentage", 75)),
                    c.get("scheduleSlots", ""),
                ),
            )

        for s in data.get("sessionals", []):
            code = str(s.get("code", "")).strip().upper()
            if not code:
                continue
            conn.execute(
                """
                INSERT OR REPLACE INTO sessionals
                (code, title, teacher1, teacher2, dayOfWeek, labBlock, repeatType, customDates, startDate)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    code,
                    s.get("title", code),
                    s.get("teacher1", ""),
                    s.get("teacher2", ""),
                    s.get("dayOfWeek", "Saturday"),
                    int(s.get("labBlock", 1)),
                    s.get("repeatType", "Every Week"),
                    s.get("customDates", ""),
                    s.get("startDate", ""),
                ),
            )

        for log in data.get("attendanceLogs", []):
            code = str(log.get("subjectCode", "")).strip().upper()
            date = str(log.get("date", "")).strip()
            slot = str(log.get("periodOrBlock", "")).strip()
            status = str(log.get("status", "Present")).strip()
            if not code or not date or not slot:
                continue
            conn.execute(
                """
                INSERT OR REPLACE INTO attendance_logs
                (subjectCode, date, periodOrBlock, status, isSessional, timestamp)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    code,
                    date,
                    slot,
                    status,
                    1 if log.get("isSessional") else 0,
                    int(log.get("timestamp") or now_ms),
                ),
            )

        for t in data.get("tasks", []):
            title = str(t.get("title", "")).strip()
            code = str(t.get("subjectCode", "")).strip().upper()
            due_date = str(t.get("dueDate", "")).strip()
            if not title or not code:
                continue
            mkey = make_task_key(title, code, due_date)
            conn.execute(
                """
                INSERT OR REPLACE INTO academic_tasks
                (mergeKey, title, subjectCode, dueDate, isCompleted, timestamp)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (mkey, title, code, due_date, 1 if t.get("isCompleted") else 0, now_ms),
            )

        for ct in data.get("ctRoutine", []):
            cid = str(ct.get("id", "")).strip()
            if not cid:
                continue
            conn.execute(
                """
                INSERT OR REPLACE INTO ct_routine
                (id, courseCode, courseTitle, teacherIndex, teacherName, ctNumber, date, classPeriod, syllabus, isCompleted)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cid,
                    str(ct.get("courseCode", "")).strip().upper(),
                    ct.get("courseTitle", ""),
                    int(ct.get("teacherIndex", 1)),
                    ct.get("teacherName", ""),
                    int(ct.get("ctNumber", 1)),
                    ct.get("date", ""),
                    ct.get("classPeriod", ""),
                    ct.get("syllabus", ""),
                    1 if ct.get("isCompleted") else 0,
                ),
            )

        if replace_all:
            conn.execute(
                """
                DELETE FROM faculty_profiles
                WHERE name NOT IN (
                    SELECT teacher1 FROM courses WHERE teacher1 != ''
                    UNION SELECT teacher2 FROM courses WHERE teacher2 != ''
                    UNION SELECT teacher1 FROM sessionals WHERE teacher1 != ''
                    UNION SELECT teacher2 FROM sessionals WHERE teacher2 != ''
                    UNION SELECT teacherName FROM ct_routine WHERE teacherName != ''
                )
                """
            )
        conn.execute(
            "INSERT OR REPLACE INTO metrics (key, value) VALUES (?, ?)",
            ("lastSyncMillis", str(now_ms)),
        )
    if sync_cloud:
        save_to_upstash()
        threading.Thread(target=auto_fill_missing_faculty, daemon=True).start()
    return now_ms


class AtrackerHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send_json(self, status, obj):
        body = json.dumps(obj, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def _extract_token(self):
        auth = self.headers.get("Authorization", "")
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        api_key = self.headers.get("X-API-Key", "")
        if api_key:
            return api_key.strip()
        for name, val in self.headers.items():
            if name.lower() in ("x-atracker-key", "x-auth-token", "api-key") and val:
                return val.strip()
        return ""

    def _is_authorized(self):
        return secrets.compare_digest(self._extract_token(), CONFIG["apiToken"])

    def _serve_static(self, rel_path):
        if rel_path == "/" or rel_path == "":
            rel_path = "/index.html"
        target = (BASE_DIR / rel_path.lstrip("/")).resolve()
        if not str(target).startswith(str(BASE_DIR)) or not target.is_file():
            self.send_error(404, "Not Found")
            return
        ext = target.suffix.lower()
        mime = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
        }.get(ext, "application/octet-stream")
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        # Public lightweight keep-alive ping (no auth required)
        if path == "/ping":
            return self._send_json(200, {"ok": True, "app": "atrackerweb"})

        # ATRACKER App REST Endpoints (Token-Protected)
        if path == "/health":
            if not self._is_authorized():
                return self._send_json(401, {"ok": False, "error": "Invalid or missing API token"})
            return self._send_json(200, {"ok": True, "app": "ATRACKER-Web", "schemaVersion": 1})

        if path == "/sync/pull":
            if not self._is_authorized():
                return self._send_json(401, {"ok": False, "error": "Invalid or missing API token"})
            return self._send_json(200, export_payload(include_meta=False))

        # Local Web UI Endpoints
        if path == "/api/state":
            return self._send_json(200, export_payload(include_meta=True))

        return self._serve_static(path)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json()
        except Exception as exc:
            return self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})

        # ATRACKER App Sync Push (Token-Protected)
        if path == "/sync/push":
            if not self._is_authorized():
                return self._send_json(401, {"ok": False, "error": "Invalid or missing API token"})
            synced_at = apply_push_payload(body, replace_all=True)
            return self._send_json(200, {"ok": True, "syncedAtMillis": synced_at})

        # Local Web UI Mutations
        if path == "/api/attendance":
            code = str(body.get("subjectCode", "")).strip().upper()
            date = str(body.get("date", "")).strip()
            slot = str(body.get("periodOrBlock", "")).strip()
            status = body.get("status")
            is_sessional = 1 if body.get("isSessional") else 0
            now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)

            with get_db() as conn:
                if status in (None, "", "None"):
                    conn.execute(
                        "DELETE FROM attendance_logs WHERE subjectCode=? AND date=? AND periodOrBlock=?",
                        (code, date, slot),
                    )
                else:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO attendance_logs
                        (subjectCode, date, periodOrBlock, status, isSessional, timestamp)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (code, date, slot, status, is_sessional, now_ms),
                    )
            save_to_upstash()
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/tasks":
            title = str(body.get("title", "")).strip()
            code = str(body.get("subjectCode", "")).strip().upper()
            due_date = str(body.get("dueDate", "")).strip()
            is_completed = 1 if body.get("isCompleted") else 0
            now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
            if not title or not code:
                return self._send_json(400, {"ok": False, "error": "title and subjectCode are required"})
            mkey = make_task_key(title, code, due_date)
            with get_db() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO academic_tasks
                    (mergeKey, title, subjectCode, dueDate, isCompleted, timestamp)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (mkey, title, code, due_date, is_completed, now_ms),
                )
            save_to_upstash()
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/ct":
            cid = str(body.get("id", "")).strip()
            if not cid:
                cid = f"{body.get('courseCode', 'COURSE').upper()}_T{body.get('teacherIndex', 1)}_CT{body.get('ctNumber', 1)}"
            with get_db() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ct_routine
                    (id, courseCode, courseTitle, teacherIndex, teacherName, ctNumber, date, classPeriod, syllabus, isCompleted)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        cid,
                        str(body.get("courseCode", "")).strip().upper(),
                        body.get("courseTitle", ""),
                        int(body.get("teacherIndex", 1)),
                        body.get("teacherName", ""),
                        int(body.get("ctNumber", 1)),
                        body.get("date", ""),
                        body.get("classPeriod", ""),
                        body.get("syllabus", ""),
                        1 if body.get("isCompleted") else 0,
                    ),
                )
            save_to_upstash()
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/faculty/auto-fill":
            if not CONFIG.get("serperApiKey"):
                return self._send_json(400, {"ok": False, "error": "Search Key not set yet."})
            count = auto_fill_missing_faculty(limit=15)
            payload = export_payload(include_meta=True)
            payload["autoFilledCount"] = count
            return self._send_json(200, payload)

        if path == "/api/faculty/config":
            key = str(body.get("serperApiKey", "")).strip()
            CONFIG["serperApiKey"] = key
            save_config(CONFIG)
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/faculty":
            name = str(body.get("name", "")).strip()
            if not name:
                return self._send_json(400, {"ok": False, "error": "Teacher name is required"})
            with get_db() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO faculty_profiles (name, photoUrl, profileUrl, designation, email)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        name,
                        str(body.get("photoUrl", "")).strip(),
                        str(body.get("profileUrl", "")).strip(),
                        str(body.get("designation", "")).strip(),
                        str(body.get("email", "")).strip(),
                    ),
                )
            save_to_upstash()
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/import":
            apply_push_payload(body, replace_all=bool(body.get("_replaceAll", False)))
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/clear":
            with get_db() as conn:
                conn.executescript(
                    """
                    DELETE FROM courses;
                    DELETE FROM sessionals;
                    DELETE FROM attendance_logs;
                    DELETE FROM academic_tasks;
                    DELETE FROM ct_routine;
                    DELETE FROM faculty_profiles;
                    """
                )
                conn.execute("INSERT OR REPLACE INTO metrics (key, value) VALUES ('initialized', '1')")
                conn.execute("INSERT OR REPLACE INTO metrics (key, value) VALUES ('lastSyncMillis', '0')")
            save_to_upstash()
            return self._send_json(200, export_payload(include_meta=True))

        if path == "/api/reset-demo":
            with get_db() as conn:
                conn.executescript(
                    """
                    DELETE FROM courses;
                    DELETE FROM sessionals;
                    DELETE FROM attendance_logs;
                    DELETE FROM academic_tasks;
                    DELETE FROM ct_routine;
                    """
                )
                seed_demo_data(conn)
            save_to_upstash()
            return self._send_json(200, export_payload(include_meta=True))

        return self._send_json(404, {"ok": False, "error": "Unknown endpoint"})


if __name__ == "__main__":
    init_db()
    port = int(os.environ.get("PORT", CONFIG.get("port", 8080)))
    server = ThreadingHTTPServer(("0.0.0.0", port), AtrackerHandler)
    print(f"ATRACKER Web + API server running on http://localhost:{port}")
    print(f"API Token: {CONFIG['apiToken']}")
    server.serve_forever()

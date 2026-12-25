#!/usr/bin/env python3
"""SF Prep: local interview practice app. Run: python3 server.py"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import webbrowser
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
SHARED = ROOT / "data" / "questions"
GUIDES = ROOT / "data" / "guides"
IMAGES = ROOT / "data" / "images"
PRIVATE = ROOT / "private"
PROGRESS = PRIVATE / "progress.json"
OVERRIDES = PRIVATE / "overrides.json"

STATUSES = {"mastered", "review"}
FILTERS = {"cloud", "topic", "level", "role", "type", "status", "origin", "q"}
MAX_BODY = 200_000
MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
}
CSP = (
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline'; font-src https://cdn.jsdelivr.net; img-src 'self' data:; "
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
)
lock = threading.Lock()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def text_hash(q):
    return hashlib.sha256((q["question"] + "\n" + q["answer"]).encode()).hexdigest()[:16]


def find_image(src, shared_only=False):
    for folder in (IMAGES,) if shared_only else (IMAGES, PRIVATE / "images"):
        file = (folder / src[len("images/"):]).resolve()
        if folder in file.parents and file.is_file() and file.suffix.lower() in MIME:
            return file
    return None


def check_images(q, shared_only):
    sources = re.findall(r"!\[[^\]\n]*\]\(([^)\s]+)\)", q["answer"]) + ([q["image"]] if q.get("image") else [])
    for src in sources:
        if not isinstance(src, str) or not src.startswith("images/") or not find_image(src, shared_only):
            return f"uses a picture that was not found: {src}"
    return None


def check_question(q, allowed):
    if not isinstance(q, dict):
        return "is not an object"
    for key in ("id", "topic", "question", "answer"):
        if not isinstance(q.get(key), str) or not q[key].strip():
            return f"needs a non-empty '{key}'"
    for key, values in allowed.items():
        if q.get(key) not in values:
            return f"has {key} '{q.get(key)}'; use one of: {', '.join(sorted(values))}"
    return None


def load_questions(shared_only=False):
    taxonomy = read_json(ROOT / "data" / "taxonomy.json")
    allowed = {
        "cloud": {c["id"] for c in taxonomy["clouds"]},
        "level": {x["id"] for x in taxonomy["levels"]},
        "role": {r["id"] for r in taxonomy["roles"]},
    }
    questions, errors, seen = [], [], {}
    folders = [(SHARED, False)] if shared_only else [(SHARED, False), (PRIVATE / "questions", True)]
    for folder, is_private in folders:
        for path in sorted(folder.glob("*.json")):
            name = path.relative_to(ROOT).as_posix()
            try:
                items = read_json(path)
                if not isinstance(items, list):
                    raise ValueError("the file must contain a list of questions")
            except (ValueError, OSError) as e:
                errors.append(f"{name}: {e}")
                continue
            for n, q in enumerate(items, 1):
                problem = check_question(q, allowed) or check_images(q, shared_only)
                if not problem and q["id"] in seen:
                    problem = f"reuses id '{q['id']}' from {seen[q['id']]}"
                if problem:
                    errors.append(f"{name}: question {n} {problem}")
                    continue
                seen[q["id"]] = name
                questions.append({**q, "private": is_private})

    if OVERRIDES.exists() and not shared_only:
        try:
            overrides = read_json(OVERRIDES)
            for q in questions:
                o = overrides.get(q["id"])
                # Skipped once the shared text changes, so later fixes stay visible.
                if o and o.get("base") == text_hash(q):
                    q.update({k: o[k] for k in ("question", "answer", "correction") if k in o})
        except (ValueError, OSError, AttributeError) as e:
            errors.append(f"private/overrides.json: {e}")
    return taxonomy, questions, errors


def load_guides(questions):
    guides, errors = [], []
    ids = {path.stem for path in GUIDES.glob("*.md")}
    topics = {q["topic"] for q in questions}
    for path in sorted(GUIDES.glob("*.md")):
        head, _, body = path.read_text(encoding="utf-8").partition("\n---\n")
        fields = [line.partition(": ")[::2] for line in head.splitlines()]
        guide = {"order": "99", **{k: v.strip() for k, v in fields if k != "ref"}, "id": path.stem, "body": body.strip()}
        guide["refs"] = [v.strip() for k, v in fields if k == "ref"]
        missing = [k for k in ("title", "summary", "topic", "body") if not guide.get(k)]
        problem = f"needs {', '.join(missing)}" if missing else check_images({"answer": body}, True)
        if not problem and guide["topic"] not in topics:
            problem = f"has an unknown topic '{guide['topic']}'"
        if not problem:
            dead = [x for x in re.findall(r"\]\(guide:([\w-]+)", body) if x not in ids]
            problem = f"links to a missing guide: {dead[0]}" if dead else None
        if problem:
            errors.append(f"data/guides/{path.name}: {problem}")
        else:
            guides.append(guide)
    return sorted(guides, key=lambda g: (g["order"], g["title"])), errors


def load_state():
    empty = {"items": {}, "days": {}, "interview": None, "sets": []}
    if not PROGRESS.exists():
        return empty
    try:
        saved = read_json(PROGRESS)
        if not isinstance(saved["items"], dict) or not isinstance(saved.get("days", {}), dict) or not isinstance(saved.get("sets", []), list):
            raise ValueError
        return {k: saved.get(k, v) for k, v in empty.items()}
    except (ValueError, KeyError, TypeError, AttributeError):
        pass
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = PROGRESS.with_name(f"progress.damaged-{stamp}.json")
    os.replace(PROGRESS, backup)
    print(f"progress.json could not be read. Kept it as {backup.name} and started fresh.")
    return empty


def save_progress(change):
    qid = change.get("id")
    if not isinstance(qid, str) or not 0 < len(qid) <= 120:
        raise ValueError("id is required")
    if "status" in change and change["status"] is not None and change["status"] not in STATUSES:
        raise ValueError("unknown status")
    if "note" in change and not isinstance(change["note"], str):
        raise ValueError("note must be text")
    today = date.today().isoformat()
    with lock:
        state = load_state()
        entry = state["items"].get(qid, {})
        for key in ("status", "note"):
            if key in change:
                if change[key]:
                    entry[key] = change[key]
                else:
                    entry.pop(key, None)
        # Each question counts once a day.
        if change.get("status") and entry.get("day") != today:
            entry["day"] = today
            state["days"][today] = state["days"].get(today, 0) + 1
        if entry:
            state["items"][qid] = entry
        write_json(PROGRESS, state)
        return {"entry": entry, "days": state["days"]}


def save_interview(change):
    day = change.get("interview")
    if day is not None:
        date.fromisoformat(day if isinstance(day, str) else "")
    with lock:
        state = load_state()
        state["interview"] = day
        write_json(PROGRESS, state)
    return {"interview": day}


def save_set(change):
    remove = "remove" in change
    name = change.get("remove" if remove else "name")
    if not isinstance(name, str) or not 0 < len(name.strip()) <= 60:
        raise ValueError("the set needs a name of up to 60 characters")
    name = name.strip()
    filters = change.get("filters")
    if not remove and not (
        isinstance(filters, dict) and filters and set(filters) <= FILTERS
        and all(isinstance(v, str) and 0 < len(v) <= 200 for v in filters.values())
    ):
        raise ValueError("the set needs at least one filter")
    with lock:
        state = load_state()
        state["sets"] = [s for s in state["sets"] if s["name"].lower() != name.lower()]
        if not remove:
            state["sets"].append({"name": name, "filters": filters})
        write_json(PROGRESS, state)
        return {"sets": state["sets"]}


class Handler(BaseHTTPRequestHandler):
    server_version = "SFPrep"
    sys_version = ""

    def log_message(self, *args):
        pass

    def reply(self, code, body, ctype="application/json; charset=utf-8"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        self.end_headers()
        self.wfile.write(body)

    def is_local(self):
        # Blocks other websites from reaching this server through the browser.
        port = self.server.server_port
        hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (
            origin is None or origin in {f"http://{h}" for h in hosts}
        )

    def do_GET(self):
        if not self.is_local():
            return self.reply(403, {"error": "forbidden"})
        path = unquote(urlsplit(self.path).path)
        if path == "/api/data":
            try:
                taxonomy, questions, errors = load_questions()
                guides, problems = load_guides(questions)
                with lock:
                    state = load_state()
            except (ValueError, KeyError, OSError) as e:
                return self.reply(500, {"error": str(e)})
            return self.reply(200, {**taxonomy, "questions": questions, "guides": guides, "state": state, "errors": errors + problems})
        if path.startswith("/images/"):
            file = find_image(path[1:])
            return self.reply(200, file.read_bytes(), MIME[file.suffix.lower()]) if file else self.reply(404, {"error": "not found"})
        file = (WEB / (path.lstrip("/") or "index.html")).resolve()
        if WEB not in file.parents or not file.is_file():
            return self.reply(404, {"error": "not found"})
        self.reply(200, file.read_bytes(), MIME.get(file.suffix, "application/octet-stream"))

    def do_POST(self):
        if not self.is_local() or self.headers.get_content_type() != "application/json":
            return self.reply(403, {"error": "forbidden"})
        action = {"/api/progress": save_progress, "/api/interview": save_interview, "/api/sets": save_set}.get(urlsplit(self.path).path)
        if not action:
            return self.reply(404, {"error": "not found"})
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if not 0 < size <= MAX_BODY:
                return self.reply(413, {"error": "note is too long"})
            change = json.loads(self.rfile.read(size))
            if not isinstance(change, dict):
                raise ValueError("expected an object")
            self.reply(200, action(change))
        except ValueError as e:
            self.reply(400, {"error": str(e)})
        except OSError as e:
            self.reply(500, {"error": f"could not save: {e}"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows, address reuse lets two programs share a port silently.
    allow_reuse_address = os.name != "nt"


def build_site(out):
    """Static copy for GitHub Pages. Never includes private/."""
    taxonomy, questions, errors = load_questions(shared_only=True)
    guides, problems = load_guides(questions)
    errors += problems
    if errors:
        sys.exit("\n".join(f"Problem: {e}" for e in errors))
    if out.exists() and any(out.iterdir()) and not (out / "data.json").exists():
        sys.exit(f"{out} is not empty. Choose a new folder.")
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(WEB, out)
    if IMAGES.exists():
        shutil.copytree(IMAGES, out / "images")
    page = out / "index.html"
    html = page.read_text(encoding="utf-8")
    meta_csp = CSP.replace("; frame-ancestors 'none'", "")  # not allowed in a meta tag
    for old, new in (
        ('<html lang="en">', '<html lang="en" data-static>'),
        ('<meta charset="utf-8">', f'<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="{meta_csp}">'),
    ):
        if html.count(old) != 1:
            sys.exit(f"web/index.html must contain exactly one {old}")
        html = html.replace(old, new)
    page.write_text(html, encoding="utf-8")
    write_json(out / "data.json", {**taxonomy, "questions": questions, "guides": guides})
    print(f"Built {out} with {len(questions)} shared questions and {len(guides)} guides")


def start(port):
    for p in range(port, port + 20):
        try:
            return Server(("127.0.0.1", p), Handler)
        except OSError:
            print(f"Port {p} is busy, trying {p + 1}...")
    sys.exit("No free port found. Try: python3 server.py --port 9000")


def main():
    parser = argparse.ArgumentParser(description="SF Prep: local Salesforce interview practice")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    parser.add_argument("--check", action="store_true", help="validate the questions and guides, then exit")
    parser.add_argument("--build", metavar="FOLDER", type=Path, help="create the GitHub Pages version and exit")
    args = parser.parse_args()

    if args.build:
        return build_site(args.build.resolve())

    _, questions, errors = load_questions()
    guides, problems = load_guides(questions)
    errors += problems
    for e in errors:
        print(f"Problem: {e}")
    if args.check:
        print(f"{len(questions)} valid questions, {len(guides)} guides, {len(errors)} problems")
        sys.exit(1 if errors else 0)

    server = start(args.port)
    url = f"http://localhost:{server.server_port}"
    print(f"SF Prep is running with {len(questions)} questions: {url}\nPress Ctrl+C to stop.")
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped. Your progress is saved.")


if __name__ == "__main__":
    main()

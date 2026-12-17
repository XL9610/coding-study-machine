"""Coding Study backend: CodeCrafters courses + their testers + an AI tutor.

One file on purpose. Data lives outside the repo:
  ~/coding-study/config.json        this device only: endpoint, API key (chmod 600), sync repo
  ~/coding-study/sync.json          this device only: last sync result
  ~/coding-study/cache/<repo>       cloned course + tester repos (tester binary: <tester>/tester)
  ~/coding-study/data/              ONE git repo, synced across devices (see "sync"):
    settings.json                   settings shared by all devices (models, difficulty, theme, …)
    memory/profile.md               what the tutor knows about you
    courses/<slug>/                 your code; tags <slug>/stage-N = passed snapshots, <slug>/start = starter
    courses/<slug>/.study/          course.json, start.json, progress.json, hints.json, notes.md, guide/, chat/
"""

import asyncio
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
from datetime import datetime
from pathlib import Path

import yaml
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from openai import AsyncOpenAI

HOME = Path.home() / "coding-study"
CACHE = HOME / "cache"
CONFIG = HOME / "config.json"
DATA = HOME / "data"
SYNC_STATUS = HOME / "sync.json"
DEFAULTS = {
    "base_url": "https://api.openai.com/v1",
    "api_key": "",
    "chat_model": "",
    "completion_model": "",
    "sync_repo": "",
    "difficulty": "medium",
    "guide_lang": "en",  # language of the app, the tutor and the stage guides: en | zh
    "theme": "dark",
    "custom_instructions": "",
}
LOCAL = {"base_url", "api_key", "sync_repo"}  # per device; every other setting syncs via data/settings.json
# OpenAI-compatible providers: (name, base_url, key prefix that identifies it for sure, or "")
PROVIDERS = [
    ("DeepSeek", "https://api.deepseek.com/v1", ""),
    ("Kimi / Moonshot", "https://api.moonshot.cn/v1", ""),
    ("硅基流动 SiliconFlow", "https://api.siliconflow.cn/v1", ""),
    ("阿里云百炼", "https://dashscope.aliyuncs.com/compatible-mode/v1", ""),
    ("OpenAI", "https://api.openai.com/v1", "sk-proj-"),
    ("OpenRouter", "https://openrouter.ai/api/v1", "sk-or-"),
    ("Anthropic", "https://api.anthropic.com/v1", "sk-ant-"),
    ("Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "AIza"),
    ("Groq", "https://api.groq.com/openai/v1", "gsk_"),
    ("xAI", "https://api.x.ai/v1", "xai-"),
    ("智谱 GLM", "https://open.bigmodel.cn/api/paas/v4", ""),
]
PROMPTS = Path(__file__).parent.parent / "prompts"


def prompt(name: str, **values) -> str:
    """prompts/<name>.md with {placeholders} filled. Read on every call so edits apply without a restart."""
    return (PROMPTS / f"{name}.md").read_text().format_map(values)
AI_COURSES = {"tokenizer", "inference-engine", "claude-code"}
ANSI = re.compile(r"\x1b\[[0-9;]*m")
STAGE_LINE = re.compile(r"\[stage-(\d+)\]")
REPO_RE = re.compile(r"(?:https?://)?github\.com/([\w.-]+)/([\w.-]+?)(?:\.git)?/?")
FILE_RE = re.compile(r"=== FILE: (\S+)\n(.*?)\n=== END", re.S)

app = FastAPI()


# ---------------------------------------------------------------- helpers

def read_json(p: Path, default):
    return json.loads(p.read_text()) if p.exists() else default


def write_json(p: Path, value):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(value, ensure_ascii=False, indent=2))


def run(*cmd, cwd=None) -> str:
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if r.returncode:
        raise HTTPException(500, T("`{}` failed: {}", "`{}` 失败：{}").format(' '.join(map(str, cmd[:3])), (r.stderr or r.stdout)[-800:]))
    return r.stdout


def git(cdir: Path, *args) -> str:
    return run("git", *args, cwd=cdir)


# ---------------------------------------------------------------- settings

def settings() -> dict:
    try:
        shared = read_json(DATA / "settings.json", {})
    except ValueError:  # mid-merge during a sync
        shared = {}
    return {**DEFAULTS, **read_json(CONFIG, {}), **shared}


def T(en: str, zh: str) -> str:
    """User-facing text in the chosen language."""
    return zh if settings()["guide_lang"] == "zh" else en


def language() -> str:
    """For prompts: the language the tutor writes in."""
    return "简体中文" if settings()["guide_lang"] == "zh" else "English"


def courses_dir() -> Path:
    return DATA / "courses"


@app.get("/api/settings")
def get_settings():
    s = settings()
    key = s.pop("api_key")
    s["api_key_masked"] = f"{key[:3]}…{key[-4:]}" if len(key) > 8 else ("…" if key else "")
    return s


@app.put("/api/settings")
async def put_settings(req: Request):
    body = await req.json()
    s = settings()
    for k in DEFAULTS:
        v = body.get(k)
        if not isinstance(v, str) or (k == "api_key" and (not v or "…" in v)):
            continue  # masked / empty key means "keep the old one"
        s[k] = v.strip()
    write_settings(s)
    return get_settings()


def write_settings(s: dict):
    HOME.mkdir(parents=True, exist_ok=True)
    CONFIG.touch(mode=0o600)
    CONFIG.write_text(json.dumps({k: v for k, v in s.items() if k in LOCAL}, ensure_ascii=False, indent=2))
    write_json(DATA / "settings.json", {k: v for k, v in s.items() if k in DEFAULTS and k not in LOCAL})


# ---------------------------------------------------------------- AI

def ai() -> tuple[AsyncOpenAI, dict]:
    s = settings()
    if not s["api_key"] or not s["chat_model"]:
        raise HTTPException(400, T("AI isn't set up yet: add an endpoint, API key and chat model in Settings",
                                   "还没有配置 AI：去设置页填接口地址、API Key 和聊天模型"))
    return AsyncOpenAI(base_url=s["base_url"], api_key=s["api_key"]), s


async def ask(messages, model=None) -> str:
    client, s = ai()
    try:
        r = await client.chat.completions.create(model=model or s["chat_model"], messages=messages)
    except Exception as e:
        raise HTTPException(502, T("AI endpoint error: ", "AI 接口出错：") + str(e)[:300])
    return r.choices[0].message.content or ""


@app.get("/api/models")
async def list_models():
    client, _ = ai()
    try:
        return sorted(m.id for m in (await client.models.list()).data)
    except Exception:
        return []  # some endpoints don't support listing; the picker then shows just the current model


@app.get("/api/providers")
def providers():
    return [{"name": n, "base_url": u} for n, u, _ in PROVIDERS]


def candidates(key: str) -> list[tuple[str, str]]:
    """Providers to try for this key. A telling prefix means only that provider ever sees the key."""
    for n, u, pre in PROVIDERS:
        if pre and key.startswith(pre):
            return [(n, u)]
    if not key.startswith("sk-"):
        return [(n, u) for n, u, _ in PROVIDERS if n == "智谱 GLM"] if "." in key else []
    return [(n, u) for n, u, pre in PROVIDERS if not pre and n != "智谱 GLM"] + [("OpenAI", "https://api.openai.com/v1")]


@app.post("/api/settings/detect")
async def detect_provider(req: Request):
    """Find which provider a key belongs to by listing models; save the endpoint (+ a model if none fits)."""
    key = ((await req.json()).get("api_key") or "").strip() or settings()["api_key"]
    if not key:
        raise HTTPException(400, T("Enter an API key first", "先填 API Key"))
    for name, url in candidates(key):
        try:
            ids = sorted(m.id for m in (await AsyncOpenAI(base_url=url, api_key=key, timeout=10, max_retries=0).models.list()).data)
        except Exception:
            continue
        s = settings()
        patch = {"base_url": url, "api_key": key}
        if s["chat_model"] not in ids and ids:
            patch["chat_model"] = ids[0]
        write_settings({**s, **patch})
        return {"provider": name, "base_url": url, "models": ids, "settings": get_settings()}
    raise HTTPException(400, T("Couldn't tell which provider this key is from: pick the provider or enter the endpoint yourself",
                                   "认不出这个 Key 是哪家的：请在接口地址里手动选服务商或填地址"))


@app.post("/api/settings/test")
async def test_connection():
    try:
        await ask([{"role": "user", "content": "ping"}])
        return {"ok": True}
    except HTTPException as e:
        return {"ok": False, "error": e.detail}


# ---------------------------------------------------------------- courses

def course_dir(cid: str) -> Path:
    d = courses_dir() / cid
    if not re.fullmatch(r"[\w.-]+", cid) or not (d / ".study" / "course.json").exists():
        raise HTTPException(404, T(f"No course called {cid}", f"没有找到课程 {cid}"))
    return d


def study(cid: str) -> Path:
    return course_dir(cid) / ".study"


def meta(cid: str) -> dict:
    return read_json(study(cid) / "course.json", {})


def definition_file(cid: str) -> Path:
    return CACHE / meta(cid)["repo"] / "course-definition.yml"


def tester_file(cid: str) -> Path:
    return CACHE / meta(cid)["tester"] / "tester"


def definition(cid: str) -> dict:
    if not definition_file(cid).exists():
        start_download(cid)
        raise HTTPException(503, T("This course's content is still downloading, try again in a minute",
                                   "这门课的内容还在下载，过一会儿再试"))
    return yaml.safe_load(definition_file(cid).read_text())


def stages(cid: str) -> list[dict]:
    passed = set(passed_stages(cid))
    out, cur = [], False
    for i, st in enumerate(definition(cid)["stages"], 1):
        status = "pass" if i in passed else ("" if cur else "cur")
        cur = cur or status == "cur"
        out.append({"n": i, "slug": st["slug"], "name": st["name"],
                    "difficulty": st.get("difficulty", ""), "status": status})
    return out


def passed_stages(cid: str) -> list[int]:
    return read_json(study(cid) / "progress.json", {"passed": []})["passed"]


def current_stage(cid: str) -> int:
    """The first stage not passed yet (the last one if all are). Works without the course content, for sync."""
    passed = passed_stages(cid)
    n = next(i for i in range(1, len(passed) + 2) if i not in passed)
    return min(n, len(definition(cid)["stages"])) if definition_file(cid).exists() else n


def stage_info(cid: str, n: int):
    d = definition(cid)
    if not 1 <= n <= len(d["stages"]):
        raise HTTPException(404, T(f"There is no stage {n}", f"没有第 {n} 关"))
    st = d["stages"][n - 1]
    src = CACHE / meta(cid)["repo"]
    desc = next(src.glob(f"stage_descriptions/*-{st['slug']}.md"), None)
    sol = next(src.glob(f"solutions/python/*-{st['slug']}"), None)
    hints = (yaml.safe_load((sol / "config.yml").read_text()) or {}).get("hints", []) \
        if sol and (sol / "config.yml").exists() else []
    return d, st, desc.read_text() if desc else "", hints, sol


def code_files(cid: str) -> list[str]:
    c = course_dir(cid)
    return sorted(str(p.relative_to(c)) for p in (c / "app").rglob("*")
                  if p.is_file() and "__pycache__" not in p.parts)


def fetch(owner: str, repo: str) -> Path:
    dest = CACHE / repo
    if dest.exists():
        run("git", "pull", "-q", "--ff-only", cwd=dest)
    else:
        CACHE.mkdir(parents=True, exist_ok=True)
        part = CACHE / f".{repo}.part"  # renamed when complete, so an interrupted clone is never taken for a finished one
        shutil.rmtree(part, ignore_errors=True)
        run("git", "clone", "-q", "--depth", "1", f"https://github.com/{owner}/{repo}", str(part))
        part.rename(dest)
    return dest


def build_tester(owner: str, tester: str):
    run("go", "build", "-o", "tester", "./cmd/tester", cwd=fetch(owner, tester))


# Sync brings your code and progress, not the course content (cache/ is per computer). A course that was imported
# on another computer gets its content here, in the background.
FETCH_LOCK = threading.Lock()  # an import and a background download never touch cache/ at the same time
DOWNLOADS: dict[str, dict] = {}  # course id -> {"busy", "error"}; a failed one stays until you retry
DOWNLOADS_LOCK = threading.Lock()


def has_content(cid: str) -> bool:
    return definition_file(cid).exists() and tester_file(cid).exists()


def download(cid: str):
    error = ""
    try:
        m = meta(cid)
        with FETCH_LOCK:
            if not definition_file(cid).exists():
                fetch(m["owner"], m["repo"])
            if not tester_file(cid).exists():
                build_tester(m["owner"], m["tester"])
    except Exception as e:
        error = str(getattr(e, "detail", e)) or repr(e)
    DOWNLOADS[cid] = {"busy": False, "error": error}


def start_download(cid: str, retry: bool = False):
    with DOWNLOADS_LOCK:
        d = DOWNLOADS.get(cid)
        if d and (d["busy"] or (d["error"] and not retry)):
            return
        DOWNLOADS[cid] = {"busy": True, "error": ""}
    threading.Thread(target=download, args=(cid,), daemon=True).start()


def download_state(cid: str) -> dict:
    """content: ready | downloading | failed. Starts the download if it's needed."""
    if has_content(cid):
        return {"content": "ready", "error": ""}
    start_download(cid)
    d = DOWNLOADS[cid]
    return {"content": "failed" if d["error"] else "downloading", "error": d["error"]}


def need_tester(cid: str):
    if not tester_file(cid).exists():
        start_download(cid, retry=True)
        raise HTTPException(503, T("This course's tester is still downloading, try again in a minute",
                                   "这门课的测试器还在下载，过一会儿再试"))


def _import(owner: str, repo: str) -> dict:
    with FETCH_LOCK:
        return _import_locked(owner, repo)


def _import_locked(owner: str, repo: str) -> dict:
    src = fetch(owner, repo)
    if not (src / "course-definition.yml").exists():
        raise HTTPException(400, T("This repo has no course-definition.yml, so it isn't a CodeCrafters course",
                                   "这个仓库里没有 course-definition.yml，不是 CodeCrafters 课程"))
    d = yaml.safe_load((src / "course-definition.yml").read_text())
    starter = src / "compiled_starters" / "python"
    if not starter.exists():
        raise HTTPException(400, T("This course has no Python version", "这门课没有 Python 版本"))
    tester = f"{d['slug']}-tester"
    build_tester(owner, tester)
    init_data()
    cdir = courses_dir() / d["slug"]
    if not cdir.exists():
        shutil.copytree(starter, cdir)
        git(cdir, "add", "-A", "--", ".")
        git(cdir, "commit", "-q", "-m", f"Import {d['slug']}")
        git(cdir, "tag", "-f", f"{d['slug']}/start")
    write_json(cdir / ".study" / "course.json", {"owner": owner, "repo": repo, "tester": tester})
    return {"id": d["slug"]}


@app.post("/api/courses/import")
async def import_course(req: Request):
    m = REPO_RE.fullmatch(((await req.json()).get("repo_url") or "").strip())
    if not m:
        raise HTTPException(400, T("Expected an address like github.com/owner/build-your-own-xxx", "地址格式应为 github.com/owner/build-your-own-xxx"))
    return await asyncio.to_thread(_import, *m.groups())


def summary_without_content(cid: str) -> dict:
    """What we know before the course content is here: its id and your progress. total 0 = unknown."""
    return {"id": cid, "name": cid.replace("-", " ").title(), "description": "", "difficulty": "",
            "category": "AI" if cid in AI_COURSES else "Systems", "total": 0, "done": len(passed_stages(cid)),
            "started": (study(cid) / "start.json").exists()}


def course_summary(cid: str) -> dict:
    out = {**summary_without_content(cid), **download_state(cid)}
    if not definition_file(cid).exists():
        return out
    d = definition(cid)  # a missing tester only stops tests: the course itself can be opened
    return {**out, "name": d.get("short_name") or d["name"], "description": d.get("short_description_md", ""),
            "difficulty": d.get("marketing", {}).get("difficulty", ""), "total": len(d["stages"]),
            "done": sum(s["status"] == "pass" for s in stages(cid))}


@app.get("/api/courses")
def list_courses():
    root = courses_dir()
    out = []
    for f in sorted(root.glob("*/.study/course.json")) if root.exists() else []:
        cid = f.parent.parent.name
        try:
            out.append(course_summary(cid))
        except Exception as e:  # one broken course must not take the whole list down
            out.append({**summary_without_content(cid), "content": "failed", "error": str(getattr(e, "detail", e)) or repr(e)})
    return out


@app.post("/api/courses/{cid}/download")
def retry_download(cid: str):
    if not has_content(cid):
        start_download(cid, retry=True)
    return download_state(cid)


@app.post("/api/courses/{cid}/start")
async def start_course(cid: str, req: Request):
    b = await req.json()
    write_json(study(cid) / "start.json", {k: str(b.get(k, "")) for k in ("goal", "difficulty", "focus")})
    return {"ok": True}


@app.get("/api/courses/{cid}/stages")
def get_stages(cid: str):
    return stages(cid)


@app.get("/api/courses/{cid}/stages/{n}")
def get_stage(cid: str, n: int):
    d, st, original, _, _ = stage_info(cid, n)
    zh = study(cid) / "guide" / f"{n}.zh.md"
    return {"n": n, "name": st["name"], "difficulty": st.get("difficulty", ""), "total": len(d["stages"]),
            "course": d.get("short_name") or d["name"], "original": original,
            "zh": zh.read_text() if zh.exists() else None, "files": code_files(cid)}


@app.post("/api/courses/{cid}/stages/{n}/guide")
async def make_guide(cid: str, n: int):
    d, st, original, _, _ = stage_info(cid, n)
    text = await ask([{"role": "system", "content": prompt("guide")},
                      {"role": "user", "content": f"课程：{d['name']}\n关卡：{st['name']}\n\n{original}"}])
    p = study(cid) / "guide" / f"{n}.zh.md"
    p.parent.mkdir(exist_ok=True)
    p.write_text(text)
    return {"zh": text}


# ---------------------------------------------------------------- files

def safe_path(cid: str, rel: str) -> Path:
    c = course_dir(cid).resolve()
    p = (c / rel).resolve()
    if not p.is_relative_to(c / "app"):
        raise HTTPException(400, T("Only files under app/ can be read or written", "只能读写 app/ 目录下的文件"))
    return p


@app.get("/api/courses/{cid}/file")
def read_file(cid: str, path: str):
    return {"path": path, "content": safe_path(cid, path).read_text()}


@app.put("/api/courses/{cid}/file")
async def write_file(cid: str, path: str, req: Request):
    safe_path(cid, path).write_text((await req.json())["content"])
    return {"ok": True}


# ---------------------------------------------------------------- tests

async def run_tester(cdir: Path, cid: str, upto: int):
    """Yields ("line", text) for each output line, then ("exit", code)."""
    need_tester(cid)
    d = definition(cid)
    cases = [{"slug": s["slug"], "tester_log_prefix": f"stage-{i}", "title": f"Stage #{i}: {s['name']}"}
             for i, s in enumerate(d["stages"][:upto], 1)]
    env = {**os.environ, "CODECRAFTERS_REPOSITORY_DIR": str(cdir),
           "CODECRAFTERS_TEST_CASES_JSON": json.dumps(cases)}
    proc = await asyncio.create_subprocess_exec(
        str(tester_file(cid)), env=env, cwd=tempfile.gettempdir(),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        async for raw in proc.stdout:
            yield "line", ANSI.sub("", raw.decode(errors="replace")).rstrip("\n")
        yield "exit", await proc.wait()
    finally:
        if proc.returncode is None:  # client went away mid-run
            proc.kill()


def tag(cdir: Path, n: int) -> str:
    return f"{cdir.name}/stage-{n}"


def tag_exists(cdir: Path, n: int) -> bool:
    return subprocess.run(["git", "rev-parse", "-q", "--verify", f"refs/tags/{tag(cdir, n)}"],
                          cwd=cdir, capture_output=True).returncode == 0


def mark_passed(cid: str, n: int):
    p = study(cid) / "progress.json"
    prog = read_json(p, {"passed": []})
    prog["passed"] = sorted(set(prog["passed"]) | set(range(1, n + 1)))
    write_json(p, prog)
    c = course_dir(cid)
    git(c, "add", "-A", "--", ".")
    git(c, "commit", "-q", "--allow-empty", "-m", f"Pass {cid} stage {n}: {definition(cid)['stages'][n - 1]['name']}")
    git(c, "tag", "-f", tag(c, n))
    threading.Thread(target=sync, daemon=True).start()


@app.post("/api/courses/{cid}/stages/{n}/test")
async def test_stage(cid: str, n: int):
    cdir = course_dir(cid)
    stage_info(cid, n)
    need_tester(cid)

    async def gen():
        lines, status, code = [], {}, 1
        async for kind, val in run_tester(cdir, cid, n):
            if kind == "exit":
                code = val
                break
            lines.append(val)
            if m := STAGE_LINE.match(val):
                k = int(m[1])
                status[k] = "pass" if "Test passed" in val else "fail" if "Test failed" in val else status.get(k, "running")
            yield json.dumps({"line": val, "status": status}, ensure_ascii=False) + "\n"
        passed = code == 0 and all(status.get(i) == "pass" for i in range(1, n + 1))
        (study(cid) / "last_test.txt").write_text("\n".join(lines[-300:]))
        if passed:
            mark_passed(cid, n)
        yield json.dumps({"done": True, "passed": passed, "status": status}) + "\n"

    return StreamingResponse(gen(), media_type="application/x-ndjson")


@app.get("/api/courses/{cid}/stages/{n}/snapshot")
def snapshot(cid: str, n: int):
    c = course_dir(cid)
    if not tag_exists(c, n):
        raise HTTPException(404, T(f"No saved code for stage {n} (it's saved when you pass a stage yourself)",
                                   f"第 {n} 关没有保存的代码（只有你亲自跑通的那一关才会保存）"))
    files = git(c, "ls-tree", "-r", "--name-only", tag(c, n), "--", "app").split("\n")
    return {f: git(c, "show", f"{tag(c, n)}:./{f}") for f in files if f and "__pycache__" not in f}


@app.post("/api/courses/{cid}/stages/{n}/restore")
def restore(cid: str, n: int):
    c = course_dir(cid)
    if not tag_exists(c, n):
        raise HTTPException(404, T(f"No saved code for stage {n}", f"第 {n} 关没有保存的代码"))
    git(c, "add", "-A", "--", ".")  # commit current work first so the restore can be undone from git history
    git(c, "commit", "-q", "--allow-empty", "-m", f"Before restoring stage {n}")
    git(c, "restore", f"--source={tag(c, n)}", "--staged", "--worktree", "--", "app")
    return {"ok": True}


# ---------------------------------------------------------------- memory
# Plain Markdown the user can read and edit (Settings page):
#   data/memory/profile.md             about the learner, shared by all courses
#   .study/notes.md                    what was learned in this course, one section per stage
#   .study/chat/<n>.summary.json       older part of a long stage chat, summarized

def profile_path() -> Path:
    return DATA / "memory" / "profile.md"

MEMORY_LIMIT = {"profile": 1500, "course": 3000}  # characters; over this the AI condenses the file


def memory_path(cid: str, scope: str) -> Path:
    return profile_path() if scope == "profile" else study(cid) / "notes.md"


def read_text(p: Path) -> str:
    return p.read_text().strip() if p.exists() else ""


async def add_memory(cid: str, scope: str, text: str):
    p = memory_path(cid, scope)
    body = f"{read_text(p)}\n{text.strip()}".strip()
    if len(body) > MEMORY_LIMIT[scope]:
        try:
            body = await ask([{"role": "system", "content": prompt("condense", limit=MEMORY_LIMIT[scope])},
                              {"role": "user", "content": body}])
        except HTTPException:
            pass  # keep it long rather than lose it
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(body.strip() + "\n")


@app.get("/api/memory")
def get_memory():
    root = courses_dir()
    courses = [{"id": f.parent.parent.name, "notes": read_text(f.parent / "notes.md")}
               for f in sorted(root.glob("*/.study/course.json"))] if root.exists() else []
    return {"profile": read_text(profile_path()), "courses": courses}


@app.put("/api/memory")
async def put_memory(req: Request):
    b = await req.json()  # {profile} or {course, notes}
    p = memory_path(b["course"], "course") if b.get("course") else profile_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text((b.get("notes") if b.get("course") else b.get("profile")) or "")
    return get_memory()


CHAT_MAX, CHAT_KEEP = 20, 10  # past CHAT_MAX unsummarized messages, fold all but the last CHAT_KEEP into the summary


async def chat_window(cid: str, n: int, history: list) -> tuple[str, list]:
    p = study(cid) / "chat" / f"{n}.summary.json"
    sm = read_json(p, {"upto": 0, "text": ""})
    if len(history) - sm["upto"] > CHAT_MAX:
        upto = len(history) - CHAT_KEEP
        old = "\n\n".join(f"{m['role']}: {m['content']}" for m in history[sm["upto"]:upto] if m.get("content"))
        try:
            text = await ask([{"role": "system", "content": prompt("summarize", language=language())},
                              {"role": "user", "content": f"已有的总结：\n{sm['text'] or '无'}\n\n新的对话：\n{old}"}])
            sm = {"upto": upto, "text": text}
            write_json(p, sm)
        except HTTPException:
            pass  # fall back to the plain recent window
    return sm["text"], history[sm["upto"]:] if sm["upto"] else history[-CHAT_MAX:]


# ---------------------------------------------------------------- tutor

DIFF_HELP = {
    "easy": "可以说得具体：直接指出哪一行、哪里错了、为什么错。",
    "medium": "指出问题大概在哪个区域、应该往什么方向想，但不点破具体改法。",
    "hard": "只用提问来引导，不指出具体位置，让学生自己发现。",
}
GOALS = {"understand": "看懂原理", "build": "能自己写出来", "interview": "能在面试里讲清楚"}


def tutor_context(cid: str, n: int, tools: bool = True) -> str:
    d, st, original, hints, _ = stage_info(cid, n)
    pref = read_json(study(cid) / "start.json", {})
    s = settings()
    c = course_dir(cid)
    files = code_files(cid)
    code = f"用 read_file 工具查看。文件：{'、'.join(files)}" if tools else \
        "\n\n".join(f"### {f}\n```python\n{(c / f).read_text()}\n```" for f in files)
    last = study(cid) / "last_test.txt"
    return prompt(
        "tutor", course=d["name"], n=n, total=len(d["stages"]), stage=st["name"],
        goal=GOALS.get(pref.get("goal"), "能自己写出来"), focus=pref.get("focus") or "没有特别指定",
        help=DIFF_HELP.get(pref.get("difficulty") or s["difficulty"], DIFF_HELP["medium"]),
        custom=s["custom_instructions"] or "无", profile=read_text(profile_path()) or "还没有",
        notes=read_text(study(cid) / "notes.md") or "还没有", original=original,
        hints="\n\n".join(f"**{h.get('title_markdown', '')}**\n{h.get('body_markdown', '')}" for h in hints) or "无",
        code=code, last_test=last.read_text()[-3000:] if last.exists() else "还没有运行过测试", language=language())


def tool(name: str, desc: str, **props) -> dict:
    return {"type": "function", "function": {"name": name, "description": desc, "parameters": {
        "type": "object", "properties": props, "required": list(props)}}}


TOOLS = [
    tool("list_files", "列出学生 app/ 目录下的代码文件。"),
    tool("read_file", "读取学生的一个代码文件。", path={"type": "string", "description": "比如 app/main.py"}),
    tool("run_tests", "运行测试器，测这一关和之前所有关，返回输出。要几秒钟。"),
    tool("diff_since_pass", "看学生的代码和上一次通过关卡时（没通过过就是起始代码）相比改了什么。"),
    tool("peek_solution", "查看这一关的官方参考答案（不是每关都有）。只给你自己判断用，绝不能把代码给学生。"),
    tool("remember", "把一条以后有用的事实记进长期记忆。",
         text={"type": "string", "description": "一句话"},
         scope={"type": "string", "enum": ["profile", "course"], "description": "profile=关于学生本人（所有课通用）；course=只和这门课有关"}),
]
MAX_TOOL_CALLS = 8


async def run_tool(cid: str, n: int, name: str, args: dict) -> tuple[str, str, bool]:
    """Returns (label shown to the student, result for the model, is_memory)."""
    c = course_dir(cid)
    if name == "list_files":
        return T("📂 List files", "📂 列出文件"), "\n".join(code_files(cid)), False
    if name == "read_file":
        path = str(args.get("path", ""))
        try:
            return T(f"📄 Read {path}", f"📄 读取 {path}"), safe_path(cid, path).read_text()[:20000], False
        except (HTTPException, OSError) as e:
            return T(f"📄 Read {path} (failed)", f"📄 读取 {path}（失败）"), getattr(e, "detail", str(e)), False
    if name == "run_tests":
        lines, code = [], 1
        async for kind, val in run_tester(c, cid, n):
            if kind == "exit":
                code = val
            else:
                lines.append(val)
        out = "\n".join(lines)
        (study(cid) / "last_test.txt").write_text("\n".join(lines[-300:]))
        failed = next((m[1] for ln in lines if "Test failed" in ln and (m := STAGE_LINE.match(ln))), None)
        verdict = T("✓ all passed", "✓ 全部通过") if code == 0 else T(f"✕ stage {failed} failed", f"✕ 第 {failed} 关失败") \
            if failed else T("✕ failed", "✕ 没通过")
        return T(f"▶ Run tests: stages 1–{n} {verdict}", f"▶ 运行测试：第 1–{n} 关 {verdict}"), out[-4000:], False
    if name == "diff_since_pass":
        k = next((k for k in range(n, 0, -1) if tag_exists(c, k)), None)
        ref, what = (tag(c, k), T(f"passing stage {k}", f"第 {k} 关通过时")) if k else (f"{cid}/start", T("the starter code", "起始代码"))
        return T(f"± Changes since {what}", f"± 对比{what}的改动"), git(c, "diff", ref, "--", "app")[:8000] or "没有改动", False
    if name == "peek_solution":
        sol = stage_info(cid, n)[4]
        files = sorted((sol / "code" / "app").rglob("*.py")) if sol and (sol / "code" / "app").exists() else []
        body = "\n\n".join(f"### {p.relative_to(sol / 'code')}\n{p.read_text()}" for p in files)
        return T("🔒 Peek at the official solution (for the AI only)", "🔒 查看官方答案（只给 AI 参考）"), body or "这一关没有官方答案。", False
    if name == "remember":
        text, scope = str(args.get("text", "")).strip(), args.get("scope") if args.get("scope") in MEMORY_LIMIT else "profile"
        if not text:
            return T("📝 Memory (empty)", "📝 记忆（空）"), "text 为空，没有记录", False
        await add_memory(cid, scope, f"- {text}")
        return T(f"📝 Remembered: {text}", f"📝 已记住：{text}"), "已记录", True
    return f"未知工具 {name}", f"没有叫 {name} 的工具", False


async def react(cid: str, n: int, msgs: list):
    """ReAct loop with native tool calls: think → call a tool → observe → … until the model answers.
    Yields {"t": text} and {"step": label, "detail": result, "memory": bool}. Models without tool
    support fall back to plain chat with the code put straight into the prompt."""
    client, s = ai()
    calls_made, use_tools = 0, True
    while True:
        kw = {"tools": TOOLS, "tool_choice": "none" if calls_made >= MAX_TOOL_CALLS else "auto"} if use_tools else {}
        try:
            stream = await client.chat.completions.create(model=s["chat_model"], messages=msgs, stream=True, **kw)
        except Exception:
            if not use_tools or calls_made:
                raise
            use_tools = False
            msgs[0] = {"role": "system", "content": msgs[0]["content"].replace(
                tutor_context(cid, n), tutor_context(cid, n, tools=False))}
            continue
        text, reasoning, calls = [], [], {}
        async for chunk in stream:
            if not chunk.choices:
                continue
            d = chunk.choices[0].delta
            if getattr(d, "reasoning_content", None):
                reasoning.append(d.reasoning_content)
            if d.content:
                text.append(d.content)
                yield {"t": d.content}
            for tc in d.tool_calls or []:
                c = calls.setdefault(tc.index, {"id": "", "name": "", "args": ""})
                c["id"] = tc.id or c["id"]
                if tc.function:
                    c["name"] += tc.function.name or ""
                    c["args"] += tc.function.arguments or ""
        if not calls:
            return
        turn = {"role": "assistant", "content": "".join(text) or None, "tool_calls": [
            {"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": c["args"] or "{}"}}
            for c in calls.values()]}
        if reasoning:  # DeepSeek thinking mode wants its reasoning passed back within the same turn
            turn["reasoning_content"] = "".join(reasoning)
        msgs.append(turn)
        for c in calls.values():
            calls_made += 1
            try:
                args = json.loads(c["args"] or "{}")
            except json.JSONDecodeError:
                args = {}
            label, result, memory = await run_tool(cid, n, c["name"], args)
            yield {"step": label, "detail": result[:1500], "memory": memory}
            msgs.append({"role": "tool", "tool_call_id": c["id"], "content": result})


def hint_level(cid: str, n: int) -> int:
    return read_json(study(cid) / "hints.json", {}).get(str(n), 0)


@app.get("/api/courses/{cid}/stages/{n}/chat")
def get_chat(cid: str, n: int):
    return {"messages": read_json(study(cid) / "chat" / f"{n}.json", []), "hint": hint_level(cid, n)}


@app.post("/api/courses/{cid}/stages/{n}/chat")
async def chat(cid: str, n: int, req: Request):
    body = await req.json()  # {text, quotes: [{path, start, end, code}], kind: chat | hint | why}
    kind = body.get("kind") or "chat"
    level = hint_level(cid, n)
    if kind == "hint":
        level = min(level + 1, 4)
        shown, extra = T(f"Give me a hint (level {level}/4)", f"给我一个提示（第 {level}/4 级）"), prompt("hint", level=level)
    elif kind == "why":
        shown, extra = T("My tests failed. Can you look at why?", "测试没通过，帮我看看为什么？"), prompt("why", level=max(level, 1))
    else:
        quotes = "".join(f"> {q['path']}:{q['start']}–{q['end']}\n```python\n{q['code']}\n```\n\n"
                         for q in body.get("quotes") or [])
        shown, extra = quotes + (body.get("text") or "").strip(), ""
    user = {"role": "user", "content": shown}
    path = study(cid) / "chat" / f"{n}.json"
    history = read_json(path, [])
    ai()  # fail fast with a clear 400 when AI isn't configured
    summary, recent = await chat_window(cid, n, history)
    system = tutor_context(cid, n) + (f"\n\n## 这一关之前聊过的内容（总结）\n{summary}" if summary else "")
    msgs = [{"role": "system", "content": system},
            *({"role": m["role"], "content": m["content"]} for m in recent
              if m["role"] in ("user", "assistant") and m.get("content")),
            {"role": "user", "content": f"{shown}\n\n{extra}".strip()}]

    async def gen():
        parts = []
        try:
            async for ev in react(cid, n, msgs):
                if "t" in ev and parts and "t" in parts[-1]:
                    parts[-1]["t"] += ev["t"]
                else:
                    parts.append(dict(ev))
                yield json.dumps(ev, ensure_ascii=False) + "\n"
        except Exception as e:
            yield json.dumps({"error": T("AI endpoint error: ", "AI 接口出错：") + str(e)[:300]}, ensure_ascii=False) + "\n"
        finally:  # also runs on Stop. Nothing produced → nothing saved, so the message can be retried
            if parts:
                text = "".join(p.get("t", "") for p in parts)
                write_json(path, history + [user, {"role": "assistant", "content": text, "parts": parts}])
                if kind == "hint":
                    write_json(study(cid) / "hints.json", {**read_json(study(cid) / "hints.json", {}), str(n): level})

    return StreamingResponse(gen(), media_type="application/x-ndjson")


NOTES_RE = re.compile(r"=== NOTES\s*(.*?)\s*(?:=== PROFILE\s*(.*?)\s*)?$", re.S)


@app.post("/api/courses/{cid}/stages/{n}/notes")
async def stage_notes(cid: str, n: int):
    """After a stage is passed: write what was learned into the course notes (+ maybe one profile fact)."""
    _, st, _, _, _ = stage_info(cid, n)
    if any(h in read_text(study(cid) / "notes.md") for h in (f"## 第 {n} 关", f"## Stage {n}:")):
        return {"notes": []}
    chat_path = study(cid) / "chat" / f"{n}.json"
    talk = "\n".join(f"{m['role']}: {m['content'][:600]}" for m in read_json(chat_path, [])
                     if m["role"] in ("user", "assistant") and m.get("content"))[-6000:]
    c = course_dir(cid)
    code = "\n\n".join(f"### {f}\n{(c / f).read_text()}" for f in code_files(cid))[:8000]
    out = await ask([{"role": "system", "content": prompt("stage_notes", language=language())},
                     {"role": "user", "content": f"第 {n} 关「{st['name']}」，用了 {hint_level(cid, n)} 级提示。\n\n"
                                                 f"对话：\n{talk or '没有对话'}\n\n通过时的代码：\n{code}"}])
    m = NOTES_RE.search(out)
    notes, fact = (m[1].strip(), (m[2] or "").strip()) if m else (out.strip(), "")
    await add_memory(cid, "course", T(f"## Stage {n}: {st['name']}", f"## 第 {n} 关 {st['name']}") + f"\n{notes}")
    said = [T(f"📝 Saved notes for stage {n}", f"📝 已记下第 {n} 关的学习笔记")]
    if fact and fact.strip("「」.。").lower() not in ("无", "none", ""):
        await add_memory(cid, "profile", f"- {fact}")
        said.append(T(f"📝 Remembered: {fact}", f"📝 已记住：{fact}"))
    write_json(chat_path, read_json(chat_path, []) + [{"role": "note", "content": s} for s in said])
    return {"notes": said}


async def verify(cdir: Path, cid: str, n: int, files: dict) -> tuple[bool, str]:
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp) / "repo"
        shutil.copytree(cdir, work, ignore=shutil.ignore_patterns(".git", ".study", ".venv", "__pycache__"))
        for f, body in files.items():
            (work / f).parent.mkdir(parents=True, exist_ok=True)
            (work / f).write_text(body + "\n")
        lines, code = [], 1
        async for kind, val in run_tester(work, cid, n):
            if kind == "exit":
                code = val
            else:
                lines.append(val)
        return code == 0, "\n".join(lines)


async def ai_answer(cid: str, n: int) -> tuple[dict, str]:
    msgs = [{"role": "system", "content": tutor_context(cid, n, tools=False) + prompt("answer")},
            {"role": "user", "content": f"请写出能通过第 1 到第 {n} 关全部测试的完整代码。"}]
    for _ in range(2):
        text = await ask(msgs)
        files = {f: body for f, body in FILE_RE.findall(text) if f.startswith("app/") and ".." not in f}
        ok, log = await verify(course_dir(cid), cid, n, files) if files else (False, "没有按格式输出文件")
        if ok:
            return files, T(f"This answer was written by the AI and passes stages 1–{n} in the tester.",
                            f"这是 AI 写的参考答案，已经用测试器跑通了第 1–{n} 关。")
        msgs += [{"role": "assistant", "content": text},
                 {"role": "user", "content": f"没有通过测试，输出如下。请修正后按同样格式重新给出完整文件：\n```\n{log[-3000:]}\n```"}]
    return {}, T("The AI wrote an answer twice and neither passed the tests, so it isn't shown (better no answer than a wrong one). "
                 "Try a stronger model, or go step by step with hints.",
                 "AI 写了两次答案都没能通过测试，所以这次不给你看，免得给你一个错的答案。可以换个更强的模型再试，或者先用提示一步步来。")


@app.post("/api/courses/{cid}/stages/{n}/answer")
async def answer(cid: str, n: int):
    _, _, _, _, sol = stage_info(cid, n)
    if sol and (sol / "code" / "app").exists():
        files = {str(p.relative_to(sol / "code")): p.read_text() for p in sorted((sol / "code" / "app").rglob("*.py"))}
        note = T("This is the official CodeCrafters solution.", "这是 CodeCrafters 官方的参考答案。")
    else:
        files, note = await ai_answer(cid, n)
    msg = note + "".join(f"\n\n**{f}**\n```python\n{body}\n```" for f, body in files.items())
    path = study(cid) / "chat" / f"{n}.json"
    write_json(path, read_json(path, []) + [{"role": "user", "content": T("(Show answer)", "（看答案）")},
                                           {"role": "assistant", "content": msg}])
    return {"message": msg}


@app.post("/api/complete")
async def complete(req: Request):
    b = await req.json()
    s = settings()
    try:
        text = await ask([{"role": "system", "content": prompt("complete")},
                          {"role": "user", "content": f"文件：{b.get('path', '')}\n<prefix>\n{b.get('prefix', '')[-3000:]}</prefix>"
                                                      f"<suffix>{b.get('suffix', '')[:1000]}\n</suffix>\n输出要插入光标处的内容。"}],
                         model=s["completion_model"] or s["chat_model"])
    except HTTPException:
        return {"text": ""}
    lines = [ln for ln in text.split("\n") if not ln.strip().startswith("```")]
    return {"text": lines[0] if lines else ""}


# ---------------------------------------------------------------- sync
# All your data is one git repo (data/). Sync = commit → push snapshot tags → fetch → merge → push.
# Anything going wrong just leaves the data on this device; sync.json says why.

SYNC_LOCK = threading.Lock()


def g(*args) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-c", "core.quotePath=false", *args], cwd=DATA, capture_output=True, text=True)


def init_data():
    if not (DATA / ".git").exists():
        DATA.mkdir(parents=True, exist_ok=True)
        (DATA / ".gitignore").write_text("__pycache__/\n*.pyc\n.venv/\ncourses/*/.study/last_test.txt\n")
        (DATA / ".gitattributes").write_text("memory/*.md merge=union\ncourses/*/.study/notes.md merge=union\n")
        g("init", "-q", "-b", "main")
        if g("config", "user.email").returncode:  # a new device without a git identity
            g("config", "user.name", "Coding Study")
            g("config", "user.email", "coding-study@localhost")
        g("add", "-A")
        g("commit", "-q", "-m", "Start")
    # Old layout still there (it's renamed to *.old once imported). The real data folder only, never a test's.
    if DATA == HOME / "data" and any((HOME / d).exists() for d in ("courses", "memory")):
        import_legacy(HOME)


def import_legacy(old: Path):
    """Before sync, each course was its own git repo in ~/coding-study/courses and memory lived in
    ~/coding-study/memory. Bring them in once, passed-stage snapshots included. The old folders are
    renamed to *.old, never deleted."""
    for f in sorted((old / "courses").glob("*/.study/course.json")):
        src, cid = f.parent.parent, f.parent.parent.name
        dst = DATA / "courses" / cid
        tags = sorted((t for t in run("git", "tag", cwd=src).split() if re.fullmatch(r"stage-\d+", t)), key=lambda t: int(t[6:]))
        root = run("git", "rev-list", "--max-parents=0", "HEAD", cwd=src).split()[0]
        for ref, name in [(root, f"{cid}/start")] + [(t, f"{cid}/{t}") for t in tags]:
            shutil.rmtree(dst, ignore_errors=True)
            dst.mkdir(parents=True)
            archive = subprocess.Popen(["git", "archive", ref], cwd=src, stdout=subprocess.PIPE)
            subprocess.run(["tar", "-x", "-C", str(dst)], stdin=archive.stdout, check=True)
            archive.wait()
            g("add", "-A", "--", f"courses/{cid}")
            g("commit", "-q", "--allow-empty", "-m", f"Import {name}")
            g("tag", "-f", name)
        shutil.rmtree(dst)  # now the current state, your notes and chats included
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns(".git", ".venv", "__pycache__"))
        gi = dst / ".gitignore"
        if gi.exists():
            gi.write_text("".join(ln for ln in gi.read_text().splitlines(keepends=True) if ln.strip() != ".study/"))
    if (old / "memory" / "profile.md").exists():
        (DATA / "memory").mkdir(exist_ok=True)
        shutil.copy(old / "memory" / "profile.md", DATA / "memory" / "profile.md")
    if CONFIG == old / "config.json":
        write_settings(settings())  # shared settings move to data/settings.json
    g("add", "-A")
    if g("diff", "--cached", "--quiet").returncode:
        g("commit", "-q", "-m", "Import data from the old layout")
    for name in ("courses", "memory"):
        if (old / name).exists():
            (old / name).rename(old / f"{name}.old")


def sync_status(ok: bool, message: str) -> dict:
    st = {"ok": ok, "message": message, "time": datetime.now().isoformat(timespec="seconds")}
    write_json(SYNC_STATUS, st)
    return st


class SyncError(Exception):
    pass


def connect_remote():
    """Point data/ at the sync repo. sync_repo = a git URL (any host), or a GitHub repo name
    (created private with gh if missing); empty = coding-study-data on your GitHub account."""
    init_data()
    repo = settings()["sync_repo"].strip() or "coding-study-data"
    if "://" in repo or repo.startswith("git@"):
        url = repo
    else:
        if not shutil.which("gh"):
            raise SyncError(T("gh isn't installed: enter a full git URL, or run the installer again", "没有 gh 命令：填一个完整的 git 仓库地址，或者先装 gh 并登录"))
        view = lambda: subprocess.run(["gh", "repo", "view", repo, "--json", "url", "-q", ".url"], capture_output=True, text=True)  # noqa: E731
        r = view()
        if r.returncode:
            made = subprocess.run(["gh", "repo", "create", repo, "--private"], capture_output=True, text=True)
            if made.returncode:
                raise SyncError(T("Couldn't reach GitHub (signed in?): ", "连不上 GitHub（登录了吗？）：") + made.stderr.strip()[:200])
            r = view()
        url = r.stdout.strip()
        subprocess.run(["gh", "auth", "setup-git"], capture_output=True)
    g("remote", "remove", "origin")
    g("remote", "add", "origin", url)


def merge_json(name: str, ours, theirs):
    if name == "progress.json":
        return {"passed": sorted(set(ours.get("passed", [])) | set(theirs.get("passed", [])))}
    if name == "hints.json":
        return {k: max(ours.get(k, 0), theirs.get(k, 0)) for k in {**ours, **theirs}}
    if isinstance(ours, list) and isinstance(theirs, list):  # chat: keep every message from both sides
        if ours[:len(theirs)] == theirs:
            return ours
        if theirs[:len(ours)] == ours:
            return theirs
        return theirs + [m for m in ours if m not in theirs]
    return theirs


def resolve(path: str) -> tuple[str, str] | None:
    """Settle one conflicted file. Code keeps both versions; returns a note for the student then."""
    ours, theirs, f = g("show", f":2:{path}"), g("show", f":3:{path}"), DATA / path
    if ours.returncode or theirs.returncode:  # deleted on one side: keep whatever still exists
        keep = theirs if ours.returncode else ours
        if keep.returncode:
            g("rm", "-q", "--", path)
        else:
            f.write_text(keep.stdout)
            g("add", "--", path)
        return None
    note = None
    start = g("show", f"{Path(path).parts[1]}/start:{path}") if "/app/" in path else None
    if start and not start.returncode and start.stdout in (ours.stdout, theirs.stdout):
        # one side never touched the starter (e.g. the course was just imported on a new computer): take the other
        f.write_text(theirs.stdout if ours.stdout == start.stdout else ours.stdout)
        g("add", "--", path)
    elif "/app/" in path:  # your code: this device's version stays, the other one is saved next to it
        other = f.with_name(f"{f.stem}.other-device{f.suffix}")
        f.write_text(ours.stdout)
        other.write_text(theirs.stdout)
        g("add", "--", path, str(other.relative_to(DATA)))
        course = DATA / "courses" / Path(path).parts[1]
        note = (Path(path).parts[1], T(f"⚠ {f.relative_to(course)} was changed on another computer too. This computer's version stays where it is; "
                                       f"the other one is saved as {other.relative_to(course)}. Compare them and delete the one you don't want.",
                                       f"⚠ 另一台电脑上的 {f.relative_to(course)} 和这里的不一样。这里的版本留在原处，"
                                       f"另一台的存成了 {other.relative_to(course)}。对比一下，把不要的那个删掉。"))
    elif path.endswith(".json"):
        f.write_text(json.dumps(merge_json(f.name, json.loads(ours.stdout), json.loads(theirs.stdout)), ensure_ascii=False, indent=2))
        g("add", "--", path)
    else:  # guides, shared settings, …: take the other device's version
        f.write_text(theirs.stdout)
        g("add", "--", path)
    return note


def sync() -> dict:
    with SYNC_LOCK:
        try:
            init_data()
            g("add", "-A")
            if g("diff", "--cached", "--quiet").returncode:
                g("commit", "-q", "-m", f"同步：{socket.gethostname()}")
            if g("remote", "get-url", "origin").returncode:
                return sync_status(False, T("On this computer only: no sync repo connected", "只存在本机：还没有连接同步仓库"))
            g("push", "-q", "--force", "origin", "refs/tags/*")  # snapshots: this device's latest wins
            fetched = g("fetch", "-q", "--force", "--tags", "origin")
            if fetched.returncode:
                return sync_status(False, T("Can't reach the sync repo, kept on this computer: ", "连不上同步仓库，先存在本机：") + fetched.stderr.strip()[:200])
            notes = []
            if not g("rev-parse", "-q", "--verify", "origin/main").returncode:
                merged = g("merge", "-q", "--no-edit", "--allow-unrelated-histories", "origin/main")
                if merged.returncode:
                    conflicted = [p for p in g("diff", "--name-only", "-z", "--diff-filter=U").stdout.split("\0") if p]
                    if not conflicted:
                        g("merge", "--abort")
                        return sync_status(False, T("Merge failed, kept on this computer: ", "合并失败，先存在本机：") + merged.stderr.strip()[:200])
                    notes = [n for p in conflicted if (n := resolve(p))]
                    g("commit", "-q", "--no-edit")
            for cid, text in notes:  # tell the student in the chat of the stage they're on
                cur = current_stage(cid)
                chat = DATA / "courses" / cid / ".study" / "chat" / f"{cur}.json"
                write_json(chat, read_json(chat, []) + [{"role": "note", "content": text}])
            if notes:
                g("add", "-A")
                g("commit", "-q", "-m", "同步：两边都改过的代码都保留了")
            pushed = g("push", "-q", "-u", "origin", "main")
            if pushed.returncode:
                return sync_status(False, T("Push failed, kept on this computer: ", "推送失败，先存在本机：") + pushed.stderr.strip()[:200])
            return sync_status(True, T("Synced", "已同步") + (T(f"; {len(notes)} file(s) changed on both computers, both kept",
                                                                 f"，有 {len(notes)} 个文件两边都改过，两份都留着") if notes else ""))
        except Exception as e:  # never lose data over a sync problem
            return sync_status(False, T("Sync error, your data is still on this computer: ", "同步出错，数据还在本机：") + str(e)[:200])


@app.get("/api/sync")
def get_sync():
    remote = g("remote", "get-url", "origin") if (DATA / ".git").exists() else None
    return {**read_json(SYNC_STATUS, {"ok": False, "message": T("Not synced yet", "还没有同步过"), "time": ""}),
            "remote": remote.stdout.strip() if remote and not remote.returncode else ""}


@app.post("/api/sync")
async def sync_now():
    await asyncio.to_thread(sync)
    return get_sync()


@app.post("/api/sync/connect")
async def sync_connect():
    try:
        await asyncio.to_thread(connect_remote)
    except SyncError as e:
        sync_status(False, T("On this computer only: ", "只存在本机：") + str(e))
        return get_sync()
    return await sync_now()


# ---------------------------------------------------------------- GitHub sign-in (for sync)
# GitHub's device flow through gh: the app shows a one-time code, you approve it on github.com,
# then sync connects to your private repo by itself.

GH_LOGIN: dict = {}  # the running `gh auth login --web`: {"proc": Popen, "code": str}


def gh_user() -> str:
    if not shutil.which("gh"):
        return ""
    r = subprocess.run(["gh", "api", "user", "-q", ".login"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


@app.get("/api/github")
def github_status():
    p = GH_LOGIN.get("proc")
    return {"gh": bool(shutil.which("gh")), "user": gh_user(), "code": GH_LOGIN.get("code") if p and p.poll() is None else None}


def finish_login(proc: subprocess.Popen):
    proc.stdout.read()  # returns when GitHub says yes, or the code expires
    if proc.wait():
        return
    subprocess.run(["gh", "auth", "setup-git"], capture_output=True)
    try:
        connect_remote()
    except SyncError as e:
        sync_status(False, T("On this computer only: ", "只存在本机：") + str(e))
        return
    sync()


@app.post("/api/github/login")
def github_login():
    if not shutil.which("gh"):
        raise HTTPException(400, T("gh isn't installed: run the installer again", "没有 gh 命令：重新运行一次安装程序就会装上"))
    p = GH_LOGIN.get("proc")
    if not (p and p.poll() is None):
        p = subprocess.Popen(["gh", "auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             env={**os.environ, "BROWSER": "true", "GH_BROWSER": "true"})  # we open the page ourselves
        p.stdin.write("\n\n\n")
        p.stdin.close()
        timer = threading.Timer(30, p.kill)  # a network that can't reach GitHub would otherwise hang here
        timer.start()
        out, code = [], None
        for line in p.stdout:
            out.append(line.strip())
            if m := re.search(r"one-time code: (\S+)", line):
                code = m[1]
                break
        timer.cancel()
        if not code:
            p.kill()
            said = next((s for s in reversed(out) if s), "")
            raise HTTPException(502, T("GitHub didn't send a code: check your connection (some networks need a proxy for GitHub) and try again",
                                       "GitHub 没有给验证码：检查一下网络（有的网络要开代理才能连 GitHub）再试") + (f" ({said[:200]})" if said else ""))
        GH_LOGIN.update(proc=p, code=code)
        threading.Thread(target=finish_login, args=(p,), daemon=True).start()
    return {"code": GH_LOGIN["code"], "url": "https://github.com/login/device"}

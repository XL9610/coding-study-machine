"""Coding Study backend: CodeCrafters courses + their testers + an AI tutor.

One file on purpose. Data lives outside the repo:
  ~/coding-study/config.json        settings (API key included, chmod 600)
  ~/coding-study/cache/<repo>       cloned course + tester repos (tester binary: <tester>/tester)
  <courses_dir>/<slug>/             your code, a git repo; stage-N tags = passed snapshots
  <courses_dir>/<slug>/.study/      course.json, start.json, progress.json, guide/, chat/, last_test.txt
"""

import asyncio
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import yaml
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from openai import AsyncOpenAI

HOME = Path.home() / "coding-study"
CACHE = HOME / "cache"
CONFIG = HOME / "config.json"
DEFAULTS = {
    "base_url": "https://api.openai.com/v1",
    "api_key": "",
    "chat_model": "",
    "completion_model": "",
    "courses_dir": "~/coding-study/courses",
    "difficulty": "medium",
    "guide_lang": "zh",
    "theme": "dark",
}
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
        raise HTTPException(500, f"`{' '.join(map(str, cmd[:3]))}` 失败：{(r.stderr or r.stdout)[-800:]}")
    return r.stdout


def git(cdir: Path, *args) -> str:
    return run("git", *args, cwd=cdir)


# ---------------------------------------------------------------- settings

def settings() -> dict:
    return {**DEFAULTS, **read_json(CONFIG, {})}


def courses_dir() -> Path:
    return Path(settings()["courses_dir"]).expanduser()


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
    HOME.mkdir(parents=True, exist_ok=True)
    CONFIG.touch(mode=0o600)
    CONFIG.write_text(json.dumps(s, indent=2))
    return get_settings()


# ---------------------------------------------------------------- AI

def ai() -> tuple[AsyncOpenAI, dict]:
    s = settings()
    if not s["api_key"] or not s["chat_model"]:
        raise HTTPException(400, "还没有配置 AI：去设置页填接口地址、API Key 和聊天模型")
    return AsyncOpenAI(base_url=s["base_url"], api_key=s["api_key"]), s


async def ask(messages, model=None) -> str:
    client, s = ai()
    try:
        r = await client.chat.completions.create(model=model or s["chat_model"], messages=messages)
    except Exception as e:
        raise HTTPException(502, f"AI 接口出错：{str(e)[:300]}")
    return r.choices[0].message.content or ""


@app.get("/api/models")
async def list_models():
    client, _ = ai()
    try:
        return sorted(m.id for m in (await client.models.list()).data)
    except Exception:
        return []  # some endpoints don't support listing; the picker then shows just the current model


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
        raise HTTPException(404, f"没有找到课程 {cid}")
    return d


def study(cid: str) -> Path:
    return course_dir(cid) / ".study"


def meta(cid: str) -> dict:
    return read_json(study(cid) / "course.json", {})


def definition(cid: str) -> dict:
    return yaml.safe_load((CACHE / meta(cid)["repo"] / "course-definition.yml").read_text())


def stages(cid: str) -> list[dict]:
    passed = set(read_json(study(cid) / "progress.json", {"passed": []})["passed"])
    out, cur = [], False
    for i, st in enumerate(definition(cid)["stages"], 1):
        status = "pass" if i in passed else ("" if cur else "cur")
        cur = cur or status == "cur"
        out.append({"n": i, "slug": st["slug"], "name": st["name"],
                    "difficulty": st.get("difficulty", ""), "status": status})
    return out


def stage_info(cid: str, n: int):
    d = definition(cid)
    if not 1 <= n <= len(d["stages"]):
        raise HTTPException(404, f"没有第 {n} 关")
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
        run("git", "clone", "-q", "--depth", "1", f"https://github.com/{owner}/{repo}", str(dest))
    return dest


def _import(owner: str, repo: str) -> dict:
    src = fetch(owner, repo)
    if not (src / "course-definition.yml").exists():
        raise HTTPException(400, "这个仓库里没有 course-definition.yml，不是 CodeCrafters 课程")
    d = yaml.safe_load((src / "course-definition.yml").read_text())
    starter = src / "compiled_starters" / "python"
    if not starter.exists():
        raise HTTPException(400, "这门课没有 Python 版本")
    tester = f"{d['slug']}-tester"
    run("go", "build", "-o", "tester", "./cmd/tester", cwd=fetch(owner, tester))
    cdir = courses_dir() / d["slug"]
    if not (cdir / ".git").exists():
        shutil.copytree(starter, cdir, dirs_exist_ok=True)
        with open(cdir / ".gitignore", "a") as f:
            f.write("\n.study/\n")
        git(cdir, "init", "-q")
        git(cdir, "add", "-A")
        git(cdir, "commit", "-q", "-m", "Starter code")
    write_json(cdir / ".study" / "course.json", {"owner": owner, "repo": repo, "tester": tester})
    return {"id": d["slug"]}


@app.post("/api/courses/import")
async def import_course(req: Request):
    m = REPO_RE.fullmatch(((await req.json()).get("repo_url") or "").strip())
    if not m:
        raise HTTPException(400, "地址格式应为 github.com/owner/build-your-own-xxx")
    return await asyncio.to_thread(_import, *m.groups())


@app.get("/api/courses")
def list_courses():
    root = courses_dir()
    out = []
    for f in sorted(root.glob("*/.study/course.json")) if root.exists() else []:
        cid = f.parent.parent.name
        d, st = definition(cid), stages(cid)
        out.append({
            "id": cid,
            "name": d.get("short_name") or d["name"],
            "description": d.get("short_description_md", ""),
            "difficulty": d.get("marketing", {}).get("difficulty", ""),
            "category": "AI" if cid in AI_COURSES else "Systems",
            "total": len(st),
            "done": sum(s["status"] == "pass" for s in st),
            "started": (f.parent / "start.json").exists(),
        })
    return out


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


GUIDE_PROMPT = """把下面这一关的英文说明改写成简单易懂的中文，给正在学编程的人看。
要求：
- 先用一两句话说清楚“这一关要做什么”，再讲细节。
- 短句、口语化；专业名词第一次出现时用一句话解释。
- 代码块、命令、输入输出示例原样保留，不要翻译里面的内容。
- 最后加一小段「在真实系统里」：说明这一关对应真实软件（比如 GPT-2 的 tokenizer、Redis）里的哪一部分。
- 直接输出 Markdown，不要额外的开场白。"""


@app.post("/api/courses/{cid}/stages/{n}/guide")
async def make_guide(cid: str, n: int):
    d, st, original, _, _ = stage_info(cid, n)
    text = await ask([{"role": "system", "content": GUIDE_PROMPT},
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
        raise HTTPException(400, "只能读写 app/ 目录下的文件")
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
    d, m = definition(cid), meta(cid)
    cases = [{"slug": s["slug"], "tester_log_prefix": f"stage-{i}", "title": f"Stage #{i}: {s['name']}"}
             for i, s in enumerate(d["stages"][:upto], 1)]
    env = {**os.environ, "CODECRAFTERS_REPOSITORY_DIR": str(cdir),
           "CODECRAFTERS_TEST_CASES_JSON": json.dumps(cases)}
    proc = await asyncio.create_subprocess_exec(
        str(CACHE / m["tester"] / "tester"), env=env, cwd=tempfile.gettempdir(),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        async for raw in proc.stdout:
            yield "line", ANSI.sub("", raw.decode(errors="replace")).rstrip("\n")
        yield "exit", await proc.wait()
    finally:
        if proc.returncode is None:  # client went away mid-run
            proc.kill()


def tag_exists(cdir: Path, n: int) -> bool:
    return subprocess.run(["git", "rev-parse", "-q", "--verify", f"refs/tags/stage-{n}"],
                          cwd=cdir, capture_output=True).returncode == 0


def mark_passed(cid: str, n: int):
    p = study(cid) / "progress.json"
    prog = read_json(p, {"passed": []})
    prog["passed"] = sorted(set(prog["passed"]) | set(range(1, n + 1)))
    write_json(p, prog)
    c = course_dir(cid)
    git(c, "add", "-A")
    git(c, "commit", "-q", "--allow-empty", "-m", f"Pass stage {n}: {definition(cid)['stages'][n - 1]['name']}")
    git(c, "tag", "-f", f"stage-{n}")


@app.post("/api/courses/{cid}/stages/{n}/test")
async def test_stage(cid: str, n: int):
    cdir = course_dir(cid)
    stage_info(cid, n)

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
        raise HTTPException(404, f"第 {n} 关没有保存的代码（只有你亲自跑通的那一关才会保存）")
    files = git(c, "ls-tree", "-r", "--name-only", f"stage-{n}", "--", "app").split("\n")
    return {f: git(c, "show", f"stage-{n}:{f}") for f in files if f and "__pycache__" not in f}


@app.post("/api/courses/{cid}/stages/{n}/restore")
def restore(cid: str, n: int):
    c = course_dir(cid)
    if not tag_exists(c, n):
        raise HTTPException(404, f"第 {n} 关没有保存的代码")
    git(c, "add", "-A")  # commit current work first so the restore can be undone from git history
    git(c, "commit", "-q", "--allow-empty", "-m", f"Before restoring stage {n}")
    git(c, "restore", f"--source=stage-{n}", "--staged", "--worktree", "--", "app")
    return {"ok": True}


# ---------------------------------------------------------------- tutor

DIFF_HELP = {
    "easy": "可以说得具体：直接指出哪一行、哪里错了、为什么错。",
    "medium": "指出问题大概在哪个区域、应该往什么方向想，但不点破具体改法。",
    "hard": "只用提问来引导，不指出具体位置，让学生自己发现。",
}
GOALS = {"understand": "看懂原理", "build": "能自己写出来", "interview": "能在面试里讲清楚"}


def tutor_context(cid: str, n: int) -> str:
    d, st, original, hints, _ = stage_info(cid, n)
    pref = read_json(study(cid) / "start.json", {})
    diff = pref.get("difficulty") or settings()["difficulty"]
    c = course_dir(cid)
    code = "\n\n".join(f"### {f}\n```python\n{(c / f).read_text()}\n```" for f in code_files(cid))
    last = study(cid) / "last_test.txt"
    hint_txt = "\n\n".join(f"**{h.get('title_markdown', '')}**\n{h.get('body_markdown', '')}" for h in hints)
    return f"""你是一位耐心的编程导师。学生正在用 Python 从零实现「{d['name']}」，现在是第 {n}/{len(d['stages'])} 关「{st['name']}」。
学生的目标：{GOALS.get(pref.get('goal'), '能自己写出来')}。想重点学：{pref.get('focus') or '没有特别指定'}。
帮助程度：{DIFF_HELP.get(diff, DIFF_HELP['medium'])}

规则：
1. 默认只给提示，不要写出这一关的完整答案代码；必要时可以给不超过 3 行的示意片段。
2. 用简单易懂的中文，短句，先说结论。专业名词第一次出现时用一句话解释。
3. 学生引用了代码时，针对那段代码回答。
4. 学生问的是概念（比如 UTF-8、BPE）时，可以把概念本身完整讲清楚。

## 关卡说明（英文原文）
{original}

## 官方提示（只供你参考，不要整段照搬给学生）
{hint_txt or '无'}

## 学生当前的代码
{code}

## 最近一次测试输出
```
{last.read_text()[-4000:] if last.exists() else '还没有运行过测试'}
```"""


@app.get("/api/courses/{cid}/stages/{n}/chat")
def get_chat(cid: str, n: int):
    return read_json(study(cid) / "chat" / f"{n}.json", [])


@app.post("/api/courses/{cid}/stages/{n}/chat")
async def chat(cid: str, n: int, req: Request):
    body = await req.json()  # {text, quotes: [{path, start, end, code}]}
    quotes = "".join(f"> {q['path']}:{q['start']}–{q['end']}\n```python\n{q['code']}\n```\n\n"
                     for q in body.get("quotes") or [])
    user = {"role": "user", "content": quotes + (body.get("text") or "").strip()}
    path = study(cid) / "chat" / f"{n}.json"
    history = read_json(path, [])
    client, s = ai()
    msgs = [{"role": "system", "content": tutor_context(cid, n)},
            *({"role": m["role"], "content": m["content"]} for m in history[-20:]), user]
    try:
        stream = await client.chat.completions.create(model=s["chat_model"], messages=msgs, stream=True)
    except Exception as e:
        raise HTTPException(502, f"AI 接口出错：{str(e)[:300]}")

    async def gen():
        out = []
        try:
            async for chunk in stream:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    out.append(delta)
                    yield delta
        finally:  # also runs when the user presses Stop: keep the partial answer
            write_json(path, history + [user, {"role": "assistant", "content": "".join(out)}])

    return StreamingResponse(gen(), media_type="text/plain; charset=utf-8")


ANSWER_RULES = """

## 现在的任务
学生点了「看答案」。这一次忽略“只给提示”的规则，写出能通过测试的完整代码。
输出格式必须严格如下，每个文件一段，写完整文件内容，不要用 markdown 代码块包裹，不要任何解释：
=== FILE: app/main.py
<完整文件内容>
=== END"""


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
    msgs = [{"role": "system", "content": tutor_context(cid, n) + ANSWER_RULES},
            {"role": "user", "content": f"请写出能通过第 1 到第 {n} 关全部测试的完整代码。"}]
    for _ in range(2):
        text = await ask(msgs)
        files = {f: body for f, body in FILE_RE.findall(text) if f.startswith("app/") and ".." not in f}
        ok, log = await verify(course_dir(cid), cid, n, files) if files else (False, "没有按格式输出文件")
        if ok:
            return files, f"这是 AI 写的参考答案，已经用测试器跑通了第 1–{n} 关。"
        msgs += [{"role": "assistant", "content": text},
                 {"role": "user", "content": f"没有通过测试，输出如下。请修正后按同样格式重新给出完整文件：\n```\n{log[-3000:]}\n```"}]
    return {}, "AI 写了两次答案都没能通过测试，所以这次不给你看，免得给你一个错的答案。可以换个更强的模型再试，或者先用提示一步步来。"


@app.post("/api/courses/{cid}/stages/{n}/answer")
async def answer(cid: str, n: int):
    _, _, _, _, sol = stage_info(cid, n)
    if sol and (sol / "code" / "app").exists():
        files = {str(p.relative_to(sol / "code")): p.read_text() for p in sorted((sol / "code" / "app").rglob("*.py"))}
        note = "这是 CodeCrafters 官方的参考答案。"
    else:
        files, note = await ai_answer(cid, n)
    msg = note + "".join(f"\n\n**{f}**\n```python\n{body}\n```" for f, body in files.items())
    path = study(cid) / "chat" / f"{n}.json"
    write_json(path, read_json(path, []) + [{"role": "user", "content": "（看答案）"},
                                           {"role": "assistant", "content": msg}])
    return {"message": msg}


COMPLETE_PROMPT = "你是代码补全引擎。只输出光标处要插入的代码，最多一行。不要解释，不要 markdown，不要重复光标前已有的内容。"


@app.post("/api/complete")
async def complete(req: Request):
    b = await req.json()
    s = settings()
    try:
        text = await ask([{"role": "system", "content": COMPLETE_PROMPT},
                          {"role": "user", "content": f"文件：{b.get('path', '')}\n<prefix>\n{b.get('prefix', '')[-3000:]}</prefix>"
                                                      f"<suffix>{b.get('suffix', '')[:1000]}\n</suffix>\n输出要插入光标处的内容。"}],
                         model=s["completion_model"] or s["chat_model"])
    except HTTPException:
        return {"text": ""}
    lines = [ln for ln in text.split("\n") if not ln.strip().startswith("```")]
    return {"text": lines[0] if lines else ""}

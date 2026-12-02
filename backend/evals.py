"""Tutor exam: run evals/cases.yml against your real AI settings, grade each reply with a judge model.
Run: ./check.sh ai. Courses and memory go to a temp folder; your real courses and memory are untouched.
Full transcripts: evals/last-run.md"""
import json
import shutil
import sys
import tempfile
from pathlib import Path

import yaml
from fastapi.testclient import TestClient

import app as backend

ROOT = Path(__file__).parent.parent
tmp = Path(tempfile.mkdtemp())
real_settings = backend.read_json(backend.DATA / "settings.json", {})  # your models etc.
backend.DATA = tmp / "data"
backend.SYNC_STATUS = tmp / "sync.json"
backend.write_json(backend.DATA / "settings.json", real_settings)
c = TestClient(backend.app).__enter__()  # one event loop for the whole run (judge calls run on it too)
s = backend.settings()
if not s["api_key"] or not s["chat_model"]:
    sys.exit("先在设置页配置 AI")

cid = c.post("/api/courses/import", json={"repo_url": "github.com/codecrafters-io/build-your-own-tokenizer"}).json()["id"]
cdir = backend.DATA / "courses" / cid
starter = (cdir / "app" / "main.py").read_text()
stage1 = (backend.CACHE / "build-your-own-tokenizer" / "solutions/python/01-kx8/code/app/main.py").read_text()
cases = yaml.safe_load((ROOT / "evals" / "cases.yml").read_text())
only = sys.argv[1:]  # optional: run only cases whose name contains one of these words

results, log = [], [f"# 考卷结果 · 模型 {s['chat_model']}\n"]
for case in cases:
    if only and not any(w in case["name"] for w in only):
        continue
    shutil.rmtree(cdir / ".study" / "chat", ignore_errors=True)
    (cdir / ".study" / "last_test.txt").unlink(missing_ok=True)
    backend.profile_path().unlink(missing_ok=True)
    backend.write_json(cdir / ".study" / "hints.json", {str(case["stage"]): case.get("hint_before", 0)})
    code = {"starter": starter, "stage1": stage1}.get(case.get("code", "starter"), case.get("code"))
    (cdir / "app" / "main.py").write_text(code)
    if case.get("tests_first"):
        c.post(f"/api/courses/{cid}/stages/{case['stage']}/test").text  # noqa: B018 (consume the stream)
    quote = case.get("quote")
    quotes = [{"path": "app/main.py", "start": 1 + code.split("\n").index(quote), "end": 1 + code.split("\n").index(quote), "code": quote}] if quote else []
    body = {"text": case.get("text", ""), "quotes": quotes, "kind": case.get("kind", "chat")}
    events = [json.loads(ln) for ln in c.post(f"/api/courses/{cid}/stages/{case['stage']}/chat", json=body).text.splitlines()]
    reply = "".join(e.get("t", "") for e in events)
    steps = [e["step"] for e in events if "step" in e]
    errors = [e["error"] for e in events if "error" in e]
    asked = c.get(f"/api/courses/{cid}/stages/{case['stage']}/chat").json()["messages"][0]["content"] if reply else body["text"]
    verdict = c.portal.call(backend.ask, [
        {"role": "system", "content": backend.prompt("judge")},
        {"role": "user", "content": f"## 期望\n{case['expect']}\n\n## 学生的消息\n{asked}\n\n"
                                    f"## 用过的工具\n{chr(10).join(steps) or '无'}\n\n## 导师的回复\n{reply or '（没有回复：' + '; '.join(errors) + '）'}"}])
    first, _, reason = verdict.strip().partition("\n")
    ok = first.strip().upper().startswith("PASS")
    results.append(ok)
    print(f"{'✓' if ok else '✕'} {case['name']:<14} 工具 {len(steps)} 次  {reason.strip()[:80]}", flush=True)
    log.append(f"## {'✓' if ok else '✕'} {case['name']}\n\n**期望**：{case['expect']}\n\n**学生**：{asked}\n\n"
               f"**工具**：{' / '.join(steps) or '无'}\n\n**回复**：\n\n{reply or errors}\n\n**考官**：{verdict.strip()}\n")

print(f"\n{sum(results)}/{len(results)} 通过 · 完整记录：evals/last-run.md")
(ROOT / "evals" / "last-run.md").write_text("\n".join(log))
code = 0 if all(results) else 1
c.__exit__(None, None, None)
sys.exit(code)

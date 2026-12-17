"""End-to-end self-check against the real tokenizer course. Run: ./check.sh (or uv run --with httpx python test_app.py)."""
import json
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

import app as backend

tmp = Path(tempfile.mkdtemp())
backend.CONFIG = tmp / "config.json"  # keep the real config and memory untouched; course cache is shared
backend.DATA = tmp / "data"
backend.SYNC_STATUS = tmp / "sync.json"
c = TestClient(backend.app)

# settings: key is stored but only shown masked, masked value never overwrites it
c.put("/api/settings", json={"api_key": "sk-test-123456789", "theme": "light"})
assert "api_key" not in json.loads((backend.DATA / "settings.json").read_text())  # key stays on this device
assert json.loads((backend.DATA / "settings.json").read_text())["theme"] == "light"
assert set(json.loads(backend.CONFIG.read_text())) == backend.LOCAL
s = c.get("/api/settings").json()
assert s["api_key_masked"] == "sk-…6789" and "api_key" not in s, s
c.put("/api/settings", json={"api_key": s["api_key_masked"]})
assert backend.settings()["api_key"] == "sk-test-123456789"

assert c.post("/api/courses/import", json={"repo_url": "not a url"}).status_code == 400
r = c.post("/api/courses/import", json={"repo_url": "github.com/codecrafters-io/build-your-own-tokenizer"})
assert r.status_code == 200, r.text
cid = r.json()["id"]
st = c.get(f"/api/courses/{cid}/stages").json()
assert len(st) == 8 and st[0]["status"] == "cur" and st[1]["status"] == "", st

# files: only app/ is reachable
assert c.get(f"/api/courses/{cid}/file", params={"path": "../.study/course.json"}).status_code == 400
assert c.get(f"/api/courses/{cid}/file", params={"path": "app/../your_program.sh"}).status_code == 400
main = c.get(f"/api/courses/{cid}/file", params={"path": "app/main.py"}).json()["content"]
assert c.get(f"/api/courses/{cid}/stages/1").json()["files"] == ["app/main.py"]

# starter fails stage 1
events = [json.loads(ln) for ln in c.post(f"/api/courses/{cid}/stages/1/test").text.splitlines()]
assert events[-1] == {"done": True, "passed": False, "status": {"1": "fail"}}, events[-1]

# uncommented starter passes stage 1 -> progress + snapshot tag
solved = main.replace("    # command", "    command").replace("    # if command", "    if command") \
    .replace("    #     ", "        ").replace("    # else:", "    else:")
c.put(f"/api/courses/{cid}/file", params={"path": "app/main.py"}, json={"content": solved})
events = [json.loads(ln) for ln in c.post(f"/api/courses/{cid}/stages/1/test").text.splitlines()]
assert events[-1]["passed"] is True, events[-1]
st = c.get(f"/api/courses/{cid}/stages").json()
assert st[0]["status"] == "pass" and st[1]["status"] == "cur", st
assert c.get(f"/api/courses/{cid}/stages/1/snapshot").json()["app/main.py"] == solved

# restore brings the passed code back
c.put(f"/api/courses/{cid}/file", params={"path": "app/main.py"}, json={"content": "broken"})
assert c.post(f"/api/courses/{cid}/stages/1/restore").status_code == 200
assert c.get(f"/api/courses/{cid}/file", params={"path": "app/main.py"}).json()["content"] == solved
assert c.get(f"/api/courses/{cid}/stages/3/snapshot").status_code == 404

# stage 2 ships an official solution: answer uses it without calling AI
msg = c.post(f"/api/courses/{cid}/stages/2/answer").json()["message"]
assert msg.startswith("This is the official CodeCrafters solution") and "app/main.py" in msg
assert c.get(f"/api/courses/{cid}/stages/2/chat").json()["messages"][-1]["content"] == msg

# ---- fake OpenAI-compatible endpoint: lists models, streams a ReAct turn, answers plain asks
import http.server, threading  # noqa: E401
seen = []  # request bodies the fake AI received


def chunk(delta, finish=None):
    return "data: " + json.dumps({"id": "x", "object": "chat.completion.chunk", "created": 0, "model": "m",
                                  "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}) + "\n\n"


class FakeAI(http.server.BaseHTTPRequestHandler):
    def reply(self, code, body, ctype="application/json"):
        self.send_response(code); self.send_header("Content-Type", ctype); self.end_headers(); self.wfile.write(body.encode())

    def do_GET(self):
        if self.path != "/v1/models":
            return self.reply(404, "{}")
        self.reply(200, json.dumps({"object": "list", "data": [{"id": i, "object": "model", "created": 0, "owned_by": "x"} for i in ("b-model", "a-model")]}))

    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        seen.append(b)
        if b["model"] == "no-tools" and "tools" in b:
            return self.reply(400, json.dumps({"error": {"message": "tools not supported"}}))
        if not b.get("stream"):  # ask(): stage notes / summaries / condense
            text = "=== NOTES\n- 学会了把文件读成 bytes\n=== PROFILE\n喜欢先看例子"
            return self.reply(200, json.dumps({"id": "x", "object": "chat.completion", "created": 0, "model": "m", "choices": [
                {"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}]}))
        if "tools" in b and b["messages"][-1]["role"] != "tool":  # first step: act
            out = chunk({"role": "assistant", "content": "我先看看你的代码。"}) + chunk({"tool_calls": [
                {"index": 0, "id": "c1", "type": "function", "function": {"name": "read_file", "arguments": '{"path": "app/main.py"}'}},
                {"index": 1, "id": "c2", "type": "function", "function": {"name": "remember", "arguments": '{"text": "喜欢先看例子", "scope": "profile"}'}}]}) \
                + chunk({}, "tool_calls")
        else:  # observed the tool results (or no tools): answer
            out = chunk({"role": "assistant", "content": "提示：看看 "}) + chunk({"content": "sys.argv。"}) + chunk({}, "stop")
        self.reply(200, out + "data: [DONE]\n\n", "text/event-stream")

    def log_message(self, *a): pass


srv = http.server.HTTPServer(("127.0.0.1", 0), FakeAI)
threading.Thread(target=srv.serve_forever, daemon=True).start()
fake = f"http://127.0.0.1:{srv.server_port}/v1"

# model picker: lists the endpoint's models; an endpoint that can't list gives [] instead of an error
c.put("/api/settings", json={"base_url": fake, "chat_model": "a-model"})
assert c.get("/api/models").json() == ["a-model", "b-model"]
c.put("/api/settings", json={"base_url": fake.replace("/v1", "/nope")})
assert c.get("/api/models").json() == []

# provider detection: a telling prefix goes to one provider only; plain sk- keys try the list
assert [n for n, _ in backend.candidates("sk-or-v1-abc")] == ["OpenRouter"]
assert backend.candidates("sk-0123")[0][0] == "DeepSeek" and backend.candidates("hello") == []
real = backend.PROVIDERS
backend.PROVIDERS = [("Fake", fake, "")]
r = c.post("/api/settings/detect", json={"api_key": "sk-new-key-1234"}).json()
backend.PROVIDERS = real
assert r["provider"] == "Fake" and r["settings"]["base_url"] == fake and r["settings"]["api_key_masked"] == "sk-…1234", r

# ReAct chat: model reads a file + remembers (tool steps), then answers; steps and text are saved in order
def chat(body):
    return [json.loads(ln) for ln in c.post(f"/api/courses/{cid}/stages/2/chat", json=body).text.splitlines()]

ev = chat({"text": "怎么开始？"})
steps = [e["step"] for e in ev if "step" in e]
assert steps == ["📄 Read app/main.py", "📝 Remembered: 喜欢先看例子"], ev
assert "".join(e.get("t", "") for e in ev) == "我先看看你的代码。提示：看看 sys.argv。", ev
tool_msgs = [m for m in seen[-1]["messages"] if m["role"] == "tool"]  # the model observed both results
assert "def main" in tool_msgs[0]["content"] and tool_msgs[1]["content"] == "已记录", tool_msgs
assert backend.profile_path().read_text().strip() == "- 喜欢先看例子"
saved = c.get(f"/api/courses/{cid}/stages/2/chat").json()
last = saved["messages"][-1]
assert [list(p) for p in last["parts"]] == [["t"], ["step", "detail", "memory"], ["step", "detail", "memory"], ["t"]], last
assert last["parts"][2]["memory"] is True and saved["hint"] == 0

# hint ladder: each Hint press goes one level up, capped at 4; the level instruction reaches the model
for want in (1, 2):
    chat({"kind": "hint"})
    assert c.get(f"/api/courses/{cid}/stages/2/chat").json()["hint"] == want
assert "第 2/4 级" in [m for m in seen[-1]["messages"] if m["role"] == "user"][-1]["content"]

# model without tool support: falls back to plain chat with the code inside the prompt
c.put("/api/settings", json={"chat_model": "no-tools"})
ev = chat({"text": "还在吗"})
assert [e for e in ev if "step" in e] == [] and "".join(e.get("t", "") for e in ev) == "提示：看看 sys.argv。", ev
assert "```python" in seen[-1]["messages"][0]["content"] and "tools" not in seen[-1]
c.put("/api/settings", json={"chat_model": "a-model"})

# stage notes after passing: course notes + one profile fact, announced in the chat; only once per stage
said = c.post(f"/api/courses/{cid}/stages/1/notes").json()["notes"]
assert said == ["📝 Saved notes for stage 1", "📝 Remembered: 喜欢先看例子"], said
assert "## Stage 1:" in (backend.DATA / "courses" / cid / ".study" / "notes.md").read_text()
assert c.post(f"/api/courses/{cid}/stages/1/notes").json()["notes"] == []
mem = c.get("/api/memory").json()
assert mem["courses"][0]["id"] == cid and "学会了" in mem["courses"][0]["notes"], mem
c.put("/api/memory", json={"profile": "- 改过的"})
assert c.get("/api/memory").json()["profile"] == "- 改过的"

# ---- sync between two devices through a bare repo standing in for GitHub
import subprocess  # noqa: E402
remote = tmp / "remote.git"
subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(remote)], check=True)
dev_a, dev_b = backend.DATA, tmp / "data-b"
assert backend.sync()["message"].startswith("On this computer only")  # not connected yet: local fallback, nothing lost
c.put("/api/settings", json={"sync_repo": f"file://{remote}"})
assert c.post("/api/sync/connect").json()["ok"] is True
backend.DATA = dev_b  # a second device, same account
assert backend.sync()["message"].startswith("On this computer only")
backend.connect_remote()
assert backend.sync()["ok"] is True
assert c.get(f"/api/courses/{cid}/stages").json()[0]["status"] == "pass"  # progress came over
assert c.get(f"/api/courses/{cid}/stages/1/snapshot").json()["app/main.py"] == solved  # snapshot tag too
assert backend.profile_path().read_text().strip() == "- 改过的"  # memory too
# both devices change the code and chat of the same stage
main_rel = f"courses/{cid}/app/main.py"
(dev_b / main_rel).write_text("# from B\n")
chat2 = f"courses/{cid}/.study/chat/2.json"
b_chat = json.loads((dev_b / chat2).read_text()) + [{"role": "user", "content": "B 的问题"}]
(dev_b / chat2).write_text(json.dumps(b_chat, ensure_ascii=False))
assert backend.sync()["ok"]
backend.DATA = dev_a
(dev_a / main_rel).write_text("# from A\n")
a_chat = json.loads((dev_a / chat2).read_text()) + [{"role": "user", "content": "A 的问题"}]
(dev_a / chat2).write_text(json.dumps(a_chat, ensure_ascii=False))
r = backend.sync()
assert r["ok"] and "both kept" in r["message"], r
assert (dev_a / main_rel).read_text() == "# from A\n"  # this device's code stays
assert (dev_a / f"courses/{cid}/app/main.other-device.py").read_text() == "# from B\n"  # the other one is kept
merged = [m["content"] for m in json.loads((dev_a / chat2).read_text())]
assert "A 的问题" in merged and "B 的问题" in merged, merged  # chat from both devices
assert any("app/main.py was changed on another computer" in m["content"] for m in json.loads((dev_a / f"courses/{cid}/.study/chat/2.json").read_text())
           if m["role"] == "note")  # stage 2 is the current one: told there
backend.DATA = dev_b
assert backend.sync()["ok"] and (dev_b / f"courses/{cid}/app/main.other-device.py").exists()
# a new computer imports the same course before connecting: its untouched starter must not win over real code
backend.DATA = tmp / "data-c"
assert c.post("/api/courses/import", json={"repo_url": "github.com/codecrafters-io/build-your-own-tokenizer"}).status_code == 200
backend.connect_remote()
assert backend.sync()["ok"]
assert (backend.DATA / main_rel).read_text() == "# from A\n"
assert (backend.DATA / f"courses/{cid}/app/main.other-device.py").read_text() == "# from B\n"  # the earlier one, not a starter copy

# ---- a course synced from another computer whose content isn't on this one: the list still loads, the rest works,
# and the content is downloaded in the background
import shutil, time  # noqa: E401, E402
real_cache, real_fetch = backend.CACHE, backend.fetch
other = backend.DATA / "courses" / "kafka" / ".study"
backend.write_json(other / "course.json", {"owner": "codecrafters-io", "repo": "build-your-own-kafka", "tester": "kafka-tester"})
backend.write_json(other / "start.json", {"goal": "build"})
backend.write_json(other / "progress.json", {"passed": [1]})


def course(i):
    r = c.get("/api/courses")
    assert r.status_code == 200, r.text
    return next(k for k in r.json() if k["id"] == i)


def wait(i):
    end = time.time() + 60
    while (k := course(i))["content"] == "downloading":
        assert time.time() < end, k
        time.sleep(0.05)
    return k


gate, online = threading.Event(), False


def fake_fetch(owner, repo):
    gate.wait(30)
    if not online:
        raise backend.HTTPException(500, "offline")
    if repo == "build-your-own-kafka":  # any course definition will do
        shutil.copytree(real_cache / "build-your-own-tokenizer", backend.CACHE / repo)
    return backend.CACHE / repo


def fake_build(owner, tester):
    (backend.CACHE / tester).mkdir()
    shutil.copy(real_cache / "tokenizer-tester" / "tester", backend.CACHE / tester / "tester")


real_build = backend.build_tester
backend.CACHE, backend.fetch, backend.build_tester = tmp / "cache", fake_fetch, fake_build
backend.CACHE.mkdir()
for name in ("build-your-own-tokenizer", "tokenizer-tester"):
    (backend.CACHE / name).symlink_to(real_cache / name)
k = course("kafka")
assert (k["content"], k["total"], k["done"], k["started"]) == ("downloading", 0, 1, True), k
assert course(cid)["content"] == "ready" and course(cid)["total"] == 8
assert c.get("/api/courses/kafka/stages").status_code == 503 and backend.current_stage("kafka") == 2
gate.set()
assert (k := wait("kafka"))["content"] == "failed" and k["error"] == "offline", k
assert course("kafka")["content"] == "failed"  # no endless retrying on its own
online = True
assert c.post("/api/courses/kafka/download").status_code == 200
assert (k := wait("kafka"))["content"] == "ready" and (k["total"], k["done"]) == (8, 1), k
(backend.CACHE / "kafka-tester" / "tester").unlink()  # only the tester is gone: the course opens, tests say why they can't run
gate.clear(); online = False
assert (k := course("kafka"))["total"] == 8 and k["content"] != "ready", k
assert c.get("/api/courses/kafka/stages").status_code == 200
(other / "course.json").write_text("{}")  # broken metadata: only that course fails
assert course("kafka")["content"] == "failed" and course(cid)["content"] == "ready"
gate.set()
shutil.rmtree(other.parent)
backend.CACHE, backend.fetch, backend.build_tester = real_cache, real_fetch, real_build

backend.DATA = dev_b
c.put("/api/settings", json={"sync_repo": f"file://{tmp}/nope.git"})
backend.connect_remote()
assert backend.sync()["message"].startswith("Can't reach the sync repo")  # broken remote: local fallback

# language setting: user-facing text follows it (English by default)
assert c.get("/api/courses/nope/stages").json()["detail"] == "No course called nope"
c.put("/api/settings", json={"guide_lang": "zh"})
assert c.get("/api/courses/nope/stages").json()["detail"] == "没有找到课程 nope"
assert "简体中文" in backend.tutor_context(cid, 2)

print("all checks passed")

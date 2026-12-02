"""End-to-end self-check against the real tokenizer course. Run: ./check.sh (or uv run --with httpx python test_app.py)."""
import json
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

import app as backend

tmp = Path(tempfile.mkdtemp())
backend.CONFIG = tmp / "config.json"  # keep the real config untouched; course cache is shared
c = TestClient(backend.app)

# settings: key is stored but only shown masked, masked value never overwrites it
c.put("/api/settings", json={"courses_dir": str(tmp / "courses"), "api_key": "sk-test-123456789"})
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
assert msg.startswith("这是 CodeCrafters 官方的参考答案") and "app/main.py" in msg
assert c.get(f"/api/courses/{cid}/stages/2/chat").json()[-1]["content"] == msg

# model picker: lists the endpoint's models; an endpoint that can't list gives [] instead of an error
import http.server, threading  # noqa: E401
class FakeAI(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"object": "list", "data": [{"id": i, "object": "model", "created": 0, "owned_by": "x"} for i in ("b-model", "a-model")]}).encode()
        self.send_response(200 if self.path == "/v1/models" else 404); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
srv = http.server.HTTPServer(("127.0.0.1", 0), FakeAI); threading.Thread(target=srv.serve_forever, daemon=True).start()
c.put("/api/settings", json={"base_url": f"http://127.0.0.1:{srv.server_port}/v1", "chat_model": "a-model"})
assert c.get("/api/models").json() == ["a-model", "b-model"]
c.put("/api/settings", json={"base_url": f"http://127.0.0.1:{srv.server_port}/nope"})
assert c.get("/api/models").json() == []

print("all checks passed")

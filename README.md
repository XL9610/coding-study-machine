# Coding Study Machine

**Learn to build real software — Redis, Git, SQLite, a GPT-2 tokenizer — with an AI tutor that gives you hints, not answers.**

A desktop app for working through [CodeCrafters](https://github.com/codecrafters-io)' open-source *build your own X* courses in Python. The stage is on the left, your code is in the middle, and the tutor is on the right. The tutor can read your code and run the official tests, but it can't edit your code.

![The workspace: stage guide, editor, and the AI tutor explaining a bug](docs/screenshots/workspace.png)

## Features

- **Real courses, real tests.** Courses are CodeCrafters' open-source course repos, checked by their own Go testers. Each run tests the current stage plus all earlier ones.
- **A tutor that teaches.** It reads your files, runs the tests and looks at what you changed before answering, and you can see each of those steps in the chat. By default it gives hints, never a full solution.
- **Hints that go one step deeper each time.** Each press of **Hint** goes one level deeper: *direction → where → pseudo-code → key lines*.
- **Ask about any code.** Select some code, press `Ctrl+L`, and ask about exactly those lines.
- **Answers you can trust.** **Show answer** gives the official solution when there is one. Otherwise the AI writes one and runs it against the tester first; if it doesn't pass, you don't see it.
- **Memory.** After each stage, the tutor notes what you learned and where you got stuck. It also remembers things about you (say "remember: …"). You can read and edit everything it remembers.
- **Any AI provider.** Works with any OpenAI-compatible API: paste a key and it works out the provider, picks a model and tests it. You can switch models from the chat box.
- **Sync across computers** through a private GitHub repo, set up in one click. If sync isn't working, everything still works and stays on your computer.
- **Snapshots.** Every stage you pass is saved, so you can look back at it or roll back to it.
- **A real desktop app.** Its own window, with the title bar matching the dark or light theme. English or 中文.

## Install (Windows 10 / 11)

Open **PowerShell** and paste:

```powershell
irm https://raw.githubusercontent.com/XL9610/coding-study-machine/stable/install.ps1 | iex
```

Or download [`setup.cmd`](https://raw.githubusercontent.com/XL9610/coding-study-machine/stable/setup.cmd) and double-click it.

The installer:

1. Installs **WSL + Ubuntu** if you don't have them. This step needs admin rights and **one restart**. After the restart, Ubuntu asks you to pick a username and password, and setup then continues by itself.
2. Sets up the app inside Ubuntu (Python via uv, Go for the testers, Node for the UI). Nothing is installed system-wide and no `sudo` is needed.
3. Downloads the desktop window, puts **Coding Study** on your desktop, and opens it.

You can run it again at any time; it only adds what's missing. After that, the app keeps itself up to date: each launch pulls the `stable` branch, which only moves forward once the automated checks pass.

### First run

The home screen walks you through three steps:

| 1. Connect an AI | 2. Sync (optional) | 3. Pick a course |
|---|---|---|
| Paste an API key. The provider and model are detected, then tested. | Click **Sign in with GitHub** and enter the code shown. A private repo `coding-study-data` is created for you. | Tokenizer is a good first course. |

![First-run setup](docs/screenshots/setup.png)

## Courses

All CodeCrafters courses that have a Python version are in the **Import** list:

**AI:** Tokenizer · Inference Engine · Claude Code (beta)
**Systems:** Redis · Shell · HTTP Server · grep · SQLite · Git · Interpreter · Kafka · DNS Server · BitTorrent · Firewall · Docker

**Coming soon** (courses tested with pytest or Maelstrom instead of a CodeCrafters tester): [Stanford CS336](https://github.com/stanford-cs336/assignment1-basics) · [MiniTorch](https://github.com/minitorch/minitorch) · [Gossip Glomers](https://fly.io/dist-sys/) · [minbpe](https://github.com/karpathy/minbpe)

You can also import any other `github.com/codecrafters-io/build-your-own-*` repo by URL. Course content is downloaded from CodeCrafters when you import a course; this repo doesn't include it.

![Home](docs/screenshots/home.png)

## How the tutor works

The tutor runs a **ReAct** loop on the model's native tool calls: it reasons, calls a tool, reads the result, and repeats until it can answer (at most 8 tool calls per reply). It has five tools:

| Tool | What it does |
|---|---|
| `read_file` / `list_files` | Reads your code (only under `app/`) |
| `run_tests` | Runs the official tester on stages 1…N |
| `diff_since_pass` | Shows what you changed since you last passed a stage |
| `peek_solution` | Reads the official solution so it can judge your approach (it is told never to paste it) |
| `remember` | Writes a fact to long-term memory |

If a model doesn't support tool calls, the tutor falls back to putting your code and the latest test output straight into the prompt.

**Memory** is plain Markdown that you can read and edit under *Settings → Memory*:

- `memory/profile.md` is about you and is shared by all courses.
- Each course has `notes.md`, written automatically each time you pass a stage.
- Long chats are summarized so the context stays small.

**Tuning the tutor:**

- Every prompt lives in [`prompts/`](prompts) and is re-read on every call, so edits apply right away.
- *Settings → Custom instructions* adds your own rules to every conversation.
- `./check.sh ai` runs a 10-question exam ([`evals/cases.yml`](evals/cases.yml)) against your model, graded by a judge model. The questions check whether the tutor leaks answers, sticks to the hint level, explains test failures and remembers things. Run it after changing a prompt or a model.

![Light theme](docs/screenshots/workspace-light.png)

## Sync

All your data lives in one git repo inside WSL, `~/coding-study/data`:

- your code
- snapshots, saved as git tags
- progress and chats
- memory
- settings

The API key, the endpoint and the sync repo setting stay in `~/coding-study/config.json`, which is never synced.

- **When:** the app pulls when it opens, and pushes when you pass a stage or close the window. You can also press *Settings → Sync → Sync now*.
- **Where:** a private repo on your GitHub by default. Under *Settings → Sync repo* you can enter another repo name or any git URL (GitHub, GitLab, Gitea, …).
- **Conflicts:** if the same code changed on two computers, both versions are kept: the other one is saved as `main.other-device.py`, and the chat tells you about it. Chats, progress and notes are merged.
- **Offline or not signed in:** everything keeps working and stays on your computer. Settings shows the reason.

## Keyboard

| | |
|---|---|
| `Ctrl+Enter` | Run tests |
| `Ctrl+L` | Quote the selected code in the chat |
| `Ctrl+H` | Next hint |
| `Ctrl+K` | Stage list (click the stage name when the editor has focus) |
| `Ctrl+B` / `Ctrl+Alt+B` | Hide or show the guide / the tutor |
| `Ctrl+J` | Hide or show the test panel |
| `Ctrl+,` | Settings |

## Development

```
backend/app.py        FastAPI backend (one file): courses, testers, tutor, memory, sync
backend/test_app.py   end-to-end self-check: real course + tester, fake AI, two-device sync
backend/evals.py      the tutor exam (real AI)
frontend/src/         React + Monaco UI
desktop/main.js       Electron window: starts/stops the backend in WSL, auto-updates
prompts/              every prompt the tutor uses
install.ps1           Windows installer · start.sh  start / install / stop inside WSL
```

```bash
./start.sh            # backend on :8787, UI on :5173 (open it in a browser, or use the desktop app)
./check.sh            # self-check; no AI calls, no cost
./check.sh ai         # tutor exam with your configured model (costs a little)
```

Every push to `main` runs `./check.sh` on GitHub Actions; if it passes, `main` is promoted to `stable`, which is what installs and auto-updates use.

**Why WSL?** The CodeCrafters testers use Unix-only process APIs, so the backend, the testers and your code run in Linux, and the window runs on Windows. On Linux, `./start.sh` and a browser should work too; this hasn't been tested, and the desktop installer is Windows-only.

## Credits

Course content and testers are by [CodeCrafters](https://github.com/codecrafters-io) (MIT licensed) and are downloaded from their repos when you import a course.

## License

[MIT](LICENSE)

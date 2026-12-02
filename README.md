# Coding Study Machine

本地运行的编程学习工具：左边讲解，中间写代码，右边问 AI。课程来自 CodeCrafters（`build-your-own-*`），用它们自带的测试器判断对错。

## 打开

双击桌面上的 **Coding Study**，会打开一个独立的客户端窗口。关掉窗口，后台程序也会一起停掉。

第一次使用：先去 Settings 填 AI 接口（OpenAI 兼容格式），再点 Import 选一门课。

## 安装（新电脑）

需要 WSL（Ubuntu），以及 Windows 上装好 Node.js。在 WSL 里运行这一行：

```bash
git clone https://github.com/XL9610/coding-study-machine ~/coding-study/app && ~/coding-study/app/start.sh install
```

它会自动装好 WSL 里要用的 uv、Go、Node（装在 `~/.local`，不用 sudo，也不改 `.bashrc`），在 Windows 上装 Electron（装在 `%LOCALAPPDATA%\CodingStudy`），并在桌面放一个 Coding Study 图标。

客户端窗口的代码在 `desktop/main.js`。

## AI 导师怎么工作

- **ReAct 循环**：AI 先想，再调用工具（读文件、跑测试、看改动、偷看官方答案、记住），看结果再想……最多 8 次工具调用后回答。用过的工具在聊天里显示成灰字，点开能看细节。模型不支持工具时，自动退回“把代码直接塞进提示词”的方式。
- **提示分级**：Hint 按钮每按一次升一级：方向 → 位置 → 伪代码 → 关键片段。每关单独计数。
- **记忆**：`~/coding-study/memory/profile.md`（关于你，所有课共用）+ 每门课的 `.study/notes.md`（每过一关自动写）+ 长对话自动总结。都能在设置页直接改。
- **调教**：所有提示词在 `prompts/`，改了立刻生效。设置页的“自定义指令”会加进每次对话。

## 检查

```bash
./check.sh        # 后端自检：真实课程 + 测试器 + 假 AI，不花钱
./check.sh ai     # 考卷：用你配置的真实 AI 跑 evals/cases.yml 里的 10 题，另一个 AI 打分（花一点钱）
./check.sh ai 提示  # 只跑名字里带“提示”的题
```

改了 `prompts/` 或换了模型之后跑一下考卷。完整问答记录在 `evals/last-run.md`。

## 文件在哪

- `backend/app.py`：全部后端逻辑
- `frontend/src/`：React + Monaco 前端，页面在 `pages/`
- `docs/`：设计稿和前端需求
- `~/coding-study/config.json`：设置（含 API Key，不在仓库里）
- `~/coding-study/courses/<课程>/`：你写的代码，每门课是一个 git 仓库，每通过一关打一个 `stage-N` 标签
- `~/coding-study/cache/`：下载的课程和测试器

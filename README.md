# Coding Study Machine

本地运行的编程学习工具：左边讲解，中间写代码，右边问 AI。课程来自 CodeCrafters（`build-your-own-*`），用它们自带的测试器判断对错。

## 启动

在 WSL 里运行：

```bash
./start.sh
```

然后在 Windows 浏览器打开 http://localhost:5173 。第一次使用先去 Settings 填写 AI 接口（OpenAI 兼容格式），再导入一门课，比如 `github.com/codecrafters-io/build-your-own-tokenizer`。

需要：WSL（Ubuntu）、uv、Go、Node。Go 和 Node 装在 `~/.local/go`、`~/.local/node`。

## 检查后端

```bash
./check.sh
```

## 文件在哪

- `backend/app.py`：全部后端逻辑
- `frontend/src/`：React + Monaco 前端，页面在 `pages/`
- `docs/`：设计稿和前端需求
- `~/coding-study/config.json`：设置（含 API Key，不在仓库里）
- `~/coding-study/courses/<课程>/`：你写的代码，每门课是一个 git 仓库，每通过一关打一个 `stage-N` 标签
- `~/coding-study/cache/`：下载的课程和测试器

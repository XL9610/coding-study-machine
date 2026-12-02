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

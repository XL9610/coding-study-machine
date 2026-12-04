// The learning path on the home page. Each course goes below the courses in `after`; positions are worked out
// from that, so adding a course is one line. Courses with `soon` can't be imported yet (that kind of course isn't
// supported), and are drawn grayed out with a link to where they come from. Every other id is a CodeCrafters slug.
export default [
  { id: 'tokenizer', name: 'Tokenizer', what: ['Turn text into tokens with BPE, the way GPT-2 does.', '用 BPE 把文字切成 token，和 GPT-2 的做法一样。'] },
  { id: 'minitorch', name: 'MiniTorch', soon: 'https://github.com/minitorch/minitorch', what: ['Build your own PyTorch: tensors, autodiff, a GPU backend.', '自己写一个 PyTorch：张量、自动求导、GPU 后端。'] },
  { id: 'tensor-puzzles', name: 'Tensor Puzzles', after: ['minitorch'], soon: 'https://github.com/srush/Tensor-Puzzles', what: ['21 tensor functions in one line each, using only broadcasting.', '21 个张量函数，每个一行，只准用广播。'] },
  { id: 'inference-engine', name: 'Inference Engine', after: ['tokenizer', 'tensor-puzzles'], what: ['Run GPT-2 from its weights: attention, the KV cache, sampling.', '从权重文件跑起 GPT-2：注意力、KV 缓存、采样。'] },
  { id: 'cs336-a1', name: 'Train an LM · CS336', after: ['inference-engine'], soon: 'https://github.com/stanford-cs336/assignment1-basics', what: ['Stanford CS336 assignment 1: write and train a small transformer.', '斯坦福 CS336 作业 1：自己写一个小 transformer 并训练它。'] },
  { id: 'claude-code', name: 'Claude Code', after: ['inference-engine'], what: ['Build a coding agent on top of an LLM API.', '在大模型 API 之上做一个写代码的 agent。'] },
  { id: 'arena-rl', name: 'RL → RLHF · ARENA', after: ['cs336-a1'], soon: 'https://github.com/callummcdougall/ARENA_3.0', what: ['From DQN and PPO to RLHF on a language model.', '从 DQN、PPO 一直到给语言模型做 RLHF。'] },
]

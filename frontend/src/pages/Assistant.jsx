import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { api, ndjson, t } from '../api.js'
import Markdown from '../Markdown.jsx'
import { Fwd, Caret } from '../icons.jsx'

const quoteMd = (qs) => qs.map((q) => `> ${q.path}:${q.start}–${q.end}\n\`\`\`python\n${q.code}\n\`\`\`\n\n`).join('')
const Bubble = ({ children }) => (
  <div style={{ alignSelf: 'flex-end', maxWidth: '85%', background: 'var(--raise)', borderRadius: 12, padding: '8px 12px' }}>
    <Markdown>{children}</Markdown>
  </div>
)

// One thing the AI did (read a file, ran tests, remembered…): a gray line, click to see what it got back.
function Step({ step, detail, memory }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="sm">
      <button onClick={() => setOpen(!open)} title="Show details" style={{ color: 'var(--mut)', textAlign: 'left', fontSize: 12, padding: '2px 0' }}>
        {step} <span style={{ opacity: 0.6 }}>{open ? '▾' : '▸'}</span>
      </button>
      {memory && <a href="#/settings" style={{ marginLeft: 8, fontSize: 12, color: 'var(--mut)', textDecoration: 'underline' }}>{t('See memory', '查看记忆')}</a>}
      {open && <pre className="mono" style={{ margin: '4px 0 0', padding: '8px 10px', background: 'var(--raise)', borderRadius: 6, fontSize: 11, lineHeight: 1.6, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{detail}</pre>}
    </div>
  )
}

// An assistant reply: text and tool steps in the order they happened.
const Reply = ({ parts }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
    {parts.map((p, i) => 't' in p ? <Markdown key={i} copy>{p.t}</Markdown> : <Step key={i} {...p} />)}
  </div>
)

const SHOWN = { hint: (lv) => t(`Give me a hint (level ${lv}/4)`, `给我一个提示（第 ${lv}/4 级）`), why: () => t('My tests failed. Can you look at why?', '测试没通过，帮我看看为什么？') }

// Pick the chat model like in Claude/Codex; the choice is saved as the chat model in settings.
function ModelPicker({ settings, onSettings }) {
  const [models, setModels] = useState([])
  useEffect(() => { api('/models').then(setModels).catch(() => {}) }, [settings.base_url])
  const model = settings.chat_model
  return (
    <label title="Model" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', minWidth: 0, flex: '0 1 auto', color: 'var(--mut)' }}>
      <select aria-label="Model" value={model} className="sm"
        onChange={(e) => api('/settings', { method: 'PUT', body: { chat_model: e.target.value } }).then(onSettings)}
        style={{ appearance: 'none', background: 'transparent', border: 0, outline: 0, color: 'inherit', font: 'inherit', fontSize: 12,
          width: '100%', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', padding: '0 16px 0 4px', height: 26, cursor: 'pointer' }}>
        {[...new Set([model, ...models])].map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
      <span style={{ position: 'absolute', right: 2, pointerEvents: 'none', display: 'flex' }}><Caret /></span>
    </label>
  )
}

export default forwardRef(function Assistant({ id, n, quotes, setQuotes, noApi, flush, onHide, settings, onSettings }, ref) {
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const [pending, setPending] = useState(null) // {user, parts} while streaming
  const [hint, setHint] = useState(0) // hint level used so far in this stage (0–4)
  const [busy, setBusy] = useState('') // '' | 'chat' | 'answer'
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [openQuote, setOpenQuote] = useState(null)
  const abort = useRef()
  const input = useRef()
  const list = useRef()

  const load = () => api(`/courses/${id}/stages/${n}/chat`).then((r) => { setMsgs(r.messages); setHint(r.hint) }).catch((e) => setError(e.message))
  useEffect(() => { setMsgs([]); setPending(null); setError(''); load() }, [n])
  useEffect(() => { list.current?.scrollTo(0, list.current.scrollHeight) }, [msgs, pending, busy])

  // kind: 'chat' (typed message), 'hint' (Hint button: next level), 'why' (explain a failed test)
  async function send(t, qs = quotes, kind = 'chat') {
    if (busy || (kind === 'chat' && !t.trim() && !qs.length)) return
    setBusy('chat'); setError(''); setConfirming(false)
    if (kind === 'chat') { setText(''); setQuotes([]) }
    setPending({ user: kind === 'chat' ? quoteMd(qs) + t : SHOWN[kind](Math.min(hint + 1, 4)), parts: [] })
    abort.current = new AbortController()
    let got = false
    const add = (e) => setPending((p) => {
      const last = p.parts.at(-1)
      const parts = 't' in e && last && 't' in last ? [...p.parts.slice(0, -1), { t: last.t + e.t }] : [...p.parts, e]
      return { ...p, parts }
    })
    try {
      await flush()
      for await (const e of ndjson(`/courses/${id}/stages/${n}/chat`, { text: t, quotes: qs, kind }, abort.current.signal)) {
        if (e.error) throw new Error(e.error)
        got = true
        add(e)
      }
    } catch (e) {
      if (e.name === 'AbortError') await new Promise((r) => setTimeout(r, 300)) // server saves the partial reply
      else {
        setError(e.message)
        if (!got && kind === 'chat') { setText(t); setQuotes(qs) } // nothing was saved: give the message back
      }
    }
    await load()
    setPending(null); setBusy('')
  }

  async function showAnswer() {
    setConfirming(false); setBusy('answer'); setError('')
    try {
      await flush()
      await api(`/courses/${id}/stages/${n}/answer`, { method: 'POST' })
    } catch (e) { setError(e.message) }
    await load()
    setBusy('')
  }

  useImperativeHandle(ref, () => ({ send, reload: load, focus: () => input.current?.focus() }))

  return (
    <section className="ai" style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', padding: '0 8px 0 20px' }}>
        <span style={{ fontWeight: 500 }}>Assistant</span><div style={{ flex: 1 }} />
        <button className="ic" onClick={onHide} title="Hide assistant (Ctrl+Alt+B)" aria-label="Hide assistant"><Fwd /></button>
      </div>

      {noApi ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 32, textAlign: 'center' }}>
          <div style={{ fontWeight: 500, fontSize: 14 }}>No AI connected</div>
          <div className="sm" style={{ marginBottom: 12 }}>Add an endpoint, API key and chat model to get hints.</div>
          <a href="#/settings" className="btn-line" style={{ display: 'inline-flex', alignItems: 'center' }}>Open Settings</a>
        </div>
      ) : (
        <>
          <div ref={list} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '8px 20px 20px', display: 'flex', flexDirection: 'column', gap: 20 }}>
            {!msgs.length && !pending && !busy && <div className="sm">{t('Select code and press Ctrl+L to quote it, or just ask. You get hints, not answers, unless you ask for one.', '选中代码按 Ctrl+L 引用，或者直接提问。默认只给提示，不直接给答案。')}</div>}
            {msgs.map((m, i) => m.role === 'user' ? <Bubble key={i}>{m.content}</Bubble>
              : m.role === 'note' ? <Step key={i} step={m.content} detail={t('You can see and edit memory in Settings.', '这条记忆可以在设置页查看和修改。')} memory />
              : <Reply key={i} parts={m.parts || [{ t: m.content }]} />)}
            {pending && (
              <>
                <Bubble>{pending.user}</Bubble>
                <div>
                  <Reply parts={pending.parts} />
                  <span style={{ display: 'inline-block', width: 7, height: 14, background: 'var(--tx)', verticalAlign: -2, animation: 'pulse .8s infinite' }} />
                  <div>
                    <button onClick={() => abort.current?.abort()} title="Stop (Esc)" className="sm"
                      style={{ marginTop: 10, height: 26, padding: '0 10px', borderRadius: 6, border: '1px solid var(--line)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ width: 7, height: 7, background: 'var(--mut)', borderRadius: 1 }} />Stop
                    </button>
                  </div>
                </div>
              </>
            )}
            {busy === 'answer' && <div className="sm">{t('Preparing the answer… an AI-written answer must pass the tests before you see it, which can take a minute or two.', '正在准备答案…AI 写的答案要先跑通测试才会给你看，可能需要一两分钟。')}</div>}
            {error && <div className="sm bad" style={{ whiteSpace: 'pre-wrap' }}>{error}</div>}
          </div>

          <div style={{ flex: 'none', padding: '12px 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {confirming && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line)' }}>
                <span style={{ flex: 1 }}>Show the full answer?</span>
                <button onClick={() => setConfirming(false)} className="sm" style={{ height: 26, padding: '0 8px' }}>Cancel</button>
                <button onClick={showAnswer} style={{ height: 26, padding: '0 10px', borderRadius: 6, background: 'var(--raise)', fontWeight: 500 }}>Show</button>
              </div>
            )}
            <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '10px 12px' }}>
              {quotes.map((q, i) => (
                <div key={i} style={{ background: 'var(--raise)', borderRadius: 6, marginBottom: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', height: 26, padding: '0 2px 0 10px' }}>
                    <button onClick={() => setOpenQuote(openQuote === i ? null : i)} className="mono sm" title="Expand quote" style={{ fontSize: 11, flex: 1, textAlign: 'left' }}>
                      {q.path}:{q.start}–{q.end}
                    </button>
                    <button onClick={() => setQuotes(quotes.filter((_, j) => j !== i))} className="sm" title="Remove quote" aria-label="Remove quote" style={{ width: 24, height: 24 }}>×</button>
                  </div>
                  {openQuote === i && <pre className="mono sm" style={{ margin: 0, padding: '4px 10px 10px', fontSize: 11, lineHeight: 1.65, overflowX: 'auto' }}>{q.code}</pre>}
                </div>
              ))}
              <textarea ref={input} aria-label="Message" placeholder="Ask anything…  (Enter to send, Shift+Enter for a new line)" rows={2} value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text) }
                  if (e.key === 'Escape') abort.current?.abort()
                }}
                style={{ width: '100%', border: 0, outline: 0, resize: 'none', background: 'transparent', color: 'var(--tx)', font: 'inherit', padding: 0, display: 'block' }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6 }}>
                <button onClick={() => send('', [], 'hint')} disabled={!!busy} title="Get a hint — each press goes one level deeper: direction → where → pseudo-code → key lines (Ctrl+H)"
                  style={{ height: 26, padding: '0 10px', borderRadius: 6, background: 'var(--raise)', fontWeight: 500, fontSize: 12, whiteSpace: 'nowrap', flex: 'none' }}>
                  Hint <span className="mono" style={{ fontSize: 11, color: 'var(--mut)' }}>{Math.min(hint + 1, 4)}/4</span></button>
                <div style={{ flex: 1 }} />
                <ModelPicker settings={settings} onSettings={onSettings} />
                <button onClick={() => setConfirming(true)} disabled={!!busy} className="sm" title="Show answer (asks to confirm)" style={{ whiteSpace: 'nowrap', flex: 'none' }}>Show answer</button>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  )
})

import { useEffect, useRef, useState } from 'react'
import Editor from '@monaco-editor/react'
import { api, ndjson, go, pad, DIFF, t } from '../api.js'
import Markdown from '../Markdown.jsx'
import Assistant from './Assistant.jsx'
import { Back, Fwd, Down, Caret, Gear } from '../icons.jsx'

const clamp = (w) => Math.max(240, Math.min(720, w))

// Editor colors matched to the design tokens in styles.css.
function defineThemes(monaco) {
  monaco.editor.defineTheme('study-dark', {
    base: 'vs-dark', inherit: true, rules: [],
    colors: { 'editor.background': '#0B0C0E', 'editor.lineHighlightBackground': '#16181C', 'editor.lineHighlightBorder': '#00000000', 'editorLineNumber.foreground': '#4A4E55', 'editor.selectionBackground': '#2A2E35', 'editorCursor.foreground': '#C8F250' },
  })
  monaco.editor.defineTheme('study-light', {
    base: 'vs', inherit: true, rules: [],
    colors: { 'editor.background': '#FFFFFF', 'editor.lineHighlightBackground': '#F3F4F5', 'editor.lineHighlightBorder': '#00000000', 'editorLineNumber.foreground': '#A0A5AD', 'editorCursor.foreground': '#3F6B00' },
  })
}

function Resizer({ onDrag }) {
  return (
    <div className="resizer" onMouseDown={(e) => {
      e.preventDefault()
      let x = e.clientX
      const move = (ev) => { onDrag(ev.clientX - x); x = ev.clientX }
      const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up) }
      addEventListener('mousemove', move)
      addEventListener('mouseup', up)
    }} />
  )
}

export default function Workspace({ id, settings, onSettings, theme }) {
  const [stages, setStages] = useState([])
  const [n, setN] = useState(null)
  const [stage, setStage] = useState(null)
  const [tab, setTab] = useState('zh')
  const [guide, setGuide] = useState({ state: 'ready' })
  const [files, setFiles] = useState(null) // initial contents per path (editor owns edits)
  const [active, setActive] = useState(null)
  const [saveState, setSaveState] = useState('Saved')
  const [completion, setCompletion] = useState(localStorage.getItem('completion') === '1')
  const [left, setLeft] = useState(true)
  const [right, setRight] = useState(true)
  const [testsOpen, setTestsOpen] = useState(true)
  const [leftW, setLeftW] = useState(380)
  const [rightW, setRightW] = useState(360)
  const [stagesOpen, setStagesOpen] = useState(false)
  const [test, setTest] = useState({ state: 'idle', status: {}, lines: [] })
  const [snap, setSnap] = useState(null)
  const [quotes, setQuotes] = useState([])
  const [sel, setSel] = useState(null)

  const editorRef = useRef()
  const monacoRef = useRef()
  const contents = useRef({})
  const timers = useRef({})
  const assistant = useRef()
  const out = useRef()
  const act = useRef({}) // latest handlers for editor commands / global keys
  const flags = useRef({})
  flags.current = { completion, active, running: test.state === 'running' }

  const noApi = settings && (!settings.api_key_masked || !settings.chat_model)
  const loadStages = () => api(`/courses/${id}/stages`).then((st) => { setStages(st); return st })

  useEffect(() => {
    localStorage.setItem('lastCourse', id)
    const want = +location.hash.split('/')[3] // #/course/<id>/<n> opens that stage (from the roadmap)
    loadStages().then((st) => setN((st.find((s) => s.n === want) || st.find((s) => s.status === 'cur') || st.at(-1)).n)).catch(() => go('/'))
  }, [id])

  async function loadFiles(paths) {
    const got = await Promise.all(paths.map((p) => api(`/courses/${id}/file?path=${encodeURIComponent(p)}`)))
    for (const { path, content } of got) {
      contents.current[path] = content
      monacoRef.current?.editor.getModel(monacoRef.current.Uri.parse(`${id}/${path}`))?.setValue(content)
    }
    setFiles(Object.fromEntries(got.map((f) => [f.path, f.content])))
  }

  async function genGuide() {
    const m = n  // writing a guide takes a while; if you've moved to another stage by then, don't show it there
    setGuide({ state: 'loading', n: m })
    try {
      const { zh } = await api(`/courses/${id}/stages/${m}/guide`, { method: 'POST' })
      setStage((s) => (s.n === m ? { ...s, zh } : s))
      setGuide((g) => (g.n === m ? { state: 'ready' } : g))
    } catch (e) { setGuide((g) => (g.n === m ? { state: 'failed', error: e.message } : g)) }
  }

  useEffect(() => {
    if (!n) return
    let dead = false
    setTest({ state: 'idle', status: {}, lines: [] })
    setGuide({ state: 'ready' })
    api(`/courses/${id}/stages/${n}`).then(async (st) => {
      if (dead) return
      setStage(st)
      setTab(settings?.guide_lang === 'en' ? 'en' : 'zh')
      await loadFiles(st.files)
      setActive((a) => (st.files.includes(a) ? a : st.files[0]))
    })
    return () => { dead = true }
  }, [n])
  const zhMode = settings?.guide_lang === 'zh'
  useEffect(() => { if (zhMode && stage && stage.n === n && tab === 'zh' && stage.zh == null && guide.state === 'ready') genGuide() }, [stage, tab, zhMode])

  // ---- saving
  async function save(path) {
    clearTimeout(timers.current[path]); delete timers.current[path]
    try {
      await api(`/courses/${id}/file?path=${encodeURIComponent(path)}`, { method: 'PUT', body: { content: contents.current[path] } })
      if (!Object.keys(timers.current).length) setSaveState('Saved')
    } catch (e) { setSaveState(`Save failed: ${e.message}`) }
  }
  const flush = () => Promise.all(Object.keys(timers.current).map(save))
  function onEdit(path, value) {
    if (value === contents.current[path]) return
    contents.current[path] = value
    setSaveState('Saving…')
    clearTimeout(timers.current[path])
    timers.current[path] = setTimeout(() => save(path), 600)
  }

  // ---- tests
  async function runTests() {
    if (flags.current.running || !n) return
    await flush()
    setTestsOpen(true)
    setTest({ state: 'running', status: {}, lines: [] })
    let last = null
    try {
      for await (const e of ndjson(`/courses/${id}/stages/${n}/test`)) {
        if (e.done) last = e
        else setTest((t) => ({ ...t, status: e.status, lines: [...t.lines, e.line] }))
      }
    } catch (e) { setTest((t) => ({ ...t, lines: [...t.lines, `✕ ${e.message}`] })) }
    setTest((t) => ({ ...t, state: last?.passed ? 'pass' : 'fail', status: last?.status || t.status }))
    if (last?.passed) {
      loadStages()
      // Write what was learned into memory, then show the "📝 Saved notes…" lines in the chat.
      if (!noApi) api(`/courses/${id}/stages/${n}/notes`, { method: 'POST' }).then(() => assistant.current?.reload()).catch(() => {})
    }
  }
  useEffect(() => { out.current?.scrollTo(0, out.current.scrollHeight) }, [test.lines.length, test.state])

  // ---- editor
  function quoteSelection() {
    const ed = editorRef.current
    const s = ed?.getSelection()
    if (!s || s.isEmpty()) return
    setQuotes((q) => [...q, { path: flags.current.active, start: s.startLineNumber, end: s.endLineNumber, code: ed.getModel().getValueInRange(s) }])
    setRight(true)
    setTimeout(() => assistant.current?.focus(), 0)
  }
  function updateSel() {
    const ed = editorRef.current
    const s = ed.getSelection()
    const p = s && !s.isEmpty() && ed.getScrolledVisiblePosition(s.getEndPosition())
    setSel(p ? { top: p.top + 24, left: Math.max(8, Math.min(p.left + 40, ed.getLayoutInfo().width - 110)) } : null)
  }
  function onMount(editor, monaco) {
    editorRef.current = editor
    monacoRef.current = monaco
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => act.current.run())
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL, () => act.current.quote())
    editor.onDidChangeCursorSelection(updateSel)
    editor.onDidScrollChange(updateSel)
    const provider = monaco.languages.registerInlineCompletionsProvider('python', {
      async provideInlineCompletions(model, pos, _ctx, token) {
        if (!flags.current.completion) return { items: [] }
        await new Promise((r) => setTimeout(r, 350)) // debounce while typing
        if (token.isCancellationRequested) return { items: [] }
        const full = model.getValue()
        const at = model.getOffsetAt(pos)
        const { text } = await api('/complete', { method: 'POST', body: { path: flags.current.active, prefix: full.slice(0, at), suffix: full.slice(at) } })
          .catch(() => ({ text: '' }))
        if (!text || token.isCancellationRequested) return { items: [] }
        return { items: [{ insertText: text, range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column) }] }
      },
      freeInlineCompletions() {},
      disposeInlineCompletions() {},
    })
    editor.onDidDispose(() => provider.dispose())
  }
  function toggleCompletion() {
    setCompletion((c) => { localStorage.setItem('completion', c ? '0' : '1'); return !c })
  }

  // ---- snapshots
  async function view(k) {
    setStagesOpen(false)
    try { setSnap({ n: k, files: await api(`/courses/${id}/stages/${k}/snapshot`) }) } catch (e) { alert(e.message) }
  }
  async function restore(k) {
    setStagesOpen(false)
    if (!confirm(t(`Put the code back to how it was when you passed stage ${k}?\n(Your current code is saved in the git history first.)`, `把代码回退到第 ${k} 关通过时的样子？\n（现在的代码会先自动保存一份到 git 历史里）`))) return
    try {
      await flush()
      await api(`/courses/${id}/stages/${k}/restore`, { method: 'POST' })
      const st = await api(`/courses/${id}/stages/${n}`)
      await loadFiles(st.files)
      setStage((s) => ({ ...s, files: st.files }))
      setSaveState('Saved')
    } catch (e) { alert(e.message) }
  }

  act.current = { run: runTests, quote: quoteSelection }
  useEffect(() => {
    const f = (e) => {
      const k = e.key.toLowerCase()
      const hit = (cond, fn) => { if (cond) { e.preventDefault(); fn() } return cond }
      hit(e.ctrlKey && e.key === 'Enter', () => act.current.run()) ||
      hit(e.ctrlKey && e.altKey && k === 'b', () => setRight((r) => !r)) ||
      hit(e.ctrlKey && !e.altKey && k === 'b', () => setLeft((l) => !l)) ||
      hit(e.ctrlKey && k === 'j', () => setTestsOpen((t) => !t)) ||
      hit(e.ctrlKey && k === 'k', () => setStagesOpen((o) => !o)) ||
      hit(e.ctrlKey && !e.shiftKey && k === 'h', () => { setRight(true); assistant.current?.send('', [], 'hint') }) ||
      hit(e.ctrlKey && e.shiftKey && e.code === 'Space', toggleCompletion) ||
      hit(e.ctrlKey && e.key === ',', () => go('/settings')) ||
      hit(e.altKey && k === 'h', () => go('/')) ||
      (e.key === 'Escape' && (setStagesOpen(false), setSnap(null)))
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])

  if (!stage || !files) return <div className="sm" style={{ padding: 24 }}>Loading…</div>

  const showTab = !zhMode || (tab === 'zh' && guide.state === 'failed') ? 'en' : tab  // English mode: always the original
  const dots = Array.from({ length: n }, (_, i) => i + 1)
  const dotState = (k) => test.status[k] || (test.state === 'running' ? '' : stages[k - 1]?.status === 'pass' ? 'pass' : '')
  const next = stages[n]
  const summary = { running: 'Running…', pass: `${n} / ${n} passed`, fail: `Stage ${pad(Object.entries(test.status).find(([, v]) => v === 'fail')?.[0] || n)} failed`, idle: '' }[test.state]

  return (
    <div style={{ height: '100vh', minHeight: 720, display: 'flex', flexDirection: 'column' }}>
      <header style={{ height: 48, flex: 'none', display: 'flex', alignItems: 'center', gap: 12, padding: '0 12px',
        paddingRight: 'calc(12px + 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw))', // room for desktop window buttons
        borderBottom: '1px solid var(--line)', position: 'relative' }}>
        <a href="#/" className="ic" title="Home (Alt+H)" aria-label="Home"><Back /></a>
        <span style={{ fontWeight: 600 }}>{stage.course}</span>
        <span style={{ color: 'var(--line)' }}>/</span>
        <button onClick={() => setStagesOpen(!stagesOpen)} title="Stages (Ctrl+K)" style={{ display: 'flex', alignItems: 'center', gap: 8, height: 28, padding: '0 8px', borderRadius: 6 }}>
          <span className="mono sm">{pad(n)}</span><span>{stage.name}</span><Caret />
        </button>
        <div style={{ display: 'flex', gap: 3 }} role="img" aria-label={`${stages.filter((s) => s.status === 'pass').length} of ${stages.length} stages passed`}>
          {stages.map((s) => <span key={s.n} className="seg" data-s={s.n === n && s.status !== 'pass' ? 'cur' : s.status} />)}
        </div>
        <div style={{ flex: 1 }} />
        <label className="sm" style={{ display: 'flex', alignItems: 'center', gap: 8 }} title="Autocomplete: Tab to accept (Ctrl+Shift+Space)">Autocomplete
          <button className="sw" role="switch" aria-checked={completion} aria-label="Autocomplete" onClick={toggleCompletion}><span /></button>
        </label>
        <button onClick={runTests} disabled={test.state === 'running'} title="Run tests (Ctrl+Enter)" className="btn-hi">
          Run<span className="mono" style={{ fontSize: 11, opacity: 0.6 }}>⌃↵</span>
        </button>
        <a href="#/settings" className="ic" title="Settings (Ctrl+,)" aria-label="Settings"><Gear /></a>

        {stagesOpen && (
          <>
            <div style={{ position: 'fixed', inset: 0, zIndex: 9 }} onClick={() => setStagesOpen(false)} />
            <div style={{ position: 'absolute', top: 44, left: 96, width: 400, maxHeight: '70vh', overflow: 'auto', background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 10, padding: 6, zIndex: 10, boxShadow: '0 16px 48px rgba(0,0,0,.4)' }}>
              {stages.map((s) => (
                <div key={s.n} style={{ display: 'flex', alignItems: 'center', gap: 12, height: 36, padding: '0 10px', borderRadius: 6, background: s.n === n ? 'var(--raise)' : 'transparent' }}>
                  <span className="mono sm" style={{ width: 18 }}>{pad(s.n)}</span>
                  <button onClick={() => { setN(s.n); setStagesOpen(false) }} style={{ flex: 1, textAlign: 'left', color: s.status === '' && s.n !== n ? 'var(--mut)' : 'var(--tx)' }}>{s.name}</button>
                  <span className="sm">{DIFF[s.difficulty] || s.difficulty}</span>
                  {s.status === 'pass' && (
                    <>
                      <button className="sm" onClick={() => view(s.n)} title="View the code that passed (read-only)">View</button>
                      <button className="sm" onClick={() => restore(s.n)} title="Restore to this stage (asks to confirm)">Restore</button>
                      <span className="ok" style={{ width: 14, textAlign: 'right' }}>✓</span>
                    </>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {/* Guide */}
        {!left ? (
          <div style={{ width: 40, flex: 'none', borderRight: '1px solid var(--line)', padding: '8px 6px' }}>
            <button className="ic" onClick={() => setLeft(true)} title="Show guide (Ctrl+B)" aria-label="Show guide"><Fwd /></button>
          </div>
        ) : (
          <>
            <section style={{ width: leftW, flex: 'none', display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--line)', minHeight: 0 }}>
              <div style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px 0 16px' }}>
                {zhMode ? <>{/* the Chinese rewrite only makes sense in Chinese mode */}
                  <button className="tab" aria-pressed={showTab === 'zh'} onClick={() => { setTab('zh'); if (guide.state === 'failed') genGuide() }}>Guide</button>
                  <button className="tab" aria-pressed={showTab === 'en'} onClick={() => setTab('en')}>Original</button>
                </> : <span style={{ fontWeight: 500 }}>Guide</span>}
                <div style={{ flex: 1 }} />
                <button className="ic" onClick={() => setLeft(false)} title="Hide guide (Ctrl+B)" aria-label="Hide guide"><Back /></button>
              </div>
              <div style={{ flex: 1, overflow: 'auto', padding: '20px 28px 40px' }}>
                <div className="mono sm" style={{ marginBottom: 8 }}>{pad(n)} / {pad(stage.total)} · {DIFF[stage.difficulty] || stage.difficulty}</div>
                <h1 style={{ margin: '0 0 24px', fontSize: 26, fontWeight: 600, letterSpacing: -0.5 }}>{stage.name}</h1>
                {tab === 'zh' && guide.state === 'failed' && (
                  <div className="sm bad" style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
                    <span>Translation failed ({guide.error}). Showing the original.</span>
                    <button onClick={genGuide} style={{ textDecoration: 'underline', flex: 'none' }}>Retry</button>
                  </div>
                )}
                {showTab === 'zh' && guide.state === 'loading' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <span className="sm">Translating…</span>
                    <div className="sk" style={{ width: '92%' }} /><div className="sk" style={{ width: '100%' }} /><div className="sk" style={{ width: '64%' }} />
                  </div>
                )}
                {showTab === 'zh' && guide.state === 'ready' && stage.zh != null && <Markdown>{stage.zh}</Markdown>}
                {showTab === 'en' && <Markdown>{stage.original}</Markdown>}
              </div>
            </section>
            <Resizer onDrag={(dx) => setLeftW((w) => clamp(w + dx))} />
          </>
        )}

        {/* Editor + tests */}
        <section style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '0 16px 0 12px' }}>
            {stage.files.map((f) => (
              <button key={f} className="tab mono" aria-pressed={f === active} onClick={() => setActive(f)} style={{ fontSize: 12 }} title={f}>
                {f.replace(/^app\//, '')}
              </button>
            ))}
            <div style={{ flex: 1 }} />
            <span className={saveState.startsWith('Save failed') ? 'sm bad' : 'sm'}>{saveState}</span>
          </div>
          <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
            {active && (
              <Editor path={`${id}/${active}`} defaultLanguage="python" defaultValue={files[active] ?? ''}
                theme={theme === 'light' ? 'study-light' : 'study-dark'} beforeMount={defineThemes} onMount={onMount} onChange={(v) => onEdit(active, v ?? '')}
                options={{ minimap: { enabled: false }, fontSize: 13, fontFamily: "'JetBrains Mono', ui-monospace, monospace", scrollBeyondLastLine: false, automaticLayout: true, inlineSuggest: { enabled: true }, tabSize: 4 }} />
            )}
            {sel && (
              <button onClick={quoteSelection} title="Quote selection to AI (Ctrl+L)"
                style={{ position: 'absolute', top: sel.top, left: sel.left, display: 'flex', alignItems: 'center', gap: 8, height: 26, padding: '0 10px', borderRadius: 6, background: 'var(--tx)', color: 'var(--bg)', font: '500 12px Inter, sans-serif', zIndex: 5 }}>
                Ask AI<span className="mono" style={{ fontSize: 11, opacity: 0.55 }}>⌃L</span>
              </button>
            )}
          </div>

          <div style={{ flex: 'none', borderTop: '1px solid var(--line)' }}>
            <div style={{ height: 40, display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px 0 20px' }}>
              <span style={{ fontWeight: 500, marginRight: 4 }}>Tests</span>
              {dots.map((k) => <span key={k} className="dot" data-s={dotState(k) || (test.state === 'running' && k === n ? 'running' : '')} title={`${pad(k)} ${stages[k - 1]?.name || ''}`} />)}
              <span className="sm" style={{ marginLeft: 4 }}>{summary}</span>
              <div style={{ flex: 1 }} />
              <button className="ic" onClick={() => setTestsOpen(!testsOpen)} title="Toggle tests (Ctrl+J)" aria-label="Toggle tests panel"><Down /></button>
            </div>
            {testsOpen && (
              <div ref={out} className="mono" style={{ height: 180, overflow: 'auto', padding: '0 20px 16px', fontSize: 12, lineHeight: 1.9, color: 'var(--code)' }}>
                {test.state === 'idle' && <div className="sm">Press Run (Ctrl+Enter) to test stages 01–{pad(n)}.</div>}
                {test.lines.map((l, i) => (
                  <div key={i} className={/Test passed|passed$/.test(l) ? 'ok' : /failed|error|✕/i.test(l) ? 'bad' : ''} style={{ whiteSpace: 'pre-wrap' }}>{l}</div>
                ))}
                {test.state === 'fail' && (
                  <button onClick={() => { setRight(true); assistant.current?.send('', [], 'why') }} title="Send this failure to AI"
                    style={{ marginTop: 10, height: 28, padding: '0 12px', borderRadius: 6, border: '1px solid var(--line)', font: '500 12px Inter, sans-serif' }}>Ask AI why →</button>
                )}
                {test.state === 'pass' && (
                  <div>
                    <div className="ok" style={{ marginTop: 6 }}>✓ All {n} stages passed</div>
                    {next ? (
                      <button onClick={() => setN(next.n)} className="btn-hi" style={{ marginTop: 10, fontFamily: "Inter, 'Noto Sans SC', sans-serif" }}>Next: {next.name} →</button>
                    ) : <div className="sm" style={{ marginTop: 6 }}>{t('You finished this course.', '这门课全部完成了。')}</div>}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Assistant */}
        {!right ? (
          <div style={{ width: 40, flex: 'none', borderLeft: '1px solid var(--line)', padding: '8px 6px' }}>
            <button className="ic" onClick={() => setRight(true)} title="Show assistant (Ctrl+Alt+B)" aria-label="Show assistant"><Back /></button>
          </div>
        ) : (
          <>
            <Resizer onDrag={(dx) => setRightW((w) => clamp(w - dx))} />
            <div style={{ width: rightW, flex: 'none', borderLeft: '1px solid var(--line)', minHeight: 0 }}>
              <Assistant ref={assistant} id={id} n={n} quotes={quotes} setQuotes={setQuotes} noApi={noApi} flush={flush} onHide={() => setRight(false)} settings={settings} onSettings={onSettings} />
            </div>
          </>
        )}
      </div>

      {snap && (
        <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && setSnap(null)}>
          <div className="modal" style={{ width: 760, maxHeight: '75vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 16 }}>
              <span style={{ fontWeight: 600, fontSize: 15, flex: 1 }}>{t(`Code that passed stage ${snap.n}`, `第 ${snap.n} 关通过时的代码`)} <span className="sm">· read-only</span></span>
              <button className="sm" onClick={() => setSnap(null)} title="Close (Esc)">Close</button>
            </div>
            {Object.entries(snap.files).map(([f, body]) => (
              <div key={f} style={{ marginBottom: 16 }}>
                <div className="mono sm" style={{ marginBottom: 6 }}>{f}</div>
                <pre className="mono" style={{ margin: 0, padding: '12px 14px', background: 'var(--raise)', borderRadius: 8, fontSize: 12, lineHeight: 1.7, overflowX: 'auto' }}>{body}</pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

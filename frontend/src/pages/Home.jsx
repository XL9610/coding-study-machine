import { useEffect, useRef, useState } from 'react'
import { api, go, pad, DIFF, t } from '../api.js'
import { Gear } from '../icons.jsx'
import Setup from './Setup.jsx'
import ROADMAP from '../roadmap.js'

const SUGGESTED = 'github.com/codecrafters-io/build-your-own-tokenizer'
// ponytail: hand-picked CodeCrafters courses with a Python starter (checked 2026-12-02); any other URL can still be typed in.
const CATALOG = [
  ['tokenizer', 'Tokenizer · AI'], ['inference-engine', 'Inference Engine · AI'], ['claude-code', 'Claude Code · AI (beta)'],
  ['redis', 'Redis'], ['shell', 'Shell'], ['http-server', 'HTTP Server'], ['grep', 'grep'], ['sqlite', 'SQLite'],
  ['git', 'Git'], ['interpreter', 'Interpreter'], ['kafka', 'Kafka'], ['dns-server', 'DNS Server'],
  ['bittorrent', 'BitTorrent'], ['firewall', 'Firewall (early access)'], ['docker', 'Docker (deprecated)'],
]
const repoUrl = (slug) => `github.com/codecrafters-io/build-your-own-${slug}`
// Courses from elsewhere, tested with pytest / Maelstrom instead of a CodeCrafters tester. Listed so you can see
// what's next; they can't be imported until that kind of course is supported.
const SOON = [
  'Stanford CS336 · Language models from scratch (github.com/stanford-cs336/assignment1-basics)',
  'MiniTorch · Build your own PyTorch (github.com/minitorch/minitorch)',
  'Gossip Glomers · Distributed systems (fly.io/dist-sys)',
  'minbpe · Karpathy\'s BPE exercise (github.com/karpathy/minbpe)',
]

function ImportDialog({ onClose, imported }) {
  const [url, setUrl] = useState(SUGGESTED)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef()
  useEffect(() => input.current.select(), [])

  async function submit() {
    if (busy) return
    if (!url.trim()) return setError(t('Enter a repo address, e.g. ', '请输入仓库地址，例如 ') + SUGGESTED)
    setBusy(true); setError('')
    try {
      const { id } = await api('/courses/import', { method: 'POST', body: { repo_url: url } })
      go(`/start/${id}`)
    } catch (e) { setError(e.message); setBusy(false) }
  }

  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-label="Import course" className="modal" style={{ width: 440 }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); if (e.key === 'Enter') submit() }}>
        <label htmlFor="catalog" style={{ display: 'block', fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Import from GitHub</label>
        <select id="catalog" value={CATALOG.find(([s]) => repoUrl(s) === url.trim())?.[0] || ''} onChange={(e) => setUrl(e.target.value ? repoUrl(e.target.value) : '')}
          style={{ width: '100%', height: 38, padding: '0 8px', marginBottom: 8, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--tx)', fontSize: 13 }}>
          {CATALOG.map(([s, label]) => <option key={s} value={s}>{label}{imported.includes(s) ? t(' ✓ imported', ' ✓ 已导入') : ''}</option>)}
          <option value="">{t('Other (enter the address below)', '其他地址（在下面填写）')}</option>
          <optgroup label={t('Coming soon', '即将支持')}>
            {SOON.map((s) => <option key={s} disabled>{s}</option>)}
          </optgroup>
        </select>
        <input id="repo" aria-label="Repository URL" ref={input} className="mono" placeholder={SUGGESTED} value={url} onChange={(e) => setUrl(e.target.value)}
          style={{ width: '100%', height: 38, padding: '0 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'transparent', color: 'var(--tx)', fontSize: 13, outline: 0 }} />
        {busy && <div className="sm" style={{ marginTop: 10 }}>Cloning and building the tester… (first time can take a minute)</div>}
        {error && <div className="sm bad" style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button onClick={onClose} disabled={busy} title="Cancel (Esc)" className="sm" style={{ height: 32, padding: '0 12px' }}>Cancel</button>
          <button onClick={submit} disabled={busy} title="Import (Enter)" className="btn-hi" style={{ height: 32 }}>Import</button>
        </div>
      </div>
    </div>
  )
}

const complete = (courses, id) => courses.some((k) => k.id === id && k.total > 0 && k.done === k.total)

// total 0: imported on another computer and the content isn't here yet (the backend is downloading it).
const status = (k) => (k.content === 'failed' ? t('Download failed', '下载失败') : t('Downloading…', '下载中…'))

function Progress({ k }) {
  if (!k.total) return <span className={k.content === 'failed' ? 'sm bad' : 'sm'}>{status(k)}</span>
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ flex: 1, height: 3, borderRadius: 2, background: 'var(--line)' }}>
        <div style={{ height: 3, borderRadius: 2, width: `${Math.round((k.done / k.total) * 100)}%`, background: 'var(--acc)' }} />
      </div>
      <span className="mono sm">{k.done}/{k.total}</span>
    </div>
  )
}

// Tree layout: a course's row is one below its deepest prerequisite, and it sits under the middle of its
// prerequisites; courses in the same row are pushed apart so they don't overlap.
const W = 216, H = 72, GX = 32, GY = 56
function layout(nodes) {
  const by = Object.fromEntries(nodes.map((c) => [c.id, c]))
  const depth = {}
  const d = (c) => (depth[c.id] ??= c.after ? 1 + Math.max(...c.after.map((p) => d(by[p]))) : 0)
  const rows = []
  nodes.forEach((c) => (rows[d(c)] ||= []).push(c))
  const pos = {}
  rows.forEach((row, y) => {
    const want = row.map((c, i) => [c.id, c.after ? c.after.reduce((s, p) => s + pos[p].x, 0) / c.after.length : i * (W + GX)])
      .sort((a, b) => a[1] - b[1])
    const xs = []
    want.forEach(([, x], i) => xs.push(i ? Math.max(x, xs[i - 1] + W + GX) : x))
    const shift = want.reduce((s, [, x], i) => s + x - xs[i], 0) / xs.length
    want.forEach(([id], i) => (pos[id] = { x: xs[i] + shift, y: y * (H + GY) }))
  })
  const minX = Math.min(...Object.values(pos).map((p) => p.x))
  Object.values(pos).forEach((p) => (p.x -= minX))
  return pos
}
const POS = layout(ROADMAP)
const WIDTH = Math.max(...Object.values(POS).map((p) => p.x)) + W
const HEIGHT = Math.max(...Object.values(POS).map((p) => p.y)) + H

function Roadmap({ courses, current, open, onOpen }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ position: 'relative', width: WIDTH, height: HEIGHT, margin: '0 auto' }}>
        <svg width={WIDTH} height={HEIGHT} style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
          {ROADMAP.flatMap((c) => (c.after || []).map((p) => {
            const a = POS[p], b = POS[c.id], ym = (a.y + H + b.y) / 2
            return <path key={p + c.id} d={`M${a.x + W / 2} ${a.y + H}V${ym}H${b.x + W / 2}V${b.y}`} fill="none" strokeWidth="1"
              stroke={complete(courses, p) ? 'var(--acc)' : 'var(--line)'} />
          }))}
        </svg>
        {ROADMAP.map((c) => {
          const k = courses.find((k) => k.id === c.id)
          const ready = (c.after || []).every((p) => complete(courses, p))
          return (
            <button key={c.id} onClick={() => onOpen(c)} className="card" aria-pressed={open === c.id}
              style={{ position: 'absolute', left: POS[c.id].x, top: POS[c.id].y, width: W, height: H, padding: '12px 14px', borderRadius: 12, textAlign: 'left',
                display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: open === c.id ? 'var(--raise)' : 'var(--bg)', opacity: c.soon ? 0.5 : 1,
                border: `1px ${c.soon ? 'dashed' : 'solid'} ${c.id === current ? 'var(--acc)' : 'var(--line)'}` }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: k || ready ? 'var(--tx)' : 'var(--mut)' }}>{c.name}</span>
              {k ? <Progress k={k} /> : <span className="sm">{c.soon ? t('Coming soon', '即将支持') : t('Not imported', '未导入')}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DownloadState({ k, onRetry }) {
  if (k.content !== 'failed') return <div className="sm">{t('Downloading this course’s content to this computer… Your code and progress are already here.', '正在把这门课的内容下载到这台电脑……你的代码和进度已经在了。')}</div>
  return (
    <>
      <button onClick={() => onRetry(k.id)} className="btn-hi" style={{ height: 34 }}>{t('Retry download', '重新下载')}</button>
      <div className="sm bad" style={{ marginTop: 10, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{k.error}</div>
    </>
  )
}

// Side panel for one course on the path: its stages, or how to get it. Prerequisites are a suggestion, never a lock.
function Panel({ c, k, todo, onClose, onRetry }) {
  const [stages, setStages] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (k?.total) api(`/courses/${c.id}/stages`).then(setStages).catch((e) => setError(e.message)) }, [!!k?.total])
  useEffect(() => {
    const f = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
  const enter = (n) => go(k.started ? `/course/${c.id}${n ? `/${n}` : ''}` : `/start/${c.id}`)

  async function importIt() {
    setBusy(true); setError('')
    try { await api('/courses/import', { method: 'POST', body: { repo_url: repoUrl(c.id) } }); go(`/start/${c.id}`) }
    catch (e) { setError(e.message); setBusy(false) }
  }

  return (
    <aside role="dialog" aria-label={c.name}
      style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 380, maxWidth: '100%', zIndex: 10, overflowY: 'auto', padding: '64px 28px 28px', background: 'var(--bg)', borderLeft: '1px solid var(--line)' }}>
      <button onClick={onClose} className="ic" title="Close (Esc)" aria-label="Close" style={{ position: 'absolute', top: 52, right: 20 }}>✕</button>
      <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.4, paddingRight: 32 }}>{c.name}</div>
      <div className="sm" style={{ marginTop: 8, fontSize: 13, lineHeight: 1.6 }}>{t(...c.what)}</div>
      {todo.length > 0 && <div className="sm" style={{ marginTop: 12 }}>{t('Best after ', '建议先学完 ')}{todo.join(t(', ', '、'))}</div>}

      <div style={{ marginTop: 24 }}>
        {c.soon ? (
          <a href={c.soon} target="_blank" rel="noreferrer" className="btn-line" style={{ display: 'inline-flex', alignItems: 'center' }}>{c.soon.replace('https://', '')} ↗</a>
        ) : k && !k.total ? (
          <DownloadState k={k} onRetry={onRetry} />
        ) : k ? (
          <button onClick={() => enter()} className="btn-hi" style={{ height: 34 }}>{k.started ? t('Continue', '继续') : t('Start', '开始')}</button>
        ) : (
          <button onClick={importIt} disabled={busy} className="btn-hi" style={{ height: 34 }}>{busy ? t('Importing… (can take a minute)', '导入中…（第一次要一分钟左右）') : t('Import', '导入')}</button>
        )}
        {c.soon && <div className="sm" style={{ marginTop: 10 }}>{t("This kind of course can't be imported yet.", '这类课程还不能导入。')}</div>}
        {error && <div className="sm bad" style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{error}</div>}
      </div>

      {stages && (
        <div style={{ marginTop: 28, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          {stages.map((s) => (
            <button key={s.n} onClick={() => enter(s.n)} className="card"
              style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', height: 38, padding: '0 8px', borderRadius: 8, textAlign: 'left' }}>
              <span className="dot" data-s={s.status} />
              <span className="mono sm">{pad(s.n)}</span>
              <span style={{ fontSize: 13, color: s.status === 'pass' || s.status === 'cur' ? 'var(--tx)' : 'var(--mut)' }}>{s.name}</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}

export default function Home({ settings, onSettings }) {
  const [courses, setCourses] = useState(null)
  const [open, setOpen] = useState(null) // roadmap course shown in the side panel
  const [importing, setImporting] = useState(false)
  const [cont, setCont] = useState(null) // {course, stage}

  const [loadError, setLoadError] = useState('')

  const loadCourses = () => api('/courses').then((cs) => { setCourses(cs); setLoadError('') }, (e) => setLoadError(e.message))
  const retryDownload = (id) => api(`/courses/${id}/download`, { method: 'POST' }).catch(() => {}).then(loadCourses)
  useEffect(() => { loadCourses() }, [])
  // Ask again every 2 s while the list can't be loaded (the server may still be starting) or a course is downloading.
  const polling = !courses || !!loadError || courses.some((c) => c.content === 'downloading')
  useEffect(() => {
    if (!polling) return
    const timer = setInterval(loadCourses, 2000)
    return () => clearInterval(timer)
  }, [polling])
  useEffect(() => {
    if (!courses) return
    const last = localStorage.getItem('lastCourse')
    const usable = courses.filter((c) => c.started && c.total)
    const course = usable.find((c) => c.id === last) || usable[0]
    if (course) api(`/courses/${course.id}/stages`).then((st) => setCont({ course, stages: st, stage: st.find((s) => s.status === 'cur') || st.at(-1) })).catch(() => {})
  }, [courses])
  useEffect(() => {
    const f = (e) => { if (e.ctrlKey && e.key === 'i') { e.preventDefault(); setImporting(true) } }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])

  const other = (courses || []).filter((c) => !ROADMAP.some((r) => r.id === c.id))

  return (
    <div style={{ maxWidth: 1040, margin: '0 auto', padding: '0 32px 80px' }}>
      <header style={{ height: 64, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>Courses</span>
        <div style={{ flex: 1 }} />
        <button onClick={() => setImporting(true)} title="Import from GitHub (Ctrl+I)" className="btn-line">Import</button>
        <a href="#/settings" className="ic" title="Settings (Ctrl+,)" aria-label="Settings"><Gear /></a>
      </header>

      {!courses && (
        <div role="status" style={{ margin: '56px 0', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
          {loadError ? <>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{t("Couldn't load your courses", '课程列表加载失败')}</div>
            <div className="sm bad" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{loadError}</div>
            <div className="sm">{t('Your code and progress are safe. Trying again automatically…', '你的代码和进度都还在。正在自动重试……')}</div>
            <button onClick={loadCourses} className="btn-line">{t('Retry now', '立即重试')}</button>
          </> : <div className="sm">{t('Loading…', '加载中…')}</div>}
        </div>
      )}

      {courses && <Setup settings={settings} onSettings={onSettings} hasCourses={courses.length > 0} onImport={() => setImporting(true)} onSynced={loadCourses} />}

      {cont && (
        <a href={`#/course/${cont.course.id}`} className="card" title="Continue"
          style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '16px 32px', margin: '56px 0 72px', padding: 32, borderRadius: 16, border: '1px solid var(--line)' }}>
          <div style={{ flex: '1 1 280px' }}>
            <div className="sm" style={{ marginBottom: 6 }}>{cont.course.name} · {pad(cont.stage.n)} / {pad(cont.stages.length)}</div>
            <div style={{ fontSize: 32, fontWeight: 600, letterSpacing: -0.8, lineHeight: 1.2 }}>{cont.stage.name}</div>
          </div>
          <div style={{ display: 'flex', gap: 4 }} role="img" aria-label={`${cont.course.done} of ${cont.stages.length} stages passed`}>
            {cont.stages.map((s) => (
              <span key={s.n} style={{ width: 28, height: 3, borderRadius: 2, background: s.status === 'pass' ? 'var(--acc)' : s.status === 'cur' ? 'var(--tx)' : 'var(--line)' }} />
            ))}
          </div>
          <span className="btn-hi" style={{ height: 36, padding: '0 16px' }}>Continue</span>
        </a>
      )}

      {courses && (
        <>
          <div className="sm" style={{ margin: cont ? '0 0 20px' : '56px 0 20px' }}>{t('Path · from bytes to ChatGPT', '路线 · 从字节到 ChatGPT')}</div>
          <Roadmap courses={courses} current={cont?.course.id} open={open?.id} onOpen={setOpen} />
        </>
      )}

      {other.length > 0 && (
        <>
          <div className="sm" style={{ margin: '72px 0 12px' }}>{t('Other courses', '其他课程')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: 1, background: 'var(--line)', border: '1px solid var(--line)', borderRadius: 16, overflow: 'hidden' }}>
            {other.map((k) => !k.total ? (
              <div key={k.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, padding: 24, minHeight: 168, background: 'var(--bg)' }}>
                <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: -0.2 }}>{k.name}</div>
                <DownloadState k={k} onRetry={retryDownload} />
              </div>
            ) : (
              <a key={k.id} href={k.started ? `#/course/${k.id}` : `#/start/${k.id}`} className="card"
                style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 24, minHeight: 168, background: 'var(--bg)' }}>
                <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: -0.2 }}>{k.name}</div>
                <div className="sm">{k.category} · {DIFF[k.difficulty] || k.difficulty}</div>
                <div className="sm" style={{ marginTop: 4 }}>{k.description}</div>
                <div style={{ flex: 1 }} />
                <Progress k={k} />
              </a>
            ))}
          </div>
        </>
      )}

      {open && courses && <Panel key={open.id} c={open} k={courses.find((k) => k.id === open.id)} todo={(open.after || []).filter((p) => !complete(courses, p)).map((p) => ROADMAP.find((r) => r.id === p).name)} onClose={() => setOpen(null)} onRetry={retryDownload} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} imported={(courses || []).map((c) => c.id)} />}
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { api, go, pad, DIFF, t } from '../api.js'
import { Gear } from '../icons.jsx'
import Setup from './Setup.jsx'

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

export default function Home({ settings, onSettings }) {
  const [courses, setCourses] = useState(null)
  const [cat, setCat] = useState('All')
  const [importing, setImporting] = useState(false)
  const [cont, setCont] = useState(null) // {course, stage}

  const loadCourses = () => api('/courses').then(setCourses)
  useEffect(() => { loadCourses() }, [])
  useEffect(() => {
    if (!courses) return
    const last = localStorage.getItem('lastCourse')
    const course = courses.find((c) => c.id === last && c.started) || courses.find((c) => c.started)
    if (course) api(`/courses/${course.id}/stages`).then((st) => setCont({ course, stages: st, stage: st.find((s) => s.status === 'cur') || st.at(-1) }))
  }, [courses])
  useEffect(() => {
    const f = (e) => { if (e.ctrlKey && e.key === 'i') { e.preventDefault(); setImporting(true) } }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])

  const cats = ['All', ...new Set((courses || []).map((c) => c.category))]
  const shown = (courses || []).filter((c) => cat === 'All' || c.category === cat)

  return (
    <div style={{ maxWidth: 1040, margin: '0 auto', padding: '0 32px 80px' }}>
      <header style={{ height: 64, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>Courses</span>
        <div style={{ flex: 1 }} />
        <button onClick={() => setImporting(true)} title="Import from GitHub (Ctrl+I)" className="btn-line">Import</button>
        <a href="#/settings" className="ic" title="Settings (Ctrl+,)" aria-label="Settings"><Gear /></a>
      </header>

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

      {!!courses?.length && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, margin: cont ? '0 -10px 12px' : '56px -10px 12px' }}>
            {cats.map((c) => <button key={c} className="chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: 1, background: 'var(--line)', border: '1px solid var(--line)', borderRadius: 16, overflow: 'hidden' }}>
            {shown.map((k) => (
              <a key={k.id} href={k.started ? `#/course/${k.id}` : `#/start/${k.id}`} className="card"
                style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 24, minHeight: 168, background: 'var(--bg)' }}>
                <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: -0.2 }}>{k.name}</div>
                <div className="sm">{k.category} · {DIFF[k.difficulty] || k.difficulty}</div>
                <div className="sm" style={{ marginTop: 4 }}>{k.description}</div>
                <div style={{ flex: 1 }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1, height: 3, borderRadius: 2, background: 'var(--line)' }}>
                    <div style={{ height: 3, borderRadius: 2, width: `${Math.round((k.done / k.total) * 100)}%`, background: 'var(--acc)' }} />
                  </div>
                  <span className="mono sm">{k.done}/{k.total}</span>
                </div>
              </a>
            ))}
          </div>
        </>
      )}

      {importing && <ImportDialog onClose={() => setImporting(false)} imported={(courses || []).map((c) => c.id)} />}
    </div>
  )
}

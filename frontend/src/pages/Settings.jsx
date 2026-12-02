import { useEffect, useState } from 'react'
import { api, go } from '../api.js'
import { Back } from '../icons.jsx'

function Segs({ options, value, onPick }) {
  return (
    <div className="segs" style={{ marginLeft: 'auto' }}>
      {options.map(([v, label]) => <button key={v} aria-pressed={value === v} onClick={() => onPick(v)}>{label}</button>)}
    </div>
  )
}

export default function Settings({ settings, onChange }) {
  const [form, setForm] = useState(null)
  const [key, setKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [saved, setSaved] = useState('Saved')
  const [conn, setConn] = useState({ state: 'idle' })

  useEffect(() => { if (settings && !form) setForm(settings) }, [settings])
  useEffect(() => {
    const f = (e) => {
      if (e.key === 'Escape') go('/')
      if (e.ctrlKey && e.key === 't') { e.preventDefault(); test() }
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  })

  async function save(patch) {
    setSaved('Saving…')
    try {
      const s = await api('/settings', { method: 'PUT', body: patch })
      onChange(s); setForm((f) => ({ ...f, api_key_masked: s.api_key_masked })); setSaved('Saved')
    } catch (e) { setSaved(`Not saved: ${e.message}`) }
  }
  const field = (k) => ({
    value: form[k] ?? '',
    onChange: (e) => setForm({ ...form, [k]: e.target.value }),
    onBlur: () => form[k] !== settings[k] && save({ [k]: form[k] }),
  })
  const pick = (k) => (v) => { setForm({ ...form, [k]: v }); save({ [k]: v }) }

  async function test() {
    if (key) { await save({ api_key: key }); setKey('') }
    setConn({ state: 'loading' })
    const r = await api('/settings/test', { method: 'POST' }).catch((e) => ({ ok: false, error: e.message }))
    setConn(r.ok ? { state: 'ok' } : { state: 'fail', error: r.error })
  }

  if (!form) return null
  return (
    <div className="settings" style={{ maxWidth: 600, margin: '0 auto', padding: '0 24px 80px' }}>
      <header style={{ height: 64, display: 'flex', alignItems: 'center', gap: 12 }}>
        <a href="#/" className="ic" title="Back (Esc)" aria-label="Back" style={{ marginLeft: -6 }}><Back /></a>
        <h1 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Settings</h1>
        <div style={{ flex: 1 }} />
        <span className="sm">{saved}</span>
      </header>

      <h2 style={{ marginTop: 32 }}>AI <span className="sm" style={{ fontWeight: 400 }}>· OpenAI-compatible</span></h2>
      <div className="row"><label htmlFor="url">Endpoint</label><input id="url" className="in" {...field('base_url')} /></div>
      <div className="row">
        <label htmlFor="key">API key</label>
        <input id="key" className="in" type={showKey ? 'text' : 'password'} autoComplete="off" value={key}
          placeholder={form.api_key_masked || 'sk-…'} onChange={(e) => setKey(e.target.value)}
          onBlur={() => { if (key) { save({ api_key: key }); setKey('') } }} />
        <button onClick={() => setShowKey(!showKey)} className="sm" title="Show / hide key">{showKey ? 'Hide' : 'Show'}</button>
      </div>
      <div className="row"><label htmlFor="chat">Chat model</label><input id="chat" className="in" placeholder="[model name]" {...field('chat_model')} /></div>
      <div className="row"><label htmlFor="comp">Completion model</label><input id="comp" className="in" placeholder="Same as chat" {...field('completion_model')} /></div>
      <div className="row">
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10 }}>
          {conn.state === 'loading' && <span className="sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: 6, border: '1.5px solid var(--line)', borderTopColor: 'var(--tx)', animation: 'spin .7s linear infinite' }} />Connecting…</span>}
          {conn.state === 'ok' && <span className="ok">✓ Connected</span>}
          {conn.state === 'fail' && <span className="bad">✕ {conn.error}</span>}
        </div>
        <button onClick={test} title="Test connection (Ctrl+T)" className="btn-line">Test connection</button>
      </div>

      <h2>Learning</h2>
      <div className="row"><label htmlFor="dir">Courses folder</label><input id="dir" className="in" {...field('courses_dir')} /></div>
      <div className="row"><span className="l">Difficulty</span>
        <Segs options={[['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]} value={form.difficulty} onPick={pick('difficulty')} /></div>
      <div className="row"><span className="l">Guide language</span>
        <Segs options={[['zh', '中文'], ['en', 'English']]} value={form.guide_lang} onPick={pick('guide_lang')} /></div>

      <h2>Appearance</h2>
      <div className="row"><span className="l">Theme</span>
        <Segs options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]} value={form.theme} onPick={pick('theme')} /></div>
    </div>
  )
}

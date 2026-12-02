import { useEffect, useState } from 'react'
import { api, go, t } from '../api.js'
import { Back } from '../icons.jsx'

function Segs({ options, value, onPick }) {
  return (
    <div className="segs" style={{ marginLeft: 'auto' }}>
      {options.map(([v, label]) => <button key={v} aria-pressed={value === v} onClick={() => onPick(v)}>{label}</button>)}
    </div>
  )
}

// A multi-line note saved when you click away (custom instructions, memory files).
function Note({ label, value, onSave, placeholder, rows = 4 }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <div style={{ padding: '14px 0', borderTop: '1px solid var(--line)' }}>
      <div className="l" style={{ marginBottom: 8 }}>{label}</div>
      <textarea className="ta" rows={rows} value={v} placeholder={placeholder} aria-label={label}
        onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} />
    </div>
  )
}

export default function Settings({ settings, onChange }) {
  const [form, setForm] = useState(null)
  const [key, setKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [saved, setSaved] = useState('Saved')
  const [conn, setConn] = useState({ state: 'idle' })
  const [providers, setProviders] = useState([])
  const [models, setModels] = useState([])
  const [memory, setMemory] = useState(null)
  const [sync, setSync] = useState(null)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => { if (settings && !form) setForm(settings) }, [settings])
  useEffect(() => {
    api('/providers').then(setProviders)
    api('/memory').then(setMemory)
    api('/sync').then(setSync)
  }, [])
  useEffect(() => { if (settings?.api_key_masked) api('/models').then(setModels).catch(() => {}) }, [settings?.base_url, settings?.api_key_masked])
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

  async function test(found = '') {
    if (key) { await save({ api_key: key }); setKey('') }
    setConn({ state: 'loading' })
    const r = await api('/settings/test', { method: 'POST' }).catch((e) => ({ ok: false, error: e.message }))
    setConn(r.ok ? { state: 'ok', found } : { state: 'fail', error: r.error })
  }

  // Which provider is this key from? Saves the endpoint (and a model if needed), then tests the connection.
  async function detect() {
    setConn({ state: 'loading' })
    try {
      const r = await api('/settings/detect', { method: 'POST', body: { api_key: key } })
      setKey(''); onChange(r.settings); setForm({ ...form, ...r.settings }); setModels(r.models)
      await test(`${r.provider} · ${r.models.length} ${t('models', '个模型')}`)
    } catch (e) { setConn({ state: 'fail', error: e.message }) }
  }

  // Connect (or reconnect after changing the repo) / sync now. Failing leaves everything on this device.
  async function runSync(path) {
    setSyncing(true)
    if (form.sync_repo !== settings.sync_repo) await save({ sync_repo: form.sync_repo })
    setSync(await api(path, { method: 'POST' }).catch((e) => ({ ok: false, message: e.message, time: '' })))
    setSyncing(false)
    api('/memory').then(setMemory)
  }

  const saveMemory = (body) => api('/memory', { method: 'PUT', body }).then(setMemory).then(() => setSaved('Saved'), (e) => setSaved(`Not saved: ${e.message}`))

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
      <div className="row">
        <label htmlFor="key">API key</label>
        <input id="key" className="in" type={showKey ? 'text' : 'password'} autoComplete="off" value={key}
          placeholder={form.api_key_masked || 'sk-…'} onChange={(e) => setKey(e.target.value)}
          onBlur={() => { if (key) { save({ api_key: key }); setKey('') } }} />
        <button onClick={() => setShowKey(!showKey)} className="sm" title="Show / hide key">{showKey ? 'Hide' : 'Show'}</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={detect} className="sm" style={{ textDecoration: 'underline' }}
          title="Find out which provider this key is from. Keys with a telling prefix (sk-or-, sk-ant-, AIza…) only go to that provider; plain sk- keys are tried on DeepSeek, Kimi, SiliconFlow, Alibaba and OpenAI's official endpoints.">{t('Detect', '自动识别')}</button>
      </div>
      <div className="row">
        <label htmlFor="prov">Provider</label>
        <select id="prov" className="in" value={providers.find((p) => p.base_url === form.base_url)?.base_url || ''}
          onChange={(e) => e.target.value && pick('base_url')(e.target.value)}>
          {providers.map((p) => <option key={p.base_url} value={p.base_url}>{p.name}</option>)}
          <option value="">{t('Custom (enter the endpoint below)', '自定义（在下面填地址）')}</option>
        </select>
      </div>
      <div className="row"><label htmlFor="url">Endpoint</label><input id="url" className="in" {...field('base_url')} /></div>
      <datalist id="models">{models.map((m) => <option key={m} value={m} />)}</datalist>
      <div className="row"><label htmlFor="chat">Chat model</label><input id="chat" className="in" list="models" placeholder="[model name]" {...field('chat_model')} /></div>
      <div className="row"><label htmlFor="comp">Completion model</label><input id="comp" className="in" list="models" placeholder="Same as chat" {...field('completion_model')} /></div>
      <div className="row">
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10 }}>
          {conn.state === 'loading' && <span className="sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: 6, border: '1.5px solid var(--line)', borderTopColor: 'var(--tx)', animation: 'spin .7s linear infinite' }} />Connecting…</span>}
          {conn.state === 'ok' && <span className="ok">✓ {t('Works', '能用')}{conn.found && <span className="sm"> · {conn.found}</span>}</span>}
          {conn.state === 'fail' && <span className="bad">✕ {conn.error}</span>}
        </div>
        <button onClick={() => test()} title="Send a tiny test message with these settings (Ctrl+T)" className="btn-line">{t('Test it', '测试能不能用')}</button>
      </div>

      <h2>Tutor</h2>
      <Note label={t('Custom instructions (the tutor follows them in every answer)', '自定义指令（AI 每次回答都会照做）')} value={form.custom_instructions || ''} placeholder={t('e.g. Use everyday examples. Keep answers short.', '比如：多举生活中的例子；回答尽量短。')}
        onSave={(v) => { setForm({ ...form, custom_instructions: v }); save({ custom_instructions: v }) }} />

      <h2>Sync <span className="sm" style={{ fontWeight: 400 }}>· {t('code, progress, chats, memory, settings (not the API key)', '代码、进度、聊天、记忆、设置（API Key 除外）')}</span></h2>
      <div className="row"><label htmlFor="repo">{t('Sync repo', '同步仓库')}</label>
        <input id="repo" className="in" placeholder="coding-study-data" value={form.sync_repo ?? ''}
          title={t('Empty = a private repo called coding-study-data on your GitHub (made with gh). Or enter another repo name, or any git URL (https://… or git@…).', '留空 = 用 gh 在你的 GitHub 上建一个叫 coding-study-data 的私有仓库。也可以填别的仓库名，或任意 git 地址（https://… 或 git@…）。')}
          onChange={(e) => setForm({ ...form, sync_repo: e.target.value })} /></div>
      {sync && (
        <div className="row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <span className={sync.ok ? 'ok' : 'sm'}>{syncing ? t('Syncing…', '同步中…') : `${sync.ok ? '✓ ' : ''}${sync.message}`}</span>
            {sync.time && !syncing && <span className="sm"> · {sync.time.replace('T', ' ')}</span>}
            {sync.remote && <div className="sm mono" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis' }}>{sync.remote}</div>}
          </div>
          <button className="btn-line" disabled={syncing} onClick={() => runSync(sync.remote && form.sync_repo === settings.sync_repo ? '/sync' : '/sync/connect')}
            title={t('Also happens by itself: pulled when the app opens, pushed when you pass a stage or close the window', '打开客户端时会自动拉取，过关和关闭窗口时会自动推送')}>{sync.remote && form.sync_repo === settings.sync_repo ? t('Sync now', '立即同步') : t('Connect', '连接')}</button>
        </div>
      )}

      <h2>Memory <span className="sm" style={{ fontWeight: 400 }}>· {t('what the tutor remembers — edit freely', 'AI 记住的东西，可以直接改')}</span></h2>
      {memory && <>
        <Note label={t('About you (all courses)', '关于你（所有课程共用）')} value={memory.profile} placeholder={t('Nothing yet. The tutor writes here when it notices something useful, or when you say "remember …".', '还没有。AI 发现有用的事实，或者你说“记住……”时会写在这里。')}
          onSave={(v) => saveMemory({ profile: v })} />
        {memory.courses.map((c) => (
          <Note key={c.id} label={`${t('Course notes', '课程笔记')} · ${c.id}`} value={c.notes} rows={6} placeholder={t('After each stage you pass, the tutor notes what you learned here.', '每通过一关，AI 会在这里写下学到了什么。')}
            onSave={(v) => saveMemory({ course: c.id, notes: v })} />
        ))}
      </>}

      <h2>Learning</h2>
      <div className="row"><span className="l">Difficulty</span>
        <Segs options={[['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]} value={form.difficulty} onPick={pick('difficulty')} /></div>
      <div className="row"><span className="l" title={t('The app, the tutor and the stage guides', '界面、AI 导师和关卡讲解')}>Language</span>
        <Segs options={[['en', 'English'], ['zh', '中文']]} value={form.guide_lang} onPick={pick('guide_lang')} /></div>

      <h2>Appearance</h2>
      <div className="row"><span className="l">Theme</span>
        <Segs options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]} value={form.theme} onPick={pick('theme')} /></div>
    </div>
  )
}

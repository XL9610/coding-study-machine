import { useEffect, useRef, useState } from 'react'
import { api, t } from '../api.js'

// First-run setup on Home: connect an AI → sign in to GitHub for sync → pick a first course.
// Steps tick when done; sync can be skipped (everything then stays on this computer).
function Step({ n, done, title, children }) {
  return (
    <div style={{ display: 'flex', gap: 16, padding: '18px 0', borderTop: n > 1 ? '1px solid var(--line)' : 0 }}>
      <span className="mono" style={{ flex: 'none', width: 24, height: 24, borderRadius: 12, display: 'grid', placeItems: 'center', fontSize: 12,
        background: done ? 'var(--hi)' : 'var(--raise)', color: done ? 'var(--onhi)' : 'var(--mut)' }}>{done ? '✓' : n}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, marginBottom: done ? 2 : 10 }}>{title}</div>
        {children}
      </div>
    </div>
  )
}

export default function Setup({ settings, onSettings, hasCourses, onImport, onSynced }) {
  const [key, setKey] = useState('')
  const [ai, setAi] = useState({ state: 'idle' }) // idle | busy | fail
  const [gh, setGh] = useState(null) // {gh, user, code}
  const [sync, setSync] = useState(null) // {ok, message, remote}
  const [ghError, setGhError] = useState('')
  const [asking, setAsking] = useState(false)
  const [skipSync, setSkipSync] = useState(localStorage.getItem('skipSync') === '1')

  const aiDone = !!(settings?.api_key_masked && settings?.chat_model)
  const syncDone = !!sync?.remote || skipSync
  const waiting = !!gh?.code || (!!gh?.user && !sync?.remote && !skipSync)

  useEffect(() => { api('/github').then(setGh); api('/sync').then(setSync) }, [])
  const tried = useRef(false)
  useEffect(() => { // signed in but not connected (e.g. `gh auth login` in a terminal, or sync un-skipped): connect once
    if (!gh?.user || !sync || sync.remote || skipSync || tried.current) return
    tried.current = true
    api('/sync/connect', { method: 'POST' }).then((r) => { setSync(r); if (r.remote) onSynced() })
  }, [gh?.user, !!sync, skipSync])
  useEffect(() => { // while GitHub sign-in / first sync is under way, check every 2 s
    if (!waiting) return
    const t = setInterval(async () => {
      const [g, s] = await Promise.all([api('/github'), api('/sync')])
      setGh(g); setSync(s)
      if (s.remote) onSynced()
    }, 2000)
    return () => clearInterval(t)
  }, [waiting])

  if (!settings || !gh || !sync || (aiDone && syncDone && hasCourses)) return null

  async function connectAi() {
    setAi({ state: 'busy' })
    try {
      const r = await api('/settings/detect', { method: 'POST', body: { api_key: key } })
      onSettings(r.settings)
      const t = await api('/settings/test', { method: 'POST' })
      setAi(t.ok ? { state: 'idle' } : { state: 'fail', error: t.error })
      setKey('')
    } catch (e) { setAi({ state: 'fail', error: e.message }) }
  }

  async function signIn() {
    setGhError('')
    setAsking(true)
    try {
      const r = await api('/github/login', { method: 'POST' })
      setGh({ ...gh, code: r.code })
      navigator.clipboard?.writeText(r.code).catch(() => {})
      window.open(r.url)  // a browser may block this after the wait; "Copy & open GitHub" is there for that
    } catch (e) { setGhError(e.message) }
    setAsking(false)
  }

  return (
    <section aria-label="Setup" style={{ margin: '40px 0 0', padding: '12px 32px', borderRadius: 16, border: '1px solid var(--line)' }}>
      <Step n={1} done={aiDone} title={aiDone ? `AI connected · ${settings.chat_model}` : 'Connect an AI'}>
        {!aiDone && <>
          <div className="sm" style={{ marginBottom: 10 }}>{t('Paste an API key from any provider (OpenAI, DeepSeek, OpenRouter, Kimi, Gemini…). It figures out which one, picks a model and tests it.', '粘贴任意一家的 API Key（DeepSeek、OpenAI、Kimi、硅基流动、OpenRouter…），会自动认出是哪家、选好模型并测试。')}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="ta" type="password" autoComplete="off" placeholder="sk-…" value={key} aria-label="API key"
              onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key && connectAi()} style={{ height: 36, padding: '0 12px' }} />
            <button className="btn-hi" disabled={!key || ai.state === 'busy'} onClick={connectAi} style={{ flex: 'none' }}>
              {ai.state === 'busy' ? 'Connecting…' : 'Connect'}</button>
          </div>
          {ai.state === 'fail' && <div className="sm bad" style={{ marginTop: 8 }}>✕ {ai.error}</div>}
        </>}
      </Step>

      <Step n={2} done={syncDone} title={sync.remote ? `Synced · ${sync.remote.replace('https://', '')}` : skipSync ? 'Sync skipped · everything stays on this computer' : 'Sync across your computers'}>
        {!syncDone && (gh.code ? <>
          <div className="sm" style={{ marginBottom: 10 }}>{t('Enter this code on the GitHub page that just opened (it is already copied) and click Authorize. This step ticks itself when done.', '在打开的 GitHub 页面输入这个验证码（已经复制好了），点 Authorize。完成后这里会自动打勾。')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="mono" style={{ fontSize: 22, fontWeight: 600, letterSpacing: 2 }}>{gh.code}</span>
            <button className="btn-line" onClick={() => { navigator.clipboard?.writeText(gh.code); window.open('https://github.com/login/device') }}>Copy & open GitHub</button>
            <span className="sm">Waiting for GitHub…</span>
          </div>
        </> : gh.user ? <div className="sm">{t(`Signed in as ${gh.user}, connecting your sync repo…`, `已登录 ${gh.user}，正在连接同步仓库…`)}{sync.message && ` ${sync.message}`}</div> : <>
          <div className="sm" style={{ marginBottom: 10 }}>{t('Your code, progress, chats and memory go into a private repo on your GitHub, so you can carry on from any computer.', '代码、进度、聊天和记忆会存进你 GitHub 上的一个私有仓库，换电脑也能接着学。')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button className="btn-hi" onClick={signIn} disabled={!gh.gh || asking}>{asking ? t('Asking GitHub for a code…', '正在向 GitHub 要验证码…') : 'Sign in with GitHub'}</button>
            <button className="sm" style={{ textDecoration: 'underline' }} onClick={() => { localStorage.setItem('skipSync', '1'); setSkipSync(true) }}>Skip — keep everything on this computer</button>
          </div>
          {ghError && <div className="sm bad" style={{ marginTop: 8 }}>✕ {ghError}</div>}
        </>)}
        {skipSync && !sync.remote && <button className="sm" style={{ textDecoration: 'underline' }}
          onClick={() => { localStorage.removeItem('skipSync'); setSkipSync(false) }}>{t('Set up sync after all', '还是要设置同步')}</button>}
      </Step>

      <Step n={3} done={hasCourses} title="Pick your first course">
        {!hasCourses && <>
          <div className="sm" style={{ marginBottom: 10 }}>{t('Tokenizer is a good start: 8 stages, from UTF-8 bytes to a tokenizer that matches GPT-2.', '推荐先做 Tokenizer：8 关，从 UTF-8 字节做到和 GPT-2 一样的分词器。')}</div>
          <button className="btn-line" onClick={onImport}>Choose a course</button>
        </>}
      </Step>
    </section>
  )
}

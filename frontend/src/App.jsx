import { useEffect, useState } from 'react'
import { setLang, api } from './api.js'
import Home from './pages/Home.jsx'
import Start from './pages/Start.jsx'
import Settings from './pages/Settings.jsx'
import Workspace from './pages/Workspace.jsx'

// Routes: #/  #/start/<id>  #/course/<id>  #/settings
const parse = () => location.hash.replace(/^#\/?/, '').split('/')

function useTheme(pref) {
  const query = matchMedia('(prefers-color-scheme: light)')
  const [systemLight, setSystemLight] = useState(query.matches)
  useEffect(() => {
    const f = (e) => setSystemLight(e.matches)
    query.addEventListener('change', f)
    return () => query.removeEventListener('change', f)
  }, [])
  return pref === 'system' ? (systemLight ? 'light' : 'dark') : pref || 'dark'
}

export default function App() {
  const [[page, id], setRoute] = useState(parse())
  const [settings, setSettings] = useState(null)
  const theme = useTheme(settings?.theme)
  setLang(settings?.guide_lang)

  useEffect(() => {
    const f = () => setRoute(parse())
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  useEffect(() => { // the window can open before the server is ready: keep trying
    const load = () => api('/settings').then(setSettings, () => setTimeout(load, 1000))
    load()
  }, [])
  // The app window's title bar takes this color.
  useEffect(() => { document.querySelector('meta[name=theme-color]').content = theme === 'light' ? '#FFFFFF' : '#0B0C0E' }, [theme])

  return (
    <div className="app" data-theme={theme}>
      {page === 'course' ? <Workspace key={id} id={id} settings={settings} onSettings={setSettings} theme={theme} />
        : page === 'start' ? <Start id={id} settings={settings} />
        : page === 'settings' ? <Settings settings={settings} onChange={setSettings} />
        : <Home settings={settings} onSettings={setSettings} />}
    </div>
  )
}

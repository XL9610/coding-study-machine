import { useEffect, useState } from 'react'
import { api, go, DIFF } from '../api.js'

const GOALS = [['understand', 'Understand'], ['build', 'Build'], ['interview', 'Interview']]
const LEVELS = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]

function Segs({ options, value, onPick }) {
  return (
    <div className="segs wide">
      {options.map(([v, label]) => <button key={v} aria-pressed={value === v} onClick={() => onPick(v)}>{label}</button>)}
    </div>
  )
}

export default function Start({ id, settings }) {
  const [course, setCourse] = useState(null)
  const [goal, setGoal] = useState('build')
  const [level, setLevel] = useState(null)
  const [focus, setFocus] = useState('')

  useEffect(() => { api('/courses').then((cs) => setCourse(cs.find((c) => c.id === id))) }, [id])

  async function start() {
    await api(`/courses/${id}/start`, { method: 'POST', body: { goal, difficulty: level || settings?.difficulty || 'medium', focus } })
    localStorage.setItem('lastCourse', id)
    go(`/course/${id}`)
  }

  useEffect(() => {
    const f = (e) => {
      if (e.ctrlKey && e.key === 'Enter') start()
      if (e.key === 'Escape') go('/')
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  })

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '48px 24px' }}>
      <div role="dialog" aria-label="Start course" style={{ width: 420, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 28 }}>
        <div>
          <div className="sm" style={{ marginBottom: 6 }}>{course ? `${course.category} · ${DIFF[course.difficulty] || course.difficulty} · ${course.total} stages` : ' '}</div>
          <h1 style={{ margin: 0, fontSize: 32, fontWeight: 600, letterSpacing: -0.8 }}>{course?.name || id}</h1>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="sm">Goal</span>
          <Segs options={GOALS} value={goal} onPick={setGoal} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="sm">Difficulty <span style={{ opacity: 0.7 }}>· how much the AI helps</span></span>
          <Segs options={LEVELS} value={level || settings?.difficulty || 'medium'} onPick={setLevel} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label htmlFor="focus" className="sm">Focus <span style={{ opacity: 0.7 }}>· optional</span></label>
          <input id="focus" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. BPE merges"
            style={{ height: 40, padding: '0 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'transparent', color: 'var(--tx)', font: 'inherit', outline: 0 }} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 4 }}>
          <button onClick={start} title="Start (Ctrl+Enter)" className="btn-hi" style={{ flex: 1, height: 40, borderRadius: 10, fontSize: 14, justifyContent: 'center' }}>Start</button>
          <a href="#/" title="Back (Esc)" className="sm" style={{ padding: '0 8px' }}>Back</a>
        </div>
      </div>
    </div>
  )
}

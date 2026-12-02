async function check(r) {
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `${r.status} ${r.statusText}`)
  return r
}

export async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return (await check(r)).json()
}

// POST and yield decoded text chunks as they arrive.
export async function* stream(path, body = {}, signal) {
  const r = await check(await fetch('/api' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  }))
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    yield value
  }
}

// POST and yield one parsed object per line of an NDJSON stream.
export async function* ndjson(path, body, signal) {
  let buf = ''
  for await (const chunk of stream(path, body, signal)) {
    const lines = (buf + chunk).split('\n')
    buf = lines.pop()
    for (const ln of lines) if (ln) yield JSON.parse(ln)
  }
}

// UI language follows the "Language" setting (App calls setLang on every render).
let lang = 'en'
export const setLang = (l) => { lang = l === 'zh' ? 'zh' : 'en' }
export const t = (en, zh) => (lang === 'zh' ? zh : en)

export const go = (hash) => { location.hash = hash }

export const DIFF = { very_easy: 'Very easy', easy: 'Easy', medium: 'Medium', hard: 'Hard' }
export const pad = (n) => String(n).padStart(2, '0')

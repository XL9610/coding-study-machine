import { useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

function CopyPre({ node, children, ...rest }) {
  const ref = useRef()
  return (
    <div className="codebox">
      <button className="sm copy" title="Copy" onClick={() => navigator.clipboard.writeText(ref.current.innerText)}>Copy</button>
      <pre ref={ref} {...rest}>{children}</pre>
    </div>
  )
}

const link = ({ node, ...p }) => <a {...p} target="_blank" rel="noreferrer" />

export default function Markdown({ children, copy = false }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={copy ? { pre: CopyPre, a: link } : { a: link }}>
        {children}
      </ReactMarkdown>
    </div>
  )
}

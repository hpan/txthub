import { useState, useEffect, useCallback, useRef } from 'react'
import './App.css'

const PAGE_SIZE = 10
const MASONRY_PAGE_SIZE = 30
const VIEW_MODE_KEY = 'txthub_view_mode'
const VERSION = 'v1.0.9'
const PERF_HISTORY_KEY = 'txthub_perf_history'
const PERF_HISTORY_MAX = 20
let perfBucket = null


function formatTime(ts) {
  const d = new Date(ts * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatDateTime(ts) {
  const d = new Date(ts * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatShortTime(ts) {
  const d = new Date(ts * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function api(path, opts = {}) {
  const token = localStorage.getItem('token')
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  if (token) headers['Authorization'] = `Bearer ${token}`
  const start = performance.now()
  const res = await fetch(path, { ...opts, headers })
  if (perfBucket) perfBucket.push({
    path: path.split('?')[0],
    method: opts.method || 'GET',
    ms: performance.now() - start,
    serverMs: Number(res.headers.get('X-Server-Ms')) || 0,
    queries: Number(res.headers.get('X-Query-Count')) || 0,
  })
  return res
}

function loadPerfHistory() {
  try { return JSON.parse(localStorage.getItem(PERF_HISTORY_KEY) || '[]') } catch { return [] }
}

function AuthPage({ onLogin }) {
  const [mode, setMode] = useState('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      const res = await api(`/api/${mode}`, {
        method: 'POST',
        body: JSON.stringify({ username, password })
      })
      const data = await res.json()
      if (!res.ok) { setError(data.detail); return }
      localStorage.setItem('token', data.token)
      localStorage.setItem('username', data.username)
      onLogin(data.username)
    } catch { setError('网络错误') }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="bg-white p-6 sm:p-8 rounded-2xl shadow-lg border border-gray-100 w-full max-w-sm mx-4">
        <div className="flex items-center justify-center gap-2 mb-6">
          <h1 className="text-2xl font-bold tracking-tight">文枢</h1>
          <span className="text-xs bg-gray-200/70 text-gray-500 px-2 py-0.5 rounded-full font-medium">{VERSION}</span>
        </div>
        <div className="flex mb-6 border-b">
          <button onClick={() => { setMode('login'); setError('') }}
            className={`flex-1 pb-2 text-sm font-medium ${mode === 'login' ? 'border-b-2 border-blue-500 text-blue-600' : 'text-gray-400'}`}>登录</button>
          <button onClick={() => { setMode('register'); setError('') }}
            className={`flex-1 pb-2 text-sm font-medium ${mode === 'register' ? 'border-b-2 border-blue-500 text-blue-600' : 'text-gray-400'}`}>注册</button>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <input value={username} onChange={e => setUsername(e.target.value)} placeholder="用户名"
            className="w-full p-3 min-h-[44px] border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input value={password} onChange={e => setPassword(e.target.value)} type="password" placeholder="密码"
            className="w-full p-3 min-h-[44px] border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
          {error && <p className="text-red-500 text-sm">{error}</p>}
          <button type="submit"
            className="w-full py-3 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition">
            {mode === 'login' ? '登录' : '注册'}
          </button>
        </form>
      </div>
    </div>
  )
}

function Pagination({ page, totalPages, onPage }) {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 640)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const onChange = (e) => setNarrow(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  if (totalPages <= 1) return null
  const radius = narrow ? 1 : 2
  const minSpan = radius * 2 + 1
  const pages = []
  let start = Math.max(1, page - radius)
  let end = Math.min(totalPages, page + radius)
  if (end - start < minSpan) {
    if (start === 1) end = Math.min(totalPages, start + minSpan - 1)
    else start = Math.max(1, end - minSpan + 1)
  }
  for (let i = start; i <= end; i++) pages.push(i)
  const btn = (p, label, disabled = false) => (
    <button key={label} disabled={disabled || p === page} onClick={() => onPage(p)}
      className={`px-2.5 sm:px-3 py-2.5 sm:py-1.5 min-h-[44px] sm:min-h-0 text-sm rounded-lg border transition shadow-sm
        ${p === page ? 'bg-blue-500 text-white border-blue-500 shadow' : 'bg-white border-gray-200 hover:bg-gray-50'}
        ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}>{label}</button>
  )
  return (
    <div className="flex items-center gap-1 sm:gap-1.5 mt-5 sm:mt-6 justify-center flex-wrap">
      {btn(1, '首页', page === 1)}
      {btn(page - 1, '‹', page === 1)}
      {start > 1 && <span className="px-1 text-gray-400">…</span>}
      {pages.map(p => btn(p, p))}
      {end < totalPages && <span className="px-1 text-gray-400">…</span>}
      {btn(page + 1, '›', page === totalPages)}
      {btn(totalPages, '尾页', page === totalPages)}
    </div>
  )
}

function PerfPanel({ current, history, onClear }) {
  const [open, setOpen] = useState(true)
  const maxMs = Math.max(1, ...history.map(h => h.loadMs))
  return (
    <div className="mt-8 pt-4 border-t border-gray-200 text-xs text-gray-500">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 py-2 min-h-[44px] sm:min-h-0 text-gray-600 hover:text-gray-800 font-medium">
          <span>性能看板</span>
          <span className="text-gray-400">{open ? '▾' : '▸'}</span>
        </button>
        {current && (
          <div className="flex items-center gap-2 font-mono">
            <span>本次 <b className="text-gray-800">{Math.round(current.loadMs)}ms</b></span>
            <span>·</span>
            <span><b className="text-gray-800">{current.queries}</b> 次查询</span>
            <span>·</span>
            <span>服务端 <b className="text-gray-800">{Math.round(current.serverMs)}ms</b></span>
          </div>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-3">
          {current && current.entries.length > 0 && (
            <div className="space-y-1">
              <div className="text-gray-400">本次请求明细</div>
              {current.entries.map((e, i) => (
                <div key={i} className="flex items-center justify-between gap-2 font-mono">
                  <span className="text-gray-600 truncate">{e.method} {e.path}</span>
                  <span className="shrink-0">{Math.round(e.ms)}ms · 服务端 {Math.round(e.serverMs)}ms · {e.queries} 次查询</span>
                </div>
              ))}
            </div>
          )}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">最近加载记录（优化前后对比）</span>
              {history.length > 0 && (
                <button onClick={onClear} className="text-gray-400 hover:text-gray-600 py-2 -my-1 px-1">清空</button>
              )}
            </div>
            {history.length === 0 ? (
              <div className="py-2 text-gray-400">暂无记录</div>
            ) : (
              <div className="mt-1 space-y-1">
                {history.slice(-8).reverse().map((h, i) => (
                  <div key={h.at + '-' + i} title={`v${h.version} · 服务端 ${Math.round(h.serverMs)}ms`}
                    className="flex items-center gap-2 font-mono">
                    <span className="text-gray-400 w-12 shrink-0">{formatShortTime(h.at / 1000)}</span>
                    <div className="flex-1 bg-gray-200 rounded h-2 overflow-hidden">
                      <div className="bg-blue-400 h-2 rounded" style={{ width: `${Math.max(4, h.loadMs / maxMs * 100)}%` }} />
                    </div>
                    <span className="w-16 text-right shrink-0">{Math.round(h.loadMs)}ms</span>
                    <span className="w-14 text-right shrink-0">{h.queries} 查询</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const TAG_COLORS = {
  '网盘': { bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-700', active: 'bg-purple-500 text-white border border-purple-500' },
  '日记': { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', active: 'bg-amber-500 text-white border border-amber-500' },
  '代码': { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-700', active: 'bg-emerald-500 text-white border border-emerald-500' },
}
const DEFAULT_TAG_COLOR = { bg: 'bg-gray-50', border: 'border-gray-200', text: 'text-gray-600', active: 'bg-gray-500 text-white border border-gray-500' }

function LinkifyText({ text }) {
  const urlRegex = /(https?:\/\/[^\s]+)/g
  const parts = text.split(urlRegex)
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, i) =>
        urlRegex.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer"
            className="text-blue-600 hover:underline break-all decoration-blue-300 underline-offset-2">{part}</a>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </span>
  )
}

function MessageContent({ msg }) {
  const isCode = msg.tags && msg.tags.includes('代码')
  if (isCode) {
    return (
      <pre className="bg-gray-50 text-gray-700 rounded-lg p-3.5 overflow-x-auto text-[13px] font-mono leading-relaxed whitespace-pre-wrap break-all border border-gray-200/70">
        <code>{msg.content}</code>
      </pre>
    )
  }
  return <LinkifyText text={msg.content} />
}

function TagBadge({ name, small = false }) {
  const c = TAG_COLORS[name] || DEFAULT_TAG_COLOR
  return (
    <span className={`inline-block rounded-full border ${c.border} ${c.bg} ${c.text} ${small ? 'px-2 py-px text-xs' : 'px-3 py-1 text-sm'} font-medium leading-5`}>
      {name}
    </span>
  )
}

function MoreMenu({ onEdit, onDelete }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)}
        className="w-11 h-11 sm:w-7 sm:h-7 flex items-center justify-center text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition text-lg leading-none">
        ⋯
      </button>
      {open && (
        <div className="absolute right-0 top-11 sm:top-8 bg-white border rounded-lg shadow-lg py-1 z-10 min-w-[96px] sm:min-w-[80px]">
          <button onClick={() => { onEdit(); setOpen(false) }}
            className="w-full px-4 py-3 sm:py-2 text-sm text-gray-700 hover:bg-gray-50 text-left">
            编辑
          </button>
          <button onClick={() => { onDelete(); setOpen(false) }}
            className="w-full px-4 py-3 sm:py-2 text-sm text-red-500 hover:bg-red-50 text-left">
            删除
          </button>
        </div>
      )}
    </div>
  )
}

function MessageActions({ msg, copiedId, onCopy, onToggleProcess, onEdit, onDelete, className = '' }) {
  return (
    <div className={`flex items-center gap-1.5 shrink-0 ${className}`}>
      <button onClick={() => onCopy(msg.content, msg.id)} title="复制"
        className={`w-11 h-11 sm:w-7 sm:h-7 flex items-center justify-center rounded-full transition text-sm
          ${copiedId === msg.id ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-400 hover:bg-gray-200 hover:text-gray-600'}`}>
        {copiedId === msg.id ? '✓' : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="9" width="13" height="13" rx="2"/>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
        )}
      </button>
      <button onClick={() => onToggleProcess(msg.id)}
        title={msg.is_processed ? '已处理' : '标为已处理'}
        className={`w-11 h-11 sm:w-7 sm:h-7 flex items-center justify-center rounded-full transition text-sm
          ${msg.is_processed
            ? 'bg-green-100 text-green-600 hover:bg-green-200'
            : 'bg-gray-100 text-gray-400 hover:bg-gray-200 hover:text-gray-600'
          }`}>
        {msg.is_processed ? '✓' : '○'}
      </button>
      <MoreMenu onEdit={onEdit} onDelete={onDelete} />
    </div>
  )
}

function ViewSwitch({ mode, onChange }) {
  return (
    <div role="group" aria-label="展示形式" className="inline-flex items-center bg-gray-200/70 p-0.5 rounded-lg">
      {[['list', '列表'], ['masonry', '瀑布流']].map(([value, label]) => (
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => onChange(value)}
          className={`px-2.5 py-1.5 sm:py-1 min-h-[44px] sm:min-h-0 text-sm rounded-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500
            ${mode === value ? 'bg-white text-blue-600 shadow-sm font-medium' : 'text-gray-500 hover:text-gray-700'}`}>
          {label}
        </button>
      ))}
    </div>
  )
}

function MessageCard({ msg, editing, editContent, copiedId, compact, onEditContent, onSaveEdit, onCancelEdit, onCopy, onToggleProcess, onEdit, onDelete }) {
  return (
    <div className={`group p-4 rounded-xl border transition-shadow break-inside-avoid ${compact ? 'mb-3' : ''} shadow-sm hover:shadow-md
      ${msg.is_processed ? 'bg-gray-50/70 border-gray-200' : 'bg-white border-gray-200/80'}`}>
      {editing ? (
        <div className="flex gap-2 w-full">
          <textarea value={editContent} onChange={e => onEditContent(e.target.value)}
            className="flex-1 min-w-0 p-2 border border-gray-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 text-sm font-mono"
            rows={4} autoFocus
            onKeyDown={e => { if (e.key === 'Enter' && e.metaKey) { onSaveEdit(msg.id) }; if (e.key === 'Escape') onCancelEdit() }} />
          <div className="flex flex-col gap-1">
            <button onClick={() => onSaveEdit(msg.id)}
              className="px-3 py-2.5 sm:px-2.5 sm:py-1 min-h-[44px] sm:min-h-0 text-xs bg-blue-500 text-white rounded-md shadow-sm hover:bg-blue-600 transition">保存</button>
            <button onClick={onCancelEdit}
              className="px-3 py-2.5 sm:px-2.5 sm:py-1 min-h-[44px] sm:min-h-0 text-xs bg-gray-100 text-gray-600 rounded-md hover:bg-gray-200 transition">取消</button>
          </div>
        </div>
      ) : (
        <div className={msg.is_processed ? 'text-gray-500' : ''}>
          <MessageContent msg={msg} />
          {msg.is_edited && <span className="text-xs text-gray-400 ml-1">(已编辑)</span>}
        </div>
      )}
      <div className="mt-3 pt-2.5 border-t border-gray-100 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="text-xs text-gray-400 font-mono tabular-nums">#{msg.id}</span>
          {msg.tags.map(t => <TagBadge key={t} name={t} small />)}
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <span className="text-xs text-gray-400 tabular-nums" title={formatTime(msg.created_at)}>
            {formatDateTime(msg.created_at)}
          </span>
          {!editing && (
            <MessageActions
              msg={msg}
              copiedId={copiedId}
              onCopy={onCopy}
              onToggleProcess={onToggleProcess}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function App() {
  const [username, setUsername] = useState(() => localStorage.getItem('username'))
  const [messages, setMessages] = useState([])
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [input, setInput] = useState('')
  const [page, setPage] = useState(1)
  const [copiedId, setCopiedId] = useState(null)
  const [tags, setTags] = useState([])
  const [activeTag, setActiveTag] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editContent, setEditContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [loading, setLoading] = useState(true)
  const [perfCurrent, setPerfCurrent] = useState(null)
  const [perfHistory, setPerfHistory] = useState(loadPerfHistory)
  const [viewMode, setViewMode] = useState(() => localStorage.getItem(VIEW_MODE_KEY) === 'masonry' ? 'masonry' : 'list')
  const [loadingMore, setLoadingMore] = useState(false)
  const isMasonry = viewMode === 'masonry'
  const taRef = useRef(null)
  // 输入框自动长高：随内容增长（上限 140px），清空后收回单行
  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 140) + 'px'
  }, [input])

  const fetchMessages = useCallback(async (p = 1, append = false) => {
    const pageSize = isMasonry ? MASONRY_PAGE_SIZE : PAGE_SIZE
    let url = `/api/messages?page=${p}&page_size=${pageSize}`
    if (activeTag) url += `&tag=${encodeURIComponent(activeTag)}`
    const res = await api(url)
    if (res.status === 401) { localStorage.clear(); setUsername(null); return }
    const data = await res.json()
    setMessages(prev => append ? [...prev, ...data.items] : data.items)
    if (data.tags) setTags(data.tags)
    setTotal(data.total)
    setTotalPages(data.total_pages)
    setPage(p)
  }, [isMasonry, activeTag])

  const loadAll = useCallback(async (p = 1, append = false, silent = false) => {
    if (!silent) setLoading(true)
    perfBucket = append ? null : []
    const start = performance.now()
    try {
      await fetchMessages(p, append)
      if (!append) {
        const entries = perfBucket || []
        const summary = {
          at: Date.now(),
          loadMs: performance.now() - start,
          serverMs: entries.reduce((s, e) => s + e.serverMs, 0),
          queries: entries.reduce((s, e) => s + e.queries, 0),
          entries,
        }
        setPerfCurrent(summary)
        setPerfHistory(prev => {
          const next = [...prev, { at: summary.at, version: VERSION, loadMs: summary.loadMs, serverMs: summary.serverMs, queries: summary.queries }].slice(-PERF_HISTORY_MAX)
          localStorage.setItem(PERF_HISTORY_KEY, JSON.stringify(next))
          return next
        })
      }
    } finally {
      perfBucket = null
      if (!silent) setLoading(false)
    }
  }, [fetchMessages])

  useEffect(() => { if (username) loadAll() }, [username, loadAll])

  const switchView = (mode) => {
    if (mode === viewMode) return
    localStorage.setItem(VIEW_MODE_KEY, mode)
    setViewMode(mode)
    setPage(1)
  }

  const loadMore = async () => {
    if (loadingMore || messages.length >= total) return
    setLoadingMore(true)
    try { await loadAll(page + 1, true, true) }
    finally { setLoadingMore(false) }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!input.trim() || submitting) return
    setSubmitting(true)
    try {
      await api('/api/messages', { method: 'POST', body: JSON.stringify({ content: input }) })
      setInput('')
      if (activeTag) { setActiveTag(null); setPage(1) }
      else loadAll(1, false, true)
    } catch {
      // keep input so user can retry
    } finally {
      setSubmitting(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(e) }
  }

  const toggleProcess = async (id) => {
    await api(`/api/messages/${id}/process`, { method: 'PUT' })
    loadAll(1, false, true)
  }

  const deleteMessage = async (id) => {
    await api(`/api/messages/${id}`, { method: 'DELETE' })
    loadAll(1, false, true)
  }

  const startEdit = (msg) => {
    setEditingId(msg.id)
    setEditContent(msg.content)
  }

  const saveEdit = async (id) => {
    if (!editContent.trim()) return
    await api(`/api/messages/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ content: editContent })
    })
    setEditingId(null)
    setEditContent('')
    loadAll(1, false, true)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditContent('')
  }

  const copyToClipboard = (text, id) => {
    const ta = document.createElement('textarea')
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select(); document.execCommand('copy')
    document.body.removeChild(ta)
    setCopiedId(id); setTimeout(() => setCopiedId(null), 1500)
  }

  const logout = () => { localStorage.clear(); setUsername(null) }

  const clickTag = (name) => {
    setActiveTag(prev => prev === name ? null : name)
    setPage(1)
  }

  if (!username) return <AuthPage onLogin={setUsername} />

  const cardProps = (msg) => ({
    msg,
    editing: editingId === msg.id,
    editContent,
    copiedId,
    compact: isMasonry,
    onEditContent: setEditContent,
    onSaveEdit: saveEdit,
    onCancelEdit: cancelEdit,
    onCopy: copyToClipboard,
    onToggleProcess: toggleProcess,
    onEdit: () => startEdit(msg),
    onDelete: () => deleteMessage(msg.id),
  })

  return (
    <div className={`min-h-screen bg-gray-50 px-4 pt-3 pb-4 sm:px-6 sm:pt-4 sm:pb-6 ${isMasonry ? '' : 'sm:px-8'}`}>
      <div className={isMasonry ? 'w-full max-w-[1920px] mx-auto' : 'max-w-3xl mx-auto'}>
        {/* ── 输入区：独立圆角矩形（无外层卡片），与下方筛选/内容区语义分离 ── */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-4 mb-3">
          <form onSubmit={handleSubmit}
            className="w-full sm:w-auto sm:flex-1 flex items-center gap-2 sm:gap-2.5 bg-white border border-gray-200 rounded-2xl shadow-sm pl-3.5 pr-1.5 py-1.5 min-w-0 transition focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-400">
            <div className="flex flex-col justify-center leading-none shrink-0">
              <h1 className="text-sm sm:text-base font-bold tracking-tight">文枢</h1>
              <span className="text-[9px] sm:text-[10px] text-gray-400 font-medium mt-0.5">{VERSION}</span>
            </div>
            <div className="w-px self-stretch my-1 bg-gray-200 shrink-0" aria-hidden="true" />
            <textarea ref={taRef} value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown}
              disabled={submitting} rows={3}
              placeholder="输入消息…  Enter 发送 · Shift+Enter 换行"
              className={`flex-1 min-w-0 bg-transparent px-0 py-0 resize-none text-sm sm:text-[13px] leading-5 placeholder:text-gray-400 focus:outline-none overflow-y-auto ${submitting ? 'opacity-60' : ''}`} />
            <button type="submit" disabled={submitting}
              className={`shrink-0 self-stretch px-4 sm:px-5 min-h-[44px] sm:min-h-0 text-sm text-white bg-blue-500 rounded-xl shadow-sm transition
                ${submitting ? 'bg-blue-400 cursor-not-allowed' : 'hover:bg-blue-600 hover:shadow-md'}`}>
              {submitting ? '发布中' : '发布'}</button>
          </form>

          <div className="flex items-center gap-1 ml-auto shrink-0">
            <span className="text-xs text-gray-500">{username}</span>
            <button onClick={logout} title="退出登录" aria-label="退出登录"
              className="p-2 -m-1.5 sm:m-0 sm:p-1 flex items-center justify-center min-w-[44px] sm:min-w-0 min-h-[44px] sm:min-h-0 text-gray-400 hover:text-gray-600 transition">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" className="w-3.5 h-3.5" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M18 15l3-3m0 0l-3-3m3 3H9" />
              </svg>
            </button>
          </div>
        </div>

        {/* ── 内容区大卡片：标签筛选表头（归属内容）+ 卡片列表 ── */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden mb-2.5">
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-gray-100">
            <div className="flex flex-wrap items-center gap-x-1.5 sm:gap-x-2 gap-y-1">
              {tags.length > 0 && (
                <>
                  <span className="text-xs text-gray-400 mr-0.5">筛选：</span>
                  {tags.map(t => {
                    const c = TAG_COLORS[t.name] || DEFAULT_TAG_COLOR
                    const isActive = activeTag === t.name
                    return (
                      <button key={t.name} onClick={() => clickTag(t.name)}
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-2 sm:px-2.5 sm:py-0.5 min-h-[44px] sm:min-h-0 text-sm font-medium transition shadow-sm
                          ${isActive ? `${c.active} shadow` : `${c.border} ${c.bg} ${c.text} hover:opacity-80`}`}>
                        {t.name}
                        <span className={`text-xs ${isActive ? 'opacity-80' : 'opacity-50'}`}>{t.count}</span>
                      </button>
                    )
                  })}
                  {activeTag && (
                    <button onClick={() => { setActiveTag(null); setPage(1) }}
                      className="text-xs text-gray-400 hover:text-gray-600 ml-1 py-3 sm:py-1 -my-1 sm:-my-0.5 transition">清除筛选</button>
                  )}
                </>
              )}
              <div className="flex items-center justify-between sm:justify-end gap-3 grow sm:grow-0 sm:ml-auto">
                <div className="text-xs text-gray-400">
                  共 {total} 条{activeTag ? ` · 筛选：${activeTag}` : ''}
                  {isMasonry && messages.length > 0 && ` · 已显示 ${messages.length} 条`}
                </div>
                <ViewSwitch mode={viewMode} onChange={switchView} />
              </div>
            </div>
          </div>

          <div className="bg-gray-50 px-3 sm:px-4 py-3 sm:py-4">
            {loading ? (
              <div className="py-12 text-center text-sm text-gray-400">加载中…</div>
            ) : isMasonry ? (
              <div className="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 2xl:columns-5 [column-gap:0.75rem]">
                {messages.map(msg => <MessageCard key={msg.id} {...cardProps(msg)} />)}
              </div>
            ) : (
              <div className="space-y-3">
                {messages.map(msg => <MessageCard key={msg.id} {...cardProps(msg)} />)}
              </div>
            )}

            {isMasonry ? (
              messages.length < total && (
                <div className="mt-6 flex justify-center">
                  <button onClick={loadMore} disabled={loadingMore}
                    className="px-6 py-2.5 min-h-[44px] text-sm bg-white border rounded-lg hover:bg-gray-50 text-gray-600 disabled:opacity-50 transition">
                    {loadingMore ? '加载中…' : `加载更多（还有 ${total - messages.length} 条）`}
                  </button>
                </div>
              )
            ) : (
              <Pagination page={page} totalPages={totalPages} onPage={p => loadAll(p)} />
            )}
          </div>
        </div>

        <PerfPanel
          current={perfCurrent}
          history={perfHistory}
          onClear={() => { localStorage.removeItem(PERF_HISTORY_KEY); setPerfHistory([]) }}
        />
      </div>
    </div>
  )
}


export default App

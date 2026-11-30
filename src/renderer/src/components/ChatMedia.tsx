import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { SharedItems, SharedLink, UiChat, UiMessage } from '@shared/types'
import { loadOlder, toast, useStore, zap } from '../state'
import { duration } from '../format'
import { hostOf, linkMenu, prettyUrl, useLinkMeta } from './Links'
import { grabPoster, grabbedPoster, posterUrl } from '../posters'
import { saveMediaMany, saveMediaOne } from '../tools'
import { Back, Check, Chevron, Copy, Doc, DownloadIcon, FolderIcon, LinkIcon, PhotoIcon, Play, Search, X } from './icons'

type Tab = 'media' | 'links' | 'docs'
type MediaFilter = 'all' | 'inPhotos' | 'photos' | 'videos'

const mediaUrl = (m: UiMessage) => `zap://media/${encodeURIComponent(m.chatId)}/${encodeURIComponent(m.id)}`
const monthFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })

function fmtBytes(n?: number) {
  if (!n || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
  return `${(n / 1024 ** 3).toFixed(2).replace('.', ',')} GB`
}

function groupByMonth<T extends { ts: number }>(items: T[]): { key: string; label: string; items: T[] }[] {
  const out: { key: string; label: string; items: T[] }[] = []
  let cur: { key: string; label: string; items: T[] } | null = null
  for (const it of items) {
    const d = new Date(it.ts || 0)
    const key = `${d.getFullYear()}-${d.getMonth()}`
    if (!cur || cur.key !== key) {
      const raw = it.ts ? monthFmt.format(d) : 'Sem data'
      cur = { key, label: raw ? raw[0].toUpperCase() + raw.slice(1) : raw, items: [] }
      out.push(cur)
    }
    cur.items.push(it)
  }
  return out
}

const tileIO =
  typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue
            const el = e.target as HTMLElement
            tileIO!.unobserve(el)
            if (el.dataset.chat && el.dataset.msg) zap.prefetch(el.dataset.chat, el.dataset.msg)
          }
        },
        { rootMargin: '400px 0px' }
      )
    : null

const MediaTile = memo(function MediaTile({
  m,
  selecting,
  selected,
  onOpen,
  onToggle
}: {
  m: UiMessage
  selecting: boolean
  selected: boolean
  onOpen: (m: UiMessage) => void
  onToggle: (m: UiMessage, shift: boolean) => void
}) {
  const isVideo = m.kind === 'video'
  const tg = m.chatId.startsWith('tg:')
  const [src, setSrc] = useState<string | null>(() => (isVideo ? (m.poster || tg ? posterUrl(m) : (grabbedPoster(m) ?? null)) : mediaUrl(m)))
  const [ok, setOk] = useState(false)
  const [saved, setSaved] = useState(false)
  const grabbed = useRef(false)
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(savedTimer.current), [])

  const ref = useCallback(
    (el: HTMLButtonElement | null) => {
      if (!el || !m.hasMedia) return
      if (!isVideo && tileIO) {
        el.dataset.chat = m.chatId
        el.dataset.msg = m.id
        tileIO.observe(el)
        return () => tileIO.unobserve(el)
      }
      if (isVideo && !src && !grabbed.current && typeof IntersectionObserver !== 'undefined' && (m.size ?? 0) <= 40 * 1024 * 1024) {
        const io = new IntersectionObserver(
          (es) => {
            if (!es.some((e) => e.isIntersecting)) return
            io.disconnect()
            grabbed.current = true
            void grabPoster(m).then((u) => u && setSrc(u))
          },
          { rootMargin: '250px 0px' }
        )
        io.observe(el)
        return () => io.disconnect()
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [m.chatId, m.id, isVideo, src]
  )

  const quickSave = async (ask: boolean) => {
    const did = await saveMediaOne(m, ask)
    if (did) {
      setSaved(true)
      clearTimeout(savedTimer.current)
      savedTimer.current = setTimeout(() => setSaved(false), 1600)
    }
  }

  return (
    <button
      ref={ref}
      type="button"
      className={'media-tile' + (selected ? ' selected' : '') + (selecting ? ' selecting' : '')}
      style={{ backgroundImage: m.thumb ? `url(${m.thumb})` : undefined }}
      title={[m.fromMe ? 'Você' : m.senderName, m.ts ? dateFmt.format(m.ts) : '', m.text].filter(Boolean).join(' · ')}
      onPointerEnter={() => isVideo && m.hasMedia && zap.prefetch(m.chatId, m.id, true)}
      onClick={(e) => {
        if (selecting || e.shiftKey || e.ctrlKey || e.metaKey) onToggle(m, e.shiftKey)
        else onOpen(m)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        void quickSave(true)
      }}
    >
      {src && (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={ok ? 'in' : ''}
          onLoad={() => setOk(true)}
          onError={() => {
            if (isVideo) {
              setSrc(null)
              setOk(false)
              if (!grabbed.current && (m.size ?? 0) <= 40 * 1024 * 1024) {
                grabbed.current = true
                void grabPoster(m).then((u) => u && setSrc(u))
              }
            }
          }}
        />
      )}
      <span
        role="checkbox"
        aria-checked={selected}
        className={'tile-check' + (selected ? ' on' : '')}
        title="Selecionar pra baixar em lote (Shift+clique seleciona intervalo)"
        onClick={(e) => {
          e.stopPropagation()
          onToggle(m, e.shiftKey)
        }}
      >
        {selected && <Check size={11} strokeWidth={2.6} />}
      </span>
      {!selecting && (
        <span
          role="button"
          tabIndex={-1}
          className={'tile-dl' + (saved ? ' done' : '')}
          title="Baixar · botão direito: Salvar como…"
          onClick={(e) => {
            e.stopPropagation()
            void quickSave(false)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void quickSave(true)
          }}
        >
          {saved ? <Check size={12} strokeWidth={2.5} /> : <DownloadIcon size={12} />}
        </span>
      )}
      {isVideo && (
        <span className="tile-video-badge">
          <Play size={11} />
          {m.seconds ? <span>{duration(m.seconds)}</span> : null}
        </span>
      )}
    </button>
  )
})

const LinkRow = memo(function LinkRow({ item }: { item: SharedLink }) {
  const fetched = useLinkMeta(item.title && item.thumb ? undefined : item.url)
  const title = item.title ?? fetched?.title
  const thumb = item.thumb ?? fetched?.thumb
  const host = fetched?.site || hostOf(item.url)
  return (
    <div className="shared-link-row" onContextMenu={(e) => linkMenu(e, item.url)}>
      <a className="shared-link-main" href={item.url} target="_blank" rel="noreferrer" title={item.url}>
        <span className={'shared-link-thumb' + (thumb ? ' img' : '')}>
          {thumb ? <img src={thumb} alt="" loading="lazy" draggable={false} /> : <LinkIcon size={16} />}
        </span>
        <span className="shared-link-body">
          <b className="shared-link-title">{title || prettyUrl(item.url)}</b>
          <span className="shared-link-url">{title ? prettyUrl(item.url) : host}</span>
          <span className="shared-link-meta">
            {item.senderName ? item.senderName + ' · ' : ''}
            {item.ts ? dateFmt.format(item.ts) : ''}
          </span>
        </span>
      </a>
      <button
        type="button"
        className="icon-btn sm shared-link-copy"
        title="Copiar link"
        onClick={() => void navigator.clipboard.writeText(item.url).then(() => toast('Link copiado'))}
      >
        <Copy size={14} />
      </button>
    </div>
  )
})

async function copyImg(m: UiMessage) {
  try {
    const blob = await (await fetch(mediaUrl(m))).blob()
    const png = await createImageBitmap(blob).then((bmp) => {
      const c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      c.getContext('2d')!.drawImage(bmp, 0, 0)
      return new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'))
    })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    toast('Imagem copiada')
  } catch {
    toast('Não consegui copiar a imagem')
  }
}

export function GalleryLightbox({ list, index, onChange, onClose }: { list: UiMessage[]; index: number; onChange: (i: number) => void; onClose: () => void }) {
  const m = list[index]
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S') && m) {
        e.preventDefault()
        e.stopPropagation()
        void saveMediaOne(m, e.shiftKey)
      } else if (e.key === 'ArrowLeft' && index > 0) {
        e.preventDefault()
        onChange(index - 1)
      } else if (e.key === 'ArrowRight' && index < list.length - 1) {
        e.preventDefault()
        onChange(index + 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [index, list.length, m, onChange, onClose])

  if (!m) return null
  const who = m.fromMe ? 'Você' : m.senderName || ''

  return (
    <motion.div className="lightbox gallery-box" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <div className="gallery-top" onClick={(e) => e.stopPropagation()}>
        <div className="gallery-info">
          <b>{who || 'Mídia'}</b>
          <span>
            {m.ts ? dateFmt.format(m.ts) : ''}
            {list.length > 1 ? ` · ${index + 1} de ${list.length}` : ''}
          </span>
        </div>
        <div className="gallery-actions">
          {m.kind === 'image' && (
            <button type="button" className="icon-btn" title="Copiar imagem" onClick={() => void copyImg(m)}>
              <Copy size={16} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title="Baixar em Downloads\Zapdesk (Ctrl+S)"
            onClick={() => void saveMediaOne(m, false)}
          >
            <DownloadIcon size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Salvar como… (Ctrl+Shift+S)"
            onClick={() => void saveMediaOne(m, true)}
          >
            <FolderIcon size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Abrir externo"
            onClick={() => void zap.openMedia(m.chatId, m.id).catch(() => toast('Não consegui abrir a mídia'))}
          >
            <Doc size={15} />
          </button>
          <button type="button" className="icon-btn" title="Fechar (Esc)" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
      </div>

      {index > 0 && (
        <button
          type="button"
          className="gallery-nav prev"
          title="Anterior (←)"
          onClick={(e) => {
            e.stopPropagation()
            onChange(index - 1)
          }}
        >
          <Back size={22} />
        </button>
      )}
      {index < list.length - 1 && (
        <button
          type="button"
          className="gallery-nav next"
          title="Próxima (→)"
          onClick={(e) => {
            e.stopPropagation()
            onChange(index + 1)
          }}
        >
          <Chevron size={22} />
        </button>
      )}

      <div className="gallery-stage" onClick={(e) => e.stopPropagation()}>
        {m.kind === 'video' ? (
          <video key={m.id} src={mediaUrl(m)} controls autoPlay playsInline loop={m.ptt} className="gallery-media" />
        ) : (
          <motion.img
            key={m.id}
            src={mediaUrl(m)}
            alt=""
            className="gallery-media"
            initial={{ opacity: 0.5, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.16 }}
          />
        )}
      </div>

      {m.text && (
        <div className="gallery-caption" onClick={(e) => e.stopPropagation()}>
          {m.text}
        </div>
      )}
    </motion.div>
  )
}

export function ChatMedia({ chat, onClose }: { chat: UiChat; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('media')
  const [filter, setFilter] = useState<MediaFilter>('all')
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const lastPickedRef = useRef<string | null>(null)
  const [data, setData] = useState<SharedItems | null>(null)
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(90)
  const [viewer, setViewer] = useState<number | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const thread = useStore((s) => s.threads[chat.id])
  const batchBusy = useStore((s) => (s.batchSave?.chatId === chat.id ? s.batchSave : undefined))
  const msgCount = thread?.list.length ?? 0

  const reload = useCallback(() => {
    void zap
      .shared(chat.id)
      .then((res) => setData(res))
      .catch(() => setData({ media: [], docs: [], links: [], totalMsgs: 0 }))
  }, [chat.id])

  useEffect(() => {
    setData(null)
    setQ('')
    setFilter('all')
    setSelecting(false)
    setSelected(new Set())
    lastPickedRef.current = null
    setLimit(90)
    setViewer(null)
    reload()
  }, [chat.id, reload])

  // live updates when new messages or older history arrive while the drawer is open
  useEffect(() => {
    if (msgCount > 0) reload()
  }, [msgCount, reload])

  // Escape leaves selection mode first, then closes the drawer (when the gallery lightbox isn't open)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && viewer === null && !document.querySelector('.menu, .dialog, .scrim')) {
        e.preventDefault()
        if (selecting) {
          setSelecting(false)
          setSelected(new Set())
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewer, selecting, onClose])

  const term = q.trim().toLowerCase()
  const filteredMedia = useMemo(() => {
    let list = data?.media ?? []
    if (filter === 'inPhotos') list = list.filter((m) => !m.fromMe && m.kind === 'image')
    else if (filter === 'photos') list = list.filter((m) => m.kind === 'image')
    else if (filter === 'videos') list = list.filter((m) => m.kind === 'video')
    if (!term) return list
    return list.filter((m) => (m.text ?? '').toLowerCase().includes(term) || (m.senderName ?? '').toLowerCase().includes(term))
  }, [data?.media, filter, term])

  const toggleItem = useCallback(
    (m: UiMessage, shift: boolean) => {
      setSelecting(true)
      setSelected((prev) => {
        const next = new Set(prev)
        const targetOn = !next.has(m.id)
        if (shift && lastPickedRef.current) {
          const a = filteredMedia.findIndex((x) => x.id === lastPickedRef.current)
          const b = filteredMedia.findIndex((x) => x.id === m.id)
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a]
            for (let i = lo; i <= hi; i++) {
              if (targetOn) next.add(filteredMedia[i].id)
              else next.delete(filteredMedia[i].id)
            }
            lastPickedRef.current = m.id
            return next
          }
        }
        if (targetOn) next.add(m.id)
        else next.delete(m.id)
        lastPickedRef.current = m.id
        return next
      })
    },
    [filteredMedia]
  )

  const toggleGroup = useCallback((items: UiMessage[]) => {
    setSelecting(true)
    setSelected((prev) => {
      const next = new Set(prev)
      const allIn = items.every((x) => next.has(x.id))
      for (const x of items) {
        if (allIn) next.delete(x.id)
        else next.add(x.id)
      }
      return next
    })
  }, [])

  const downloadItems = async (list: UiMessage[], askFolder: boolean) => {
    if (!list.length || batchBusy) return
    const ok = await saveMediaMany(
      chat.id,
      list.map((m) => ({ id: m.id, ts: m.ts })),
      askFolder
    )
    if (ok && selecting) {
      setSelecting(false)
      setSelected(new Set())
    }
  }

  const filteredLinks = useMemo(() => {
    const list = data?.links ?? []
    if (!term) return list
    return list.filter(
      (l) =>
        l.url.toLowerCase().includes(term) ||
        (l.title ?? '').toLowerCase().includes(term) ||
        (l.text ?? '').toLowerCase().includes(term) ||
        (l.senderName ?? '').toLowerCase().includes(term)
    )
  }, [data?.links, term])

  const filteredDocs = useMemo(() => {
    const list = data?.docs ?? []
    if (!term) return list
    return list.filter(
      (d) => (d.fileName ?? '').toLowerCase().includes(term) || (d.text ?? '').toLowerCase().includes(term) || (d.senderName ?? '').toLowerCase().includes(term)
    )
  }, [data?.docs, term])

  const activeList = tab === 'media' ? filteredMedia : tab === 'links' ? filteredLinks : filteredDocs
  const mediaGroups = useMemo(() => groupByMonth(filteredMedia.slice(0, limit)), [filteredMedia, limit])
  const linkGroups = useMemo(() => groupByMonth(filteredLinks.slice(0, limit)), [filteredLinks, limit])
  const docGroups = useMemo(() => groupByMonth(filteredDocs.slice(0, limit)), [filteredDocs, limit])

  const fetchHistory = async () => {
    if (loadingMore) return
    setLoadingMore(true)
    try {
      await loadOlder(chat.id)
      // give WhatsApp/Telegram a moment to deliver history-sync messages into the store
      setTimeout(() => {
        reload()
        setLoadingMore(false)
      }, 900)
    } catch {
      setLoadingMore(false)
    }
  }

  return (
    <>
      <motion.aside
        className="media-drawer"
        initial={{ x: 32, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 32, opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <div className="media-drawer-head">
          <div className="media-drawer-title">
            <b>Mídias, links e docs</b>
            <span>{chat.name}</span>
          </div>
          <button type="button" className="icon-btn sm" title="Fechar (Esc)" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="media-tabs">
          {(
            [
              ['media', 'Mídias', data?.media.length ?? 0],
              ['links', 'Links', data?.links.length ?? 0],
              ['docs', 'Arquivos', data?.docs.length ?? 0]
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              className={'media-tab' + (tab === id ? ' on' : '')}
              onClick={() => {
                setTab(id)
                setLimit(90)
              }}
            >
              {tab === id && <motion.span layoutId="media-tab-pill" className="media-tab-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
              <span className="media-tab-label">
                {label}
                {data && <i className="media-tab-count">{count}</i>}
              </span>
            </button>
          ))}
        </div>

        {((tab === 'links' && (data?.links.length ?? 0) > 4) || (tab === 'docs' && (data?.docs.length ?? 0) > 4) || (tab === 'media' && (data?.media.length ?? 0) > 12)) && (
          <div className="media-search">
            <Search size={14} />
            <input
              value={q}
              placeholder={tab === 'links' ? 'Filtrar links ou remetente…' : tab === 'docs' ? 'Filtrar arquivos…' : 'Filtrar por legenda ou quem mandou…'}
              onChange={(e) => setQ(e.target.value)}
            />
            {q && (
              <button type="button" className="icon-btn sm" onClick={() => setQ('')}>
                <X size={12} />
              </button>
            )}
          </div>
        )}

        {tab === 'media' && (data?.media.length ?? 0) > 0 && (
          <div className="media-toolbar">
            <div className="media-filters">
              {(
                [
                  ['all', 'Todas'],
                  ['inPhotos', 'Fotos recebidas'],
                  ['photos', 'Só fotos'],
                  ['videos', 'Vídeos']
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={'media-chip' + (filter === id ? ' on' : '')}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {filteredMedia.length > 0 && (
              <div className="media-batch-row">
                <button
                  type="button"
                  className={'media-chip act' + (selecting ? ' on' : '')}
                  onClick={() => {
                    if (selecting) {
                      setSelecting(false)
                      setSelected(new Set())
                    } else {
                      setSelecting(true)
                    }
                  }}
                >
                  {selecting ? 'Cancelar seleção' : 'Selecionar'}
                </button>
                {selecting ? (
                  <button
                    type="button"
                    className="media-chip act"
                    onClick={() => {
                      const allSelected = filteredMedia.every((m) => selected.has(m.id))
                      setSelected(allSelected ? new Set() : new Set(filteredMedia.map((m) => m.id)))
                    }}
                  >
                    {filteredMedia.every((m) => selected.has(m.id)) ? 'Desmarcar todas' : `Marcar todas (${filteredMedia.length})`}
                  </button>
                ) : (
                  <div className="media-dl-all">
                    <button
                      type="button"
                      className="media-chip primary"
                      disabled={!!batchBusy}
                      title="Baixar todas as mídias filtradas em Downloads\Zapdesk"
                      onClick={() => void downloadItems(filteredMedia, false)}
                    >
                      <DownloadIcon size={12} />
                      <span>{batchBusy ? `Baixando ${batchBusy.done}/${batchBusy.total}…` : `Baixar (${filteredMedia.length})`}</span>
                    </button>
                    <button
                      type="button"
                      className="media-chip act icon-only"
                      disabled={!!batchBusy}
                      title="Escolher pasta pra salvar todas…"
                      onClick={() => void downloadItems(filteredMedia, true)}
                    >
                      <FolderIcon size={13} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="media-drawer-body">
          {!data ? (
            <div className="media-empty">
              <span className="media-spin" />
            </div>
          ) : tab === 'media' ? (
            filteredMedia.length ? (
              mediaGroups.map((g) => {
                const allGroupSelected = g.items.length > 0 && g.items.every((x) => selected.has(x.id))
                return (
                  <div key={g.key} className="media-group">
                    <div className="media-group-head">
                      <span>{g.label}</span>
                      <button type="button" className="media-group-sel" onClick={() => toggleGroup(g.items)}>
                        {allGroupSelected ? 'Desmarcar' : `Selecionar (${g.items.length})`}
                      </button>
                    </div>
                    <div className="media-grid">
                      {g.items.map((m) => (
                        <MediaTile
                          key={m.id}
                          m={m}
                          selecting={selecting}
                          selected={selected.has(m.id)}
                          onToggle={toggleItem}
                          onOpen={(picked) => {
                            const idx = filteredMedia.findIndex((x) => x.id === picked.id)
                            if (idx >= 0) setViewer(idx)
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )
              })
            ) : (
              <div className="media-empty">
                <PhotoIcon size={28} />
                <span>{term ? 'Nenhuma mídia encontrada pra essa busca' : 'Nenhuma foto ou vídeo guardado nessa conversa ainda'}</span>
              </div>
            )
          ) : tab === 'links' ? (
            filteredLinks.length ? (
              linkGroups.map((g) => (
                <div key={g.key} className="media-group">
                  <div className="media-group-head">{g.label}</div>
                  <div className="shared-list">
                    {g.items.map((l) => (
                      <LinkRow key={l.id} item={l} />
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <div className="media-empty">
                <LinkIcon size={26} />
                <span>{term ? 'Nenhum link encontrado pra essa busca' : 'Nenhum link guardado nessa conversa ainda'}</span>
              </div>
            )
          ) : filteredDocs.length ? (
            docGroups.map((g) => (
              <div key={g.key} className="media-group">
                <div className="media-group-head">{g.label}</div>
                <div className="shared-list">
                  {g.items.map((d) => {
                    const ext = (d.fileName?.split('.').pop() ?? '').toUpperCase().slice(0, 5)
                    const sz = fmtBytes(d.size)
                    return (
                      <div key={d.id} className="shared-doc-wrap">
                        <button
                          type="button"
                          className="shared-doc-row"
                          onClick={() => void zap.openMedia(d.chatId, d.id).catch(() => toast('Não consegui baixar o arquivo'))}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            void saveMediaOne(d, true)
                          }}
                        >
                          <span className="shared-doc-ic">
                            <Doc size={18} />
                            {ext && <i>{ext}</i>}
                          </span>
                          <span className="shared-doc-body">
                            <b>{d.fileName || 'Documento'}</b>
                            <span>
                              {[sz, d.fromMe ? 'Você' : d.senderName, d.ts ? dateFmt.format(d.ts) : ''].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn sm shared-doc-dl"
                          title="Salvar arquivo · botão direito: Salvar como…"
                          onClick={() => void saveMediaOne(d, false)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            void saveMediaOne(d, true)
                          }}
                        >
                          <DownloadIcon size={14} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          ) : (
            <div className="media-empty">
              <Doc size={26} />
              <span>{term ? 'Nenhum arquivo encontrado pra essa busca' : 'Nenhum arquivo guardado nessa conversa ainda'}</span>
            </div>
          )}

          {data && activeList.length > limit && (
            <button type="button" className="btn ghost media-more-btn" onClick={() => setLimit((n) => n + 90)}>
              Mostrar mais ({activeList.length - limit} restantes)
            </button>
          )}

          {data && thread?.hasMore && (
            <button type="button" className="btn ghost media-more-btn" disabled={loadingMore} onClick={() => void fetchHistory()}>
              {loadingMore ? 'Buscando mensagens mais antigas…' : 'Buscar mais antigas do histórico'}
            </button>
          )}
        </div>

        {tab === 'media' && ((selecting && selected.size > 0) || batchBusy) && (
          <div className="media-sel-foot">
            {batchBusy ? (
              <div className="media-sel-prog">
                <div className="media-sel-prog-top">
                  <b>Baixando mídias…</b>
                  <span>
                    {batchBusy.done} de {batchBusy.total}
                  </span>
                </div>
                <div className="media-sel-prog-bar">
                  <i style={{ width: `${Math.round((batchBusy.done / Math.max(1, batchBusy.total)) * 100)}%` }} />
                </div>
              </div>
            ) : (
              <>
                <span className="media-sel-count">
                  <b>{selected.size}</b> selecionada{selected.size > 1 ? 's' : ''}
                </span>
                <div className="media-sel-actions">
                  <button
                    type="button"
                    className="btn primary sm"
                    onClick={() => {
                      const picked = (data?.media ?? []).filter((m) => selected.has(m.id))
                      void downloadItems(picked, false)
                    }}
                  >
                    <DownloadIcon size={14} />
                    <span>Baixar</span>
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    title="Escolher pasta onde salvar…"
                    onClick={() => {
                      const picked = (data?.media ?? []).filter((m) => selected.has(m.id))
                      void downloadItems(picked, true)
                    }}
                  >
                    <FolderIcon size={14} />
                    <span>Pasta…</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </motion.aside>

      <AnimatePresence>
        {viewer !== null && <GalleryLightbox list={filteredMedia} index={viewer} onChange={setViewer} onClose={() => setViewer(null)} />}
      </AnimatePresence>
    </>
  )
}

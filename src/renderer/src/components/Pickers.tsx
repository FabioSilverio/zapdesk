import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { getState, setState, toast, useStore, zap } from '../state'
import { showMenu } from './overlays'
import { Plus, Refresh, StickerIcon, Star, X } from './icons'
import { openStickerMaker } from './StickerMaker'

type Seen = Awaited<ReturnType<typeof zap.seenStickers>>[number]

let handler: ((emoji: string) => void) | null = null
let cached: { el: HTMLElement; key: string } | null = null

// emoji-mart + its data (~1 MB of JS) load on their own, after boot: opening the app doesn't wait for them
let lib: Promise<{ data: unknown; i18n: unknown; Picker: new (o: object) => unknown }> | null = null
const loadLib = () =>
  (lib ??= Promise.all([import('@emoji-mart/data'), import('@emoji-mart/data/i18n/pt.json'), import('emoji-mart')]).then(([d, t, m]) => ({
    data: d.default,
    i18n: t.default,
    Picker: m.Picker as unknown as new (o: object) => unknown
  })))

async function pickerEl(scheme: string, accent: string) {
  const key = scheme + accent
  if (cached?.key === key) return cached.el
  const { data, i18n, Picker } = await loadLib()
  if (cached?.key === key) return cached.el
  const el = new Picker({
    data,
    i18n,
    locale: 'pt',
    theme: scheme,
    set: 'native',
    previewPosition: 'none',
    skinTonePosition: 'search',
    navPosition: 'top',
    perLine: 8,
    emojiSize: 22,
    emojiButtonSize: 34,
    maxFrequentRows: 2,
    onEmojiSelect: (e: { native: string }) => handler?.(e.native)
  }) as unknown as HTMLElement
  const hex = accent.trim().replace('#', '')
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    const n = parseInt(hex, 16)
    el.style.setProperty('--rgb-accent', `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`)
  }
  cached = { el, key }
  return el
}

/** warm up the picker once the PC is idle after boot, so the first open is instant without slowing startup */
export function preloadEmoji() {
  const go = () => {
    const s = document.documentElement.dataset.scheme ?? 'dark'
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent')
    void pickerEl(s, accent).catch(() => {})
  }
  setTimeout(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(go, { timeout: 15000 }) : go()), 5000)
}

const pop = {
  initial: { opacity: 0, y: 8, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.1 } },
  transition: { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] as const }
}

export function EmojiPopover({ onPick, onClose, style }: { onPick: (e: string) => void; onClose: () => void; style?: React.CSSProperties }) {
  const host = useRef<HTMLDivElement>(null)
  const theme = useStore((s) => s.settings?.appearance.theme)
  useEffect(() => {
    handler = onPick
    const scheme = document.documentElement.dataset.scheme ?? 'dark'
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent')
    let el: HTMLElement | null = null
    let gone = false
    void pickerEl(scheme, accent).then((e) => {
      if (gone) return
      el = e
      host.current?.appendChild(e)
      requestAnimationFrame(() => (e.shadowRoot?.querySelector('input') as HTMLInputElement | null)?.focus())
    })
    return () => {
      gone = true
      handler = null
      el?.remove()
    }
  }, [onPick, theme])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return <motion.div {...pop} className="popover emoji-pop" style={style} ref={host} onMouseDown={(e) => e.stopPropagation()} />
}

/** Telegram: fetches which reactions this chat accepts (main caches it for 10 minutes) */
export function loadReactions(chatId: string) {
  if ((getState().accounts.find((a) => a.active)?.kind ?? 'wa') !== 'tg') return
  void zap
    .reactionsFor(chatId)
    .then((list) => setState((s) => ({ reactionSets: { ...s.reactionSets, [chatId]: list } })))
    .catch(() => {})
}

/** Telegram's "+" on a message: only what this chat accepts (the full emoji picker offered ones Telegram refuses) */
export function ReactionGrid({ chatId, onPick, onClose, style }: { chatId: string; onPick: (e: string) => void; onClose: () => void; style?: React.CSSProperties }) {
  const list = useStore((s) => s.reactionSets[chatId])
  useEffect(() => loadReactions(chatId), [chatId])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <motion.div {...pop} className="popover react-grid" style={style} onMouseDown={(e) => e.stopPropagation()}>
      {list === undefined ? (
        <div className="react-grid-note">Carregando reações…</div>
      ) : list?.length === 0 ? (
        <div className="react-grid-note">Essa conversa não aceita reações</div>
      ) : (
        (list ?? []).map((e) => (
          <button key={e} onClick={() => onPick(e)}>
            {e}
          </button>
        ))
      )}
    </motion.div>
  )
}

export function StickerPopover({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const stickers = useStore((s) => s.stickers)
  const conn = useStore((s) => s.conn)
  const tools = useStore((s) => s.settings?.stickerTools !== false && (s.accounts.find((a) => a.active)?.kind ?? 'wa') === 'wa')
  const [busy, setBusy] = useState(false)
  const [seen, setSeen] = useState<Seen[]>([])
  useEffect(() => {
    if (!tools) return
    zap
      .seenStickers()
      .then(setSeen)
      .catch(() => {})
  }, [tools, stickers.length])
  const sendSeen = (s: Seen) => {
    onClose()
    zap.sendStickerFrom(chatId, s.chatId, s.msgId).catch((e) => toast(e?.message ?? 'Não enviou'))
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const resync = async () => {
    setBusy(true)
    try {
      await zap.resyncStickers()
      toast('Figurinhas sincronizadas com a conta')
    } catch (e: any) {
      toast(e?.message ?? 'Falhou ao sincronizar')
    }
    setBusy(false)
  }
  return (
    <motion.div {...pop} className="popover sticker-pop" onMouseDown={(e) => e.stopPropagation()}>
      <div className="pop-head">
        <StickerIcon size={15} />
        <span>Figurinhas</span>
        {tools && (
          <button
            className="icon-btn sm"
            title="Criar figurinha de foto, GIF ou vídeo"
            onClick={() => {
              onClose()
              openStickerMaker(chatId)
            }}
          >
            <Plus size={15} />
          </button>
        )}
        <button className={'icon-btn sm' + (busy ? ' spin' : '')} title="Reimportar da conta" disabled={busy || conn !== 'open'} onClick={() => void resync()}>
          <Refresh size={15} />
        </button>
        <button className="icon-btn sm" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="sticker-scroll">
      {stickers.length > 0 && tools && <div className="sticker-sec">Favoritas e criadas aqui</div>}
      {stickers.length ? (
        <div className="sticker-grid">
          {stickers.map((s) => (
            <button
              key={s.id}
              className="sticker-cell"
              disabled={!s.ready}
              title={s.source === 'account' ? 'Da sua conta' : s.source === 'made' ? 'Criada aqui' : 'Favoritada aqui'}
              onClick={() => {
                onClose()
                zap.sendSticker(chatId, s.id).catch((e) => toast(e?.message ?? 'Não enviou'))
              }}
              onContextMenu={(e) => showMenu(e, [{ label: 'Remover dos favoritos', danger: true, onClick: () => void zap.removeSticker(s.id) }])}
            >
              {s.ready ? <img src={`zap://sticker/${s.id}`} alt="" loading="lazy" draggable={false} /> : <span className="sticker-wait" />}
            </button>
          ))}
        </div>
      ) : (
        <div className="pop-empty">
          Nenhuma favorita ainda.
          <br />
          Botão direito numa figurinha recebida → <b>Favoritar</b>
          {tools ? (
            <>
              , ou <b>+</b> pra criar uma.
            </>
          ) : (
            '.'
          )}
        </div>
      )}
      {tools && seen.length > 0 && (
        <>
          <div className="sticker-sec">Usadas nas conversas</div>
          <div className="sticker-grid">
            {seen.map((s) => (
              <button
                key={s.id}
                className="sticker-cell"
                title={s.mine ? 'Você já mandou esta' : 'Recebida numa conversa'}
                onClick={() => sendSeen(s)}
                onContextMenu={(e) =>
                  showMenu(e, [
                    { label: 'Enviar', onClick: () => sendSeen(s) },
                    {
                      label: 'Favoritar',
                      icon: <Star size={15} />,
                      onClick: () =>
                        void zap
                          .favSticker(s.chatId, s.msgId, true)
                          .then(() => toast('Figurinha favoritada ⭐'))
                          .catch((err) => toast(err?.message ?? 'Não favoritou'))
                    }
                  ])
                }
              >
                <img src={`zap://media/${encodeURIComponent(s.chatId)}/${encodeURIComponent(s.msgId)}`} alt="" loading="lazy" draggable={false} onError={(e) => ((e.currentTarget.parentElement as HTMLElement).style.display = 'none')} />
              </button>
            ))}
          </div>
        </>
      )}
      </div>
    </motion.div>
  )
}

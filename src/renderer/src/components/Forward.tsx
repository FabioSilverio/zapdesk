// "Encaminhar para…" (pick up to 5 chats) and the ⭐ "Mensagens favoritas" panel.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { UiMessage } from '@shared/types'
import { getState, openChat, setState, toast, useStore, zap } from '../state'
import { listTime } from '../format'
import { Avatar } from './Avatar'
import { cleanError } from './SendPreview'
import { Check, Search, Star, X } from './icons'

const MAX = 5
const enter = { initial: { opacity: 0, scale: 0.96, y: 8 }, animate: { opacity: 1, scale: 1, y: 0 }, exit: { opacity: 0, scale: 0.98 } }
const spring = { type: 'spring', bounce: 0, duration: 0.3 } as const

/** one-line summary of a message, as WhatsApp shows it in lists */
export function msgSummary(m: UiMessage): string {
  const label: Partial<Record<UiMessage['kind'], string>> = {
    image: '📷 Foto',
    video: '🎥 Vídeo',
    audio: m.ptt ? '🎤 Áudio' : '🎵 Áudio',
    document: '📄 ' + (m.fileName || 'Documento'),
    sticker: '💟 Figurinha',
    location: '📍 Localização',
    contact: '👤 Contato',
    poll: '📊 ' + (m.poll?.name ?? 'Enquete')
  }
  const base = label[m.kind]
  if (base && m.text && m.kind !== 'poll' && m.kind !== 'contact') return `${base} · ${m.text}`
  return m.text || base || 'Mensagem'
}

function ForwardDialog({ m }: { m: UiMessage }) {
  const chats = useStore((s) => s.chats)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const close = () => setState({ forwarding: undefined })
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return Object.values(chats)
      .filter((c) => !c.archived || t)
      .filter((c) => !t || c.name.toLowerCase().includes(t))
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 60)
  }, [chats, q])
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX ? (toast(`Até ${MAX} conversas por vez`), p) : [...p, id]))
  const send = () => {
    if (!picked.length || busy) return
    setBusy(true)
    zap
      .forward(m.chatId, m.id, picked)
      .then(() => {
        close()
        toast(picked.length === 1 ? `Encaminhada pra ${chats[picked[0]]?.name ?? 'conversa'}` : `Encaminhada pra ${picked.length} conversas`)
      })
      .catch((e) => {
        setBusy(false)
        toast(cleanError(e) || 'Não encaminhou')
      })
  }
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={close}>
      <motion.div
        className="dialog pick-dialog"
        {...enter}
        transition={spring}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
          // in the search box: Enter picks the first match; once something is picked, Enter sends
          if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
            e.preventDefault()
            if (!picked.length) {
              if (list[0]) toggle(list[0].id)
            } else if (q.trim() && list[0] && !picked.includes(list[0].id)) {
              toggle(list[0].id)
              setQ('')
            } else send()
          }
        }}
      >
        <h3>Encaminhar</h3>
        <div className="pick-preview">{msgSummary(m)}</div>
        <label className="pick-search">
          <Search size={15} />
          <input ref={input} autoFocus value={q} placeholder="Buscar conversa" onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="pick-list">
          {list.map((c) => {
            const on = picked.includes(c.id)
            return (
              <button key={c.id} type="button" className={'pick-row' + (on ? ' on' : '')} onClick={() => toggle(c.id)}>
                <Avatar id={c.id} name={c.name} size={32} />
                <span className="pick-name">{c.name}</span>
                <span className="pick-check">{on && <Check size={12} strokeWidth={3} />}</span>
              </button>
            )
          })}
          {!list.length && <div className="pick-empty">Nenhuma conversa com esse nome</div>}
        </div>
        <div className="dialog-actions">
          <span className="pick-count">{picked.length ? picked.map((id) => chats[id]?.name.split(' ')[0]).join(', ') : `Escolha até ${MAX}`}</span>
          <button type="button" className="btn ghost" onClick={close}>
            Cancelar
          </button>
          <button type="button" className="btn primary" disabled={!picked.length || busy} onClick={send}>
            {busy ? 'Enviando…' : 'Encaminhar'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  )
}

function StarredPanel() {
  const chats = useStore((s) => s.chats)
  const [items, setItems] = useState<UiMessage[] | null>(null)
  const close = () => setState({ starredOpen: false })
  useEffect(() => {
    zap
      .starred()
      .then(setItems)
      .catch(() => setItems([]))
  }, [])
  const unstar = (m: UiMessage) => {
    setItems((l) => l?.filter((x) => x.id !== m.id) ?? null)
    zap.starMessage(m.chatId, m.id, false).catch((e) => toast(cleanError(e) || 'Não tirou dos favoritos'))
  }
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={close}>
      <motion.div
        className="dialog starred-dialog"
        {...enter}
        transition={spring}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
        }}
        tabIndex={-1}
      >
        <div className="starred-head">
          <h3>
            <Star size={16} /> Mensagens favoritas
          </h3>
          <button className="icon-btn sm" title="Fechar (Esc)" onClick={close}>
            <X size={14} />
          </button>
        </div>
        <div className="pick-list starred-list">
          {items === null && <div className="pick-empty">Carregando…</div>}
          {items?.length === 0 && (
            <div className="pick-empty">
              Nada favoritado ainda.
              <br />
              Botão direito numa mensagem → Favoritar. Aparece aqui e no celular.
            </div>
          )}
          <AnimatePresence initial={false}>
            {items?.map((m) => {
              const chat = chats[m.chatId]
              const who = m.fromMe ? 'Você' : (m.senderName ?? chat?.name ?? '')
              return (
                <motion.div key={m.chatId + m.id} className="starred-row" layout exit={{ opacity: 0, height: 0 }} transition={spring}>
                  <button
                    className="starred-open"
                    onClick={() => {
                      close()
                      void openChat(m.chatId)
                    }}
                  >
                    <Avatar id={m.chatId} name={chat?.name ?? '?'} size={30} />
                    <span className="starred-body">
                      <span className="starred-meta">
                        <b>{chat?.name ?? 'Conversa'}</b>
                        {chat?.isGroup && who ? <span> · {who}</span> : m.fromMe ? <span> · Você</span> : null}
                        <time>{listTime(m.ts)}</time>
                      </span>
                      <span className="starred-text">{msgSummary(m)}</span>
                    </span>
                  </button>
                  <button className="icon-btn sm starred-off" title="Tirar dos favoritos" onClick={() => unstar(m)}>
                    <Star size={14} />
                  </button>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  )
}

export function ForwardHost() {
  const forwarding = useStore((s) => s.forwarding)
  const starredOpen = useStore((s) => s.starredOpen)
  return (
    <>
      <AnimatePresence>{forwarding && <ForwardDialog key="fwd" m={forwarding} />}</AnimatePresence>
      <AnimatePresence>{starredOpen && <StarredPanel key="starred" />}</AnimatePresence>
    </>
  )
}

/** opened from the message menu */
export const forwardMessage = (m: UiMessage) => setState({ forwarding: m })
export const openStarred = () => (getState().accounts.find((a) => a.active)?.kind === 'tg' ? toast('No Telegram use "Mensagens salvas"') : setState({ starredOpen: true }))

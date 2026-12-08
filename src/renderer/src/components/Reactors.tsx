// "Quem reagiu": resting the mouse on a reaction chip shows the names behind every reaction on that message.
// Clicking the chip still reacts (or takes your reaction back), like WhatsApp and Telegram.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import type { ReactorList, UiMessage } from '@shared/types'
import { getState, setState, useStore, zap } from '../state'

export interface ReactorsPeek {
  chatId: string
  msgId: string
  x: number
  y: number
  /** changes whenever the reactions change, so the list is fetched again */
  sig: string
  /** the chip under the mouse: its emoji is listed first */
  focus: string
}

const keyOf = (r: { e: string; custom?: string }) => (r.custom ? 'custom:' + r.custom : r.e)
const sigOf = (m: UiMessage) => m.chatId + '|' + m.id + '|' + (m.reactions ?? []).map((r) => keyOf(r) + r.by.length + (r.by.includes('me') ? '*' : '')).join(',')

const cache = new Map<string, ReactorList>()
let timer: ReturnType<typeof setTimeout> | undefined

/** props for a reaction chip: hover (or right-click) shows who reacted */
export function peekHandlers(m: UiMessage, r: { e: string; custom?: string }) {
  const open = (el: HTMLElement) => {
    const rc = el.getBoundingClientRect()
    setState({ reactorsPeek: { chatId: m.chatId, msgId: m.id, x: rc.left + rc.width / 2, y: rc.top, sig: sigOf(m), focus: keyOf(r) } })
  }
  return {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      const el = e.currentTarget
      clearTimeout(timer)
      // already showing one: moving to the next chip switches right away
      timer = setTimeout(() => open(el), getState().reactorsPeek ? 0 : 380)
    },
    onMouseLeave: () => {
      clearTimeout(timer)
      timer = setTimeout(() => setState({ reactorsPeek: undefined }), 120)
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault()
      e.stopPropagation()
      clearTimeout(timer)
      open(e.currentTarget)
    }
  }
}

export function ReactorsHost() {
  const p = useStore((s) => s.reactorsPeek)
  const [data, setData] = useState<ReactorList | null>(null)
  useEffect(() => {
    if (!p) return
    setData(cache.get(p.sig) ?? null)
    let alive = true
    zap
      .reactors(p.chatId, p.msgId)
      .then((d) => {
        cache.set(p.sig, d)
        if (cache.size > 200) cache.delete(cache.keys().next().value!)
        if (alive) setData(d)
      })
      .catch(() => alive && setData({ groups: [], note: 'Não deu pra ver quem reagiu agora' }))
    return () => {
      alive = false
    }
  }, [p?.sig])
  // switching chats (Ctrl+1…9, Esc), scrolling or a click elsewhere closes it
  const active = useStore((s) => s.active)
  const feed = useStore((s) => s.feed)
  useEffect(() => setState({ reactorsPeek: undefined }), [active, feed])
  useEffect(() => {
    if (!p) return
    const close = () => setState({ reactorsPeek: undefined })
    window.addEventListener('wheel', close, { passive: true })
    window.addEventListener('mousedown', close)
    return () => {
      window.removeEventListener('wheel', close)
      window.removeEventListener('mousedown', close)
    }
  }, [!!p])

  const groups = data ? [...data.groups].sort((a, b) => (keyOf(a) === p?.focus ? -1 : keyOf(b) === p?.focus ? 1 : 0)) : []
  const W = 260
  const left = p ? Math.max(8, Math.min(p.x - W / 2, window.innerWidth - W - 8)) : 0
  return createPortal(
    <AnimatePresence>
      {p && (
        <motion.div
          key="reactors"
          className="reactors-pop"
          // above the chip; below it when the chip is at the very top of the window
          style={p.y < 150 ? { left, top: p.y + 34, width: W } : { left, bottom: window.innerHeight - p.y + 8, width: W }}
          initial={{ opacity: 0, y: 4, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ type: 'spring', bounce: 0, duration: 0.18 }}
        >
          {!data ? (
            <div className="reactors-note">Vendo quem reagiu…</div>
          ) : (
            <>
              {groups.map((g) => (
                <div key={keyOf(g)} className={'reactors-row' + (keyOf(g) === p.focus ? ' on' : '')}>
                  <span className="reactors-emoji">{g.e}</span>
                  <span className="reactors-who">{g.who.length ? g.who.join(', ') : '—'}</span>
                </div>
              ))}
              {data.note && <div className="reactors-note">{data.note}</div>}
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}

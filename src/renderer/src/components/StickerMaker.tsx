// "Criar figurinha": photo / GIF / video → 512×512 WebP sticker, made right here (see stickerMaker.ts).
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { setState, toast, useStore, zap } from '../state'
import { freeSource, loadSource, makeSticker, type Fit, type Made, type Source } from '../stickerMaker'
import { cleanError } from './SendPreview'
import { StickerIcon, X } from './icons'

export function StickerMakerHost() {
  const open = useStore((s) => s.stickerMaker)
  return <AnimatePresence>{open && <StickerMaker key="maker" chatId={open.chatId} />}</AnimatePresence>
}

export const openStickerMaker = (chatId?: string) => setState({ stickerMaker: { chatId } })

function StickerMaker({ chatId }: { chatId?: string }) {
  const [src, setSrc] = useState<Source | null>(null)
  const [name, setName] = useState('')
  const [fit, setFit] = useState<Fit>('contain')
  const [text, setText] = useState('')
  const [made, setMade] = useState<Made | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const close = () => setState({ stickerMaker: undefined })

  const take = async (file?: File | null) => {
    if (!file) return
    if (!/^(image|video)\//.test(file.type) && !/\.(gif|webp|png|jpe?g|mp4|webm|mov)$/i.test(file.name)) return toast('Escolha uma foto, GIF ou vídeo')
    setBusy('Abrindo…')
    try {
      const s = await loadSource(file)
      setSrc((old) => {
        freeSource(old)
        return s
      })
      setName(file.name)
    } catch (e) {
      toast(cleanError(e) || 'Não consegui abrir esse arquivo')
      setBusy(null)
    }
  }

  // rebuild the preview when the picture or the options change (text: after you stop typing)
  useEffect(() => {
    if (!src) return
    let alive = true
    const t = setTimeout(
      () => {
        setBusy(src.animated ? 'Montando a animação…' : 'Gerando…')
        makeSticker(src, { fit, text })
          .then((m) => {
            if (!alive) return URL.revokeObjectURL(m.url)
            setMade((old) => {
              if (old) URL.revokeObjectURL(old.url)
              return m
            })
          })
          .catch((e) => alive && toast(cleanError(e) || 'Não deu pra gerar'))
          .finally(() => alive && setBusy(null))
      },
      text ? 350 : 0
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [src, fit, text])

  // closing frees the decoded frames and the preview (refs: the cleanup must see the latest ones)
  const live = useRef<{ src: Source | null; made: Made | null }>({ src: null, made: null })
  live.current = { src, made }
  useEffect(
    () => () => {
      freeSource(live.current.src)
      if (live.current.made) URL.revokeObjectURL(live.current.made.url)
    },
    []
  )

  // paste a picture straight into the maker
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])][0]
      if (f) {
        e.preventDefault()
        void take(f)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const save = async (send: boolean) => {
    if (!made || busy) return
    setBusy('Salvando…')
    try {
      const id = await zap.addSticker(made.bytes, made.animated)
      if (send && chatId) await zap.sendSticker(chatId, id)
      toast(send ? 'Figurinha enviada e salva ✓' : 'Figurinha salva nas suas ✓')
      close()
    } catch (e) {
      toast(cleanError(e) || 'Não salvou')
      setBusy(null)
    }
  }

  const kb = made ? Math.round(made.bytes.length / 1024) : 0
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={close}>
      <motion.div
        className="dialog maker-dialog"
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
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
            <StickerIcon size={16} /> Criar figurinha
          </h3>
          <button className="icon-btn sm" title="Fechar (Esc)" onClick={close}>
            <X size={14} />
          </button>
        </div>

        <div
          className={'maker-stage' + (drag ? ' drag' : '') + (made ? ' has' : '')}
          onClick={() => !made && picker.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            void take(e.dataTransfer.files[0])
          }}
        >
          {made ? (
            <img src={made.url} alt="" draggable={false} />
          ) : (
            <div className="maker-empty">
              <b>Arraste, cole (Ctrl+V) ou clique</b>
              <span>Foto, GIF ou vídeo curto — vira figurinha animada</span>
            </div>
          )}
          {busy && <div className="maker-busy">{busy}</div>}
        </div>
        <input ref={picker} type="file" accept="image/*,video/*,.gif,.webp" hidden onChange={(e) => void take(e.target.files?.[0])} />

        {src && (
          <div className="maker-opts">
            <div className="seg">
              <button className={fit === 'contain' ? 'on' : ''} onClick={() => setFit('contain')}>
                Inteira
              </button>
              <button className={fit === 'cover' ? 'on' : ''} onClick={() => setFit('cover')}>
                Recortar quadrado
              </button>
            </div>
            <input className="maker-text" value={text} maxLength={40} placeholder="Texto na figurinha (opcional)" onChange={(e) => setText(e.target.value)} />
            <div className="maker-info">
              {name} · {src.animated ? `animada, ${src.frames.length} quadros` : 'estática'}
              {made ? ` · ${kb} KB` : ''}
              <button className="link-btn" onClick={() => picker.current?.click()}>
                trocar arquivo
              </button>
            </div>
          </div>
        )}

        <div className="dialog-actions">
          <button className="btn ghost" onClick={close}>
            Cancelar
          </button>
          <button className="btn" disabled={!made || !!busy} onClick={() => void save(false)}>
            Salvar
          </button>
          {chatId && (
            <button className="btn primary" disabled={!made || !!busy} onClick={() => void save(true)}>
              Salvar e enviar
            </button>
          )}
        </div>
      </motion.div>
    </motion.div>
  )
}

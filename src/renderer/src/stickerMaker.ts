// Sticker maker, fully in the app (no libraries): photo / GIF / video / animated WebP → WhatsApp sticker.
// WhatsApp wants 512×512 WebP: ≤100 KB static, ≤500 KB animated. Chromium encodes one WebP frame at a time
// (canvas → image/webp); animated stickers are assembled here into an animated WebP (VP8X + ANIM + ANMF).

export type Fit = 'contain' | 'cover'
export interface MakeOpts {
  fit: Fit
  text?: string
}
export interface Source {
  animated: boolean
  frames: { bmp: ImageBitmap; ms: number }[]
  w: number
  h: number
}
export interface Made {
  bytes: Uint8Array
  animated: boolean
  url: string
}

const SIZE = 512
const STATIC_MAX = 100 * 1024
const ANIM_MAX = 500 * 1024
const MAX_MS = 8000
const VIDEO_FPS = 12
const MIN_FRAME_MS = 40

const isVideo = (f: File) => f.type.startsWith('video/')
const maybeAnimated = (f: File) => /gif|webp|apng|png/.test(f.type) || /\.(gif|webp|png|apng)$/i.test(f.name)

/** decodes the file into frames (one for photos) */
export async function loadSource(file: File): Promise<Source> {
  if (isVideo(file)) return loadVideo(file)
  if (maybeAnimated(file) && 'ImageDecoder' in window) {
    try {
      const anim = await loadAnimated(file)
      if (anim) return anim
    } catch {}
  }
  const bmp = await createImageBitmap(file)
  return { animated: false, frames: [{ bmp, ms: 0 }], w: bmp.width, h: bmp.height }
}

async function loadAnimated(file: File): Promise<Source | null> {
  const Decoder = (window as any).ImageDecoder
  const type = file.type || (/\.gif$/i.test(file.name) ? 'image/gif' : /\.webp$/i.test(file.name) ? 'image/webp' : 'image/png')
  if (!(await Decoder.isTypeSupported(type))) return null
  const dec = new Decoder({ data: await file.arrayBuffer(), type })
  await dec.tracks.ready
  const count: number = dec.tracks.selectedTrack?.frameCount ?? 1
  if (count <= 1) {
    dec.close()
    return null
  }
  const frames: Source['frames'] = []
  let total = 0
  for (let i = 0; i < count && total < MAX_MS; i++) {
    const { image } = await dec.decode({ frameIndex: i })
    const ms = Math.max(MIN_FRAME_MS, Math.round((image.duration ?? 100_000) / 1000))
    frames.push({ bmp: await createImageBitmap(image), ms })
    image.close()
    total += ms
  }
  dec.close()
  return { animated: true, frames, w: frames[0].bmp.width, h: frames[0].bmp.height }
}

async function loadVideo(file: File): Promise<Source> {
  const url = URL.createObjectURL(file)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  v.src = url
  try {
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok()
      v.onerror = () => fail(new Error('Não consegui abrir esse vídeo'))
    })
    const dur = Math.min(v.duration || 0, MAX_MS / 1000)
    const step = 1 / VIDEO_FPS
    const frames: Source['frames'] = []
    for (let t = 0; t < Math.max(dur, step); t += step) {
      v.currentTime = Math.min(t, Math.max(0, v.duration - 0.01))
      await new Promise((r) => (v.onseeked = r))
      frames.push({ bmp: await createImageBitmap(v), ms: Math.round(step * 1000) })
    }
    return { animated: frames.length > 1, frames, w: v.videoWidth, h: v.videoHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** one frame on the 512×512 canvas: fitted or cropped, plus the caption (white, black outline — sticker style) */
function draw(ctx: OffscreenCanvasRenderingContext2D, bmp: ImageBitmap, o: MakeOpts) {
  ctx.clearRect(0, 0, SIZE, SIZE)
  const s = o.fit === 'cover' ? Math.max(SIZE / bmp.width, SIZE / bmp.height) : Math.min(SIZE / bmp.width, SIZE / bmp.height)
  const w = bmp.width * s
  const h = bmp.height * s
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, (SIZE - w) / 2, (SIZE - h) / 2, w, h)
  const text = o.text?.trim()
  if (!text) return
  let px = 72
  const font = (n: number) => `800 ${n}px "Inter Variable", "Segoe UI", system-ui, sans-serif`
  ctx.font = font(px)
  while (px > 28 && ctx.measureText(text).width > SIZE - 36) ctx.font = font((px -= 4))
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.lineJoin = 'round'
  ctx.lineWidth = Math.max(6, px / 6)
  ctx.strokeStyle = '#000'
  ctx.fillStyle = '#fff'
  ctx.strokeText(text, SIZE / 2, SIZE - 18)
  ctx.fillText(text, SIZE / 2, SIZE - 18)
}

const encode = async (c: OffscreenCanvas, quality: number) => new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality })).arrayBuffer())

/** builds the sticker, lowering quality (and, for animations, frame rate) until it fits WhatsApp's limits */
export async function makeSticker(src: Source, o: MakeOpts): Promise<Made> {
  const c = new OffscreenCanvas(SIZE, SIZE)
  const ctx = c.getContext('2d')!
  if (!src.animated) {
    draw(ctx, src.frames[0].bmp, o)
    let out = await encode(c, 0.92)
    for (const q of [0.8, 0.7, 0.6, 0.45, 0.3]) {
      if (out.length <= STATIC_MAX) break
      out = await encode(c, q)
    }
    return done(out, false)
  }
  let frames = src.frames
  for (const step of [1, 2, 3, 4]) {
    const list = step === 1 ? frames : decimate(frames, step)
    for (const q of [0.75, 0.6, 0.45, 0.32]) {
      const enc: { data: Uint8Array; ms: number }[] = []
      for (const f of list) {
        draw(ctx, f.bmp, o)
        enc.push({ data: await encode(c, q), ms: f.ms })
      }
      const out = assembleAnimated(enc)
      if (out.length <= ANIM_MAX || (step === 4 && q === 0.32)) return done(out, true)
    }
  }
  throw new Error('unreachable')
}

/** keeps every n-th frame, giving it the dropped frames' time */
function decimate(frames: Source['frames'], n: number) {
  const out: Source['frames'] = []
  for (let i = 0; i < frames.length; i += n) {
    const group = frames.slice(i, i + n)
    out.push({ bmp: group[0].bmp, ms: group.reduce((a, f) => a + f.ms, 0) })
  }
  return out
}

function done(bytes: Uint8Array, animated: boolean): Made {
  return { bytes, animated, url: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/webp' })) }
}

export function freeSource(src: Source | null) {
  for (const f of src?.frames ?? []) f.bmp.close()
}

// ---------- animated WebP container ----------

function chunks(webp: Uint8Array) {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength)
  const out: { id: string; data: Uint8Array }[] = []
  for (let p = 12; p + 8 <= webp.length; ) {
    const id = String.fromCharCode(webp[p], webp[p + 1], webp[p + 2], webp[p + 3])
    const len = view.getUint32(p + 4, true)
    out.push({ id, data: webp.subarray(p + 8, p + 8 + len) })
    p += 8 + len + (len & 1)
  }
  return out
}

class Writer {
  parts: Uint8Array[] = []
  size = 0
  push(b: Uint8Array) {
    this.parts.push(b)
    this.size += b.length
  }
  ascii(s: string) {
    this.push(new TextEncoder().encode(s))
  }
  u32(n: number) {
    const b = new Uint8Array(4)
    new DataView(b.buffer).setUint32(0, n, true)
    this.push(b)
  }
  u24(n: number) {
    this.push(new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255]))
  }
  chunk(id: string, body: Uint8Array) {
    this.ascii(id)
    this.u32(body.length)
    this.push(body)
    if (body.length & 1) this.push(new Uint8Array(1))
  }
  bytes() {
    const out = new Uint8Array(this.size)
    let p = 0
    for (const b of this.parts) {
      out.set(b, p)
      p += b.length
    }
    return out
  }
}

function assembleAnimated(frames: { data: Uint8Array; ms: number }[]): Uint8Array {
  const body = new Writer()
  // VP8X: animation + alpha, canvas 512×512
  const vp8x = new Writer()
  vp8x.push(new Uint8Array([0x10 | 0x02, 0, 0, 0]))
  vp8x.u24(SIZE - 1)
  vp8x.u24(SIZE - 1)
  body.chunk('VP8X', vp8x.bytes())
  // ANIM: transparent background, loop forever
  const anim = new Writer()
  anim.u32(0)
  anim.push(new Uint8Array([0, 0]))
  body.chunk('ANIM', anim.bytes())
  for (const f of frames) {
    const frame = new Writer()
    frame.u24(0) // x / 2
    frame.u24(0) // y / 2
    frame.u24(SIZE - 1)
    frame.u24(SIZE - 1)
    frame.u24(Math.min(0xffffff, Math.max(MIN_FRAME_MS, f.ms)))
    frame.push(new Uint8Array([0x02])) // don't blend (each frame is complete), no disposal
    for (const c of chunks(f.data)) if (c.id === 'ALPH' || c.id === 'VP8 ' || c.id === 'VP8L') frame.chunk(c.id, c.data)
    body.chunk('ANMF', frame.bytes())
  }
  const file = new Writer()
  file.ascii('RIFF')
  file.u32(4 + body.size)
  file.ascii('WEBP')
  file.push(body.bytes())
  return file.bytes()
}

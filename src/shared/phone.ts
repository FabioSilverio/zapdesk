// Phone numbers the way people in Brazil write them: "43 99999-9999" (area code, no +55).
// Numbers from other countries keep their country code: "+1 4155550123".

// Brazilian area codes (DDD) that exist: anything else after 55 is a special number (0800, 4004…)
const DDD = new Set(
  '11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(
    ' '
  )
)

/** digits only (with country code, as WhatsApp ids carry them) → display text */
export function formatPhoneDigits(raw: string): string {
  const num = raw.replace(/\D/g, '')
  if (!num) return raw
  if (num.startsWith('55')) {
    const rest = num.slice(2)
    // 0800 / 0300 / 0500 / 0900 (WhatsApp drops the leading 0: 55 800…)
    if (/^[3589]00\d{7}$/.test(rest)) return `0${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`
    // capital-wide numbers: 4004-0001, 3003-0001
    if (/^[34]00\d{5}$/.test(rest)) return `${rest.slice(0, 4)}-${rest.slice(4)}`
    const ddd = rest.slice(0, 2)
    let local = rest.slice(2)
    // mobiles registered before the 9th digit existed still come without it (43 9645-0404): show the real number
    if (local.length === 8 && /^[6-9]/.test(local)) local = '9' + local
    if (DDD.has(ddd) && (local.length === 8 || local.length === 9)) {
      const a = local.slice(0, local.length - 4)
      return `${ddd} ${a}-${local.slice(-4)}`
    }
  }
  return '+' + num
}

/** what "Copiar" puts on the clipboard: Brazilian numbers exactly as shown, foreign ones as +digits */
export function phoneForCopy(raw: string): string {
  const num = raw.replace(/\D/g, '')
  const shown = formatPhoneDigits(num)
  return shown.startsWith('+') ? '+' + num : shown
}

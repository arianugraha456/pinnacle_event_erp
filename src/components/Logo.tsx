import full from '../assets/logo-full.svg?raw'
import mark from '../assets/logo-mark.svg?raw'

// Official Pinnacle Event logo (vector, from the brand guideline). Colour follows `currentColor`.
// Guideline minimum size for the full logo: 128px wide / 35px tall.
// 'horizontal' places the same official mark and wordmark side by side (crops of logo-full, nothing redrawn).
const crop = (box: string) => full.replace(/viewBox="[^"]*"/, `viewBox="${box}"`)
const hMark = crop('74 1 85 98')
const hWord = crop('0 107 206 66')

export function Logo({ variant = 'full', className }: { variant?: 'full' | 'mark' | 'horizontal'; className?: string }) {
  if (variant === 'horizontal')
    return (
      <span role="img" aria-label="Pinnacle Event" className={`inline-flex items-center gap-[9%] ${className ?? ''}`}>
        <span className="block h-full [&>svg]:h-full [&>svg]:w-auto" dangerouslySetInnerHTML={{ __html: hMark }} />
        <span className="block h-[64%] [&>svg]:h-full [&>svg]:w-auto" dangerouslySetInnerHTML={{ __html: hWord }} />
      </span>
    )
  return (
    <span
      role="img"
      aria-label="Pinnacle Event"
      className={`inline-block [&>svg]:h-full [&>svg]:w-full ${className ?? ''}`}
      dangerouslySetInnerHTML={{ __html: variant === 'full' ? full : mark }}
    />
  )
}

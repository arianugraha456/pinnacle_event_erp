import full from '../assets/logo-full.svg?raw'
import mark from '../assets/logo-mark.svg?raw'

// Official Pinnacle Event logo (vector, from the brand guideline). Colour follows `currentColor`.
// Guideline minimum size for the full logo: 128px wide / 35px tall.
export function Logo({ variant = 'full', className }: { variant?: 'full' | 'mark'; className?: string }) {
  return (
    <span
      role="img"
      aria-label="Pinnacle Event"
      className={`inline-block [&>svg]:h-full [&>svg]:w-full ${className ?? ''}`}
      dangerouslySetInnerHTML={{ __html: variant === 'full' ? full : mark }}
    />
  )
}

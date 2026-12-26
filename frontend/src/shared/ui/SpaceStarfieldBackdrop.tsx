import { useEffect, useRef } from 'react'
import { generateStarfieldPoints, shouldShowStarfield, type VisualTheme } from '../../features/marsVisualConfig'

type SpaceStarfieldBackdropProps = {
  theme: VisualTheme
  active: boolean
}

const STARFIELD_OVERSCAN_PX = 24

const TINT_RGB: Record<'ivory' | 'cool' | 'amber', string> = {
  ivory: '240, 242, 248',
  cool: '178, 212, 238',
  amber: '242, 198, 162',
}

/**
 * Restrained, deterministic deep-space starfield drawn once on a single 2D canvas
 * (zero animation loop, zero WebGL context). Rendered only in Dark Mode over the
 * planetary views; fades cleanly away in Light Mode.
 *
 * Purely ambient framing — does not represent astronomical catalog positions.
 */
export function SpaceStarfieldBackdrop({ theme, active }: SpaceStarfieldBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const visible = shouldShowStarfield(theme, active)

  useEffect(() => {
    if (!visible || typeof window === 'undefined') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let resizeRaf = 0
    const draw = () => {
      resizeRaf = 0
      const width = window.innerWidth
      const height = window.innerHeight + STARFIELD_OVERSCAN_PX * 2
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      // Restrained density, lower on mobile to keep UI crisp and quiet
      const starCount = width < 640 ? 64 : width < 1120 ? 96 : 132
      const stars = generateStarfieldPoints(20260730, starCount)

      for (const star of stars) {
        const x = star.xFrac * width
        const y = star.yFrac * height
        const rgb = TINT_RGB[star.tint]
        ctx.fillStyle = `rgba(${rgb}, ${star.alpha})`
        ctx.beginPath()
        ctx.arc(x, y, star.radiusPx, 0, Math.PI * 2)
        ctx.fill()

        // Whisper-soft halo only for the brightest few stars
        if (star.radiusPx > 1.25) {
          const glow = ctx.createRadialGradient(x, y, 0, x, y, star.radiusPx * 3.6)
          glow.addColorStop(0, `rgba(${rgb}, ${(star.alpha * 0.32).toFixed(3)})`)
          glow.addColorStop(1, `rgba(${rgb}, 0)`)
          ctx.fillStyle = glow
          ctx.beginPath()
          ctx.arc(x, y, star.radiusPx * 3.6, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    const onResize = () => {
      if (resizeRaf) return
      resizeRaf = window.requestAnimationFrame(draw)
    }

    draw()
    window.addEventListener('resize', onResize, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf)
    }
  }, [visible])

  return (
    <div
      className={`starfield-layer ${visible ? 'is-visible' : ''}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="starfield-canvas" />
    </div>
  )
}

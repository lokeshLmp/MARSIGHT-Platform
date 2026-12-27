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

      // Subtle galactic dust band (purely ambient framing; never astronomical catalog data)
      const bandGrad = ctx.createLinearGradient(width * 0.08, height * 0.88, width * 0.92, height * 0.12)
      bandGrad.addColorStop(0, 'rgba(130, 162, 204, 0)')
      bandGrad.addColorStop(0.36, 'rgba(148, 178, 214, 0.028)')
      bandGrad.addColorStop(0.5, 'rgba(218, 168, 136, 0.032)')
      bandGrad.addColorStop(0.66, 'rgba(138, 170, 210, 0.022)')
      bandGrad.addColorStop(1, 'rgba(130, 162, 204, 0)')
      ctx.fillStyle = bandGrad
      ctx.fillRect(0, 0, width, height)

      // Two restrained magnitude planes — deterministic, zero flicker, lower density on mobile
      const starCount = width < 640 ? 80 : width < 1120 ? 124 : 168
      const stars = generateStarfieldPoints(20260730, starCount)

      for (const star of stars) {
        const x = star.xFrac * width
        const y = star.yFrac * height
        const rgb = TINT_RGB[star.tint]
        const boostAlpha = Math.min(0.68, star.alpha * 1.18)
        ctx.fillStyle = `rgba(${rgb}, ${boostAlpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(x, y, star.radiusPx, 0, Math.PI * 2)
        ctx.fill()

        // Whisper-soft halo only for the brightest few stars
        if (star.radiusPx > 1.2) {
          const glow = ctx.createRadialGradient(x, y, 0, x, y, star.radiusPx * 4.0)
          glow.addColorStop(0, `rgba(${rgb}, ${(boostAlpha * 0.36).toFixed(3)})`)
          glow.addColorStop(1, `rgba(${rgb}, 0)`)
          ctx.fillStyle = glow
          ctx.beginPath()
          ctx.arc(x, y, star.radiusPx * 4.0, 0, Math.PI * 2)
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

import { useEffect, useRef } from 'react'

type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  warm: boolean
  glint: boolean
}

function isLightTheme(): boolean {
  return document.documentElement.dataset.theme === 'light'
}

/**
 * Refined space-inspired pointer illumination and restrained dust trail.
 * Uses a single canvas + GPU-composited radial glow, pointer-events: none,
 * adapts subtly to Dark (copper-orange + soft star-dust) and Light (warm
 * sandstone halo, zero white flashes), and dynamically respects touch devices
 * and prefers-reduced-motion changes.
 */
export function SpaceCursorField() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const glowRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarse = window.matchMedia('(pointer: coarse)')
    const canvas = canvasRef.current
    const glow = glowRef.current
    if (!canvas || !glow) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

    let targetX = width * 0.55
    let targetY = height * 0.42
    let currentX = targetX
    let currentY = targetY
    let lastSpawnX = targetX
    let lastSpawnY = targetY
    let hasMoved = false
    let rafId = 0
    let running = false
    let active = false
    const particles: Particle[] = []

    const clearVisuals = () => {
      running = false
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      particles.length = 0
      hasMoved = false
      glow.style.opacity = '0'
      ctx.clearRect(0, 0, width, height)
    }

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const tick = () => {
      if (!running || !active) return
      const light = isLightTheme()
      currentX += (targetX - currentX) * 0.18
      currentY += (targetY - currentY) * 0.18

      glow.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`
      glow.style.opacity = hasMoved ? '1' : '0'

      ctx.clearRect(0, 0, width, height)

      // Subtle pinpoint optical core (warm copper in dark, restrained sandstone in light)
      if (hasMoved) {
        const coreRadius = light ? 18 : 16
        const coreGrad = ctx.createRadialGradient(currentX, currentY, 0, currentX, currentY, coreRadius)
        if (light) {
          coreGrad.addColorStop(0, 'rgba(168, 108, 58, 0.095)')
          coreGrad.addColorStop(0.5, 'rgba(184, 68, 38, 0.038)')
          coreGrad.addColorStop(1, 'rgba(184, 68, 38, 0)')
        } else {
          coreGrad.addColorStop(0, 'rgba(255, 224, 198, 0.22)')
          coreGrad.addColorStop(0.45, 'rgba(235, 114, 80, 0.08)')
          coreGrad.addColorStop(1, 'rgba(235, 114, 80, 0)')
        }
        ctx.fillStyle = coreGrad
        ctx.beginPath()
        ctx.arc(currentX, currentY, coreRadius, 0, Math.PI * 2)
        ctx.fill()
      }

      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i]
        p.x += p.vx
        p.y += p.vy
        p.life += 1
        if (p.life >= p.maxLife) {
          particles.splice(i, 1)
          continue
        }
        const progress = p.life / p.maxLife
        const fade = Math.sin(Math.min(1, progress * 3) * (Math.PI / 2)) * (1 - progress)
        const alpha = fade * (light ? 0.24 : 0.52)
        const color = light
          ? p.warm
            ? `rgba(164, 96, 52, ${alpha.toFixed(3)})`
            : `rgba(110, 96, 80, ${(alpha * 0.72).toFixed(3)})`
          : p.warm
            ? `rgba(238, 138, 96, ${alpha.toFixed(3)})`
            : `rgba(196, 218, 242, ${(alpha * 0.88).toFixed(3)})`
        ctx.fillStyle = color
        const radius = p.size * (1 - progress * 0.35)
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
        ctx.fill()

        if (!light && p.glint && progress < 0.7) {
          ctx.strokeStyle = color
          ctx.lineWidth = 0.65
          const arm = radius * 2.3
          ctx.beginPath()
          ctx.moveTo(p.x - arm, p.y)
          ctx.lineTo(p.x + arm, p.y)
          ctx.moveTo(p.x, p.y - arm)
          ctx.lineTo(p.x, p.y + arm)
          ctx.stroke()
        }
      }

      const settled =
        Math.abs(targetX - currentX) < 0.35 &&
        Math.abs(targetY - currentY) < 0.35 &&
        particles.length === 0

      if (settled) {
        running = false
        rafId = 0
        return
      }
      rafId = window.requestAnimationFrame(tick)
    }

    const ensureLoop = () => {
      if (active && !running) {
        running = true
        rafId = window.requestAnimationFrame(tick)
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!active) return
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
      hasMoved = true
      targetX = event.clientX
      targetY = event.clientY
      const light = isLightTheme()
      const maxParticles = light ? 10 : 28
      const spawnDist = light ? 20 : 12
      const dist = Math.hypot(targetX - lastSpawnX, targetY - lastSpawnY)
      if (dist >= spawnDist && particles.length < maxParticles) {
        lastSpawnX = targetX
        lastSpawnY = targetY
        particles.push({
          x: targetX + (Math.random() - 0.5) * 8,
          y: targetY + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * (light ? 0.22 : 0.3),
          vy: (Math.random() - 0.5) * (light ? 0.2 : 0.26) - 0.08,
          life: 0,
          maxLife: light ? 24 + Math.random() * 14 : 32 + Math.random() * 18,
          size: light ? 0.9 + Math.random() * 0.9 : 1.0 + Math.random() * 1.2,
          warm: Math.random() > 0.38,
          glint: !light && Math.random() > 0.8,
        })
      }
      ensureLoop()
    }

    const onPointerLeave = () => {
      hasMoved = false
      glow.style.opacity = '0'
    }

    const attach = () => {
      if (active) return
      active = true
      resize()
      window.addEventListener('pointermove', onPointerMove, { passive: true })
      window.addEventListener('resize', resize)
      document.addEventListener('mouseleave', onPointerLeave)
    }

    const detach = () => {
      if (!active) return
      active = false
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('resize', resize)
      document.removeEventListener('mouseleave', onPointerLeave)
      clearVisuals()
    }

    const syncEligibility = () => {
      if (reduced.matches || coarse.matches) {
        detach()
      } else {
        attach()
      }
    }

    const onMediaChange = () => syncEligibility()

    // Support modern addEventListener and legacy addListener cleanly.
    const subscribeMedia = (mq: MediaQueryList) => {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onMediaChange)
        return () => mq.removeEventListener('change', onMediaChange)
      }
      mq.addListener(onMediaChange)
      return () => mq.removeListener(onMediaChange)
    }

    const unsubReduced = subscribeMedia(reduced)
    const unsubCoarse = subscribeMedia(coarse)
    syncEligibility()

    return () => {
      unsubReduced()
      unsubCoarse()
      detach()
    }
  }, [])

  return (
    <div className="space-cursor-layer" aria-hidden="true">
      <div ref={glowRef} className="space-cursor-glow" />
      <canvas ref={canvasRef} className="space-cursor-canvas" />
    </div>
  )
}

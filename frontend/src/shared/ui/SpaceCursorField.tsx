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

/**
 * Refined space-inspired pointer illumination and restrained star-dust trail.
 * Uses a single canvas + GPU-composited radial glow, pointer-events: none,
 * and disables automatically on touch devices or prefers-reduced-motion.
 */
export function SpaceCursorField() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const glowRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarse = window.matchMedia('(pointer: coarse)')
    if (reduced.matches || coarse.matches) return

    const canvas = canvasRef.current
    const glow = glowRef.current
    if (!canvas || !glow) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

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
    resize()

    let targetX = width * 0.55
    let targetY = height * 0.42
    let currentX = targetX
    let currentY = targetY
    let lastSpawnX = targetX
    let lastSpawnY = targetY
    let hasMoved = false
    let rafId = 0
    let running = false
    const particles: Particle[] = []

    const tick = () => {
      if (!running) return
      currentX += (targetX - currentX) * 0.18
      currentY += (targetY - currentY) * 0.18

      glow.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`
      glow.style.opacity = hasMoved ? '1' : '0'

      ctx.clearRect(0, 0, width, height)

      // Subtle gravitational pinpoint core
      if (hasMoved) {
        const coreGrad = ctx.createRadialGradient(currentX, currentY, 0, currentX, currentY, 16)
        coreGrad.addColorStop(0, 'rgba(255, 224, 198, 0.24)')
        coreGrad.addColorStop(0.45, 'rgba(242, 117, 84, 0.08)')
        coreGrad.addColorStop(1, 'rgba(242, 117, 84, 0)')
        ctx.fillStyle = coreGrad
        ctx.beginPath()
        ctx.arc(currentX, currentY, 16, 0, Math.PI * 2)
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
        const alpha = fade * 0.56
        const color = p.warm
          ? `rgba(245, 146, 102, ${alpha.toFixed(3)})`
          : `rgba(208, 226, 250, ${(alpha * 0.92).toFixed(3)})`
        ctx.fillStyle = color
        const radius = p.size * (1 - progress * 0.35)
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
        ctx.fill()

        if (p.glint && progress < 0.7) {
          ctx.strokeStyle = color
          ctx.lineWidth = 0.7
          const arm = radius * 2.4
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
      if (!running) {
        running = true
        rafId = window.requestAnimationFrame(tick)
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
      hasMoved = true
      targetX = event.clientX
      targetY = event.clientY
      const dist = Math.hypot(targetX - lastSpawnX, targetY - lastSpawnY)
      if (dist >= 12 && particles.length < 28) {
        lastSpawnX = targetX
        lastSpawnY = targetY
        particles.push({
          x: targetX + (Math.random() - 0.5) * 8,
          y: targetY + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 0.32,
          vy: (Math.random() - 0.5) * 0.28 - 0.1,
          life: 0,
          maxLife: 32 + Math.random() * 18,
          size: 1.0 + Math.random() * 1.25,
          warm: Math.random() > 0.42,
          glint: Math.random() > 0.78,
        })
      }
      ensureLoop()
    }

    const onPointerLeave = () => {
      hasMoved = false
      glow.style.opacity = '0'
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('resize', resize)
    document.addEventListener('mouseleave', onPointerLeave)

    return () => {
      running = false
      if (rafId) window.cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('resize', resize)
      document.removeEventListener('mouseleave', onPointerLeave)
    }
  }, [])

  return (
    <div className="space-cursor-layer" aria-hidden="true">
      <div ref={glowRef} className="space-cursor-glow" />
      <canvas ref={canvasRef} className="space-cursor-canvas" />
    </div>
  )
}

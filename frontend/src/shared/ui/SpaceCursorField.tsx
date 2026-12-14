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
}

/**
 * Subtle, GPU-friendly cosmic illumination and star-dust trail following the pointer.
 * Automatically disabled on touch devices and when prefers-reduced-motion is enabled.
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

    let targetX = width * 0.5
    let targetY = height * 0.4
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
      currentX += (targetX - currentX) * 0.16
      currentY += (targetY - currentY) * 0.16

      glow.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`
      glow.style.opacity = hasMoved ? '1' : '0'

      ctx.clearRect(0, 0, width, height)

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
        const alpha = (1 - progress) * 0.34
        ctx.fillStyle = p.warm
          ? `rgba(242, 134, 92, ${alpha.toFixed(3)})`
          : `rgba(210, 224, 245, ${(alpha * 0.85).toFixed(3)})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size * (1 - progress * 0.35), 0, Math.PI * 2)
        ctx.fill()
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
      if (dist >= 16 && particles.length < 22) {
        lastSpawnX = targetX
        lastSpawnY = targetY
        particles.push({
          x: targetX + (Math.random() - 0.5) * 6,
          y: targetY + (Math.random() - 0.5) * 6,
          vx: (Math.random() - 0.5) * 0.25,
          vy: (Math.random() - 0.5) * 0.25 - 0.08,
          life: 0,
          maxLife: 28 + Math.random() * 14,
          size: 0.9 + Math.random() * 1.1,
          warm: Math.random() > 0.45,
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

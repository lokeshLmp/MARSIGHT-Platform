import { useEffect, type RefObject } from 'react'
import {
  OVERVIEW_SCROLL_LIMITS,
  computeClampedProgress,
  computeElementParallaxProgress,
  computeParallaxOffsetPx,
  resolveRevealStaggerMs,
  shouldEnableScrollParallax,
} from '../../features/overviewScrollConfig'

type UseScrollChoreographyOptions = {
  active: boolean
  rootRef: RefObject<HTMLElement | null>
  globeShellRef?: RefObject<HTMLElement | null>
  artworkWrapRef?: RefObject<HTMLElement | null>
  chapterRailRef?: RefObject<HTMLElement | null>
}

function subscribeMedia(mq: MediaQueryList, handler: () => void): () => void {
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }
  mq.addListener(handler)
  return () => mq.removeListener(handler)
}

/**
 * Shared scroll-choreography controller for the Overview experience.
 *
 * - Single IntersectionObserver for one-shot `[data-reveal]` entrances.
 *   Progressive-enhancement safe: content stays visible by default unless it
 *   starts strictly below the initial fold, and immediately clears if JS fails
 *   or reduced motion is enabled.
 * - Single IntersectionObserver for `[data-chapter]` rail indicator updates
 *   (writes DOM attributes directly — zero React re-renders during scroll).
 * - Single passive scroll listener + single RAF-coalesced update writing ONLY
 *   transform-safe CSS custom properties on desktop fine-pointer non-reduced-motion
 *   environments when the document is visible.
 */
export function useScrollChoreography({
  active,
  rootRef,
  globeShellRef,
  artworkWrapRef,
  chapterRailRef,
}: UseScrollChoreographyOptions): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return
    const root = rootRef.current
    if (!root) return

    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarseMq = window.matchMedia('(pointer: coarse)')
    const starfieldEl = document.querySelector<HTMLElement>('.starfield-layer')

    const resetParallaxVars = () => {
      root.style.setProperty('--overview-scroll-progress', '0')
      globeShellRef?.current?.style.setProperty('--hero-shift-y', '0px')
      globeShellRef?.current?.style.setProperty('--hero-atmo-y', '0px')
      artworkWrapRef?.current?.style.setProperty('--art-parallax-y', '0px')
      if (starfieldEl) {
        starfieldEl.classList.remove('is-parallax')
        starfieldEl.style.setProperty('--starfield-shift-y', '0px')
      }
    }

    const revealTargets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'))
    const settleTimers = new Map<HTMLElement, number>()
    const settleListeners = new Map<HTMLElement, (event: TransitionEvent) => void>()

    const clearSettleHook = (el: HTMLElement) => {
      const timer = settleTimers.get(el)
      if (timer !== undefined) {
        window.clearTimeout(timer)
        settleTimers.delete(el)
      }
      const listener = settleListeners.get(el)
      if (listener) {
        el.removeEventListener('transitionend', listener)
        settleListeners.delete(el)
      }
    }

    const markRevealed = (el: HTMLElement, immediate: boolean) => {
      if (el.classList.contains('is-revealed')) return
      el.classList.remove('reveal-pending')
      el.classList.add('is-revealed')
      if (immediate) {
        el.classList.add('reveal-settled')
        el.style.removeProperty('--reveal-delay')
        clearSettleHook(el)
        return
      }
      const settle = () => {
        el.classList.add('reveal-settled')
        el.style.removeProperty('--reveal-delay')
        clearSettleHook(el)
      }
      const onEnd = (event: TransitionEvent) => {
        if (event.target !== el) return
        const targetProp = el.dataset.reveal === 'mask' ? 'clip-path' : 'opacity'
        if (event.propertyName === targetProp) settle()
      }
      el.addEventListener('transitionend', onEnd)
      settleListeners.set(el, onEnd)
      const delayMs = Number.parseFloat(el.style.getPropertyValue('--reveal-delay')) || 0
      const timer = window.setTimeout(settle, delayMs + 950)
      settleTimers.set(el, timer)
    }

    const revealAllImmediately = () => {
      for (const el of revealTargets) {
        el.classList.remove('reveal-pending')
        el.classList.add('is-revealed', 'reveal-settled')
        el.style.removeProperty('--reveal-delay')
        clearSettleHook(el)
      }
    }

    let revealObserver: IntersectionObserver | null = null
    let chapterObserver: IntersectionObserver | null = null

    const setupRevealObserver = () => {
      revealObserver?.disconnect()
      revealObserver = null

      if (reducedMq.matches || typeof IntersectionObserver === 'undefined') {
        revealAllImmediately()
        return
      }

      const foldY = window.innerHeight * 0.96
      const pendingTargets: HTMLElement[] = []

      for (const el of revealTargets) {
        if (el.classList.contains('is-revealed')) continue
        const staggerIdx = Number(el.dataset.revealDelay ?? '0')
        const delayMs = resolveRevealStaggerMs(staggerIdx, false)
        el.style.setProperty('--reveal-delay', `${delayMs}ms`)
        const rect = el.getBoundingClientRect()
        if (rect.top <= foldY) {
          markRevealed(el, true)
        } else {
          el.classList.add('reveal-pending')
          pendingTargets.push(el)
        }
      }

      if (pendingTargets.length === 0) return

      revealObserver = new IntersectionObserver(
        (entries) => {
          const revealCutoff = window.innerHeight + 48
          const intersecting = entries
            .filter((entry) => entry.isIntersecting || entry.boundingClientRect.top < revealCutoff)
            .map((entry) => entry.target as HTMLElement)
          if (intersecting.length === 0) return

          // Reveal every intersecting element AND any earlier pending DOM sibling
          // so cards can never pop in out of order behind an empty slot.
          let maxIndex = -1
          for (const target of intersecting) {
            const idx = revealTargets.indexOf(target)
            if (idx > maxIndex) maxIndex = idx
          }

          for (let i = 0; i <= maxIndex; i += 1) {
            const el = revealTargets[i]
            if (!el.classList.contains('is-revealed')) {
              markRevealed(el, false)
              revealObserver?.unobserve(el)
            }
          }
        },
        {
          threshold: OVERVIEW_SCROLL_LIMITS.revealThreshold,
          rootMargin: OVERVIEW_SCROLL_LIMITS.revealRootMargin,
        },
      )

      for (const el of pendingTargets) {
        revealObserver.observe(el)
      }
    }

    const chapterTargets = Array.from(
      document.querySelectorAll<HTMLElement>('[data-chapter]'),
    )
    const setActiveChapter = (chapterId: string) => {
      const rail = chapterRailRef?.current
      if (!rail) return
      const buttons = rail.querySelectorAll<HTMLButtonElement>('[data-chapter-link]')
      for (const btn of buttons) {
        const isCurrent = btn.dataset.chapterLink === chapterId
        btn.classList.toggle('is-active', isCurrent)
        if (isCurrent) {
          btn.setAttribute('aria-current', 'location')
        } else {
          btn.removeAttribute('aria-current')
        }
      }
    }

    const setupChapterObserver = () => {
      chapterObserver?.disconnect()
      chapterObserver = null
      if (chapterTargets.length === 0 || typeof IntersectionObserver === 'undefined') return
      const visibleRatios = new Map<string, number>()

      chapterObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.chapter
            if (!id) continue
            visibleRatios.set(id, entry.isIntersecting ? entry.intersectionRatio : 0)
          }
          let bestId = chapterTargets[0]?.dataset.chapter ?? 'act-arrival'
          let bestScore = -1
          for (const target of chapterTargets) {
            const id = target.dataset.chapter
            if (!id) continue
            const score = visibleRatios.get(id) ?? 0
            if (score > bestScore) {
              bestScore = score
              bestId = id
            }
          }
          if (bestScore > 0) setActiveChapter(bestId)
        },
        { threshold: [0.15, 0.4, 0.65], rootMargin: '-12% 0px -32% 0px' },
      )

      for (const target of chapterTargets) {
        chapterObserver.observe(target)
      }
    }

    let rafId = 0
    let scrollListening = false

    const applyScrollFrame = () => {
      rafId = 0
      const enabled = shouldEnableScrollParallax({
        reducedMotion: reducedMq.matches,
        coarsePointer: coarseMq.matches,
        viewportWidth: window.innerWidth,
        pageVisible: document.visibilityState === 'visible',
      })
      if (!enabled) {
        resetParallaxVars()
        return
      }

      const docEl = document.documentElement
      const maxScroll = Math.max(0, docEl.scrollHeight - window.innerHeight)
      const progress = computeClampedProgress(window.scrollY, maxScroll)
      root.style.setProperty('--overview-scroll-progress', progress.toFixed(4))

      const globeShell = globeShellRef?.current
      if (globeShell) {
        const heroRect = globeShell.getBoundingClientRect()
        const heroExit = Math.max(0, Math.min(1, -heroRect.top / Math.max(1, heroRect.height)))
        const shiftPx = computeParallaxOffsetPx(
          heroExit,
          OVERVIEW_SCROLL_LIMITS.heroShiftMaxPx,
          true,
        )
        const atmoPx = computeParallaxOffsetPx(
          heroExit,
          -OVERVIEW_SCROLL_LIMITS.heroAtmosphereMaxPx,
          true,
        )
        globeShell.style.setProperty('--hero-shift-y', `${shiftPx}px`)
        globeShell.style.setProperty('--hero-atmo-y', `${atmoPx}px`)
      }

      const artWrap = artworkWrapRef?.current
      if (artWrap) {
        const artRect = artWrap.getBoundingClientRect()
        const artProgress = computeElementParallaxProgress(
          artRect.top,
          artRect.height,
          window.innerHeight,
        )
        const artShift = computeParallaxOffsetPx(
          artProgress,
          OVERVIEW_SCROLL_LIMITS.artworkParallaxMaxPx,
          true,
        )
        artWrap.style.setProperty('--art-parallax-y', `${artShift}px`)
      }

      if (starfieldEl) {
        const starShift = computeParallaxOffsetPx(
          progress,
          -OVERVIEW_SCROLL_LIMITS.starfieldShiftMaxPx,
          true,
        )
        starfieldEl.style.setProperty('--starfield-shift-y', `${starShift}px`)
      }
    }

    const onScroll = () => {
      if (rafId) return
      rafId = window.requestAnimationFrame(applyScrollFrame)
    }

    const syncScrollListener = () => {
      const enabled = shouldEnableScrollParallax({
        reducedMotion: reducedMq.matches,
        coarsePointer: coarseMq.matches,
        viewportWidth: window.innerWidth,
        pageVisible: document.visibilityState === 'visible',
      })
      if (enabled && !scrollListening) {
        scrollListening = true
        starfieldEl?.classList.add('is-parallax')
        window.addEventListener('scroll', onScroll, { passive: true })
        applyScrollFrame()
      } else if (enabled && scrollListening) {
        applyScrollFrame()
      } else if (!enabled && scrollListening) {
        scrollListening = false
        window.removeEventListener('scroll', onScroll)
        if (rafId) {
          window.cancelAnimationFrame(rafId)
          rafId = 0
        }
        resetParallaxVars()
      } else if (!enabled) {
        resetParallaxVars()
      }
    }

    const onEnvironmentChange = () => {
      setupRevealObserver()
      syncScrollListener()
    }

    const onVisibilityChange = () => syncScrollListener()

    setupRevealObserver()
    setupChapterObserver()
    syncScrollListener()

    const unsubReduced = subscribeMedia(reducedMq, onEnvironmentChange)
    const unsubCoarse = subscribeMedia(coarseMq, onEnvironmentChange)
    window.addEventListener('resize', syncScrollListener, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      revealObserver?.disconnect()
      chapterObserver?.disconnect()
      for (const el of revealTargets) clearSettleHook(el)
      unsubReduced()
      unsubCoarse()
      window.removeEventListener('resize', syncScrollListener)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (scrollListening) window.removeEventListener('scroll', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
      resetParallaxVars()
    }
  }, [active, rootRef, globeShellRef, artworkWrapRef, chapterRailRef])
}

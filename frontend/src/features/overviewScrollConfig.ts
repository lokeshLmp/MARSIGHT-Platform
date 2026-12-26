export type GlobeMode = 'overview' | 'map'

export type GlobeInteractionPolicy = {
  mode: GlobeMode
  interceptWheel: boolean
  enableCesiumZoom: boolean
  touchAction: 'pan-y' | 'none'
  overscrollBehavior: 'auto' | 'contain'
  interactionHint: string
}

/**
 * Explicit separation between Overview (editorial landing page where wheel
 * scrolling and vertical touch swipes must scroll the document naturally) and
 * Map (dedicated scientific inspection view with full Cesium wheel/pinch zoom).
 */
export function resolveGlobeInteractionPolicy(mode: GlobeMode): GlobeInteractionPolicy {
  if (mode === 'map') {
    return {
      mode: 'map',
      interceptWheel: true,
      enableCesiumZoom: true,
      touchAction: 'none',
      overscrollBehavior: 'contain',
      interactionHint: 'DRAG TO ROTATE · SCROLL TO ZOOM · CLICK TO SAMPLE',
    }
  }
  return {
    mode: 'overview',
    interceptWheel: false,
    enableCesiumZoom: false,
    touchAction: 'pan-y',
    overscrollBehavior: 'auto',
    interactionHint: 'DRAG TO ROTATE · SCROLL PAGE · EXPAND TO ZOOM',
  }
}

export type ScrollMotionEnvironment = {
  reducedMotion: boolean
  coarsePointer: boolean
  viewportWidth: number
  pageVisible: boolean
}

export const OVERVIEW_SCROLL_LIMITS = {
  minParallaxWidthPx: 1024,
  heroShiftMaxPx: 18,
  heroAtmosphereMaxPx: 28,
  artworkParallaxMaxPx: 8,
  starfieldShiftMaxPx: 18,
  revealThreshold: 0.08,
  revealRootMargin: '0px 0px -36px 0px',
  defaultStaggerStepMs: 65,
  defaultStaggerCapMs: 260,
} as const

export type OverviewChapter = {
  id: string
  index: string
  label: string
}

export const OVERVIEW_CHAPTERS: readonly OverviewChapter[] = [
  { id: 'act-arrival', index: '01', label: 'Arrival' },
  { id: 'act-discovery', index: '02', label: 'Workflow' },
  { id: 'act-capabilities', index: '03', label: 'Capabilities' },
  { id: 'act-regions', index: '04', label: 'Regions' },
  { id: 'act-standard', index: '05', label: 'Standard' },
  { id: 'act-readiness', index: '06', label: 'Readiness' },
] as const

export function shouldEnableScrollParallax(env: ScrollMotionEnvironment): boolean {
  if (env.reducedMotion || env.coarsePointer || !env.pageVisible) return false
  if (!Number.isFinite(env.viewportWidth)) return false
  return env.viewportWidth >= OVERVIEW_SCROLL_LIMITS.minParallaxWidthPx
}

export function computeClampedProgress(scrollY: number, maxScroll: number): number {
  if (!Number.isFinite(scrollY) || !Number.isFinite(maxScroll) || maxScroll <= 0) {
    return 0
  }
  const raw = scrollY / maxScroll
  if (raw <= 0) return 0
  if (raw >= 1) return 1
  return raw
}

/**
 * Returns normalized position in [-1, 1] relative to the viewport midline:
 * -1 when element enters below bottom, 0 when centered, +1 when exiting top.
 */
export function computeElementParallaxProgress(
  rectTop: number,
  rectHeight: number,
  viewportHeight: number,
): number {
  if (
    !Number.isFinite(rectTop) ||
    !Number.isFinite(rectHeight) ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0
  ) {
    return 0
  }
  const span = viewportHeight + Math.max(0, rectHeight)
  if (span <= 0) return 0
  const elementCenter = rectTop + Math.max(0, rectHeight) * 0.5
  const viewportCenter = viewportHeight * 0.5
  const normalized = (viewportCenter - elementCenter) / (span * 0.5)
  if (normalized <= -1) return -1
  if (normalized >= 1) return 1
  return normalized
}

export function computeParallaxOffsetPx(
  progress: number,
  maxOffsetPx: number,
  enabled: boolean,
): number {
  if (!enabled || !Number.isFinite(progress) || !Number.isFinite(maxOffsetPx) || maxOffsetPx === 0) {
    return 0
  }
  const cap = Math.abs(maxOffsetPx)
  const raw = progress * maxOffsetPx
  const clamped = Math.max(-cap, Math.min(cap, raw))
  return Math.round(clamped * 10) / 10
}

export function resolveRevealStaggerMs(
  index: number,
  reducedMotion: boolean,
  stepMs: number = OVERVIEW_SCROLL_LIMITS.defaultStaggerStepMs,
  capMs: number = OVERVIEW_SCROLL_LIMITS.defaultStaggerCapMs,
): number {
  if (reducedMotion || !Number.isFinite(index) || index <= 0) return 0
  const safeStep = Math.max(0, Number.isFinite(stepMs) ? stepMs : 0)
  const safeCap = Math.max(0, Number.isFinite(capMs) ? capMs : 0)
  return Math.min(safeCap, Math.floor(index) * safeStep)
}

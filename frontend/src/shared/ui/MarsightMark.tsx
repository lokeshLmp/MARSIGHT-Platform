interface MarsightMarkProps {
  size?: number
  className?: string
  title?: string
  variant?: 'inline' | 'badge'
}

/**
 * Custom MARSIGHT scientific insignia:
 * - Geometric architectural M monolith
 * - Martian planetary horizon arc
 * - Inclined orbital trajectory
 * - Diamond scientific observation marker
 */
export function MarsightMark({
  size = 34,
  className,
  title,
  variant = 'inline',
}: MarsightMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {variant === 'badge' && (
        <rect
          x="2"
          y="2"
          width="60"
          height="60"
          rx="14"
          fill="#0d1017"
          stroke="var(--accent, #f27554)"
          strokeOpacity="0.34"
          strokeWidth="2"
        />
      )}
      <path
        d="M11 49C23 41 41 41 53 49"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="2.75"
        strokeLinecap="round"
      />
      <path
        d="M15 45V21L32 36L49 21V45"
        stroke="currentColor"
        strokeWidth="4.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 31.5C21 15.5 43 11.5 54.5 21.5"
        stroke="var(--accent, #f27554)"
        strokeWidth="2.75"
        strokeLinecap="round"
      />
      <polygon points="48.5,12.5 51.8,15.8 48.5,19.1 45.2,15.8" fill="var(--accent, #f27554)" />
    </svg>
  )
}

interface MarsightEyeEmblemProps {
  size?: number
  className?: string
  alt?: string
}

/**
 * Official MARSIGHT circular Mars-eye & radar emblem.
 * Preserves the original dark-ground JPEG (1024x920) without destructive
 * alpha extraction so internal contours and orange-red glow stay intact.
 */
export function MarsightEyeEmblem({
  size = 38,
  className,
  alt = '',
}: MarsightEyeEmblemProps) {
  return (
    <span
      className={className ? `brand-emblem-frame ${className}` : 'brand-emblem-frame'}
      style={{ width: size, height: size }}
      aria-hidden={alt ? undefined : true}
    >
      <img
        src="/Brand/marsight-eye-emblem.jpg"
        alt={alt}
        width={1024}
        height={920}
        className="brand-emblem-img"
        decoding="async"
      />
    </span>
  )
}

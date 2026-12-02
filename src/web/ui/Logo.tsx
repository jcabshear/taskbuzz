/**
 * TaskBuzz mark: a bee seen from above inside a honeycomb cell. Drawn on a 32-unit grid with three shapes
 * so it stays legible at 16px (favicon) and scales to a hero.
 */
export function BeeMark({ size = 28, animated = false, className = '' }: { size?: number; animated?: boolean; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="TaskBuzz" className={className}>
      <path d="M16 1.6 28.4 8.8v14.4L16 30.4 3.6 23.2V8.8z" fill="#F5B82E" stroke="#F5B82E" strokeWidth="2.4" strokeLinejoin="round" />
      <g transform="rotate(38 16 16)">
        <g style={animated ? { transformOrigin: '16px 14px', animation: 'var(--animate-wing)' } : undefined}>
          <ellipse cx="9.4" cy="13.2" rx="5.2" ry="3.1" fill="#fff" opacity="0.92" transform="rotate(-24 9.4 13.2)" />
          <ellipse cx="22.6" cy="13.2" rx="5.2" ry="3.1" fill="#fff" opacity="0.92" transform="rotate(24 22.6 13.2)" />
        </g>
        <rect x="11.8" y="8" width="8.4" height="16.5" rx="4.2" fill="#18181B" />
        <rect x="11.8" y="13.6" width="8.4" height="2.3" fill="#F5B82E" />
        <rect x="11.8" y="18" width="8.4" height="2.3" fill="#F5B82E" />
      </g>
    </svg>
  );
}

export function Logo({ size = 26, className = '', tone = 'dark' }: { size?: number; className?: string; tone?: 'dark' | 'light' }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${tone === 'dark' ? 'text-ink' : 'text-white'} ${className}`} style={{ fontSize: size * 0.72 }}>
      <BeeMark size={size} />
      <span>Task<span className={tone === 'dark' ? 'text-honey-700' : 'text-honey-400'}>Buzz</span></span>
    </span>
  );
}

/** Branded loading indicator: the bee hovers. Collapses to a static mark under prefers-reduced-motion. */
export function BeeLoader({ label = 'Loading', size = 36 }: { label?: string; size?: number }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-muted">
      <span style={{ animation: 'var(--animate-buzz)' }} className="inline-block"><BeeMark size={size} animated /></span>
      <span className="text-sm">{label}…</span>
    </div>
  );
}

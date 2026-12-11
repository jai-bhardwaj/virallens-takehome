/**
 * The prototype's loader: the Sourced mark reading a page. The cream highlight glides down the three
 * lines (top, middle, bottom) while the white lines breathe in width; at rest it is the logo. With
 * reduced motion it only pulses slowly. Two pixel-snapped drawings, as in the prototype: viewBox 16
 * for 16 and 32 px, viewBox 24 for 24 and 48 px. Decorative: the text beside it says what is happening.
 */
export function LogoLoader({ size = 16 }: { size?: 16 | 24 | 32 | 48 }) {
  if (size === 16 || size === 32) {
    return (
      <svg className="ldr v16" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <rect width="16" height="16" rx="5" fill="#17695A" />
        <g className="ldr-bars">
          <rect className="ldr-l" x="4" y="4" width="6" height="1" rx=".5" fill="#fff" fillOpacity=".85" />
          <rect className="ldr-l ldr-l2" x="4" y="7" width="8" height="2" rx="1" fill="#fff" fillOpacity=".85" />
          <rect className="ldr-l ldr-l3" x="4" y="11" width="4" height="1" rx=".5" fill="#fff" fillOpacity=".85" />
          <rect className="ldr-hl" x="4" y="7" width="8" height="2" rx="1" fill="#F3E3B0" />
        </g>
      </svg>
    );
  }
  return (
    <svg className="ldr v24" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="7" fill="#17695A" />
      <g className="ldr-bars">
        <rect className="ldr-l" x="6" y="5" width="8" height="2" rx="1" fill="#fff" fillOpacity=".75" />
        <rect className="ldr-l ldr-l2" x="6" y="10" width="12" height="3" rx="1.5" fill="#fff" fillOpacity=".75" />
        <rect className="ldr-l ldr-l3" x="6" y="16" width="6" height="2" rx="1" fill="#fff" fillOpacity=".75" />
        <rect className="ldr-hl" x="6" y="10" width="12" height="3" rx="1.5" fill="#F3E3B0" />
      </g>
    </svg>
  );
}

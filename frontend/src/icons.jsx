const svg = (d, size = 16) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{d}</svg>
)
export const Back = () => svg(<path d="M10 3 5 8l5 5" />)
export const Fwd = () => svg(<path d="m6 3 5 5-5 5" />)
export const Down = () => svg(<path d="m4 6 4 4 4-4" />)
export const Caret = () => svg(<path d="m4 6 4 4 4-4" />, 10)
export const Gear = () => svg(<><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>)

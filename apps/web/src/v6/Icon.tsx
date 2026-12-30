import type { ReactNode, CSSProperties } from 'react';
const glyphs: Record<string, ReactNode> = {
  brand: <path d="M4 3h3v4h3V3h4v4h3V3h3v8l-3 2v8h-4v-5h-2v5H7v-8l-3-2z" fill="currentColor" strokeWidth=".75" strokeLinejoin="round"/> ,
  folder: <path d="M3 6h7l2 2h9v12H3z" />,
  file: <path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6" />,
  'chat-info': <><circle cx="12" cy="12" r="9" /><path d="M12 10v6m0-9h.01" /></>,
  retry: <path d="M20 10a8 8 0 1 0 .2 5M21 4v7h-7" />,

  chat: <path d="M4 4h16v12H9l-5 4zM8 8h8m-8 4h6" />,
  received: <path d="M12 3v18m-7-7 7 7 7-7" strokeWidth="2.5" />,
  sent: <path d="M12 21V3M5 10l7-7 7 7" strokeWidth="2.5" />,
  paper: (
    <>
      <path d="M5 2h9l5 5v15H5zM14 2v6h5M8 12h8m-8 4h6" />
    </>
  ),
  system: <path d="M3 4h18v13H3zm5 17h8m-4-4v4" />,
  top: (
    <>
      <rect x="2" y="3" width="20" height="18" rx="3" />
      <path d="M3 9h18M7 6h10" />
    </>
  ),
  sidebar: (
    <>
      <rect x="2" y="3" width="20" height="18" rx="3" />
      <path d="M10 4v16M5 8h2m-2 4h2m-2 4h2" />
    </>
  ),
  rail: (
    <>
      <rect x="2" y="3" width="20" height="18" rx="3" />
      <path d="M7 4v16" strokeWidth="3" />
    </>
  ),
  swatch: (
    <>
      <circle cx="9" cy="9" r="6" />
      <circle cx="15" cy="15" r="6" stroke="var(--link)" fill="var(--link)" fillOpacity=".44" />
    </>
  ),
  density: <path d="M4 5h16M4 10h16M4 15h16M4 20h16" />,
  shield: <path d="M12 2 3 6q0 12 9 16 9-4 9-16zM8 12l3 3 5-6" />,
  sound: <path d="M3 9h4l6-5v16l-6-5H3zM16 9q3 3 0 6m3-9q6 6 0 12" />,
  start: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m10 8 6 4-6 4z" fill="currentColor" />
    </>
  ),
  stop: (
    <>
      <circle cx="12" cy="12" r="9" />
      <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15" />
      <path d="M10 10v7m4-7v7" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="3" />
      <path d="M15 5V3H4v12h1" />
    </>
  ),
  snapshot: (
    <>
      <path d="M3 6Q12 0 21 6V18Q12 24 3 18Z" />
      <path d="M3 6q9 6 18 0M3 12q9 6 18 0" />
    </>
  ),
  filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
  send: <path d="M3 3l19 9-19 9 3-9zM6 12h15" />,
  home: (
    <>
      {' '}
      <rect x="3" y="3" width="7" height="10" rx="2" fillOpacity=".52" />
      <rect x="14" y="3" width="7" height="6" rx="2" />
      <rect x="3" y="17" width="7" height="4" rx="1.6" />
      <rect x="14" y="13" width="7" height="8" rx="2" fillOpacity=".32" />{' '}
    </>
  ),
  server: (
    <>
      {' '}
      <path d="m12 2 10 5-10 5L2 7z" fillOpacity=".44" />
      <path d="m2 12 10 5 10-5M2 17l10 5 10-5" fill="none" strokeWidth="2.1" />{' '}
    </>
  ),
  chart: (
    <>
      {' '}
      <rect x="3" y="13" width="4" height="8" rx="1.5" />
      <rect x="10" y="8" width="4" height="13" rx="1.5" fillOpacity=".44" />
      <rect x="17" y="3" width="4" height="18" rx="1.5" fillOpacity=".84" />{' '}
    </>
  ),
  console: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m7 9 3 3-3 3m6 0h4" />
    </>
  ),
  activity: (
    <>
      {' '}
      <path d="M2 13h5l3-9 4 16 3-9 2 2h3" fill="none" strokeWidth="2.3" />
      <path d="M3 18h4M17 6h4" opacity=".52" />{' '}
    </>
  ),
  collapse: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16m8-11-3 3 3 3" />
    </>
  ),
  expand: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16m5-11 3 3-3 3" />
    </>
  ),
  search: (
    <>
      {' '}
      <circle cx="10.5" cy="10.5" r="7.3" fillOpacity=".08" />
      <path d="m16 16 5 5" strokeWidth="2.4" />{' '}
    </>
  ),
  bell: (
    <>
      <path d="M6 9a6 6 0 0 1 12 0v4l2 3H4l2-3V9zm4 10a2 2 0 0 0 4 0" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  back: <path d="M19 12H5m6-6-6 6 6 6" />,
  arrow: (
    <>
      <path d="M5 12h14m-6-6 6 6-6 6" />
    </>
  ),
  up: (
    <>
      <path d="M7 17 17 7M7 7h10v10" />
    </>
  ),
  chevron: (
    <>
      <path d="m9 6 6 6-6 6" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M10 2h4l.65 2.5 2 .96 2.5-.7 2 3.5L19.4 10v4l1.75 1.74-2 3.5-2.5-.7-2 .96L14 22h-4l-.65-2.5-2-.96-2.5.7-2-3.5L4.6 14v-4L2.85 8.26l2-3.5 2.5.7 2-.96Z" />
    </>
  ),
  cpu: (
    <>
      <rect x="5" y="5" width="14" height="14" rx="3" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
      <path d="M9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3" />
    </>
  ),
  ram: (
    <>
      <path d="M3 6h18v10H3zM6 16v3m4-3v3m4-3v3m4-3v3M7 10v2m5-2v2m5-2v2" />
    </>
  ),
  survival: (
    <>
      <path d="M12 2 5 11h3l-5 7h18l-5-7h3ZM12 18v4" />
      <path fill="currentColor" stroke="none" opacity=".6" d="M12 3v14h8l-5-7h3z" />
      <path stroke="var(--bg-surface)" opacity=".95" d="m9 9 3-4" />
    </>
  ),
  towny: (
    <>
      <path d="M3 21V8h7v13M10 21V3h8v18M18 12h3v9H2" />
      <path d="M11 4h6v16h-6z" opacity=".55" fill="currentColor" />
      <path stroke="var(--text-primary)" strokeWidth="1.4" d="M6.5 12v1m0 3v1M14 7v1m0 3v1m0 3v1" />
    </>
  ),
  lobby: (
    <>
      <path d="m3 10 9-7 9 7v10H3z" />
      <path d="m2 10 10-8 10 8" strokeWidth="2.4" />
      <path d="M9 20v-8h6v8" fill="currentColor" opacity=".8" />
      <path stroke="var(--text-primary)" d="M13 16h.1" />
    </>
  ),
  velocity: (
    <>
      <path d="m14 2-11 12h8l-1 8 11-13h-8z" fill="currentColor" fillOpacity=".56" />
      <path d="M7 12h6l-1 5" stroke="var(--bg-surface)" strokeWidth="1.5" />
    </>
  ),
  restart: (
    <>
      <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  warning: (
    <>
      <path d="m12 3 10 17H2L12 3zm0 6v4m0 3h.01" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M15 5a3 3 0 0 1 0 6m2 3a4 4 0 0 1 4 4v2" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5" />
    </>
  ),
  moon: (
    <>
      <path d="M20 15A9 9 0 0 1 9 4a8.5 8.5 0 1 0 11 11z" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2" />
    </>
  ),
  check: (
    <>
      <path d="m5 12 4 4L19 6" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
};
const palette: Record<string, string> = {
  survival: 'survival',
  towny: 'towny',
  lobby: 'lobby',
  velocity: 'velocity',
  paper: 'towny',
  search: 'towny',
  system: 'towny',
  top: 'towny',
  sidebar: 'towny',
  rail: 'towny',
  swatch: 'lobby',
  density: 'towny',
  shield: 'survival',
  sound: 'velocity',
  home: 'accent',
  start: 'good',
  check: 'good',
  stop: 'bad',
  trash: 'bad',
  restart: 'warn',
  warning: 'warn',
  console: 'lobby',
  cpu: 'towny',
  ram: 'memory',
  activity: 'lobby',
  chart: 'towny',
  users: 'survival',
  snapshot: 'lobby',
  layers: 'lobby',
  bell: 'velocity',
  settings: 'accent',
  copy: 'towny',
  send: 'accent',
  server: 'survival',
  filter: 'accent',
  clock: 'towny',
  moon: 'lobby',
  sun: 'velocity',
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="glyph"
      data-plain={!palette[name]}
      style={
        palette[name] ? ({ '--hue': 'var(--' + palette[name] + ')' } as CSSProperties) : undefined
      }
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={palette[name] ? 'currentColor' : 'none'}
      fillOpacity=".16"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyphs[name] || glyphs.more}
      {name === 'console' && <path d="M6 6.5h12" strokeWidth="1.4" stroke="var(--towny)" />}
      {name === 'bell' && (
        <circle
          cx="18"
          cy="6"
          r="3.2"
          stroke="var(--bg-surface)"
          fill="var(--towny)"
          fillOpacity="1"
        />
      )}
      {name === 'snapshot' && (
        <circle
          cx="17"
          cy="17"
          r="3.5"
          stroke="var(--bg-surface)"
          fill="var(--velocity)"
          fillOpacity="1"
        />
      )}
    </svg>
  );
}

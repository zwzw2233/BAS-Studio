import type { ReactNode } from 'react';

const P = (d: string) => <path d={d} />;

const ICONS: Record<string, ReactNode> = {
  list: P('M7 5h10M7 10h10M7 15h10M3 5h.5M3 10h.5M3 15h.5'),
  sliders: P('M3 6h5m4 0h5M3 14h9m4 0h1M8 4h4v4H8zM12 12h4v4h-4z'),
  find: <g><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></g>,
  range: P('M7 4H4v12h3M13 4h3v12h-3M8 8l4 2-4 2Z'),
  collapse: P('M5 3l5 4 5-4M5 17l5-4 5 4M4 10h12'),
  check: P('m3 10 4.5 5L17 5'),
  clock: <g><circle cx="10" cy="10" r="7.5"/><path d="M10 5.5v5l3 1.5"/></g>,
  expand: P('M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5'),
  centerX: P('M10 2v4m0 8v4M3 6h14v8H3z'),
  centerY: P('M2 10h4m8 0h4M6 3h8v14H6z'),
  center: <g><circle cx="10" cy="10" r="5"/><path d="M10 2v5m0 6v5M2 10h5m6 0h5"/></g>,
  wand: P('m3 15 10-10 2 2L5 17zM10 8l2 2M5 3v4M3 5h4m8 7v5m-2.5-2.5h5'),
  timeline: P('M3 4h14v12H3zM3 8h14M8 8v8M10.5 11h4M11 13.5h2'),
  play: <path d="M6 4l10 6-10 6z" fill="currentColor" stroke="none" />,
  pause: (
    <g fill="currentColor" stroke="none">
      <rect x="5" y="4" width="3.5" height="12" rx="1" />
      <rect x="11.5" y="4" width="3.5" height="12" rx="1" />
    </g>
  ),
  stop: <rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />,
  first: P('M5 4v12M15 4l-7 6 7 6'),
  last: P('M15 4v12M5 4l7 6-7 6'),
  prevFrame: P('M12 5l-5 5 5 5'),
  nextFrame: P('M8 5l5 5-5 5'),
  prevKey: P('M13 5l-5 5 5 5M5 5v10'),
  nextKey: P('M7 5l5 5-5 5M15 5v10'),
  diamond: <path d="M10 3l7 7-7 7-7-7z" />,
  diamondFill: <path d="M10 3l7 7-7 7-7-7z" fill="currentColor" />,
  stopwatch: (
    <g>
      <circle cx="10" cy="11" r="6" />
      <path d="M10 11V8M8 3h4M15 6l1-1" />
    </g>
  ),
  eye: (
    <g>
      <path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" />
      <circle cx="10" cy="10" r="2.3" />
    </g>
  ),
  eyeOff: (
    <g>
      <path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" opacity=".35" />
      <path d="M3 17L17 3" />
    </g>
  ),
  lock: (
    <g>
      <rect x="4.5" y="9" width="11" height="8" rx="1.5" />
      <path d="M7 9V6.5a3 3 0 016 0V9" />
    </g>
  ),
  unlock: (
    <g opacity=".45">
      <rect x="4.5" y="9" width="11" height="8" rx="1.5" />
      <path d="M7 9V6.5a3 3 0 015.6-1.4" />
    </g>
  ),
  chevron: P('M7 4l6 6-6 6'),
  chevronDown: P('M4 7l6 6 6-6'),
  plus: P('M10 4v12M4 10h12'),
  text: P('M4 5h12M10 5v11M7 16h6'),
  shape: <path d="M10 2.5l2.4 5 5.4.7-4 3.7 1 5.4L10 14.7l-4.8 2.6 1-5.4-4-3.7 5.4-.7z" />,
  button: (
    <g>
      <rect x="2.5" y="5.5" width="15" height="9" rx="3" />
      <path d="M7 10h6" />
    </g>
  ),
  nullObj: (
    <g>
      <rect x="4" y="4" width="12" height="12" strokeDasharray="2.5 2" />
      <path d="M10 7v6M7 10h6" />
    </g>
  ),
  undo: P('M7 6L3 10l4 4M3 10h9a5 5 0 010 10'),
  redo: P('M13 6l4 4-4 4M17 10H8a5 5 0 000 10'),
  copy: (
    <g>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
      <path d="M13 7V4.5A1.5 1.5 0 0011.5 3h-7A1.5 1.5 0 003 4.5v7A1.5 1.5 0 004.5 13H7" />
    </g>
  ),
  download: P('M10 3v10M5.5 8.5L10 13l4.5-4.5M4 17h12'),
  upload: P('M10 14V4M5.5 8.5L10 4l4.5 4.5M4 17h12'),
  folder: P('M2.5 5.5A1.5 1.5 0 014 4h4l2 2h6a1.5 1.5 0 011.5 1.5v7A1.5 1.5 0 0116 16H4a1.5 1.5 0 01-1.5-1.5z'),
  save: (
    <g>
      <path d="M4 3h9.5L17 6.5V16a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1z" />
      <path d="M6 3v4h7V3M6 17v-5h8v5" />
    </g>
  ),
  settings: (
    <g>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6" />
    </g>
  ),
  help: (
    <g>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M7.8 7.8a2.3 2.3 0 114 1.6c-.9.6-1.8 1.1-1.8 2.3M10 14.3v.2" />
    </g>
  ),
  video: (
    <g>
      <rect x="2.5" y="5" width="11" height="10" rx="1.5" />
      <path d="M13.5 8.5l4-2.5v8l-4-2.5" />
    </g>
  ),
  grid: P('M3 3h14v14H3zM3 7.7h14M3 12.3h14M7.7 3v14M12.3 3v14'),
  safe: (
    <g>
      <rect x="2.5" y="4" width="15" height="12" rx="1" />
      <rect x="5" y="6" width="10" height="8" strokeDasharray="2 1.6" />
    </g>
  ),
  trash: P('M4 6h12M8 6V4h4v2M5.5 6l.8 10.5h7.4L14.5 6'),
  duplicate: (
    <g>
      <rect x="6.5" y="6.5" width="10" height="10" rx="1.5" />
      <path d="M3.5 13V4.5a1 1 0 011-1H13M11.5 9.5v4M9.5 11.5h4" />
    </g>
  ),
  loop: P('M4 9V8a3 3 0 013-3h8l-2.5-2.5M16 11v1a3 3 0 01-3 3H5l2.5 2.5'),
  magnet: P('M5 3v7a5 5 0 0010 0V3h-3.5v7a1.5 1.5 0 01-3 0V3zM5 6.5h3.5M11.5 6.5H15'),
  code: P('M7 6l-4 4 4 4M13 6l4 4-4 4M11 4l-2 12'),
  link: P('M8.5 11.5a3 3 0 004.2 0l2.6-2.6a3 3 0 00-4.2-4.2l-1 1M11.5 8.5a3 3 0 00-4.2 0l-2.6 2.6a3 3 0 004.2 4.2l1-1'),
  sound: P('M3 8h3l4-3.5v11L6 12H3zM13 7.5a3.5 3.5 0 010 5M15 5.5a6.5 6.5 0 010 9'),
  mute: P('M3 8h3l4-3.5v11L6 12H3zM13 8l4 4M17 8l-4 4'),
  fit: P('M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4'),
  file: P('M5 2.5h6.5L15 6v11.5H5zM11.5 2.5V6H15'),
  close: P('M5 5l10 10M15 5L5 15'),
  up: P('M10 15V5M5.5 9.5L10 5l4.5 4.5'),
  down: P('M10 5v10M5.5 10.5L10 15l4.5-4.5'),
};

export function Icon({ name, size }: { name: keyof typeof ICONS | string; size?: number }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name] ?? null}
    </svg>
  );
}

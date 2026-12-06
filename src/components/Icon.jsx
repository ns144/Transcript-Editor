// Tabler-style stroke icons (24x24, ~2px stroke, round caps/joins),
// monochrome via currentColor — per STYLE-GUIDE.md §4.
const PATHS = {
  grip: <><circle cx="9" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="15" cy="18" r="1" /></>,
  play: <path d="M6 5l12 7-12 7V5z" />,
  pause: <><path d="M8 5v14" /><path d="M16 5v14" /></>,
  pencil: <><path d="M4 20h4l10.5-10.5a2.85 2.85 0 1 0-4-4L4 16v4" /><path d="M13.5 6.5l4 4" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
  x: <><path d="M18 6L6 18" /><path d="M6 6l12 12" /></>,
  power: <><path d="M7 6a7.75 7.75 0 1 0 10 0" /><path d="M12 4v8" /></>,
  replay: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>,
  undo: <><path d="M9 14L4 9l5-.5" /><path d="M4 9h11a5 5 0 0 1 0 10h-2" /></>,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  arrowLeft: <><path d="M19 12H5" /><path d="M11 18l-6-6 6-6" /></>,
  check: <path d="M5 12l5 5L20 7" />,
  alert: <><path d="M12 9v4" /><path d="M12 16v.01" /><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 3" /></>,
  download: <><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /><path d="M7 10l5 5 5-5" /><path d="M12 15V3" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M3 12h1M8 3v1M16 3v1M20 12h1M12 20v1M5.6 5.6l.7.7M17.7 17.7l.7.7M18.4 5.6l-.7.7M6.3 17.7l-.7.7" /></>,
  moon: <path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446A9 9 0 1 1 12 3z" />,
  video: <><rect x="2" y="6" width="14" height="12" rx="2" /><path d="M16 10l6-4v12l-6-4" /></>,
  // Tabler "stack-2": three stacked plates — reads as "these belong together".
  stack: <><path d="M12 4l8 4-8 4-8-4 8-4z" /><path d="M4 12l8 4 8-4" /><path d="M4 16l8 4 8-4" /></>,
  share: <><circle cx="6" cy="12" r="2.5" /><circle cx="17" cy="5.5" r="2.5" /><circle cx="17" cy="18.5" r="2.5" /><path d="M8.3 10.8l6.4-4.1" /><path d="M8.3 13.2l6.4 4.1" /></>,
  // Tabler "logout": an arrow leaving an enclosure — releasing from a group.
  release: <><path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5" /><path d="M9 8l4 4-4 4" /><path d="M13 12H3" /></>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
};

export default function Icon({ name, size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
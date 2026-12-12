import type { ReactNode } from 'react'

const paths = {
  search: <><circle cx="10.5" cy="10.5" r="6.3"/><path d="m15.2 15.2 5 5"/></>,
  compass: <><circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5Z"/></>,
  knowledge: <><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h5"/></>,
  library: <><rect x="3" y="5" width="4" height="14" rx="1"/><path d="M10 5v14m3-13 4-1 4 13-4 1z"/></>,
  modules: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  graph: <><circle cx="5" cy="12" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m7 11 9-5m-9 7 9 5"/></>,
  memory: <><path d="M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2"/></>,
  web: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  news: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h5v4H7zM15 8h2m-2 4h2M7 16h10"/></>,
  papers: <><path d="m2 9 10-5 10 5-10 5zM6 12v4q6 5 12 0v-4"/></>,
  rss: <><circle cx="5" cy="19" r="1"/><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/></>,
  layers: <><path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
  plus: <path d="M12 5v14M5 12h14"/>, down: <path d="m7 10 5 5 5-5"/>,
  send: <path d="M12 20V5m-7 7 7-7 7 7"/>, close: <path d="m6 6 12 12M6 18 18 6"/>,
  settings: <><path d="M3 7h7m4 0h7M3 17h11m4 0h3"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/></>,
  trends: <path d="m3 17 6-6 4 3 7-9m-6 0h6v6"/>,
  answer: <path d="M4 4h16v12H9l-5 4zM8 8h8m-8 4h5"/>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m3 16 5-3 3 2 4-5 6 6"/></>,
  depth: <path d="M5 18v-3m6 3V9m6 9V4"/>,
  arrow: <path d="m7 17 10-10M7 7h10v10"/>,
  check: <path d="m4 12 5 5L20 6"/>, copy: <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V3H4v13h1"/></>,
  trash: <><path d="M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></>,
  upload: <><path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/></>,
  shield: <><path d="m12 3 8 3v5q0 6-8 10-8-4-8-10V6z"/><path d="m8 12 3 3 5-6"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof paths
export function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

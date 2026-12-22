/** Icons drawn like tape on the floor: 24 px grid, butt ends, sharp joints. */
const PATHS = {
  back: 'M20 12H5M11 5l-7 7 7 7',
  next: 'M9 4l8 8-8 8',
  prev: 'M15 4l-8 8 8 8',
  up: 'M4 15l8-8 8 8',
  down: 'M4 9l8 8 8-8',
  close: 'M5 5l14 14M19 5L5 19',
  check: 'M4 12.5l5.5 5.5L20 6.5',
  plus: 'M12 4v16M4 12h16',
  minus: 'M4 12h16',
  search: 'M15.5 15.5L21 21M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Z',
  random: 'M3 7h4l9 10h5M3 17h4l2.6-2.9M13.4 9.9L16 7h5M18 4l3 3-3 3M18 14l3 3-3 3',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  warning: 'M12 3.5L22 20.5H2zM12 10v5M12 16.8v1.7',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v6M12 7v2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5.5l3.5 2',
  keyboard: 'M2 6h20v12H2zM5.5 10h2M9.5 10h2M13.5 10h2M17 10h1.5M7.5 14h9',
  pad: 'M7 7h10c3 0 4.5 3 5 8.5.2 2.2-2.6 3-3.8 1.2L16.5 14h-9l-1.7 2.7C4.6 18.5 1.8 17.7 2 15.5 2.5 10 4 7 7 7ZM8 9.3v3.4M6.3 11h3.4M15 10h1.5M16.5 12.2H18',
  touch: 'M9 12V5.5a1.5 1.5 0 0 1 3 0V11l5 1.3c1.3.3 2 1.2 1.9 2.5l-.5 3.7c-.2 1.5-1 2.5-2.5 2.5H11.5c-1 0-1.7-.4-2.3-1.2L5.5 15c-1-1.6.8-3 2.2-1.9L9 14.2',
  users: 'M8.5 4.5a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4ZM2.5 20c0-4 2.3-6.2 6-6.2s6 2.2 6 6.2M15.5 4.9a3 3 0 0 1 0 5.6M17 14.2c2.8.6 4.5 2.6 4.5 5.8',
  online: 'M12 17.5v3M4 9.5c4.5-4.3 11.5-4.3 16 0M7.3 13.3c2.7-2.6 6.7-2.6 9.4 0',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  camera: 'M3 7h12v10H3zM15 10.5l6-3v9l-6-3',
  sound: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9c1.5 1.7 1.5 4.3 0 6M18.5 6.5c3 3 3 8 0 11',
  display: 'M3 5h18v11H3zM8 20h8M12 16v4',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  bolt: 'M13 3L5 13.5h6L10 21l9-11.5h-6.5z',
  shield: 'M4 4h16v7a8 8 0 0 1-8 9 8 8 0 0 1-8-9z',
  star: 'M12 3l2.7 6 6.3.7-4.7 4.3 1.3 6.5L12 17.2 6.4 20.5 7.7 14 3 9.7 9.3 9z',
  trophy: 'M7 4h10v6a5 5 0 0 1-10 0zM7 6H3.5v1.5A3.5 3.5 0 0 0 7 11M17 6h3.5v1.5A3.5 3.5 0 0 1 17 11M12 15v3.5M8 20h8',
  face: 'M12 3.5c-3.5 0-5.5 2.5-5.5 6.5S9 18 12 18s5.5-4 5.5-8-2-6.5-5.5-6.5ZM6.5 9.5C9 9.5 11 8.5 12 6.5c1 2 3 3 5.5 3M9.5 14.2c1.5 1 3.5 1 5 0',
  compare: 'M4 5h6v14H4zM14 5h6v14h-6zM6 9h2M6 12.5h2M16 9h2M16 12.5h2',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z',
  reset: 'M5 5v5h5M5.5 10A7.5 7.5 0 1 1 5 14.5',
  whistle: 'M3 9h10l8-3v4l-5 1.5a6 6 0 1 1-10.9.5H3z',
  goal: 'M3 20V6h18v14M3 11h18M3 15.5h18M8 6v14M12.5 6v14M17 6v14',
  glove: 'M7 21v-6L4.5 11.5c-1-1.7 1-2.9 2.2-1.5L8 11.5V5a1.3 1.3 0 0 1 2.6 0v5V3.8a1.3 1.3 0 0 1 2.6 0V10 4.8a1.3 1.3 0 0 1 2.6 0V11 7.3a1.3 1.3 0 0 1 2.6 0V15l-1.4 3v3z',
  lock: 'M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3',
  signal: 'M4 20v-4M9.5 20v-8M15 20V8M20.5 20V4',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h2M3 12h2M3 18h2',
  hand: 'M12 21c-4 0-6-2-6-6V9M9 12V4.5M12 11.5V3.5M15 12V5M18 13V8',
  leave: 'M14 4H4v16h10M10 12h11M17 8l4 4-4 4',
  half: 'M12 3a9 9 0 0 0 0 18zM12 3a9 9 0 0 1 0 18',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = '1.25rem', class: cls, label }: { name: IconName; size?: string | number; class?: string; label?: string }) {
  return (
    <svg class={cls} width={size} height={size} viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2.25" stroke-miterlimit="10"
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} style={{ flex: 'none' }}>
      <path d={PATHS[name]} />
    </svg>
  );
}

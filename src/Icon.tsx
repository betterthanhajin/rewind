const paths = {
  note: 'M5 3.5h14A1.5 1.5 0 0 1 20.5 5v10L15 20.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z M15 20.5v-4a1.5 1.5 0 0 1 1.5-1.5h4 M8 8h8 M8 12h5',
  folder: 'M3 7V5.5A1.5 1.5 0 0 1 4.5 4H9l2.5 3h8A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V7z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-4',
  search: 'M20.5 20.5 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
  pin: 'm15 3 6 6-2.5 1-4 5 .5 3-1 1-9-9 1-1 3 .5 5-4z M9.5 14.5 3 21',
  close: 'm6 6 12 12M6 18 18 6',
  settings: 'M10 3h4l.6 2.2 2.1 1.2 2.2-.6 2 3.5-1.6 1.6v2.2l1.6 1.6-2 3.5-2.2-.6-2.1 1.2L14 21h-4l-.6-2.2-2.1-1.2-2.2.6-2-3.5 1.6-1.6v-2.2L3.1 9.3l2-3.5 2.2.6 2.1-1.2z M15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0',
  chat: 'M4 20.5V17a3.5 3.5 0 0 1-1-2.5V7.8A3.8 3.8 0 0 1 6.8 4h10.4A3.8 3.8 0 0 1 21 7.8v6.4a3.8 3.8 0 0 1-3.8 3.8H9z',
  history: 'M3 4v5h5M3.6 9a9 9 0 1 1 .3 7 M12 7v5l3.5 2',
  down: 'm6 9 6 6 6-6',
  arrow: 'M6 18 18 6M8 6h10v10',
  lock: 'M6 10h12a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 18 21H6a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 6 10 M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
};

export function Icon({ name, size = 18, filled = false }: {
  name: keyof typeof paths; size?: number; filled?: boolean;
}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

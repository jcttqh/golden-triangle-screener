const paths = {
  user:'M20 21v-2a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  star:'M12 2.6l3 6.1 6.7 1-4.85 4.7L18 21l-6-3.15L6 21l1.15-6.6-4.85-4.7 6.7-1z',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  upload:'M12 15V3m-5 5 5-5 5 5M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',
  export:'M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  down:'m6 9 6 6 6-6', upRight:'M6 18 18 6M7 6h11v11',
  refresh:'M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6m-5 4a8 8 0 0 0 14 3l3-3m0 6v-6h-6',
  reset:'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  sliders:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h6m4 0h8M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m-4 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0zm-2 5.5 5 5',
  close:'M6 6l12 12M6 18 18 6', plus:'M5 12h14M12 5v14', minus:'M5 12h14',
  scan:'M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3m-8 0H5q-2 0-2-2v-3M3 12h18',
  sort:'M7 20V4L3 8m4-4 4 4m6-4v16l4-4m-4 4-4-4',
  check:'m5 12 4.4 4.4L19 7', arrow:'m9 6 6 6-6 6',back:'m15 6-6 6 6 6',
  copy:'M9 9h12v12H9zM15 6V3H3v12h3',info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  rise:'M2 17l7-7 4 4 8-9m-6 0h6v6', fall:'M2 7l7 7 4-4 8 9m-6 0h6v-6',
  zone:'M4 5h16M4 19h16M7 15l4-5 3 3 4-4',
  vol:'M4 20v-6m5 6V9m6 11V4m5 16V7', chevrons:'M8 9l4-4 4 4M8 15l4 4 4-4',
}
export function icon(id) {
  return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[id]+'"/></svg>'
}

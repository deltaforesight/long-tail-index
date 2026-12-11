// The same palette as the web app (web/style.css).
export const color = {
  background: '#0d0d13',
  panel: '#15151d',
  surface: '#1c1c27',
  raised: '#232330',
  line: '#2a2a38',
  lineStrong: '#3a3a4c',
  track: '#262633',
  text: '#f4f3f8',
  muted: '#a3a1b5',
  faint: '#77758a',
  violet: '#b79cff',
  violetInk: '#1b102f',
  mint: '#6fe3ae',
  mintInk: '#0c2a1d',
  rose: '#ff8fa3',
  roseInk: '#35101a',
  amber: '#ffc27a',
} as const

export const legColors = ['#b79cff', '#ffc27a', '#6fe3ae', '#7fb2ff', '#ff9ecb'] as const

export const toneColor = (tone: 'positive' | 'negative' | '' | 'warning') =>
  tone === 'positive' ? color.mint : tone === 'negative' ? color.rose : tone === 'warning' ? color.amber : color.text

// The web app's charts (web/chart.mjs), drawn with react-native-svg and touch instead of a pointer.
import { memo, useMemo, useRef, useState } from 'react'
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg'
import { tick } from '@/lib/haptics'
import { color } from '@/lib/theme'
import { lossMove, profitMove } from '@/shared/chain'
import { percent } from '@/shared/format'
import { payoff, type SeriesPoint } from '@/shared/index-math'

const round = (value: number) => Math.round(value * 10) / 10
const path = (xs: number[], ys: number[]) => xs.map((x, i) => (i ? 'L' : 'M') + round(x) + ' ' + round(ys[i])).join('')

function niceStep(span: number, target: number) {
  const raw = span / target
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= raw) ?? raw
}

export function useWidth() {
  const [width, setWidth] = useState(0)
  const onLayout = (event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width))
  return [width, onLayout] as const
}

export type ChartLine = { color: string; label: string; hidden: boolean }
const HEIGHT = 210
const PAD = { top: 14, right: 50, bottom: 24, left: 4 }

type Geometry = { xs: number[]; main: number[]; low: number; high: number; y: (value: number) => number }
function geometry(points: SeriesPoint[], lines: ChartLine[], width: number): Geometry {
  const shown = lines.map((line, index) => ({ ...line, index })).filter((line) => !line.hidden)
  let low = 0
  let high = 0
  for (const point of points) {
    low = Math.min(low, point.value, ...shown.map((line) => point.legs[line.index]))
    high = Math.max(high, point.value, ...shown.map((line) => point.legs[line.index]))
  }
  const span = Math.max(high - low, 0.004)
  low -= span * 0.08
  high += span * 0.08
  const first = points[0].time
  const last = points[points.length - 1].time
  const x = (time: number) => PAD.left + ((time - first) / (last - first)) * (width - PAD.left - PAD.right)
  const y = (value: number) => PAD.top + ((high - value) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom)
  return { xs: points.map((point) => x(point.time)), main: points.map((point) => y(point.value)), low, high, y }
}

const Plot = memo(function Plot({
  points,
  lines,
  hours,
  width,
}: {
  points: SeriesPoint[]
  lines: ChartLine[]
  hours: number
  width: number
}) {
  const { xs, main, low, high, y } = geometry(points, lines, width)
  const up = points[points.length - 1].value >= 0
  const stroke = up ? color.mint : color.rose
  const step = niceStep(high - low, 4)
  // As many decimals as the step needs: a 2.5% grid must not read +3%, +5%, +8%.
  const decimals =
    [0, 1, 2].find((digits) => Number.isInteger(Math.round(step * 100 * 10 ** digits * 1000) / 1000)) ?? 2
  const ticks: number[] = []
  for (let value = Math.ceil(low / step) * step; value <= high; value += step) ticks.push(value)
  const first = points[0].time
  const last = points[points.length - 1].time
  const format: Intl.DateTimeFormatOptions =
    hours <= 48 ? { hour: '2-digit', minute: '2-digit', hour12: false } : { month: 'short', day: 'numeric' }
  const labels = [0, 1, 2].map((i) => first + ((last - first) * (i + 0.5)) / 3)
  const end = xs.length - 1
  return (
    <Svg width={width} height={HEIGHT}>
      <Defs>
        <LinearGradient id="area" x1="0" x2="0" y1="0" y2="1">
          <Stop offset="0" stopColor={stroke} stopOpacity={0.28} />
          <Stop offset="1" stopColor={stroke} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {ticks.map((value) => {
        const zero = Math.abs(value) < step / 1000
        return (
          <Line
            key={'grid' + value}
            x1={PAD.left}
            x2={width - PAD.right}
            y1={round(y(value))}
            y2={round(y(value))}
            stroke={zero ? color.lineStrong : color.line}
            strokeWidth={1}
            strokeDasharray={zero ? undefined : '2 4'}
          />
        )
      })}
      {ticks.map((value) => (
        <SvgText
          key={'tick' + value}
          x={width - PAD.right + 6}
          y={round(y(value)) + 4}
          fill={color.faint}
          fontSize={11}
        >
          {percent(Math.abs(value) < step / 1000 ? 0 : value, decimals)}
        </SvgText>
      ))}
      {labels.map((time) => (
        <SvgText
          key={'time' + time}
          x={round(PAD.left + ((time - first) / (last - first)) * (width - PAD.left - PAD.right))}
          y={HEIGHT - 6}
          fill={color.faint}
          fontSize={11}
          textAnchor="middle"
        >
          {new Date(time * 1000).toLocaleString([], format)}
        </SvgText>
      ))}
      {lines.map((line, i) =>
        line.hidden ? null : (
          <Path
            key={line.label}
            d={path(
              xs,
              points.map((point) => y(point.legs[i])),
            )}
            stroke={line.color}
            strokeWidth={1.2}
            strokeOpacity={0.7}
            fill="none"
          />
        ),
      )}
      <Path
        d={path(xs, main) + `L${round(xs[end])} ${round(y(0))}L${round(xs[0])} ${round(y(0))}Z`}
        fill="url(#area)"
      />
      <Path d={path(xs, main)} stroke={stroke} strokeWidth={2.2} fill="none" strokeLinejoin="round" />
      <Circle cx={round(xs[end])} cy={round(main[end])} r={3.5} fill={stroke} />
    </Svg>
  )
}, samePlot)

function samePlot(
  before: { points: SeriesPoint[]; lines: ChartLine[]; hours: number; width: number },
  after: { points: SeriesPoint[]; lines: ChartLine[]; hours: number; width: number },
) {
  return (
    before.points === after.points &&
    before.hours === after.hours &&
    before.width === after.width &&
    JSON.stringify(before.lines) === JSON.stringify(after.lines)
  )
}

// Drag sideways across the chart to read any hour; up-and-down drags still scroll the page.
export function LineChart({
  points,
  lines,
  hours,
  onScrub,
}: {
  points: SeriesPoint[]
  lines: ChartLine[]
  hours: number
  onScrub: (index: number | null) => void
}) {
  const [width, onLayout] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  // Enough points for the width of a phone: a 90-day window has 2,160 hourly points.
  const drawn = useMemo(() => {
    const stride = Math.max(1, Math.ceil(points.length / 360))
    const kept = points.map((_, index) => index).filter((index) => index % stride === 0 || index === points.length - 1)
    return { indexes: kept, points: kept.map((index) => points[index]) }
  }, [points])
  const start = useRef({ x: 0, y: 0 })
  const shape = width > 0 && drawn.points.length > 1 ? geometry(drawn.points, lines, width) : null
  const move = (x: number) => {
    if (!shape) return
    let nearest = 0
    for (let i = 1; i < shape.xs.length; i++)
      if (Math.abs(shape.xs[i] - x) < Math.abs(shape.xs[nearest] - x)) nearest = i
    if (nearest === at) return
    tick()
    setAt(nearest)
    onScrub(drawn.indexes[nearest])
  }
  const clear = () => {
    setAt(null)
    onScrub(null)
  }
  const mark =
    shape && at !== null && at < shape.xs.length ? { x: round(shape.xs[at]), y: round(shape.main[at]) } : null
  return (
    <View onLayout={onLayout} style={{ height: HEIGHT }}>
      {shape ? <Plot points={drawn.points} lines={lines} hours={hours} width={width} /> : null}
      {mark ? (
        <Svg width={width} height={HEIGHT} style={StyleSheet.absoluteFill}>
          <Line x1={mark.x} x2={mark.x} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke={color.muted} strokeWidth={1} />
          <Circle cx={mark.x} cy={mark.y} r={5} fill={color.text} />
        </Svg>
      ) : null}
      {/* The touch target sits over the drawing, so positions are measured from the chart's own edge. */}
      <View
        style={StyleSheet.absoluteFill}
        onTouchStart={(event) => {
          start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }
        }}
        onStartShouldSetResponder={() => false}
        onMoveShouldSetResponder={(event) => {
          const dx = Math.abs(event.nativeEvent.pageX - start.current.x)
          const dy = Math.abs(event.nativeEvent.pageY - start.current.y)
          return dx > 6 && dx > dy * 1.4
        }}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => move(event.nativeEvent.locationX)}
        onResponderMove={(event) => move(event.nativeEvent.locationX)}
        onResponderRelease={clear}
        onResponderTerminate={clear}
        testID="chart"
      />
    </View>
  )
}

export const Sparkline = memo(function Sparkline({ values }: { values: number[] }) {
  const width = 64
  const height = 24
  if (values.length < 2) return <View style={{ width, height }} />
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || 1
  const xs = values.map((_, i) => 1 + (i / (values.length - 1)) * (width - 2))
  const ys = values.map((value) => 2 + ((high - value) / span) * (height - 4))
  const positive = values[values.length - 1] >= values[0]
  return (
    <Svg width={width} height={height}>
      <Path d={path(xs, ys)} stroke={positive ? color.mint : color.rose} strokeWidth={1.5} fill="none" />
    </Svg>
  )
})

// Profit and loss against the index move for the current ticket, with both caps visible.
export function PayoffChart({ long, leverage }: { long: boolean; leverage: number }) {
  const [width, onLayout] = useWidth()
  const height = 116
  const pad = { top: 8, right: 4, bottom: 20, left: 4 }
  const span = Math.min(1, profitMove(leverage) * 1.15)
  const moves = [
    -span,
    -(long ? lossMove(leverage) : profitMove(leverage)),
    0,
    long ? profitMove(leverage) : lossMove(leverage),
    span,
  ]
  const values = moves.map((move) => payoff(move, { long, leverage, margin: 1 }))
  const cap = Math.max(...values)
  const x = (move: number) => pad.left + ((move + span) / (2 * span)) * (width - pad.left - pad.right)
  const y = (value: number) => pad.top + ((cap - value) / (cap + 1)) * (height - pad.top - pad.bottom)
  const xs = moves.map(x)
  const ys = values.map(y)
  const zero = y(0)
  const gain = long ? [2, 3, 4] : [0, 1, 2]
  const loss = long ? [0, 1, 2] : [2, 3, 4]
  const region = (indexes: number[]) =>
    path(
      indexes.map((i) => xs[i]),
      indexes.map((i) => ys[i]),
    ) + `L${round(xs[indexes[indexes.length - 1]])} ${round(zero)}L${round(xs[indexes[0]])} ${round(zero)}Z`
  // Each cap is labelled in the corner the payoff line does not pass through.
  const left = { x: pad.left + 2, textAnchor: 'start' as const }
  const right = { x: width - pad.right - 2, textAnchor: 'end' as const }
  return (
    <View onLayout={onLayout} style={{ height }}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          <Path d={region(gain)} fill={color.mint} fillOpacity={0.16} />
          <Path d={region(loss)} fill={color.rose} fillOpacity={0.16} />
          <Line
            x1={pad.left}
            x2={width - pad.right}
            y1={round(y(cap))}
            y2={round(y(cap))}
            stroke={color.mint}
            strokeOpacity={0.6}
            strokeDasharray="3 4"
          />
          <Line
            x1={pad.left}
            x2={width - pad.right}
            y1={round(y(-1))}
            y2={round(y(-1))}
            stroke={color.rose}
            strokeOpacity={0.6}
            strokeDasharray="3 4"
          />
          <Line x1={pad.left} x2={width - pad.right} y1={round(zero)} y2={round(zero)} stroke={color.lineStrong} />
          <Line
            x1={round(x(0))}
            x2={round(x(0))}
            y1={pad.top}
            y2={height - pad.bottom}
            stroke={color.line}
            strokeDasharray="2 4"
          />
          <Path d={path(xs, ys)} stroke={color.text} strokeWidth={2} fill="none" strokeLinejoin="round" />
          {leverage > 1
            ? [1, 3].map((i) => <Circle key={i} cx={round(xs[i])} cy={round(ys[i])} r={2.6} fill={color.text} />)
            : null}
          <SvgText {...(long ? left : right)} y={round(y(cap)) + 13} fill={color.mint} fontSize={11}>
            Profit cap
          </SvgText>
          <SvgText {...(long ? right : left)} y={round(y(-1)) - 5} fill={color.rose} fontSize={11}>
            Loss cap −100%
          </SvgText>
          <SvgText x={pad.left} y={height - 5} fill={color.faint} fontSize={11}>
            {`−${(span * 100).toFixed(0)}%`}
          </SvgText>
          <SvgText x={round(x(0))} y={height - 5} fill={color.faint} fontSize={11} textAnchor="middle">
            Index move
          </SvgText>
          <SvgText x={width - pad.right} y={height - 5} fill={color.faint} fontSize={11} textAnchor="end">
            {`+${(span * 100).toFixed(0)}%`}
          </SvgText>
        </Svg>
      ) : null}
    </View>
  )
}

// The time left in the current price round, as a ring that fills up.
export function RoundRing({ progress, size = 28, stroke = 3 }: { progress: number; size?: number; stroke?: number }) {
  const radius = (size - stroke) / 2
  const length = 2 * Math.PI * radius
  const done = Math.max(0, Math.min(1, progress))
  return (
    <Svg width={size} height={size}>
      <Circle cx={size / 2} cy={size / 2} r={radius} stroke={color.track} strokeWidth={stroke} fill="none" />
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        stroke={color.violet}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${length} ${length}`}
        strokeDashoffset={length * (1 - done)}
        fill="none"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </Svg>
  )
}

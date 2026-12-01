import { useEffect, useId, useRef, useState } from 'react'
import { Popover } from '@robert-stackflow/oneui'
import type { LucideIcon } from 'lucide-react'
import { bytes } from './native'

export type RateSample = { time: number; download: number; upload: number }
type Direction = 'download' | 'upload'
type Translate = (english: string, chinese: string) => string
export const rateHistoryDuration = 60_000

function RateChart({
  history,
  direction,
  peak,
  label,
}: {
  history: RateSample[]
  direction: Direction
  peak: number
  label: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current
    if (!node) return
    function draw() {
      if (!node) return
      const context = node.getContext('2d')
      if (!context) return
      const { width, height } = node.getBoundingClientRect()
      const scale = window.devicePixelRatio || 1
      node.width = width * scale
      node.height = height * scale
      context.scale(scale, scale)
      const color = getComputedStyle(node).color
      for (const y of peak ? [height / 2, height - 4] : [height - 4]) {
        context.fillStyle = color
        context.globalAlpha = 0.12
        context.fillRect(4, y, width - 8, 1)
      }
      const end = history[history.length - 1]?.time
      if (end === undefined) return
      context.strokeStyle = color
      context.lineWidth = 1.6
      context.lineJoin = 'round'
      context.globalAlpha = 1
      context.beginPath()
      let last = -Infinity
      let x = 4
      let y = height - 4
      for (const sample of history) {
        x = 4 + (width - 8) * (1 - (end - sample.time) / rateHistoryDuration)
        y = height - 4 - (height - 8) * (sample[direction] / Math.max(peak, 1))
        if (sample.time - last > 3000) context.moveTo(x, y)
        else context.lineTo(x, y)
        last = sample.time
      }
      context.stroke()
      context.fillStyle = color
      context.beginPath()
      context.arc(x, y, 2.4, 0, Math.PI * 2)
      context.fill()
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(node)
    return () => observer.disconnect()
  }, [direction, history, peak])
  return <canvas className="transfer-rate-chart" ref={canvas} role="img" aria-label={label} />
}

export function TransferRate({
  direction,
  title,
  icon: Icon,
  value,
  history,
  iec,
  t,
}: {
  direction: Direction
  title: string
  icon: LucideIcon
  value: number
  history: RateSample[]
  iec: boolean
  t: Translate
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const id = useId()
  useEffect(() => () => clearTimeout(timer.current), [])
  function show() {
    clearTimeout(timer.current)
    setOpen(true)
  }
  function leave() {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (!anchor.current?.matches(':focus-visible')) setOpen(false)
    }, 160)
  }
  const rate = (number: number) => bytes(number, iec) + '/s'
  const peak = Math.max(0, ...history.map((sample) => sample[direction]))
  const average = history.length ? history.reduce((total, sample) => total + sample[direction], 0) / history.length : 0
  return (
    <div className="transfer-status-metric">
      <button
        type="button"
        className="transfer-rate-trigger"
        ref={anchor}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') show()
        }}
        onPointerLeave={leave}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) show()
        }}
        onBlur={leave}
        onClick={show}
      >
        <Icon size={14} aria-hidden="true" />
        <span className="transfer-status-label">{title}</span>
        <span className="transfer-status-value">{rate(value)}</span>
      </button>
      <Popover
        id={id}
        open={open}
        onClose={() => {
          clearTimeout(timer.current)
          setOpen(false)
        }}
        anchor={anchor}
        side="top"
        align="center"
        arrow
        offset={10}
        width={268}
        label={title}
        className="transfer-rate-popover"
      >
        {open && (
          <div
            className="transfer-rate-panel"
            data-idle={history.length > 0 && peak === 0 && value === 0}
            onPointerEnter={show}
            onPointerLeave={leave}
          >
            <div className="transfer-rate-heading">
              <strong>{title}</strong>
              <span>{rate(value)}</span>
            </div>
            {history.length ? (
              <>
                <RateChart
                  history={history}
                  direction={direction}
                  peak={peak}
                  label={title + ' · ' + t('Last 60 seconds', '最近 60 秒')}
                />
                <div className="transfer-rate-range">
                  <span>{t('60 seconds ago', '60 秒前')}</span>
                  <span>{t('Now', '现在')}</span>
                </div>
                {peak > 0 && (
                  <div className="transfer-rate-stats">
                    <span>
                      {t('Peak', '峰值')} <strong>{rate(peak)}</strong>
                    </span>
                    <span>
                      {t('Average', '平均')} <strong>{rate(average)}</strong>
                    </span>
                  </div>
                )}
              </>
            ) : (
              <p className="transfer-rate-empty">{t('Waiting for speed samples', '等待速度采样')}</p>
            )}
          </div>
        )}
      </Popover>
    </div>
  )
}

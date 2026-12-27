import { useEffect, useMemo, useRef, useState } from 'react'
import { rs } from './api'
import { activeSim, clock, levels, onClock, useStore } from './store'

const W = 340, H = 104
/** Where the money was at every minute so far. Drawn once per playback, then uncovered as time passes. */
export default function Flow() {
  const d = useStore(s => s.detail)!, sim = useStore(activeSim)!, holds = useStore(s => s.holds), compare = useStore(s => s.compare)
  const cover = useRef<HTMLDivElement>(null), line = useRef<HTMLDivElement>(null)
  const [hot, setHot] = useState<number | null>(null)
  const rows = useMemo(() => {
    const out: { t: number; gone: number; held: number; moving: number }[] = []
    for (let t = 0; t <= d.window; t += 2) {
      const lv = levels(sim.frames, d.victim, d.loss, t)
      const gone = (lv.ATM ?? 0) + (lv.EXCH ?? 0)
      const held = compare ? 0 : holds.reduce((a, h) => a + (h.t <= t ? lv[h.account] ?? 0 : 0), 0)
      out.push({ t, gone, held, moving: Math.max(0, d.loss - gone - held - Math.max(0, lv[d.victim])) })
    }
    return out
  }, [d, sim, holds, compare])
  const x = (t: number) => (t / d.window) * W, y = (v: number) => H - (v / d.loss) * (H - 4)
  const area = (lo: (r: (typeof rows)[0]) => number, hi: (r: (typeof rows)[0]) => number) => 'M' + rows.map(r => `${x(r.t).toFixed(1)},${y(hi(r)).toFixed(1)}`).join('L') + 'L' + [...rows].reverse().map(r => `${x(r.t).toFixed(1)},${y(lo(r)).toFixed(1)}`).join('L') + 'Z'
  useEffect(() => {
    const draw = () => {
      // Transforms only: the chart itself is never redrawn while playing.
      const p = clock.t / d.window
      if (cover.current) cover.current.style.transform = `scaleX(${1 - p})`
      if (line.current) line.current.style.transform = `translateX(${p * 100}%)`
    }
    draw()
    return onClock(draw)
  }, [d])
  const r = hot === null ? null : rows[Math.round(Math.min(hot, clock.t) / 2)]
  return (
    <div className="flow">
      <h3>Money over time</h3>
      <div className="flow-plot" onPointerMove={e => { const b = e.currentTarget.getBoundingClientRect(); setHot(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * d.window) }} onPointerLeave={() => setHot(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Chart of money still moving, locked and lost over four hours. The amounts for the current minute are listed above.">
          <g stroke="#fff" strokeWidth="1.5">
            <path d={area(r => r.gone + r.held, r => r.gone + r.held + r.moving)} fill="var(--moving)" />
            <path d={area(r => r.gone, r => r.gone + r.held)} fill="var(--safe)" />
            <path d={area(() => 0, r => r.gone)} fill="var(--lost)" />
          </g>
        </svg>
        <div className="cover" ref={cover} /><div className="now-line" ref={line}><i /></div>
        {r && <div className="tip small" style={hot! > d.window / 2 ? { left: 0 } : { right: 0 }}><b>{r.t} min</b>{([['moving', 'Moving', r.moving], ['held', 'Locked', r.held], ['gone', 'Lost', r.gone]] as const).map(([k, n, v]) => <div key={k}><i className={k} />{n}<span>{rs(v)}</span></div>)}</div>}
      </div>
      <div className="ends"><span>Scam happens</span><span>4 hours later</span></div>
    </div>
  )
}

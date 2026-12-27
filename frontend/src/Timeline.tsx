import { useEffect, useMemo, useRef } from 'react'
import { rs, wall, type Frame } from './api'
import { activeSim, clock, mainFrames, nameOf, onClock, useStore } from './store'

const isExit = (id: string) => id === 'ATM' || id === 'EXCH'
export default function Timeline() {
  const d = useStore(s => s.detail)!, sim = useStore(activeSim), called = useStore(s => s.called)
  const playing = useStore(s => s.playing), t = useStore(s => s.t)
  const { toggle, seek } = useStore.getState()
  const bar = useRef<HTMLElement>(null), knob = useRef<HTMLElement>(null)
  // The knob follows the exact clock without going through React.
  useEffect(() => {
    const draw = () => {
      const p = clock.t / d.window
      if (bar.current) bar.current.style.transform = `scaleX(${p})`
      if (knob.current) knob.current.style.transform = `translateX(${p * 100}%)`
    }
    draw()
    return onClock(draw)
  }, [d])
  const main = useMemo(() => (sim ? mainFrames(sim, d.loss) : []), [sim, d])
  let now: Frame | undefined
  for (const f of main) { if (f.t > t) break; now = f }
  const at = (m: number) => `${(m / d.window) * 100}%`
  const marks = useMemo(() => main.filter(f => isExit(f.dst) && (called || f.t <= d.report_at)).map((f, i) => <i key={f.id + i} title={rs(f.stolen > 1 ? f.stolen : f.blocked)} className={f.stolen > 1 ? 'ev out' : 'ev stop'} style={{ left: at(f.t) }} />), [main, called, d])
  const who = (id: string) => nameOf(d, id)
  return (
    <section className="timeline" aria-label="Playback">
      <p className="story">{!now ? 'The victim is about to press send.'
        : now.stolen <= 1 ? <><b className="good">Stopped!</b> {rs(now.blocked)} from {who(now.src)} can’t reach {who(now.dst)}.</>
        : isExit(now.dst) ? <><b className="bad">Lost.</b> {rs(now.stolen)} left {who(now.src)} through {who(now.dst)}.</>
        : <>{rs(now.stolen)} moved from {who(now.src)} to {who(now.dst)}.</>}</p>
      <button className="play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">{playing ? <path d="M4 3h4v14H4zM12 3h4v14h-4z" fill="currentColor" /> : <path d="M6 3v14l11-7z" fill="currentColor" />}</svg>
      </button>
      <div className="clock"><b>{Math.floor(t)} min</b><span>after the scam, {wall(d.clock, t)}</span></div>
      <div className="scrub">
        <div className="track" aria-hidden="true">
          <i className="done" ref={bar} />{marks}
          {called && <em style={{ left: at(d.report_at) }}>Victim calls</em>}
          <i className="slide" ref={knob}><i className="knob" /></i>
        </div>
        <input type="range" id="scrub" min={0} max={d.window} step={0.5} value={t} onChange={e => seek(+e.target.value)} aria-label="Minutes after the scam" />
      </div>
    </section>
  )
}

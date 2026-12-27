import { useEffect, useRef, useState } from 'react'
import Icon, { type IconName } from './Icon'
import { api, pct, tail, type Entry, type Metrics, type Row } from './api'

const LINES = [
  { key: 'lasthop', name: 'LastHop', color: '#1d5fd0' },
  { key: 'blanket', name: 'Lock everyone', color: '#d9731a' },
  { key: 'first', name: 'Lock first account', color: '#0b8a6a' },
] as const

function Lines({ rows, field, fmt, max, title, nudge = {} }: { rows: Row[]; field: 'recovered' | 'innocent_accounts'; fmt: (v: number) => string; max: number; title: string; nudge?: Record<string, number> }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(560), [hot, setHot] = useState<number | null>(null)
  useEffect(() => {
    const ro = new ResizeObserver(e => setW(e[0].contentRect.width))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const delays = [...new Set(rows.map(r => r.delay))].sort((a, b) => a - b)
  const small = w < 460, L = 42, R = small ? 14 : 138, T = 12, B = 34, h = 300
  const x = (d: number) => L + (d / 90) * (w - L - R), y = (v: number) => T + (1 - v / max) * (h - T - B)
  const get = (k: string, d: number) => rows.find(r => r.policy === k && r.delay === d)!
  const nearest = (px: number) => delays.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a))
  return (
    <figure>
      <figcaption>{title}</figcaption>
      <div className="legend">{LINES.map(l => <span key={l.key}><i style={{ background: l.color }} />{l.name}</span>)}</div>
      <div ref={box} className="plot" onPointerMove={e => setHot(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={() => setHot(null)}>
        <svg width={w} height={h} role="img" aria-label={title + '. The table below has every value.'}>
          {[0, 0.25, 0.5, 0.75, 1].map(g => <g key={g}><line x1={L} x2={w - R} y1={y(g * max)} y2={y(g * max)} stroke={g ? '#e3eaf1' : '#7d8fa1'} /><text x={L - 8} y={y(g * max) + 4} textAnchor="end">{fmt(g * max)}</text></g>)}
          {delays.filter(d => !small || ![5, 20, 45].includes(d)).map(d => <text key={d} x={x(d)} y={h - 12} textAnchor="middle">{d}</text>)}
          {hot !== null && <line x1={x(hot)} x2={x(hot)} y1={T} y2={h - B} stroke="#7d8fa1" />}
          {LINES.map(l => <g key={l.key}>
            <polyline fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" points={delays.map(d => `${x(d)},${y(get(l.key, d)[field])}`).join(' ')} />
            {delays.filter(d => d === hot || d === 90).map(d => <circle key={d} cx={x(d)} cy={y(get(l.key, d)[field])} r={4.5} fill={l.color} stroke="#fff" strokeWidth={2} />)}
            {!small && <text className="end" x={x(90) + 11} y={y(get(l.key, 90)[field]) + 4 + (nudge[l.key] ?? 0)}>{l.name}</text>}
          </g>)}
        </svg>
        {hot !== null && <div className="tip" style={{ left: Math.min(x(hot) + 12, w - 190) }}><b>Victim calls after {hot} min</b>{LINES.map(l => <div key={l.key}><i style={{ background: l.color }} />{l.name}<span>{fmt(get(l.key, hot)[field])}</span></div>)}</div>}
      </div>
      <p className="axis">Minutes until the victim calls</p>
    </figure>
  )
}

export function Evidence() {
  const [m, setM] = useState<Metrics | null>(null), [err, setErr] = useState(false)
  useEffect(() => { api.metrics().then(setM, () => setErr(true)) }, [])
  if (err) return <main className="page"><p className="err" role="alert">The test results could not be loaded. Run the training step, then reload.</p></main>
  if (!m) return <main className="page"><p>Loading results…</p></main>
  const at = (p: string, d: number) => m.backtest.find(r => r.policy === p && r.delay === d)!
  const a = at('lasthop', 60), b = at('blanket', 60), f = at('first', 60)
  const delays = [...new Set(m.backtest.map(r => r.delay))]
  return (
    <main className="page">
      <h1>LastHop saves almost as much as locking everyone, and hurts far fewer innocent people</h1>
      <p className="lead">We tested three ways of responding on {a.cases} simulated scams the AI had never seen.</p>
      <div className="facts">
        <div><b>{pct(a.recovered)}</b><span>of the stolen money is saved when the victim calls after an hour. Locking everyone saves {pct(b.recovered)}. Locking only the first account saves {pct(f.recovered)}.</span></div>
        <div><b>{a.innocent_accounts.toFixed(2)}</b><span>innocent accounts are affected per scam. Locking everyone affects {b.innocent_accounts.toFixed(2)}.</span></div>
        <div><b>{pct(m.recall_at_1_in_1000)}</b><span>of payments into scammers’ accounts are spotted, while 1 in 1,000 normal payments is flagged by mistake.</span></div>
      </div>
      <div className="charts">
        <Lines rows={m.backtest} field="recovered" fmt={pct} max={1} title="How much stolen money is saved" nudge={{ lasthop: 9, blanket: -5 }} />
        <Lines rows={m.backtest} field="innocent_accounts" fmt={v => v.toFixed(1)} max={2} title="Innocent accounts affected per scam" nudge={{ lasthop: -4, first: -2 }} />
      </div>
      <details><summary>See every number</summary><div className="scroll"><table><thead><tr><th>Victim calls after</th>{LINES.map(l => <th key={l.key} colSpan={2}>{l.name}</th>)}</tr><tr><th />{LINES.map(l => [<th key={l.key + 1}>Saved</th>, <th key={l.key + 2}>Innocent</th>])}</tr></thead><tbody>{delays.map(d => <tr key={d}><td>{d} min</td>{LINES.map(l => [<td key={l.key + 1}>{(at(l.key, d).recovered * 100).toFixed(1)}%</td>, <td key={l.key + 2}>{at(l.key, d).innocent_accounts.toFixed(2)}</td>])}</tr>)}</tbody></table></div></details>
      <section className="how"><h2>How it decides</h2><ol>{([['search', 'Follow', 'It traces the stolen share of every balance, payment by payment.'], ['eye', 'Judge', 'An AI checks 16 signs, such as how quickly money moves on, to tell scam accounts from innocent ones.'], ['scale', 'Weigh', 'It picks the accounts that save the most money and disturb the fewest innocent people.'], ['lock', 'Ask', 'A person approves, and only the stolen money is locked.']] as [IconName, string, string][]).map(([ic, a, b]) => <li key={a}><i><Icon n={ic} s={24} /></i><h3>{a}</h3><p>{b}</p></li>)}</ol></section>
      <section className="limits"><h2>What this doesn’t prove</h2>
        <ul><li>All results come from simulated banks. Real scammers will behave differently, so the AI must be retrained and tested on a bank’s own data.</li><li>The test assumes one view across every bank and a hold that takes effect in two minutes. Both need agreements that do not exist everywhere.</li><li>LastHop recommends and a person approves. It never places a hold on its own.</li></ul>
      </section>
    </main>
  )
}

export function Log() {
  const [d, setD] = useState<{ intact: boolean; entries: Entry[] } | null>(null), [err, setErr] = useState(false)
  useEffect(() => { api.audit().then(setD, () => setErr(true)) }, [])
  return (
    <main className="page">
      <h1>History</h1>
      <p className="lead">Every time someone locks accounts, it is recorded here. If anyone edits a record later, it will show.</p>
      {err ? <p className="err" role="alert">The history could not be loaded.</p> : !d ? <p>Loading history…</p> : !d.entries.length ? <p className="empty">Nothing yet. Lock some accounts in the demo and it will show up here.</p> : <>
        <p className={d.intact ? 'seal ok' : 'seal broken'}>{d.intact ? 'Checked: no record has been changed' : 'Warning: a record has been changed'}</p>
        <div className="scroll"><table className="log"><thead><tr><th>When</th><th>Case</th><th>Approved by</th><th>Accounts locked</th><th>Security code</th></tr></thead><tbody>{d.entries.map(e => <tr key={e.n} className={e.valid ? '' : 'bad-row'}><td>{new Date(e.at).toLocaleString()}</td><td>{e.case}, minute {Math.round(e.minute)}</td><td>{e.officer}</td><td>{e.accounts.map(tail).join(', ')}</td><td><code>{e.hash.slice(0, 12)}</code>{!e.valid && ' altered'}</td></tr>)}</tbody></table></div></>}
    </main>
  )
}

import { useState } from 'react'
import { pct, reason, rs, type Order, type PlanHold, type Spared } from './api'
import Flow from './Flow'
import Icon, { type IconName } from './Icon'
import { activeSim, heldAt, letter, levels, mainFrames, nameOf, useStore } from './store'

function Whereabouts() {
  const s = useStore()
  const d = s.detail!, sim = activeSim(s)!
  const lv = levels(sim.frames, d.victim, d.loss, s.t)
  let gone = 0, held = 0
  for (const [a, v] of Object.entries(lv)) {
    if (a === 'ATM' || a === 'EXCH') gone += v
    else if (a !== d.victim && heldAt(s, a)) held += v
  }
  const moving = Math.max(0, d.loss - gone - held - Math.max(0, lv[d.victim]))
  const rows: [string, string, number][] = [['moving', 'Still moving', moving], ['held', 'Locked and safe', held], ['gone', 'Lost', gone]]
  return (
    <div className="where">
      <h2><span>Where is the money now?</span><b>{rs(d.loss)} stolen</b></h2>
      <div className="bar" aria-hidden="true">{rows.map(([k, , v]) => <i key={k} className={k} style={{ flexGrow: v / d.loss }} />)}</div>
      <dl>{rows.map(([k, n, v]) => <div key={k}><dt><i className={'dot ' + k} />{n}</dt><dd>{rs(v)}</dd></div>)}</dl>
    </div>
  )
}

function Steps({ now }: { now: number }) {
  return <ol className="steps">{([['Watch', 'eye'], ['Lock', 'lock'], ['Result', 'flag']] as [string, IconName][]).map(([n, ic], i) => <li key={n} className={i < now ? 'past' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}><i><Icon n={ic} s={17} /></i>{n}</li>)}</ol>
}

/** The last few payments, newest first. */
function Feed() {
  const d = useStore(s => s.detail)!
  const sim = useStore(activeSim)!
  const list = mainFrames(sim, d.loss)
  const n = useStore(s => { let i = 0; while (i < list.length && list[i].t <= s.t) i++; return i })
  if (!n) return null
  return (
    <div className="feed"><h3>Latest activity</h3><ul>{list.slice(Math.max(0, n - 4), n).reverse().map((f, i) => {
      const stop = f.stolen <= 1, out = f.dst === 'ATM' || f.dst === 'EXCH'
      const place = f.dst === 'ATM' ? 'Cash machine' : f.dst === 'EXCH' ? 'Crypto exchange' : nameOf(d, f.dst)
      return <li key={f.id + f.dst + (n - i)}><i className={stop ? 'held' : out ? 'gone' : 'moving'}><Icon n={stop ? 'lock' : out ? 'cash' : 'arrow'} s={17} /></i><span><b>{f.src === d.victim ? 'Victim' : nameOf(d, f.src)}</b> to {place}<small>{stop ? 'Stopped' : out ? 'Lost' : 'Moved'} at {Math.floor(f.t)} min</small></span><b>{rs(stop ? f.blocked : f.stolen)}</b></li>
    })}</ul></div>
  )
}

const verdict = (p: number): [string, string] => (p > 0.85 ? ['Very likely a scam account', 'hi'] : p > 0.5 ? ['Probably a scam account', 'mid'] : ['May be innocent', 'lo'])

function Row({ x, hold }: { x: PlanHold | Spared; hold?: boolean }) {
  const d = useStore(s => s.detail)!, open = useStore(s => s.selected === x.account), on = useStore(s => s.picked.has(x.account))
  const { pick, select } = useStore.getState()
  const armed = 'armed' in x && x.armed, [say, cls] = verdict(x.p), who = nameOf(d, x.account)
  return (
    <li>
      <div className="line">
        {hold && <input type="checkbox" checked={on} onChange={() => pick(x.account)} aria-label={`Lock ${who}`} />}
        <b className="badge" aria-hidden="true">{letter(d, x.account) || '?'}</b>
        <div className="acc"><b>{armed ? 'No stolen money yet' : rs(x.stolen_now)}</b><span className={'say ' + cls}>{armed ? 'Likely to receive it next' : say}</span></div>
        <button className="link" aria-expanded={open} aria-label={`Why ${who}?`} onClick={() => select(open ? null : x.account)}>{open ? 'Close' : 'Why?'}</button>
      </div>
      {open && <div className="why"><p>{who} is at {x.bank} and ends in {x.account.slice(-4)}. The AI puts the chance that it belongs to a scammer at {x.p > 0.99 ? 'over 99%' : pct(x.p)}, mostly because of these signs:</p><ul>{x.why.map(w => <li key={w.feature} className={w.push > 0 ? 'up' : 'down'}>{reason(w)}<small>{w.push > 0 ? 'Suspicious' : 'Reassuring'}</small></li>)}</ul></div>}
    </li>
  )
}

function PlanView() {
  const p = useStore(s => s.plan)!, n = useStore(s => s.picked.size), care = useStore(s => s.care)
  const { place, replan } = useStore.getState()
  const [officer, setOfficer] = useState(() => localStorage.getItem('officer') ?? '')
  if (!p.holds.length) return <><h2>Nothing more to lock</h2><p>The rest of the money is already locked, too small to chase, or most likely with innocent people.</p></>
  return (
    <>
      <h2>The victim just called. Lock {p.holds.length === 1 ? 'this account' : `these ${p.holds.length} accounts`}?</h2>
      <p>This should save about <b>{rs(p.expected_saved)}</b>. Only the stolen money gets locked.</p>
      <form className="approve" onSubmit={e => { e.preventDefault(); localStorage.setItem('officer', officer); void place(officer.trim()) }}>
        <label htmlFor="officer">Your name, for the record</label>
        <div className="go"><input id="officer" value={officer} onChange={e => setOfficer(e.target.value)} required maxLength={80} pattern=".*\S.*" autoComplete="name" /><button className="big" disabled={!n}>Lock {n} account{n === 1 ? '' : 's'}</button></div>
      </form>
      <ul className="list">{p.holds.map(h => <Row key={h.account} x={h} hold />)}</ul>
      {p.spared.length > 0 && <details><summary>{p.spared.length} account{p.spared.length > 1 ? 's' : ''} to leave alone</summary><p>The amount is too small, or the owner is probably innocent.</p><ul className="list">{p.spared.map(h => <Row key={h.account} x={h} />)}</ul></details>}
      <details><summary>Adjust the advice</summary>
        <label htmlFor="care" className="care">How careful to be with innocent people</label>
        <input id="care" type="range" min={0} max={5} step={0.5} defaultValue={care} onPointerUp={e => void replan(+e.currentTarget.value)} onKeyUp={e => void replan(+e.currentTarget.value)} />
        <div className="ends"><span>Save more money</span><span>Protect more people</span></div>
      </details>
    </>
  )
}

function Orders({ orders }: { orders: Order[] }) {
  const [copied, setCopied] = useState(-1)
  if (!orders.length) return null
  return (
    <details><summary>Messages to send to the banks</summary>
      {orders.map((o, i) => <div key={i}><div className="row"><b>{o.bank}</b><button className="quiet" onClick={() => void navigator.clipboard.writeText(o.text).then(() => setCopied(i))}>{copied === i ? 'Copied' : 'Copy'}</button></div><pre>{o.text}</pre></div>)}
    </details>
  )
}

function Result() {
  const sim = useStore(s => s.sim)!, simulated = useStore(s => s.detail!.simulated)
  const a = sim.outcome, b = sim.without
  const rows: [string, number, number][] = [['Saved', a.recovered, b.recovered], ['Lost as cash or crypto', a.cashed_out, b.cashed_out], ['Left with scammers', a.still_loose, b.still_loose], ['Ended up with innocent people', a.with_innocent, b.with_innocent]]
  return (
    <>
      <div className="score">
        <svg viewBox="0 0 80 80" width="92" height="92" role="img" aria-label={`${pct(a.recovered / a.loss)} saved`}><circle cx="40" cy="40" r="33" /><circle cx="40" cy="40" r="33" className="arc" pathLength={100} strokeDasharray={`${(a.recovered / a.loss) * 100} 100`} /><text x="40" y="46" textAnchor="middle">{pct(a.recovered / a.loss)}</text></svg>
        <div><span>You saved</span><h2>{rs(a.recovered)}</h2></div>
      </div>
      <p>{a.innocent_accounts ? `${a.innocent_accounts} innocent account${a.innocent_accounts > 1 ? 's' : ''} had ${rs(a.innocent_locked)} locked by mistake.` : simulated ? 'No innocent person was affected.' : ''}</p>
      <h3>Lost as cash or crypto</h3>
      <div className="versus">{([['Without LastHop', b.cashed_out, 'gone'], ['With LastHop', a.cashed_out, 'gone']] as const).map(([n, v, c]) => <div key={n}><span>{n}</span><b>{rs(v)}</b><div><i className={c} style={{ width: Math.max(0.5, (v / a.loss) * 100) + '%' }} /></div></div>)}</div>
      <details><summary>See the full breakdown</summary><table><thead><tr><th>After 4 hours</th><th>With</th><th>Without</th></tr></thead><tbody>{rows.map(([n, x, y]) => <tr key={n}><td>{n}</td><td>{rs(x)}</td><td>{rs(y)}</td></tr>)}</tbody></table></details>
    </>
  )
}

export default function Desk() {
  const over = useStore(s => s.t >= s.detail!.window), called = useStore(s => s.called), busy = useStore(s => s.busy)
  const plan = useStore(s => s.plan), held = useStore(s => s.holds.length), compare = useStore(s => s.compare), orders = useStore(s => s.orders)
  const { replan, setCompare, restart, skip } = useStore.getState()
  const done = over && held > 0 && !plan && !busy
  return (
    <aside className={'panel' + (done ? ' finished' : '')} aria-label="What to do">
      <section className="card"><Steps now={done ? 2 : called ? 1 : 0} /></section>
      <section className="card money"><Whereabouts />{!plan && !busy && <Flow />}</section>
      <div className="body card" aria-live="polite" aria-busy={busy}>
        {busy ? <p>Working out which accounts to lock…</p>
          : plan ? <PlanView />
          : done ? <Result />
          : !called ? <><h2>Watch the money move</h2><p>The victim doesn’t know yet. The scammers are splitting the money between accounts so it is hard to follow.</p></>
          : held ? <><h2>{held} account{held > 1 ? 's' : ''} locked</h2><p>Now watch the scammers try to take the money out.</p></>
          : <><h2>Nothing is locked</h2><p>The scammers can still take the money. Ask LastHop what to lock.</p></>}
        {!busy && !plan && !done && <Feed />}
        {!busy && (
          <div className="row acts">
            {called && !plan && !over && !held && <button onClick={() => void replan()}>What should I lock?</button>}
            {called && !plan && !over && held > 0 && <button onClick={skip}>Skip to the result</button>}
            {called && !plan && !over && held > 0 && <button className="quiet" onClick={() => void replan()}>Check for more</button>}
            {done && <button onClick={() => setCompare(!compare)} aria-pressed={compare}>{compare ? 'Show what we saved' : 'Show it without LastHop'}</button>}
            {called && <button className="quiet" onClick={restart}>Start again</button>}
          </div>
        )}
        {!plan && !busy && <Orders orders={orders} />}
      </div>
    </aside>
  )
}

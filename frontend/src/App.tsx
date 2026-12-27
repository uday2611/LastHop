import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, rs } from './api'
import Desk from './Desk'
import Icon, { type IconName } from './Icon'
import { Evidence, Log } from './Evidence'
import Timeline from './Timeline'
import { caseName, useStore } from './store'

const Rig = lazy(() => document.fonts.load('600 20px "Schibsted Grotesk Variable"').then(() => import('./Rig')))

class Safe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  render() { return this.state.bad ? <p className="nogl">This browser can’t draw the 3D view. The panel still shows every account.</p> : this.props.children }
}

/** Moves playback forward. Runs only while playing, with or without the 3D view. */
function usePlayback() {
  const playing = useStore(s => s.playing)
  useEffect(() => {
    if (!playing) return
    let last = performance.now(), id = 0
    const step = (now: number) => {
      id = requestAnimationFrame(step)
      if (now - last < 12) return // about 60 to 80 frames a second is smooth; more only drains the battery
      useStore.getState().tick(Math.max(0, now - last) / 1000)
      last = now
    }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [playing])
}

function Modal({ id, title, close, children }: { id: string; title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onClose={close} aria-labelledby={id}><h2 id={id}>{title}</h2>{children}</dialog>
}
const shut = (e: { currentTarget: Element }) => e.currentTarget.closest('dialog')?.close()

function Help({ close }: { close: () => void }) {
  return (
    <Modal id="help" title="How LastHop works" close={close}>
      <p>A scammer tricks someone into sending money. It then hops through several bank accounts until someone takes it out as cash or crypto. After that it is gone.</p>
      <p>LastHop follows the money and tells you which accounts to lock while it can still be saved.</p>
      <h3>What you see in the 3D view</h3>
      <ul className="key">
        <li><i className="dot moving" /><span><b>Orange</b> is stolen money that is still moving.</span></li>
        <li><i className="dot held" /><span><b>Green</b> is money you locked. It is safe.</span></li>
        <li><i className="dot gone" /><span><b>Red</b> is money that is lost.</span></li>
        <li><i className="glass" /><span><b>Each glass</b> is a bank account. Bigger glasses had more stolen money pass through.</span></li>
      </ul>
      <p>Locking an account only locks the stolen money in it. The owner can still use the rest.</p>
      <p>Drag to look around. Scroll or pinch to zoom.</p>
      <div className="row end"><button onClick={shut}>Got it</button></div>
    </Modal>
  )
}

function Import({ close }: { close: () => void }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const { add, open } = useStore.getState()
  return (
    <Modal id="imp" title="Use your own data" close={close}>
      <form onSubmit={async e => {
        e.preventDefault()
        setBusy(true); setErr('')
        try { const c = await api.upload(new FormData(e.currentTarget)); add(c); await open(c.id); close() }
        catch (x) { setErr(x instanceof TypeError ? 'Can’t reach the LastHop server.' : (x as Error).message) }
        setBusy(false)
      }}>
        <p>Choose a CSV file of payments with the columns id, time, from, to and amount. A few weeks of payments gives better results.</p>
        <label htmlFor="file">CSV file</label>
        <input id="file" name="file" type="file" accept=".csv,text/csv" required />
        <label htmlFor="reported">ID of the scam payment</label>
        <input id="reported" name="reported" required maxLength={500} autoComplete="off" />
        <p className="hint">If there were several, separate the IDs with commas.</p>
        {err && <p className="err" role="alert">{err}</p>}
        <div className="row end"><button type="button" className="quiet" onClick={shut}>Cancel</button><button disabled={busy}>{busy ? 'Reading file…' : 'Open my data'}</button></div>
      </form>
    </Modal>
  )
}

export default function App() {
  const detail = useStore(s => s.detail), cases = useStore(s => s.cases), intro = useStore(s => s.intro), error = useStore(s => s.error)
  const { open, start, boot } = useStore.getState()
  const [view, setView] = useState<'desk' | 'evidence' | 'log'>('desk')
  const [dialog, setDialog] = useState<'' | 'help' | 'import'>('')
  usePlayback()
  useEffect(() => { void useStore.getState().boot() }, [])
  const go = (v: typeof view) => { const s = useStore.getState(); if (v !== 'desk' && s.playing) s.toggle(); setView(v) }
  return (
    <div className={'app ' + view + (intro ? ' intro' : '')}>
      <header>
        <strong className="brand"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 1.5l9 3.5v6.5c0 5.5-3.800 9.300-9 11-5.200-1.700-9-5.5-9-11V5z" fill="#4fa3f7" /><path d="M12 6.5c2.600 3.5 4 5 4 7a4 4 0 0 1-8 0c0-2 1.400-3.5 4-7z" fill="#fff" /></svg>LastHop</strong>
        <nav aria-label="Pages">
          {([['desk', 'Demo'], ['evidence', 'Does it work?'], ['log', 'History']] as const).map(([k, n]) => <button key={k} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}>{n}</button>)}
        </nav>
        <div className="tools">
          {view === 'desk' && detail && <>
            {!intro && <><label htmlFor="case" className="sr">Choose a case</label>
            <select id="case" value={detail.id} onChange={e => void open(e.target.value)}>{cases.map(c => <option key={c.id} value={c.id}>{caseName(cases, c.id)}: {rs(c.loss)}</option>)}</select></>}
            <button className="quiet" onClick={() => setDialog('import')}><Icon n="upload" s={18} />Use my data</button>
          </>}
          <button className="quiet" onClick={() => setDialog('help')}><Icon n="help" s={18} />Help</button>
        </div>
      </header>
      {error && <div className="err alert" role="alert">{error} <button className="quiet" onClick={() => (detail ? useStore.setState({ error: null }) : void boot())}>{detail ? 'Dismiss' : 'Try again'}</button></div>}
      {view === 'evidence' ? <Evidence /> : view === 'log' && <Log />}
      <main className="desk-view" hidden={view !== 'desk'}>
        <div className="stage">
          {detail ? <Safe><Suspense fallback={<p className="nogl">Building the 3D view…</p>}><Rig /></Suspense></Safe> : !error && <p className="nogl">Loading…</p>}
          {intro && detail && (
            <section className="hero">
              <h1>Someone was tricked into sending {rs(detail.loss)}</h1>
              <p>Scammers pass stolen money from account to account until it becomes cash. Watch where it goes, then stop it.</p>
              {cases.length > 1 && <div className="pick" role="group" aria-label="Choose a case">
                {cases.map(c => <button key={c.id} className="quiet" aria-pressed={c.id === detail.id} onClick={() => void open(c.id, true)}><b>{caseName(cases, c.id)}</b><span>{rs(c.loss)}</span></button>)}
              </div>}
              <button className="big" onClick={start}>Start {caseName(cases, detail.id)}</button>
              <ol className="plan3">{([['eye', 'moving', 'Watch', 'the stolen money move'], ['lock', 'held', 'Lock', 'the right accounts'], ['flag', 'done3', 'See', 'how much you saved']] as [IconName, string, string, string][]).map(([ic, c, a, b]) => <li key={a}><i className={c}><Icon n={ic} /></i><span><b>{a}</b> {b}</span></li>)}</ol>
            </section>
          )}
        </div>
        {!intro && detail && <><Desk /><Timeline /></>}
      </main>
      {dialog === 'help' && <Help close={() => setDialog('')} />}
      {dialog === 'import' && <Import close={() => setDialog('')} />}
    </div>
  )
}

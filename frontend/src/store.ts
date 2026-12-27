import { create } from 'zustand'
import { api, tail, type Detail, type Frame, type Hold, type Order, type Plan, type Sim, type Summary } from './api'

/* The exact playback time lives outside React and moves every frame. The store's `t` follows
   about eight times a second, which is plenty for text and keeps React out of the animation. */
export const clock = { t: 0 }
const listeners = new Set<() => void>()
export const onClock = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const moveTo = (t: number) => { clock.t = t; listeners.forEach(f => f()); return t }
let published = 0

interface S {
  cases: Summary[]; detail: Detail | null; base: Sim | null; sim: Sim | null
  t: number; playing: boolean; intro: boolean; called: boolean; compare: boolean
  plan: Plan | null; planAt: number; picked: Set<string>; care: number; holds: Hold[]; orders: Order[]
  selected: string | null; busy: boolean; error: string | null
  boot(): Promise<void>; open(id: string, intro?: boolean): Promise<void>; start(): void
  tick(dt: number): void; seek(t: number): void; skip(): void; toggle(): void; replan(care?: number): Promise<void>
  pick(a: string): void; place(officer: string): Promise<void>; select(a: string | null): void; restart(): void
  setCompare(v: boolean): void; add(c: Summary): void
}
const msg = (e: unknown) => (e instanceof TypeError ? 'Can’t reach the LastHop server. Check that it is running, then try again.' : e instanceof Error ? e.message : 'Something went wrong.')
let planCall = 0, openCall = 0

export const useStore = create<S>((set, get) => ({
  cases: [], detail: null, base: null, sim: null, t: 0, playing: false, intro: true, called: false, compare: false,
  plan: null, planAt: 0, picked: new Set(), care: 1, holds: [], orders: [], selected: null, busy: false, error: null,

  async boot() {
    set({ error: null })
    try {
      const cases = await api.cases()
      set({ cases })
      await get().open(cases[0].id, true)
    } catch (e) { set({ error: msg(e) }) }
  },
  async open(id, intro = false) {
    const n = ++openCall
    planCall++
    try {
      const [detail, base] = await Promise.all([api.detail(id), api.sim(id, [])])
      if (n !== openCall) return
      set({ detail, base, sim: base, intro, t: moveTo(intro ? detail.report_at : 0), playing: !intro, called: false, compare: false, plan: null, holds: [], orders: [], selected: null, error: null, busy: false })
    } catch (e) { set({ error: msg(e) }) }
  },
  start() { set({ intro: false, t: moveTo(0), playing: true }) },
  restart() { const d = get().detail; if (d) void get().open(d.id) },
  tick(dt) {
    const { playing, detail, called, holds } = get()
    if (!playing || !detail) return
    const next = clock.t + Math.min(dt, 0.1) * (holds.length ? 12 : 6) // simulated minutes per second
    if (!called && next >= detail.report_at) {
      set({ t: moveTo(detail.report_at), playing: false, called: true })
      void get().replan()
    } else if (next >= detail.window) set({ t: moveTo(detail.window), playing: false })
    else {
      moveTo(next)
      if (performance.now() - published > 120) { published = performance.now(); set({ t: next }) }
    }
  },
  seek(t) {
    const { detail, called } = get()
    if (!detail) return
    // Until the call comes in, nobody can look past it.
    set({ t: moveTo(called ? t : Math.min(t, detail.report_at)), playing: false })
    if (!called && t >= detail.report_at) { set({ called: true }); void get().replan() }
  },
  skip() { const d = get().detail; if (d) get().seek(d.window) },
  toggle() {
    const { detail, playing } = get()
    if (detail) set(clock.t >= detail.window ? { t: moveTo(0), playing: true } : { t: clock.t, playing: !playing })
  },
  async replan(care = get().care) {
    const { detail, holds } = get(), t = clock.t
    if (!detail) return
    const n = ++planCall
    set({ busy: true, care, t, playing: false, compare: false, error: null })
    try {
      const plan = await api.plan(detail.id, t, care, holds)
      if (n === planCall) set({ plan, planAt: t, picked: new Set(plan.holds.map(h => h.account)), busy: false })
    } catch (e) { if (n === planCall) set({ busy: false, error: msg(e) }) }
  },
  pick(a) {
    const picked = new Set(get().picked)
    picked.has(a) ? picked.delete(a) : picked.add(a)
    set({ picked })
  },
  async place(officer) {
    const { detail, picked, planAt, holds, orders } = get()
    if (!detail || !picked.size) return
    set({ busy: true, error: null })
    try {
      const r = await api.commit(detail.id, planAt, [...picked], officer)
      const all = [...holds, ...[...picked].filter(a => !holds.some(h => h.account === a)).map(account => ({ account, t: Math.min(r.effective, detail.window) }))]
      const sim = await api.sim(detail.id, all)
      set({ holds: all, sim, plan: null, orders: [...orders, ...r.orders], t: moveTo(planAt), playing: true, busy: false })
    } catch (e) { set({ busy: false, error: msg(e) }) }
  },
  select(selected) { set({ selected }) },
  setCompare(compare) { set({ compare }) },
  add(c) { set({ cases: [...get().cases.filter(x => x.id !== c.id), c] }) },
}))

/** Stolen money sitting at each node at minute t. Many components ask for the same moment, so keep the last answer. */
const cache = new WeakMap<Frame[], { t: number; v: Record<string, number> }>()
export function levels(frames: Frame[], victim: string, loss: number, t: number): Record<string, number> {
  const old = cache.get(frames)
  if (old && old.t === t) return old.v
  const v: Record<string, number> = { [victim]: loss }
  for (const f of frames) {
    if (f.t > t) break
    v[f.src] = (v[f.src] ?? 0) - f.stolen
    v[f.dst] = (v[f.dst] ?? 0) + f.stolen
  }
  cache.set(frames, { t, v })
  return v
}
/** The payments worth telling the viewer about. */
const mains = new WeakMap<Sim, Frame[]>()
export function mainFrames(sim: Sim, loss: number): Frame[] {
  let m = mains.get(sim)
  if (!m) mains.set(sim, (m = sim.frames.filter(f => f.src !== 'OTHER' && f.dst !== 'OTHER' && (f.stolen > loss * 0.0005 || f.blocked > 1))))
  return m
}
export const activeSim = (s: S) => (s.compare ? s.base : s.sim)
export const heldAt = (s: S, a: string) => !s.compare && s.holds.some(h => h.account === a && h.t <= s.t)

/** Accounts are called A, B, C... on screen, in the order money reaches them. */
const letters = new WeakMap<Detail, Map<string, string>>()
export function letter(d: Detail, id: string): string {
  let m = letters.get(d)
  if (!m) {
    m = new Map([...d.nodes].filter(n => n.kind === 'account').sort((a, b) => a.depth - b.depth).map((n, i) => [n.id, i < 26 ? String.fromCharCode(65 + i) : 'A' + String.fromCharCode(39 + i)]))
    letters.set(d, m)
  }
  return m.get(id) ?? ''
}
export function nameOf(d: Detail, id: string): string {
  if (id === 'ATM') return 'the cash machine'
  if (id === 'EXCH') return 'the crypto exchange'
  if (id === d.victim) return 'the victim'
  const l = letter(d, id)
  return l ? `Account ${l}` : `Account ${tail(id)}`
}
export const caseName = (cases: Summary[], id: string) => (id.startsWith('IMP') ? 'My data ' + id.split('-')[1] : 'Case ' + (cases.findIndex(c => c.id === id) + 1))

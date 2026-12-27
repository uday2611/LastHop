export type Kind = 'victim' | 'account' | 'atm' | 'exchange'
export interface Summary { id: string; title: string; loss: number; accounts: number; victim: string; clock: number; last_exit: number; simulated: boolean; report_at: number }
export interface Node { id: string; depth: number; peak: number; kind: Kind; bank: string }
export interface Detail extends Summary { window: number; bank_lag: number; nodes: Node[] }
export interface Frame { id: string; t: number; src: string; dst: string; amount: number; stolen: number; blocked: number }
export interface Outcome { loss: number; recovered: number; cashed_out: number; with_innocent: number; still_loose: number; innocent_accounts: number; innocent_locked: number }
export interface Sim { frames: Frame[]; outcome: Outcome; without: Outcome; innocent: string[] }
export interface Why { feature: string; label: string; value: number; typical: number; push: number }
export interface PlanHold { account: string; bank: string; p: number; armed: boolean; stolen_now: number; expected_arrival: number; saves: number; why: Why[] }
export interface Spared { account: string; bank: string; p: number; stolen_now: number; why: Why[] }
export interface Plan { holds: PlanHold[]; spared: Spared[]; expected_saved: number; considered: number }
export interface Hold { account: string; t: number }
export interface Order { bank: string; accounts: string[]; text: string }
export interface Row { policy: 'none' | 'first' | 'blanket' | 'lasthop'; delay: number; cases: number; recovered: number; recovered_se: number; innocent_accounts: number; innocent_locked: number; holds: number }
export interface Metrics { test_rows: number; test_mule_receipts: number; pr_auc: number; pr_auc_rule: number; recall_at_1_in_1000: number; backtest: Row[] }
export interface Entry { n: number; at: string; hash: string; valid: boolean; case: string; minute: number; accounts: string[]; officer: string; action: string }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData
  const r = await fetch('/api' + path, body === undefined ? undefined : { method: 'POST', headers: form ? undefined : { 'Content-Type': 'application/json' }, body: form ? body : JSON.stringify(body) })
  if (!r.ok) {
    const d = await r.json().catch(() => null)
    throw new Error(typeof d?.detail === 'string' ? d.detail : `The server answered with an error (${r.status}).`)
  }
  return r.json()
}
export const api = {
  cases: () => call<Summary[]>('/cases'),
  detail: (id: string) => call<Detail>(`/cases/${id}`),
  sim: (id: string, holds: Hold[]) => call<Sim>(`/cases/${id}/simulate`, { holds }),
  plan: (id: string, t: number, care: number, holds: Hold[]) => call<Plan>(`/cases/${id}/plan`, { t, care, holds }),
  commit: (id: string, t: number, accounts: string[], officer: string) => call<{ entry: Entry; orders: Order[]; effective: number }>(`/cases/${id}/commit`, { t, accounts, officer }),
  upload: (f: FormData) => call<Summary>('/cases/import', f),
  metrics: () => call<Metrics>('/metrics'),
  audit: () => call<{ intact: boolean; entries: Entry[] }>('/audit'),
}

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
export const rs = (v: number) => '₹' + inr.format(Math.max(0, Math.round(v)))
export const pct = (v: number) => Math.round(v * 100) + '%'
export const tail = (a: string) => '··' + a.slice(-4)
export const wall = (clock: number, t: number) => {
  const m = Math.floor(clock + t) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** One plain sentence fragment per model signal. */
export function reason(w: Why): string {
  const v = w.value, n = Math.round
  const mins = (x: number) => (x >= 1440 ? 'over a day' : x >= 90 ? `${n(x / 60)} hours` : `${Math.max(1, n(x))} min`)
  switch (w.feature) {
    case 'amount_log': return `Received ${rs(Math.expm1(v))} in one payment`
    case 'amount_vs_usual': return `Payment is ${Math.exp(v) >= 1.5 ? n(Math.exp(v)) + '× its usual size' : 'about its usual size'}`
    case 'days_known': return `First seen ${n(v)} days ago`
    case 'receipts_total': return `${n(Math.expm1(v))} payments received before`
    case 'receipts_1h': return `${n(v)} other payments in the last hour`
    case 'senders_24h': return `${n(v)} senders in 24 hours`
    case 'payees_24h': return `Paid ${n(v)} accounts in 24 hours`
    case 'new_sender': return v ? 'Never paid by this sender before' : 'Has been paid by this sender before'
    case 'out_in_7d': return `Sent on ${n(v * 100)}% of what came in this week`
    case 'dwell_min': return v >= 5000 ? 'No record of moving money on quickly' : `Money usually stays ${mins(v)}`
    case 'exit_share_7d': return `${n(v * 100)}% of its spending is cashed out`
    case 'idle_days': return v < 1 ? 'Active in the last day' : `Idle ${n(v)} days before this`
    case 'hour': return `Payment arrived around ${String(Math.floor(v)).padStart(2, '0')}:00`
    case 'sender_wait': return v >= 1440 ? 'Sender had no recent receipts' : `Sender held the money ${mins(v)}`
    case 'sender_passed': return v >= 3 ? 'Sender was spending its own money' : `Sender passed on ${n(v * 100)}% of its receipts`
    case 'sender_days_known': return `Sender first seen ${n(v)} days ago`
  }
  return w.label
}

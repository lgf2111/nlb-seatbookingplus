// Thin client for the NLB seat booking API the site itself uses (same origin, session cookie).
const API = '/seatbooking/api/'
export const IMG = '/seatbooking/img/areas/'
// The chosen library. HOURS = every start hour from its first to last slot (results are indexed by these);
// SLOTS = the hours actually bookable (Lee Kong Chian closes 13:00-14:00 and 17:00-18:00, so it has gaps).
// shortcut: hours come from a snapshot of NLB's library data (data-wip/emit.py); re-run it if NLB changes them.
export let BRANCH = 31
export let HOURS = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
export let SLOTS = HOURS
export function setBranch(id: number, slots: number[]) {
  BRANCH = id; SLOTS = slots
  HOURS = slots.length ? Array.from({ length: slots[slots.length - 1] - slots[0] + 1 }, (_, i) => slots[0] + i) : []
}
export const MAX_HOURS = 4

export const hh = (h: number) => String(h).padStart(2, '0') + ':00'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function api(path: string, opts: RequestInit = {}) {
  const r = await fetch(API + path, { credentials: 'include', ...opts })
  let j: any = null
  try { j = await r.json() } catch { /* empty body */ }
  return { ok: r.ok, status: r.status, j }
}

// Field names as NLB's own My Bookings page reads them. Times are local ISO ("2026-11-29T10:00:00").
export type MyBooking = {
  bookingId: number; seat: string; area: string; floor: string; branchName?: string; startTime: string; endTime: string
  canCancelStatus: boolean; bookingTimeslotInMinutes?: number; actions?: string[] | string
}
export type Account = { name: string; quota: number | null; bookings: MyBooking[]; reasons: [string, string][] } | null

export async function getAccount(): Promise<Account> {
  const { j } = await api('accounts/GetAccountInfo')
  const info = j?.accountInfo
  if (!info) return null
  let quota: number | null = null
  JSON.stringify(info, (k, v) => { if (k === 'remainingQuotaInMinutes' && quota == null) quota = v; return v })
  const reasons = (j.settings?.menus?.cancelReasons ?? []).map((r: any) => [r.code, r.name])
  return { name: info.name || 'Logged in', quota, bookings: info.bookings ?? [], reasons }
}

// Same rule as NLB's site: cancellable until one slot before it ends. Cancelling mid-booking frees the rest.
export const canCancel = (b: MyBooking, now = Date.now()) =>
  b.canCancelStatus && now < new Date(b.endTime).getTime() - (b.bookingTimeslotInMinutes ?? 60) * 60e3

// Returns an error message, or null on success.
export async function cancelBooking(bookingId: number, reason: string) {
  const r = await api('bookings/Cancel', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'OffsiteMode', bookingId, CancelReason: reason }),
  })
  const errs = r.j?.errors ? Object.values(r.j.errors).flat().join('; ') : ''
  if (r.ok && !errs) return null
  return errs || r.j?.title || r.j?.message || 'HTTP ' + r.status
}

// Login is NLB's own OAuth redirect; the hidden site builds the state param, so press its button.
// Waits briefly for the hidden site to render its button (it may still be loading after a redirect).
export async function login() {
  const find = () => document.querySelector<HTMLElement>('#app-root [aria-label="Log in"]')
  for (let i = 0; i < 20 && !find(); i++) await sleep(250)
  const btn = find()
  if (btn) btn.click()
  else location.href = '/seatbooking/'
}

// Mirrors the site's logout: end the API session, then sign out of NLB sign-in and come back.
export async function logout(name?: string) {
  if (name) await bg('remove', { name })
  await api('logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Mode: 'OffsiteMode' }) })
  location.href = 'https://signin.nlb.gov.sg/authenticate/oidc/logout?' + new URLSearchParams({ service: 'https://www.nlb.gov.sg/seatbooking/' })
}

// Profiles: background.js keeps each account's NLB cookies, so switching is a cookie swap plus reload.
// shortcut: profiles are keyed by display name; two accounts with the same name would share a slot.
declare const chrome: any
// The userscript (iPhone) has no cookie access, so profiles are off there: one account, log out to change it.
// The Chrome Web Store edition ships without background.js and the cookies permission, so profiles are off there too.
const manifest = typeof chrome !== 'undefined' ? chrome.runtime?.getManifest?.() : undefined
export const storeEdition = !!manifest && !manifest.background
export const canSwitch = !!manifest?.background && !!chrome.runtime?.sendMessage
const bg = (type: string, msg = {}): Promise<any> => canSwitch ? chrome.runtime.sendMessage({ type, ...msg }) : Promise.resolve(type === 'list' ? [] : false)
export const listProfiles = (): Promise<string[]> => bg('list')
export const saveProfile = (name: string) => bg('save', { name })
export const removeProfile = (name: string) => bg('remove', { name })

// Set before a reload; '1' = start sign-in for a new account, a name = we just loaded that profile.
const SWITCH = 'sbpSwitch'
const flag = (v: string) => { try { localStorage.setItem(SWITCH, v) } catch { /* storage blocked */ } }
export async function switchTo(current: string | undefined, name: string) {
  if (current) await saveProfile(current)
  if (!await bg('load', { name })) return
  flag(name)
  location.reload()
}
// Keep the current session saved, drop it from this tab only (it stays valid), then sign in fresh.
export async function addAccount(current: string | undefined) {
  if (current) await saveProfile(current)
  await bg('clear')
  flag('1')
  location.reload()
}
// Call once the page knows whether it is logged in. Logged out after loading a profile = that session
// expired: forget it and sign in again. Returns the expired profile's name, if any.
export async function resumeSwitch(loggedIn: boolean) {
  let v = ''
  try { v = localStorage.getItem(SWITCH) || ''; localStorage.removeItem(SWITCH) } catch { /* ignore */ }
  if (loggedIn || !v) return ''
  if (v !== '1') await bg('remove', { name: v })
  login()
  return v === '1' ? '' : v
}

export type Avail = Record<string, boolean[]>

// One search per start hour; an area missing from a result has no free seats that hour.
export async function scan(date: string, onProgress: (i: number) => void) {
  const avail: Avail = {}, codes: Record<string, string> = {}
  const now = new Date(), today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  for (const [k, h] of SLOTS.entries()) {
    if (date === today && h < now.getHours()) continue // slot already over: nothing to book, skip the request
    onProgress(k)
    const i = HOURS.indexOf(h)
    const r = await api(`areas/SearchAvailableAreas?Mode=OffsiteMode&BranchId=${BRANCH}&StartTime=${date}T${hh(h)}:00&DurationInMinutes=60`)
    // NLB rejects a start time already past (e.g. 16:00 at 16:49) with a validation error: skip that hour, don't fail the scan.
    if (!r.ok && date === today && h === now.getHours()) continue
    if (!r.ok) throw new Error(r.j?.title || 'HTTP ' + r.status)
    for (const a of r.j?.areas || [])
      for (const s of a.availableSeats || []) {
        (avail[s.name] ||= HOURS.map(() => false))[i] = true
        codes[s.name] = s.code
      }
    await sleep(400) // be gentle with NLB
  }
  return { avail, codes }
}

// Returns an error message, or null on success.
export async function book(areaId: number, seatCode: string, date: string, h: number, hours: number) {
  const r = await api('bookings/Book', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ areaId, seatCode, startTime: `${date}T${hh(h)}:00`, durationInMinutes: hours * 60, mode: 'OffsiteMode' }),
  })
  const errs = r.j?.errors ? Object.values(r.j.errors).flat().join('; ') : ''
  if (r.ok && !errs) return null
  return errs || r.j?.title || r.j?.message || 'HTTP ' + r.status
}

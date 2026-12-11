import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpDown, CalendarDays, ChevronDown, Clock, ChevronsUp, List, LogIn, LogOut, Map as MapIcon, RefreshCw, Settings as Gear, Share, Star, UserPlus, UserRound, Users, X } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { BRANCHES, slotsOf, type Area, type Branch } from '@/data/branches'
import { HOURS, IMG, MAX_HOURS, SLOTS, setBranch, addAccount, book, canCancel, cancelBooking, canSwitch, storeEdition, getAccount, hh, listProfiles, login, logout, removeProfile, resumeSwitch, saveProfile, scan, switchTo, type Account, type Avail, type MyBooking } from '@/lib/nlb'
import { formatSeats, groups, longestRun, parseSeats, runFrom, type Group, type Run } from '@/lib/seat-logic'
import { cn } from '@/lib/utils'

const initials = (name: string) => name.split(/\s+/).map(w => w[0]).join('').toUpperCase()
const zone = (a: Area) => a.zone
const LIBRARIES = [...BRANCHES].sort((p, q) => p.name.localeCompare(q.name)) // pickers: A-Z
const lvNum = (l: string) => l === 'B1' ? -1 : +l
const lvLabel = (l: string) => /^\d/.test(l) ? 'L' + l : l // "L3", or "B1" for a basement
// The chosen library and what follows from it. Switching library remounts App (see Root), so these never change mid-render.
let BR!: Branch, AREAS!: Area[], AREA_OF!: Map<string, Area>, LEVELS!: string[], ZONES_DESC!: Area[], CLOSE!: number
function selectBranch(id: number) {
  BR = BRANCHES.find(b => b.id === id) ?? BRANCHES.find(b => b.code === 'WRL')!
  AREAS = BR.areas
  setBranch(BR.id, slotsOf(BR))
  AREA_OF = new Map(AREAS.flatMap(a => a.names.map(n => [n, a] as const)))
  LEVELS = [...new Set(AREAS.map(a => a.level))].sort((a, b) => lvNum(b) - lvNum(a)) // highest on top
  // List view order: top floor first, then zones from last letter to first (Zone P ... Zone A).
  ZONES_DESC = [...AREAS].sort((a, b) => lvNum(b.level) - lvNum(a.level) || zone(b).localeCompare(zone(a)))
  CLOSE = SLOTS[SLOTS.length - 1] + 1 // closing time: the last slot ends here
}
const span = (r: Run) => `${hh(HOURS[r.start])}–${hh(HOURS[r.start] + r.len)}`
// red (1h) to green (all day); grey when fully booked
// One emerald hue: pale for an hour or two, deep for free all day; light grey when fully booked.
const color = (len: number, alpha = 1) => len ? `oklch(${0.86 - 0.24 * len / HOURS.length} ${0.08 + 0.06 * len / HOURS.length} 162 / ${alpha})` : `oklch(0.84 0.01 250 / ${alpha})`
// Seat fill as a clock face, ignoring the time filter: each opening hour fills its 30° wedge, green if free
// (deeper the more hours the seat is free), grey if booked, past or closed.
const HourFill = ({ a }: { a: boolean[] }) => {
  const len = a.filter(Boolean).length
  const wedge = (k: number) => { const i = HOURS.findIndex(h => h % 12 === k); return color(i >= 0 && a[i] ? len : 0) }
  // Inline SVG, not conic-gradient (Safari draws thin stripes unevenly) nor a data: URL (NLB's CSP blocks data: images).
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="pointer-events-none absolute inset-0 size-full">
      {CLOCK.slice(0, 12).map((p, k) => <path key={k} d={`M50 50L${p}L${CLOCK[k + 1]}Z`} fill={wedge(k)} />)}
      {/* Soft sheen: a glow around the number, deepening towards the rim, so each seat looks rounded rather than flat. */}
      <radialGradient id="sbp-shade" gradientUnits="userSpaceOnUse" cx="50" cy="44" r="64">
        <stop offset="0" stopColor="#fff" stopOpacity=".4" /><stop offset=".45" stopColor="#fff" stopOpacity="0" />
        <stop offset=".7" stopColor="#0f172a" stopOpacity="0" /><stop offset="1" stopColor="#0f172a" stopOpacity=".22" />
      </radialGradient>
      <rect width="100" height="100" fill="url(#sbp-shade)" />
      {/* Ticks fade from solid at the rim to nothing inward. Same id in every seat, but every copy is identical. */}
      <radialGradient id="sbp-tick" gradientUnits="userSpaceOnUse" cx="50" cy="50" r="58">
        <stop offset=".3" stopColor="#fff" stopOpacity="0" /><stop offset=".85" stopColor="#fff" stopOpacity=".9" />
      </radialGradient>
      {/* No non-scaling-stroke here: Safari then reads the gradient in screen pixels and the fade is lost. */}
      <path d={TICKS} stroke="url(#sbp-tick)" strokeWidth="2.5" />
    </svg>
  )
}
// Clock rim points every 30° clockwise from 12 o'clock, far enough out to reach the box corners.
const CLOCK = Array.from({ length: 13 }, (_, k) => `${(50 + 100 * Math.sin(k * Math.PI / 6)).toFixed(1)} ${(50 - 100 * Math.cos(k * Math.PI / 6)).toFixed(1)}`)
// Hour ticks only near the rim, like a clock face: each starts 30% of the way out and fades in towards the edge.
const TICKS = CLOCK.slice(0, 12).map((p, k) => {
  const s = Math.sin(k * Math.PI / 6), c = Math.cos(k * Math.PI / 6), r = 0.3 * 50 / Math.max(Math.abs(s), Math.abs(c))
  return `M${(50 + r * s).toFixed(1)} ${(50 - r * c).toFixed(1)}L${p}`
}).join('')
const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
const dateFor = (day: string) => { const d = new Date(); if (day === 'tomorrow') d.setDate(d.getDate() + 1); return ymd(d) }

// Seats still to book for the rest of the group, each on that person's own account.
// branch: the library the seats are in (start indexes its hours). Saved before libraries existed = Woodlands.
type Pending = { seats: string[]; start: number; hours: number; date: string; shared?: boolean; branch?: number }
// rest = the group's other seats, saved as Pending once this one is booked; isPartner = booking pending.seats[0].
type Booking = { seat: string; start?: number; hours?: number; rest?: string[]; isPartner?: boolean }
const PENDING = 'sbpPendingPartner'
const PEOPLE = [1, 2, 3, 4]
const loadPending = (): Pending | null => {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING) || 'null')
    if (p?.seat) p.seats = [p.seat] // saved by the older pair-only version
    if (p) p.branch ??= 31
    return p && p.date >= dateFor('today') && p.seats?.length ? p : null
  } catch { return null }
}
const savePending = (p: Pending | null) => { try { p?.seats.length ? localStorage.setItem(PENDING, JSON.stringify(p)) : localStorage.removeItem(PENDING) } catch { /* storage blocked */ } }
// Group link sent to a friend: /seatbooking/?seat=S215&date=2026-11-29&time=10&hours=2&branch=31 opens that seat's booking.
// User settings. nav 'auto' = bottom bar on phones (thumb reach), top bar from sm up.
// favs = favourite seats per library id, as typed, e.g. "S1-S12, S20". library = the one to open with.
type Settings = { nav: 'auto' | 'top' | 'bottom'; view: 'map' | 'list'; people: number; lowFirst: boolean; favs: Record<string, string>; zoneView: 'map' | 'list'; theme: 'system' | 'light' | 'dark'; shareTip: boolean; library: number }
const SETTINGS = 'sbpSettings', DEFAULTS: Settings = { nav: 'auto', view: 'map', people: 1, lowFirst: false, favs: {}, zoneView: 'map', theme: 'system', shareTip: true, library: 31 }
function loadSettings(): Settings {
  try {
    const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS) || '{}') }
    if (typeof s.favs === 'string') s.favs = { 31: s.favs } // saved when there was only Woodlands
    return s
  } catch { return DEFAULTS }
}
// Saved as Pending so it survives the NLB sign-in redirect; the params are then dropped so a reload doesn't reopen it.
// Library: the link's (links from before libraries existed are Woodlands), else this tab's last pick, else the default.
const LINK = ['seat', 'date', 'time', 'hours', 'branch']
const BRANCH_KEY = 'sbpBranch'
{
  const q = new URLSearchParams(location.search), link = q.has('seat') ? +(q.get('branch') || 31) : 0
  let tab = 0
  try { tab = +(sessionStorage.getItem(BRANCH_KEY) || 0); if (link) sessionStorage.setItem(BRANCH_KEY, String(link)) } catch { /* storage blocked */ }
  selectBranch(link || tab || loadSettings().library)
}
let linked = ((): Pending | null => {
  const q = new URLSearchParams(location.search), seat = q.get('seat') || '', date = q.get('date') || '', t = +(q.get('time') || 0)
  if (!AREA_OF.has(seat) || !SLOTS.includes(t) || ![dateFor('today'), dateFor('tomorrow')].includes(date)) return null // the app only shows these two days
  const u = new URL(location.href); LINK.forEach(k => u.searchParams.delete(k)); history.replaceState(history.state, '', u)
  const p = { seats: [seat], start: HOURS.indexOf(t), hours: Math.min(MAX_HOURS, +(q.get('hours') || 1) || 1), date, shared: true, branch: BR.id }
  savePending(p)
  return p
})()
// NLB releases tomorrow's seats at 12:00 noon; before that, searching tomorrow fails with a validation error.
const early = () => new Date().getHours() < 12
const EARLY = "Tomorrow's seats open at 12:00 noon today."
let linkOpen = linked && (linked.date === dateFor('today') || !early()) ? linked : null // too early: just keep it as Pending
const shareLink = (p: Pending, seat: string) => location.origin + '/seatbooking/?' + new URLSearchParams({ seat, date: p.date, time: String(HOURS[p.start]), hours: String(p.hours), branch: String(BR.id) })

// Scan results are cached per library and date, so reloads, profile switches and day toggles don't hit NLB again.
// Refresh always rescans. shortcut: stale after 10 min; seats booked by others meanwhile show as free until then.
type Scan = { date: string; at: number; avail: Avail; codes: Record<string, string> }
const SCAN = 'sbpScan:', TTL = 10 * 60e3
const scanKey = (date: string) => `${SCAN}${BR.id}:${date}`
const loadScan = (date: string): Scan | null => {
  try { const d = JSON.parse(localStorage.getItem(scanKey(date)) || 'null'); return d && Date.now() - d.at < TTL ? d : null } catch { return null }
}
const saveSettings = (s: Settings) => { try { localStorage.setItem(SETTINGS, JSON.stringify(s)) } catch { /* storage blocked */ } }
const NAV = {
  top: { bar: 'sticky top-0 border-b', main: '' },
  bottom: { bar: 'fixed inset-x-0 bottom-0 border-t', main: 'pb-32 sm:pb-24' },
  auto: { bar: 'max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:border-t sm:sticky sm:top-0 sm:border-b', main: 'max-sm:pb-32' },
}

// Last version this browser has seen; a different one means the script just updated. Local builds (0.0.0) are ignored.
// Marked seen only once the toast closes in the visible page, so a sign-in redirect or NLB's hidden frame can't use it up.
declare const __VERSION__: string
declare const __CHANGES__: { v: string; sha: string; msg: string }[]
const seeVersion = () => { try { if (__VERSION__ !== '0.0.0') localStorage.setItem('sbpVersion', __VERSION__) } catch { /* storage blocked */ } }
let oldVersion = ''
let updated = (() => {
  try {
    const old = oldVersion = localStorage.getItem('sbpVersion') || ''
    if (!old) seeVersion() // first install: nothing to announce
    return old && old !== __VERSION__ && __VERSION__ !== '0.0.0' && window === window.top ? `Updated from ${old} to ${__VERSION__}. Tap to see what's new.` : ''
  } catch { return '' }
})()

// Newest published version, from the userscript branch (GitHub Pages). NLB's CSP blocks page fetches to other sites,
// so the userscript uses its manager's GM.xmlHttpRequest; the plain fetch is for managers without it.
const SITE = 'https://nlb.leeguanfeng.com'
declare const GM: any
const latestVersion = (): Promise<string> => {
  const url = SITE + '/version.txt'
  if (typeof GM !== 'undefined' && GM.xmlHttpRequest) return new Promise(r => GM.xmlHttpRequest({ url, onload: (x: any) => r(x.status === 200 ? x.responseText : ''), onerror: () => r('') }))
  return fetch(url, { cache: 'no-store' }).then(r => r.ok ? r.text() : '', () => '')
}

const saveScan = (d: Scan) => { try { localStorage.setItem(scanKey(d.date), JSON.stringify(d)) } catch { /* storage blocked: no cache */ } }

// Picking a library remounts App, so every per-library state and memo starts fresh.
export default function Root() {
  const [id, setId] = useState(BR.id)
  const onBranch = (b: number) => {
    selectBranch(b)
    try { sessionStorage.setItem(BRANCH_KEY, String(BR.id)) } catch { /* storage blocked */ }
    linked = linkOpen = null; updated = '' // startup messages belong to the first library only
    setId(BR.id)
  }
  return <App key={id} onBranch={onBranch} />
}

function App({ onBranch }: { onBranch: (id: number) => void }) {
  // Today while the library is open; once it has closed (after the last slot), tomorrow.
  const [day, setDay] = useState(() => linkOpen ? (linkOpen.date === dateFor('today') ? 'today' : 'tomorrow') : new Date().getHours() > HOURS[HOURS.length - 1] ? 'tomorrow' : 'today')
  const date = dateFor(day)
  const [data, setData] = useState<Scan | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [nonce, setNonce] = useState(0)
  const [account, setAccount] = useState<Account>(null)
  const [areaId, setAreaId] = useState<number | null>(null)
  const [booking, setBooking] = useState<Booking | null>(linkOpen && { seat: linkOpen.seats[0], start: linkOpen.start, hours: linkOpen.hours, isPartner: true })
  const [pending, setPending] = useState(loadPending)
  const [notice, setNotice] = useState(linked && !linkOpen ? EARLY : updated)
  const [whatsNew, setWhatsNew] = useState(false)
  const [settings, setSettingsState] = useState(loadSettings)
  const setSettings = (s: Settings) => { saveSettings(s); setSettingsState(s) }
  const [showSettings, setShowSettings] = useState(false)
  const [view, setView] = useState(settings.view)
  const [people, setPeople] = useState(settings.people)
  const [profiles, setProfiles] = useState<string[]>([])

  // Scan every opening hour for the chosen day; a newer scan makes older results stale.
  const lastNonce = useRef(nonce)
  useEffect(() => {
    const forced = nonce !== lastNonce.current
    lastNonce.current = nonce
    setError('')
    const hit = !forced && loadScan(date)
    if (hit) return void setData(hit)
    let stale = false
    setData(null); setProgress(0)
    scan(date, i => { if (!stale) setProgress(i) })
      .then(r => { if (!stale) setData({ date, at: Date.now(), ...r }) }, e => { if (!stale) setError(e.message) })
      .finally(() => { if (!stale) setProgress(null) })
    return () => { stale = true }
  }, [date, nonce])

  // Coming back from NLB sign-in (?code=...), the session can take a few seconds to appear.
  const refreshAccount = () => getAccount().catch(() => null).then(setAccount)
  useEffect(() => {
    let tries = new URLSearchParams(location.search).has('code') ? 10 : 1, t = 0
    const poll = async () => {
      const a = await getAccount().catch(() => null)
      setAccount(a)
      if (!a && --tries > 0) return void (t = window.setTimeout(poll, 1000))
      const expired = await resumeSwitch(!!a)
      if (expired) setNotice(`${expired}'s saved session expired. Sign in again to save it.`)
      if (a) await saveProfile(a.name)
      setProfiles(await listProfiles())
    }
    poll()
    return () => clearTimeout(t)
  }, [])

  // Checked on every load; closing the reminder hides it until the next reload.
  // The Web Store edition is updated by Chrome itself, so it never points people at the userscript site.
  const [update, setUpdate] = useState('')
  useEffect(() => {
    if (__VERSION__ !== '0.0.0' && !storeEdition && window === window.top) latestVersion().then(v => { if (patch(v.trim()) > patch(__VERSION__)) setUpdate(v.trim()) })
  }, [])
  useEffect(() => { if (data) saveScan(data) }, [data]) // also keeps our own bookings in the cache

  // Time filter: only hours inside [from, to) count as free everywhere (runs, colours, best seats, booking).
  const [from, setFrom] = useState(HOURS[0])
  const [to, setTo] = useState(CLOSE)
  const avail = useMemo(() => Object.fromEntries(Object.entries(data?.avail ?? {}).map(([k, a]) => [k, a.map((v, i) => v && HOURS[i] >= from && HOURS[i] < to)])), [data, from, to])
  const runs = useMemo(() => new Map(AREAS.flatMap(a => a.names.map(n => [n, longestRun(avail[n] ?? [])] as const))), [avail])
  // Groups need seat positions; seats missing from the plan only count when booking alone.
  const byZone = useMemo(() => new Map(AREAS.map(a => {
    const g = groups(a.seats.map(([key, x, y]) => ({ key, x: x * a.w!, y: y * a.h! })), avail, people)
    if (people === 1) g.push(...a.unplaced.map(n => ({ seats: [n], run: runs.get(n)! })).filter(u => u.run.len))
    return [a.id, g.sort((p, q) => q.run.len - p.run.len)]
  })), [avail, people, runs])
  const top = useMemo(() => [...byZone.values()].flat().sort((p, q) => q.run.len - p.run.len).slice(0, 30), [byZone])
  // Collapsed sidebar: just the best seat (or group) from each zone.
  const topPerZone = useMemo(() => [...byZone.values()].flatMap(g => g.slice(0, 1)).sort((p, q) => q.run.len - p.run.len), [byZone])
  const [showAllBest, setShowAllBest] = useState(false)
  const favText = settings.favs[BR.id] ?? ''
  const favs = useMemo(() => new Set([...parseSeats(favText)].filter(n => AREA_OF.has(n))), [favText])
  const toggleFav = (n: string) => {
    const f = parseSeats(favText)
    if (!f.delete(n)) f.add(n)
    setSettings({ ...settings, favs: { ...settings.favs, [BR.id]: formatSeats(f) } })
  }
  const noneFree = !!data && ![...runs.values()].some(r => r.len)
  // Phones: the swipe hint is pinned above the bottom nav until the Best seats card scrolls into view.
  const bestRef = useRef<HTMLDivElement>(null)
  const [bestSeen, setBestSeen] = useState(false)
  useEffect(() => {
    const el = bestRef.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setBestSeen(e.isIntersecting), { rootMargin: '0px 0px -40% 0px' }) // seen = card top in the upper 60%
    io.observe(el)
    return () => io.disconnect()
  }, [view, showSettings])
  const area = AREAS.find(a => a.id === areaId)

  const openSeat = (b: Booking) => setBooking(b)
  // iPhone share sheet (Messages etc.); desktop Chrome has no share sheet everywhere, so copy instead.
  // Several seats go out as one message, one link per line.
  const share = async (p: Pending, seats: string[]) => {
    // Tip goes first: chat apps preview the first link in the message, so it shows the install page's card.
    const when = `${span({ start: p.start, len: p.hours })} on ${p.date}`, tip = settings.shareTip ? `Install NLB Seat Booking+ first: ${SITE}\n(without it, ${seats.length > 1 ? 'the links open' : 'the link opens'} NLB's normal page)\n\n` : ''
    // Link inside the text, not as share()'s url: apps like WhatsApp and Copy keep only the url and drop the text (and the tip).
    const one = seats.length === 1
    const text = tip + (one ? `Book ${seats[0]}, ${when}:\n${shareLink(p, seats[0])}` : `Book one seat each, ${when}:\n` + seats.map(seat => `${seat}: ${shareLink(p, seat)}`).join('\n'))
    if (navigator.share) return navigator.share({ text }).catch(() => {})
    await navigator.clipboard.writeText(text).then(() => setNotice(`Link${one ? '' : 's'} for ${seats.join(', ')} copied.`), () => setNotice(text))
  }

  const onBooked = (b: Booking, start: number, hours: number) => {
    setBooking(null)
    setNotice(`Booked ${b.seat}, ${span({ start, len: hours })} on ${date}.`)
    setData(d => d && { ...d, avail: { ...d.avail, [b.seat]: d.avail[b.seat].map((v, i) => v && (i < start || i >= start + hours)) } })
    refreshAccount()
    if (b.isPartner && pending) { const p = { ...pending, seats: pending.seats.slice(1) }; savePending(p); setPending(p.seats.length ? p : null) }
  }

  // Hand the cancelled hours still ahead back to the seat map (the scan is cached), then reload the account.
  const onCancelled = (b: MyBooking) => {
    setNotice(`Cancelled ${b.seat}, ${b.startTime.slice(11, 16)}–${b.endTime.slice(11, 16)} on ${b.startTime.slice(0, 10)}.`)
    const s = +b.startTime.slice(11, 13), e = +b.endTime.slice(11, 13), nowH = new Date().getHours()
    // shortcut: assumes NLB's booking has branchName; without it a same-named seat elsewhere may be freed until the next scan.
    if (b.startTime.slice(0, 10) === date && (!b.branchName || b.branchName === BR.name)) setData(d => d?.avail[b.seat] ? { ...d, avail: { ...d.avail, [b.seat]: d.avail[b.seat].map((v, i) => v || (HOURS[i] >= s && HOURS[i] < e && (date !== dateFor('today') || HOURS[i] > nowH))) } } : d)
    refreshAccount()
  }

  const groupRow = (g: Group) => (
    <Row key={g.seats.join()} title={g.seats.join(' + ')} sub={AREA_OF.get(g.seats[0])!.name + (people > 1 ? ' · book together' : '')} run={g.run}
      onClick={() => openSeat({ seat: g.seats[0], start: g.run.start, hours: Math.min(g.run.len, MAX_HOURS), rest: g.seats.slice(1) })} />
  )

  // List view: a section per level (L3 down to L1), each zone always showing its seats; each zone toggles its own list/map.
  const defaultMaps = () => new Set(settings.zoneView === 'map' ? AREAS.map(a => a.id) : [])
  const [zoneMaps, setZoneMaps] = useState(defaultMaps)
  // Theme: on <html> so dialogs and menus (portalled to body) follow it; 'system' tracks the phone's setting live.
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', settings.theme === 'dark' || (settings.theme === 'system' && mq.matches))
    apply(); mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings.theme])
  useEffect(() => setZoneMaps(defaultMaps()), [settings.zoneView]) // eslint-disable-line react-hooks/exhaustive-deps
  const allMaps = zoneMaps.size === AREAS.length
  const setZoneMap = (id: number, on: boolean) => setZoneMaps(m => { const n = new Set(m); if (on) n.add(id); else n.delete(id); return n })
  const zoneList = (
    <div className="space-y-6">
      {/* Level order, remembered: highest first (default) or lowest first; zones within a level follow. */}
      <div className="-mb-4 flex justify-end gap-2">
        {/* Switch every zone at once; each zone's own toggle still works after. */}
        <Button variant="outline" size="sm" onClick={() => setZoneMaps(allMaps ? new Set() : new Set(AREAS.map(a => a.id)))}>
          {allMaps ? <List /> : <MapIcon />}{allMaps ? 'All lists' : 'All maps'}
        </Button>
        {LEVELS.length > 1 && <Button variant="outline" size="sm" onClick={() => setSettings({ ...settings, lowFirst: !settings.lowFirst })}
          aria-label={`Showing ${settings.lowFirst ? 'lowest' : 'highest'} level first. Reverse order`}>
          <ArrowUpDown />{settings.lowFirst ? `Level ${LEVELS.at(-1)} → ${LEVELS[0]}` : `Level ${LEVELS[0]} → ${LEVELS.at(-1)}`}
        </Button>}
      </div>
      {favs.size > 0 && (
        <section className="space-y-2">
          <h2 className="flex items-center gap-1.5 px-1 text-sm font-semibold uppercase tracking-wider text-muted-foreground"><Star className="size-4 fill-current" />Favorites</h2>
          <div className="grid gap-x-8 rounded-xl border bg-card px-4 py-1 sm:grid-cols-2">
            {[...favs].sort((p, q) => runs.get(q)!.len - runs.get(p)!.len).map(n => (
              <Row key={n} title={n} sub={AREA_OF.get(n)!.name} run={runs.get(n)!} loaded={!!data}
                onClick={() => runs.get(n)!.len && openSeat({ seat: n, start: runs.get(n)!.start, hours: Math.min(runs.get(n)!.len, MAX_HOURS) })} />
            ))}
          </div>
        </section>
      )}
      {(settings.lowFirst ? [...LEVELS].reverse() : LEVELS).map(level => (
        <section key={level} className="space-y-2">
          <h2 className="px-1 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Level {level}</h2>
          {(settings.lowFirst ? [...ZONES_DESC].reverse() : ZONES_DESC).filter(a => a.level === level).map(a => {
            const g = byZone.get(a.id)!
            const n = a.names.filter(s => runs.get(s)?.len).length
            const map = zoneMaps.has(a.id)
            return (
              // Always open: the zone's seats show without a tap, so a seat someone gives you is easy to spot.
              <div key={a.id} className="rounded-xl border bg-card">
                <div className="flex items-center gap-3 px-4 py-3">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: color(g[0]?.run.len ?? 0) }} />
                  <span className="flex-1 font-medium">{zone(a)}</span>
                  <Badge variant="secondary">{data ? `${n}/${a.names.length} free` : '…'}</Badge>
                </div>
                <div className="px-4 pb-3">
                  <ToggleGroup type="single" variant="outline" size="sm" value={map ? 'map' : 'list'} onValueChange={v => v && setZoneMap(a.id, v === 'map')} aria-label={`${zone(a)} view`}>
                    <ToggleGroupItem value="list"><List />List</ToggleGroupItem>
                    <ToggleGroupItem value="map"><MapIcon />Map</ToggleGroupItem>
                  </ToggleGroup>
                  {map
                    ? <div className="mt-3 overflow-hidden rounded-lg border"><SeatPlan area={a} avail={data?.avail ?? {}} runs={runs} favs={favs} selected={booking?.seat} onSeat={seat => setBooking({ seat })} /></div>
                    : <SeatChips area={a} avail={data?.avail ?? {}} runs={runs} favs={favs} loaded={!!data} onSeat={seat => setBooking({ seat })} />}
                </div>
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )

  // Map view: a sidebar on the right.
  const best = (
    <div className="h-fit space-y-2 lg:sticky lg:top-20">
    {/* Phones: the card peeks above the bottom nav; this nudges people to swipe up to it. */}
    <button className={cn('fixed inset-x-0 bottom-[calc(var(--sbp-nav-b,0px)+0.5rem)] z-50 mx-auto flex w-fit flex-col items-center gap-0.5 rounded-full bg-background/85 px-5 py-2 text-xs text-muted-foreground shadow-sm backdrop-blur transition-opacity lg:hidden',
      bestSeen && 'pointer-events-none opacity-0')} aria-label="Scroll to best seats" aria-hidden={bestSeen}
      onClick={() => bestRef.current?.scrollIntoView({ behavior: 'smooth' })}>
      <ChevronsUp className="sbp-nudge size-6 text-primary" />Swipe up for best seats
    </button>
    <Card ref={bestRef} className="lg:max-h-[calc(100vh-6rem)] lg:overflow-auto">
      <CardHeader>
        <CardTitle>{people === 1 ? 'Best seats' : `Best seats for ${people} together`}</CardTitle>
        <CardDescription>Longest free stretch on {date}{people > 1 ? ', seats next to each other' : ''}</CardDescription>
      </CardHeader>
      <CardContent className="grid">
        {(showAllBest ? top : topPerZone).map(groupRow)}
        {!top.length && <Empty loaded={!!data} />}
        {top.length > topPerZone.length && (
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAllBest(v => !v)} aria-expanded={showAllBest}>
            <ChevronDown className={cn('transition', showAllBest && 'rotate-180')} />{showAllBest ? 'Show one per zone' : `Show all ${top.length}`}
          </Button>
        )}
      </CardContent>
    </Card>
    </div>
  )

  // Booking form: inside the zone popup when one is open, else its own dialog.
  const bookUi = booking && (
    <BookDialog key={booking.seat + booking.start} inline={!!area} b={booking} area={AREA_OF.get(booking.seat)!} date={date} avail={avail[booking.seat] ?? []}
      code={data?.codes[booking.seat]} account={account} rest={booking.rest} fav={favs.has(booking.seat)} onFav={() => toggleFav(booking.seat)}
      onShare={(seats, start, hours) => share({ seats: [], start, hours, date }, seats)}
      onClose={() => {
        setBooking(null)
        // Leaving a seat opened from someone's shared link: forget it and go back to the normal view.
        if (booking.isPartner && pending?.shared) { savePending(null); setPending(null); setDay(new Date().getHours() > HOURS[HOURS.length - 1] ? 'tomorrow' : 'today') }
      }}
      onBooked={(start, hours) => {
        onBooked(booking, start, hours)
        if (booking.rest?.length) { const p = { seats: booking.rest, start, hours, date, branch: BR.id }; savePending(p); setPending(p) }
      }} />
  )

  // Publish the navbar's height (and which edge it is on) so the zone popup can sit beside it, not over it.
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = navRef.current!, root = document.documentElement.style
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect(), atBottom = r.top > innerHeight / 2
      root.setProperty('--sbp-nav-t', atBottom ? '0px' : r.height + 'px')
      root.setProperty('--sbp-nav-b', atBottom ? r.height + 'px' : '0px')
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [settings.nav])

  return (
    <TooltipProvider delayDuration={100}>
      <div className="min-h-screen overflow-x-clip bg-muted/40 font-sans text-foreground antialiased">
        <header ref={navRef} className={cn(NAV[settings.nav].bar, 'z-[51] bg-background/85 backdrop-blur')}>
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
            <div className="mr-auto min-w-0 text-left">
              <button className="block text-xs font-medium uppercase tracking-wider text-primary" onClick={() => { setAreaId(null); setShowSettings(false) }}>Seat Booking+</button>
              {/* The library name is the picker. */}
              <Select value={String(BR.id)} onValueChange={v => onBranch(+v)}>
                <SelectTrigger aria-label={`Library: ${BR.name}. Change library`}
                  className="h-auto max-w-[70vw] border-0 bg-transparent p-0 text-base font-semibold leading-tight shadow-none hover:text-primary focus-visible:ring-0 sm:max-w-xs sm:text-lg dark:bg-transparent dark:hover:bg-transparent">
                  <SelectValue>{BR.name}</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper" align="start" className="max-h-[60vh]">
                  {LIBRARIES.map(b => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {/* What to show: day, group size, view. */}
            <div className="order-last flex w-full items-center gap-1 sm:order-none sm:w-auto sm:gap-3">
            <Button variant="outline" size="sm" className="sm:w-28" onClick={() => day === 'today' && early() ? setNotice(EARLY) : setDay(d => d === 'today' ? 'tomorrow' : 'today')}
              aria-label={`Showing ${day}, ${date}. Switch day`} title={date}>
              <CalendarDays className="hidden sm:block" />{day === 'today' ? 'Today' : 'Tomorrow'}
            </Button>
            <Select value={String(people)} onValueChange={v => setPeople(+v)}>
              <SelectTrigger size="sm" className="gap-1 px-2 sm:gap-2 sm:px-3" aria-label="People booking together"><Users /><SelectValue>{/* phones: just the number, to fit the time filter */}<span className="sm:hidden">{people}</span><span className="hidden sm:inline">{people === 1 ? 'Just me' : `${people} together`}</span></SelectValue></SelectTrigger>
              <SelectContent>{PEOPLE.map(n => <SelectItem key={n} value={String(n)}>{n === 1 ? 'Just me' : `${n} together`}</SelectItem>)}</SelectContent>
            </Select>
            <div className="flex items-center gap-0.5">
              <Select value={String(from)} onValueChange={v => setFrom(+v)}>
                <SelectTrigger size="sm" className="gap-1 px-2" aria-label="From time"><Clock className="hidden sm:block" /><SelectValue><span className="sm:hidden">{from}</span><span className="hidden sm:inline">{hh(from)}</span></SelectValue></SelectTrigger>
                <SelectContent>{HOURS.filter(h => h < to).map(h => <SelectItem key={h} value={String(h)}>{hh(h)}</SelectItem>)}</SelectContent>
              </Select>
              <span aria-hidden>–</span>
              <Select value={String(to)} onValueChange={v => setTo(+v)}>
                <SelectTrigger size="sm" className="gap-1 px-2" aria-label="To time"><SelectValue><span className="sm:hidden">{to}</span><span className="hidden sm:inline">{hh(to)}</span></SelectValue></SelectTrigger>
                <SelectContent>{[...HOURS.slice(1), CLOSE].filter(h => h > from).map(h => <SelectItem key={h} value={String(h)}>{hh(h)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button variant="outline" size="sm" onClick={() => setView(v => v === 'map' ? 'list' : 'map')}
              aria-label={`Showing ${view}. Switch to ${view === 'map' ? 'list' : 'map'}`} title={view === 'map' ? 'List view' : 'Map view'}>
              {view === 'map' ? <List /> : <MapIcon />}<span className="hidden sm:inline">{view === 'map' ? 'List' : 'Map'}</span>
            </Button>
            <Button variant={showSettings ? 'secondary' : 'ghost'} size="icon-sm" className="ml-auto sm:ml-0" onClick={() => setShowSettings(s => !s)} aria-label="Settings" aria-pressed={showSettings}>
              <Gear />
            </Button>
            </div>
            <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
            {/* Data freshness, then who is signed in. */}
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setNonce(n => n + 1)} disabled={progress != null}
              title="Refresh seats. Shows when they were last checked.">
              <RefreshCw className={cn(progress != null && 'animate-spin')} />
              <span className={cn(progress == null && 'hidden sm:inline')}>{progress != null ? `${progress + 1}/${SLOTS.length}` : data ? new Date(data.at).toTimeString().slice(0, 5) : ''}</span>
            </Button>
            <ProfileMenu current={account?.name} profiles={profiles} />
          </div>
        </header>

        <main className={cn('mx-auto grid max-w-7xl gap-4 px-3 py-4 sm:gap-6 sm:px-4 sm:py-6', NAV[settings.nav].main, view === 'map' && !showSettings && 'lg:grid-cols-[1fr_340px]')}>
          {showSettings ? <SettingsPage s={settings} onChange={setSettings} profiles={profiles} current={account?.name}
            onRemove={async n => { await removeProfile(n); setProfiles(await listProfiles()) }} onDone={() => setShowSettings(false)} /> : <>
          <div className="min-w-0 space-y-4">
            {pending && (() => {
              // Seats saved at another library: its hours differ, so only offer to go there.
              const pb = BRANCHES.find(b => b.id === pending.branch) ?? BR, here = pb === BR, h0 = slotsOf(pb)[0] + pending.start
              return (
              <Alert>
                <Users />
                <AlertTitle>Group seat{pending.seats.length > 1 ? 's' : ''} {pending.seats.join(', ')}{here ? '' : ` at ${pb.short}`}, {hh(h0)}–{hh(h0 + pending.hours)} on {pending.date}</AlertTitle>
                <AlertDescription className="flex flex-wrap items-center gap-2">
                  <span>{pending.shared ? `Shared with you: book ${pending.seats[0]} on your account.` : canSwitch ? `Send each person their seat's link, or switch to the next person's profile and book ${pending.seats[0]}.` : `Send each person their seat's link.`}</span>
                  {!here && <Button size="xs" onClick={() => onBranch(pb.id)}>Go to {pb.short}</Button>}
                  {here && pending.date === date && <Button size="xs" onClick={() => openSeat({ seat: pending.seats[0], start: pending.start, hours: pending.hours, isPartner: true })}>Book {pending.seats[0]}</Button>}
                  {here && !pending.shared && <ShareSeats seats={pending.seats} small onShare={seats => share(pending, seats)} />}
                  <ProfileMenu current={account?.name} profiles={profiles} />
                  <Button size="xs" variant="ghost" onClick={() => { savePending(null); setPending(null) }}>Dismiss</Button>
                </AlertDescription>
              </Alert>
              )
            })()}
            {account && <MyBookings account={account} onCancelled={onCancelled} />}
            {error && <Alert variant="destructive"><AlertTitle>Could not load seats</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
            {noneFree && <Alert><AlertTitle>No free seats on {date}{from > HOURS[0] || to < CLOSE ? `, ${hh(from)}–${hh(to)}` : ''}</AlertTitle><AlertDescription>Tomorrow's seats are released at 12:00 noon.</AlertDescription></Alert>}

            {view === 'list' ? zoneList : <Floors runs={runs} favs={favs} loaded={!!data} onZone={setAreaId} />}
          </div>
          {view === 'map' && best}
          </>}
        </main>

        {/* Shared SVG filters: soft coloured glow for zones; outline + glow for seats. */}
        <svg width="0" height="0" className="absolute" aria-hidden>
          <filter id="sbp-glow"><feGaussianBlur in="SourceGraphic" stdDeviation="4" result="b"><animate attributeName="stdDeviation" values="1.5;3;1.5" dur="3s" repeatCount="indefinite" /></feGaussianBlur><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          <filter id="sbp-seat">
            <feMorphology in="SourceAlpha" operator="dilate" radius="1.5" result="d" />
            <feFlood floodColor="#1e293b" /><feComposite in2="d" operator="in" result="line" />
            <feDropShadow in="line" dx="0" dy="1" stdDeviation="1" floodOpacity=".25" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="line" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </svg>
        {area && <ZoneView area={area} avail={data?.avail ?? {}} runs={runs} favs={favs} selected={booking?.seat} onClose={() => { setAreaId(null); setBooking(null) }} onSeat={seat => setBooking({ seat })}>{bookUi}</ZoneView>}
        {!area && bookUi}
        {notice ? <Toast text={notice} onClose={() => { if (notice === updated) seeVersion(); setNotice('') }}
          onClick={notice === updated ? () => { seeVersion(); setNotice(''); setWhatsNew(true) } : undefined} />
          : update && <Toast stay text={`Version ${update} is out (you have ${__VERSION__}). Tap to update.`} onClose={() => setUpdate('')} onClick={() => window.open(SITE, '_blank')} />}
        <WhatsNew open={whatsNew} onClose={() => setWhatsNew(false)} />
      </div>
    </TooltipProvider>
  )
}

function Row({ title, sub, run, onClick, loaded = true }: { title: string; sub: string; run: Run; onClick: () => void; loaded?: boolean }) {
  return (
    <button onClick={onClick} aria-disabled={!run.len} className="flex w-full items-center gap-3 border-b py-2 text-left transition-colors hover:bg-muted/60">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: color(run.len) }} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{sub}</span>
      </span>
      <span className="text-right text-xs tabular-nums">
        {run.len ? <>
          <span className="block font-medium">{run.len}h</span>
          <span className="block text-muted-foreground">{span(run)}</span>
        </> : <span className="text-muted-foreground">{loaded ? 'Booked' : '…'}</span>}
      </span>
    </button>
  )
}

// All seats in a zone, always visible as colour-coded chips, so a seat number from a friend is easy to find.
// Seat numbers stripped to digits when every seat shares one letter prefix (S12 -> 12), like the seat plan.
function SeatChips({ area, avail, runs, favs, loaded, onSeat }: { area: Area; avail: Avail; runs: Map<string, Run>; favs: Set<string>; loaded: boolean; onSeat: (seat: string) => void }) {
  const strip = new Set(area.names.map(n => n.match(/^[A-Z]+/)?.[0])).size === 1
  const label = (n: string) => strip ? n.replace(/^[A-Z]+/, '') : n
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {[...area.names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(n => {
        const run = runs.get(n)
        const free = !!run?.len
        return (
          <Tooltip key={n}>
            <TooltipTrigger asChild>
              <button onClick={() => free && onSeat(n)} aria-disabled={!free}
                aria-label={`${n}, ${loaded ? (free ? `${run!.len}h free` : 'fully booked') : 'scanning'}${favs.has(n) ? ', favorite' : ''}`}
                className={cn('flex items-center gap-1 rounded-md border px-2 py-1 text-xs tabular-nums transition-colors', free ? 'font-medium hover:bg-foreground hover:text-background' : 'text-muted-foreground')}>
                <span className="size-2 shrink-0 rounded-full" style={{ background: color(run?.len ?? 0) }} />
                {label(n)}
                {favs.has(n) && <Star className={cn('size-2.5 text-amber-500', free && 'fill-current')} />}
              </button>
            </TooltipTrigger>
            <TooltipContent><HourStrip name={n} a={avail[n] ?? []} /></TooltipContent>
          </Tooltip>
        )
      })}
      {!area.names.length && <Empty loaded={loaded} />}
    </div>
  )
}
function Legend({ hasFavs }: { hasFavs: boolean }) {
  const dot = (len: number, label: string) => <span className="flex items-center gap-1"><span className="size-2.5 rounded-full" style={{ background: color(len) }} />{label}</span>
  return (
    <div className="mb-4 flex w-full max-w-[656px] flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {dot(HOURS.length, 'Free all day')}{dot(2, 'A few hours')}{dot(0, 'Booked')}
      {hasFavs ? <>
        <span className="flex items-center gap-1"><Star className="size-3 fill-current text-amber-500" />Favorite free</span>
        <span className="flex items-center gap-1"><Star className="size-3 text-amber-500" />Favorites booked</span>
      </> : <span className="flex items-center gap-1"><Star className="size-3" />Set favorites in Settings</span>}
    </div>
  )
}

const Empty = ({ loaded }: { loaded: boolean }) =>
  <p className="py-6 text-center text-sm text-muted-foreground">{loaded ? 'Nothing free.' : 'Scanning seats…'}</p>

// Home: every level as a tilted plate, highest on top. Zones are tinted by their best free stretch.
function Floors({ runs, favs, loaded, onZone }: { runs: Map<string, Run>; favs: Set<string>; loaded: boolean; onZone: (id: number) => void }) {
  return (
    <div className="flex flex-col items-center pb-10 pt-2">
      <Legend hasFavs={favs.size > 0} />
      {LEVELS.map((lv, i) => <Floor key={lv} lv={lv} i={i} runs={runs} favs={favs} loaded={loaded} onZone={onZone} />)}
    </div>
  )
}

// NLB draws each zone on its own copy of the level's plan; copies of one plan (same image, or the same size within 2%)
// share a plate. A level with several different plans shows one at a time; zones not on it are chips under the plan.
const samePlan = (a: Area, b: Area) => a.fp === b.fp || (!!a.fw && !!b.fw && Math.abs(a.fw - b.fw) <= a.fw * .02 && Math.abs(a.fh! - b.fh!) <= a.fh! * .02)
const plansOf = (zones: Area[]) => {
  const out: Area[][] = []
  for (const a of zones.filter(z => z.fp && z.poly)) { const g = out.find(g => samePlan(g[0], a)); if (g) g.push(a); else out.push([a]) }
  return out.sort((p, q) => q.length - p.length)
}
// Chip text: "Zone A" -> "A", "Zone 1 (MMS Zone)" -> "1", "Express Seats Zone D1" -> "D1"; long names are cut off (tooltip has all).
const chipLabel = (a: Area) => zone(a).replace(/^(Express Seats )?Zone /, '').replace(/ \(.*\)$/, '').replace('Discussion Room', 'Room')

function Floor({ lv, i, runs, favs, loaded, onZone }: { lv: string; i: number; runs: Map<string, Run>; favs: Set<string>; loaded: boolean; onZone: (id: number) => void }) {
  const zones = AREAS.filter(a => a.level === lv)
  const plans = useMemo(() => plansOf(zones), [lv]) // eslint-disable-line react-hooks/exhaustive-deps
  const [pi, setPi] = useState(0)
  const shown = plans[pi] ?? [], rest = zones.filter(a => !shown.includes(a))
  const free = zones.flatMap(a => a.names).filter(n => runs.get(n)?.len).length
  const info = (a: Area) => {
    const n = a.names.filter(s => runs.get(s)?.len).length
    const fav = a.names.filter(s => favs.has(s)), favFree = fav.some(s => runs.get(s)?.len)
    return { n, fav, favFree, label: `${a.name}, ${n} seats free${fav.length ? favFree ? ', a favorite is free' : ', favorites booked' : ''}` }
  }
  const chip = (a: Area, style?: React.CSSProperties, onClick = () => onZone(a.id)) => {
    const { n, fav, favFree, label } = info(a)
    return (
      <Tooltip key={a.id}>
        <TooltipTrigger asChild>
          <button onClick={onClick} aria-label={label} style={style}
            className={cn('max-w-32 truncate whitespace-nowrap rounded-full border bg-background px-1.5 text-[10px] font-semibold leading-4 shadow-sm hover:bg-foreground hover:text-background', style && 'absolute -translate-1/2')}>
            {style ? chipLabel(a) : zone(a)} {loaded ? n : '…'}
            {fav.length > 0 && <Star className={cn('-mt-0.5 ml-0.5 inline size-2.5 text-amber-500', loaded && favFree && 'fill-current')} />}
          </button>
        </TooltipTrigger>
        <TooltipContent>{zone(a)} · {loaded ? `${n} seats free` : 'scanning'}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <div className="floor-row relative flex w-full items-center gap-4" style={{ marginTop: i ? -70 : 0, zIndex: LEVELS.length - i }}>
      <div className="w-20 shrink-0">
        <div className="sbp-fade text-2xl font-semibold">{lvLabel(lv)}</div>
        <div className="sbp-fade text-xs text-muted-foreground">{loaded ? `${free} seats free` : 'Scanning…'}</div>
      </div>
      <div className="floor w-full max-w-[560px] rounded-2xl border bg-card p-3 shadow-xl">
        {shown.length > 0 && <div className="relative">
          <img src={IMG + shown[0].fp} alt={`Level ${lv} floor plan`} className="block w-full select-none rounded-lg" draggable={false} />
          {/* Zone shapes traced from the markers NLB draws on the plan, so rotated zones line up. */}
          <div className="zone-fx absolute inset-0">
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="size-full" aria-hidden>
            {shown.map(a => (
              <polygon key={a.id} points={a.poly!.join(' ')} onClick={() => onZone(a.id)}
                fill={color(Math.max(0, ...a.names.map(s => runs.get(s)?.len ?? 0)), 0.6)}
                stroke="white" strokeWidth={2} vectorEffect="non-scaling-stroke"
                className="zone cursor-pointer transition hover:stroke-foreground" />
            ))}
          </svg>
          </div>
          {shown.map(a => chip(a, { left: a.poly!.reduce((s, p) => s + p[0], 0) / 4 * 100 + '%', top: a.poly!.reduce((s, p) => s + p[1], 0) / 4 * 100 + '%' }))}
        </div>}
        {/* Zones on another plan of this level (tapping shows that plan too), or with no plan at all. */}
        {rest.length > 0 && <div className={cn('flex flex-wrap gap-1.5', shown.length && 'mt-2')}>
          {rest.map(a => chip(a, undefined, () => { const k = plans.findIndex(g => g.includes(a)); if (k >= 0) setPi(k); onZone(a.id) }))}
        </div>}
      </div>
    </div>
  )
}

function ZoneView({ area, avail, runs, favs, selected, onClose, onSeat, children }: {
  area: Area; avail: Avail; runs: Map<string, Run>; favs: Set<string>; selected?: string; onClose: () => void; onSeat: (seat: string) => void; children?: React.ReactNode
}) {
  const free = area.names.filter(s => runs.get(s)?.len).length
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="top-[calc(var(--sbp-nav-t,0px)+.5rem)] bottom-[calc(var(--sbp-nav-b,0px)+.5rem)] flex translate-y-0 flex-col sm:max-w-4xl" onOpenAutoFocus={e => e.preventDefault()}>
      <DialogHeader className="flex flex-row flex-wrap items-center gap-3 pr-8">
        <DialogTitle className="text-lg">{area.name}</DialogTitle>
        <Badge variant="secondary">{free}/{area.names.length} free</Badge>
        <DialogDescription className="sr-only">Seat plan. Pick a seat to see its hours and book it below.</DialogDescription>
      </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
          <SeatPlan area={area} avail={avail} runs={runs} favs={favs} selected={selected} onSeat={onSeat} />
        </div>
        <div className="shrink-0 border-t pt-3">
          {children ?? <p className="py-2 text-center text-sm text-muted-foreground">Tap a seat to see its hours, book it or star it.</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// The zone's seat plan image with a tappable, colour-coded button per seat; seats NLB's plan doesn't show are tiles below.
function SeatPlan({ area, avail, runs, favs, selected, onSeat }: { area: Area; avail: Avail; runs: Map<string, Run>; favs: Set<string>; selected?: string; onSeat: (seat: string) => void }) {
  // Seat numbers only when every seat shares one letter prefix (S12 -> 12); mixed zones keep the full name.
  const strip = new Set(area.names.map(n => n.match(/^[A-Z]+/)?.[0])).size === 1
  const label = (n: string) => strip ? n.replace(/^[A-Z]+/, '') : n
  const sel = selected && AREA_OF.get(selected) === area ? area.seats.find(s => s[0] === selected) : undefined
  const tip = (n: string, button: React.ReactElement) => (
    <Tooltip key={n}>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent><HourStrip name={n} a={avail[n] ?? []} /></TooltipContent>
    </Tooltip>
  )
  const aria = (n: string) => `${n}, ${runs.get(n)?.len ? runs.get(n)!.len + 'h free' : 'fully booked'}${favs.has(n) ? ', favorite' : ''}`
  return (
    <>
      {area.sp && (
        <div className="relative overflow-hidden bg-white">
          <img src={IMG + area.sp} alt={`${area.name} seat plan`} className="block w-full select-none" draggable={false} />
          <div className="seat-fx absolute inset-0">
          {area.seats.map(([name, x, y, w, h]) => {
            const sh = area.shapes[name]
            return tip(name,
              <button onClick={() => onSeat(name)} aria-label={aria(name)}
                className={cn('absolute flex items-center justify-center overflow-hidden font-semibold text-slate-900 transition [container-type:inline-size] hover:brightness-110',
                  !sh && '-translate-x-1/2 -translate-y-1/2 rounded-sm border border-white shadow')}
                style={sh
                  ? { left: sh.box[0] * 100 + '%', top: sh.box[1] * 100 + '%', width: sh.box[2] * 100 + '%', height: sh.box[3] * 100 + '%', clipPath: sh.clip }
                  : { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' }}>
                <HourFill a={avail[name] ?? []} />
                {/* Sized to the seat's width so the number fits inside the outline. */}
                <span className={cn('relative leading-none', label(name).length > 3 ? 'text-[min(10px,22cqw)]' : 'text-[min(10px,28cqw)]')}>{label(name)}</span>
              </button>)
          })}
          {/* Star badge at each favourite's top-right corner, outside the seat's clip shape. */}
          {area.seats.filter(([n]) => favs.has(n)).map(([n, x, y, w, h]) => {
            const sh = area.shapes[n], [l, t] = sh ? [sh.box[0] + sh.box[2], sh.box[1]] : [x + w / 2, y - h / 2]
            return <Star key={n} aria-hidden className="pointer-events-none absolute size-3 -translate-1/2 fill-amber-400 text-amber-600" style={{ left: l * 100 + '%', top: t * 100 + '%' }} />
          })}
          </div>
          {/* Selected seat: a blue ring with a short white highlight circling it (outside .seat-fx so the outline filter leaves it alone). */}
          {sel && (() => {
            const sh = area.shapes[sel[0]], [, x, y, w, h] = sel
            const [l, t, bw, bh] = sh ? sh.box : [x - w / 2, y - h / 2, w, h]
            const pts = sh?.pts ?? '0,0 100,0 100,100 0,100'
            return (
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="pointer-events-none absolute overflow-visible"
                style={{ left: l * 100 + '%', top: t * 100 + '%', width: bw * 100 + '%', height: bh * 100 + '%' }}>
                <polygon points={pts} fill="none" stroke="white" strokeWidth={4} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
                <polygon points={pts} fill="none" stroke="#0047bb" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
                <polygon points={pts} fill="none" pathLength={100} className="sbp-comet" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              </svg>
            )
          })()}
        </div>
      )}
      {area.unplaced.length > 0 && (
        <div className="bg-card p-3">
          <div className="mb-2 text-xs text-muted-foreground">{area.sp ? 'Not shown on NLB\'s seat plan' : 'NLB has no seat plan for this zone'}</div>
          <div className="flex flex-wrap gap-2">
            {area.unplaced.map(n => tip(n,
              <button onClick={() => onSeat(n)} aria-label={aria(n)}
                className={cn('relative flex h-10 min-w-10 items-center justify-center overflow-hidden rounded-md border border-white px-1.5 text-xs font-semibold text-slate-900 shadow transition hover:brightness-110',
                  n === selected && 'ring-2 ring-[#0047bb] ring-offset-2 ring-offset-background')}>
                <HourFill a={avail[n] ?? []} />
                <span className="relative">{n}</span>
                {favs.has(n) && <Star aria-hidden className="absolute right-0.5 top-0.5 size-2.5 fill-amber-400 text-amber-600" />}
              </button>))}
          </div>
        </div>
      )}
    </>
  )
}

// Short-lived message at the top of the screen (clear of the bottom nav on phones).
function Toast({ text, onClose, onClick, stay }: { text: string; onClose: () => void; onClick?: () => void; stay?: boolean }) {
  useEffect(() => { if (stay) return; const t = setTimeout(onClose, 6000); return () => clearTimeout(t) }, [text])
  return (
    <div role="status" className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-sm items-center gap-2 rounded-lg border bg-popover px-4 py-3 text-sm shadow-lg animate-in fade-in-0 slide-in-from-top-2">
      {onClick ? <button className="flex-1 text-left" onClick={onClick}>{text}</button> : <span className="flex-1">{text}</span>}
      <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onClose}><X /></Button>
    </div>
  )
}

// What changed between the version this browser last saw and this one: one line per release (its head commit message).
// shortcut: a push with several commits shows only the last one's message; the GitHub link has them all.
const REPO = 'https://github.com/lgf2111/nlb-seatbookingplus'
const patch = (v: string) => +v.split('.')[2] || 0
function WhatsNew({ open, onClose }: { open: boolean; onClose: () => void }) {
  const notes = __CHANGES__.filter(c => patch(c.v) > patch(oldVersion) && patch(c.v) <= patch(__VERSION__))
  const oldSha = __CHANGES__.find(c => c.v === oldVersion)?.sha, newSha = __CHANGES__.find(c => c.v === __VERSION__)?.sha
  const link = oldSha && newSha ? `${REPO}/compare/${oldSha}...${newSha}` : `${REPO}/commits/main`
  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-h-[80vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>What's new</DialogTitle>
          <DialogDescription>{oldVersion} → {__VERSION__}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2 text-sm">
          {notes.map(c => <li key={c.v} className="flex gap-3"><span className="w-14 shrink-0 text-muted-foreground tabular-nums">{c.v}</span><span>{c.msg}</span></li>)}
          {!notes.length && <li className="text-muted-foreground">No notes for this update.</li>}
        </ul>
        <DialogFooter>
          <Button variant="outline" asChild><a href={link} target="_blank" rel="noreferrer">See changes on GitHub</a></Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// Upcoming bookings on the signed-in account, like NLB's My Bookings; cancelling asks for NLB's reason list.
const has = (b: MyBooking, s: string) => !!b.actions?.includes(s)
const status = (b: MyBooking) =>
  ['BookAndCheckIn', 'AutoCheckIn', 'ManualCheckIn', 'OverBookAndCheckIn'].some(s => has(b, s)) ? 'Checked in'
    : has(b, 'ManualPartialCancel') || has(b, 'AutoPartialCancel') ? 'Partially cancelled' : 'Check in within 15 min of start'
function MyBookings({ account, onCancelled }: { account: NonNullable<Account>; onCancelled: (b: MyBooking) => void }) {
  const [now] = useState(Date.now)
  const list = account.bookings.filter(b => !has(b, 'ManualFullCancel') && new Date(b.endTime).getTime() > now)
    .sort((p, q) => p.startTime.localeCompare(q.startTime))
  const [target, setTarget] = useState<MyBooking | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!list.length) return null
  const when = (b: MyBooking) => `${new Date(b.startTime).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${b.startTime.slice(11, 16)}–${b.endTime.slice(11, 16)}`
  const confirm = async () => {
    if (!target) return
    setBusy(true); setErr('')
    const e = await cancelBooking(target.bookingId, reason)
    setBusy(false)
    if (e) return setErr(e)
    onCancelled(target); setTarget(null)
  }
  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-4"><CardTitle className="text-base">My bookings</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] px-4">
        {list.map(b => (
          <div key={b.bookingId} className="flex items-center gap-3 border-b py-2 last:border-0">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{b.seat} · {when(b)}</div>
              <div className="truncate text-xs text-muted-foreground">{b.area}, Level {b.floor} · {status(b)}</div>
            </div>
            {canCancel(b, now) && <Button variant="outline" size="sm" onClick={() => { setTarget(b); setReason(''); setErr('') }}>Cancel</Button>}
          </div>
        ))}
      </CardContent>
      <Dialog open={!!target} onOpenChange={o => !o && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel {target?.seat}?</DialogTitle>
            <DialogDescription>{target && `${when(target)} · ${target.area}`}</DialogDescription>
          </DialogHeader>
          <Select value={reason || undefined} onValueChange={setReason}>
            <SelectTrigger className="w-full" aria-label="Reason for cancellation"><SelectValue placeholder="Reason for cancellation" /></SelectTrigger>
            <SelectContent>{account.reasons.map(([c, n]) => <SelectItem key={c} value={c}>{n}</SelectItem>)}</SelectContent>
          </Select>
          {err && <p className="text-sm text-destructive">Failed: {err}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>Keep it</Button>
            <Button variant="destructive" onClick={confirm} disabled={busy || !reason}>{busy ? 'Cancelling…' : 'Cancel booking'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function HourStrip({ name, a }: { name: string; a: boolean[] }) {
  const r = longestRun(a)
  return (
    <div className="space-y-1.5 py-0.5">
      <div className="font-medium">{name} · {r.len ? `best ${span(r)}` : 'fully booked'}</div>
      <div className="flex gap-0.5">
        {HOURS.map((h, i) => (
          <div key={h} className="flex flex-col items-center gap-0.5">
            <div className={cn('h-4 w-5 rounded-sm', a[i] ? 'bg-emerald-400' : 'bg-muted-foreground/30')} />
            <span className="text-[9px] tabular-nums opacity-70">{h}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// One Share button. With several seats it opens a list to pick whose seat link to send.
function ShareSeats({ seats, small, onShare }: { seats: string[]; small?: boolean; onShare: (seats: string[]) => void }) {
  if (seats.length === 1) return <Button variant="outline" size={small ? 'xs' : 'default'} onClick={() => onShare(seats)}><Share />Share</Button>
  return (
    <Select value="" onValueChange={v => onShare(v === '*' ? seats : [v])}>
      <SelectTrigger size={small ? 'sm' : 'default'} aria-label="Share a seat" className={cn('justify-center data-placeholder:text-foreground', !small && 'w-full sm:w-auto')}><Share />Share</SelectTrigger>
      <SelectContent position="popper"><SelectItem value="*">Send all ({seats.join(', ')})</SelectItem>{seats.map(seat => <SelectItem key={seat} value={seat}>Send {seat}</SelectItem>)}</SelectContent>
    </Select>
  )
}

function BookDialog({ b, area, date, avail, code, account, rest, inline, fav, onFav, onShare, onClose, onBooked }: {
  b: Booking; area: Area; date: string; avail: boolean[]; code?: string; account: Account; rest?: string[]; inline?: boolean; fav: boolean; onFav: () => void
  onShare: (seats: string[], start: number, hours: number) => void
  onClose: () => void; onBooked: (start: number, hours: number) => void
}) {
  const starts = HOURS.map((_, i) => i).filter(i => avail[i])
  const [start, setStart] = useState(b.start)
  const s = start ?? starts[0]
  const quotaH = account?.quota != null ? Math.floor(account.quota / 60) : MAX_HOURS
  const maxH = s == null ? 0 : Math.min(MAX_HOURS, area.maxMins / 60, quotaH, runFrom(avail, s))
  const [hours, setHours] = useState(b.hours ?? MAX_HOURS)
  const h = Math.min(hours, maxH)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async () => {
    if (s == null || !code) return
    setBusy(true); setErr('')
    const e = await book(area.id, code, date, HOURS[s], h)
    setBusy(false)
    if (e) setErr(e)
    else onBooked(s, h)
  }

  const title = `Book ${b.seat}${rest?.length ? ` (then ${rest.join(', ')} for the others)` : ''}`
  const body = (
      <>
        <HourStrip name={b.seat} a={avail} />
        {starts.length ? (
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5 text-sm font-medium">
              <span>Start</span>
              <Select value={s != null ? String(s) : undefined} onValueChange={v => setStart(+v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{starts.map(i => <SelectItem key={i} value={String(i)}>{hh(HOURS[i])}</SelectItem>)}</SelectContent>
              </Select>
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              <span>Duration</span>
              <Select value={String(h)} onValueChange={v => setHours(+v)} disabled={!maxH}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{Array.from({ length: maxH }, (_, i) => i + 1).map(n => <SelectItem key={n} value={String(n)}>{n} hour{n > 1 ? 's' : ''}</SelectItem>)}</SelectContent>
              </Select>
            </label>
          </div>
        ) : <p className="text-sm text-muted-foreground">This seat has no free hours on {date}.</p>}
        {s != null && h > 0 && <p className="text-sm">{hh(HOURS[s])} – {hh(HOURS[s] + h)}{rest?.length ? `. ${rest.join(', ')} ${rest.length > 1 ? 'are' : 'is'} saved to book next, each on that person's account.` : ''}</p>}
        {account?.quota === 0 && <p className="text-sm text-destructive">This account has used today's 4 hours.</p>}
        {err && <p className="text-sm text-destructive">Failed: {err}</p>}
      </>
  )
  const actions = (
    <>
      <Button variant="ghost" className="sm:mr-auto" onClick={onFav} aria-pressed={fav}>
        <Star className={cn('text-amber-500', fav && 'fill-current')} />{fav ? 'Favorite' : 'Add to favorites'}
      </Button>
      {/* Group: send the others their seats now; solo: send this seat to someone else. */}
      {s != null && h > 0 && <ShareSeats seats={rest?.length ? rest : [b.seat]} onShare={seats => onShare(seats, s, h)} />}
      <Button variant="outline" onClick={onClose}>{inline ? 'Close' : 'Cancel'}</Button>
      {account
        ? <Button className="bg-[var(--cta)] hover:bg-[var(--cta)]/90" onClick={submit} disabled={busy || !h || !code}>{busy ? 'Booking…' : 'Book'}</Button>
        : <Button onClick={login}><LogIn />Log in to book</Button>}
    </>
  )
  if (inline) return (
    <div className="space-y-3">
      <div className="text-sm font-semibold">{title}</div>
      {body}
      <div className="flex flex-wrap justify-end gap-2">{actions}</div>
    </div>
  )
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{area.name} · {date}</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// Saved accounts: picking one swaps to its saved session and reloads; "+" signs in (a new account, if one is signed in).
function ProfileMenu({ current, profiles }: { current?: string; profiles: string[] }) {
  const names = current && !profiles.includes(current) ? [current, ...profiles] : profiles
  const pick = (v: string) => v === current || (v === '+' ? (current ? addAccount(current) : login()) : v === '-' ? logout(current) : switchTo(current, v))
  return (
    <Select value={current ?? ''} onValueChange={pick}>
      <SelectTrigger size="sm" aria-label={current ? `Signed in as ${current}. Switch profile` : 'Switch profile'} title={current}><UserRound />
        <SelectValue placeholder="Log in">{current && initials(current)}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        {names.map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}
        {names.length > 0 && <SelectSeparator />}
        {current ? canSwitch && <SelectItem value="+"><UserPlus />Add account</SelectItem> : <SelectItem value="+"><LogIn />Log in</SelectItem>}
        {current && <SelectItem value="-"><LogOut />Log out</SelectItem>}
      </SelectContent>
    </Select>
  )
}

function SettingsPage({ s, onChange, profiles, current, onRemove, onDone }: {
  s: Settings; onChange: (s: Settings) => void; profiles: string[]; current?: string; onRemove: (name: string) => void; onDone: () => void
}) {
  const fav = s.favs[BR.id] ?? ''
  const row = (label: string, value: string, set: (v: string) => void, opts: [string, string][]) => (
    <div className="flex items-center justify-between gap-4 py-2">
      <span className="text-sm">{label}</span>
      {/* Two choices: show both at once instead of a dropdown. */}
      {opts.length === 2 ? (
        <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={v => v && set(v)} aria-label={label}>
          {opts.map(([v, l]) => <ToggleGroupItem key={v} value={v}>{l}</ToggleGroupItem>)}
        </ToggleGroup>
      ) : <Select value={value} onValueChange={set}>
        <SelectTrigger size="sm" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{opts.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>}
    </div>
  )
  return (
    <Card className="mx-auto w-full max-w-lg">
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>Saved on this device.</CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {row('Theme', s.theme, v => onChange({ ...s, theme: v as Settings['theme'] }), [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']])}
        {row('Navigation bar', s.nav, v => onChange({ ...s, nav: v as Settings['nav'] }), [['auto', 'Auto (bottom on phones)'], ['top', 'Top'], ['bottom', 'Bottom']])}
        {row('Start in', s.view, v => onChange({ ...s, view: v as Settings['view'] }), [['map', 'Map view'], ['list', 'List view']])}
        {row('Zones in list view show', s.zoneView, v => onChange({ ...s, zoneView: v as Settings['zoneView'] }), [['map', 'Map'], ['list', 'Seat list']])}
        {row('Shared links', s.shareTip ? 'tip' : 'plain', v => onChange({ ...s, shareTip: v === 'tip' }), [['tip', 'With install tip'], ['plain', 'Link only']])}
        {row('Default library', String(s.library), v => onChange({ ...s, library: +v }), LIBRARIES.map(b => [String(b.id), b.name]))}
        {row('Usual group size', String(s.people), v => onChange({ ...s, people: +v }), PEOPLE.map(n => [String(n), n === 1 ? 'Just me' : `${n} together`]))}
        <label className="block py-2">
          <span className="flex items-center justify-between text-sm">Favorite seats at {BR.short}<span className="text-xs text-muted-foreground">{parseSeats(fav).size ? `${[...parseSeats(fav)].filter(n => AREA_OF.has(n)).length} seats` : ''}</span></span>
          {/* text-base: 16px stops iOS zooming in on focus */}
          <input value={fav} onChange={e => onChange({ ...s, favs: { ...s.favs, [BR.id]: e.target.value } })} placeholder="e.g. S1-S12, S20" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            className="mt-1.5 h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-sm dark:bg-input/30" />
          <span className="mt-1 block text-xs text-muted-foreground">Seat numbers or ranges, separated by commas. Seat numbers are on each zone's map. Each library keeps its own list.</span>
        </label>
        {canSwitch && (
          <div className="py-2">
            <div className="mb-1 text-sm">Saved profiles</div>
            {profiles.map(n => (
              <div key={n} className="flex items-center justify-between py-1 text-sm text-muted-foreground">
                {n}{n === current && ' (signed in)'}
                {n !== current && <Button variant="ghost" size="icon-xs" aria-label={`Forget ${n}`} onClick={() => onRemove(n)}><X /></Button>}
              </div>
            ))}
            {!profiles.length && <div className="text-sm text-muted-foreground">None yet. Sign in from the profile menu.</div>}
          </div>
        )}
        <div className="flex justify-between pt-4">
          {/* Public GitHub issues: no email or account of ours exposed. Needs a GitHub account to post. */}
          <Button variant="outline" size="sm" asChild><a href={`${REPO}/issues/new?body=${encodeURIComponent(`\n\n---\nVersion ${__VERSION__}`)}`} target="_blank" rel="noreferrer">Send feedback</a></Button>
          <Button size="sm" onClick={onDone}>Done</Button>
        </div>
      </CardContent>
    </Card>
  )
}

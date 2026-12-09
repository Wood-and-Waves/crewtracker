// Crew clock link tests — pure, no database.
//
//   npm run test:clock
//
// WHY
// ---
// The expiry rule here deliberately DIFFERS from the booking-invite rule, and
// that is exactly the kind of difference somebody later "makes consistent"
// without realising it breaks the feature. A booking request is answered once,
// soon, so capping it at 30 days limits the blast radius of a leaked link. A
// clock link is used every day OF the show, so the same cap would expire every
// link for a show booked two months out before anybody ever clocked in.
//
// The Slack block is tested for what it must NOT contain as much as what it
// must: Slack does not render markdown links, so a bare URL is the only format
// that survives the paste.

import { clockUrl, clockLinkExpiry, isClockLinkExpired, buildSlackList, type ClockLinkRow, pickShowDay, stepDays } from '../../lib/clockLinks.ts'
import { getChronologyError, isEligibleForBatch, roundWallTime, clearBlockedReason, PUNCH_LABELS, CREW_PUNCH_LABELS, type Punch } from '../../lib/punches.ts'
import { punchRefusal } from '../../lib/clockPunch.ts'
import { summarizeCrewHours, type CrewHoursInput } from '../../lib/crewHours.ts'
import { buildCrewMessage } from '../../lib/timesheet.ts'
import { parseTypedTime, formatWallTime, typedTimeText } from '../../lib/typedTime.ts'
import { retryFetch, NETWORK_MESSAGE, NETWORK_CODE } from '../../lib/supabase/retryFetch.ts'

let pass = 0, fail = 0
const check = (name: string, actual: unknown, expected: unknown) => {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  a === e ? (pass++, console.log(`  ✓ ${name}`))
          : (fail++, console.log(`  ✗ ${name}\n      expected ${e}, got ${a}`))
}

console.log('\nclockUrl')
check('joins origin and token',
  clockUrl('https://crewtracker.app', 'abc'), 'https://crewtracker.app/clock/abc')
check('tolerates a trailing slash rather than doubling it',
  clockUrl('https://crewtracker.app/', 'abc'), 'https://crewtracker.app/clock/abc')
check('carries a preview origin through unchanged',
  clockUrl('https://crewtracker-git-scheduling-crew-tracker.vercel.app', 'abc'),
  'https://crewtracker-git-scheduling-crew-tracker.vercel.app/clock/abc')

console.log('\nclockLinkExpiry')
// Exact instants, not date fragments: the whole point is that the answer does
// NOT depend on the machine running this, so a date-only assertion would pass
// on a Mac in Chicago and hide the UTC-server bug entirely.
check('6am the morning after, in the show\'s zone (Chicago, CDT = UTC-5)',
  clockLinkExpiry('2026-09-10', 'America/Chicago'), '2026-09-11T11:00:00.000Z')
// The load-bearing case. Computing this in UTC would give 2026-09-11T00:00Z,
// which is 5pm on the show's LAST DAY in California — every link dead before
// wrap.
check('a Los Angeles show does not expire before its own last night',
  clockLinkExpiry('2026-09-10', 'America/Los_Angeles'), '2026-09-11T13:00:00.000Z')
check('east of UTC works too (Tokyo, UTC+9)',
  clockLinkExpiry('2026-09-10', 'Asia/Tokyo'), '2026-09-10T21:00:00.000Z')
check('crosses a month boundary',
  clockLinkExpiry('2026-09-30', 'America/Chicago'), '2026-10-01T11:00:00.000Z')
check('crosses a year boundary, and CST is UTC-6 in January',
  clockLinkExpiry('2026-12-31', 'America/Chicago'), '2027-01-01T12:00:00.000Z')
// NOT the booking-invite min(30 days, …) rule.
check('a show a year out still gets a link that lasts until the show',
  clockLinkExpiry('2027-06-01', 'America/Chicago'), '2027-06-02T11:00:00.000Z')

console.log('\nbuildSlackList')
const rows: ClockLinkRow[] = [
  { crewMemberId: '1', name: 'Avery Ferreira', token: 'tok-a', revokedAt: null },
  { crewMemberId: '2', name: 'Casey Delgado', token: 'tok-b', revokedAt: null },
]
const text = buildSlackList('Northwind', rows, 'https://crewtracker.app')
check('one line per person, bare URL',
  text.includes('Avery Ferreira: https://crewtracker.app/clock/tok-a'), true)
check('no markdown — Slack would paste the brackets literally',
  /\[.*\]\(.*\)/.test(text), false)
check('tells them the link is theirs to keep',
  text.includes('bookmark it'), true)
check('nobody missing, so no missing heading', text.includes('No link yet'), false)

const withGaps = buildSlackList('Northwind', [
  ...rows,
  { crewMemberId: '3', name: 'Rowan Aoki', token: null, revokedAt: null },
  { crewMemberId: '4', name: 'Quinn Whitfield', token: 'tok-d', revokedAt: '2026-09-01T00:00:00Z' },
], 'https://crewtracker.app')
// Surfaced, not silently dropped: a PM copying this must be able to see who
// cannot clock in, rather than finding out on site.
check('names people with no link', withGaps.includes('Rowan Aoki'), true)
check('treats a revoked link as no link', withGaps.includes('Quinn Whitfield'), true)
check('a revoked token is never printed as a usable URL',
  withGaps.includes('clock/tok-d'), false)

// ---------------------------------------------------------------------------
// The rule the PUBLIC punch route has to compose, and the reason it is two
// checks and not one.
//
// This is a regression test for a real bug: /api/clock/punch originally called
// getChronologyError alone, and accepted an M1 In from somebody who had never
// gone to lunch. Chronology only orders the punches that EXIST — with no M1
// Out there is no earlier time to contradict, so it passes. "The previous
// punch must exist" is a SEPARATE rule, and isEligibleForBatch is where this
// app already keeps it.
//
// None of this is enforced by the database: punches has no chronology trigger
// and no uniqueness on (timecard_id, punch_type). A signed-in PM gets these
// rules from the tracker UI. An unauthenticated stranger gets them only if the
// route applies them itself.
console.log('\nserver-side punch guards')

const at = (iso: string, type: string): Punch =>
  ({ id: type, punch_type: type as Punch['punch_type'], punched_at: iso })

const started = [at('2026-09-04T13:00:00Z', 'start')]

// The bug, stated as a test: chronology alone says yes.
check('chronology ALONE waves through M1 In with no M1 Out',
  getChronologyError(new Date('2026-09-04T18:00:00Z'), 'meal_in', started), null)
// Eligibility is what catches it.
check('eligibility catches the missing M1 Out',
  isEligibleForBatch(started, false, 'meal_in'), false)
check('and allows the punch that really is next',
  isEligibleForBatch(started, false, 'meal_out'), true)

check('cannot wrap before starting',
  isEligibleForBatch([], false, 'end'), false)
check('can start from nothing',
  isEligibleForBatch([], false, 'start'), true)
check('no punches at all on a travel day',
  isEligibleForBatch(started, true, 'meal_out'), false)

const wrapped = [...started, at('2026-09-04T22:00:00Z', 'end')]
// Wrapping first and filling the lunch in afterwards is an ordinary end of day
// (Dan, 2026-10-28: M1 IN ALL refused on a room he had just wrapped). The
// ORDER is chronology's job, below.
check('a meal punch is still allowed after wrap',
  isEligibleForBatch(wrapped, false, 'meal_out'), true)
check('but it still needs its predecessor after wrap',
  isEligibleForBatch(wrapped, false, 'meal_in'), false)
check('and a meal that lands after the wrap is refused by chronology',
  getChronologyError(new Date('2026-09-04T23:00:00Z'), 'meal_out', wrapped),
  'M1 Out must be before Wrap.')

// Chronology still does the job eligibility cannot: ordering the times.
check('a lunch that ends before it starts is refused',
  getChronologyError(new Date('2026-09-04T12:00:00Z'), 'meal_in',
    [...started, at('2026-09-04T18:00:00Z', 'meal_out')]),
  'M1 In must be after M1 Out.')
check('and a start after the wrap is refused',
  getChronologyError(new Date('2026-09-04T23:00:00Z'), 'start', wrapped),
  'Start must be before Wrap.')

// ---------------------------------------------------------------------------
// Snapping a crew-picked time to the company's grid.
//
// This is NOT the rounding calculateNetHours does. That one ceilings a
// finished day's total net minutes; this one moves the punch itself. Same org
// setting, different operation, and they are not interchangeable — 8:07→17:52
// billed as a duration is 8.75h at a 15-minute grid, but snapped to 8:00→18:00
// it is 9.0h. Anyone "unifying" them should read roundWallTime's header first.
console.log('\ncrew punch rounding')

check('exact-minute orgs are left alone', roundWallTime('08:07', 1), { timeStr: '08:07', dayOffset: 0 })
check('0 is treated as exact, not as a divide-by-zero', roundWallTime('08:07', 0), { timeStr: '08:07', dayOffset: 0 })

// ALWAYS UP, never nearest. 08:07 and 08:14 both go to 08:15 — under nearest
// rounding the first would have gone back to 08:00.
check('one minute past the mark still goes to the NEXT mark',
  roundWallTime('08:01', 15), { timeStr: '08:15', dayOffset: 0 })
check('08:07 rounds UP, not back to 08:00',
  roundWallTime('08:07', 15), { timeStr: '08:15', dayOffset: 0 })
check('08:14 rounds up', roundWallTime('08:14', 15), { timeStr: '08:15', dayOffset: 0 })
check('already on the grid does NOT jump a mark',
  roundWallTime('08:15', 15), { timeStr: '08:15', dayOffset: 0 })
check('midnight is on the grid and stays put',
  roundWallTime('00:00', 15), { timeStr: '00:00', dayOffset: 0 })
check('carries into the next hour', roundWallTime('08:53', 15), { timeStr: '09:00', dayOffset: 0 })

check('half-hour grid rounds up', roundWallTime('17:12', 30), { timeStr: '17:30', dayOffset: 0 })
check('half-hour grid, just past the hour', roundWallTime('17:01', 30), { timeStr: '17:30', dayOffset: 0 })
check('half-hour grid, on the mark', roundWallTime('17:30', 30), { timeStr: '17:30', dayOffset: 0 })

// The case that silently produces an invalid "24:00" if dayOffset is dropped.
check('23:46 at a quarter grid becomes midnight TOMORROW',
  roundWallTime('23:46', 15), { timeStr: '00:00', dayOffset: 1 })
check('23:45 is on the grid, so it stays today',
  roundWallTime('23:45', 15), { timeStr: '23:45', dayOffset: 0 })
check('23:31 at a half-hour grid rolls over too',
  roundWallTime('23:31', 30), { timeStr: '00:00', dayOffset: 1 })

check('garbage in is returned untouched rather than becoming 00:00',
  roundWallTime('not-a-time', 15), { timeStr: 'not-a-time', dayOffset: 0 })

// ---------------------------------------------------------------------------
// Expiry is DERIVED from the show, never read from clock_links.expires_at.
//
// Regression test for a real bug: `add_show_day` extends shows.end_date, so a
// link minted while the show ran Sep 4–8 kept an expiry of Sep 9 even after the
// show grew to Sep 10. The whole crew would have been locked out on the last
// two days — the days they most need to clock out — and told to go ask their PM.
console.log('\nlink expiry derives from the show')

const tz = 'America/Chicago'
const during = new Date('2026-09-06T15:00:00Z')

check('live while the show is running', isClockLinkExpired('2026-09-08', tz, during), false)
check('live on the show\'s own last day',
  isClockLinkExpired('2026-09-08', tz, new Date('2026-09-08T23:00:00Z')), false)
check('still live at 3am after the last night (expiry is 6am the morning after)',
  isClockLinkExpired('2026-09-08', tz, new Date('2026-09-09T08:00:00Z')), false)
check('expired once the morning after has passed',
  isClockLinkExpired('2026-09-08', tz, new Date('2026-09-09T12:00:00Z')), true)

// The bug itself: a show that grew must keep its links alive.
const mintedFor = '2026-09-08'          // what expires_at was computed from
const showGrewTo = '2026-09-10'          // after add_show_day ran twice
const lastDay = new Date('2026-09-10T20:00:00Z')
check('the STORED expiry would already have lapsed',
  new Date(clockLinkExpiry(mintedFor, tz)) <= lastDay, true)
check('but the derived one is still live, because the show grew',
  isClockLinkExpired(showGrewTo, tz, lastDay), false)

// ---------------------------------------------------------------------------
// Crew may clear a punch they entered themselves — but not one that a later
// punch depends on. Deleting from the middle of a day is what would leave
// mealBreakPairs() reading a lunch that ended without starting.
console.log('\nclearing a punch')

const full = [
  at('2026-09-05T13:00:00Z', 'start'),
  at('2026-09-05T18:00:00Z', 'meal_out'),
  at('2026-09-05T19:00:00Z', 'meal_in'),
  at('2026-09-05T23:00:00Z', 'end'),
]

check('the wrap can always go — nothing depends on it',
  clearBlockedReason(full, 'end'), null)
check('M1 In can go once it is the last meal punch',
  clearBlockedReason(full, 'meal_in'), null)
check('M1 Out cannot go while M1 In still needs it',
  clearBlockedReason(full, 'meal_out'), 'Clear M1 In first — it needs M1 Out.')
// Names the FIRST dependent in punch order, not all of them — clearing a start
// on a full day would orphan M1 Out, M1 In and Wrap, and listing three things
// to do is worse than naming the next one.
check('start cannot go while anything still needs it',
  clearBlockedReason(full, 'start'), 'Clear M1 Out first — it needs Start.')

const startOnly = [at('2026-09-05T13:00:00Z', 'start')]
check('a lone start clears fine', clearBlockedReason(startOnly, 'start'), null)

const startAndOut = [full[0], full[1]]
check('M1 Out clears once M1 In is gone', clearBlockedReason(startAndOut, 'meal_out'), null)
check('start still blocked by an M1 Out that needs it',
  clearBlockedReason(startAndOut, 'start'), 'Clear M1 Out first — it needs Start.')

console.log('\n=== punchRefusal: the one crew-punch decision both routes share ===')
{
  const P = (type: string, at: string, source: 'staff' | 'crew' = 'crew') =>
    ({ id: type, punch_type: type as any, punched_at: at, source })
  const started = [P('start', '2026-09-01T13:00:00Z')]
  check('a fresh start is allowed', punchRefusal([], false, null, 'start', undefined), null)
  check('M1 In without M1 Out is refused (the two-check rule)',
    typeof punchRefusal(started, false, null, 'meal_in', undefined), 'string')
  check('a travel day refuses everything', typeof punchRefusal([], true, null, 'start', undefined), 'string')
  check('a cancelled day refuses everything', typeof punchRefusal([], false, 'cancelled', 'start', undefined), 'string')
  check('a no-show day refuses everything', typeof punchRefusal([], false, 'no_show', 'start', undefined), 'string')
  check('correcting your own punch skips the order rule',
    punchRefusal(started, false, null, 'start', started[0]), null)
  const pmStart = [P('start', '2026-09-01T13:00:00Z', 'staff')]
  check('a PM-entered punch cannot be changed',
    typeof punchRefusal(pmStart, false, null, 'start', pmStart[0]), 'string')
  check('wrap after start is allowed', punchRefusal(started, false, null, 'end', undefined), null)
}

console.log('\n=== the crew read Meal 1, the PM reads M1 ===')
// Dan, 2026-09-20: "M1 and M2 have shown a little bit of confusion." The crew
// screen spells them out; the tracker keeps the shorthand because its desktop
// grid is eight equal columns and the long form does not fit one. Both maps
// are pinned so neither drifts into the other's surface.
{
  // START AND END, not out and in (Dan, 2026-10-04). `meal_out` is the punch
  // that BEGINS the break, so "Out" named a meal starting — which is the half
  // of this that spelling M1 out never fixed.
  check('the crew screen says the first meal STARTS', CREW_PUNCH_LABELS.meal_out, 'Meal 1 Start')
  check('and that the second ENDS', CREW_PUNCH_LABELS.meal2_in, 'Meal 2 End')
  check('nothing a crew member reads says out or in',
    /\b(Out|In)\b/.test(Object.values(CREW_PUNCH_LABELS).join(' ')), false)
  check('Start and Wrap are the same words either way',
    [CREW_PUNCH_LABELS.start, CREW_PUNCH_LABELS.end], [PUNCH_LABELS.start, PUNCH_LABELS.end])
  check('the tracker keeps the shorthand', PUNCH_LABELS.meal_out, 'M1 Out')

  // The refusals a crew member reads have to match the cells they are looking
  // at, or the screen says Meal 1 and the error underneath says M1.
  const started: Punch[] = [{ id: 'a', punch_type: 'start', punched_at: '2026-09-01T13:00:00Z' }]
  check('the refusal names the punch the way the cell does',
    punchRefusal(started, false, null, 'meal_in', undefined),
    'Your Meal 1 Start isn\u2019t recorded yet. Ask your PM if that\u2019s not right.')
  check('so does a chronology refusal',
    getChronologyError(new Date('2026-09-01T12:00:00Z'), 'meal_out', started, CREW_PUNCH_LABELS),
    'Meal 1 Start must be after Start.')
  check('and a blocked clear',
    clearBlockedReason(
      [...started, { id: 'b', punch_type: 'meal_out', punched_at: '2026-09-01T18:00:00Z' },
       { id: 'c', punch_type: 'meal_in', punched_at: '2026-09-01T19:00:00Z' }],
      'meal_out', CREW_PUNCH_LABELS),
    'Clear Meal 1 End first \u2014 it needs Meal 1 Start.')
  // The default is still the PM's, so nothing on the tracker moved.
  check('the tracker still reads M1', getChronologyError(new Date('2026-09-01T12:00:00Z'), 'meal_out', started),
    'M1 Out must be after Start.')
}

console.log('\n=== the texted timesheet can carry their hours page ===')
// Dan, 2026-09-27: send each person their own tracker link with the hours text
// once the show is over. The hours page was already built to outlive the show
// (it renders on an expired link and a finalized one), so this is plumbing.
{
  const plain = buildCrewMessage('Grant Estes', 'Children\u2019s Hunger Fund', 'SHEET')
  const withUrl = buildCrewMessage('Grant Estes', 'Children\u2019s Hunger Fund', 'SHEET',
    'https://crewtracker.app/clock/abc?v=hours')

  check('without a link the message is exactly what it was',
    plain.includes('See it day by day'), false)
  check('with one, the link is in there',
    withUrl.includes('See it day by day: https://crewtracker.app/clock/abc?v=hours'), true)
  // POSITION IS THE DESIGN: after the totals, before "let me know if this does
  // not match" — the link is the answer to that sentence. Below the sign-off it
  // is buried; above the sheet it invites a tap before reading.
  check('it sits after the sheet and before the check-my-work line',
    withUrl.indexOf('SHEET') < withUrl.indexOf('See it day by day')
      && withUrl.indexOf('See it day by day') < withUrl.indexOf('Please let me know'), true)
  check('and still above the sign-off',
    withUrl.indexOf('See it day by day') < withUrl.indexOf('Sent from CrewTracker.app'), true)
  // Null is the no-link case the reports page passes, and must read as absent
  // rather than printing "null".
  check('an explicit null adds nothing',
    buildCrewMessage('Grant', 'Show', 'SHEET', null), plain.replace('Grant Estes', 'Grant').replace('Children\u2019s Hunger Fund', 'Show'))
}

console.log('\n--- which day a crew screen opens on ---')
{
  const run = ['2026-09-10', '2026-09-11', '2026-09-12']

  // During the show, today wins.
  check('today, when the show runs today', pickShowDay(run, '2026-09-11'), '2026-09-11')
  check('a requested day of this show is honoured', pickShowDay(run, '2026-09-11', '2026-09-12'), '2026-09-12')
  check('a day the show does not run is ignored', pickShowDay(run, '2026-09-11', '2026-09-20'), '2026-09-11')

  // Outside the run — the case that gave a dead screen before 2026-09-08.
  check('before it starts, the first day', pickShowDay(run, '2026-09-08'), '2026-09-10')
  check('after it ends, the last day', pickShowDay(run, '2026-09-30'), '2026-09-12')
  check('a show with no days at all falls back to today', pickShowDay([], '2026-09-08'), '2026-09-08')

  // The arrows walk by DATE, so they work from a date that is not in the list.
  check('from before the show, forward reaches the first day',
    stepDays(run, '2026-09-08'), { prev: null, next: '2026-09-10' })
  check('from after the show, back reaches the last day',
    stepDays(run, '2026-09-30'), { prev: '2026-09-12', next: null })
  check('inside the run, both sides', stepDays(run, '2026-09-11'), { prev: '2026-09-10', next: '2026-09-12' })
  check('the first day has nothing before it', stepDays(run, '2026-09-10'), { prev: null, next: '2026-09-11' })
  check('the last day has nothing after it', stepDays(run, '2026-09-12'), { prev: '2026-09-11', next: null })
}

console.log('\n--- a crew member\'s own hours across the show ---')
{
  // Hours, never money, and never a look at who entered the punch.
  const RULES = {
    overtime_after_hours: 10, double_time_enabled: false, double_time_after_hours: 12,
    travel_rate: 'halfDay', meal_penalty_enabled: false, meal_penalty_grace_period: 6,
    meal_penalty_amount: 0, minimum_meal_break_enabled: true, minimum_meal_break_minutes: 60,
    meal_break_deduction_cap: 60, short_turn_penalty_enabled: false, short_turn_rest_hours: 10,
    continuous_time_enabled: false,
  } as any

  const card = (over: Record<string, unknown> = {}, punches: any[] = []) => ({
    id: 't', crew_member_id: 'c', day_rate: 0, is_travel_day: false, travel_in_day: false,
    travel_out_day: false, pay_as_half_day: false, absence: null, punches, ...over,
  }) as any

  const at = (h: number, m = 0) => `2026-10-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`
  const worked = [
    { punch_type: 'start', punched_at: at(14) },   // 9am Central
    { punch_type: 'end', punched_at: at(23, 30) }, // 6:30pm Central
  ]
  const fmt = (iso: string) => iso.slice(11, 16)

  const rows: CrewHoursInput[] = [
    { date: '2026-10-01', room: 'Ballroom', role: 'A1', timecard: card({}, worked) },
    { date: '2026-10-02', room: 'Ballroom', role: 'A1', timecard: card({ is_travel_day: true }) },
    { date: '2026-10-03', room: 'Ballroom', role: 'A1', timecard: card({}, [worked[0]]) },
    { date: '2026-10-04', room: 'Ballroom', role: 'A1', timecard: card({ absence: 'cancelled' }) },
  ]
  const out = summarizeCrewHours(rows, RULES, 1, fmt)

  // 9am to 6:30pm is 9.5 worked, and the day PAYS 10: a day rounds up to the
  // next whole hour the moment it passes one (Dan, 2026-09-20). The screen
  // shows what is paid, and says so — see the rounding assertions below.
  check('a worked day carries its times and its PAID hours',
    [out.days[0].start, out.days[0].end, out.days[0].hours], ['14:00', '23:30', 10])
  check('and marks itself as rounded, so the screen can explain it',
    [out.days[0].rounded, out.anyRounded], [true, true])
  // A plain travel day has no punches by design — a word, not a blank.
  check('a travel day says Travel and counts nothing',
    [out.days[1].label, out.days[1].hours, out.days[1].start], ['Travel', null, null])
  // The half of the question this screen exists for: did my punches land?
  check('a day started but never wrapped is Missing, not zero',
    [out.days[2].missing, out.days[2].hours], [true, null])
  check('and the screen knows to say so', out.anyMissing, true)
  // A day started and never wrapped earns NO rate yet: there are no hours to
  // read and no way to tell a half day from a full one, so the count waits for
  // the wrap rather than guessing. It appears the moment the day is closed.
  const open = summarizeCrewHours([
    { date: '2026-10-01', room: 'R', role: null, timecard: card({}, worked) },
    { date: '2026-10-02', room: 'R', role: null, timecard: card({}, [worked[0]]) },
  ], RULES, 1, fmt)
  check('an unwrapped day earns no rate yet', open.dayRates, 1)
  // Absent beats everything, the same precedence lib/payroll.ts applies.
  check('a cancelled day says so and shows no times',
    [out.days[3].label, out.days[3].hours, out.days[3].start], ['Cancelled', null, null])
  check('an absent day with a stray punch is still absent',
    summarizeCrewHours([{ date: '2026-10-05', room: 'R', role: null, timecard: card({ absence: 'no_show' }, worked) }],
      RULES, 1, fmt).days[0].label, 'No-show')

  // Only days with hours are worked days; travel and absent are not.
  check('the total counts worked days only, and totals the PAID hours',
    [out.workedDays, out.totalHours], [1, 10])
  // DAY RATES ARE WORKED DAYS ONLY. A travel day is paid its own flat travel
  // amount — often half a day, and a separate line on an invoice — so it is
  // counted beside them, never inside them (Dan, 2026-09-20, on a real show:
  // "It has 3 day rates and 2 travel days plus overtime"). This run is one
  // worked day, one travel day, one never wrapped, one cancelled.
  check('day rates count worked days only', out.dayRates, 1)
  check('and travel is counted beside them, not inside', out.travelDays, 1)
  check('a half day is half a rate, as the texted timesheet counts it',
    summarizeCrewHours([{ date: '2026-10-11', room: 'R', role: null,
      timecard: card({ pay_as_half_day: true }, [
        { punch_type: 'start', punched_at: at(14) },
        { punch_type: 'end', punched_at: at(18) }]) }], RULES, 1, fmt).dayRates, 0.5)
  check('unsorted input still reads in date order',
    summarizeCrewHours([rows[2], rows[0]], RULES, 1, fmt).days.map(d => d.date),
    ['2026-10-01', '2026-10-03'])

  // THE SAME DETAIL THE TEXTED TIMESHEET CARRIES (Dan, 2026-09-09). Two
  // surfaces describing one week differently is how somebody ends up asking
  // which is right — so the numbers come from the same functions.
  const lunch = [
    { punch_type: 'start', punched_at: at(13) },       // 8am Central
    { punch_type: 'meal_out', punched_at: at(18) },
    { punch_type: 'meal_in', punched_at: at(19) },     // an hour
    // 7:30pm Central is half past midnight UTC the NEXT day — and `at()` above
    // is pinned to Oct 1, so this is Oct 2. ("T24:30" would be Invalid Date.)
    { punch_type: 'end', punched_at: '2026-10-02T00:30:00.000Z' },
  ]
  const withLunch = summarizeCrewHours(
    [{ date: '2026-10-07', room: 'R', role: 'A1', timecard: card({}, lunch) }], RULES, 1, fmt)
  // 8am to 7:30pm is 11.5 gross; an hour of lunch comes off, leaving 10.5
  // WORKED. Overtime is computed on PAID hours, which ceiling-round per day —
  // so 10.5 becomes 11 and the overtime is a full hour, not half of one. That
  // is the rule the timesheet and Reports use, and pinning it here is the point
  // of this test: the screen must not invent a friendlier-looking number.
  check('the day carries its PAID hours, not the 10.5 worked', withLunch.days[0].hours, 11)
  check('the meal break is named and capped, in the crew\u2019s words',
    withLunch.days[0].notes.includes('Meal 1 break 60 min'), true)
  check('overtime is the PAID hour, not the worked half hour', withLunch.days[0].overtime, 1)
  check('and totalled for the run', withLunch.overtime, 1)

  // THE BANDS MUST ADD TO THE DAY. This is the whole reason the day shows paid
  // hours rather than worked: 10.5 worked beside ST 10 + OT 1 is a row that
  // does not add up, and somebody reads it as an error in their favour or
  // against it. Pinned for the ordinary day and for the overtime one.
  const adds = (d: { hours: number | null; straight: number; overtime: number; doubleTime: number }) =>
    d.straight + d.overtime + d.doubleTime === d.hours
  check('ST + OT + DT equals the day, on an overtime day', adds(withLunch.days[0]), true)
  check('and on an ordinary one', adds(out.days[0]), true)
  // The numbers live in the bands now; repeating them in the notes is how one
  // hour gets counted twice by a reader.
  check('the notes no longer repeat the overtime',
    withLunch.days[0].notes.some(n => n.startsWith('OT')), false)
  // A count, never what it is worth: that would be money.
  check('no dollar sign anywhere in the notes',
    withLunch.days[0].notes.some(n => n.includes('$')), false)

  // A travel leg is a note, and counts toward travel days without being a
  // travel DAY — those are additive to hours actually worked.
  const hybrid = summarizeCrewHours(
    [{ date: '2026-10-08', room: 'R', role: null, timecard: card({ travel_in_day: true }, worked) }], RULES, 1, fmt)
  // The leg is its own flag with its own tinted line, not a note — one trip
  // said twice in two registers reads as two.
  check('a travel-in leg is flagged, not noted',
    [hybrid.days[0].travelIn, hybrid.days[0].travelOut, hybrid.days[0].notes.includes('Travel in')],
    [true, false, false])
  check('and still has its paid hours', hybrid.days[0].hours, 10)
  check('the travel-leg day is counted', hybrid.travelDays, 1)
  // A worked day carrying a travel leg is ONE day rate plus a travel leg, and
  // the two are reported separately for the same reason.
  check('a travel leg does not add a day rate', hybrid.dayRates, 1)

  // A LEG SHOWS BEFORE THE DAY IS CLOCKED, which is the whole point: it used to
  // be read below the no-punches branch, so a leg a PM had just set stayed
  // invisible until the person wrapped — the one day it needed saying (Dan,
  // 2026-09-21, having just marked Paul travel-in: "His individual page doesn't
  // say anything about it").
  const legNotPunched = summarizeCrewHours(
    [{ date: '2026-10-20', room: 'R', role: null, timecard: card({ travel_in_day: true }) }],
    RULES, 1, fmt, '2026-10-20')
  check('an unpunched day still shows its leg', legNotPunched.days[0].travelIn, true)
  check('and counts it in the run\u2019s travel total', legNotPunched.travelDays, 1)
  check('while earning no day rate, because nothing was worked', legNotPunched.dayRates, 0)

  // UPCOMING IS NOT MISSING. A show opened on day one read MISSING down every
  // row — six alarms about days nobody had reached (Dan, 2026-09-21).
  const run = ['2026-10-20', '2026-10-21', '2026-10-22'].map(date => (
    { date, room: 'R', role: null, timecard: card({}) }
  ))
  const midRun = summarizeCrewHours(run, RULES, 1, fmt, '2026-10-21')
  check('a day already reached with no punches is Missing',
    [midRun.days[0].missing, midRun.days[0].upcoming], [true, false])
  check('today with no punches is Missing too',
    [midRun.days[1].missing, midRun.days[1].upcoming], [true, false])
  check('a day still ahead is upcoming, not missing',
    [midRun.days[2].missing, midRun.days[2].upcoming], [false, true])
  check('so the screen does not raise the alarm for it', midRun.anyMissing, true)
  check('a whole run still ahead raises no alarm at all',
    summarizeCrewHours(run, RULES, 1, fmt, '2026-10-19').anyMissing, false)
  // Omitting today keeps the old behaviour, so an older caller cannot silently
  // start calling every unworked day upcoming.
  check('with no today, nothing is upcoming',
    summarizeCrewHours(run, RULES, 1, fmt).days.map(d => d.upcoming), [false, false, false])

  // A quiet day says nothing extra rather than printing empty detail.
  check('an ordinary day has no notes', out.days[0].notes.length, 0)

  // TWO ROUNDINGS, IN ORDER, and they are not the same rule. The org's punch
  // grid snaps the CLOCK (9:37pm on a 15-minute grid becomes 9:45pm, giving
  // 9.75 worked); the day then rounds UP to the next whole hour to be paid.
  // 9.75 -> 10. Conflating them is how somebody "simplifies" one away.
  const odd = [{ punch_type: 'start', punched_at: at(14) }, { punch_type: 'end', punched_at: at(23, 37) }]
  check('the org grid snaps the clock, then the day rounds up to pay',
    summarizeCrewHours([{ date: '2026-10-06', room: 'R', role: null, timecard: card({}, odd) }], RULES, 15, fmt)
      .days[0].hours, 10)

  // A DAY EXACTLY ON THE HOUR DOES NOT MOVE — "once an hour goes past :00" is
  // the rule, so :00 itself stays put and owes no explanation.
  const exact = [{ punch_type: 'start', punched_at: at(13) }, { punch_type: 'end', punched_at: at(21) }]
  const onTheHour = summarizeCrewHours(
    [{ date: '2026-10-09', room: 'R', role: null, timecard: card({}, exact) }], RULES, 1, fmt)
  check('a day landing exactly on the hour is not rounded',
    [onTheHour.days[0].hours, onTheHour.days[0].rounded, onTheHour.anyRounded], [8, false, false])
  check('and shows no bands, because there is nothing to split',
    [onTheHour.days[0].overtime, onTheHour.days[0].doubleTime], [0, 0])

  // One minute past is a whole hour more. Dan, 2026-09-20: ":01 rounds to the
  // next hour and it should show that."
  const oneMinute = [{ punch_type: 'start', punched_at: at(13) }, { punch_type: 'end', punched_at: '2026-10-01T21:01:00.000Z' }]
  check('one minute past the hour pays the whole next hour',
    summarizeCrewHours([{ date: '2026-10-10', room: 'R', role: null, timecard: card({}, oneMinute) }], RULES, 1, fmt)
      .days[0].hours, 9)
}

// ---- Typing a time on a laptop (2026-12-08) ----
console.log('\nparseTypedTime')
{
  const AM = '07:00', PM = '19:00'
  const t = (s: string, ref = AM, h24 = false) => parseTypedTime(s, ref, h24)
  check('1145a', t('1145a'), '11:45')
  check('1145p', t('1145p'), '23:45')
  check('9a', t('9a'), '09:00')
  check('9 a', t('9 a'), '09:00')
  check('930p', t('930p'), '21:30')
  check('11:45 pm', t('11:45 pm'), '23:45')
  check('11:45 p.m.', t('11:45 p.m.'), '23:45')
  check('1145A, any case', t('1145A'), '11:45')
  check('1800 is 6 PM', t('1800'), '18:00')
  check('18:00 is 6 PM', t('18:00'), '18:00')
  check('2130 is 9:30 PM', t('2130'), '21:30')
  check('0600 is morning, whatever the box held', t('0600', PM), '06:00')
  check('600 takes the morning from a morning box', t('600', AM), '06:00')
  check('600 takes the evening from an evening box', t('600', PM), '18:00')
  check('1145 typed at 11:30am is 11:45 AM', t('1145', '11:30'), '11:45')
  check('600p is 6 PM', t('600p', AM), '18:00')
  check('a bare 1200 is noon', t('1200', PM), '12:00')
  check('a bare 12 is noon', t('12', AM), '12:00')
  check('12a is midnight', t('12a'), '00:00')
  check('12p is noon', t('12p'), '12:00')
  check('0000 is midnight', t('0000', PM), '00:00')
  check('a 24-hour account reads 600 as 6 AM even from an evening box', t('600', PM, true), '06:00')
  check('a 24-hour account reads 1145 as 11:45', t('1145', PM, true), '11:45')
  check('1175 is not a time', t('1175'), null)
  check('2400 is not a time', t('2400'), null)
  check('13p is not a time', t('13p'), null)
  check('0a is not a time', t('0a'), null)
  check('letters are not a time', t('lunch'), null)
  check('empty is not a time', t(''), null)
  check('five digits is not a time', t('11450'), null)
}
console.log('\nformatWallTime / typedTimeText')
check('11:45 AM', formatWallTime('11:45'), '11:45 AM')
check('noon', formatWallTime('12:00'), '12:00 PM')
check('midnight', formatWallTime('00:00'), '12:00 AM')
check('6 PM', formatWallTime('18:00'), '6:00 PM')
check('24-hour account', formatWallTime('18:00', true), '18:00')
check('the box opens on its short form', typedTimeText('07:00'), '7:00a')
check('…in the evening', typedTimeText('19:15'), '7:15p')
check('…for a 24-hour account', typedTimeText('07:00', true), '07:00')
check('what the box opens on reads back as itself', parseTypedTime(typedTimeText('19:15'), '19:15'), '19:15')

console.log('\nretryFetch — a refused read is asked once more')
{
  const realFetch = globalThis.fetch
  const realWarn = console.warn
  console.warn = () => {}
  let calls = 0
  const stub = (statuses: number[]) => {
    calls = 0
    globalThis.fetch = (async () => new Response(null, { status: statuses[Math.min(calls++, statuses.length - 1)] })) as typeof fetch
  }
  const REST = 'https://x.supabase.co/rest/v1/work_days?show_id=eq.1'
  stub([401, 200])
  check('a 401 from the data API is retried…', (await retryFetch(REST)).status, 200)
  check('…exactly once more', calls, 2)
  stub([401, 401])
  check('a second 401 is believed', (await retryFetch(REST)).status, 401)
  check('…and not asked a third time', calls, 2)
  stub([200])
  await retryFetch(REST)
  check('a good answer is asked once', calls, 1)
  stub([401, 200])
  check('sign-in calls are never retried', (await retryFetch('https://x.supabase.co/auth/v1/user')).status, 401)
  stub([401, 200])
  await retryFetch(REST, { method: 'PATCH', body: '{"a":1}' })
  check('a write with a text body is retried (a 401 changed nothing)', calls, 2)
  stub([401, 200])
  await retryFetch(REST, { method: 'POST', body: new Blob(['x']) })
  check('a body that cannot be sent twice is not retried', calls, 1)

  console.log('\nretryFetch — a dropped connection says so in words')
  const drop = () => { calls = 0; globalThis.fetch = (async () => { calls++; throw new TypeError('Load failed') }) as typeof fetch }
  drop()
  const w = await retryFetch(REST, { method: 'POST', body: '{"a":1}' })
  check('a write that cannot connect answers 504 (postgrest-js does not resend it)', w.status, 504)
  check('…sent once, never twice', calls, 1)
  const wb = await w.json()
  check('…with the sentence Dan approved', wb.message, "Couldn't reach the server. Check your connection.")
  check('…and a code the dialog can recognise', wb.code, NETWORK_CODE)
  check('the constant is that sentence', NETWORK_MESSAGE, "Couldn't reach the server. Check your connection.")
  drop()
  check('a read that cannot connect answers 503 (postgrest-js retries reads)', (await retryFetch(REST)).status, 503)
  drop()
  let threw = false
  try { await retryFetch('https://x.supabase.co/auth/v1/user') } catch { threw = true }
  check('auth calls are left exactly as fetch behaves', threw, true)
  const ac = new AbortController(); ac.abort()
  globalThis.fetch = (async (_i: unknown, init?: RequestInit) => { if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError'); return new Response(null) }) as typeof fetch
  let aborted = ''
  try { await retryFetch(REST, { signal: ac.signal }) } catch (e) { aborted = (e as Error).name }
  check('a caller cancelling is passed through, not called a lost connection', aborted, 'AbortError')
  globalThis.fetch = realFetch
  console.warn = realWarn
}

console.log(`\n${pass} passed, ${fail} failed\n`)
process.exit(fail > 0 ? 1 : 0)

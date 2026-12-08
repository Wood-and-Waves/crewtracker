// Reading a time TYPED on a keyboard: "1145a", "930p", "1800", "11:45 pm".
//
// Dan, 2026-12-08: "Currently, I select the hours type 11, tab, 45, tab, p,
// then click 'apply to #' button. It would be good to type 1145a enter." The
// browser's own time field splits into three boxes on a computer, so a laptop
// gets a plain text box read by this, and a phone keeps the native wheel.
//
// The rules, each pinned in scripts/test/clock.mts:
//   - a or p (am/pm, with or without spaces and dots) says the half of the day
//   - an hour over 12, or a leading zero ("0600"), is 24-hour
//   - a bare 12 is noon and a bare 0 or 00 is midnight
//   - otherwise a bare hour takes the half of the day of `reference`, the time
//     the box opened on, so "1145" typed at 11:30 in the morning is 11:45 AM
//   - an account set to 24-hour time reads every bare number as 24-hour
// Anything else is null, and the dialog will not save it.
//
// Returns the time as typed, "HH:MM", NOT rounded: the dialogs round on save
// exactly as they always have (roundWallTime), and the field shows the rounded
// result beside what was typed. Plain module, no 'use client'.

export function parseTypedTime(
  input: string,
  reference: string,
  use24Hour = false,
): string | null {
  const s = input.toLowerCase().replace(/[\s.]/g, '')
  const m = s.match(/^(\d{1,2}):(\d{2})(a|am|p|pm)?$/) ?? s.match(/^(\d{1,4})(a|am|p|pm)?$/)
  if (!m) return null

  let hourStr: string
  let minStr: string
  let half: string | undefined
  if (m[0].includes(':')) {
    ;[, hourStr, minStr, half] = m
  } else {
    const digits = m[1]
    half = m[2]
    if (digits.length <= 2) { hourStr = digits; minStr = '00' }
    else { hourStr = digits.slice(0, -2); minStr = digits.slice(-2) }
  }

  let h = Number(hourStr)
  const min = Number(minStr)
  if (min > 59) return null

  if (half) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (half.startsWith('p') ? 12 : 0)
  } else if (h > 23) {
    return null
  } else if (h > 12 || h === 0 || use24Hour || (hourStr.length === 2 && hourStr.startsWith('0'))) {
    // already 24-hour: an hour past noon, midnight, the account's own
    // setting, or a leading zero ("0600")
  } else if (h === 12) {
    // a bare 12 is noon
  } else {
    const refHour = Number(reference.split(':')[0])
    if (Number.isFinite(refHour) && refHour >= 12) h += 12
  }

  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(h)}:${pad(min)}`
}

/** "11:45 AM", or "18:00" for an account set to 24-hour time. */
export function formatWallTime(time: string, use24Hour = false): string {
  const [h, m] = time.split(':').map(Number)
  const mm = String(m).padStart(2, '0')
  if (use24Hour) return `${String(h).padStart(2, '0')}:${mm}`
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
}

/** What the box opens with: "7:00a", or "07:00" for a 24-hour account. */
export function typedTimeText(time: string, use24Hour = false): string {
  const [h, m] = time.split(':').map(Number)
  const mm = String(m).padStart(2, '0')
  if (use24Hour) return `${String(h).padStart(2, '0')}:${mm}`
  return `${h % 12 === 0 ? 12 : h % 12}:${mm}${h < 12 ? 'a' : 'p'}`
}

'use client'

import { useEffect, useRef, useState } from 'react'
import { parseTypedTime, formatWallTime, typedTimeText } from '@/lib/typedTime'
import { roundWallTime } from '@/lib/punches'
import { cn } from '@/lib/cn'

// The punch time on a COMPUTER: one text box you type "1145a" into, with the
// time it read — already rounded to the company's grid — shown on the right,
// and Enter to apply (Dan, 2026-12-08). Phones keep the browser's own time
// field and its wheel; usePreciseTyping() decides which.
//
// It opens with the cursor in it and the time selected, so typing replaces it.
// What it hands back is the time AS TYPED; the dialogs round on save the way
// they always have, and the right-hand side shows what that rounding will do,
// which is why the "Recorded in N-minute steps" line could go.

export default function TypedTimeField({
  initial,
  roundingMinutes,
  use24Hour = false,
  onChange,
  onEnter,
  onEscape,
}: {
  /** "HH:MM" the box opens on; also decides the half of the day for "1145". */
  initial: string
  roundingMinutes: number
  use24Hour?: boolean
  /** The parsed "HH:MM", or null while the text is not a time. */
  onChange: (time: string | null) => void
  onEnter: () => void
  onEscape: () => void
}) {
  const [text, setText] = useState(() => typedTimeText(initial, use24Hour))
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const parsed = parseTypedTime(text, initial, use24Hour)
  const shown = parsed ? formatWallTime(roundWallTime(parsed, roundingMinutes).timeStr, use24Hour) : null
  const bad = !parsed && text.trim() !== ''

  return (
    <div
      className={cn(
        'flex flex-1 min-w-0 items-center justify-between gap-2 rounded-field bg-surface-2 border px-4 py-3 text-sm',
        bad ? 'border-danger' : 'border-line focus-within:border-accent',
      )}
    >
      <input
        ref={ref}
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        aria-label="Time"
        value={text}
        onChange={e => {
          setText(e.target.value)
          onChange(parseTypedTime(e.target.value, initial, use24Hour))
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (parsed) onEnter()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onEscape()
          }
        }}
        className="min-w-0 flex-1 bg-transparent font-mono text-ink outline-none"
      />
      {shown && <span className="shrink-0 font-semibold text-ink">{shown}</span>}
      {bad && <span className="shrink-0 text-danger">Not a time</span>}
    </div>
  )
}

/**
 * True on a computer with a mouse or trackpad, where typing a time beats the
 * browser's three-box field. A phone, or an iPad without a keyboard case,
 * keeps the native picker. Read once when the dialog opens; dialogs only ever
 * render in the browser, so there is no server render to disagree with.
 */
export function usePreciseTyping(): boolean {
  const [fine] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  )
  return fine
}

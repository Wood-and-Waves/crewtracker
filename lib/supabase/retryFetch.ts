// The one fetch every Supabase data request (/rest/v1/) goes through, in the
// browser and on the server. It does three things, all about saying plainly
// when a request did not happen. Auth requests pass straight through.
//
// 1. A read refused as "not signed in" is asked ONCE more, a second later
//    (2026-12-09). Found in the production edge logs behind Dan's "No days
//    generated for this show yet" on a tab left open: the session renewed
//    (a token lives an hour), the tracker's twelve parallel reads went out a
//    second later on the SAME fresh token, eleven answered 200 and `work_days`
//    alone answered 401, with no reason logged. The same refusal on the `shows`
//    read is a notFound() — the long-parked "random 404, refresh fixes it". A
//    401 means the request was refused at the door and changed nothing, so
//    asking again is safe for writes too; only bodies that can be sent twice
//    (none, or a string — all supabase-js sends there) are retried.
//
// 2. A request that cannot reach the server says so in words (2026-12-09).
//    Dan, in a ballroom on bad wifi, got "TypeError: Load failed" under a Save
//    button. postgrest-js turns any thrown fetch into "<name>: <message>", so
//    the only way to put a plain sentence in `error.message` everywhere at
//    once is to never throw: a dropped connection is answered here with an
//    error response carrying NETWORK_MESSAGE, which postgrest-js reports like
//    any other database error. GETs get a 503, which postgrest-js already
//    retries for reads; writes get a 504, which it does not — a write is never
//    sent twice behind anybody's back, because a dropped connection cannot say
//    whether it arrived.
//
// 3. Nothing waits forever. A request with no answer after TIMEOUT_MS is
//    abandoned and reported the same way. Without it a save on a dying
//    connection sat at "Saving…" until somebody closed the dialog, and closing
//    it said nothing about whether it had saved. Because a timed-out WRITE may
//    in fact have landed, anything that retries one must check first —
//    TimeEntryModal reads the punch back before inserting again, and the batch
//    bar reloads the page after every attempt.

const RETRY_DELAY_MS = 1000
const TIMEOUT_MS = 15000
export const NETWORK_MESSAGE = "Couldn't reach the server. Check your connection."
export const NETWORK_CODE = 'NETWORK'

function unreachable(method: string): Response {
  return new Response(
    JSON.stringify({ message: NETWORK_MESSAGE, code: NETWORK_CODE, details: null, hint: null }),
    { status: method === 'GET' || method === 'HEAD' ? 503 : 504, headers: { 'Content-Type': 'application/json' } },
  )
}

async function attempt(input: string | URL, init: RequestInit | undefined, method: string): Promise<Response> {
  const controller = new AbortController()
  const callerSignal = init?.signal
  // The caller cancelling is not a lost connection: let their abort through
  // untouched, exactly as fetch would have.
  if (callerSignal?.aborted) return fetch(input, init)
  const onCallerAbort = () => controller.abort(callerSignal?.reason)
  callerSignal?.addEventListener('abort', onCallerAbort)
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } catch (err) {
    if (callerSignal?.aborted && !timedOut) throw err
    console.warn(`Database unreachable (${timedOut ? 'no answer in ' + TIMEOUT_MS + 'ms' : String(err)}): ${String(input).split('?')[0]}`)
    return unreachable(method)
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
}

export const retryFetch: typeof fetch = async (input, init) => {
  // Only plain-URL calls to the data API are handled; supabase-js always calls
  // it that way. Anything else — auth included — is an ordinary fetch.
  if (typeof input !== 'string' && !(input instanceof URL)) return fetch(input, init)
  const url = String(input)
  if (!url.includes('/rest/v1/')) return fetch(input, init)
  const method = (init?.method ?? 'GET').toUpperCase()

  const res = await attempt(input, init, method)
  if (res.status !== 401) return res
  const body = init?.body
  if (body != null && typeof body !== 'string') return res
  console.warn(`Database answered 401; asking once more in ${RETRY_DELAY_MS}ms: ${url.split('?')[0]}`)
  await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
  return attempt(input, init, method)
}

// A database read refused as "not signed in" is asked ONCE more, a second
// later, before anybody believes it (2026-12-09).
//
// Found in the production edge logs behind Dan's "No days generated for this
// show yet" on a tab left open: the session renewed at 11:48:23 (a token lives
// an hour, so any tab idle longer renews on its next request), the tracker's
// twelve parallel reads went out a second later carrying the SAME fresh token,
// eleven answered 200 and `work_days` alone answered 401. Supabase logs no
// reason. The page took the failed read for an empty show. The same refusal on
// the `shows` read is a notFound(), which is the long-parked "random 404,
// refresh fixes it". A refresh fixed both because by then the token was
// seconds old, so a short wait and one more try is the same cure, applied
// before anybody sees the wrong page.
//
// Safe for writes as well as reads: a 401 means the request was refused at the
// door and changed nothing, so asking again cannot double anything. Only the
// data API (/rest/v1/) is retried, never auth, and only bodies that can be sent
// twice (none, or a string — which is all supabase-js sends there).

const RETRY_DELAY_MS = 1000

export const retryFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init)
  if (res.status !== 401) return res
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.includes('/rest/v1/')) return res
  if (typeof input !== 'string' && !(input instanceof URL)) return res
  const body = init?.body
  if (body != null && typeof body !== 'string') return res
  console.warn(`Database answered 401; asking once more in ${RETRY_DELAY_MS}ms: ${url.split('?')[0]}`)
  await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
  return fetch(input, init)
}

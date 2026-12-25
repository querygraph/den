import {No, body, now, sha256, cookie, cookies} from './util.js'
import * as login from './login.js'
import * as pages from './pages.js'
import * as publish from './publish.js'
import {tell} from './alert.js'

const DAILY = '17 4 * * *'
const see = (to, headers = {}) => new Response(null, {status: 303, headers: {location: to, ...headers}})
// Names that could be taken for somebody who speaks for the den.
const RESERVED = new Set('admin administrator anthropic den google github help keeper keepers moderator official owner rat rattle root rox security staff support system vox deleted'.split(' '))

async function api(env, request, path) {
  const at = `${request.method} ${path}`
  let found
  if (at === 'PUT /api/v1/releases') return publish.upload(env, request)
  if (at === 'GET /api/v1/me') return publish.whoami(env, request)
  if (at === 'GET /keep/v1/releases') return publish.waiting(env, request)
  if (at === 'POST /keep/v1/names') return publish.sync(env, request)
  if ((found = /^GET \/keep\/v1\/releases\/([0-9a-f-]{36})\/archive$/.exec(at))) return publish.archiveOf(env, request, found[1])
  if ((found = /^POST \/keep\/v1\/releases\/([0-9a-f-]{36})$/.exec(at))) return publish.verdict(env, request, found[1])
  throw new No(404, 'There is nothing here.')
}

async function web(env, request, path) {
  const at = `${request.method} ${path}`
  const visitor = await login.visitor(env, request)
  let found
  if (at === 'GET /') return pages.front(visitor)
  if (at === 'GET /privacy') return pages.privacy(visitor)
  if (at === 'GET /login') return visitor ? see('/me') : pages.login(env)
  if ((found = /^GET \/login\/(github|google)\/back$/.exec(at))) return login.finish(env, request, found[1])
  if ((found = /^GET \/r\/([0-9a-f-]{36})$/.exec(at))) {
    const r = await env.DB.prepare('SELECT releases.*, handle FROM releases LEFT JOIN accounts ON accounts.id = releases.account WHERE releases.id = ?').bind(found[1]).first()
    // Until it's in the den, a release is between its publisher and the keeper.
    if (!r || (r.state !== 'published' && r.account !== visitor?.id)) throw new No(404, 'There is nothing here, or you have to log in to see it.')
    return pages.release(visitor, r)
  }
  if (request.method === 'POST') {
    // A form on another site can't act for somebody who is logged in here.
    if (request.headers.get('origin') !== env.ORIGIN) throw new No(403, 'This came from another site.')
    if ((found = /^\/login\/(github|google)$/.exec(path))) return login.start(env, found[1])
  }
  if (!path.startsWith('/me') && path !== '/logout') throw new No(404, 'There is nothing here.')
  if (!visitor) return see('/login')
  const id = visitor.id
  const db = (sql, ...values) => env.DB.prepare(sql).bind(...values)

  if (at === 'POST /logout') {
    await db('DELETE FROM sessions WHERE hash = ?', await sha256(cookies(request)['__Host-session'])).run()
    return see('/', {'set-cookie': cookie('session', '', 0)})
  }
  const form = request.method === 'POST' ? new URLSearchParams(new TextDecoder().decode(await body(request, 16 << 10))) : null
  if (at === 'POST /me/handle' && !visitor.handle) {
    const handle = (form.get('handle') ?? '').trim()
    if (!/^(?=.{2,30}$)[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(handle)) return pages.handle(visitor, 'Use small letters, digits and single hyphens.')
    if (RESERVED.has(handle)) return pages.handle(visitor, 'That name is kept back. Choose another.')
    const done = await db('UPDATE OR IGNORE accounts SET handle = ? WHERE id = ? AND handle IS NULL', handle, id).run()
    return done.meta.changes ? see('/me') : pages.handle(visitor, 'Somebody has that name. Choose another.')
  }
  if (at === 'POST /me/delete' && (!visitor.handle || form.get('sure') === visitor.handle)) {
    await env.DB.batch([
      db('UPDATE accounts SET deleted = ? WHERE id = ?', now(), id),
      ...['identities', 'sessions', 'tokens', 'events'].map(table => db(`DELETE FROM ${table} WHERE account = ?`, id)),
      db('DELETE FROM logins WHERE link = ?', id),
    ])
    return see('/', {'set-cookie': cookie('session', '', 0)})
  }
  if (!visitor.handle) return pages.handle(visitor)
  if (at === 'POST /me/delete') throw new No(400, `Type \`${visitor.handle}\` to delete the account.`)
  if (at === 'GET /me') {
    const [identities, tokens, releases, names, events] = (await env.DB.batch([
      db('SELECT provider, email FROM identities WHERE account = ? ORDER BY added', id),
      db('SELECT id, name, packages, may_new, expires, used FROM tokens WHERE account = ? AND revoked IS NULL AND expires > ? ORDER BY id DESC', id, now()),
      db('SELECT id, name, version, state, why, created FROM releases WHERE account = ? ORDER BY created DESC, rowid DESC LIMIT 50', id),
      db(`SELECT DISTINCT name FROM owners WHERE (kind = 'account' AND who = CAST(CAST(?1 AS INTEGER) AS TEXT))
          OR (kind = 'github' AND who IN (SELECT subject FROM identities WHERE provider = 'github' AND account = ?1)) ORDER BY name`, id),
      db('SELECT at, what FROM events WHERE account = ? ORDER BY id DESC LIMIT 15', id),
    ])).map(r => r.results)
    return pages.me(visitor, {identities, tokens, releases, names: names.map(n => n.name), events}, env)
  }
  if (at === 'POST /me/tokens') return pages.token(visitor, await publish.newToken(env, id, form))
  if ((found = /^POST \/me\/tokens\/(\d{1,15})\/revoke$/.exec(at))) {
    const gone = await db('UPDATE tokens SET revoked = ? WHERE id = ? AND account = ? AND revoked IS NULL RETURNING name', now(), Number(found[1]), id).first()
    if (gone) await login.note(env, id, `Revoked the token “${gone.name}”`).run()
    return see('/me')
  }
  if ((found = /^POST \/me\/logins\/(github|google)$/.exec(at))) return login.start(env, found[1], id)
  if ((found = /^POST \/me\/logins\/(github|google)\/remove$/.exec(at))) {
    // One login has to stay, even when two windows remove one each.
    // Packages that came by pull request belong to the GitHub account, and stay this person's without it.
    if (found[1] === 'github') {
      await db(`INSERT OR IGNORE INTO owners (name, kind, who) SELECT name, 'account', CAST(CAST(?1 AS INTEGER) AS TEXT) FROM owners
                WHERE kind = 'github' AND who IN (SELECT subject FROM identities WHERE provider = 'github' AND account = ?1)`, id).run()
    }
    const gone = await db('DELETE FROM identities WHERE account = ?1 AND provider = ?2 AND (SELECT count(*) FROM identities WHERE account = ?1 AND provider <> ?2) > 0', id, found[1]).run()
    if (gone.meta.changes) await login.note(env, id, `Removed the login with ${found[1]}`).run()
    return see('/me')
  }
  throw new No(404, 'There is nothing here.')
}

function guarded(answer, env) {
  const headers = new Headers(answer.headers)
  const providers = ['https://github.com', 'https://accounts.google.com', env.FORMS_TO].filter(Boolean).join(' ')
  headers.set('content-security-policy', `default-src 'none'; style-src 'self'; form-action 'self' ${providers}; base-uri 'none'; frame-ancestors 'none'`)
  headers.set('strict-transport-security', 'max-age=31536000')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'same-origin')
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store')
  return new Response(answer.body, {status: answer.status, headers})
}

export default {
  async fetch(request, env) {
    const {pathname: path} = new URL(request.url)
    const machine = path.startsWith('/api/') || path.startsWith('/keep/')
    let answer
    try {
      // Whatever writes or asks a provider costs something, so one address can do it only so often.
      const from = request.headers.get('cf-connecting-ip')
      if ((request.method !== 'GET' || path.endsWith('/back')) && from && !(await env.KNOCK.limit({key: from})).success) {
        throw new No(429, 'That was too often. Wait a minute.')
      }
      if (path === '/style.css') answer = new Response(pages.STYLE, {headers: {'content-type': 'text/css', 'cache-control': 'public, max-age=3600'}})
      else answer = await (machine ? api : web)(env, request, path)
    } catch (error) {
      const known = error instanceof No
      if (!known) console.error(error)
      const [status, why] = known ? [error.status, error.message] : [500, 'Something went wrong here. Try again.']
      answer = machine ? Response.json({errors: [{detail: why}]}, {status}) : pages.page(status === 404 ? 'Not found' : "That didn't work", why, {status})
    }
    return guarded(answer, env)
  },
  /** Every ten minutes the keeper hears of uploads that need a person. Once a day, what is over goes. */
  async scheduled({cron}, env) {
    if (cron !== DAILY) return tell(env)
    const db = (sql, ...values) => env.DB.prepare(sql).bind(...values)
    await env.DB.batch([
      db('DELETE FROM logins WHERE expires < ?', now()),
      db('DELETE FROM sessions WHERE expires < ?', now()),
      db('DELETE FROM events WHERE at < ?', now() - 365 * 86400),
      db("DELETE FROM told WHERE release NOT IN (SELECT id FROM releases WHERE state = 'waiting')"),
    ])
  },
}

// What rat and the keeper's tools talk to. An upload only waits here: nothing in this service can change the den.
import {No, body, now, same, secret, sha256} from './util.js'
import {note} from './login.js'

export const LARGEST = 10 << 20
const META = 256 << 10
export const NAME = /^[a-z][a-z0-9_]{0,63}$/
const VERSION = /^(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})(-[0-9A-Za-z.-]{1,40})?$/
const DAY = 86400
/** In one day. A new account gets fewer names, since that is what somebody who hoards them would make. */
export const LIMITS = {releases: 60, names: 20, namesAtFirst: 5}

const bearer = request => /^Bearer ([\w-]{20,100})$/.exec(request.headers.get('authorization') ?? '')?.[1]

async function tokenOf(env, request) {
  const given = bearer(request)
  const token = given && await env.DB.prepare(
    `SELECT tokens.*, accounts.handle, accounts.created AS since FROM tokens JOIN accounts ON accounts.id = tokens.account
     WHERE hash = ? AND revoked IS NULL AND expires > ? AND deleted IS NULL`).bind(await sha256(given), now()).first()
  if (!token) throw new No(401, 'This token is wrong, expired or revoked. Make another one, and run `rat login`.')
  await env.DB.prepare('UPDATE tokens SET used = ? WHERE id = ?').bind(now(), token.id).run()
  return token
}

export async function whoami(env, request) {
  const token = await tokenOf(env, request)
  return Response.json({handle: token.handle, token: token.name, expires: token.expires})
}

const covers = (token, name) => {
  const list = JSON.parse(token.packages)
  return !list.length || list.some(p => p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : p === name)
}

const OWNS = `EXISTS (SELECT 1 FROM owners WHERE owners.name = ?1 AND ((kind = 'account' AND who = CAST(CAST(?2 AS INTEGER) AS TEXT))
  OR (kind = 'github' AND who IN (SELECT subject FROM identities WHERE provider = 'github' AND account = ?2))))`

/** Cargo's form: the length of some JSON, that, the length of the archive, and that. */
function parts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const bad = new No(400, "That isn't an upload from rat.")
  if (bytes.length < 8) throw bad
  const first = view.getUint32(0, true)
  if (first > META || bytes.length < 8 + first) throw bad
  if (view.getUint32(4 + first, true) !== bytes.length - 8 - first) throw bad
  try {
    return [JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(4, 4 + first))), bytes.subarray(8 + first)]
  } catch {
    throw bad
  }
}

export async function upload(env, request) {
  const token = await tokenOf(env, request)
  const [said, archive] = parts(await body(request, LARGEST + META + 8))
  const {name, release} = said ?? {}
  if (typeof name !== 'string' || !NAME.test(name)) throw new No(400, 'A name has small letters, digits and `_`.')
  if (typeof release !== 'object' || release === null || typeof release.version !== 'string' || !VERSION.test(release.version)) {
    throw new No(400, 'The version is missing or has another form.')
  }
  const {version} = release
  if (archive.length > LARGEST || archive[0] !== 0x1f || archive[1] !== 0x8b) throw new No(400, "The archive isn't a .tar.gz of at most 10 MB.")
  const hash = await sha256(archive)
  if (release.sha256 !== hash) throw new No(400, 'The archive changed on its way here. Try again.')
  if (release.proof?.by !== 'publisher') throw new No(400, 'The den takes only what is proved, and `rat publish` does that.')
  if (release.yanked != null) throw new No(400, 'A new release is never yanked.')
  if (!covers(token, name)) throw new No(403, `This token isn't for \`${name}\`.`)

  const account = token.account
  const [lately] = (await env.DB.prepare(
    `SELECT (SELECT count(*) FROM releases WHERE account = ?1 AND created > ?2) AS releases,
            (SELECT count(*) FROM names WHERE first = ?1 AND created > ?2) AS names`).bind(account, now() - DAY).all()).results
  if (lately.releases >= LIMITS.releases) throw new No(429, `An account can upload ${LIMITS.releases} releases in a day. Go on tomorrow.`)
  // A name with no owner is free: nobody had it, or all that it ever got was refused.
  if (!await env.DB.prepare('SELECT 1 FROM owners WHERE name = ?').bind(name).first()) {
    if (!token.may_new) throw new No(403, `\`${name}\` is new, and this token may only publish names that exist.`)
    const most = now() - token.since < 7 * DAY ? LIMITS.namesAtFirst : LIMITS.names
    if (lately.names >= most) throw new No(429, `This account can take ${most} new names in a day. Go on tomorrow.`)
    // Of two who want it at the same moment, one gets it: the owner is whoever the row of the name says.
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO names (name, created, first) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET created = ?2, first = ?3
                      WHERE NOT EXISTS (SELECT 1 FROM owners WHERE owners.name = ?1)`).bind(name, now(), account),
      env.DB.prepare(`INSERT OR IGNORE INTO owners (name, kind, who) SELECT name, 'account', CAST(first AS TEXT) FROM names
                      WHERE name = ?1 AND first = ?2 AND NOT EXISTS (SELECT 1 FROM owners WHERE owners.name = ?1)`).bind(name, account),
    ])
  }
  const id = crypto.randomUUID()
  const meta = JSON.stringify(release)
  const allowed = await env.DB.prepare(`SELECT ${OWNS} AS yes`).bind(name, account).first('yes')
  if (!allowed) throw new No(403, `\`${name}\` belongs to somebody else.`)
  // The archive first, so that a release which waits always has one.
  await env.INBOX.put(`waiting/${id}`, archive)
  const added = await env.DB.prepare(
    `INSERT OR IGNORE INTO releases (id, name, version, sha256, size, account, meta, state, created)
     SELECT ?3, ?1, ?4, ?5, ?6, ?2, ?7, 'waiting', ?8 WHERE ${OWNS}`)
    .bind(name, account, id, version, hash, archive.length, meta, now()).run()
  if (!added.meta.changes) {
    await env.INBOX.delete(`waiting/${id}`)
    const old = await env.DB.prepare("SELECT id, sha256, state FROM releases WHERE name = ? AND version = ? AND state <> 'refused'").bind(name, version).first()
    if (old?.sha256 === hash) return Response.json({id: old.id, state: old.state, url: `${env.ORIGIN}/r/${old.id}`})
    throw new No(409, `There is another ${name} ${version} already, and a release never changes. \`rat bump\` picks the next number.`)
  }
  await note(env, account, `Uploaded ${name} ${version} with the token “${token.name}”`).run()
  return Response.json({id, state: 'waiting', url: `${env.ORIGIN}/r/${id}`}, {status: 201})
}

// The keeper's part. Its token isn't in the database, so nobody can make one by changing that.
async function keeper(env, request) {
  const given = bearer(request)
  if (!given || !env.KEEPER_HASH || !same(await sha256(given), env.KEEPER_HASH)) throw new No(401, 'Only for the keeper.')
}

export async function waiting(env, request) {
  await keeper(env, request)
  const {results} = await env.DB.prepare(
    `SELECT releases.id, name, version, sha256, state, why, meta, handle, account FROM releases LEFT JOIN accounts ON accounts.id = releases.account
     WHERE state IN ('waiting', 'ready') ORDER BY releases.created, releases.rowid LIMIT 200`).all()
  const owners = (await env.DB.prepare(
    `SELECT owners.name, kind, who FROM owners WHERE name IN (SELECT name FROM releases WHERE state IN ('waiting', 'ready'))`).all()).results
  return Response.json(results.map(r => ({
    ...r, meta: JSON.parse(r.meta), owners: owners.filter(o => o.name === r.name).map(({kind, who}) => ({kind, who})),
  })))
}

export async function archiveOf(env, request, id) {
  await keeper(env, request)
  const file = await env.INBOX.get(`waiting/${id}`)
  if (!file) throw new No(404, 'There is no such upload.')
  return new Response(file.body, {headers: {'content-type': 'application/gzip'}})
}

const NEXT = {ready: ['waiting'], refused: ['waiting', 'ready'], published: ['ready']}

// The keeper's job looked at it, and it needs a person. This is the reason, for its publisher's page and the keeper's email.
async function held(env, id, given) {
  const why = String(given ?? '').trim().slice(0, 8000)
  if (!why) throw new No(400, 'Say why it waits.')
  const old = await env.DB.prepare("SELECT why FROM releases WHERE id = ? AND state = 'waiting'").bind(id).first()
  if (!old) throw new No(409, "It isn't waiting.")
  await env.DB.batch([
    env.DB.prepare("UPDATE releases SET why = ? WHERE id = ? AND state = 'waiting'").bind(why, id),
    // The keeper may have heard that nobody looked at it yet. This is news.
    ...(old.why ? [] : [env.DB.prepare('DELETE FROM told WHERE release = ?').bind(id)]),
  ])
  return Response.json({state: 'waiting'})
}

export async function verdict(env, request, id) {
  await keeper(env, request)
  const {state, why} = JSON.parse(new TextDecoder().decode(await body(request, 64 << 10)))
  if (state === 'waiting') return held(env, id, why)
  if (!Object.hasOwn(NEXT, state) || (state === 'refused' && !String(why ?? '').trim())) throw new No(400, 'Say ready, published, or refused and why.')
  const from = NEXT[state]
  const done = await env.DB.prepare(
    `UPDATE releases SET state = ?, why = ?, decided = ? WHERE id = ? AND state IN (${from.map(() => '?').join(', ')}) RETURNING name, version, account`)
    .bind(state, why ? String(why).slice(0, 8000) : null, now(), id, ...from).first()
  if (!done) throw new No(409, `It isn't ${from.join(' or ')}.`)
  if (state === 'refused') {
    // A name that never got a release goes back, or refusing one would still let somebody hold it.
    const none = `name = ?1 AND NOT EXISTS (SELECT 1 FROM releases WHERE releases.name = ?1 AND state <> 'refused')
                  AND EXISTS (SELECT 1 FROM names WHERE names.name = ?1 AND first IS NOT NULL)`
    await env.DB.prepare(`DELETE FROM owners WHERE ${none}`).bind(done.name).run()
  }
  if (state !== 'ready') await env.INBOX.delete(`waiting/${id}`)
  await note(env, done.account ?? 0, `${done.name} ${done.version}: ${state}`).run()
  return Response.json({state})
}

/** Names that came to the den by pull request, with their owners at GitHub. */
export async function sync(env, request) {
  await keeper(env, request)
  const all = JSON.parse(new TextDecoder().decode(await body(request, 4 << 20)))
  // A name that somebody claimed here isn't given away. The keeper has to settle that.
  const claimed = new Set((await env.DB.prepare(
    "SELECT name FROM names WHERE first IS NOT NULL AND EXISTS (SELECT 1 FROM owners WHERE owners.name = names.name AND kind = 'account')").all()).results.map(r => r.name))
  const jobs = [], taken = []
  for (const [name, who] of Object.entries(all)) {
    if (!NAME.test(name) || !Array.isArray(who) || !who.length || !who.every(n => Number.isSafeInteger(n) && n > 0)) throw new No(400, `The owners of ${name} have another form.`)
    if (claimed.has(name)) {
      taken.push(name)
      continue
    }
    jobs.push(env.DB.prepare('INSERT INTO names (name, created) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET first = NULL').bind(name, now()))
    jobs.push(env.DB.prepare("DELETE FROM owners WHERE name = ? AND kind = 'github'").bind(name))
    for (const n of who) jobs.push(env.DB.prepare("INSERT INTO owners (name, kind, who) VALUES (?, 'github', ?)").bind(name, String(n)))
  }
  if (jobs.length) await env.DB.batch(jobs)
  return Response.json({names: Object.keys(all).length - taken.length, taken})
}

export async function newToken(env, account, form) {
  const name = (form.get('name') ?? '').trim()
  const days = Number(form.get('days'))
  const packages = (form.get('packages') ?? '').split(/[\s,]+/).filter(Boolean)
  if (!name || name.length > 60) throw new No(400, 'Give the token a name of at most 60 letters.')
  if (![7, 30, 90, 365].includes(days)) throw new No(400, 'Choose how long the token is good for.')
  if (packages.length > 50 || !packages.every(p => NAME.test(p.replace(/\*$/, '')))) throw new No(400, 'List names, such as `shape` or `shape_*`.')
  const token = 'den_' + secret()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO tokens (account, name, hash, may_new, packages, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(account, name, await sha256(token), form.get('new') ? 1 : 0, JSON.stringify(packages), now(), now() + days * DAY),
    note(env, account, `Made the token “${name}”`),
  ])
  return token
}

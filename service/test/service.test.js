import assert from 'node:assert/strict'
import {after, before, beforeEach, test} from 'node:test'
import {tell} from '../src/alert.js'
import {KEEPER, hash, world} from './fake.js'

let w
before(async () => { w = await world() })
after(() => w.end())
beforeEach(async () => {
  for (const t of ['told', 'events', 'releases', 'owners', 'names', 'tokens', 'logins', 'sessions', 'identities', 'accounts']) await w.db.prepare(`DELETE FROM ${t}`).run()
})
const count = (table, where = '1') => w.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).first('n')
const keep = (path, json) => w.call('/keep/v1/' + path, {token: KEEPER, ...(json ? {method: 'POST', json} : {})})

test('a first login makes an account, and the next one finds it', async () => {
  const a = await w.person('ann', 7)
  assert.match((await a.go('/me')).text, /<h1>ann<\/h1>/)
  const again = w.browser()
  await again.login('github')
  assert.match((await again.go('/me')).text, /<h1>ann<\/h1>/)
  assert.equal(await count('accounts'), 1)
})

test('one email address at two providers is two accounts, until the person joins them', async () => {
  const a = await w.person('ann', 7)
  w.people.google = {subject: '99', email: 'ann@example.com', verified: true}
  const g = w.browser()
  await g.login('google')
  assert.equal(await count('accounts'), 2)
  assert.equal((await a.login('google', '/me/logins/')).status, 409)
  assert.equal((await g.go('/me/delete', {form: {}})).to, '/')
  assert.equal((await a.login('google', '/me/logins/')).to, '/me')
  const b = w.browser()
  await b.login('google')
  assert.match((await b.go('/me')).text, /<h1>ann<\/h1>/)
  // One login can go, and the last can't.
  await a.go('/me/logins/github/remove', {form: {}})
  await a.go('/me/logins/google/remove', {form: {}})
  assert.equal(await count('identities'), 1)
})

test('the same number at another provider is another person', async () => {
  await w.person('ann', 7)
  await w.person('bob', 7, 'google')
  assert.equal(await count('accounts', 'handle IS NOT NULL'), 2)
})

test('a login works once, in the browser that began it, for its own provider', async () => {
  const a = w.browser()
  const back = await a.consent((await a.go('/login/github', {form: {}})).to)
  assert.equal((await w.browser().go(back)).status, 400)
  assert.equal((await a.go(back)).status, 400, 'a try from elsewhere uses it up')
  const other = await a.consent((await a.go('/login/github', {form: {}})).to)
  assert.equal((await a.go(other.replace('/github/', '/google/'))).status, 400)
  const good = await a.consent((await a.go('/login/github', {form: {}})).to)
  assert.equal((await a.go(good)).to, '/me')
  assert.equal((await a.go(good)).status, 400)
  const late = await a.consent((await a.go('/login/google', {form: {}})).to)
  await w.db.prepare('UPDATE logins SET expires = 5').run()
  assert.equal((await a.go(late)).status, 400)
  assert.equal((await a.go('/login/github/back?state=x&code=y')).status, 400)
})

test('nobody can add their login to an account of somebody else', async () => {
  const a = await w.person('ann', 7)
  w.people.google = {subject: '66', email: 'evil@example.com', verified: true}
  const evil = await w.person('evil', 8)
  const back = await evil.consent((await evil.go('/me/logins/google', {form: {}})).to)
  assert.equal((await a.go(back)).status, 400)
  assert.equal(await count('identities', "provider = 'google'"), 0)
})

test('another site can do nothing here', async () => {
  const a = await w.person('ann', 7)
  for (const origin of ['https://evil.test', 'null', 'http://publish.test.evil.test']) {
    for (const path of ['/me/tokens', '/me/delete', '/logout', '/login/github', '/me/logins/google']) {
      assert.equal((await a.go(path, {form: {name: 'x', days: '7', sure: 'ann'}, headers: {origin}})).status, 403, path)
    }
  }
  assert.equal((await a.go('/me/tokens', {method: 'POST'})).status, 403)
  const {headers} = await a.go('/me')
  assert.match(headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/)
  assert.equal(headers.get('cache-control'), 'no-store')
})

test('cookies are kept from scripts and from other sites', async () => {
  const a = w.browser()
  const answer = await a.go('/login/github', {form: {}})
  assert.match(answer.headers.getSetCookie()[0], /^__Host-login=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/)
  const last = await a.go(await a.consent(answer.to))
  assert.match(last.headers.getSetCookie()[0], /^__Host-session=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax/)
})

test('names of people', async () => {
  w.people.github = {subject: '3', email: 'x@example.com', verified: true}
  const a = w.browser()
  await a.login('github')
  assert.match((await a.go('/me')).text, /Choose a name/)
  assert.equal((await a.go('/me/tokens', {form: {name: 'x', days: '7'}})).text.includes('den_'), false)
  for (const handle of ['', 'A', 'a', 'Ann', '-a', 'a--b', 'a-', 'admin', 'keeper', '<b>', 'ä', 'a'.repeat(31)]) {
    assert.equal((await a.go('/me/handle', {form: {handle}})).status, 400, handle)
  }
  await w.person('ann', 7)
  assert.match((await a.go('/me/handle', {form: {handle: 'ann'}})).text, /Somebody has that name/)
  assert.equal((await a.go('/me/handle', {form: {handle: 'x-1'}})).to, '/me')
  await a.go('/me/handle', {form: {handle: 'x-2'}})
  assert.equal(await count('accounts', "handle = 'x-1'"), 1)
})

test('only an address that is verified is kept', async () => {
  w.people.google = {subject: '4', email: 'boss@example.com', verified: false}
  const a = w.browser()
  await a.login('google')
  assert.equal(await w.db.prepare('SELECT email FROM identities').first('email'), null)
})

test('what people write is shown as text', async () => {
  const a = await w.person('ann', 7)
  await a.token({name: '<script>x</script>'})
  const {text} = await a.go('/me')
  assert.ok(text.includes('&lt;script&gt;') && !text.includes('<script'))
})

test('a token publishes, and the database has only its hash', async () => {
  const a = await w.person('ann', 7)
  const token = await a.token()
  assert.match(token, /^den_[\w-]{43}$/)
  assert.equal(await count('tokens', `hash = '${hash(token)}'`), 1)
  assert.ok(!JSON.stringify(await w.db.prepare('SELECT * FROM tokens').all()).includes(token))
  assert.ok(!(await a.go('/me')).text.includes(token))
  assert.equal((await w.call('/api/v1/me', {token})).said.handle, 'ann')
  const done = await w.upload(token, 'shape')
  assert.equal(done.status, 201)
  assert.match((await a.go(done.said.url.slice('http://publish.test'.length))).text, /waiting to be proved/)
  assert.equal((await w.browser().go(done.said.url.slice('http://publish.test'.length))).status, 404)
  // The same again is no new release, and other files under the number are refused.
  assert.equal((await w.upload(token, 'shape')).said.id, done.said.id)
  assert.equal((await w.upload(token, 'shape', '1.0.0', {archive: Buffer.from([0x1f, 0x8b, 1])})).status, 409)
})

test('tokens that are no good', async () => {
  const a = await w.person('ann', 7)
  const token = await a.token()
  for (const bad of [undefined, 'den_' + 'x'.repeat(43), token.slice(0, -1), "' OR 1=1 --", KEEPER]) assert.equal((await w.upload(bad, 'shape')).status, 401)
  await w.db.prepare('UPDATE tokens SET expires = 5').run()
  assert.equal((await w.upload(token, 'shape')).status, 401)
  const second = await a.token()
  const id = await w.db.prepare('SELECT max(id) AS id FROM tokens').first('id')
  await (await w.person('bob', 8)).go(`/me/tokens/${id}/revoke`, {form: {}})
  assert.equal((await w.upload(second, 'shape')).status, 201, 'nobody else can revoke it')
  await a.go(`/me/tokens/${id}/revoke`, {form: {}})
  assert.equal((await w.upload(second, 'shape', '1.0.1')).status, 401)
  assert.equal((await a.go('/me/tokens', {form: {name: 'x', days: '99999'}})).status, 400)
  assert.equal((await a.go('/me/tokens', {form: {name: 'x', days: '7', packages: '*'}})).status, 400)
})

test('a token can be for some packages, and for no new ones', async () => {
  const a = await w.person('ann', 7)
  const all = await a.token()
  await w.upload(all, 'shape')
  await w.upload(all, 'other')
  const some = await a.token({packages: 'shape, shape_*'})
  assert.equal((await w.upload(some, 'shape', '1.1.0')).status, 201)
  assert.equal((await w.upload(some, 'shape_two')).status, 201)
  assert.equal((await w.upload(some, 'other', '1.1.0')).status, 403)
  const old = await a.token({new: ''})
  assert.equal((await w.upload(old, 'fresh')).status, 403)
  assert.equal((await w.upload(old, 'other', '1.1.0')).status, 201)
})

test('a name belongs to whoever had it first, also when two want it at once', async () => {
  const [a, b] = [await (await w.person('ann', 7)).token(), await (await w.person('bob', 8)).token()]
  assert.equal((await w.upload(a, 'shape')).status, 201)
  assert.match((await w.upload(b, 'shape', '2.0.0')).why, /somebody else/)
  for (let i = 0; i < 4; i++) {
    const both = await Promise.all([w.upload(a, `race${i}`), w.upload(b, `race${i}`, '2.0.0')])
    assert.deepEqual(both.map(r => r.status).sort(), [201, 403])
  }
  assert.equal(await count('owners'), 5)
})

test('uploads that are not right', async () => {
  const token = await (await w.person('ann', 7)).token()
  const no = async (name, version, more) => assert.equal((await w.upload(token, name, version, more)).status, 400, `${name} ${version}`)
  for (const name of ['', 'Shape', '../x', 'a-b', '1a', 'a'.repeat(65), 'rox:a']) await no(name)
  for (const version of ['', '1', '1.0', '01.0.0', '1.0.0+x', '1.0.0/..', 'x']) await no('shape', version)
  await no('shape', '1.0.0', {archive: Buffer.from('plain')})
  await no('shape', '1.0.0', {change: {sha256: 'x'}})
  await no('shape', '1.0.0', {change: {proof: null}})
  await no('shape', '1.0.0', {change: {proof: {by: 'den'}}})
  await no('shape', '1.0.0', {change: {yanked: 'x'}})
  for (const body of ['', 'x', Buffer.from([255, 255, 255, 255, 1, 1, 1, 1, 1]), Buffer.from([1, 0, 0, 0, 123, 0, 0, 0, 0])]) {
    assert.equal((await w.call('/api/v1/releases', {token, method: 'PUT', body})).status, 400)
  }
  assert.equal((await w.upload(token, 'shape', '1.0.0', {archive: Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.alloc(11 << 20)])})).status, 413)
  assert.equal(await count('names') + await count('releases'), 0)
})

test('limits', async () => {
  const token = await (await w.person('ann', 7)).token()
  for (let i = 0; i < 5; i++) assert.equal((await w.upload(token, `name${i}`)).status, 201)
  assert.equal((await w.upload(token, 'name5')).status, 429)
  assert.equal((await w.upload(token, 'name0', '1.0.1')).status, 201)
  await w.db.prepare('UPDATE accounts SET created = created - 8 * 86400').run()
  assert.equal((await w.upload(token, 'name5')).status, 201)
  await w.db.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION SELECT i + 1 FROM n WHERE i < 60) INSERT INTO releases SELECT 'x' || i, 'name0', '9.0.' || i, '', 1, (SELECT id FROM accounts), '{}', 'refused', '', unixepoch(), 0 FROM n").run()
  assert.equal((await w.upload(token, 'name0', '1.0.2')).status, 429)
})

test('what the keeper decides', async () => {
  const [a, b] = [await w.person('ann', 7), await w.person('bob', 8)]
  const [x, y] = [await a.token(), await b.token()]
  const {id} = (await w.upload(x, 'shape')).said
  for (const token of [undefined, x, 'keep_' + 'x'.repeat(40)]) {
    assert.equal((await w.call('/keep/v1/releases', {token})).status, 401)
    assert.equal((await w.call(`/keep/v1/releases/${id}`, {token, method: 'POST', json: {state: 'ready'}})).status, 401)
  }
  const [one] = (await keep('releases')).said
  assert.deepEqual([one.name, one.handle, one.owners[0].kind, one.meta.proof.by], ['shape', 'ann', 'account', 'publisher'])
  assert.equal((await keep(`releases/${id}/archive`)).status, 200)
  assert.equal((await keep(`releases/${id}`, {state: 'published'})).status, 409, 'not before it was proved')
  assert.equal((await keep(`releases/${id}`, {state: 'refused'})).status, 400, 'not without a reason')
  assert.equal((await keep(`releases/${id}`, {state: 'refused', why: 'It says <b>'})).status, 200)
  assert.match((await a.go(`/r/${id}`)).text, /It says &lt;b&gt;/)
  // The name is free again, and the number too.
  const next = (await w.upload(y, 'shape')).said
  assert.equal(next.state, 'waiting')
  assert.equal((await w.upload(x, 'shape', '3.0.0')).status, 403)
  await keep(`releases/${next.id}`, {state: 'ready'})
  await keep(`releases/${next.id}`, {state: 'published'})
  assert.equal((await keep(`releases/${next.id}`, {state: 'refused', why: 'x'})).status, 409, 'published stays')
  assert.equal((await w.browser().go(`/r/${next.id}`)).status, 200)
  // A later release that is refused doesn't free it.
  const later = (await w.upload(y, 'shape', '1.1.0')).said
  await keep(`releases/${later.id}`, {state: 'refused', why: 'x'})
  assert.equal((await w.upload(x, 'shape', '3.0.0')).status, 403)
})

test('names from pull requests belong to the GitHub account', async () => {
  assert.equal((await keep('names', {zlib: [7], other: [9]})).said.names, 2)
  const a = await w.person('ann', 7)
  const [x, y] = [await a.token(), await (await w.person('bob', 7, 'google')).token()]
  assert.match((await a.go('/me')).text, /<code>zlib<\/code>/)
  assert.equal((await w.upload(y, 'zlib')).status, 403, 'the same number at Google is somebody else')
  assert.equal((await w.upload(x, 'zlib')).status, 201)
  assert.equal((await w.upload(x, 'other')).status, 403)
  w.people.google = {subject: '55', email: 'ann@example.com', verified: true}
  await a.login('google', '/me/logins/')
  await a.go('/me/logins/github/remove', {form: {}})
  assert.equal((await w.upload(x, 'zlib', '1.0.1')).status, 201, 'without the GitHub login too')
  assert.equal((await keep('names', {bad: []})).status, 400)
  // A claim here stands, and one that was refused leaves nothing that a later refusal could undo.
  const {id} = (await w.upload(y, 'fresh')).said
  assert.deepEqual((await keep('names', {fresh: [9]})).said, {names: 0, taken: ['fresh']})
  await keep(`releases/${id}`, {state: 'refused', why: 'x'})
  assert.deepEqual((await keep('names', {fresh: [9]})).said, {names: 1, taken: []})
  const z = await (await w.person('cat', 9)).token()
  const next = (await w.upload(z, 'fresh')).said
  await keep(`releases/${next.id}`, {state: 'refused', why: 'x'})
  assert.equal((await w.upload(y, 'fresh')).status, 403)
})

test('a deleted account leaves its releases and nothing about the person', async () => {
  const a = await w.person('ann', 7)
  const token = await a.token()
  await w.upload(token, 'shape')
  assert.equal((await a.go('/me/delete', {form: {sure: 'no'}})).status, 400)
  assert.equal((await a.go('/me/delete', {form: {sure: 'ann'}})).to, '/')
  assert.equal((await w.upload(token, 'shape', '1.0.1')).status, 401)
  for (const table of ['identities', 'sessions', 'tokens', 'events']) assert.equal(await count(table), 0, table)
  assert.equal(await count('releases'), 1)
  const again = w.browser()
  w.people.github = {subject: '7', email: 'ann@example.com', verified: true}
  await again.login('github')
  assert.equal(await count('accounts'), 2)
  assert.match((await again.go('/me/handle', {form: {handle: 'ann'}})).text, /Somebody has that name/)
})

test('logging out ends the session, and an old one is no good', async () => {
  const a = await w.person('ann', 7)
  const kept = new Map(a.jar)
  await a.go('/logout', {form: {}})
  for (const [k, v] of kept) a.jar.set(k, v)
  assert.equal((await a.go('/me')).to, '/login')
  const b = w.browser()
  await b.login('github')
  await w.db.prepare('UPDATE sessions SET expires = 5').run()
  assert.equal((await b.go('/me')).to, '/login')
})

test('one address can only knock so often', async () => {
  const go = (from, path = '/login/github') => w.mf.dispatchFetch('http://publish.test' + path, {
    method: 'POST', redirect: 'manual', headers: {origin: 'http://publish.test', 'cf-connecting-ip': from},
  }).then(async a => (await a.text(), a.status))
  const all = []
  for (let i = 0; i < 70; i++) all.push(await go('192.0.2.1'))
  assert.equal(all.filter(s => s === 429).length, 10)
  assert.equal(await go('192.0.2.2'), 303)
})

test('what is over goes', async () => {
  const a = await w.person('ann', 7)
  await w.browser().go('/login/github', {form: {}})
  await w.db.prepare('UPDATE logins SET expires = 5').run()
  await w.db.prepare("INSERT INTO sessions VALUES ('x', (SELECT max(id) FROM accounts), 1, 5)").run()
  await w.db.prepare('INSERT INTO events (account, at, what) VALUES (1, 5, ?)').bind('long ago').run()
  await w.harness.getWorker().scheduled({cron: '17 4 * * *'})
  assert.deepEqual([await count('logins'), await count('sessions'), await count('events', "what = 'long ago'")], [0, 1, 0])
  assert.match((await a.go('/me')).text, /<h1>ann/)
})

test('the keeper gets one email about what needs a person, and none twice', async () => {
  const token = await (await w.person('ann', 7)).token()
  const sent = []
  let down = false
  const env = {DB: w.db, ALERT_TO: 'keeper@example.com', MAIL: {send: async m => { if (down) throw new Error('no mail today'); sent.push(m) }}}
  const id = async name => (await w.db.prepare("SELECT id FROM releases WHERE name = ? AND state = 'waiting'").bind(name).first()).id
  const hold = async (name, why) => (await keep('releases/' + await id(name), {state: 'waiting', why})).status
  const late = () => w.db.prepare('UPDATE releases SET created = created - 3600').run()
  await w.upload(token, 'shape')
  await tell(env)
  assert.equal(sent.length, 0, 'the job may let it in by itself')
  // One that is held.
  assert.equal(await hold('shape', ' '), 400)
  assert.equal((await w.call('/keep/v1/releases/' + await id('shape'), {method: 'POST', json: {state: 'waiting', why: 'me'}})).status, 401)
  assert.equal(await hold('shape', 'its name is a single word'), 200)
  assert.equal((await keep('releases')).said[0].why, 'its name is a single word')
  await tell({...env, ALERT_TO: undefined})
  down = true
  await assert.rejects(tell(env))
  assert.equal(await count('told'), 0, 'what failed is tried again')
  down = false
  await tell(env)
  assert.equal(await hold('shape', 'its name is a single word; and more'), 200)
  await late()
  await tell(env)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].subject, 'The den: shape 1.0.0 needs your yes')
  assert.equal(sent[0].to, 'keeper@example.com')
  assert.match(sent[0].text, /- shape 1\.0\.0, from ann: its name is a single word\n/)
  assert.doesNotMatch(sent[0].text, /ann@example|for an hour/, 'no address of a publisher')
  const first = await id('shape')
  for (const state of ['ready', 'published']) assert.equal((await keep('releases/' + first, {state})).status, 200)
  assert.equal((await keep('releases/' + first, {state: 'waiting', why: 'too late'})).status, 409)
  assert.equal(await count('releases', 'why IS NOT NULL'), 0)
  // The job doesn't run.
  await w.upload(token, 'shape', '1.1.0')
  await w.upload(token, 'other')
  await late()
  await tell(env)
  await tell(env)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].subject, "The den: 2 uploads aren't checked yet")
  assert.match(sent[1].text, /for an hour.*\n\n- shape 1\.1\.0, from ann\n- other 1\.0\.0, from ann\n/)
  // It runs again, and holds one. That is news once.
  assert.equal(await hold('other', 'its name is a single word'), 200)
  await tell(env)
  await tell(env)
  assert.deepEqual([sent.length, sent[2].subject], [3, 'The den: other 1.0.0 needs your yes'])
  assert.doesNotMatch(sent[2].text, /shape/)
  // An upload that was decided needs no note any more.
  assert.equal((await keep('releases/' + await id('other'), {state: 'refused', why: 'a test'})).status, 200)
  await w.harness.getWorker().scheduled({cron: '17 4 * * *'})
  assert.equal(await count('told'), 1)
  await w.harness.getWorker().scheduled({cron: '*/10 * * * *'})
})

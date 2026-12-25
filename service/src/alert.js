// Tell the keeper by email what needs a person: uploads that the keeper's job held, with its reasons, and those that it didn't look
// at for an hour. What it lets in by itself needs no email. All that came since the last time goes in one message.
import {now} from './util.js'

const FROM = {email: 'den@rattle.fast', name: 'The den'}
const MOST = 30
const HOUR = 3600

export async function tell(env) {
  if (!env.MAIL || !env.ALERT_TO) return
  const {results} = await env.DB.prepare(
    `SELECT releases.id, releases.name, version, handle, why FROM releases LEFT JOIN accounts ON accounts.id = releases.account
     WHERE state = 'waiting' AND (why IS NOT NULL OR releases.created <= ?) AND releases.id NOT IN (SELECT release FROM told)
     ORDER BY releases.created, releases.rowid LIMIT 200`).bind(now() - HOUR).all()
  if (!results.length) return
  const list = (head, some) => {
    if (!some.length) return []
    const lines = some.slice(0, MOST).map(r => `- ${r.name} ${r.version}, from ${r.handle ?? 'a deleted account'}${r.why ? `: ${r.why.slice(0, 500)}` : ''}`)
    if (some.length > MOST) lines.push(`- and ${some.length - MOST} more`)
    return [`${head}\n\n${lines.join('\n')}\n`]
  }
  const [held, unseen] = [results.filter(r => r.why), results.filter(r => !r.why)]
  const one = (some, single, many) => some.length === 1 ? `${some[0].name} ${some[0].version} ${single}` : `${some.length} uploads ${many}`
  await env.MAIL.send({
    from: FROM, to: env.ALERT_TO,
    subject: held.length ? `The den: ${one(held, 'needs your yes', 'need your yes')}` : `The den: ${one(unseen, "isn't checked yet", "aren't checked yet")}`,
    text: [
      ...list('These need your yes before they go into the den. They are not proved yet:', held),
      ...list("Nobody has looked at these for an hour. Is the keeper's job running?", unseen),
      'What passes every check and needs nobody goes in by itself, without an email.\n',
    ].join('\n'),
  })
  // Only once it's sent, so that a failure is tried again.
  await env.DB.batch(results.map(r => env.DB.prepare('INSERT OR IGNORE INTO told (release, at) VALUES (?, ?)').bind(r.id, now())))
}

import {day, html} from './util.js'

export const page = (title, main, {status = 200, visitor = null} = {}) => new Response(String(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} · The den</title>
<link rel="stylesheet" href="/style.css"></head><body>
<header><a class="home" href="/">The den <small>publish</small></a><nav><a href="https://den.rattle.fast/">Packages</a>${visitor
  ? html`<a href="/me">${visitor.handle ?? 'Your account'}</a><form method="post" action="/logout"><button class="plain">Log out</button></form>`
  : html`<a href="/login">Log in</a>`}</nav></header>
<main><h1>${title}</h1>${main}</main>
<footer><a href="/privacy">What we keep about you</a><a href="https://github.com/querygraph/den#rules">Rules</a></footer></body></html>`), {
  status, headers: {'content-type': 'text/html; charset=utf-8'},
})

export const STYLE = `:root{color-scheme:light dark;--ink:#1d2c38;--paper:#fbf7f0;--line:#d8c7ae;--strong:#b3420f;--box:#fff}
@media(prefers-color-scheme:dark){:root{--ink:#f3efe7;--paper:#06202f;--line:#45606f;--strong:#ffb08a;--box:#12324a}}
*{box-sizing:border-box}body{margin:0;font:17px/1.55 system-ui,sans-serif;color:var(--ink);background:var(--paper)}
header,main,footer{max-width:46rem;margin:auto;padding:1rem 1.25rem}header,nav{display:flex;gap:1rem;align-items:center;flex-wrap:wrap}header{justify-content:space-between}
nav form{margin:0}.home{font-weight:700;font-size:1.2rem;color:inherit;text-decoration:none}a{color:var(--strong)}h1{line-height:1.2}h2{margin-top:2.2rem}
section,.box{border-top:1px solid var(--line)}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.45rem .5rem .45rem 0;border-bottom:1px solid var(--line);vertical-align:top}
.wide{overflow-x:auto}label{display:block;margin:.8rem 0 .2rem;font-weight:600}input:not([type=checkbox]),select{font:inherit;width:100%;padding:.5rem;border:1px solid var(--line);border-radius:6px;background:var(--box);color:inherit}
.check{font-weight:400}button,.button{font:inherit;font-weight:600;display:inline-block;margin:.6rem .5rem .2rem 0;padding:.55rem 1rem;border:0;border-radius:6px;background:var(--strong);color:var(--paper);text-decoration:none;cursor:pointer}
button.plain{background:none;color:var(--strong);padding:0;margin:0}pre,code{font-family:ui-monospace,Menlo,monospace;font-size:.92em}pre{background:var(--box);border:1px solid var(--line);border-radius:6px;padding:.8rem;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere}
footer{display:flex;gap:1.2rem;margin-top:3rem;border-top:1px solid var(--line);font-size:.9rem}small{font-weight:400;opacity:.75}:focus-visible{outline:3px solid var(--strong);outline-offset:2px}`

const PROVIDERS = {github: 'GitHub', google: 'Google'}

export const front = visitor => page('Publish in the den', html`
<p>The den is a registry for <a href="https://github.com/anthropics/rattle">Rattle</a>. Here you get an account and a token for <a href="https://github.com/querygraph/rat">rat</a>.</p>
<pre>rat login        # once, with a token from your account
rat publish      # prove the package and send it</pre>
<p><a href="https://github.com/querygraph/rat/blob/main/guide/5-publishing.md#the-public-den">How to publish, step by step</a> · <a href="https://firstpair.org/books/rat/">The whole Rat Guide</a></p>
<p>We prove your release again. A keeper reads your first package, which can take some days. After that, a release that passes every check goes into the den by itself, unless it <a href="https://github.com/querygraph/den#what-a-keeper-reads">needs a keeper too</a>.</p>
<p>${visitor ? html`<a class="button" href="/me">Your account</a>` : html`<a class="button" href="/login">Log in</a>`}</p>
<p>If you'd rather use pull requests, <a href="https://github.com/querygraph/den">you can</a>.</p>`, {visitor})

export const login = env => page('Log in', html`
<p>If this is your first time, it makes an account.</p>
${Object.entries(PROVIDERS).filter(([key]) => env[`${key.toUpperCase()}_ID`]).map(([key, name]) =>
  html`<form method="post" action="/login/${key}"><button>Log in with ${name}</button></form>`)}
<p>If you use both, log in with one and add the other on your account's page. Two logins with the same email address aren't joined by themselves.</p>`)

export const handle = (visitor, wrong) => page('Choose a name', html`
<p>This is what people see beside your packages. You can't change it later.</p>${wrong && html`<p role="alert"><strong>${wrong}</strong></p>`}
<form method="post" action="/me/handle"><label for="handle">Name</label>
<input id="handle" name="handle" required minlength="2" maxlength="30" pattern="[a-z][a-z0-9]*(-[a-z0-9]+)*" autocomplete="off" autocapitalize="none">
<p><small>Small letters, digits and single hyphens.</small></p><button>Take this name</button></form>`, {visitor, status: wrong ? 400 : 200})

const STATES = {waiting: 'waiting to be proved', ready: 'proved, waiting for a keeper', refused: 'refused', published: 'in the den'}
const where = r => r.state === 'waiting' && r.why ? 'waiting for a keeper to read it' : STATES[r.state]

export function me(visitor, {identities, tokens, releases, names, events}, env) {
  const missing = Object.keys(PROVIDERS).filter(p => env[`${p.toUpperCase()}_ID`] && !identities.some(i => i.provider === p))
  return page(visitor.handle, html`
<h2>Releases</h2>${releases.length ? html`<div class="wide"><table>${releases.map(r => html`<tr><td><a href="/r/${r.id}">${r.name} ${r.version}</a></td><td>${where(r)}</td><td>${day(r.created)}</td></tr>`)}</table></div>` : html`<p>None yet.</p>`}
<h2>Your packages</h2>${names.length ? html`<p>${names.map((n, i) => html`${i ? ', ' : ''}<code>${n}</code>`)}</p>` : html`<p>None yet. A name is yours when you first publish it.</p>`}
<h2>Tokens</h2>${tokens.length > 0 && html`<div class="wide"><table><tr><th>Name</th><th>For</th><th>Until</th><th>Last used</th><th></th></tr>${tokens.map(t => html`<tr><td>${t.name}</td>
<td>${JSON.parse(t.packages).join(', ') || 'all your packages'}${t.may_new ? ' and new ones' : ''}</td><td>${day(t.expires)}</td><td>${t.used ? day(t.used) : 'never'}</td>
<td><form method="post" action="/me/tokens/${t.id}/revoke"><button class="plain" aria-label="Revoke ${t.name}">Revoke</button></form></td></tr>`)}</table></div>`}
<h3>Make a token</h3><form method="post" action="/me/tokens"><label for="name">What is it for?</label><input id="name" name="name" required maxlength="60" placeholder="my laptop">
<label for="packages">Only for these packages</label><input id="packages" name="packages" placeholder="all" aria-describedby="hint"><small id="hint">Such as <code>shape</code> or <code>shape_*</code></small>
<label for="days">Good for</label><select id="days" name="days"><option value="7">7 days</option><option value="30">30 days</option><option value="90" selected>90 days</option><option value="365">a year</option></select>
<label class="check"><input type="checkbox" name="new" value="1" checked> It may publish new names</label><button>Make a token</button></form>
<h2>Logins</h2><table>${identities.map(i => html`<tr><td>${PROVIDERS[i.provider]}</td><td>${i.email ?? 'no address'}</td><td>${identities.length > 1 && html`<form method="post" action="/me/logins/${i.provider}/remove"><button class="plain">Remove</button></form>`}</td></tr>`)}</table>
${missing.map(p => html`<form method="post" action="/me/logins/${p}"><button>Add ${PROVIDERS[p]}</button></form>`)}
<h2>What happened lately</h2><table>${events.map(e => html`<tr><td>${day(e.at)}</td><td>${e.what}</td></tr>`)}</table>
<h2>Delete the account</h2><p>This removes your logins, your email address and your tokens. Published releases stay, with your name on them, and nobody can publish more under those names. Give them another owner first if somebody should.</p>
<form method="post" action="/me/delete"><label for="sure">Type <code>${visitor.handle}</code> to delete it</label><input id="sure" name="sure" autocomplete="off"><button>Delete my account</button></form>`, {visitor})
}

export const token = (visitor, text) => page('Your new token', html`<p>Copy it now, since we can't show it again. We keep only a hash of it.</p><pre>${text}</pre>
<p>Run <code>rat login</code> and paste it there. Anybody who has it can publish as you.</p><p><a href="/me">Back to your account</a></p>`, {visitor})

export const release = (visitor, r) => page(`${r.name} ${r.version}`, html`<p>From ${r.handle ?? 'a deleted account'}, ${day(r.created)}: <strong>${where(r)}</strong>.</p>
${r.why && html`<h2>${r.state === 'refused' ? 'Why' : 'Notes'}</h2><pre>${r.why}</pre>`}
<p>SHA-256 <code>${r.sha256}</code></p>${r.state === 'published' && html`<p><a href="https://den.rattle.fast/p/${r.name}.html">See it in the den</a></p>`}`, {visitor})

export const privacy = visitor => page('What we keep about you', html`
<ul><li>Your number at GitHub or Google. That is how we know you again.</li>
<li>Your email address there, if they say that it's verified. Only you and the keeper can see it. We use it only to write to you about your packages.</li>
<li>The name you choose here, which is public, and what you publish.</li>
<li>Your tokens and sessions as hashes, when each token was last used, and for a year a list of what was done with your account.</li></ul>
<p>We never get your password or anything else from GitHub or Google. There is no advertising and no tracking, and we give none of this to others.</p>
<p>There are two cookies: one while you log in, and one that keeps you logged in for 30 days.</p>
<p>You can delete the account on its page. Releases in the den stay, since other people's proofs need them.</p>`, {visitor})

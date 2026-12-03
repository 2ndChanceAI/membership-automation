// Access Points, the network newsletter (Nov 2, 2026). Same Apps Script project as Code.gs, owned by
// network@example.org, which is the address every issue comes from.
//
// Who gets an issue:
//   - Members whose Updates column is Yes. Saying yes on the join form is the consent (RJ, Nov 2);
//     the Members row holds the source and the date.
//   - People on the Subscribers tab whose Status is Confirmed. They came through the public sign-up
//     form or the info session RSVP, and clicked a confirm link first (double opt-in on public forms).
//   Each address gets one copy. Unsubscribing flips Members Updates to No, or Subscribers to
//   Unsubscribed, through a link that carries a per-row token. Nothing identifies anyone in the URL.
//
// How an issue is sent: the issue is a table-based HTML file in Drive (newsletter-issue-NN.html).
// Images in it must already be hosted on example.org. sendIssueTest sends it to you;
// sendIssue sends it to everyone, from the editor, by hand. A person is on every send button.
//   *|UNSUB|* and *|UPDATE_PROFILE|* in the HTML become the recipient's unsubscribe link.
//   [P.O. Box address] becomes ACCESS_POSTAL_ADDRESS. Any other [bracket] left in the file stops the send.
//   Every copy sent is logged in "Access Points sent", so a run that stops at the 6-minute limit or the
//   daily quota resumes without sending twice.
//
// Script Properties: ACCESS_POSTAL_ADDRESS (required to send; the mailing address in every footer),
// ACCESS_ISSUE_FILE_ID (the Drive file to send, or pass the id to sendIssue), ACCESS_SUBSCRIBE_FORM_ID
// (made by setupAccess). The unsubscribe and confirm links use this project's web app URL (Code.gs).

const SUBSCRIBERS_TAB = 'Subscribers'
const SUBSCRIBER_COLUMNS = ['Time', 'Email', 'Name', 'Source', 'Status', 'Token', 'Confirmed at', 'Unsubscribed at']
const ACCESS_LOG_TAB = 'Access Points log'
const ACCESS_LOG_COLUMNS = ['Time', 'Issue', 'Sent', 'Skipped', 'Failed', 'Test']
const ACCESS_SENT_TAB = 'Access Points sent' // one row per copy sent, so a resumed run never sends twice
const ACCESS_SENT_COLUMNS = ['Issue id', 'Email', 'Time']
const ACCESS_MEMBER_COLUMNS = ['Updates token', 'Updates changed']
const NEWSLETTER_NAME = 'Access Points'
const SENDER_NAME_ = 'Advocacy & Access Network'

// ---------- Setup ----------

// Run once (safe to run again). Adds the tabs and columns, builds the public sign-up form and its
// trigger, and prints what to put where.
function setupAccess() {
  const ss = spreadsheet_()
  ensureColumns_(membersSheet_(ss), COLUMNS.concat(ACCESS_MEMBER_COLUMNS))
  tab_(ss, SUBSCRIBERS_TAB, SUBSCRIBER_COLUMNS)
  tab_(ss, ACCESS_LOG_TAB, ACCESS_LOG_COLUMNS)
  tab_(ss, ACCESS_SENT_TAB, ACCESS_SENT_COLUMNS)

  let form = null
  const formId = setting_('ACCESS_SUBSCRIBE_FORM_ID', false)
  if (formId) {
    try {
      form = FormApp.openById(formId)
    } catch (err) {
      console.warn(`The saved sign-up form could not be opened (${err}). Making a new one.`)
    }
  }
  if (!form) {
    form = FormApp.create(`${NEWSLETTER_NAME} sign-up`)
    props_().setProperty('ACCESS_SUBSCRIBE_FORM_ID', form.getId())
    form
      .addTextItem()
      .setTitle('Email')
      .setRequired(true)
      .setValidation(FormApp.createTextValidation().requireTextIsEmail().build())
    form.addTextItem().setTitle('Name').setHelpText('Optional.')
  }
  form.setDescription(
    `${NEWSLETTER_NAME} is the monthly newsletter of the Advocacy & Access Network, a Scrybe Solutions initiative. ` +
      'We will email you a link to confirm. Nothing is sent until you click it, and every issue has an unsubscribe link.',
  )
  form.setConfirmationMessage('Check your inbox for a confirmation link. Nothing is sent until you click it.')
  form.setCollectEmail(false)
  form.setLimitOneResponsePerUser(false)
  try {
    form.setRequireLogin(false)
  } catch (err) {
    console.warn('Turn off "Restrict to users in your organization" in the sign-up form settings.')
  }
  publishForm_(form, `${NEWSLETTER_NAME} sign-up`)
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'onSubscribe')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('onSubscribe').forForm(form).onFormSubmit().create()

  const url = webAppUrl_()
  console.log(
    [
      `${NEWSLETTER_NAME} is ready.`,
      `Sign-up form (link it from the site and the emails): ${form.getPublishedUrl()}`,
      url ? `Unsubscribe and confirm links use: ${url}` : 'Deploy the web app (Deploy > Manage deployments > New version) so unsubscribe links work.',
      setting_('ACCESS_POSTAL_ADDRESS', false) ? 'Postal address is set.' : 'Still needed before the first send: Script Property ACCESS_POSTAL_ADDRESS (the P.O. box).',
    ].join('\n'),
  )
}

function tab_(ss, name, columns) {
  let tab = ss.getSheetByName(name)
  if (!tab) {
    tab = ss.insertSheet(name)
    tab.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight('bold')
    tab.setFrozenRows(1)
  }
  return tab
}

// The published /exec URL of this project's web app (the same one the site uses for counts).
// ScriptApp.getService().getUrl() answers with the editor's /dev URL when called from the editor or a
// trigger, and a /dev link only opens for an editor, so Script Property WEB_APP_URL wins when set.
function webAppUrl_() {
  const set = setting_('WEB_APP_URL', false)
  if (set) return String(set).trim()
  try {
    return ScriptApp.getService().getUrl() || ''
  } catch (err) {
    return ''
  }
}

function token_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '')
}

// ---------- Sign-up (double opt-in) ----------

// Installable trigger on the sign-up form.
function onSubscribe(e) {
  const answers = {}
  ;((e && e.response && e.response.getItemResponses()) || []).forEach((ir) => (answers[ir.getItem().getTitle()] = String(ir.getResponse() || '')))
  subscribe_(answers.Email, answers.Name, 'Sign-up form')
}

// Starts a subscription: a Pending row and a confirm email. Also used by the RSVP form's opt-in.
// At most one confirm email per address every 6 hours, so the public form cannot flood an inbox.
function subscribe_(email, name, source) {
  email = String(email || '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return
  const url = webAppUrl_()
  if (!url) {
    recordIssue_('Newsletter confirm', '', new Error('web app not deployed, so no confirm link'))
    return
  }
  const cache = CacheService.getScriptCache()
  const key = `confirm:${email}`
  if (cache.get(key)) return
  cache.put(key, '1', 21600)

  const ss = spreadsheet_()
  const tab = tab_(ss, SUBSCRIBERS_TAB, SUBSCRIBER_COLUMNS)
  const existing = findSubscriber_(tab, email)
  if (existing && existing.status === 'Confirmed') return
  const token = token_()
  if (existing) {
    tab.getRange(existing.row, 5, 1, 2).setValues([['Pending', token]])
  } else {
    tab.appendRow([new Date(), plain_(email), plain_(cleanName_(name)), source, 'Pending', token, '', ''])
  }
  try {
    MailApp.sendEmail(withSignature_({ // Code.gs: adds RJ's signature card
      to: email,
      subject: `Confirm your ${NEWSLETTER_NAME} sign-up`,
      name: SENDER_NAME_,
      replyTo: CONTACT_EMAIL_,
      body: [
        'Hi,',
        '',
        `Click to confirm that you want ${NEWSLETTER_NAME}, the monthly newsletter of the Advocacy & Access Network:`,
        `${url}?a=confirm&t=${token}`,
        '',
        'If you did not sign up, ignore this email and nothing is sent.',
      ].join('\n'),
    }))
  } catch (err) {
    recordIssue_('Newsletter confirm', '', err)
  }
}

function findSubscriber_(tab, email) {
  const last = tab.getLastRow()
  if (last < 2) return null
  const rows = tab.getRange(2, 1, last - 1, SUBSCRIBER_COLUMNS.length).getValues()
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][1]).trim().toLowerCase() === email) return { row: i + 2, status: String(rows[i][4]).trim(), token: String(rows[i][5]) }
  }
  return null
}

// ---------- Links (called from doGet in Code.gs when ?a= is present) ----------

function handleAccessRequest_(e) {
  const action = String(e.parameter.a || '')
  const token = String(e.parameter.t || '')
  let message = 'That link did not work. Reply to any issue and we will sort it out by hand.'
  if (/^[0-9a-f]{64}$/.test(token)) {
    try {
      if (action === 'confirm' && confirm_(token)) message = `Confirmed. ${NEWSLETTER_NAME} will come to you once a month, with an unsubscribe link in every issue.`
      if (action === 'unsub' && unsubscribe_(token)) message = `You are unsubscribed from ${NEWSLETTER_NAME}. Nothing else changes about your membership.`
    } catch (err) {
      recordIssue_(`Newsletter ${action}`, '', err)
    }
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${NEWSLETTER_NAME}</title></head>` +
    `<body style="font-family:Georgia,serif;background:#FAFAF8;color:#16221D;margin:0;padding:48px 24px;text-align:center">` +
    `<p style="font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:#B26A00">Advocacy &amp; Access Network</p>` +
    `<p style="font-size:20px;max-width:34em;margin:16px auto">${message}</p>` +
    `<p style="font-size:14px"><a href="https://www.example.org/network" style="color:#154031">Back to the network</a></p></body></html>`
  return HtmlService.createHtmlOutput(html).setTitle(NEWSLETTER_NAME)
}

function confirm_(token) {
  const ss = spreadsheet_()
  const tab = tab_(ss, SUBSCRIBERS_TAB, SUBSCRIBER_COLUMNS)
  const last = tab.getLastRow()
  if (last < 2) return false
  const rows = tab.getRange(2, 1, last - 1, SUBSCRIBER_COLUMNS.length).getValues()
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][5]) !== token) continue
    const now = new Date()
    tab.getRange(i + 2, 5, 1, 3).setValues([['Confirmed', rows[i][5], now]])
    // A member who said no at join and confirmed later: their row says yes from now on
    const email = String(rows[i][1]).trim().toLowerCase()
    const members = membersSheet_(ss)
    const map = headerMap_(members)
    const row = memberRowByEmail_(ss, email)
    if (row && !yes_(members.getRange(row, map['Updates'] + 1).getValue())) {
      members.getRange(row, map['Updates'] + 1).setValue('Yes')
      members.getRange(row, map['Updates changed'] + 1).setValue(now)
    }
    return true
  }
  return false
}

function unsubscribe_(token) {
  const ss = spreadsheet_()
  const now = new Date()
  let found = false
  const members = membersSheet_(ss)
  const map = headerMap_(members)
  const last = members.getLastRow()
  if (last > 1 && 'Updates token' in map) {
    const tokens = members.getRange(2, map['Updates token'] + 1, last - 1, 1).getValues()
    tokens.forEach(([t], i) => {
      if (String(t) !== token) return
      members.getRange(i + 2, map['Updates'] + 1).setValue('No')
      members.getRange(i + 2, map['Updates changed'] + 1).setValue(now)
      found = true
    })
  }
  const tab = tab_(ss, SUBSCRIBERS_TAB, SUBSCRIBER_COLUMNS)
  const subLast = tab.getLastRow()
  if (subLast > 1) {
    const rows = tab.getRange(2, 1, subLast - 1, SUBSCRIBER_COLUMNS.length).getValues()
    rows.forEach((r, i) => {
      if (String(r[5]) !== token) return
      tab.getRange(i + 2, 5).setValue('Unsubscribed')
      tab.getRange(i + 2, 8).setValue(now)
      found = true
    })
  }
  return found
}

// ---------- Recipients ----------

// One entry per address: { email, token }. Members with Updates = Yes first, then confirmed subscribers.
function issueRecipients_(ss) {
  const out = []
  const seen = {}
  const members = membersSheet_(ss)
  const map = headerMap_(members)
  const last = members.getLastRow()
  if (last > 1) {
    const rows = members.getRange(2, 1, last - 1, members.getLastColumn()).getValues()
    rows.forEach((r, i) => {
      const email = String(r[map['Email']] || '').trim().toLowerCase()
      if (!yes_(r[map['Updates']]) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen[email]) return
      let token = String(r[map['Updates token']] || '').trim()
      if (!token) {
        token = token_()
        members.getRange(i + 2, map['Updates token'] + 1).setValue(token)
      }
      seen[email] = true
      out.push({ email, token })
    })
  }
  const tab = ss.getSheetByName(SUBSCRIBERS_TAB)
  if (tab && tab.getLastRow() > 1) {
    tab.getRange(2, 1, tab.getLastRow() - 1, SUBSCRIBER_COLUMNS.length).getValues().forEach((r) => {
      const email = String(r[1] || '').trim().toLowerCase()
      if (String(r[4]).trim() !== 'Confirmed' || seen[email]) return
      seen[email] = true
      out.push({ email, token: String(r[5]) })
    })
  }
  return out
}

// How many would get the next issue. Safe to run any time.
function countRecipients() {
  console.log(`${issueRecipients_(spreadsheet_()).length} would receive the next issue.`)
}

// ---------- Sending ----------

function issueFile_(fileId) {
  const id = String(fileId || '').trim() || setting_('ACCESS_ISSUE_FILE_ID', true)
  const file = DriveApp.getFileById(id)
  const html = file.getBlob().getDataAsString('UTF-8')
  const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1]
  return { id, name: file.getName(), html, subject: (title || file.getName()).trim() }
}

// Fills the footer and checks nothing is left unfinished. Returns the HTML, or throws.
function prepareIssue_(html) {
  const address = setting_('ACCESS_POSTAL_ADDRESS', true)
  let out = html.replace(/\[P\.O\. Box address\]/g, address)
  const left = out.match(/\[[^\]\n]{2,60}\]/g)
  if (left) throw new Error(`The issue still has placeholders: ${Array.from(new Set(left)).join(', ')}`)
  if (out.indexOf('*|UNSUB|*') === -1 && out.indexOf('{{UNSUBSCRIBE_URL}}') === -1) throw new Error('The issue has no unsubscribe link (*|UNSUB|*).')
  return out
}

function personalize_(html, token) {
  const url = `${webAppUrl_()}?a=unsub&t=${token}`
  return html.replace(/\*\|UNSUB\|\*/g, url).replace(/\*\|UPDATE_PROFILE\|\*/g, url).replace(/\{\{UNSUBSCRIBE_URL\}\}/g, url)
}

// Sends the issue to you only (NOTIFY_EMAIL, or HEALTH_TO). Run this first, every time.
function sendIssueTest(fileId) {
  const issue = issueFile_(fileId)
  const html = prepareIssue_(issue.html)
  const to = setting_('NOTIFY_EMAIL', false) || setting_('HEALTH_TO', true)
  MailApp.sendEmail({ to, subject: `[TEST] ${issue.subject}`, name: SENDER_NAME_, replyTo: CONTACT_EMAIL_, htmlBody: personalize_(html, 'test'), body: 'This issue needs an email client that shows HTML.' })
  tab_(spreadsheet_(), ACCESS_LOG_TAB, ACCESS_LOG_COLUMNS).appendRow([new Date(), issue.name, 1, 0, 0, 'Yes'])
  console.log(`Test sent to ${to}. ${issueRecipients_(spreadsheet_()).length} would receive the real one. Subject: ${issue.subject}`)
}

// The real send. Run from the editor after sendIssueTest. Resumes if a run stopped partway.
function sendIssue(fileId) {
  if (!webAppUrl_()) throw new Error('Deploy the web app first, so unsubscribe links work.')
  const issue = issueFile_(fileId)
  const html = prepareIssue_(issue.html)
  const ss = spreadsheet_()
  const list = issueRecipients_(ss)
  const sentTab = tab_(ss, ACCESS_SENT_TAB, ACCESS_SENT_COLUMNS)
  const done = {}
  if (sentTab.getLastRow() > 1) {
    sentTab.getRange(2, 1, sentTab.getLastRow() - 1, 2).getValues().forEach(([id, email]) => {
      if (String(id) === issue.id) done[String(email).trim().toLowerCase()] = 1
    })
  }
  const started = Date.now()
  let sent = 0
  let skipped = 0
  let failed = 0
  for (const r of list) {
    if (done[r.email]) {
      skipped++
      continue
    }
    if (MailApp.getRemainingDailyQuota() < 5) {
      console.warn('Daily email quota is almost used up. Run sendIssue again tomorrow; it resumes.')
      break
    }
    if (Date.now() - started > 300000) {
      console.warn('Stopping before the 6-minute limit. Run sendIssue again; it resumes.')
      break
    }
    try {
      MailApp.sendEmail({ to: r.email, subject: issue.subject, name: SENDER_NAME_, replyTo: CONTACT_EMAIL_, htmlBody: personalize_(html, r.token), body: 'This issue needs an email client that shows HTML.' })
      done[r.email] = 1
      sentTab.appendRow([issue.id, plain_(r.email), new Date()])
      sent++
    } catch (err) {
      failed++
      recordIssue_('Newsletter send', '', err)
    }
  }
  tab_(ss, ACCESS_LOG_TAB, ACCESS_LOG_COLUMNS).appendRow([new Date(), issue.name, sent, skipped, failed, ''])
  console.log(`${issue.name}: sent ${sent}, already sent ${skipped}, failed ${failed}, of ${list.length}.`)
}

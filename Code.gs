// Network Members for the Advocacy and Access Network (Oct 15, 2026).
// Owned by network@example.org. Kept apart from the Scrybe Lead Tracker
// (consulting@): network sign-up is its own opt-in, and leads are never added here.
//
// Flow: the /network join form posts to a Google Form, which saves to "Form Responses 1".
// onMemberSubmit() copies each entry into the Members tab. doGet() serves the page its counts and
// the opted-in member wall as JSON, cached for 5 minutes.
//
// What the page can ever receive: counter totals and display text (first name and last initial,
// or an organization's name), with tags. Never emails, phones, full last names, or contacts.
//
// Columns are found by their header name, so new columns can be added to an existing sheet by
// running setupSheet() again without moving any data.
//
// Script Properties: SHEET_ID and FORM_ID (filled in by setup), NOTIFY_EMAIL (optional: where to
// send a note when a Supporter or Organization joins).
// Setup: src/network/apps-script/README.md

const MEMBERS_TAB = 'Members'
const SETTINGS_TAB = 'Site Settings'
const WALL_MINIMUM = 8
const CACHE_SECONDS = 300
const CACHE_KEY = 'network-counts-v1'

// Google Form question titles. Entries are read by title, so these must match exactly.
const QUESTIONS = ['Name', 'Email', 'Type', 'Updates', 'Organization name', 'Organization contact', 'Show name', 'Display as', 'Joining through organization']
const ENV_KEYS = {
  Name: 'NAME',
  Email: 'EMAIL',
  Type: 'TYPE',
  Updates: 'UPDATES',
  'Organization name': 'ORG_NAME',
  'Organization contact': 'ORG_CONTACT',
  'Show name': 'SHOW_NAME',
  'Display as': 'DISPLAY_AS',
  'Joining through organization': 'THROUGH_ORG',
}

// Members tab columns, in order for a new sheet. On an existing sheet, missing ones are added at
// the end. "Payment confirmed" from the first version is renamed to "Paid" in place.
const COLUMNS = [
  'Timestamp', ...QUESTIONS,
  'Display text', // built here, never by the page
  'Tags', // comma-separated. Type tag is added automatically; add Sponsor, Organizational funder, Verified panelist by hand
  'Paid', // Yes once their one-time payment is confirmed. Tracked only; never a condition of being counted (RJ, Oct 15 2026)
  'Paid at', // set by the Square webhook (Square.gs)
  'Square payment id', // set by the Square webhook; one payment can only ever match one member
  'Team size (confirmed)', // organizations only, after the onboarding call
  'People served (confirmed)', // organizations only, after the onboarding call
  'FM number', // Founding Member number, FM-0001 and up (Founding.gs). Never AAN numbering
  'Acknowledgment sent', // when the Founding Member acknowledgment was emailed. One per member
  'Charter opt-in', // reserved for the charter (not used yet)
  'Charter signed', // reserved for the charter (not used yet)
  'Charter token', // reserved for the charter (not used yet). Never put in a generated document
  'Notes',
]

// "Community member" is no longer a join type (RJ, Oct 15 2026). Any older rows count and show as
// Individual members; "Community member" stays a tag you can add by hand.
const TYPE_TAGS = { Individual: 'Member', 'Community member': 'Member', Supporter: 'Supporter', Organization: 'Organization' }
const ALLOWED_TAGS = ['Member', 'Community member', 'Supporter', 'Organization', 'Sponsor', 'Organizational funder', 'Verified panelist']
const PAID_TYPES = ['Supporter', 'Organization']

// One row per counter in Site Settings: Counter | Show (Yes/No) | Minimum to show
const COUNTERS = [
  { key: 'individual_members', label: 'Individual members', min: 10 },
  { key: 'supporters', label: 'Supporters', min: 5 },
  { key: 'organizational_members', label: 'Organizational members', min: 3 },
  { key: 'verified_panelists', label: 'Verified panelists', min: 3 },
  // Renamed from "Team members reached" (RJ, Oct 15 2026); a Site Settings row with the old name still works
  { key: 'reach_team', label: 'Team members', min: 25, aliases: ['Team members reached'] },
  { key: 'reach_served', label: 'People served', min: 100 },
]

function props_() {
  return PropertiesService.getScriptProperties()
}

function setting_(key, required) {
  const value = (props_().getProperty(key) || '').trim()
  if (required && !value) throw new Error(`Script Property ${key} is not set. See README.md.`)
  return value
}

// Public form text could start with "=", "+", "-", or "@", which Sheets would run as a formula.
function plain_(value) {
  const s = String(value == null ? '' : value).trim()
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

function yes_(v) {
  return String(v).trim().toLowerCase() === 'yes'
}

function spreadsheet_() {
  return SpreadsheetApp.openById(setting_('SHEET_ID', true))
}

function membersSheet_(ss) {
  const sheet = (ss || spreadsheet_()).getSheetByName(MEMBERS_TAB)
  if (!sheet) throw new Error('The Members tab is missing. Run setupSheet().')
  return sheet
}

// { 'Column name': zero-based index } from the sheet's header row
function headerMap_(sheet) {
  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
  const map = {}
  header.forEach((h, i) => {
    const name = String(h).trim()
    if (name && !(name in map)) map[name] = i
  })
  COLUMNS.forEach((c) => {
    if (!(c in map)) throw new Error(`Members tab is missing the "${c}" column. Run setupSheet().`)
  })
  return map
}

// Adds any missing columns at the end of the header row. Never moves or deletes data.
function ensureColumns_(sheet, wanted) {
  const width = Math.max(sheet.getLastColumn(), 1)
  const header = sheet.getRange(1, 1, 1, width).getValues()[0].map((h) => String(h).trim())
  if (header.every((h) => !h)) {
    sheet.getRange(1, 1, 1, wanted.length).setValues([wanted]).setFontWeight('bold')
    return
  }
  const legacy = header.indexOf('Payment confirmed')
  if (legacy !== -1 && header.indexOf('Paid') === -1) {
    sheet.getRange(1, legacy + 1).setValue('Paid')
    header[legacy] = 'Paid'
  }
  const missing = wanted.filter((c) => header.indexOf(c) === -1)
  if (missing.length) sheet.getRange(1, header.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold')
}

// ---------- Setup (safe to run again after an update) ----------

function setupSheet() {
  const id = setting_('SHEET_ID', false)
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('Network Members')
  if (!id) props_().setProperty('SHEET_ID', ss.getId())

  const members = ss.getSheetByName(MEMBERS_TAB) || ss.insertSheet(MEMBERS_TAB, 0)
  ensureColumns_(members, COLUMNS)
  members.setFrozenRows(1)
  const map = headerMap_(members)
  const yesNo = SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).setAllowInvalid(false).build()
  const rows = members.getMaxRows() - 1
  members.getRange(2, map['Paid'] + 1, rows, 1).setDataValidation(yesNo)
  members.getRange(2, map['Show name'] + 1, rows, 1).setDataValidation(yesNo)

  const settings = ss.getSheetByName(SETTINGS_TAB) || ss.insertSheet(SETTINGS_TAB)
  if (settings.getLastRow() < 2) {
    settings.getRange(1, 1, 1, 3).setValues([['Counter', 'Show (Yes/No)', 'Minimum to show']]).setFontWeight('bold')
    settings.getRange(2, 1, COUNTERS.length, 3).setValues(COUNTERS.map((c) => [c.label, 'Yes', c.min]))
    settings.getRange(2, 2, COUNTERS.length, 1).setDataValidation(yesNo)
    settings.setFrozenRows(1)
  }

  const blank = ss.getSheetByName('Sheet1')
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank)
  console.log(`Network Members is ready: ${ss.getUrl()}`)
}

function setupForm() {
  const ss = spreadsheet_()
  const formId = setting_('FORM_ID', false)
  let form
  if (formId) {
    form = FormApp.openById(formId)
  } else {
    form = FormApp.create('Advocacy and Access Network sign-ups')
    form.setDescription('Receives the join form on example.org/network. Do not share this form directly.')
    QUESTIONS.forEach((title) => form.addTextItem().setTitle(title))
    form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId())
    props_().setProperty('FORM_ID', form.getId())
  }
  form.setCollectEmail(false)
  form.setLimitOneResponsePerUser(false)
  try {
    form.setRequireLogin(false)
  } catch (err) {
    console.warn('Could not turn off "Restrict to users in your organization". Turn it off in the form settings.')
  }
  publishForm_(form, 'Join form')

  const byTitle = {}
  form.getItems().forEach((item) => (byTitle[item.getTitle()] = item))
  const missing = QUESTIONS.filter((t) => !byTitle[t])
  if (missing.length) console.warn(`These questions are missing or named differently: ${missing.join(', ')}`)

  const lines = [`VITE_NETWORK_FORM_ACTION=${form.getPublishedUrl().replace(/\/viewform.*$/, '/formResponse')}`]
  QUESTIONS.forEach((title) => {
    const item = byTitle[title]
    if (!item) return
    const url = form.createResponse().withItemResponse(item.asTextItem().createResponse('x')).toPrefilledUrl()
    const match = url.match(/entry\.(\d+)=/)
    lines.push(`VITE_NETWORK_ENTRY_${ENV_KEYS[title]}=${match ? `entry.${match[1]}` : ''}`)
  })
  console.log(`Form: ${form.getEditUrl()}\n\nCopy these lines into scrybe-site/.env:\n\n${lines.join('\n')}`)
}

function installTrigger() {
  const ss = spreadsheet_()
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'onMemberSubmit')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('onMemberSubmit').forSpreadsheet(ss).onFormSubmit().create()
  console.log('Trigger installed: onMemberSubmit runs on every join.')
}

// ---------- Publishing forms (Nov 3 2026) ----------

// Forms made by a script after June 30 2026 start unpublished, and publishing alone does not let
// anyone respond: responder access is a separate Drive permission (type anyone, view published).
// This does both, checks the result, and says plainly in the log if the form is still closed.
// Older (legacy) forms, like the October join form, are open by link already and are left alone.
// Needs the Drive advanced service (appsscript.json).
function publishForm_(form, label) {
  const name = label || form.getTitle()
  let legacy = false
  try {
    legacy = typeof form.supportsAdvancedResponderPermissions === 'function' && !form.supportsAdvancedResponderPermissions()
  } catch (err) {
    legacy = false
  }
  if (legacy) {
    console.log(`${name}: open to anyone with the link (older form). ${form.getPublishedUrl()}`)
    return true
  }
  let published = false
  try {
    if (typeof form.setPublished === 'function') form.setPublished(true)
    published = typeof form.isPublished === 'function' ? form.isPublished() : true
  } catch (err) {
    console.warn(`${name}: could not publish (${err}).`)
  }
  let anyone = false
  try {
    const list = Drive.Permissions.list(form.getId(), { includePermissionsForView: 'published', fields: 'permissions(id,type,role,view)' })
    anyone = (list.permissions || []).some((p) => p.type === 'anyone' && p.view === 'published')
    if (!anyone) {
      Drive.Permissions.create({ type: 'anyone', role: 'reader', view: 'published' }, form.getId())
      anyone = true
    }
  } catch (err) {
    console.warn(`${name}: could not open it to anyone with the link (${err}). If the Workspace blocks sharing outside example.org, change that in the Admin console (Apps > Google Workspace > Drive and Docs > Sharing settings).`)
  }
  if (published && anyone) {
    console.log(`${name}: published, open to anyone with the link. ${form.getPublishedUrl()}`)
    return true
  }
  console.warn(`${name}: NOT OPEN TO THE PUBLIC. Open ${form.getEditUrl()} , click Publish, and set responders to Anyone with the link.`)
  return false
}

// Run once now, and any time a form link shows "Sorry, unable to open the file". Publishes every
// network form this project owns and prints each responder link.
function publishAllForms() {
  const forms = [
    ['FORM_ID', 'Join form'],
    ['ACCESS_SUBSCRIBE_FORM_ID', 'Access Points sign-up'],
    ['RSVP_FORM_ID', 'Info session RSVP'],
    ['TRAINING_PANELIST_FORM_ID', 'Panelist Training quiz'],
    ['TRAINING_MODERATOR_FORM_ID', 'Moderator Training quiz'],
  ]
  const result = forms.map(([key, label]) => {
    const id = setting_(key, false)
    if (!id) return `${label}: not set up yet (${key} is blank).`
    try {
      return publishForm_(FormApp.openById(id), label) ? `${label}: OK` : `${label}: still closed, see the warning above`
    } catch (err) {
      return `${label}: could not open (${err}).`
    }
  })
  console.log(`\n${result.join('\n')}\n\nCheck each link in a private window, where you are not signed in.`)
}

// ---------- New member ----------

// Installable trigger: From spreadsheet > On form submit.
function onMemberSubmit(e) {
  const answers = (e && e.namedValues) || {}
  const m = {}
  QUESTIONS.forEach((t) => (m[t] = String((answers[t] && answers[t][0]) || '').trim()))
  if (!TYPE_TAGS[m.Type]) m.Type = 'Individual'

  const ss = spreadsheet_()
  const sheet = membersSheet_(ss)
  const lock = LockService.getScriptLock()
  lock.waitLock(30000)
  let rowNumber
  try {
    const map = headerMap_(sheet)
    const row = new Array(sheet.getLastColumn()).fill('')
    const put = (name, value) => (row[map[name]] = value)
    put('Timestamp', new Date())
    QUESTIONS.forEach((t) => put(t, plain_(m[t])))
    put('Show name', yes_(m['Show name']) ? 'Yes' : 'No')
    put('Display text', plain_(displayText_(m)))
    put('Tags', TYPE_TAGS[m.Type])
    put('Paid', PAID_TYPES.indexOf(m.Type) !== -1 ? 'No' : '')
    sheet.appendRow(row)
    rowNumber = sheet.getLastRow()
  } finally {
    lock.releaseLock()
  }
  CacheService.getScriptCache().remove(CACHE_KEY)
  afterJoin_(ss, sheet, rowNumber, m)
}

// Runs after a join is saved. Free members get their Founding Member acknowledgment now; paid
// tiers get it only when their payment confirms (Square.gs).
function afterJoin_(ss, sheet, rowNumber, m) {
  if (FREE_TYPES.indexOf(m.Type) !== -1) {
    try {
      sendAcknowledgment_(sheet, rowNumber, FREE_TIER_NAMES[m.Type])
    } catch (err) {
      console.error(`Acknowledgment failed: ${err}`)
      recordIssue_('Acknowledgment', rowNumber, err) // Health.gs
    }
  }
  const notify = setting_('NOTIFY_EMAIL', false)
  if (!notify || PAID_TYPES.indexOf(m.Type) === -1) return
  try {
    MailApp.sendEmail({
      to: notify,
      subject: `New ${m.Type.toLowerCase()} join: ${m.Type === 'Organization' ? m['Organization name'] || m.Name : m.Name}`,
      name: 'Network Members',
      body: [
        `${m.Name} joined as ${m.Type === 'Organization' ? 'an Organization' : 'a Supporter'} and was sent to Square to pay.`,
        m.Type === 'Organization' ? 'Set up their onboarding assessment call.' : '',
        '',
        `Open Network Members: ${ss.getUrl()}#gid=${sheet.getSheetId()}`,
      ].join('\n'),
    })
  } catch (err) {
    console.error(`Notify email failed: ${err}`)
    recordIssue_('Join notice to Richard', rowNumber, err) // Health.gs
  }
}

// First name and last initial, or the organization's name. Only when they opted in.
function displayText_(m) {
  if (!yes_(m['Show name'])) return ''
  let text = ''
  if (m['Display as'] === "My organization's name") {
    text = m.Type === 'Organization' ? m['Organization name'] : m['Joining through organization']
  } else {
    const parts = String(m.Name || '').replace(/[^\p{L}\p{M}' .-]/gu, '').trim().split(/\s+/).filter(Boolean)
    if (parts.length) text = parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.` : parts[0]
  }
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  // Never let an email address or phone number reach the page
  if (/@/.test(text) || /\d{3}[\s.-]?\d{3,}/.test(text)) return ''
  return text
}

// ---------- Web app: counts endpoint, plus newsletter links (Deploy > Web app, Execute as me, Anyone) ----------

function doGet(e) {
  // Newsletter confirm and unsubscribe links (Access.gs) share this web app: ?a=confirm or ?a=unsub
  if (e && e.parameter && e.parameter.a) return handleAccessRequest_(e)
  const cache = CacheService.getScriptCache()
  let json = cache.get(CACHE_KEY)
  if (!json) {
    try {
      json = JSON.stringify(buildPublicData_())
      cache.put(CACHE_KEY, json, CACHE_SECONDS)
    } catch (err) {
      console.error(`Counts failed: ${err}`)
      json = JSON.stringify({ ok: false })
    }
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON)
}

// Everyone who joins is counted by type, paid or not (RJ, Oct 15 2026). Paid is tracked only.
function buildPublicData_() {
  const ss = spreadsheet_()
  const sheet = membersSheet_(ss)
  const map = headerMap_(sheet)
  const rows = sheet.getDataRange().getValues().slice(1)
  const v = (r, name) => r[map[name]]

  const totals = { individual_members: 0, supporters: 0, organizational_members: 0, verified_panelists: 0, reach_team: 0, reach_served: 0 }
  const wall = []

  rows.forEach((r) => {
    const name = String(v(r, 'Name') || '').trim()
    if (!name) return
    const type = TYPE_TAGS[String(v(r, 'Type') || '').trim()] ? String(v(r, 'Type')).trim() : 'Individual'
    const tags = String(v(r, 'Tags') || '').split(',').map((t) => t.trim()).filter((t) => ALLOWED_TAGS.indexOf(t) !== -1)

    if (type === 'Supporter') totals.supporters++
    else if (type === 'Organization') {
      totals.organizational_members++
      totals.reach_team += Math.max(0, Number(v(r, 'Team size (confirmed)')) || 0)
      totals.reach_served += Math.max(0, Number(v(r, 'People served (confirmed)')) || 0)
    } else totals.individual_members++
    if (tags.indexOf('Verified panelist') !== -1) totals.verified_panelists++

    if (yes_(v(r, 'Show name'))) {
      const text = displayText_({
        Name: name,
        Type: type,
        'Show name': 'Yes',
        'Display as': String(v(r, 'Display as') || ''),
        'Organization name': String(v(r, 'Organization name') || ''),
        'Joining through organization': String(v(r, 'Joining through organization') || ''),
      })
      const typeTag = TYPE_TAGS[type]
      const shownTags = [typeTag].concat(tags.filter((t) => t !== typeTag && ['Community member', 'Sponsor', 'Organizational funder', 'Verified panelist'].indexOf(t) !== -1))
      if (text) wall.push({ name: text, tags: shownTags, at: new Date(v(r, 'Timestamp')).getTime() || 0 })
    }
  })

  const settings = readSettings_(ss)
  const counters = COUNTERS.filter((c) => {
    const s = [c.label].concat(c.aliases || []).map((l) => settings[l]).find(Boolean) || { show: false, min: Infinity }
    return s.show && totals[c.key] >= s.min
  }).map((c) => ({ key: c.key, label: c.label, value: totals[c.key] })) // the page renders labels as sent, in this order

  wall.sort((a, b) => b.at - a.at) // newest first
  return {
    ok: true,
    updated: new Date().toISOString(),
    founding: { open: !cutoffReached_(ss) }, // the thank-you page hides its Founding Member line when closed
    // Everyone who joined, for the hero graphic's center circle. Always sent, whatever Site Settings says.
    members: totals.individual_members + totals.supporters + totals.organizational_members,
    counters,
    wall: wall.length >= WALL_MINIMUM ? wall.map((w) => ({ name: w.name, tags: w.tags })) : [],
  }
}

function readSettings_(ss) {
  const sheet = ss.getSheetByName(SETTINGS_TAB)
  const out = {}
  if (!sheet) return out
  sheet.getDataRange().getValues().slice(1).forEach((r) => {
    const label = String(r[0] || '').trim()
    if (label) out[label] = { show: yes_(r[1]), min: Number(r[2]) || 0 }
  })
  return out
}

// Run by hand to see exactly what the page will receive, without deploying.
function previewPublicData() {
  console.log(JSON.stringify(buildPublicData_(), null, 2))
}

// ---------- Email signature (Nov 3 2026, RJ) ----------
// MailApp never uses the Gmail signature, so every member-facing email adds RJ's signature card itself:
// the same 16 image slices Gmail uses, served from https://www.example.org/email-signature/
// (public/email-signature/ in the site repo). Each linked slice opens LinkedIn, Instagram, Facebook,
// the phone, the email or the website. Internal notices (health check, join notice, unmatched payment)
// stay plain. The plain-text part keeps a text signature for clients that block images.
const SIG_BASE_ = 'https://www.example.org/email-signature/'
const SIG_ROWS_ = [
  [15, [[400, '', 'Founder Name, Founder, Advocacy &amp; Access Network']]],
  [19, [[318, '', ''], [23, 'https://www.linkedin.com/', 'LinkedIn'], [23, 'https://www.instagram.com/', 'Instagram'], [23, 'https://www.facebook.com/', 'Facebook'], [13, '', '']]],
  [62, [[400, '', '']]],
  [13, [[110, '', ''], [152, 'tel:+15555550100', 'Call (555) 555-0100'], [138, '', '']]],
  [12, [[110, '', ''], [152, 'mailto:founder@example.org', 'Email founder@example.org'], [138, '', '']]],
  [19, [[110, '', ''], [152, 'https://www.example.org', 'www.example.org'], [138, '', 'Advocacy &amp; Access Network']]],
]
const SIG_TEXT_ = ['Founder Name', 'Founder, Advocacy & Access Network', '(555) 555-0100 · founder@example.org', 'www.example.org'].join('\n')

function signatureHtml_() {
  const cell = 'padding:0;line-height:0;font-size:0'
  const rows = SIG_ROWS_.map((r, ri) => {
    const cells = r[1].map((c, ci) => {
      let img = `<img src="${SIG_BASE_}sig-r${ri + 1}c${ci + 1}.png" width="${c[0]}" height="${r[0]}" alt="${c[2]}" style="display:block;border:0">`
      if (c[1]) img = `<a href="${c[1]}" target="_blank" style="display:block">${img}</a>`
      return `<td style="${cell}" width="${c[0]}" height="${r[0]}">${img}</td>`
    })
    return `<tr><td style="${cell}"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>${cells.join('')}</tr></table></td></tr>`
  })
  return `<table cellpadding="0" cellspacing="0" border="0" width="400" style="border-collapse:collapse;width:400px;margin-top:20px">${rows.join('')}</table>`
}

function escapeHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Takes MailApp.sendEmail options with a plain `body` and returns them with an htmlBody that is the
// same text (escaped, paragraphs kept, links clickable) followed by the signature card, and the text
// signature appended to the plain body.
function withSignature_(opts) {
  const text = String(opts.body || '').replace(/\s+$/, '')
  const paras = text.split(/\n{2,}/).map((p) => {
    const html = escapeHtml_(p)
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#154031">$1</a>')
      .replace(/\n/g, '<br>')
    return `<p style="margin:0 0 14px">${html}</p>`
  })
  const htmlBody = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#16201e">${paras.join('')}${signatureHtml_()}</div>`
  return Object.assign({}, opts, { body: `${text}\n\n${SIG_TEXT_}`, htmlBody })
}

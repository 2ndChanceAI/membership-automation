// Health watchdog for Network Members (Nov 2, 2026). Lives in the same Apps Script project as Code.gs,
// Founding.gs and Square.gs, owned by network@example.org.
//
// Why it exists: the join trigger and the acknowledgment step catch their own errors so one failure
// cannot stop the rest, which also means a failed acknowledgment never shows up as a failed run.
// This file makes those failures visible, checks the parts that break silently, and reports.
//
// What it checks, every hour:
//   1. The onMemberSubmit form trigger exists (and this watchdog's own triggers).
//   2. Every Google Form response was copied into Members (Form Responses 1 vs Members row counts).
//   3. Free members whose Founding Member acknowledgment has not gone out an hour after joining
//      (blank, or stuck at "Sending"), unless the Founding cutoff is reached.
//   4. Email steps that failed (logged to the Health log tab by recordIssue_).
//   5. Supporters and Organizations still unpaid 3 days after joining (sent to Square, did not pay).
//   6. Unmatched Square payments not yet marked Resolved.
//   7. Remaining daily email quota, and the Script Properties the acknowledgments need.
//
// What it sends: an alert only when the set of problems changes, and a digest every morning at 7,
// problems or not. If the digest stops arriving, the watchdog has stopped, almost always because the
// project needs to be authorized again: open the editor and run healthCheck once.
//
// Optional: Script Property HEALTH_RETRY = "true" lets the hourly check call sendPendingAcknowledgments,
// which sends any acknowledgment that is due and never sends one twice. Off by default.
//
// Privacy: reports carry counts, row numbers, and the sheet link. Never names, emails, or anything a
// member typed. This sheet stays unshared; nothing here reads or sends member details anywhere.
//
// Script Properties: HEALTH_TO (comma-separated recipients; falls back to NOTIFY_EMAIL).
// Setup: run installHealth once in the editor and approve permissions.

const HEALTH_TAB = 'Health log'
const HEALTH_COLUMNS = ['Time', 'Step', 'Members row', 'Error']
const RESPONSES_TAB = 'Form Responses 1'
const ACK_GRACE_MINUTES = 60
const UNPAID_DAYS = 3
const QUOTA_FLOOR = 50

// ---------- Called from catch blocks in Code.gs and Founding.gs ----------

function recordIssue_(step, row, err) {
  try {
    const tab = healthTab_(spreadsheet_())
    tab.appendRow([new Date(), step, row || '', scrub_(err)])
  } catch (e) {
    console.error(`Could not record ${step} issue: ${e}`)
  }
}

function scrub_(err) {
  return String(err && err.message ? err.message : err)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .slice(0, 300)
}

function healthTab_(ss) {
  let tab = ss.getSheetByName(HEALTH_TAB)
  if (!tab) {
    tab = ss.insertSheet(HEALTH_TAB)
    tab.getRange(1, 1, 1, HEALTH_COLUMNS.length).setValues([HEALTH_COLUMNS]).setFontWeight('bold')
    tab.setFrozenRows(1)
  }
  return tab
}

// ---------- Setup ----------

function installHealth() {
  ScriptApp.getProjectTriggers()
    .filter((t) => ['healthCheck', 'healthDigest'].indexOf(t.getHandlerFunction()) !== -1)
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('healthCheck').timeBased().everyHours(1).create()
  ScriptApp.newTrigger('healthDigest').timeBased().everyDays(1).atHour(7).create()
  healthTab_(spreadsheet_())
  console.log('Health watchdog installed: hourly check, 7 a.m. digest.')
  healthDigest()
}

// ---------- Checks ----------

function runChecks_() {
  const problems = []
  const facts = []

  // 7. Settings the acknowledgments need
  ;['SHEET_ID', 'FOUNDING_TEMPLATE_ID', 'FOUNDING_FOLDER_ID'].forEach((k) => {
    if (!setting_(k, false)) problems.push(`Script Property ${k} is not set, so acknowledgments cannot be built. Run setupFounding().`)
  })
  if (!setting_('NOTIFY_EMAIL', false) && !setting_('HEALTH_TO', false)) problems.push('Neither NOTIFY_EMAIL nor HEALTH_TO is set, so nobody hears about paid joins or problems.')

  const ss = spreadsheet_()
  const sheet = ss.getSheetByName(MEMBERS_TAB)
  if (!sheet) {
    problems.push('The Members tab is missing. Run setupSheet().')
    return { problems, facts, url: ss.getUrl() }
  }

  // 1. Triggers
  const triggers = ScriptApp.getProjectTriggers().map((t) => `${t.getHandlerFunction()}:${t.getEventType()}`)
  if (!triggers.some((t) => t.indexOf('onMemberSubmit:ON_FORM_SUBMIT') === 0)) {
    problems.push('The onMemberSubmit form trigger is missing, so joins are not copied and no acknowledgment goes out. Run installTrigger().')
  }
  if (!triggers.some((t) => t.indexOf('healthDigest:') === 0)) problems.push('The morning digest trigger is missing. Run installHealth().')

  // 2. Every response copied
  const responses = ss.getSheetByName(RESPONSES_TAB)
  const responseCount = responses ? Math.max(0, responses.getLastRow() - 1) : 0
  const memberRows = Math.max(0, sheet.getLastRow() - 1)
  facts.push(`Form responses: ${responseCount}. Members rows: ${memberRows}.`)
  if (responses && responseCount > memberRows) {
    problems.push(`${responseCount - memberRows} join(s) never reached Members. The trigger did not run for them. Check Executions, then copy them in by hand and run sendPendingAcknowledgments.`)
  }

  if (memberRows) {
    const map = headerMap_(sheet)
    const rows = sheet.getRange(2, 1, memberRows, sheet.getLastColumn()).getValues()
    const v = (r, name) => r[map[name]]
    const cutoff = cutoffReached_(ss)
    const graceAgo = Date.now() - ACK_GRACE_MINUTES * 60000
    const unpaidAgo = Date.now() - UNPAID_DAYS * 864e5

    // 3. Acknowledgments not sent
    const stuck = []
    let sent = 0
    rows.forEach((r, i) => {
      const type = String(v(r, 'Type') || '').trim() || 'Individual'
      const ack = v(r, 'Acknowledgment sent')
      if (ack instanceof Date) sent++
      const joined = v(r, 'Timestamp')
      if (cutoff || FREE_TYPES.indexOf(type) === -1) return
      if (!(joined instanceof Date) || joined.getTime() > graceAgo) return
      if (!(ack instanceof Date)) stuck.push(i + 2)
    })
    facts.push(`Acknowledgments sent: ${sent}.${cutoff ? ' Founding cutoff reached, so no new ones go out.' : ''}`)
    if (stuck.length) {
      problems.push(`${stuck.length} free member(s) joined over an hour ago with no acknowledgment: rows ${stuck.slice(0, 20).join(', ')}${stuck.length > 20 ? '…' : ''}. Run sendPendingAcknowledgments.`)
    }

    // 5. Unpaid paid tiers
    const unpaid = []
    rows.forEach((r, i) => {
      const type = String(v(r, 'Type') || '').trim()
      const joined = v(r, 'Timestamp')
      if (PAID_TYPES.indexOf(type) === -1 || yes_(v(r, 'Paid'))) return
      if (joined instanceof Date && joined.getTime() < unpaidAgo) unpaid.push(i + 2)
    })
    facts.push(`Supporters and Organizations not yet paid after ${UNPAID_DAYS} days: ${unpaid.length}.`)
    if (unpaid.length) facts.push(`Unpaid rows to follow up: ${unpaid.slice(0, 20).join(', ')}${unpaid.length > 20 ? '…' : ''}.`)
  }

  // 4. Failed email steps in the last 7 days
  const health = ss.getSheetByName(HEALTH_TAB)
  if (health && health.getLastRow() > 1) {
    const weekAgo = Date.now() - 7 * 864e5
    const recent = health.getRange(2, 1, health.getLastRow() - 1, 4).getValues().filter((r) => r[0] instanceof Date && r[0].getTime() > weekAgo)
    const steps = {}
    recent.forEach((r) => (steps[r[1]] = (steps[r[1]] || []).concat(r[2] ? [r[2]] : [])))
    Object.keys(steps).forEach((step) => {
      const latest = recent.filter((r) => r[1] === step).pop()[3]
      problems.push(`${step} failed ${steps[step].length || 'some'} time(s) this week${steps[step].length ? ` (Members rows ${steps[step].join(', ')})` : ''}. Latest error: ${latest}`)
    })
  }

  // 6. Unmatched payments
  const unmatched = ss.getSheetByName(UNMATCHED_TAB)
  if (unmatched && unmatched.getLastRow() > 1) {
    const open = unmatched.getRange(2, 1, unmatched.getLastRow() - 1, UNMATCHED_COLUMNS.length).getValues().filter((r) => !String(r[5]).trim()).length
    if (open) problems.push(`${open} Square payment(s) in Unmatched payments are not marked Resolved.`)
  }

  // 7. Quota
  const quota = MailApp.getRemainingDailyQuota()
  facts.push(`Email quota left today: ${quota}.`)
  if (quota < QUOTA_FLOOR) problems.push(`Only ${quota} emails left in today's quota.`)

  return { problems, facts, url: `${ss.getUrl()}#gid=${sheet.getSheetId()}` }
}

// ---------- Reports ----------

function recipients_() {
  return setting_('HEALTH_TO', false) || setting_('NOTIFY_EMAIL', true)
}

// Hourly. Emails only when the problem list changes.
function healthCheck() {
  if (setting_('HEALTH_RETRY', false) === 'true') {
    try {
      sendPendingAcknowledgments()
    } catch (err) {
      recordIssue_('Acknowledgment retry', '', err)
    }
  }
  const result = runChecks_()
  const key = 'health-last-problems'
  const now = JSON.stringify(result.problems)
  if (now === (props_().getProperty(key) || '[]')) return
  props_().setProperty(key, now)
  const subject = result.problems.length ? `Network Members: ${result.problems.length} problem(s)` : 'Network Members: all clear again'
  MailApp.sendEmail({ to: recipients_(), subject, name: 'Network Members health', body: report_(result) })
}

// Every morning, problems or not. Silence means the watchdog has stopped.
function healthDigest() {
  const result = runChecks_()
  const subject = result.problems.length ? `Network Members daily check: ${result.problems.length} problem(s)` : 'Network Members daily check: all clear'
  MailApp.sendEmail({ to: recipients_(), subject, name: 'Network Members health', body: report_(result) })
}

function report_(r) {
  return [
    r.problems.length ? 'Problems:' : 'No problems found.',
    ...r.problems.map((p) => `- ${p}`),
    '',
    'Numbers:',
    ...r.facts.map((f) => `- ${f}`),
    '',
    `Open Network Members: ${r.url}`,
    '',
    'If this daily email ever stops arriving, open the script editor and run healthCheck once to re-approve permissions.',
  ].join('\n')
}

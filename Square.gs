// Square payment webhook (Oct 15, 2026). Marks members Paid and sends their Founding Member
// acknowledgment once their one-time payment completes.
//
// Verification. Apps Script cannot read request headers, so Square's signature header
// (x-square-hmacsha256-signature) is out of reach here. Instead:
//   1. The webhook URL carries a long random secret (?token=...), kept in Script Properties as
//      SQUARE_WEBHOOK_TOKEN. Anything without it is ignored, and only the attempt is logged.
//   2. The notification body is never trusted. The script takes the payment id and fetches the
//      payment from Square's API with SQUARE_ACCESS_TOKEN. Status, amount, and buyer email all come
//      from Square directly, so a forged notification cannot mark anyone paid.
//
// Matching. The buyer email is matched to a Supporter or Organization row, case-insensitive and
// trimmed, that is not yet Paid and whose type fits the amount. Exactly one match or nothing:
// no match, or more than one possible member, goes to the "Unmatched payments" tab and RJ gets an
// email. The script never guesses at a member.
// Upgrades (Nov 2 2026). A $10 payment whose email matches only an unpaid Individual row turns that
// row into a Supporter and marks it Paid. Their Founding Member acknowledgment is not sent again.
//
// Repeats. Apps Script answers every POST with a redirect, so Square may record deliveries as
// failed and retry. Each payment id is handled once, so retries do no harm.
//
// Script Properties: SQUARE_WEBHOOK_TOKEN (made by setupSquare), SQUARE_ACCESS_TOKEN (from Square),
// NOTIFY_EMAIL (who hears about unmatched payments), SQUARE_ENV (optional: "sandbox" for testing).

const UNMATCHED_TAB = 'Unmatched payments'
const UNMATCHED_COLUMNS = ['Received at', 'Square payment id', 'Amount', 'Buyer email', 'Reason', 'Resolved']
const SQUARE_EVENTS = ['payment.created', 'payment.updated']

// One-time amounts in cents (USD) and the tier each one is
const TIER_BY_AMOUNT = { 1000: 'Supporter', 10000: 'Organizational', 25000: 'Partner', 50000: 'Sustaining' }

// ---------- Setup ----------

// Run once after the web app is deployed. Prints the exact webhook URL to give Square.
function setupSquare() {
  // The acknowledgment template and the webhook are separate concerns: if the founding setup fails,
  // say so and still finish the webhook setup, so the URL is always printed.
  let foundingNote
  try {
    const templateId = setupFounding()
    foundingNote = `Founding setup OK. Template (add your signature above "Richard Jones"):\nhttps://docs.google.com/document/d/${templateId}/edit`
  } catch (err) {
    foundingNote = `Founding setup FAILED, webhook setup continued: ${err}\nFix it and run setupFounding on its own.`
    console.error(foundingNote)
    try {
      setupSheet() // the Members columns still matter for matching payments
    } catch (sheetErr) {
      console.error(`setupSheet also failed: ${sheetErr}`)
    }
  }
  const ss = spreadsheet_()
  const tab = ss.getSheetByName(UNMATCHED_TAB) || ss.insertSheet(UNMATCHED_TAB)
  if (tab.getLastRow() === 0) {
    tab.getRange(1, 1, 1, UNMATCHED_COLUMNS.length).setValues([UNMATCHED_COLUMNS]).setFontWeight('bold')
    tab.setFrozenRows(1)
  }
  let token = setting_('SQUARE_WEBHOOK_TOKEN', false)
  if (!token) {
    token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '')
    props_().setProperty('SQUARE_WEBHOOK_TOKEN', token)
  }
  const url = webAppUrl_() // Access.gs: the /exec URL from Script Property WEB_APP_URL, never the editor's /dev URL
  console.log(
    [
      foundingNote,
      url ? `Webhook URL for Square:\n${url}?token=${token}` : 'Deploy the web app first (Deploy > New deployment > Web app), then run this again.',
      `Subscribe to these events: ${SQUARE_EVENTS.join(', ')}`,
      setting_('SQUARE_ACCESS_TOKEN', false) ? 'SQUARE_ACCESS_TOKEN is set.' : 'Still needed: Script Property SQUARE_ACCESS_TOKEN (from the Square Developer Console).',
      setting_('NOTIFY_EMAIL', false) ? `Unmatched payments email: ${setting_('NOTIFY_EMAIL', false)}` : 'Still needed: Script Property NOTIFY_EMAIL (who hears about unmatched payments).',
    ].join('\n\n'),
  )
}

// ---------- Webhook ----------

function doPost(e) {
  const reply = (ok) => ContentService.createTextOutput(JSON.stringify({ ok })).setMimeType(ContentService.MimeType.JSON)
  const expected = setting_('SQUARE_WEBHOOK_TOKEN', false)
  const given = String((e && e.parameter && e.parameter.token) || '')
  if (!expected || !sameSecret_(given, expected)) {
    console.warn('Square webhook rejected: missing or wrong token.') // the attempt only, never the payload
    return reply(false)
  }

  let event
  try {
    event = JSON.parse((e.postData && e.postData.contents) || '{}')
  } catch (err) {
    console.warn('Square webhook rejected: body was not JSON.')
    return reply(false)
  }
  if (SQUARE_EVENTS.indexOf(event.type) === -1) return reply(true)

  const paymentId = String((event.data && (event.data.id || (event.data.object && event.data.object.payment && event.data.object.payment.id))) || '')
  if (!/^[A-Za-z0-9_-]{6,}$/.test(paymentId)) return reply(true)

  try {
    handlePayment_(paymentId)
  } catch (err) {
    console.error(`Square payment ${paymentId} not processed: ${err}`)
    recordIssue_('Square payment', '', err) // Health.gs; the payment id is in the execution log, never the sheet
  }
  return reply(true)
}

function sameSecret_(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// The payment as Square has it, never as the notification described it.
function fetchPayment_(paymentId) {
  const base = setting_('SQUARE_ENV', false) === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com'
  const res = UrlFetchApp.fetch(`${base}/v2/payments/${encodeURIComponent(paymentId)}`, {
    muteHttpExceptions: true,
    headers: { Authorization: `Bearer ${setting_('SQUARE_ACCESS_TOKEN', true)}`, Accept: 'application/json' },
  })
  if (res.getResponseCode() !== 200) throw new Error(`Square API ${res.getResponseCode()}`)
  return JSON.parse(res.getContentText()).payment
}

function handlePayment_(paymentId) {
  const payment = fetchPayment_(paymentId)
  if (!payment || payment.status !== 'COMPLETED') return

  const amount = Number(payment.amount_money && payment.amount_money.amount) || 0
  const currency = (payment.amount_money && payment.amount_money.currency) || ''
  const email = String(payment.buyer_email_address || '').trim().toLowerCase()
  const tier = currency === 'USD' ? TIER_BY_AMOUNT[amount] || null : null
  const wantType = tier === 'Supporter' ? 'Supporter' : tier ? 'Organization' : null

  const ss = spreadsheet_()
  const sheet = membersSheet_(ss)
  const lock = LockService.getScriptLock()
  lock.waitLock(30000)
  let rowNumber = null
  let reason = null
  let upgrading = false
  try {
    if (alreadyHandled_(ss, sheet, paymentId)) return

    const map = headerMap_(sheet)
    const rows = sheet.getDataRange().getValues()
    const candidates = []
    const upgrades = [] // free members paying the Supporter amount (Nov 2 2026): they become Supporters
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i]
      const rowEmail = String(r[map['Email']] || '').trim().toLowerCase()
      const type = String(r[map['Type']] || '').trim()
      if (!email || rowEmail !== email || yes_(r[map['Paid']])) continue
      if (wantType && type === wantType) candidates.push(i + 1)
      else if (tier === 'Supporter' && FREE_TYPES.indexOf(type) !== -1) upgrades.push(i + 1)
    }
    // An unpaid Supporter row wins. Otherwise a $10 payment from a free member upgrades that row.
    const matches = candidates.length ? candidates : upgrades
    upgrading = !candidates.length && upgrades.length === 1

    if (!email) reason = 'No buyer email on the payment'
    else if (!tier) reason = `Amount ${formatMoney_(amount, currency)} does not match a membership level`
    else if (matches.length === 0) reason = 'No unpaid member with this email and a matching type'
    else if (matches.length > 1) reason = 'More than one possible member with this email'
    else {
      rowNumber = matches[0]
      if (upgrading) sheet.getRange(rowNumber, map['Type'] + 1).setValue('Supporter')
      sheet.getRange(rowNumber, map['Paid'] + 1).setValue('Yes')
      sheet.getRange(rowNumber, map['Paid at'] + 1).setValue(new Date(payment.updated_at || payment.created_at || Date.now()))
      sheet.getRange(rowNumber, map['Square payment id'] + 1).setValue(paymentId)
    }
    if (reason) {
      ss.getSheetByName(UNMATCHED_TAB).appendRow([new Date(), paymentId, formatMoney_(amount, currency), plain_(email), reason, ''])
    }
  } finally {
    lock.releaseLock()
  }

  if (rowNumber) {
    CacheService.getScriptCache().remove(CACHE_KEY)
    sendAcknowledgment_(sheet, rowNumber, tier) // never twice; skipped silently after the cutoff
    console.log(`Square payment matched to row ${rowNumber}${upgrading ? ' (upgraded to Supporter)' : ''}.`)
  } else if (reason) {
    notifyUnmatched_(ss, paymentId, amount, currency, reason)
  }
}

// A payment id that already sits on a member row or in Unmatched payments has been handled.
function alreadyHandled_(ss, sheet, paymentId) {
  const map = headerMap_(sheet)
  const ids = sheet.getRange(1, map['Square payment id'] + 1, sheet.getLastRow(), 1).getValues()
  if (ids.some(([v]) => String(v) === paymentId)) return true
  const unmatched = ss.getSheetByName(UNMATCHED_TAB)
  if (!unmatched || unmatched.getLastRow() < 2) return false
  return unmatched
    .getRange(2, 2, unmatched.getLastRow() - 1, 1)
    .getValues()
    .some(([v]) => String(v) === paymentId)
}

function formatMoney_(cents, currency) {
  return `${currency === 'USD' || !currency ? '$' : currency + ' '}${(cents / 100).toFixed(2)}`
}

function notifyUnmatched_(ss, paymentId, amount, currency, reason) {
  const to = setting_('NOTIFY_EMAIL', false)
  if (!to) {
    console.error('Unmatched Square payment, and NOTIFY_EMAIL is not set.')
    return
  }
  const tab = ss.getSheetByName(UNMATCHED_TAB)
  MailApp.sendEmail({
    to,
    subject: `Unmatched network payment: ${formatMoney_(amount, currency)}`,
    name: 'Network Members',
    body: [
      `A ${formatMoney_(amount, currency)} payment came in that could not be matched to one member.`,
      `Reason: ${reason}`,
      `Square payment id: ${paymentId}`,
      '',
      'Nothing was marked Paid and no acknowledgment was sent. To match it by hand, set Paid, Paid at,',
      'and Square payment id on the right row, then run sendAcknowledgmentForRow(row, tier).',
      '',
      `Unmatched payments: ${ss.getUrl()}#gid=${tab.getSheetId()}`,
    ].join('\n'),
  })
}

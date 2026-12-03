// Info session RSVP (Nov 2, 2026). Same Apps Script project as Code.gs, owned by
// network@example.org, which hosts the session and sends every email here.
//
// The first live info session: Saturday, January 9, 2027, 11:30 a.m. Pacific, online, about 30
// minutes (RJ, Nov 2). A Google Form takes RSVPs: name, email, an optional "interested as", and an
// unchecked Access Points opt-in. Each RSVP gets a confirmation. Reminders go to registrants only,
// the day before and the morning of. An RSVP is not newsletter consent: the opt-in box goes through
// the same confirm link as the public sign-up form (Access.gs).
//
// Recording: the form says the session may be recorded, so the notice is given at registration. The
// spoken notice at the start is RJ's.
//
// Script Properties: RSVP_FORM_ID (made by setupRsvp), SESSION_LINK (the meeting link; reminders do
// not go out without it). Reminders: run installRsvpTriggers once; they fire Jan 8 at 10 a.m. and
// Jan 9 at 8:30 a.m. Pacific.

const RSVP_TAB = 'RSVPs'
const RSVP_COLUMNS = ['Time', 'Name', 'Email', 'Interested as', 'Access Points', 'Confirmation sent', 'Reminder Jan 8', 'Reminder Jan 9']
const SESSION_WHEN = 'Saturday, January 9, 2027, at 11:30 a.m. Pacific'
const SESSION_LENGTH = 'about 30 minutes'
const SESSION_TITLE = 'Advocacy & Access Network: live info session'
const RSVP_INTERESTS = ['Sitting on a panel', 'Bringing my organization', 'Coordinating panels (coming soon)', 'Just curious']
const RSVP_OPT_IN = 'Also send me Access Points, the monthly newsletter'

// ---------- Setup ----------

function setupRsvp() {
  const ss = spreadsheet_()
  tab_(ss, RSVP_TAB, RSVP_COLUMNS)
  let form = null
  const formId = setting_('RSVP_FORM_ID', false)
  if (formId) {
    try {
      form = FormApp.openById(formId)
    } catch (err) {
      console.warn(`The saved RSVP form could not be opened (${err}). Making a new one.`)
    }
  }
  if (!form) {
    form = FormApp.create(SESSION_TITLE)
    props_().setProperty('RSVP_FORM_ID', form.getId())
    form.addTextItem().setTitle('Name').setRequired(true)
    form
      .addTextItem()
      .setTitle('Email')
      .setHelpText('Where the link and the reminders go.')
      .setRequired(true)
      .setValidation(FormApp.createTextValidation().requireTextIsEmail().build())
    const interest = form.addMultipleChoiceItem().setTitle('Interested as')
    interest.setChoices(RSVP_INTERESTS.map((c) => interest.createChoice(c))).setRequired(false)
    form.addCheckboxItem().setTitle('Newsletter').setChoiceValues([RSVP_OPT_IN]).setRequired(false)
  }
  form.setTitle(SESSION_TITLE)
  form.setDescription(
    `${SESSION_WHEN}, online, ${SESSION_LENGTH}. What the Advocacy & Access Network is, where it is going in its first six months, ` +
      'and how to take part. You will get the link by email the day before.\n\n' +
      'We may record the session for people who cannot attend. You will be told at the start, and you can keep your camera off.',
  )
  form.setConfirmationMessage(`You are on the list for ${SESSION_WHEN}. A confirmation is on its way to your inbox.`)
  form.setCollectEmail(false)
  form.setLimitOneResponsePerUser(false)
  try {
    form.setRequireLogin(false)
  } catch (err) {
    console.warn('Turn off "Restrict to users in your organization" in the RSVP form settings.')
  }
  publishForm_(form, 'Info session RSVP')
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'onRsvp')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('onRsvp').forForm(form).onFormSubmit().create()
  installRsvpTriggers()
  console.log(`RSVP form (this is the [RSVP link]): ${form.getPublishedUrl()}\nEdit it: ${form.getEditUrl()}\n${setting_('SESSION_LINK', false) ? 'SESSION_LINK is set.' : 'Still needed before Jan 8: Script Property SESSION_LINK (the meeting link).'}`)
}

// The two reminders, as one-time triggers. Safe to run again.
function installRsvpTriggers() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sendSessionReminder')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  const now = Date.now()
  ;[new Date('2027-01-08T10:00:00-08:00'), new Date('2027-01-09T08:30:00-08:00')].forEach((when) => {
    if (when.getTime() > now) ScriptApp.newTrigger('sendSessionReminder').timeBased().at(when).create()
  })
}

// ---------- On RSVP ----------

function onRsvp(e) {
  const answers = {}
  ;((e && e.response && e.response.getItemResponses()) || []).forEach((ir) => {
    const v = ir.getResponse()
    answers[ir.getItem().getTitle()] = Array.isArray(v) ? v.join(', ') : String(v || '')
  })
  const name = cleanName_(answers.Name)
  const email = String(answers.Email || '').trim().toLowerCase()
  const optIn = String(answers.Newsletter || '').indexOf(RSVP_OPT_IN) !== -1
  const ss = spreadsheet_()
  const tab = tab_(ss, RSVP_TAB, RSVP_COLUMNS)
  tab.appendRow([new Date(), plain_(name), plain_(email), plain_(answers['Interested as'] || ''), optIn ? 'Asked' : '', '', '', ''])
  const row = tab.getLastRow()

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    try {
      const link = setting_('SESSION_LINK', false)
      MailApp.sendEmail(withSignature_({ // Code.gs: adds RJ's signature card
        to: email,
        subject: `You are on the list: ${SESSION_WHEN}`,
        name: SENDER_NAME_,
        replyTo: CONTACT_EMAIL_,
        body: [
          name ? `Hi ${name.split(' ')[0]},` : 'Hi,',
          '',
          `You are on the list for the Advocacy & Access Network live info session, ${SESSION_WHEN}, online, ${SESSION_LENGTH}.`,
          link ? `Join here: ${link}` : 'The link comes by email the day before, with a reminder the morning of.',
          '',
          'We may record the session for people who cannot attend. You will be told at the start, and you can keep your camera off.',
          '',
          'Questions? Reply to this email.',
        ].join('\n'),
      }))
      tab.getRange(row, RSVP_COLUMNS.indexOf('Confirmation sent') + 1).setValue(new Date())
    } catch (err) {
      recordIssue_('RSVP confirmation', '', err)
    }
  }
  if (optIn) subscribe_(email, name, 'RSVP form') // double opt-in, in Access.gs
}

// ---------- Reminders ----------

// Fired by the two time triggers. Which column it fills depends on the day it runs.
function sendSessionReminder() {
  const link = setting_('SESSION_LINK', false)
  if (!link) {
    recordIssue_('Session reminder', '', new Error('SESSION_LINK is not set, so no reminder went out'))
    return
  }
  const today = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd')
  const column = today === '2027-01-09' ? 'Reminder Jan 9' : 'Reminder Jan 8'
  const lead = column === 'Reminder Jan 9' ? 'Today at 11:30 a.m. Pacific' : 'Tomorrow, Saturday, at 11:30 a.m. Pacific'
  const result = sendToRegistrants_(
    `${lead}: the network info session`,
    [
      `${lead}: the Advocacy & Access Network live info session, online, ${SESSION_LENGTH}.`,
      `Join here: ${link}`,
      '',
      'We may record the session for people who cannot attend. You will be told at the start, and you can keep your camera off.',
      '',
      'Advocacy & Access Network, a Scrybe Solutions initiative',
    ].join('\n'),
    column,
  )
  console.log(`${column}: ${JSON.stringify(result)}`)
}

// For the follow-up after the session (Jan 11): sendToRegistrants('subject', 'body text'). Sends to
// every RSVP row once per subject, and logs nothing on the row.
function sendToRegistrants(subject, body) {
  console.log(JSON.stringify(sendToRegistrants_(String(subject), String(body), '')))
}

function sendToRegistrants_(subject, body, column) {
  const tab = tab_(spreadsheet_(), RSVP_TAB, RSVP_COLUMNS)
  const last = tab.getLastRow()
  const result = { sent: 0, skipped: 0, failed: 0 }
  if (last < 2) return result
  const rows = tab.getRange(2, 1, last - 1, RSVP_COLUMNS.length).getValues()
  const col = column ? RSVP_COLUMNS.indexOf(column) : -1
  const seen = {}
  rows.forEach((r, i) => {
    const email = String(r[2] || '').trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen[email] || (col !== -1 && r[col])) {
      result.skipped++
      return
    }
    seen[email] = true
    const first = cleanName_(r[1]).split(' ')[0]
    try {
      MailApp.sendEmail(withSignature_({ to: email, subject, name: SENDER_NAME_, replyTo: CONTACT_EMAIL_, body: `${first ? `Hi ${first},` : 'Hi,'}\n\n${body}` }))
      if (col !== -1) tab.getRange(i + 2, col + 1).setValue(new Date())
      result.sent++
    } catch (err) {
      result.failed++
      recordIssue_('Session email', '', err)
    }
  })
  return result
}

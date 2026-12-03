// Training quizzes and credentials (Nov 2, 2026). Same Apps Script project as Code.gs, Founding.gs,
// Square.gs and Health.gs, owned by network@example.org.
//
// Two quizzes, one per handbook: Panelist Training (open to everyone) and Moderator Training
// (Supporters and organization staff). Each is a Google Form in quiz mode. Every question and every
// right answer is taken from the handbook it tests, so the handbook is the only study material.
//
// On a pass, onQuizSubmit:
//   1. builds a one-page PDF credential from the Google Slides template (the Certificate of
//      Acknowledgement layout from the document system: lattice, letterhead, divider, footer)
//   2. emails it to the address they typed, from the network mailbox
//   3. logs the pass in the "Training" tab and dates the matching Members row, if there is one
//   4. optionally tells Wix (see WIX_* below), so the onboarding email sequence stops
// A fail gets its score on screen from Google Forms and nothing else. People can take it again.
//
// What a credential says: an acknowledgement, in RJ's words (Nov 2), that the person completed the
// program and what the practice stands for. It does not say the person is a panelist or a moderator.
// Panel seats are earned through training and are always free; the moderator role takes training
// plus experience. No registry, no number.
//
// Script Properties:
//   TRAINING_PANELIST_FORM_ID, TRAINING_MODERATOR_FORM_ID, TRAINING_TEMPLATE_ID, TRAINING_FOLDER_ID
//     filled in by setupTraining
//   TRAINING_PASS_PERCENT   optional, default 80
//   TRAINING_LOGO_FILE_ID, TRAINING_MARK_FILE_ID
//     optional Drive file IDs of aan-logo-horizontal-color.png and aan-mark-color.png from the brand
//     kit. If blank, setupTraining looks for files with those names in Drive.
//   WIX_API_KEY, WIX_SITE_ID, WIX_TRAINING_LABEL_KEY (default custom.aan-training-completed-80oL6, the "AAN Training completed" label)
//     all three blank = Wix is not told. See wixLabel_ before setting them.
// Setup: run setupTraining once, approve permissions, then open the template and check the logo.

const TRAINING_TAB = 'Training'
const TRAINING_COLUMNS = ['Time', 'Quiz', 'Name', 'Email', 'Score', 'Out of', 'Passed', 'Credential sent', 'Members row']
const TRAINING_MEMBER_COLUMNS = ['Panelist training', 'Moderator training'] // added to Members; the date they passed

// The same ground, ink and amber as every network document (claude/document-system.md)
const DOC_GROUND = '#FAFAF8'
const DOC_INK = '#16221D'
const DOC_DEEP = '#0D281E'
const DOC_BASE = '#154031'
const DOC_AMBER = '#B26A00'
const SERIF = 'Source Serif 4'
const SANS = 'Source Sans 3'

// The closing line of every credential, after "{{NAME}} completed the Pathway to Relief {{PROGRAM}}".
// RJ, Nov 2: the practice teaches patience and respect, asking deeper questions while respecting the
// participant, and stands as a community process in the interest of economic mobility and of justice.
const CREDENTIAL_CLOSE =
  'a practice in patience, respect, and asking deeper questions while honoring the person who answers them, ' +
  'and stands with a community that recognizes real, lasting change through one consistent process, ' +
  'in the interest of economic mobility for justice-impacted people and in the interest of justice.'

// Questions are written from the handbooks. The first choice is the right one here; choices are
// shuffled when the form is built. "why" is shown after a wrong answer, in the handbook's words.
const QUIZZES = {
  panelist: {
    key: 'panelist',
    propKey: 'TRAINING_PANELIST_FORM_ID',
    memberColumn: 'Panelist training',
    title: 'Pathway to Relief: Panelist Training',
    program: 'Panelist Training',
    handbook: 'The Panelist Handbook',
    description:
      'Read The Panelist Handbook first, then answer these twelve questions. Every answer is in the handbook. ' +
      'Pass mark: 80 percent. Your score shows as soon as you submit. If you pass, your credential comes by email ' +
      'from network@example.org within a few minutes. If not, read the handbook again and take the quiz again.\n\n' +
      'Panel seats are earned through training and are always free. Membership does not buy a seat.',
    questions: [
      {
        q: 'What is your job on the panel?',
        a: ['To come to know one thing about this person that you did not know when you sat down, specific enough to write down and stand behind.', 'To decide whether the participant has changed enough.', 'To check that the participant’s answers match the record.', 'To forgive the participant on behalf of the community.'],
        why: 'You are not here to judge them, forgive them, or decide whether they have changed enough. You are here to learn, and then to say honestly what you learned.',
      },
      {
        q: 'What does a panelist need before sitting on a panel?',
        a: ['No special training or credentials: an honest perspective, an hour of real attention, and the willingness to ask a question and then listen to the whole answer.', 'A credential in social work, counseling or law.', 'Prior experience with the participant.', 'The moderator’s approval of their questions.'],
        why: 'You do not need any special training or credentials. What the panel needs from you is an honest perspective, an hour of real attention, and the willingness to ask a question and then listen to the whole answer.',
      },
      {
        q: 'You ask a question and the participant goes quiet. What do you do?',
        a: ['Let the silence run, and let the person fill it.', 'Ask a second question to help them along.', 'Rephrase the question right away.', 'Move on to the next question.'],
        why: 'Ask one question. Then stop talking. Silence is not an emergency. Let it run, and let the person fill it.',
      },
      {
        q: 'The participant gives you a name, a date, or a place. What does the handbook say to do?',
        a: ['Follow it. That is where the real answer lives.', 'Note it and go on to the next question on the list.', 'Ask how they feel about it.', 'Check it against what you already know about them.'],
        why: 'Follow the detail, not the emotion. If they give you a name, a date, or a place, follow it. That is where the real answer lives.',
      },
      {
        q: 'The participant declines a question. What does that tell you?',
        a: ['Nothing. Accept it and move on. A declined question is not evidence of anything.', 'That the answer would have hurt them.', 'That you should ask it again more gently.', 'That you should mention it in your statement at the end.'],
        why: 'If they decline a question, accept it and move on. A declined question is not evidence of anything.',
      },
      {
        q: 'The moderator says, “We’re going to move past that one.” What do you do?',
        a: ['Let it go. No explanation is owed to you, and none should be asked for.', 'Ask the moderator what the limit was.', 'Come back to the question later in the hour.', 'Ask the participant whether they would like to answer anyway.'],
        why: 'When the moderator steps in, let it go. No explanation is owed to you, and none should be asked for.',
      },
      {
        q: 'The participant says, “Everybody who knows me.” What follow-up does the handbook give?',
        a: ['Give me three names.', 'Why do you think that?', 'Can you provide references?', 'How does that make you feel?'],
        why: 'Listen for names. Three names are worth more than any adjective. If someone says “everybody,” ask who.',
      },
      {
        q: 'What is the test of a good question?',
        a: ['Could a stranger, reading only the answer, know something concrete they did not know before?', 'Does the answer show remorse?', 'Does the answer reveal an inconsistency?', 'Can it be answered in under a minute?'],
        why: 'The test of a good question: could a stranger, reading only the answer, know something concrete they did not know before?',
      },
      {
        q: 'What is the conversation about?',
        a: ['Who the participant is today, how they have grown, and where they are going. It is not a retrial of the offense.', 'The facts of the offense, in order.', 'Whether the sentence was fair.', 'What the participant’s family thinks of them now.'],
        why: 'Focus on growth. The conversation is about who the participant is today, how they have grown, and where they are going. It is not a retrial of the offense.',
      },
      {
        q: 'At the end, when you say what you now know, what do you include?',
        a: ['Only what you heard them say and what you saw, not what you concluded about them.', 'Whether you believe they have changed.', 'A summary of their offense and their remorse.', 'Your recommendation to the court.'],
        why: 'Say only what you heard them say and what you saw, not what you concluded about them. A statement that says what they did, when, and how you came to know it is worth a great deal.',
      },
      {
        q: 'What happens to the words you say at the end?',
        a: ['They are captured as you say them and written up as a statement in your own account, which you review and sign.', 'The moderator keeps them as private notes.', 'They become a score out of ten.', 'They go into a recommendation the moderator signs.'],
        why: 'Your words are captured exactly as you say them and written up as a statement in your own account, which you then review and sign. It is yours, and it is true, or it is nothing.',
      },
      {
        q: 'How many foundation questions should you aim to ask from each section?',
        a: ['Three to five.', 'All of them, in order.', 'One.', 'As many as the hour allows.'],
        why: 'Pick your three to five foundation questions before the panel starts. Use the reflection questions only when an answer opens a door worth walking through. You do not have to get through the list.',
      },
    ],
  },
  moderator: {
    key: 'moderator',
    propKey: 'TRAINING_MODERATOR_FORM_ID',
    memberColumn: 'Moderator training',
    title: 'Pathway to Relief: Moderator Training',
    program: 'Moderator Training',
    handbook: 'The Moderator Handbook',
    description:
      'Read The Moderator Handbook first, then answer these twelve questions. Every answer is in the handbook. ' +
      'Pass mark: 80 percent. Your score shows as soon as you submit. If you pass, your credential comes by email ' +
      'from network@example.org within a few minutes. If not, read the handbook again and take the quiz again.\n\n' +
      'The moderator role takes this training plus real experience from social services, community health, or trauma-informed work. ' +
      'This credential records the training.',
    questions: [
      {
        q: 'What three things do you look after in the room, in order?',
        a: ['The participant’s safety, the participant’s privacy, and the panel’s focus.', 'The panel’s focus, fairness to the panelists, and the schedule.', 'The participant’s privacy, the accuracy of the record, and the pace.', 'The questions, the record, and the time.'],
        why: 'You look after three things, in this order: the participant’s safety, the participant’s privacy, and the panel’s focus.',
      },
      {
        q: 'When those three pull against each other, which wins?',
        a: ['Safety, every time.', 'Focus, so the panel finishes.', 'Privacy, so nothing is disclosed.', 'Whichever the panelists ask for.'],
        why: 'When they pull against each other, safety wins, every time.',
      },
      {
        q: 'What do you add to the record?',
        a: ['Nothing. The record is what the panelists write after they have come to know the participant.', 'A summary of the prep sessions.', 'Your own assessment of the participant.', 'A signature confirming the record is accurate.'],
        why: 'You do not add anything to the record. The record is what the panelists write after they have come to know the participant.',
      },
      {
        q: 'When must you have gone through the off-limits list with the participant?',
        a: ['Before the room opens. No check-in, no room, and no schedule changes that.', 'In the first ten minutes of the session.', 'Only if the participant asks for it.', 'After the first question, once you see how it goes.'],
        why: 'No check-in, no room. If you have not gone through the off-limits list with the participant, you are not ready to start, and no schedule changes that.',
      },
      {
        q: 'Who in the room knows what is on the off-limits list?',
        a: ['Only you.', 'Everyone, so nobody asks about it.', 'You and the panelists.', 'You and the participant’s coach.'],
        why: 'Write the list down and keep it in front of you. You will be the only person in the room who knows what is on it, and that is the point.',
      },
      {
        q: 'A question starts heading toward something private. When do you stop it?',
        a: ['Before it lands, not after.', 'After the participant answers, so the room is not interrupted.', 'Only if the participant objects.', 'At the next break.'],
        why: 'When a question starts heading toward something private, you stop it before it lands, not after. The participant should never have to defend a limit in front of a room, because you did it for them first.',
      },
      {
        q: 'After you say “We’re going to move past that one. Next question,” what do you add?',
        a: ['Nothing. No explanation, no apology, no discussion.', 'A short reason, so the panelist understands.', 'An apology to the panelist.', 'A replacement question of your own.'],
        why: 'No explanation, no apology, no discussion. You do not tell the room what the limit was. You just hold it.',
      },
      {
        q: 'A question drifts into opinion or judgment. Which line brings it back to the facts?',
        a: ['“Let me put a finer point on that. Can you give us the date?”', '“That question is not allowed.”', '“Let’s take a minute.”', '“Next panelist, please.”'],
        why: 'When questions drift into opinions, judgments or feelings, steer them back, gently, without embarrassing the person asking: “Let me put a finer point on that. Can you give us the date?”',
      },
      {
        q: 'You see the participant’s voice getting tight, or a long pause that is bracing, not thinking. What do you do?',
        a: ['Act. Do not wait to be sure. “Let’s take a minute.”', 'Wait until you are sure, then act.', 'Ask the participant in front of the room whether they are okay.', 'Signal the panelist to move faster.'],
        why: 'Watch the participant, not the panel. When you see it, act. Do not wait to be sure. You can pause the room, slow it down, help the participant settle, or end the session.',
      },
      {
        q: 'The participant says “pass” or “stop.” What do you do?',
        a: ['Honor it right away and completely. Do not ask why.', 'Ask why, so the panel understands.', 'Encourage them to keep going.', 'Give the room a moment to persuade them.'],
        why: 'When they say pass, or stop, you honor it right away and completely. Do not ask why. Do not encourage them to keep going. This is not a feature of the panel. It is the floor it stands on.',
      },
      {
        q: 'Which of these may you do?',
        a: ['Pause the room without anyone’s permission.', 'Ask the panel’s questions.', 'Sign something that goes into the record.', 'Coach the participant’s answers during the panel.'],
        why: 'You can pause the room, slow it down, help the participant settle, or end the session. You never ask the panel’s questions, never sign anything that goes into the record, and never coach the participant’s answers during the panel.',
      },
      {
        q: 'Why can the panelists be untrained?',
        a: ['Because the training lives in you. The room stays safe because you are holding it.', 'Because the questions are scripted.', 'Because the participant has prepared.', 'Because the record is reviewed later.'],
        why: 'Because the training lives in you, the panelists do not have to be trained. Anyone can sit on a panel. The room stays safe because you are holding it.',
      },
    ],
  },
}

// ---------- Setup ----------

// Run once (safe to run again). Builds the two quiz forms, their triggers, the credential template,
// the working folder, the Training tab, and the two Members columns. Prints the links.
function setupTraining() {
  const ss = spreadsheet_()
  trainingTab_(ss)
  ensureColumns_(membersSheet_(ss), COLUMNS.concat(TRAINING_MEMBER_COLUMNS))

  let folderId = setting_('TRAINING_FOLDER_ID', false)
  if (!folderId) {
    folderId = DriveApp.createFolder('Training credentials (working copies)').getId()
    props_().setProperty('TRAINING_FOLDER_ID', folderId)
  }

  const lines = []
  Object.keys(QUIZZES).forEach((key) => {
    const form = quizForm_(QUIZZES[key])
    lines.push(`${QUIZZES[key].title}\n  take it: ${form.getPublishedUrl()}\n  edit it: ${form.getEditUrl()}`)
  })
  installQuizTriggers_()

  const templateId = credentialTemplate_(folderId)
  lines.push(`Credential template (check the logo, then leave the {{NAME}}, {{PROGRAM}}, {{CLOSE}} and {{DATE}} text alone):\n  https://docs.google.com/presentation/d/${templateId}/edit`)
  lines.push('Preview a credential without sending one: run previewCredential.')
  console.log(lines.join('\n\n'))
}

function trainingTab_(ss) {
  let tab = ss.getSheetByName(TRAINING_TAB)
  if (!tab) {
    tab = ss.insertSheet(TRAINING_TAB)
    tab.getRange(1, 1, 1, TRAINING_COLUMNS.length).setValues([TRAINING_COLUMNS]).setFontWeight('bold')
    tab.setFrozenRows(1)
  }
  return tab
}

// Creates a quiz form, or refreshes the settings of the saved one. Questions are written only when
// the form is new, so edits made in the Forms editor are never overwritten.
function quizForm_(quiz) {
  const formId = setting_(quiz.propKey, false)
  let form = null
  if (formId) {
    try {
      form = FormApp.openById(formId)
    } catch (err) {
      console.warn(`${quiz.title}: the saved form could not be opened (${err}). Making a new one.`)
    }
  }
  if (!form) {
    form = FormApp.create(quiz.title)
    props_().setProperty(quiz.propKey, form.getId())
    form.setIsQuiz(true)
    form.addTextItem().setTitle('Name').setHelpText('As it should appear on your credential.').setRequired(true)
    form
      .addTextItem()
      .setTitle('Email')
      .setHelpText('Where your credential is sent. Use the address you joined the network with.')
      .setRequired(true)
      .setValidation(FormApp.createTextValidation().requireTextIsEmail().build())
    quiz.questions.forEach((item, i) => {
      const mc = form.addMultipleChoiceItem().setTitle(`${i + 1}. ${item.q}`).setRequired(true).setPoints(1)
      const choices = shuffle_(item.a.map((text, j) => mc.createChoice(text, j === 0)))
      mc.setChoices(choices)
      mc.setFeedbackForIncorrect(FormApp.createFeedback().setText(`From the handbook: ${item.why}`).build())
    })
  }
  form.setTitle(quiz.title)
  form.setDescription(quiz.description)
  form.setCollectEmail(false)
  form.setLimitOneResponsePerUser(false)
  form.setShowLinkToRespondAgain(true)
  form.setConfirmationMessage('Thanks. If you passed, your credential is on its way by email. If not, read the handbook again and come back; there is no limit on tries.')
  try {
    form.setRequireLogin(false)
  } catch (err) {
    console.warn(`${quiz.title}: turn off "Restrict to users in your organization" in the form settings.`)
  }
  publishForm_(form, quiz.title)
  return form
}

function shuffle_(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const t = list[i]
    list[i] = list[j]
    list[j] = t
  }
  return list
}

// One trigger per quiz form. Safe to run again.
function installQuizTriggers_() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'onQuizSubmit')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  Object.keys(QUIZZES).forEach((key) => {
    const formId = setting_(QUIZZES[key].propKey, false)
    if (formId) ScriptApp.newTrigger('onQuizSubmit').forForm(formId).onFormSubmit().create()
  })
}

// ---------- On submit ----------

// Installable trigger on each quiz form. e.source is the form, e.response the submission.
function onQuizSubmit(e) {
  const form = e && e.source
  const response = e && e.response
  if (!form || !response) return
  const quiz = quizForForm_(form.getId())
  if (!quiz) {
    console.warn(`Quiz submission from an unknown form (${form.getId()}).`)
    return
  }

  let name = ''
  let email = ''
  response.getItemResponses().forEach((ir) => {
    const title = ir.getItem().getTitle()
    if (title === 'Name') name = cleanName_(ir.getResponse())
    if (title === 'Email') email = String(ir.getResponse() || '').trim().toLowerCase()
  })
  let score = 0
  response.getGradableItemResponses().forEach((ir) => (score += Number(ir.getScore()) || 0))
  let outOf = 0
  form.getItems(FormApp.ItemType.MULTIPLE_CHOICE).forEach((item) => (outOf += Number(item.asMultipleChoiceItem().getPoints()) || 0))
  const passPercent = Number(setting_('TRAINING_PASS_PERCENT', false)) || 80
  const passed = outOf > 0 && (score / outOf) * 100 >= passPercent

  const ss = spreadsheet_()
  const log = trainingTab_(ss)
  const memberRow = memberRowByEmail_(ss, email)
  const logRow = log.appendRow([new Date(), quiz.program, name, plain_(email), score, outOf, passed ? 'Yes' : 'No', '', memberRow || '']) && log.getLastRow()
  if (!passed) return

  // One credential per person per quiz. A second pass is logged, not re-sent.
  if (alreadyCredentialed_(log, quiz.program, email, logRow)) {
    log.getRange(logRow, TRAINING_COLUMNS.indexOf('Credential sent') + 1).setValue('Already sent')
    return
  }

  try {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('no valid email on the submission')
    const when = new Date()
    const pdf = buildCredentialPdf_(name || 'Network member', quiz, when)
    MailApp.sendEmail(withSignature_({ // Code.gs: adds RJ's signature card
      to: email,
      subject: `Your ${quiz.program.toLowerCase()} acknowledgment`,
      name: 'Advocacy and Access Network',
      replyTo: CONTACT_EMAIL_,
      body: [
        name ? `Hi ${name.split(' ')[0]},` : 'Hi,',
        '',
        `You passed the ${quiz.program.toLowerCase()} quiz on ${Utilities.formatDate(when, 'America/Los_Angeles', 'MMMM d, yyyy')}. Your acknowledgment is attached as a PDF.`,
        '',
        `It acknowledges that you completed ${quiz.program} for the Pathway to Relief program. Questions? Reply to this email.`,
      ].join('\n'),
      attachments: [pdf],
    }))
    log.getRange(logRow, TRAINING_COLUMNS.indexOf('Credential sent') + 1).setValue(when)
    if (memberRow) {
      const sheet = membersSheet_(ss)
      const map = headerMap_(sheet)
      if (quiz.memberColumn in map) sheet.getRange(memberRow, map[quiz.memberColumn] + 1).setValue(when)
    }
  } catch (err) {
    console.error(`${quiz.program} credential failed: ${err}`)
    recordIssue_('Training credential', memberRow || '', err) // Health.gs
    return
  }

  try {
    wixLabel_(email)
  } catch (err) {
    console.error(`Wix label failed: ${err}`)
    recordIssue_('Wix training label', memberRow || '', err)
  }
}

function quizForForm_(formId) {
  const key = Object.keys(QUIZZES).find((k) => setting_(QUIZZES[k].propKey, false) === formId)
  return key ? QUIZZES[key] : null
}

// The newest Members row with this email, or null
function memberRowByEmail_(ss, email) {
  if (!email) return null
  const sheet = membersSheet_(ss)
  const map = headerMap_(sheet)
  const last = sheet.getLastRow()
  if (last < 2) return null
  const emails = sheet.getRange(2, map['Email'] + 1, last - 1, 1).getValues()
  for (let i = emails.length - 1; i >= 0; i--) {
    if (String(emails[i][0] || '').trim().toLowerCase() === email) return i + 2
  }
  return null
}

function alreadyCredentialed_(log, program, email, exceptRow) {
  const last = log.getLastRow()
  if (last < 2) return false
  const rows = log.getRange(2, 1, last - 1, TRAINING_COLUMNS.length).getValues()
  return rows.some((r, i) => i + 2 !== exceptRow && r[1] === program && String(r[3]).replace(/^'/, '').toLowerCase() === email && r[7] instanceof Date)
}

// ---------- Credential (Google Slides template, exported to PDF) ----------

// One slide, US Letter landscape, laid out like the Founding Partner Certificate of Acknowledgement.
// Built only when there is no saved template, so edits made in Slides are kept.
function credentialTemplate_(folderId) {
  let id = setting_('TRAINING_TEMPLATE_ID', false)
  if (id) {
    try {
      SlidesApp.openById(id)
      return id
    } catch (err) {
      console.warn(`The saved credential template could not be opened (${err}). Making a new one.`)
    }
  }
  // The Slides API ignores everything but the title on create, so the new file is 16:9. The page is
  // set to US Letter landscape by hand once (File > Page setup > Custom, 11 x 8.5 in), then drawn.
  const created = Slides.Presentations.create({ title: 'Training credential (template)' })
  id = created.presentationId
  props_().setProperty('TRAINING_TEMPLATE_ID', id)
  DriveApp.getFileById(id).moveTo(DriveApp.getFolderById(folderId))
  console.warn(`New template https://docs.google.com/presentation/d/${id}/edit : set File > Page setup > Custom, 11 x 8.5 inches, then run redrawCredential.`)
  return id
}

const PAGE_W = 792 // US Letter landscape, points
const PAGE_H = 612

// The document-system page shared by the training credential and the Founding Member acknowledgment
// (Nov 3 2026): ground, 7 percent mark underlay, lattice, corner brackets, short rule and logo, footer.
// Clears the slide first. Returns the slide and two drawing helpers in points (72 per inch), from the
// certificate CSS in src/founding-docs-figma.js.
function docFrame_(presentationId) {
  const pres = SlidesApp.openById(presentationId)
  const pw = Math.round(pres.getPageWidth())
  const ph = Math.round(pres.getPageHeight())
  if (pw !== PAGE_W || ph !== PAGE_H) {
    throw new Error(`The template page is ${pw} x ${ph} pt, not ${PAGE_W} x ${PAGE_H}. Open it, File > Page setup > Custom, 11 x 8.5 inches, Apply, then run redrawCredential.`)
  }
  const slide = pres.getSlides()[0]
  slide.getPageElements().forEach((el) => el.remove())
  slide.getBackground().setSolidFill(DOC_GROUND)

  const amberLine = (x1, y1, x2, y2, weight, alpha) => {
    const line = slide.insertLine(SlidesApp.LineCategory.STRAIGHT, x1, y1, x2, y2)
    line.setWeight(weight)
    line.getLineFill().setSolidFill(DOC_AMBER, alpha)
    return line
  }
  // Text boxes carry a 7.2pt inset on every side; positions below take that off.
  const text = (str, left, top, width, height, size, family, color, opts) => {
    const box = slide.insertTextBox(str, left - 7.2, top - 7.2, width + 14.4, height + 14.4)
    const style = box.getText().getTextStyle()
    style.setFontFamily(family).setFontSize(size).setForegroundColor(color)
    if (opts && opts.bold) style.setBold(true)
    if (opts && opts.lineSpacing) box.getText().getParagraphStyle().setLineSpacing(opts.lineSpacing)
    return box
  }

  // Underlay: the mark alone, amber, 7 percent, off the right edge. The Slides API cannot change an
  // image's transparency, so a ground-colored rectangle at 93 percent sits over the mark instead.
  const mark = brandFile_('TRAINING_MARK_FILE_ID', 'aan-mark-color.png')
  if (mark) {
    const img = slide.insertImage(mark.getBlob())
    const h = 374.4
    const w = (h * img.getWidth()) / img.getHeight()
    const left = 792 + 25.2 - w
    img.setHeight(h).setWidth(w).setTop(126).setLeft(left)
    const veil = slide.insertShape(SlidesApp.ShapeType.RECTANGLE, left, 126, w, h)
    veil.getFill().setSolidFill(DOC_GROUND, 0.93)
    veil.getBorder().setTransparent()
    veil.sendToBack()
    img.sendToBack()
  }

  // Lattice column: diamond hairlines, 0.3 in wide, from 0.55 in to 7.95 in
  const lx = 18.7
  const lw = 21.6
  const ly = 39.6
  const lh = 532.8
  const cell = 22.5
  for (let y = ly; y < ly + lh - 1; y += cell) {
    const y2 = Math.min(y + cell, ly + lh)
    amberLine(lx, y, lx + lw, y2, 0.55, 0.55)
    amberLine(lx + lw, y, lx, y2, 0.55, 0.55)
  }
  amberLine(lx, ly, lx + lw, ly, 0.55, 0.55)
  amberLine(lx, ly + lh, lx + lw, ly + lh, 0.55, 0.55)
  amberLine(lx, ly, lx, ly + lh, 0.55, 0.55)
  amberLine(lx + lw, ly, lx + lw, ly + lh, 0.55, 0.55)

  // Corner brackets, top right and bottom right
  const bx = 792 - 39.6
  const bs = 23
  amberLine(bx - bs, 54, bx, 54, 1.1, 1)
  amberLine(bx, 54, bx, 54 + bs, 1.1, 1)
  amberLine(bx - bs, 612 - 54, bx, 612 - 54, 1.1, 1)
  amberLine(bx, 612 - 54 - bs, bx, 612 - 54, 1.1, 1)

  // Short rule and letterhead
  amberLine(75.6, 64.8, 75.6 + 21.6, 64.8, 1.1, 1)
  const logo = brandFile_('TRAINING_LOGO_FILE_ID', 'aan-logo-horizontal-color.png')
  if (logo) {
    const img = slide.insertImage(logo.getBlob())
    const h = 43.2
    // Read the native ratio before resizing: setHeight changes what getHeight returns.
    const w = (h * img.getWidth()) / img.getHeight()
    img.setHeight(h).setWidth(w).setLeft(75.6).setTop(77.8)
  } else {
    console.warn('Logo not found. Upload aan-logo-horizontal-color.png from the brand kit to Drive and run setupTraining again, or insert it at 1.05 in from the left, 1.08 in from the top, 0.6 in tall.')
  }

  // Footer: pill, hairline running right, three short bars
  const fy = 543.6
  text('Advocacy · Recognition · Access', 75.6, fy - 5, 150, 12, 7.5, SANS, DOC_INK)
  amberLine(75.6 + 128, fy, 741.6 - 16, fy, 0.75, 0.7)
  ;[0, 3.2, 6.4].forEach((dx) => amberLine(741.6 - 8 + dx, fy - 4, 741.6 - 8 + dx, fy + 4, 0.9, 1))

  return { pres, slide, text, amberLine }
}

function drawCredential_(presentationId) {
  const { slide, text, amberLine } = docFrame_(presentationId)
  // Left column: the title, large and centered on the divider, and the date at its foot
  const dx = 291.6 // divider at 4.05 in
  const dTop = 212.4
  const dLen = 255.6
  text('Acknowledgement\nof Completion', 75.6, dTop + dLen / 2 - 30, dx - 75.6 - 12, 60, 21, SERIF, DOC_DEEP, { lineSpacing: 115 })
  text('{{DATE}}', 75.6, dTop + dLen - 10, 180, 14, 7.5, SANS, DOC_INK)

  // Divider with its dot
  const dot = slide.insertShape(SlidesApp.ShapeType.ELLIPSE, dx - 4.3, dTop - 5, 6.5, 6.5)
  dot.getFill().setSolidFill(DOC_AMBER)
  dot.getBorder().setTransparent()
  amberLine(dx, dTop, dx, dTop + dLen, 0.75, 0.8)

  // Right column
  const rx = dx + 25.2
  const rw = 720 - rx
  text('This acknowledges that', rx, 212.4, 300, 16, 10.5, SERIF, DOC_INK)
  text('{{NAME}}', rx, 237.6, rw, 56, 42, SERIF, DOC_DEEP)
  amberLine(rx, 295.2, rx + rw, 295.2, 0.75, 0.8)
  text('completed the Pathway to Relief', rx, 308.2, 400, 16, 10.5, SERIF, DOC_INK)
  text('{{PROGRAM}}', rx, 328.3, rw, 40, 28, SERIF, DOC_DEEP)
  text('{{CLOSE}}', rx, 373, rw, 64, 10.5, SERIF, DOC_INK, { lineSpacing: 145 })
  // Signature line (Nov 3 2026: moved down to make room for RJ's signature above it)
  const sy = 482
  const sigFile = brandFile_('SIGNATURE_FILE_ID', 'rj-signature.png')
  if (sigFile) {
    const img = slide.insertImage(sigFile.getBlob())
    const h = 40
    const w = (h * img.getWidth()) / img.getHeight() // native ratio, read before resizing
    img.setHeight(h).setWidth(w).setLeft(rx + 4).setTop(sy - h + 6) // sits on the line, as a pen would
  } else {
    console.warn('Signature not found. Upload rj-signature.png to Drive and run redrawCredential.')
  }
  const sig = slide.insertLine(SlidesApp.LineCategory.STRAIGHT, rx, sy, rx + 151.2, sy)
  sig.setWeight(0.75)
  sig.getLineFill().setSolidFill(DOC_INK, 0.6)
  text('Richard Jones, Founder', rx, sy + 6, 200, 14, 7.5, SANS, DOC_INK)

}

// A brand-kit PNG from Drive: by Script Property, or the newest file with that name
function brandFile_(propKey, fileName) {
  const id = setting_(propKey, false)
  if (id) {
    try {
      return DriveApp.getFileById(id)
    } catch (err) {
      console.warn(`${propKey} does not open (${err}). Looking for ${fileName} by name.`)
    }
  }
  const files = DriveApp.getFilesByName(fileName)
  let best = null
  while (files.hasNext()) {
    const f = files.next()
    if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f
  }
  if (best) props_().setProperty(propKey, best.getId())
  return best
}

function buildCredentialPdf_(name, quiz, when) {
  const folder = DriveApp.getFolderById(setting_('TRAINING_FOLDER_ID', true))
  const template = DriveApp.getFileById(setting_('TRAINING_TEMPLATE_ID', true))
  const copy = template.makeCopy(`Working copy ${quiz.program}`, folder)
  try {
    const pres = SlidesApp.openById(copy.getId())
    const clean = cleanName_(name) || 'Network member'
    pres.replaceAllText('{{NAME}}', clean)
    pres.replaceAllText('{{PROGRAM}}', quiz.program)
    pres.replaceAllText('{{CLOSE}}', CREDENTIAL_CLOSE)
    pres.replaceAllText('{{DATE}}', Utilities.formatDate(when, 'America/Los_Angeles', 'MMMM d, yyyy'))
    // The name is the largest thing on the page and stays on one line: 42 pt, smaller for long names
    // Fit one line in the 403pt name box: Source Serif runs about 0.6 em per character at this weight.
    const size = Math.max(22, Math.min(42, Math.floor(403 / (0.6 * clean.length))))
    if (size < 42) {
      pres.getSlides()[0].getShapes().forEach((shape) => {
        if (shape.getText && shape.getText().asString().trim() === clean) shape.getText().getTextStyle().setFontSize(size)
      })
    }
    pres.saveAndClose()
    return DriveApp.getFileById(copy.getId()).getAs(MimeType.PDF).setName(`${quiz.program} acknowledgement.pdf`)
  } finally {
    copy.setTrashed(true)
  }
}

// Saves a sample credential to the working folder, so the layout can be checked without a quiz.
// Redraws the saved template from the code (clears the slide first). Use after a code change to the
// layout; manual edits to the template are lost, so re-check the logo afterward.
function redrawCredential() {
  const id = setting_('TRAINING_TEMPLATE_ID', true)
  drawCredential_(id)
  console.log(`Template redrawn: https://docs.google.com/presentation/d/${id}/edit`)
}

function previewCredential() {
  const pdf = buildCredentialPdf_('Firstname Lastname', QUIZZES.panelist, new Date())
  const file = DriveApp.getFolderById(setting_('TRAINING_FOLDER_ID', true)).createFile(pdf.setName('Credential preview.pdf'))
  console.log(`Preview: ${file.getUrl()}`)
}

// ---------- Wix (optional) ----------

// Tells Wix the person finished training, so the onboarding email sequence stops for them.
// Does nothing unless WIX_API_KEY and WIX_SITE_ID are set. Both calls were checked against the Wix
// Contacts v4 schema on Nov 3 2026 (Query Contacts filters on primaryInfo.email; Label Contact).
function wixLabel_(email) {
  const key = setting_('WIX_API_KEY', false)
  const site = setting_('WIX_SITE_ID', false)
  if (!key || !site || !email) return
  const labelKey = setting_('WIX_TRAINING_LABEL_KEY', false) || 'custom.aan-training-completed-80oL6' // "AAN Training completed", created Nov 3 2026
  const headers = { Authorization: key, 'wix-site-id': site, 'Content-Type': 'application/json' }
  const found = UrlFetchApp.fetch('https://www.wixapis.com/contacts/v4/contacts/query', {
    method: 'post',
    headers,
    muteHttpExceptions: true,
    payload: JSON.stringify({ query: { filter: { 'primaryInfo.email': { $eq: String(email).trim().toLowerCase() } }, paging: { limit: 1 } } }),
  })
  if (found.getResponseCode() !== 200) throw new Error(`Wix contact query ${found.getResponseCode()}`)
  const contacts = JSON.parse(found.getContentText()).contacts || []
  if (!contacts.length) {
    console.log('Wix: no contact with that email, so no label.')
    return
  }
  const res = UrlFetchApp.fetch(`https://www.wixapis.com/contacts/v4/contacts/${encodeURIComponent(contacts[0].id)}/labels`, {
    method: 'post',
    headers,
    muteHttpExceptions: true,
    payload: JSON.stringify({ labelKeys: [labelKey] }),
  })
  if (res.getResponseCode() !== 200) throw new Error(`Wix label ${res.getResponseCode()}`)
}

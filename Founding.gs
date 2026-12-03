// Founding Member acknowledgments (Oct 15, 2026).
//
// Every founding member gets one PDF acknowledgment by email, numbered FM-0001 and up.
// - FM numbering only. AAN numbering belongs to the Community Recognition Panel and is never used here.
// - Individual members: sent when they join (onMemberSubmit).
// - Supporters and Organizations: sent only when their payment is confirmed (Square.gs), never before.
// - If the Founding tab says "Cutoff reached" = Yes, nothing is numbered or sent, and no error is raised.
// - Exactly one per member: the row is claimed under a script lock before anything is sent.
//
// The PDF is built from a Google Doc template with {{NAME}}, {{TIER}}, {{DATE}}, {{FM_NUMBER}}:
// copy the template, fill it, export a PDF, email it as an attachment, then delete the working
// copy. Nothing is shared by Drive link. Generated documents never contain an email, phone, or token.
//
// Script Properties: FOUNDING_TEMPLATE_ID and FOUNDING_FOLDER_ID (created by setupFounding),
// FM_LAST (highest number issued, kept by the script so numbers are never reused),
// SIGNATURE_FILE_ID (optional: RJ's signature PNG; found by the name rj-signature.png if unset).
// FOUNDING_SLIDES_ID (made by setupFoundingSlides: the document-system template; when set, it is used).
//
// Signature (Nov 3 2026): upload rj-signature.png to this account's Drive, run addSignature, then
// previewAcknowledgment. The preview goes to the working folder only: no email, no FM number used.

const FOUNDING_TAB = 'Founding'
const FOUNDING_SETTINGS = [
  ['Cutoff reached', 'No'],
  ['Charter milestone', 100],
  ['Charter opened', 'No'],
  ['Charter doc URL', ''],
]
const FREE_TYPES = ['Individual', 'Community member']
const FREE_TIER_NAMES = { Individual: 'Individual', 'Community member': 'Individual' } // older Community member rows
const ACK_SENDING = 'Sending'

// The acknowledgment text, as RJ wrote it (Oct 15 2026). Nov 3 2026 (RJ): "Joined" capitalized and a
// fuller thank-you added; sizes and spacing tightened so the signature still fits on one page.
// `match` finds the line in a template built before a change, so updateAcknowledgmentText can fix it.
const TEMPLATE_LINES = [
  { text: 'Founding Member', size: 30, bold: true, space: 14, match: /^Founding Member$/ },
  { text: '{{NAME}}', size: 26, bold: true, space: 14, match: /^\{\{NAME\}\}$/ },
  { text: 'Joined the Advocacy and Access Network on {{DATE}} as a {{TIER}} member, before this work had proven itself to anyone.', size: 13, space: 10, match: /^joined the Advocacy/i },
  { text: 'Thank you for standing with us at the very beginning. By joining, you added your name to a community that recognizes real, lasting change in the people around it. Every founding member helps build the network that will carry that recognition to judges, licensing boards, and the people who make policy, so qualified people can get to work.', size: 13, space: 10, match: /^Thank you for standing/ },
  { text: 'Community has a role in recognizing change. You said so when it still needed saying.', size: 13, space: 16, match: /^Community has a role/ },
  { text: 'Richard Jones', size: 13, bold: true, space: 2, match: /^Richard Jones$/ },
  { text: 'Founder, Advocacy and Access Network', size: 12, space: 16, match: /^Founder, Advocacy/ },
  { text: '{{FM_NUMBER}}', size: 11, space: 0, match: /^\{\{FM_NUMBER\}\}$/ },
]

// ---------- Setup ----------

// Run once (safe to run again). Adds the Founding tab and the new Members columns, creates the
// template Doc and the working folder, and prints the template link so RJ can add his signature.
function setupFounding() {
  setupSheet()
  const ss = spreadsheet_()
  const tab = ss.getSheetByName(FOUNDING_TAB) || ss.insertSheet(FOUNDING_TAB)
  if (tab.getLastRow() < 2) {
    tab.getRange(1, 1, 1, 2).setValues([['Setting', 'Value']]).setFontWeight('bold')
    tab.getRange(2, 1, FOUNDING_SETTINGS.length, 2).setValues(FOUNDING_SETTINGS)
    tab.setFrozenRows(1)
  }

  let folderId = setting_('FOUNDING_FOLDER_ID', false)
  if (!folderId) {
    folderId = DriveApp.createFolder('Founding Member acknowledgments (working copies)').getId()
    props_().setProperty('FOUNDING_FOLDER_ID', folderId)
  }

  let templateId = setting_('FOUNDING_TEMPLATE_ID', false)
  let doc = null
  if (templateId) {
    try {
      doc = DocumentApp.openById(templateId)
    } catch (err) {
      console.warn(`The saved template could not be opened (${err}). Making a new one.`)
      templateId = ''
    }
  }
  if (!templateId) {
    doc = DocumentApp.create('Founding Member acknowledgment (template)')
    templateId = doc.getId()
    // Save and file it right away, so a failure while filling it never leaves an untracked copy
    props_().setProperty('FOUNDING_TEMPLATE_ID', templateId)
    DriveApp.getFileById(templateId).moveTo(DriveApp.getFolderById(folderId))
  }
  // Fill it only if it is not built yet, so a re-run never overwrites RJ's signature or edits
  if (doc.getBody().getText().indexOf('{{FM_NUMBER}}') === -1) buildTemplate_(doc.getBody())
  doc.saveAndClose()

  console.log(`Founding tab is ready.\nTemplate (add your signature above "Richard Jones"): https://docs.google.com/document/d/${templateId}/edit`)
  return templateId
}

// Writes RJ's acknowledgment text into an empty (or emptied) Doc body. Never assumes an element is
// there: a Docs body normally keeps one empty paragraph after clear(), and that paragraph is reused
// only if it is actually present. Paragraph.setText() returns nothing, so the paragraph is kept in
// its own variable rather than chained.
function buildTemplate_(body) {
  body.setPageWidth(792).setPageHeight(612) // US Letter, landscape
  body.setMarginTop(72).setMarginBottom(54).setMarginLeft(90).setMarginRight(90)
  body.clear()

  let first = null
  if (body.getNumChildren() > 0) {
    const child = body.getChild(0)
    if (child && child.getType() === DocumentApp.ElementType.PARAGRAPH) first = child.asParagraph()
  }

  TEMPLATE_LINES.forEach((line, i) => {
    let p
    if (i === 0 && first) {
      first.setText(line.text)
      p = first
    } else {
      p = body.appendParagraph(line.text)
    }
    if (!p) throw new Error(`Could not add template line ${i + 1}`)
    p.setAlignment(DocumentApp.HorizontalAlignment.CENTER)
    p.setSpacingAfter(line.space)
    const text = p.editAsText()
    if (text && line.text) text.setFontSize(line.size).setBold(Boolean(line.bold)).setFontFamily('Georgia')
  })
}

// ---------- Signature ----------

const SIGNATURE_FILE_NAME = 'rj-signature.png'
const SIGNATURE_WIDTH_PT = 150 // about 2.1 in; the height follows the image

// Brings the saved template's wording, sizes and spacing in line with TEMPLATE_LINES, in place.
// Changes only those lines: the signature, the page setup and any other edit are kept. A missing
// line (the Nov 3 thank-you) is inserted right after the line before it.
function updateAcknowledgmentText() {
  const doc = DocumentApp.openById(setting_('FOUNDING_TEMPLATE_ID', true))
  updateAcknowledgmentText_(doc.getBody())
  doc.saveAndClose()
  console.log(`Template wording updated: https://docs.google.com/document/d/${doc.getId()}/edit`)
}

function updateAcknowledgmentText_(body) {
  let previous = null
  TEMPLATE_LINES.forEach((line) => {
    let p = findParagraphMatching_(body, line.match)
    if (!p) {
      if (!previous) throw new Error(`The template has no "${line.text.slice(0, 30)}" line to start from. Check the template.`)
      p = body.insertParagraph(body.getChildIndex(previous) + 1, line.text)
    } else if (p.getText().trim() !== line.text) {
      p.setText(line.text)
    }
    p.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setSpacingBefore(0).setSpacingAfter(line.space)
    p.editAsText().setFontFamily('Georgia').setFontSize(line.size).setBold(Boolean(line.bold))
    previous = p
  })
}

function findParagraphMatching_(body, re) {
  const n = body.getNumChildren()
  for (let i = 0; i < n; i++) {
    const c = body.getChild(i)
    if (c.getType() === DocumentApp.ElementType.PARAGRAPH && re.test(c.asParagraph().getText().trim())) return c.asParagraph()
  }
  return null
}

// Updates the wording (above), then puts RJ's signature on its own centered line above "Richard
// Jones". Safe to run again: an existing signature line is replaced, never doubled.
function addSignature() {
  const file = brandFile_('SIGNATURE_FILE_ID', SIGNATURE_FILE_NAME) // Training.gs
  if (!file) throw new Error(`Upload ${SIGNATURE_FILE_NAME} to this account's Drive first (or set Script Property SIGNATURE_FILE_ID).`)
  const doc = DocumentApp.openById(setting_('FOUNDING_TEMPLATE_ID', true))
  const body = doc.getBody()
  updateAcknowledgmentText_(body)
  const nameLine = findParagraph_(body, 'Richard Jones')
  if (!nameLine) throw new Error('The template has no "Richard Jones" line. Run setupFounding, or check the template.')

  // An earlier signature line sits right above the name: a paragraph holding only an image
  const index = body.getChildIndex(nameLine)
  const prev = index > 0 ? body.getChild(index - 1) : null
  if (prev && prev.getType() === DocumentApp.ElementType.PARAGRAPH && isImageOnly_(prev.asParagraph())) body.removeChild(prev)

  const line = body.insertParagraph(body.getChildIndex(nameLine), '')
  line.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setSpacingBefore(0).setSpacingAfter(0)
  const img = line.appendInlineImage(file.getBlob())
  const w = img.getWidth()
  const h = img.getHeight()
  img.setWidth(SIGNATURE_WIDTH_PT).setHeight(Math.round((SIGNATURE_WIDTH_PT * h) / w))
  doc.saveAndClose()
  console.log(`Signature added above "Richard Jones". Check it: https://docs.google.com/document/d/${doc.getId()}/edit\nThen run previewAcknowledgment.`)
}

function findParagraph_(body, text) {
  const n = body.getNumChildren()
  for (let i = 0; i < n; i++) {
    const c = body.getChild(i)
    if (c.getType() === DocumentApp.ElementType.PARAGRAPH && c.asParagraph().getText().trim() === text) return c.asParagraph()
  }
  return null
}

function isImageOnly_(p) {
  if (p.getText().trim()) return false
  for (let i = 0; i < p.getNumChildren(); i++) {
    if (p.getChild(i).getType() === DocumentApp.ElementType.INLINE_IMAGE) return true
  }
  return false
}

// ---------- On the document system (Nov 3 2026) ----------
// RJ chose the full document system: the acknowledgment is drawn in Google Slides on the same page as
// the training credential (docFrame_ in Training.gs: lattice, letterhead, 7 percent mark underlay,
// corner brackets, footer), with RJ's wording from TEMPLATE_LINES and his signature. Once
// setupFoundingSlides has run, every acknowledgment uses it; the Docs template above stays only as a
// fallback. Design reference: brandkit/src/founding-member.js.

function setupFoundingSlides() {
  let id = setting_('FOUNDING_SLIDES_ID', false)
  if (id) {
    try {
      SlidesApp.openById(id)
    } catch (err) {
      console.warn(`The saved acknowledgment template could not be opened (${err}). Making a new one.`)
      id = ''
    }
  }
  if (!id) {
    // Copy the credential template: it is already US Letter landscape, which a new Slides file is not
    const source = setting_('TRAINING_TEMPLATE_ID', false)
    if (!source) throw new Error('Run setupTraining first: the acknowledgment copies the credential\'s letter-size page.')
    const folder = DriveApp.getFolderById(setting_('FOUNDING_FOLDER_ID', true))
    id = DriveApp.getFileById(source).makeCopy('Founding Member acknowledgment (template, document system)', folder).getId()
    props_().setProperty('FOUNDING_SLIDES_ID', id)
  }
  drawFoundingMember_(id)
  console.log(`Acknowledgment template drawn: https://docs.google.com/presentation/d/${id}/edit\nLeave the {{NAME}}, {{DATE}}, {{TIER}} and {{FM_NUMBER}} text alone. Then run previewAcknowledgment.`)
}

function drawFoundingMember_(presentationId) {
  const { pres, slide, text, amberLine } = docFrame_(presentationId) // Training.gs

  // Left column: the title centered on the divider, the FM number and date at its foot
  const dx = 291.6 // divider at 4.05 in, as on the credential
  const dTop = 212.4
  const dLen = 255.6
  const title = text('Founding\nMember', 75.6, dTop + dLen / 2 - 30, dx - 75.6 - 24, 60, 21, SERIF, DOC_DEEP, { lineSpacing: 115 })
  title.getText().getParagraphStyle().setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER)
  text('{{FM_NUMBER}}', 75.6, 435.6, 120, 12, 8, SANS, DOC_AMBER, { bold: true })
  text('{{DATE}}', 75.6, 452.2, 180, 12, 7.5, SANS, DOC_INK)

  const dot = slide.insertShape(SlidesApp.ShapeType.ELLIPSE, dx - 4.3, dTop - 5, 6.5, 6.5)
  dot.getFill().setSolidFill(DOC_AMBER)
  dot.getBorder().setTransparent()
  amberLine(dx, dTop, dx, dTop + dLen, 0.75, 0.8)

  // Right column: RJ's three paragraphs (TEMPLATE_LINES), then the signature
  const rx = dx + 25.2
  const rw = 720 - rx
  text('This acknowledges that', rx, 212.4, 300, 16, 10.5, SERIF, DOC_INK)
  text('{{NAME}}', rx, 237.6, rw, 56, 42, SERIF, DOC_DEEP)
  amberLine(rx, 295.2, rx + rw, 295.2, 0.75, 0.8)
  const copy = text(TEMPLATE_LINES.slice(2, 5).map((l) => l.text).join('\n'), rx, 305, rw, 150, 10.5, SERIF, DOC_INK, { lineSpacing: 125 })
  copy.getText().getParagraphStyle().setSpaceBelow(5)

  const sy = 500
  const sigFile = brandFile_('SIGNATURE_FILE_ID', SIGNATURE_FILE_NAME)
  if (sigFile) {
    const img = slide.insertImage(sigFile.getBlob())
    const h = 40
    const w = (h * img.getWidth()) / img.getHeight() // native ratio, read before resizing
    img.setHeight(h).setWidth(w).setLeft(rx + 4).setTop(sy - h + 6) // sits on the line, as a pen would
  } else {
    console.warn(`Signature not found. Upload ${SIGNATURE_FILE_NAME} to Drive and run setupFoundingSlides again.`)
  }
  const sig = slide.insertLine(SlidesApp.LineCategory.STRAIGHT, rx, sy, rx + 151.2, sy)
  sig.setWeight(0.75)
  sig.getLineFill().setSolidFill(DOC_INK, 0.6)
  text('Richard Jones, Founder', rx, sy + 6, 200, 14, 7.5, SANS, DOC_INK)
  pres.saveAndClose()
}

function buildAcknowledgmentSlidesPdf_(slidesId, name, tierName, joined, fm) {
  const folder = DriveApp.getFolderById(setting_('FOUNDING_FOLDER_ID', true))
  const copy = DriveApp.getFileById(slidesId).makeCopy(`Working copy ${fm}`, folder)
  try {
    const pres = SlidesApp.openById(copy.getId())
    const clean = cleanName_(name) || 'Founding Member'
    const tier = cleanName_(tierName) || 'Founding'
    pres.replaceAllText('as a {{TIER}}', `${/^[aeiou]/i.test(tier) ? 'as an' : 'as a'} ${tier}`)
    pres.replaceAllText('{{TIER}}', tier)
    pres.replaceAllText('{{NAME}}', clean)
    pres.replaceAllText('{{DATE}}', Utilities.formatDate(joined, 'America/Los_Angeles', 'MMMM d, yyyy'))
    pres.replaceAllText('{{FM_NUMBER}}', fm)
    // The name stays on one line in the 403pt box: 42 pt, smaller for long names (as on the credential)
    const size = Math.max(22, Math.min(42, Math.floor(403 / (0.6 * clean.length))))
    if (size < 42) {
      pres.getSlides()[0].getShapes().forEach((shape) => {
        if (shape.getText && shape.getText().asString().trim() === clean) shape.getText().getTextStyle().setFontSize(size)
      })
    }
    pres.saveAndClose()
    return DriveApp.getFileById(copy.getId()).getAs(MimeType.PDF).setName(`Founding Member ${fm}.pdf`)
  } finally {
    copy.setTrashed(true) // only the emailed PDF remains
  }
}

// A sample acknowledgment, saved to the working folder so the layout and signature can be checked.
// Sends nothing, numbers nothing, and leaves every member row alone.
function previewAcknowledgment() {
  const pdf = buildAcknowledgmentPdf_('Firstname Lastname', 'Individual', new Date(), 'FM-0000')
  const file = DriveApp.getFolderById(setting_('FOUNDING_FOLDER_ID', true)).createFile(pdf.setName('Founding Member preview.pdf'))
  console.log(`Preview: ${file.getUrl()}`)
}

// ---------- Settings ----------

function foundingSettings_(ss) {
  const out = {}
  const tab = (ss || spreadsheet_()).getSheetByName(FOUNDING_TAB)
  if (!tab) return out
  tab.getDataRange().getValues().slice(1).forEach((r) => {
    const key = String(r[0] || '').trim()
    if (key) out[key] = r[1]
  })
  return out
}

function cutoffReached_(ss) {
  return yes_(foundingSettings_(ss)['Cutoff reached'])
}

// ---------- Sending ----------

// Sends one member's acknowledgment if it has not gone yet. Returns 'sent', 'skipped', or 'already'.
// tierName is what fills {{TIER}}: Individual, Community, Supporter, Organizational, Partner, Sustaining.
function sendAcknowledgment_(sheet, rowNumber, tierName) {
  const ss = sheet.getParent()
  if (cutoffReached_(ss)) return 'skipped' // silently: no number, no acknowledgment, no error

  // Claim the row and assign its number under a lock, so two joins or a retried payment
  // notification can never collide on a number or send twice.
  const lock = LockService.getScriptLock()
  lock.waitLock(30000)
  let member
  try {
    const map = headerMap_(sheet)
    const width = sheet.getLastColumn()
    const row = sheet.getRange(rowNumber, 1, 1, width).getValues()[0]
    if (String(row[map['Acknowledgment sent']]).trim()) return 'already'

    let fm = String(row[map['FM number']] || '').trim()
    if (!fm) {
      fm = nextFmNumber_(sheet, map)
      sheet.getRange(rowNumber, map['FM number'] + 1).setValue(fm)
    }
    sheet.getRange(rowNumber, map['Acknowledgment sent'] + 1).setValue(ACK_SENDING)
    SpreadsheetApp.flush()

    const type = String(row[map['Type']] || '').trim()
    const orgName = String(row[map['Organization name']] || '').trim()
    member = {
      email: String(row[map['Email']] || '').trim(),
      person: String(row[map['Name']] || '').trim(),
      name: type === 'Organization' && orgName ? orgName : String(row[map['Name']] || '').trim(),
      joined: row[map['Timestamp']] instanceof Date ? row[map['Timestamp']] : new Date(),
      fm,
      map,
    }
  } finally {
    lock.releaseLock()
  }

  try {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)) throw new Error('no valid email on this row')
    const pdf = buildAcknowledgmentPdf_(member.name, tierName, member.joined, member.fm)
    const first = cleanName_(member.person).split(' ')[0]
    MailApp.sendEmail(withSignature_({ // Code.gs: adds RJ's signature card
      to: member.email,
      subject: 'Your Founding Member acknowledgment',
      name: 'Advocacy and Access Network',
      replyTo: CONTACT_EMAIL_,
      body: [
        first ? `Hi ${first},` : 'Hi,',
        '',
        'Thank you for joining the Advocacy and Access Network. Your Founding Member acknowledgment is attached.',
      ].join('\n'),
      attachments: [pdf],
    }))
    sheet.getRange(rowNumber, member.map['Acknowledgment sent'] + 1).setValue(new Date())
    return 'sent'
  } catch (err) {
    // Release the claim so it can be retried. The FM number stays with this member.
    sheet.getRange(rowNumber, member.map['Acknowledgment sent'] + 1).setValue('')
    console.error(`Acknowledgment for row ${rowNumber} failed: ${err}`)
    recordIssue_('Acknowledgment', rowNumber, err) // Health.gs
    return 'failed'
  }
}

// FM-0001 and up. Uses the higher of the last number issued and the highest in the sheet, so a
// deleted row never frees its number for reuse. Call only while holding the script lock.
function nextFmNumber_(sheet, map) {
  const values = sheet.getRange(2, map['FM number'] + 1, Math.max(sheet.getLastRow() - 1, 1), 1).getValues()
  let max = Number(setting_('FM_LAST', false)) || 0
  values.forEach(([v]) => {
    const m = String(v).match(/^FM-(\d+)$/)
    if (m) max = Math.max(max, Number(m[1]))
  })
  const next = max + 1
  props_().setProperty('FM_LAST', String(next))
  return `FM-${String(next).padStart(4, '0')}`
}

// Names keep letters, spaces, apostrophes, periods, and hyphens. Anything that looks like an email,
// phone, or token never reaches a generated document.
function cleanName_(s) {
  return String(s || '').replace(/[^\p{L}\p{M}' .&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

// Replies to the acknowledgment go to the network mailbox, which also sends it
const CONTACT_EMAIL_ = 'network@example.org'

function buildAcknowledgmentPdf_(name, tierName, joined, fm) {
  const slidesId = setting_('FOUNDING_SLIDES_ID', false)
  if (slidesId) return buildAcknowledgmentSlidesPdf_(slidesId, name, tierName, joined, fm) // the document-system version
  const folder = DriveApp.getFolderById(setting_('FOUNDING_FOLDER_ID', true))
  const template = DriveApp.getFileById(setting_('FOUNDING_TEMPLATE_ID', true))
  const copy = template.makeCopy(`Working copy ${fm}`, folder)
  try {
    const doc = DocumentApp.openById(copy.getId())
    const body = doc.getBody()
    const tier = cleanName_(tierName) || 'Founding'
    // "a {{TIER}}" reads "an Individual", "an Organizational". The template text itself is unchanged.
    if (/^[aeiou]/i.test(tier)) body.replaceText('\\ba \\{\\{TIER\\}\\}', 'an {{TIER}}')
    body.replaceText('\\{\\{NAME\\}\\}', cleanName_(name) || 'Founding Member')
    body.replaceText('\\{\\{TIER\\}\\}', tier)
    body.replaceText('\\{\\{DATE\\}\\}', Utilities.formatDate(joined, 'America/Los_Angeles', 'MMMM d, yyyy'))
    body.replaceText('\\{\\{FM_NUMBER\\}\\}', fm)
    doc.saveAndClose()
    return copy.getAs(MimeType.PDF).setName(`Founding Member ${fm}.pdf`)
  } finally {
    copy.setTrashed(true) // the working copy is deleted; only the emailed PDF remains
  }
}

// ---------- Manual tools ----------

// Sends any acknowledgments that are due but not sent: free members, and Supporters marked Paid.
// Safe to run any time; it never sends twice. Organizations need their level, so use
// sendAcknowledgmentForRow for those if a payment was matched by hand.
function sendPendingAcknowledgments() {
  const sheet = membersSheet_()
  const map = headerMap_(sheet)
  const rows = sheet.getDataRange().getValues()
  const result = { sent: 0, skipped: 0, failed: 0, needsLevel: [] }
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    if (!String(r[map['Name']] || '').trim() || String(r[map['Acknowledgment sent']]).trim()) continue
    const type = String(r[map['Type']] || '').trim()
    let tier = null
    if (FREE_TYPES.indexOf(type) !== -1) tier = FREE_TIER_NAMES[type]
    else if (type === 'Supporter' && yes_(r[map['Paid']])) tier = 'Supporter'
    else if (type === 'Organization' && yes_(r[map['Paid']])) {
      result.needsLevel.push(i + 1)
      continue
    }
    if (!tier) continue
    const out = sendAcknowledgment_(sheet, i + 1, tier)
    if (out in result) result[out]++
  }
  console.log(JSON.stringify(result))
}

// For a payment matched by hand. tierName: Supporter, Organizational, Partner, or Sustaining.
function sendAcknowledgmentForRow(rowNumber, tierName) {
  console.log(sendAcknowledgment_(membersSheet_(), Number(rowNumber), String(tierName)))
}

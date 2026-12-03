# Network Members setup (Google Sheet + Apps Script)

Owner: **network@example.org**. This is separate from the Scrybe Lead Tracker
(consulting@). Never move leads onto the network list, and never share this sheet.

How it works: the join form on /network posts to a Google Form. The form saves to "Form Responses 1"
in the Network Members sheet. `onMemberSubmit` copies each join into the **Members** tab. The
`doGet` web app serves the page its counts and the opted-in member wall, cached for 5 minutes. The
page only ever gets counter totals and display names (first name and last initial, or an
organization's name). Never emails, phones, full last names, or contacts.

## Members tab

| Column | Filled by | Notes |
|---|---|---|
| Timestamp, Name, Email, Type, Updates, Organization name, Organization contact, Show name, Display as, Joining through organization | Join form | Type is Individual, Supporter, or Organization. Older "Community member" rows count as Individual |
| Display text | Script | What the wall shows. Rebuilt from the row every time the page loads |
| Tags | Script, then you | The type tag is added automatically. Add `Sponsor`, `Organizational funder`, or `Verified panelist` by hand, comma-separated |
| Paid | Script, or you | Supporters and Organizations start at No. Tracked on its own; it never decides whether someone is counted |
| Team size (confirmed), People served (confirmed) | You | Organizations only, after the onboarding call. Feed the two reach counters, which are never added together |
| Notes | You | Private |

**Counting rules (RJ, Oct 15 2026):**
- Everyone who joins is counted, by the type they chose, whether or not they have paid.
- Paid is its own column. It never decides whether someone is counted or shown.
- To remove someone's name from the page, set Show name to No. To remove them completely, delete
  the row (and the Form Responses 1 row).

Columns are found by their header name. After a script update, run `setupSheet` again: it adds any
new columns at the end and renames the old "Payment confirmed" column to "Paid". It never moves
or deletes data.

## Site Settings tab

One row per counter: **Counter | Show (Yes/No) | Minimum to show**. A counter appears on the page
only if Show is Yes and its number meets the minimum. ("Community members" is no longer a counter;
its row can be deleted.) Defaults: individual members
10, supporters 5, organizational members 3, verified panelists 3, team members 25, people
served 100. Change them any time; the page catches up within 5 minutes.

The member wall stays hidden until at least **8** people have opted in to show their name.

## Steps (signed in as network@example.org)

1. Turn on the Apps Script API at https://script.google.com/home/usersettings.
2. In a terminal: `clasp logout`, then `clasp login` as communitynetwork@. Then from
   `src/network/apps-script`, run `clasp create-script --type standalone --title "Network Members"`.
   That replaces `appsscript.json` with Google's default: run `git checkout -- appsscript.json`,
   then `clasp push`. (Or paste `Code.gs` and `appsscript.json` into a new project at
   script.google.com.)
3. Optional Script Property: `NOTIFY_EMAIL` (who gets a note when a Supporter or Organization joins,
   so you can check Square).
4. Run `setupSheet` and approve permissions. Then run `setupForm` and copy the `.env` lines it prints.
5. Open the form: Settings > Responses: "Collect email addresses" is Do not collect, and the
   "Restrict to users in Scrybe Solutions" option is off. Click Publish if you see it.
6. Run `installTrigger` (or add a trigger: `onMemberSubmit`, From spreadsheet, On form submit).
7. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Copy the web app URL
   (ends in `/exec`) into `.env` as `VITE_COUNTS_URL`.
8. Run `previewPublicData` to see exactly what the page will get.
9. Paste the form lines into `.env`, run `npm run build`, and send a test join.
10. Afterward, switch clasp back to consulting@ if you work on the Lead Tracker next
    (`clasp logout`, `clasp login`).

After any code change: `clasp push`, then Deploy > Manage deployments > edit > New version, so the
web app URL keeps working with the new code.

## Founding Member acknowledgments (Founding.gs)

Every founding member gets one PDF acknowledgment by email, numbered **FM-0001** and up. (AAN
numbering belongs to the Community Recognition Panel only and is never used here.)

- **Individual members:** sent right after they join.
- **Supporters and Organizations:** sent only when their payment confirms through the Square webhook.
- **Founding tab:** one row per setting. If **Cutoff reached** is Yes, nobody new gets a number or an
  acknowledgment, and nothing errors. Charter milestone, Charter opened, and Charter doc URL are
  stored for the charter step and not used yet.
- **Exactly one per member.** The row is claimed under a lock before anything is sent. If an email
  fails, the claim is released and the FM number stays with that member for the retry.
- The PDF is made from the template Doc: a copy is filled in, exported as a PDF, emailed as an
  attachment, and the copy is deleted. Nothing is shared by Drive link, and the document never
  holds an email, phone, or token. "a {{TIER}}" becomes "an" before Individual and Organizational.

**Set up:** run `setupFounding` once. It adds the Founding tab and the new Members columns, creates
the template Doc and a working folder, saves their IDs in Script Properties
(`FOUNDING_TEMPLATE_ID`, `FOUNDING_FOLDER_ID`), and prints the template link. Open it and add your
signature above "Richard Jones". Keep the `{{...}}` placeholders as they are.

**Signature and document system (Nov 3 2026):** signed in as communitynetwork@, upload
`rj-signature.png` (transparent PNG, in `reference/`) to Drive. Then run `setupFoundingSlides`: it
copies the credential's letter-size Slides page and draws the acknowledgment on the full document
system (lattice, letterhead, 7 percent mark underlay, divider, footer) with RJ's wording ("Joined"
capitalized and the fuller thank-you) and the signature. From then on every acknowledgment uses it
(`FOUNDING_SLIDES_ID`). Run `previewAcknowledgment` to save "Founding Member preview.pdf" to the
working folder; it sends nothing and uses no FM number. Needs `setupTraining` to have run first.
The old Docs template stays as a fallback (`addSignature`, `updateAcknowledgmentText`). The same
signature file signs the training credential: run `redrawCredential`, then `previewCredential`.

**Manual tools:**
- `sendPendingAcknowledgments`: sends any that are due and not sent (free members, and Supporters
  marked Paid). Never sends twice.
- `sendAcknowledgmentForRow(row, tier)`: for a payment you matched by hand. Tier is Supporter,
  Organizational, Partner, or Sustaining.

**Permissions:** this adds Google Docs and Drive access. After `clasp push`, run `setupFounding` in
the editor and approve, or the join trigger stops until you do.

## Square payment webhook (Square.gs)

When a one-time payment completes, the script marks the member Paid (with Paid at and Square payment
id) and sends their Founding Member acknowledgment if it has not gone yet.

**How it is verified.** Apps Script cannot read request headers, so Square's signature header is out
of reach. Instead, the webhook URL carries a long random secret (`SQUARE_WEBHOOK_TOKEN`), and the
script ignores anything without it, logging only the attempt. It never trusts the notification: it
looks the payment up with Square's API (`SQUARE_ACCESS_TOKEN`) and uses Square's own status, amount,
and buyer email. A forged notification cannot mark anyone paid.

**How it matches.** Buyer email to a Supporter or Organization row, case-insensitive and trimmed,
not yet Paid, whose type fits the amount ($10 Supporter; $100, $250, $500 Organization). Exactly one
match or nothing. No match, more than one possible member, no buyer email, or an amount that is not
a membership level goes to the **Unmatched payments** tab, and `NOTIFY_EMAIL` gets an email.
Each payment id is handled once.

**Upgrades (Nov 2 2026).** A $10 payment whose email matches only an unpaid Individual row turns that
row into a Supporter and marks it Paid, so an Individual can become a Supporter from the Supporter
payment link without joining again. They must pay with the email they joined with. Their Founding
Member acknowledgment is not sent again.

**Repeats.** Apps Script answers every POST with a redirect, so Square may show deliveries as failed
and retry them. Retries are ignored, so they do no harm. If the failed-delivery notices bother you,
the fix is a small relay in front of the script, which would also allow a real signature check.

**Set up:**
1. In the Square Developer Console, create an application and copy its **production access token**.
   Add it as Script Property `SQUARE_ACCESS_TOKEN`. (Use `SQUARE_ENV` = `sandbox` and a sandbox token
   to test first.)
2. Set `NOTIFY_EMAIL` (who hears about unmatched payments).
3. After pushing this code: Deploy > Manage deployments > edit the web app > Version: New version >
   Deploy. The counts URL stays the same.
4. Run `setupSquare`. It adds the Unmatched payments tab, makes the secret, and prints the exact
   webhook URL and the events to subscribe to: `payment.created` and `payment.updated`.
5. In the Square Developer Console: Webhooks > Subscriptions > Add, paste the URL, pick those two
   events, and save.

## Training quizzes and credentials (Training.gs)

Two Google Forms in quiz mode, one per handbook: **Panelist Training** (open to everyone) and
**Moderator Training** (Supporters and organization staff). Every question and right answer comes
from the handbook, so the handbook is the only study material. Pass mark 80 percent, no limit on
tries, score shown on submit.

On a pass the script builds a one-page PDF credential from a Google Slides template (the Certificate
of Acknowledgement layout from the document system), emails it from communitynetwork@, logs the pass
in the **Training** tab, and dates the **Panelist training** or **Moderator training** column on the
person's Members row if their email matches one. A credential records the training. It does not say
the person is a panelist or a moderator, and it has no number and no registry.

**Set up:**
1. Push this code (it adds the Slides advanced service to `appsscript.json`), then run any function
   once and approve the new permission (Slides).
2. Upload `aan-logo-horizontal-color.png` and `aan-mark-color.png` from the brand kit (`01-logo`) to
   Drive, anywhere. The script finds them by name. (Or set `TRAINING_LOGO_FILE_ID` and
   `TRAINING_MARK_FILE_ID` to their file IDs.)
3. Run `setupTraining`. It builds both quizzes, their triggers, an empty credential template, the
   working folder, the Training tab, and the two Members columns, and prints the links.
4. Open the template link. The Slides API cannot set a page size, so set it by hand once: File >
   Page setup > Custom, 11 x 8.5 inches, Apply. Then run `redrawCredential`, which draws the layout
   (it refuses to draw on any other page size). Check the letterhead and the underlay. Leave
   `{{NAME}}`, `{{PROGRAM}}`, `{{CLOSE}}` and `{{DATE}}` as they are. Run `previewCredential` to see a
   filled sample in the working folder. After any later change to the layout code, run
   `redrawCredential` again; it clears the slide first, so manual edits to the template are lost.
5. Take the panelist quiz yourself with a personal address: a pass should bring the PDF within a few
   minutes, a row in Training, and a date on your Members row.
6. Give out the "take it" links only once the handbooks can be shared (photo consent). Until then
   the quizzes exist but nobody is pointed at them.

**Wix (optional).** With `WIX_API_KEY`, `WIX_SITE_ID` and `WIX_TRAINING_LABEL_KEY` set, a pass also
applies the training label to the matching Wix contact, which stops the onboarding email sequence.
The two Wix calls in `wixLabel_` were checked against the Wix Contacts v4 schema on Nov 3 2026
(Query Contacts now filters on `primaryInfo.email`). The default label key is
`custom.aan-training-completed-80oL6` ("AAN Training completed").

**Editing questions.** Change them in the Forms editor; `setupTraining` never overwrites an existing
form. To rebuild a quiz from the code, clear its `TRAINING_*_FORM_ID` property and run `setupTraining`.

## Access Points newsletter (Access.gs)

Every issue comes from network@example.org, sent by this script from the Members
sheet (RJ, Nov 2). Who gets it: members with **Updates = Yes** (saying yes on the join form is the
consent; the row holds the source and date), plus anyone on the **Subscribers** tab with Status
Confirmed. Subscribers come from the public sign-up form or the RSVP opt-in and must click a confirm
link first (double opt-in). Every issue carries an unsubscribe link with a per-row token; clicking it
sets Updates to No, or the subscriber to Unsubscribed, and nothing else about their membership changes.

**Set up:**
1. Push, re-approve, then run `setupAccess`. It adds the Subscribers, Access Points log and Access
   Points sent tabs, two Members columns (Updates token, Updates changed), the sign-up form and its
   trigger, and prints the sign-up link.
2. Deploy > Manage deployments > New version, so `doGet` serves the confirm and unsubscribe links
   (the counts URL stays the same). Then set Script Property `WEB_APP_URL` to that `/exec` URL (the
   same value as `VITE_COUNTS_URL` in the site's `.env`). Without it the script falls back to
   `ScriptApp.getService().getUrl()`, which is the editor's `/dev` URL, and a `/dev` link only opens
   for an editor of the project.
3. Script Property `ACCESS_POSTAL_ADDRESS`: the P.O. box. No issue sends without it.
4. Put the issue HTML in Drive (table-based, images hosted on example.org, `*|UNSUB|*` in
   the footer) and set `ACCESS_ISSUE_FILE_ID`, or pass the file id to the functions below.
5. `countRecipients`, then `sendIssueTest` (to NOTIFY_EMAIL), then `sendIssue`. The send is by hand,
   from the editor. It stops before the 6-minute limit or the daily quota and resumes where it
   left off, never sending a copy twice.

An issue with any `[placeholder]` left in it, or no unsubscribe link, is refused.

## Info session RSVP (Rsvp.gs)

Saturday, January 9, 2027, 11:30 a.m. Pacific, online, about 30 minutes. `setupRsvp` builds the RSVP
form (name, email, "interested as", an unchecked Access Points opt-in), its trigger, the RSVPs tab,
and the two reminder triggers (Jan 8 at 10 a.m., Jan 9 at 8:30 a.m. Pacific). The form's link is the
`[RSVP link]` for the newsletter and the onboarding emails. Each RSVP gets a confirmation; the
recording notice is in the form and the confirmation. Set `SESSION_LINK` before Jan 8 or the
reminders do not go out (the watchdog reports it). After the session, the follow-up is
`sendToRegistrants('subject', 'body')` from the editor.

## Publishing forms (Nov 3 2026)

Forms a script creates after June 30, 2026 start unpublished, and publishing alone does not let
anyone respond: "anyone with the link" is a separate Drive permission. A form missing either one
shows outsiders "Sorry, unable to open the file at this time." Every setup function now publishes
its form, grants that permission through the Drive advanced service, and logs either the working
link or a NOT OPEN TO THE PUBLIC warning with the edit link. To fix forms already made, run
`publishAllForms`: it covers the join form, the Access Points sign-up, the RSVP form and both
quizzes, and prints each responder link. Test every link in a private window.

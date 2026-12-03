# Membership Automation for Community Networks (Google Apps Script)

The membership system behind the Advocacy and Access Network, a community network founded by Richard Jones in San Bernardino, CA. It has been live since October 2026, handling real sign-ups.

Built with Claude Code and Google Apps Script. Richard set the rules and tested each flow; Claude wrote most of the code.

## What it does

| Script | Job |
|---|---|
| `Code.gs` | Join form to member register. Serves the public page only counts and display names, never contact details. Shared helpers and the email signature. |
| `Founding.gs` | Numbered Founding Member acknowledgment (FM-0001 and up), built as a PDF and emailed. Exactly one per member, under a script lock, with retry on failure. |
| `Square.gs` | Square payment webhook. Never trusts the notification: it looks the payment up with Square's API before marking anyone paid. Anything it can't match goes to a review tab. |
| `Training.gs` | Two Google Forms quizzes. On a pass (80 percent), builds a PDF credential from a Slides template and emails it. |
| `Access.gs` | Newsletter with double opt-in, per-person unsubscribe tokens and a send that resumes before quota limits. Refuses to send an issue with placeholders left in it. |
| `Rsvp.gs` | Info-session RSVP form, confirmations and timed reminders. |
| `Health.gs` | Daily health check emailed each morning: counts, unpaid follow-ups, quota and any failures from the past week. |

## Design rules (set by Richard)

- Everyone who joins is counted by the type they chose. Payment never decides whether someone counts.
- The public page gets totals and first-name-last-initial only. Emails, phones and contacts never leave the sheet.
- Free members get their acknowledgment right away. Paid tiers wait for Square to confirm the payment.
- Payment matches must be exact: one member, the right amount, the email they joined with. Otherwise a person reviews it.
- Names are cleaned before they go into any generated document.

## Results so far

- Live since October 2026, sending acknowledgments to members.
- The daily health check caught a real setup failure in its first week (a missing template setting). It was fixed and reported "all clear" the next day.

## Known limits

- If the script times out in the middle of sending, the row can stay marked "sending" and get skipped. The fix is to treat an old "sending" mark as retryable.
- Apps Script can't read request headers, so the Square webhook uses a secret URL token plus an API lookup instead of a signature check.
- The two Wix contact calls in `Training.gs` haven't been checked against Wix's docs yet.

## Set up

See [SETUP.md](SETUP.md). All IDs, tokens and email addresses live in Script Properties, not in the code. The addresses here are placeholders (`example.org`).

## Screenshots

**Join form (public page, no SSNs, birth dates or ID numbers collected)**
![Join form](screenshots/join-form.jpg)

**Panelist training page with the handbook and quiz**
![Training page](screenshots/training-page.jpg)

**PDF credential emailed on a passing quiz score (template preview)**
![Credential PDF](screenshots/credential-pdf.jpg)

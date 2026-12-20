# Email

This folder contains the transactional email templates, the enqueue helpers and
the SMTP transport that sends them. It is server-only.

- `index.js` — loads the YAML templates, selects the locale and renders
  placeholders such as `{{ link }}` and `{{ code }}`.
- `invitation.js` — renders the invitation emails and queues them.
- `mailer.js` — nodemailer transport: `sendMail`, `isMailAvailable`,
  `verifySmtpConnection`. The worker calls `sendMail` through the job handlers.
- Templates:
  - `magic-link.yaml` — magic link email, en and fr.
  - `magic-link-code.yaml` — magic link and sign-in code in one email, en and
    fr.
  - `invitation.yaml` — invitation link sent by an inviter, en and fr.
  - `invitation-approved.yaml` — approval notice sent to the inviter, en and
    fr.
  - `invitation-moderation.yaml` — moderation notice sent to the
    administrator, en and fr.
  - `reset-password.yaml` — password reset email, en and fr.

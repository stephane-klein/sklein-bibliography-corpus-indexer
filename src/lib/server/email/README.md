# Email

This folder contains the transactional email templates and the SMTP transport
that sends them. It is server-only.

- `index.js` — loads the YAML templates, selects the locale and renders
  `{{ link }}`.
- `mailer.js` — nodemailer transport: `sendMail`, `isMailAvailable`,
  `verifySmtpConnection`.
- Templates:
  - `magic-link.yaml` — magic link email, en and fr.
  - `reset-password.yaml` — password reset email, en and fr.

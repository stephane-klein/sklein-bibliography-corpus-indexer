# Auth

This folder contains the server-side authentication code: sessions, API tokens,
magic-link and password-reset tokens, OIDC, passwords and the API user guard.

- `index.js` — sessions, API tokens, magic-link and password-reset tokens;
  re-exports password hashing.
- `oidc.js` — OIDC authorization code flow with Authelia.
- `password.js` — Argon2 password hashing and verification.
- `rate-limit.js` — sign-in throttling shared by the login page and the OPDS
  routes.
- `require-user.js` — API guard: 401 problem response when no user is
  authenticated.
- `signup.js` — reads `SIGNUP_ENABLED` to open or close public signup.

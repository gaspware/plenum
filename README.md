# Plenun
## GitHub App (sign-in)

Create a GitHub App (Settings → Developer settings → GitHub Apps) named Plenum, developed by Gaspware.

- Callback URL: `APP_URL` + `/api/auth/callback`
- Webhook URL: `APP_URL` + `/api/github/webhook`, with a secret
- Keep "Expire user authorization tokens" enabled
- Repository permissions: Contents, Pull requests and Issues (read and write); Metadata, Checks, Commit statuses and Actions (read). No Workflows access.
- Events: check suite, check run, workflow run, status, issue comment, pull request review comment

Set `APP_URL`, `APP_ENCRYPTION_KEY` (`openssl rand -base64 32`), `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` and `ALLOWED_GITHUB_LOGINS` (comma separated). Sign-in stays closed until the allowlist is set. The first allowlisted user to sign in becomes the owner, who can approve other accounts.

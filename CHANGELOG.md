# Changelog

## 1.2.0

- **Proton Lumo**: a model provider (Lumo API key) and, with `lumo` in `TERMINAL_AGENTS`, the Lumo Code terminal agent.
- **Update notice** says how to upgrade your kind of install: Coolify (with the branch to pick), published images or source.
- **Version branches** (`release/1.1` and so on) for staying on one version line.
- **One app, everywhere:** a project now has the inbox, search across projects, the emergency stop and, in the command palette, every main page. Its tabs no longer hide, project settings list every section, and the main menu ends with Settings. Plan states, a few messages and labels that stayed English are now translated.
- **Cost estimate** on a plan: the likely price of building it, from earlier builds in the project.
- **Faster starts** (project settings, off by default): one checkout is cloned and set up ahead of the next task, with its sandbox stopped.
- **Project guide** (Guide tab): a short explanation of how the project works, written on request or kept up to date.
- **Check keys and terminal agents** (Settings): one button sends a tiny request with each model key and starts each terminal agent, and shows what works.
- **Norwegian (bokmål)** interface: chosen under Settings, Account, or follows the browser. Each further language is one file in `src/lib/i18n`.
- **Plugins** (project settings): tools, skills, agents and buttons from a repository or a file, shown in full before you install. Their commands run only in the sandbox. See [docs/plugins.md](docs/plugins.md).
- **Full backup and restore** (`plenum` command on the server): database, project files, service data and settings in one file locked with your passphrase, restored on a new server with one command.
- **Upgrade from the app** (Server page): full backup, upgrade and roll back on one-command installs; backup and redeploy on Coolify.
- **Test links** (Preview tab): a password-protected link that lets someone try your app before you publish it. It expires (24 hours by default), can be revoked, and you can have two at a time.
- **Apps** (beside Projects): whether each live app answers, its uptime, errors and latest release, with an alert when one goes down.
- **Definition of done** (project settings): tests pass with none deleted or skipped, files such as a changelog are updated, your own commands succeed. The agents get two more tries, then the task is marked not done.
- **Before and after pictures** (same place, off by default) of the pages an agent looked at.
- **Write missing tests** (Schedules): a button, or a schedule, that adds tests in a pull request of its own and may change test files only.
- **Automatic model choice** (project settings, off by default): simple tasks go to a cheaper model you allow, and move up to the agent's own model if it fails.
- **Rules from your corrections**: after you undo, discard or dismiss something, Plenum may suggest a project rule. It is added only if you accept it.
- **Self-check after an update** (Server page): sign-in setup, sandbox, preview and GitHub are checked once, with an alert if one fails.
- **Automatic cleanup** when disk space runs low (5 GB by default), with a log. Running work and unpushed work are kept. Redeploy the Docker proxy too.
- **Search everything** (the magnifier, or Ctrl/⌘+Shift+K): chats, plans, tasks and files across all your projects. Files are found as the last run left them.
- **Undo and Redo no longer hang** on a real sandbox, and the same goes for branching a task and importing secret files.
- **Fixes from review:** a hostile web page could stall the server when an agent read it; after an upgrade, stopped sandboxes now move to the new image; settings tabs wrap instead of hiding.
- **One-command install** on a Linux server: `install.sh` sets up Docker, secrets, HTTPS and the sandbox firewall from the published images. Run it again to upgrade.
- **Docker for a project** (**Settings > Image and services**), on your own computer only, so that Plenum can be developed in Plenum. Rebuild the sandbox image.
- A project can have **other repositories** (project settings): one task changes them together, with changes, commits and linked pull requests per repository.
- Agents show charts, tables, notebooks and pages in the chat. `NOTEBOOKS=1` adds Jupyter, pandas and matplotlib.
- `HARDWARE=1` adds Arduino and ESP32 build tools, and the Outputs tab can flash a board over USB from your browser.
- **Packages** (repository tab, Releases): publish a built package to npm or PyPI after confirming it, with a token agents never see. Releases can attach built files.
- **Pull request checks** (project settings, off by default): speed, accessibility and security results in the pull request description. Speed and accessibility need the rebuilt sandbox image.
- `/playtest`: an agent plays a web, desktop or Godot game and reports crashes, slow spots and dead ends.
- `GAMES=1` adds a window view for desktop programs and games to the Preview tab, and Godot (needs the rebuilt sandbox image).
- **Releases** (repository tab): suggests the version and notes, updates the changelog and version number, then tags and publishes.
- **Deploy by SFTP** (project settings) uploads a folder to ordinary web hosting, after you review the file list and confirm the server's key.
- An **Assets** tab shows a project's images, sounds and 3D models, and replaces them.
- Agents and the Assets tab can make images (your OpenAI or Google key) and sound effects (an ElevenLabs key, added in **Settings**). They count toward budgets and member limits.
- The preview can show phone, tablet and desktop sizes at once.
- **Reports**: your own apps can send errors (a JavaScript tag or `plenum.php`), and testers can send bugs with a screenshot. Repeats are grouped, and a report can become a plan for a fix.
- Run a project's sandboxes on your own PC or a second server (**Settings > Your computers**). The computer connects out to Plenum and needs only Docker.
- A **Database** tab browses and edits a project's test database: SQLite files, PostgreSQL and MariaDB.
- Tests can run on PHP 8.2, 8.3, 8.4 and 8.5, one at a time (**Settings > Test command**; needs the rebuilt sandbox image).
- PHP 8.4 with Composer and the usual extensions is in the default sandbox image, so rebuild it.
- A project can use an image of its own: a ready-made Go, Rust, Java, .NET or Ruby one, or any from a public registry (**Settings > Image and services**).
- A project can run PostgreSQL, MariaDB and Redis beside its sandbox.
- An **Outputs** tab downloads what a task built.
- Excel VBA: exported `.bas`, `.cls` and `.frm` files open as text and are saved with Windows line endings and code page, ready to import. Highlighting in the editor, a warning when a repository holds a workbook, and folder imports leave workbooks out.
- Office Scripts: agents type-check them with `office-check` (needs the rebuilt sandbox image).
- **Import folder** brings a local folder into a project. Likely secret files are left out.
- A command-line client (`/plenum.mjs` on your server) starts and follows tasks and imports folders from your terminal.
- Member limits: the owner sets a monthly budget and a task limit for each member under **Settings > Server**.
- Member emails can be confirmed, by email or by the owner. Members can set alerts only to their confirmed address. Sign-in does not change.
- Plenum's own Docker proxy replaces `tecnativa/docker-socket-proxy`. It checks request bodies, not only paths. Compose setups of your own must use the new `socket-proxy` service.
- Build actions and base images are pinned to exact versions.

## 1.1.0 (2026-12-25)

- A model scorecard on **Usage** shows which models' changes you keep, and what each kept change cost.
- **Replay** steps through what the agents did in a task, and can restart from any step with the files as they were.
- Reset a forgotten password: by email when SMTP is set, or with `node reset-password.mjs` on the server.
- Deploy a project to Coolify from its settings, with status, deployment logs and the app log.
- Alerts can also go to Telegram, Slack or Discord, and replying there sends your answer to the agent (`approve` builds a waiting plan).
- The setup commands and environment in `devcontainer.json` run in each new checkout.
- Sign in with GitHub, GitLab, Gitea or email, and with passkeys. Two-factor codes with recovery codes. The owner invites people by email.
- A setup guide for the owner: account, model key, code host and server checks.
- The GitHub App is now optional, and GitHub accounts and access carry over.
- The owner is told when a newer release is published, with its notes and a backup button. `UPDATE_CHECK=off` turns the check off.
- A new repository can start from a template: static site, React, Next.js, Express or FastAPI.
- GitHub projects list Dependabot alerts under **Security**, and can fix one in a task that opens a pull request. Needs the Dependabot alerts (read) permission on the GitHub App.
- `/debug` reproduces a bug and proposes a fix as a plan; `/suggest` proposes improvements.
- Skills: `SKILL.md` files from the repository (`.claude/skills`, `.agents/skills`) or your account settings, loaded only when an agent needs one.
- Backup models per project for when a model is down or rate-limited.
- Lower token use: old tool results are trimmed and unchanged files are not sent twice.
- Share a project with others on the server as viewers or editors.
- API tokens, and an API to start, follow and stop tasks from scripts.
- Share a conversation with a read-only link you can revoke.
- Custom agents: your own helpers, each with instructions, a model and tools.
- Branch a conversation from any message, and keep the original.
- A refreshed interface: new colours and controls, a bottom tab bar on phones, project cards, folded model providers and a cleaner workspace and chat.
- Compare two models on one task and keep the better result.
- With `CLAUDE_CODE=1`, a terminal project type (runs Claude Code): the terminal beside the files and editor, without Plenum's agents or a model key. Switchable in project settings.
- Click to change: pick an element in the live preview and say what to change.
- Proof of work: after a run changes files, the project's test command runs and the chat shows the result, screenshots and cost. Pull requests get a summary.
- Voice input also in the Claude Code chat and the click-to-change box.
- Pull request autopilot: review comments on Plenum's pull requests are fixed and pushed. Off by default per project.
- More terminal agents with `TERMINAL_AGENTS`: Codex, Mistral Vibe, OpenCode and GitHub Copilot CLI.
- **Ask before new websites**, per project: the sandbox reaches only what you allow.
- Fixed: the workspace failed to open over plain http on any address but `localhost`.

Upgrading from 1.0.0: back up first and deploy with the new compose file. To use **Ask before new websites**, copy the new `sandbox/firewall.sh` to the host and run it again.

## 1.0.0 (2026-12-23)

First release for others to install, under the AGPL-3.0 license.

- Coding agents that work in an isolated Docker sandbox per task: an orchestrator plans and delegates to helper threads you can open, write to and stop. With message steering, parallel tasks, undo and project memory.
- `/plan` and `/ask` commands, and stored plans you can edit and build from the Plan tab.
- OpenAI, Anthropic, Google, Mistral, OpenRouter, OpenAI-compatible and local (Ollama, LM Studio) models, with reasoning effort, fast mode, budgets and a usage page.
- Editor with terminal, search, code intelligence, live preview, a browser for the agents, and vibe mode.
- GitHub: a publish view that shows where the work is and the next step, per-file commit and discard, generated pull request text, start fresh after a merge, pull requests, issues, checks and branches, code review, CI repair, mentions, issue starts and scheduled tasks.
- MCP servers, saved prompts, variables, alerts, activity log, database backups with test restore.
- Optional Claude Code terminal and chat.
- GitLab (gitlab.com or self-managed) and Gitea accounts can be connected, for projects, merge requests, the repository tab, CI repair and mentions.

Upgrading from a 0.x install: see [docs/install.md](docs/install.md#upgrade).

Since the last 0.x build:

- The owner can remove an approved user under **Settings > Server**. Their sessions end, and their schedules and CI repairs stop.
- Responses send `X-Content-Type-Options` and `Referrer-Policy`.

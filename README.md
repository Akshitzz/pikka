# Pikka

Bun and Cargo workspaces for a local-first coding agent workspace. The Next.js client uses Tailwind and xterm.js to attach to a persistent local shell through the Rust daemon.

## Development

Install Bun, Node.js 22, stable Rust, [herdr-core](https://herdr.dev/core/) (tested with hc 0.1.23) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for desktop. Run all commands from the repository root.

```sh
bun install --frozen-lockfile
```

Choose one development client.

| Command | Result |
| --- | --- |
| `bun run dev` | First start `bun run daemon` in another terminal, then open http://127.0.0.1:3000/workspace/ |
| `bun run desktop` | Tauri starts the same Next.js dev server and opens a native window |

Both development modes use port 3000. Desktop embeds its own Rust daemon when port 4317 is free. Select **Unlock on this computer** and accept the native prompt. This confirms access for the current OS session without verifying identity. Lock your computer when away. Close the window to keep Pikka in the tray. Use **Open Pikka** to return or **Quit Pikka** to stop the embedded service. The monitor can send native notifications while the application is running.

In a browser or when using an existing standalone daemon, paste the workspace key from the daemon console and select **Unlock workspace**. Anyone with that key and local access can control your shell. Only enter it in your own Pikka client. Restart the daemon to rotate the key.

### Remote workspace

Sharing is off by default. Each host has its own stable machine ID, access grants and audit log in `devices.sqlite3` under Pikka's local app data. Set a different `PIKKA_DATA_DIR` for each independent instance. The host uses herdr-core for local session events, current screen reads and guarded sends. Remote users do not need herdr-core machine credentials or SSH access.

1. On each trusted Windows host, build the web client once. Run the following in PowerShell from the repository root. Quit any previous Pikka daemon from the tray first. You can substitute `bun run desktop` for the last command to use the embedded service.

   ```powershell
   bun run build
   $env:PIKKA_SHARE_PORT = '4318'
   $env:PIKKA_WEB_OUT = (Resolve-Path apps/web/out).Path
   bun run daemon
   ```

2. Use the local desktop or start `bun run dev` in another terminal and unlock the workspace at [127.0.0.1](http://127.0.0.1:3000/workspace/). The sharing listener binds only to loopback. For a same-machine test, visit [the remote client](http://127.0.0.1:4318/). For multiple machines, sign the trusted devices into your tailnet, check existing Serve configuration and follow [Tailscale Serve](https://tailscale.com/kb/1312/serve) to proxy the sharing port with HTTPS, for example `tailscale serve 4318`. Restrict access to trusted devices. Never publish the workspace API on 4317 or use public Funnel.
3. In **Agent mesh → Share**, label a device and select its permission. Activity lists live agent names, task titles, progress and state. Screen and interactive grants bind to one specific running agent. Interactive access can initiate commands through that agent. Grant it only to someone you trust with that computer.
4. Create an eight-hour code and share it privately. Anyone holding this bearer code can use its permissions until expiry or revocation. It is not hardware-bound. Only its hash is stored on the host. Do not put the code in a URL. The workspace key stays local.
5. On the other device open the private Serve HTTPS URL, or use **Agent mesh → Connect**. The local picker suggests online peers from `tailscale status --json` when available. Confirm the host before entering the code. The machine ID and activity arrive after authentication. Add another host to monitor both. Verify each machine ID against its Share panel.
6. **Watch terminal** reads the current screen, which can contain sensitive text. Interactive mode submits a single line to an idle agent after review and confirmation. It does not force input through permission prompts. Check the terminal before retrying a failed or timed-out send. Closing the remote page drops its in-memory codes. **Disconnect** ends one connection. **Revoke** invalidates a code and closes active streams on their next access check. **Audit** lists recent connections, screen access and send outcomes without message or screen text.

To stop sharing, stop the private proxy and restart the host without `PIKKA_SHARE_PORT`. Revoke any outstanding codes first if they should stay invalid after a restart.

### Windows, Linux VPS and phone on one private mesh

Use the phone as a browser client. Run one Pikka daemon per computer. Each host needs its own copy of the code and files, Git, herdr-core (`hc`) and signed-in copies of the agent CLIs you use. Install Bun, Node.js and stable Rust on the build machines. Use a regular development account on each host.

**Owner grants give full access as the daemon account**, including its files, credentials and interactive shell. Treat the device code like a password. A person with shell access can make changes that persist after revocation. Only load the remote page from a machine you trust with every code you enter there. Restrict private network access to your own devices.

1. Join both hosts and the phone to the same private Tailscale network. On each host run `bun install --frozen-lockfile` and `bun run build` from this checkout. Stop any previous Pikka daemon on that host before starting its replacement.
2. Start the Windows host from PowerShell.

   ```powershell
   $env:PIKKA_SHARE_PORT = '4318'
   $env:PIKKA_OWNER = '1'
   $env:PIKKA_WEB_OUT = (Resolve-Path apps/web/out).Path
   bun run daemon
   ```

   In the local workspace choose **Agent mesh → Share → Owner**, confirm full access and create a phone code. Alternatively use another PowerShell window in the checkout with `$env:PIKKA_OWNER = '1'` and run `.\target\debug\pikka-daemon.exe devices grant-owner phone`.

3. On the VPS, build and run the headless host from a private terminal. Keep the daemon running, for example in a private tmux session. Protect its output, which includes the local workspace key.

   ```sh
   cargo build --release -p pikka-daemon
   export PIKKA_OWNER=1 PIKKA_SHARE_PORT=4318
   export PIKKA_WEB_OUT="$PWD/apps/web/out"
   ./target/release/pikka-daemon devices grant-owner phone
   ./target/release/pikka-daemon
   ```

4. In a second terminal on each host, check `tailscale serve status` and run `tailscale serve 4318` if that HTTPS endpoint is available. Keep Serve running. Only proxy the sharing listener. Keep 4317 private and never use Funnel. See [Tailscale Serve](https://tailscale.com/kb/1312/serve).
5. Open one trusted host's private HTTPS URL on the phone. Enter that host's code, then add the other HTTPS URL and its own code. Each code expires after eight hours. The page keeps codes in memory. Reloading or losing the connection can discard unsaved edits.
6. Enter an absolute local folder such as `D:\projects` or `/home/dev/app`, or browse up from Home. Select **Use this folder for agent tasks** on each destination. Choose Codex or Claude Code, review the paths and confirm. Each host receives the same task independently. To give different tasks, select one host at a time. Optional Git isolation starts from committed HEAD. Use Git to exchange changes between hosts. Open a live session to answer prompts or choose **New shell here**. Disconnecting leaves running sessions in place.
7. Use `./target/release/pikka-daemon devices list` and `./target/release/pikka-daemon devices revoke <id>` as the same VPS account, with the same data directory. Windows supports these subcommands too. Revoke outstanding codes and restart without `PIKKA_OWNER` to disable owner access.

The browser handles regular files up to 4 MiB, with inline editing for UTF-8 text. Saves check for intervening content changes and replace the file, which can affect metadata and hard links. Use a terminal for larger files, links and special permissions. Host files and credentials stay separate unless you explicitly transfer them.

### Agent board and OpenRouter

Open **Agent mesh → Connect** in the desktop workspace, or open the private sharing URL in a browser. Use the sidebar to filter machines. Live agent cards open the corresponding session when connected with an owner code. The board also shows up to 20 recent ended agents per owner host. Status reflects what the CLI reports to herdr-core. An idle terminal can remain connected after a turn ends.

Use **Machines** in the composer to set destinations, absolute folders and counts. Choose up to 32 agents per machine per batch. Pikka sends up to three launch requests concurrently. Confirm the paths before launching. Give the task a short display name if desired. This name is visible to activity viewers. The prompt goes to each agent as a CLI argument. Avoid putting secrets in either field. Separate worktrees help prevent competing edits.

For OpenRouter, install [OpenCode](https://opencode.ai/docs/cli/commands/) on each target under the same OS account used by Pikka. Check that `opencode mini --help` lists `--model` and `--prompt`. In OpenCode run `/connect`, choose OpenRouter and authenticate locally, then check `/models` for available IDs. See [provider setup](https://opencode.ai/docs/providers/). Select **OpenRouter** in Pikka and enter the OpenRouter ID without OpenCode's provider prefix. For example, `openrouter/auto` becomes `openrouter/openrouter/auto` in OpenCode. Pikka launches OpenCode Mini with the selected model. Open the terminal to check provider authentication, usage errors and approval prompts. Provider costs apply independently to each agent.

### Phone prompts without owner access

Start the daemon with `PIKKA_AGENT=1`, a private sharing port and a signed-in Codex CLI on PATH. In a second local terminal with the same environment and data directory, run `pikka-daemon devices grant-agent phone`. The new code works in **Connect a machine** for eight hours, with up to eight launches and two concurrent jobs per code. Select **Ask Codex**, enter a prompt and tap **Start Codex**. The host sends the prompt to its configured Codex account. Usage limits and charges apply.

Each task runs independently with Codex CLI 0.177.4 in an empty temporary folder using a read-only sandbox. This grant offers no terminal, file browser, repository selection or approval controls. Prompts and replies are retained in daemon memory for the device session. Restarting the daemon clears the results. Revoke the device with `pikka-daemon devices revoke <id>`. Existing screen codes stay read-only.

### Project chat with local review

The project permission is separate from agent, screen and owner permissions. The host selects one existing directory directly under `~/PikkaProjects` with the `PIKKA_PROJECT` folder name. Project codes bind to that path. The host must have an interactive terminal for saves. Phone messages cannot approve changes, select paths outside the project, run shell commands or delete files.

Each turn sends the selected provider a snapshot of supported text source files and up to six recent turns. Use a dedicated project with no secrets. Supported projects fit within 60 files and 128 KiB. File names use ASCII letters, digits, dots, underscores and dashes. Hidden entries, links and generated folders such as node_modules are skipped. Edits can include up to 16 files per turn. Project chats are kept in memory and capped at 24 turns per grant. Each turn may make two provider requests if validation fails.

Codex generates proposed changes as text. Pikka validates relative paths, runs Node syntax checks on JS files and parses JSON. It shows the previous and proposed file contents in the Windows console. Review the displayed content before typing the local confirmation. Press Enter to decline. Cancelling or losing the console does not approve edits. Multi-file saves are staged but are not one atomic transaction. Review the project if there is an I/O failure.

Project provider settings are host-local. Claude requires a signed-in Claude CLI and `PIKKA_CLAUDE=1`. OpenRouter requires Node with fetch, `OPENROUTER_API_KEY` and a provider/model string in `PIKKA_ROUTER_MODEL`. These optional integrations generate proposed file content only.

### Working with sessions

- Start a shell or either CLI with the toolbar. **Run both** creates a new Claude Code and Codex pair in a split view. Both CLIs must be installed and available to herdr-core. Complete their own setup prompts as needed.
- Start the daemon in a Git repository with at least one commit. Each new Claude Code or Codex session gets a branch named `codex/<session-name>` and a checkout at `~/.codex/worktrees/<session-name>/<repo>`. Each checkout starts at local HEAD. Commit any changes you want both agents to see first. Install dependencies in each checkout as needed.
- Shell tabs and pre-upgrade sessions keep their original working directories. **Shared** marks sessions without a managed worktree. Worktrees separate file edits but share Git history and machine permissions. They are not security sandboxes.
- Open **Worktrees** to select a live or stopped checkout, copy its path and review changes. Stopping an agent preserves its checkout and branch.
- Choose a tab to replace the focused pane. **Split** shows another running session, or creates a shell when only one session exists. Rotate the split, drag the divider, or use arrow keys on the divider. Double-click the divider to reset.
- Rename with the pencil or double-click a tab. Your browser stores tab names and layout locally. The workspace key stays in memory.
- **Unsplit**, **Lock**, and closing the page leave sessions running. Unlock again to restore the layout. Refresh the list to discover external changes. Use the trash icon and confirm to end an individual process.
- After upgrading from the single-terminal daemon, restart it with `bun run daemon` and use the newly printed key. The existing `pikka-local` session remains available. Running processes do not survive a reboot.

### Planning and running tasks

Use **Add repository** next to the repository selector. Paste an absolute path or browse for a folder in desktop. Choose trusted Git checkouts only. Pikka remembers repository paths under your local app data. The startup folder and any paths from `PIKKA_REPOSITORIES` are also available. The selection applies to new terminals, tasks and worktree reviews. The session list and monitor still cover all running Pikka sessions on the machine.

Open **Tasks** and use **New task** to choose Claude Code or Codex, select a local base branch and describe the work. The daemon stores task metadata in `pikka-tasks.sqlite3` in the common Git directory. All worktrees of the repository share the board. Pikka encrypts task records and migrates legacy plaintext rows on first access. Windows uses [DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) for the current user. Unix uses XChaCha20-Poly1305 with a private tasks.key in local app data. Keep your account and key available when moving or restoring the database. Older backups may still contain plaintext.

- **Create task** saves a backlog item. **Run task** shows a confirmation before creating an isolated checkout at the selected branch’s latest local commit and passing the title and brief to the agent CLI. Keep secrets out of task text because command arguments may be visible to other local tools.
- Click a task title to edit it. An edit does not interrupt or message a running agent. After launch, the provider and base stay fixed. **Run again** starts a new process with the saved prompt in the existing checkout, preserving work there.
- With two or more unfinished task checkouts, **Check overlap** compares changed paths since each task launched, including untracked paths. Shared paths warrant inspection even when Git can merge them cleanly.
- Move cards between Backlog, In progress, In review and Done independently of the agent's reported state. **Terminal** focuses the live agent. **Review** opens the matching Git diff. **Request changes** moves the task to In progress. Send feedback in the terminal. Archiving only hides the card from the main board.
- After merging and stopping the agent, mark the task Done and use **Remove checkout** to clean up its directory. Cleanup requires a clean checkout with no ignored or untracked files and a branch tip already included in the daemon checkout’s HEAD. Git keeps the branch. The task remains on the board.

### Orchestrating a run

Open **Runs → New run** in a Git repository. Choose a base branch and a lead agent. **Create run** pins the current local commit. No agent starts until you confirm a launch. Each launch can use your configured CLI account and incur model charges.

1. **Launch planner** asks the lead agent to write `pikka-plan.json` in its own checkout. Use **Import planner output** to load the proposed steps, or enter steps manually. Edit the instructions and dependencies before choosing **Approve plan**. The plan accepts up to twelve steps. Dependencies are zero-based indexes of earlier steps in the JSON file.
2. **Run ready** starts up to three eligible workers in independent worktrees. Each worker gets the objective, its assignment, and accepted prerequisite snapshots and notes. Open **Terminal** to respond to prompts. Workers use your CLI's normal authorization settings. Worktrees share the machine and Git repository.
3. Inspect **Diff** and the agent's test output. **Accept handoff** records the current snapshot, including non-ignored new files, and checks the patch with `git diff --check`. Inspect for secrets first. Record what passed, failed or remains uncertain. The Git check does not run the project's test suite. The next batch needs your confirmation.
4. **Request changes** invalidates dependent results and the integration review. It leaves previous checkouts and processes intact. Stop the worker, then **Retry** to pass your feedback into its existing checkout. If Git cannot combine two handoffs, revise one worker to remove the overlap.
5. **Launch reviewer** combines all accepted work on a separate branch. The lead uses Codex read-only mode or Claude plan mode. Read the findings before choosing **Accept review** and recording your decision. This is a human attestation. Pikka does not infer approval from the terminal.
6. Use **Final review**, **Approve review**, **Merge branch**, then **Confirm merge** with the original destination checked out. **Verify merge** checks ancestry before marking the run integrated. Pikka blocks direct merges of run workers in its review UI.

Run records are encrypted in `pikka-runs.sqlite3` under the common Git directory. Git stores the base and accepted files separately under `refs/pikka/runs/`. These files, the worktrees and any CLI history are outside database encryption. Removing a run's checkout manually can prevent retries.

### Monitoring agents

Open **Monitor** in an unlocked workspace. **Live updates** uses an authenticated WebSocket to refresh the dashboard when herdr-core reports changes, including for terminals outside the current split. A periodic refresh also picks up external Git changes. If the stream disconnects, Pikka polls every three seconds and reconnects automatically. The filters cover live work, input requests, completions and failures, including up to 20 recently finished agent sessions.

- Use the pencil to label a task. This saves a local herdr-core label without sending instructions to the agent. Avoid sensitive information in labels. The monitor displays reported titles, messages, subtasks and progress when available.
- Select **Respond** or the input banner to open the requesting terminal. Turn on **Desktop alerts** and select **Test alert** to check delivery in a compatible browser. Browser throttling and system notification settings can affect delivery. Very short transitions between snapshots can be missed.
- **Lock** detaches terminals and drops the workspace key. The Rust daemon continues monitoring. A separate, in-memory credential lets the locked page receive aggregate counts only. Enabled alerts use generic wording while locked. **Mute locked alerts** silences notifications. **Disconnect** closes the summary feed on this page. Reloading or closing the page ends browser alerts. Restarting the daemon rotates both credentials.
- Codex status comes from the program's OSC 7501 reports. New Claude Code sessions also receive per-launch command hooks via `--settings`. They run `hc label` to mark working, permission, question and turn-end events. Hooks require a working shell with `hc` on its path. Existing sessions and clients without reporting may only show **Connected**. Startup and sign-in prompts may require manually checking the terminal.
- For a running Claude session, select **Watch prompts without hooks** and confirm **Start watching**. This works immediately without writing settings, reloading or relaunching. While no structured status is available, the daemon checks only that terminal’s current screen about every two seconds. It discards the text after looking for recognizable English setup, permission, question and activity controls. Estimates can miss or misclassify prompts. They never mark a turn complete or answer on your behalf. Watching continues while locked and while the page is closed. Select **Stop watching prompts** to turn it off. Restarting the daemon clears these opt-ins.
- **Connect Claude hooks** is optional for older sessions. This creates a terminal-specific `.claude/settings.local.json` if the file is absent. Existing files are never overwritten. Check `/hooks` in Claude to review the configuration. If Claude does not load the file, use **Watch prompts without hooks**. Use **Remove local hooks** before committing to remove the unchanged Pikka file.
- **Turn complete** means the agent finished a response. **Exited** means the process returned zero. Neither verifies the task's correctness. Killed sessions are **Stopped**. Inspect the changes in **Worktrees** before merging.

### Reviewing and merging

Use Git with `merge-tree --write-tree` support (tested on Git 2.45.2). Restart the daemon after upgrading and unlock with the new key.

1. Open **Worktrees** and choose an agent. Select a file for a unified diff. While the agent checkout has edits, the diff shows the combined committed, staged and unstaged changes from the launch commit. New regular files also have a preview. To merge without committing first, select **Preview working files**. This creates Git objects for all non-ignored working changes, including new files. Check for secrets before previewing. The merge uses the working copy version of partially staged files. It leaves the original agent checkout and index unchanged, so cleanup still requires a clean checkout. For submodules, commit changes separately.
2. For a clean agent checkout, the review shows what the proposed merge would change on the selected repository's currently checked-out branch. This may differ from the task’s starting branch. Use **Show changes since launch** to inspect the task independently and **Show merge preview** to return. Check the destination and commit IDs. Commit or stash outstanding changes in the destination first.
3. For conflicts, select a side, delete the path, or use **Edit merged file** for regular UTF-8 files up to 256 KiB. Remove conflict markers before approval. Edits affect the merge only. Use Git for unsupported structural conflicts.
4. Choose **Approve review** to accept the displayed preview and any conflict choices. Refreshing or leaving the review clears this selection. **Merge branch** and **Confirm merge** are separate steps. Pikka rechecks the revisions and any working snapshot, prepares a two-parent commit using Git's temporary index and `commit-tree`, then fast-forwards the local destination. This skips regular commit hooks. Use Git directly if your workflow requires them. Pikka keeps the agent worktree and never pushes the result.

Large diffs show a limited preview (256 KiB or 3,000 lines). Check truncated patches and binary files locally before merging.

## Structure

| Directory | Responsibility |
| --- | --- |
| apps/web | Next.js App Router client, statically exported to out for desktop |
| apps/desktop | Tauri 2 shell, icon source and native window configuration |
| crates/daemon | Axum and Tokio service on 127.0.0.1:4317 |
| crates/protocol | Rust wire types |
| packages/protocol | TypeScript types and runtime validation with Zod |
| protocol | Shared JSON examples checked by Rust and TypeScript tests |
| scripts/native.ts | Runs native commands with the local Windows toolchain when present |

## Verification

- `bun run typecheck` checks TypeScript.
- `bun run test` tests both sides of the protocol and the HTTP endpoint.
- `bun run build` exports the Next.js frontend.
- `bun run desktop:build` builds a release executable without an installer.

On this Windows machine, the native wrapper also supports the Microsoft SDK NuGet files extracted under `%LOCALAPPDATA%\Pikka\sdk` alongside VS 2019 Build Tools. Other machines can use a standard MSVC and Windows SDK installation.

## Protocol v1

`GET http://127.0.0.1:4317/v1/status` returns [the status payload](protocol/status.json). The daemon listens only on loopback. CORS allows the local web and Tauri origins. This public health check has no authentication.

`POST /v1/sessions` requires an allowed origin and bearer workspace key. Use action `list`, `create` with kind `shell`, `claude` or `codex`, or `stop` with the session name. The daemon limits targets to live local Pikka sessions.

`ws://127.0.0.1:4317/v1/terminal/{name}` checks the origin and requires the workspace key as the first text message. After the daemon replies with `ready`, binary messages carry terminal bytes and text messages from the client carry `[columns,rows]`. Keep the service on loopback.

## Phone and desktop relay

See the [private relay guide](apps/mesh/README.md) for the Android client, browser login, text agents and manual file sharing.

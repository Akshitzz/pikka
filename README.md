# Pikka

Bun and Cargo workspaces for a local-first coding agent workspace. The Next.js client uses Tailwind and xterm.js to attach to a persistent local shell through the Rust daemon.

## Development

Install Bun, Node.js 22, stable Rust, [herdr-core](https://herdr.dev/core/) (tested with hc 0.1.23) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for desktop. Run all commands from the repository root.

```sh
bun install --frozen-lockfile
bun run daemon
```

In a second terminal, run **one** client.

| Command | Result |
| --- | --- |
| `bun run dev` | Open http://127.0.0.1:3000/workspace/ in a browser |
| `bun run desktop` | Tauri starts the same Next.js dev server and opens a native window |

Both modes use port 3000. Paste the workspace key from the daemon console and select **Unlock workspace**. Anyone with that key and local access can control your shell. Only enter it in your own Pikka client. Restart the daemon to rotate the key.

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

By default, the daemon uses its startup directory. To make more repositories available, set `PIKKA_REPOSITORIES` to a list of absolute checkout paths before launching the daemon. Use your platform's PATH separator. For example, in PowerShell run `$env:PIKKA_REPOSITORIES = 'C:\src\api;C:\src\web'` before `bun run daemon`. Select the repository in the workspace toolbar. The selection applies to new terminals, tasks and worktree reviews. The session list and monitor still cover all running Pikka sessions on the machine.

Open **Tasks** and use **New task** to choose Claude Code or Codex, select a local base branch and describe the work. The daemon stores task metadata in `pikka-tasks.sqlite3` in the common Git directory. All worktrees of the repository share the board. The database contains plaintext task briefs and stays outside the checkout.

- **Create task** saves a backlog item. **Run task** shows a confirmation before creating an isolated checkout at the selected branch’s latest local commit and passing the title and brief to the agent CLI. Keep secrets out of task text because command arguments may be visible to other local tools.
- Click a task title to edit it. An edit does not interrupt or message a running agent. After launch, the provider and base stay fixed. **Run again** starts a new process with the saved prompt in the existing checkout, preserving work there.
- With two or more unfinished task checkouts, **Check overlap** compares changed paths since each task launched, including untracked paths. Shared paths warrant inspection even when Git can merge them cleanly.
- Move cards between Backlog, In progress, In review and Done independently of the agent's reported state. **Terminal** focuses the live agent. **Review** opens the matching Git diff. **Request changes** moves the task to In progress. Send feedback in the terminal. Archiving only hides the card from the main board.
- After merging and stopping the agent, mark the task Done and use **Remove checkout** to clean up its directory. Cleanup requires a clean checkout with no ignored or untracked files and a branch tip already included in the daemon checkout’s HEAD. Git keeps the branch. The task remains on the board.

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

1. Open **Worktrees** and choose an agent. Select a file for a unified diff. While the agent checkout has edits, the diff shows the combined committed, staged and unstaged changes from the launch commit. New regular files also have a preview. Commit the intended changes in the agent checkout, then refresh.
2. For a clean agent checkout, the review shows what the proposed merge would change on the selected repository's currently checked-out branch. This may differ from the task’s starting branch. Use **Show changes since launch** to inspect the task independently and **Show merge preview** to return. Check the destination and commit IDs. Commit or stash outstanding changes in the destination first.
3. For text conflicts, compare the destination and agent versions and select one **whole file** per conflict. To combine individual edits or resolve structural conflicts, merge the destination branch into the agent checkout with Git, resolve and commit there, then refresh.
4. Choose **Approve review** to accept the displayed preview and any conflict choices. Refreshing or leaving the review clears this selection. **Merge branch** and **Confirm merge** are separate steps. Pikka rechecks both revisions, prepares a two-parent commit using Git's temporary index and `commit-tree`, then fast-forwards the local destination. This skips regular commit hooks. Use Git directly if your workflow requires them. Pikka keeps the agent worktree and never pushes the result.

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

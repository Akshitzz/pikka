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

### Reviewing and merging

Use Git with `merge-tree --write-tree` support (tested on Git 2.45.2). Restart the daemon after upgrading and unlock with the new key.

1. Open **Worktrees** and choose an agent. Select a file for a unified diff. While the agent checkout has edits, the diff shows tracked changes from the common ancestor. Untracked files are listed by name. Commit the intended changes in the agent checkout, then refresh.
2. For a clean agent checkout, the review shows what the proposed merge would change on the branch currently checked out where the daemon runs. Check the destination and commit IDs. Commit or stash outstanding changes in that checkout first.
3. For text conflicts, compare the destination and agent versions and select one **whole file** per conflict. To combine individual edits or resolve structural conflicts, merge the destination branch into the agent checkout with Git, resolve and commit there, then refresh.
4. Choose **Merge branch** and **Confirm merge**. Pikka rechecks both revisions, prepares a two-parent commit using Git's temporary index and `commit-tree`, then fast-forwards the local destination. This skips regular commit hooks. Use Git directly if your workflow requires them. Pikka keeps the agent worktree and never pushes the result.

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

# Pikka

Bun and Cargo workspaces for a local-first coding agent workspace. The first working feature is a live connection check between the Next.js client and Rust daemon.

## Development

Install Bun, Node.js 22, stable Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Run all commands from the repository root.

```sh
bun install --frozen-lockfile
bun run daemon
```

In a second terminal, run **one** client.

| Command | Result |
| --- | --- |
| `bun run dev` | Open http://127.0.0.1:3000 in a browser |
| `bun run desktop` | Tauri starts the same Next.js dev server and opens a native window |

Both modes use port 3000. The page polls the daemon every five seconds. Stop the daemon to check the offline state. The desktop app does not manage the daemon's lifecycle.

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

`GET http://127.0.0.1:4317/v1/status` returns [the status payload](protocol/status.json). The daemon listens only on loopback. CORS allows the local web and Tauri origins. This public health check has no authentication. Add authentication and authorization before adding sensitive data, terminal control or remote access.

Terminal sessions, agent management, worktrees, device enrollment and remote transports are future work.

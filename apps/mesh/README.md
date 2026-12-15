# Pikka private relay

The test relay serves the exported Next.js client, one account and an in-memory workspace. All signed-in devices can see the same conversations, review requests and connected computers. Only use it with your own devices. Do not share your password.

## Run

1. Run `bun install` and `bun run build` in the repository root.
2. Start the local Pikka daemon with agent access enabled and owner access disabled. Grant a separate agent code for each computer using `pikka-daemon devices grant-agent <label>` with the same data directory as the daemon.
3. Set `PIKKA_PASSWORD_HASH` to the Argon2id hash of a strong random password. The default login is `pikka`. Override it with `PIKKA_LOGIN`. Never put the password or agent codes in Git.
4. Set `PIKKA_LOCAL_AGENTS` to a JSON array of triples like `[["Windows","ws://127.0.0.1:17621/v1/stream","AGENT_CODE"]]`. Use your daemon's share port. Leave it unset for a relay with only remote workers.
5. Set `PIKKA_ORIGIN=http://127.0.0.1:17780` for local testing. For the internet test use `PIKKA_TUNNEL=ngrok` with a configured ngrok client and its local API on port 4040. Set `PIKKA_NGROK_EXE` to the executable path if needed. Run `bun run mesh` and open the printed URL. Only tunnel this relay. Keep daemon ports local.
6. To connect a separate Linux or Windows computer, set `PIKKA_HUB` to the exact HTTPS origin, `PIKKA_NAME` to a unique machine name, `PIKKA_AGENT_CODE` to its local agent code and `PIKKA_SHARE_PORT` to the daemon's loopback share port. Provide the same login and `PIKKA_PASSWORD` through the worker environment and run `bun run mesh:worker`. The computer must be trusted with the login.

For a separate HTTPS proxy set `PIKKA_ORIGIN` to the public origin without a trailing slash. Preserve Host and WebSocket upgrades. The default relay port is 17780 on loopback. ngrok mode uses an ephemeral port and disables request inspection. HTTPS terminates at the proxy. The proxy and relay can read messages and files. This is not end-to-end encryption.

## Connect

Open the URL in a desktop or phone browser. Choose a recognizable device name. Select a computer and send a short question in Chat. Use the sidebar to resume the same conversation on another device. The agent receives up to four recent exchanges within a 3900-byte prompt budget. Tasks queues work for a person to copy into a local coding agent. It does not execute commands, edit files or publish code.

Keep both clients open for Files. Choose the recipient and select a file, or ask another device to choose one. The recipient must accept within five minutes. Files are limited to 8 MiB and each accepted download works once.

For Android, use Java 21, Gradle 9.1 and Android SDK 35. Set ANDROID_HOME and run `gradle -p apps/android assembleDebug`. In a signed-in phone browser open the sidebar and tap Download Android APK. This is a debug build for testing. Paste the same HTTPS address in the app and sign in separately. Back opens the server chooser.

Sign out revokes that browser session. Sessions expire after 24 hours or when the relay stops. Ctrl+C stops the relay. Chats, pending tasks and transfers disappear when the relay exits. Local agent grants expire separately.

Run `bun test apps/mesh` for the loopback integration test. It needs port 18779 free.

## Session workspace

Select a host, then choose Ask or Build site. Use the plus button to return to the host list. Open another session from the tab strip, or pin one beside the current session on a wide desktop.

A site holds up to 2800 bytes of JSON for index.html, style.css, app.js and README.md. Download files before closing the session or stopping the relay. Hand off a copy creates an independent session with the current files. The selected provider receives their contents on your next request. Source is displayed as text. This mode has no Git or desktop filesystem access.

Codex uses the local daemon. Optional relay-side providers are disabled by default. Set PIKKA_MESH_CLAUDE=1 for a signed-in Claude CLI with tools disabled, or PIKKA_MESH_ROUTER=1 with OPENROUTER_API_KEY and PIKKA_ROUTER_MODEL for OpenRouter. Each enabled relay provider appears as a separate choice in the computer menu and allows eight requests per relay lifetime. Requests can incur provider charges.

## Build and publish a private Next.js project

The Next.js project card runs a separate, single-use workflow on the computer running the relay. It needs a locally configured Codex text bridge, Node, Bun, Git with an author configured and GitHub CLI signed into the intended personal account. The folder and repository must both be new. Each signed-in client can start the one authorized job, so only enable it for an account you control.

1. Follow the relay setup above. In the host environment set `PIKKA_NEXT_HOST` to the exact name of one connected `PIKKA_LOCAL_AGENTS` entry. The builder and GitHub CLI run on the relay computer even if the Codex text agent is in WSL.
2. Set `PIKKA_NEXT_REPO` to the exact personal GitHub destination such as `myaccount/my-new-demo`. The project slug starts with a lowercase letter and contains up to 56 lowercase letters, digits or hyphens. Omit this variable to disable publication. Start the updated relay with `bun run mesh`.
3. In the current web client or Android 0.3, open Workspace using the plus button. Check the displayed machine and destination. Enter a heading and a brief for the subtitle, then select **Build and publish privately** once.
4. Monitor progress in Workspace. The relay makes a new folder under `~/PikkaProjects`, installs locked dependencies with lifecycle scripts disabled, builds a fixed Next.js and Tailwind template and verifies its exported heading. Only the subtitle comes from Codex. Both inputs are plain text. The relay commits the source on main, creates a private GitHub repository and checks its visibility and remote commit before showing a link.

The workflow accepts no remote shell commands, source files, destination overrides or GitHub credentials. It never force pushes. If a stage fails, inspect the existing folder and repository before proceeding. Partial work is preserved. Stopping the relay clears progress but leaves files and repositories in place. A new destination needs a new host authorization. Uploading source to GitHub does not deploy the website.

## Resume a private project for heading edits

To edit an existing Pikka Next.js site, set `PIKKA_NEXT_EDITS=heading` on the relay host alongside `PIKKA_NEXT_HOST` and `PIKKA_NEXT_REPO`. Start the updated relay with the same local Codex bridge. This mode takes the place of new-project creation. It loads the current heading and Git revision from the existing clean checkout under `~/PikkaProjects`. Every signed-in device can request successive heading edits to that one site while enabled. Remove the edit setting and restart to disable it.

In Workspace on the web or Android 0.4, open the Next.js project card and enter the new heading or an instruction such as “Change the heading from Pikka Works to Pikka Overpowered and push to GitHub”. Check the preview, then tap **Build and push to GitHub**. The regular chat remains text-only.

Codex returns a single heading. Pikka checks that it matches the requested text, compares the site with its original template, builds a candidate in a temporary folder, checks GitHub and local main again and commits only the heading field and matching README title. It verifies that the private remote points to the new commit. The source and commit persist across restarts. After a failure inspect the checkout and GitHub before restarting. No other files or commands can be selected in this mode.

## Generate and review code changes

The workspace coding panel accepts free-form requests across a host-selected group of source files. Use a clean local clone on main under `~/PikkaProjects/<repo-name>`. Git must have an author name and email. Set these variables before starting the updated relay, alongside the normal login and local Codex bridge settings.

| Setting | Example | Effect |
| --- | --- | --- |
| `PIKKA_CODE_REPO` | `Akshitzz/pikka-demo` | Enables coding for this project. Omit to disable. |
| `PIKKA_CODE_HOST` | `Windows` | Matches one local Codex bridge. The checkout belongs on the relay host. |
| `PIKKA_CODE_FILES` | `["app/page.jsx","app/CopyTitle.jsx"]` | Files shared with Codex. A missing path allows the creation of that file. |
| `PIKKA_CODE_PUBLISH` | `private` | Optional. Enables a reviewed push to a separate branch in the named private GitHub repository. Otherwise saves locally. |

Use only with your own devices. Anyone signed into this relay can see the proposed changes and save them. Select source files without secrets. The relay sends those files and your task to Codex. The first version accepts up to 10 paths, 3400 bytes per input file and 3900 bytes for the combined prompt, including JSON and instructions. The task field accepts 1000 characters.

In Workspace on Android 0.5 or the web, describe the change and choose **Generate changes**. Inspect the diff. Discard it, save locally, or use the configured private push. Review expires after 15 minutes. Each task starts at the main revision loaded at relay startup and creates a separate codex/pikka branch. Restart the relay after advancing main.

Pikka checks allowed paths, Git whitespace, JavaScript and TypeScript syntax, and JSON structure. It does not run proposed programs, builds or tests. Review dependencies and any CI workflows before pushing. A private push checks the active GitHub account, origin, repository visibility and main revision. Check the local branch if publication fails.

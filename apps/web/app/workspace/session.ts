export const host = "127.0.0.1:4317";
export type Session = {
  id: string;
  name: string;
  agent: string;
  cwd: string;
  branch?: string | null;
};
export type Worktree = { name: string; path: string; branch: string };
export type Changes = {
  base: string;
  stat: string;
  untracked: string[];
  total: number;
};
export type Snapshot = {
  sessions: Session[];
  created: string | null;
  worktrees?: Worktree[];
};
export type Kind = "shell" | "claude" | "codex";
type Action =
  | { action: "list" }
  | { action: "create"; kind: Kind }
  | { action: "stop"; name: string };
export function manage(key: string, action: Action): Promise<Snapshot> {
  return request(key, action);
}
export function changes(key: string, name: string): Promise<Changes> {
  return request(key, { action: "changes", name });
}
async function request(
  key: string,
  action: Action | { action: "changes"; name: string },
) {
  const res = await fetch("http://" + host + "/v1/sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
    },
    body: JSON.stringify(action),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error("Invalid workspace key.");
    if (res.status === 409) throw new Error(await res.text());
    if (action.action === "changes")
      throw new Error(
        "Could not read this checkout. Refresh the workspace and check the daemon console.",
      );
    if (res.status === 404)
      throw new Error(
        action.action === "list"
          ? "Restart bun run daemon to enable multiple sessions."
          : "Session has already ended. Refresh the list.",
      );
    throw new Error("Session request failed. Check the daemon console.");
  }
  return res.json();
}

export type Layout = {
  panes: string[];
  focus: number;
  vertical: boolean;
  ratio: number;
  aliases: Record<string, string>;
};
export const initial: Layout = {
  panes: [],
  focus: 0,
  vertical: false,
  ratio: 50,
  aliases: {},
};
export function reconcile(layout: Layout, sessions: Session[]): Layout {
  const live = new Set(sessions.map((s) => s.name));
  const panes = layout.panes.filter((name) => live.has(name));
  if (!panes.length && sessions[0]) panes.push(sessions[0].name);
  return {
    ...layout,
    panes,
    focus: panes.length === 2 ? layout.focus : 0,
    aliases: Object.fromEntries(
      Object.entries(layout.aliases).filter(([name]) => live.has(name)),
    ),
  };
}
export function select(layout: Layout, name: string): Layout {
  const panes = [...layout.panes];
  const found = panes.indexOf(name);
  if (found >= 0) return { ...layout, focus: found };
  panes[layout.focus] = name;
  return { ...layout, panes };
}
export function split(layout: Layout, name: string): Layout {
  const active = layout.panes[layout.focus];
  if (!active || active === name) return select(layout, name);
  return { ...layout, panes: [active, name], focus: 1, ratio: 50 };
}
export function title(s: Session) {
  const label = s.name.startsWith("pikka-claude-")
    ? "Claude Code"
    : s.name.startsWith("pikka-codex-")
      ? "Codex"
      : "Shell";
  return label + " · " + s.id;
}

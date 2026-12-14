import type { Agent } from "./activity";
export const host = "127.0.0.1:4317";
export type Session = {
  id: string;
  name: string;
  agent: string;
  cwd: string;
  branch?: string | null;
};
export type Worktree = { name: string; path: string; branch: string };
export type Revision = {
  repository?: string;
  sinceLaunch: boolean;
  launch: string;
  source: string;
  tip: string;
  captured: boolean;
  target: string;
  agent: string;
  destination: string;
  result: string;
  dirty: boolean;
};
export type Change = {
  path: string;
  added: number | null;
  removed: number | null;
  conflict?: boolean;
  relocated?: boolean;
  untracked?: boolean;
};
export type Review = {
  snapshot: Revision;
  files: Change[];
  base: string;
  blocked: string;
  supported: boolean;
};
export type Patch = { text: string; truncated: boolean; editable?: string };
export type Choices = Record<
  string,
  "target" | "agent" | "delete" | "preserve" | { text: string }
>;
type ReviewAction =
  | {
      action: "review";
      name: string;
      sinceLaunch: boolean;
      includeWorking: boolean;
    }
  | { action: "patch"; name: string; snapshot: Revision; path: string }
  | { action: "merge"; name: string; snapshot: Revision; choices: Choices };
export type Snapshot = {
  repository?: string;
  repositories?: string[];
  tasks?: Board | null;
  summaryToken?: string;
  sessions: Session[];
  agents?: Agent[];
  created: string | null;
  worktrees?: Worktree[];
};
export type Kind = "shell" | "claude" | "codex";
export type Stage = "backlog" | "active" | "review" | "done" | "archived";
export type Details = {
  title: string;
  brief: string;
  kind: "claude" | "codex";
  base: string;
};
export type Task = Details & {
  id: string;
  rev: number;
  stage: Stage;
  name: string | null;
  removed: boolean;
};
export type Board = {
  current: string;
  repository: string;
  branches: string[];
  items: Task[];
};
type Version = Pick<Task, "id" | "rev">;
export type TaskAction =
  | { action: "newTask"; details: Details }
  | (Version &
      (
        | { action: "editTask"; details: Details }
        | { action: "moveTask"; stage: Stage }
        | { action: "runTask" | "removeCheckout" }
      ));
export type Action =
  | TaskAction
  | { action: "pipeline"; op: string; [key: string]: unknown }
  | { action: "addRepository"; path: string }
  | { action: "list" }
  | { action: "watchPrompts"; id: string; name: string; enabled: boolean }
  | { action: "installHooks" | "removeHooks"; name: string; id: string }
  | { action: "task"; name: string; task: string }
  | { action: "create"; kind: Kind }
  | { action: "stop"; name: string };
export function manage(
  key: string,
  action: Action,
  repository?: string,
): Promise<Snapshot> {
  return request(key, action, repository);
}
export function pipeline(
  key: string,
  repository: string | undefined,
  op: string,
  data: Record<string, unknown> = {},
) {
  return request(key, { ...data, action: "pipeline", op }, repository);
}
export function review(
  key: string,
  name: string,
  repository?: string,
  sinceLaunch = false,
  includeWorking = false,
): Promise<Review> {
  return request(
    key,
    { action: "review", name, sinceLaunch, includeWorking },
    repository,
  );
}
export function patch(
  key: string,
  name: string,
  snapshot: Revision,
  path: string,
): Promise<Patch> {
  return request(
    key,
    { action: "patch", name, snapshot, path },
    snapshot.repository,
  );
}
export function merge(
  key: string,
  name: string,
  snapshot: Revision,
  choices: Choices,
): Promise<{ commit: string; destination: string }> {
  return request(
    key,
    { action: "merge", name, snapshot, choices },
    snapshot.repository,
  );
}
async function request(
  key: string,
  action: Action | ReviewAction,
  repository?: string,
) {
  const res = await fetch("http://" + host + "/v1/sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
    },
    body: JSON.stringify({ ...action, repository }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error("Invalid workspace key.");
    if (res.status === 409) throw new Error(await res.text());
    if (res.status === 400 && action.action === "review")
      throw new Error(
        "Restart bun run daemon and unlock with the new key to enable code review.",
      );
    if (["review", "patch", "merge"].includes(action.action))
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

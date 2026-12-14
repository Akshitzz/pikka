import { expect, test } from "bun:test";
import { initial, reconcile, select, split } from "./session";

const sessions = ["claude", "codex", "shell"].map((name, i) => ({
  name,
  id: "t" + i,
  agent: name,
  cwd: ".",
}));

test("switches only the focused pane and never duplicates a visible session", () => {
  const pair = split(select(initial, "claude"), "codex");
  expect(pair.panes).toEqual(["claude", "codex"]);
  expect(select(pair, "shell").panes).toEqual(["claude", "shell"]);
  const first = select(pair, "claude");
  expect(first.panes).toEqual(pair.panes);
  expect(first.focus).toBe(0);
  expect(select(first, "shell").panes).toEqual(["shell", "codex"]);
});

test("stopping one process preserves its sibling and clears stale tab names", () => {
  const layout = {
    ...split(select(initial, "claude"), "codex"),
    aliases: { claude: "Frontend", codex: "Tests" },
  };
  expect(reconcile(layout, sessions)).toEqual(layout);
  const remaining = reconcile(layout, sessions.slice(1));
  expect(remaining.panes).toEqual(["codex"]);
  expect(remaining.focus).toBe(0);
  expect(remaining.aliases).toEqual({ codex: "Tests" });
  expect(reconcile(remaining, []).panes).toEqual([]);
  expect(reconcile(remaining, sessions.slice(2)).panes).toEqual(["shell"]);
});

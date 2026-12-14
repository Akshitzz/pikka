import { test, expect } from "bun:test";
import {
  groups,
  newlyBlocked,
  statusLabel,
  elapsed,
  type Agent,
} from "./activity";
const agent: Agent = {
  id: "t1",
  name: "pikka-codex-a",
  app: "Codex",
  live: true,
  state: "working",
  turn: 0,
  task: "Fix tests",
  message: "",
  started: 1000,
  changed: null,
  exitCode: null,
  reason: null,
  progress: null,
  kind: "",
  tasks: [],
};
const waiting: Agent = { ...agent, state: "blocked", kind: "permission" };
test("one input alert per request, rearmed after resuming or a new turn", () => {
  expect(newlyBlocked([agent], [waiting])).toEqual([waiting]);
  expect(newlyBlocked([waiting], [{ ...waiting, message: "update" }])).toEqual(
    [],
  );
  expect(newlyBlocked([waiting], [{ ...waiting, turn: 1 }])).toHaveLength(1);
  expect(newlyBlocked([waiting], [{ ...waiting, id: "t2" }])).toHaveLength(1);
  expect(
    newlyBlocked([waiting], [{ ...waiting, live: false, state: "stopped" }]),
  ).toEqual([]);
  expect(statusLabel(waiting)).toBe("Permission requested");
});
test("idle and stopped sessions never count as completed work", () => {
  const totals = groups([
    agent,
    { ...agent, state: "idle" },
    { ...agent, state: "stopped", live: false },
    { ...agent, state: "done" },
    { ...agent, state: "error", live: false },
    waiting,
  ]);
  expect(totals.ordered[0]).toEqual(waiting);
  expect(totals.completed).toHaveLength(1);
  expect(totals.running).toHaveLength(1);
  expect(totals.failed).toHaveLength(1);
  expect(elapsed(3605000)).toBe("1h 0m");
});

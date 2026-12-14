export type AgentState =
  | "live"
  | "idle"
  | "working"
  | "blocked"
  | "done"
  | "error"
  | "exited"
  | "stopped";
export type Agent = {
  watching?: boolean;
  estimated?: boolean;
  unavailable?: boolean;
  hooks?: "local" | "existing" | "available";
  id: string;
  name: string;
  app: string;
  live: boolean;
  state: AgentState;
  task: string;
  message: string;
  progress: number | null;
  kind: string;
  started: number;
  changed: number | null;
  turn: number;
  exitCode: number | null;
  reason: string | null;
  tasks: {
    title: string;
    state: string;
    message: string;
    progress: number | null;
    kind: string;
  }[];
};
export const labels: Record<AgentState, string> = {
  live: "Connected",
  idle: "Idle",
  working: "Working",
  blocked: "Needs input",
  done: "Turn complete",
  error: "Failed",
  exited: "Exited",
  stopped: "Stopped",
};
export function statusLabel(agent: Agent) {
  if (agent.estimated) {
    if (agent.kind === "setup") return "Setup prompt · estimated";
    return labels[agent.state] + " · estimated";
  }
  if (agent.state === "blocked") {
    if (agent.kind === "permission") return "Permission requested";
    if (agent.kind === "auth") return "Sign-in needed";
    if (agent.kind === "question") return "Question waiting";
  }
  if (!agent.live && agent.state !== "stopped" && agent.exitCode != null)
    return labels[agent.state] + " · exit " + agent.exitCode;
  return labels[agent.state];
}
export function newlyBlocked(previous: Agent[], agents: Agent[]) {
  return agents.filter(
    (a) =>
      a.live &&
      a.state === "blocked" &&
      !previous.some(
        (p) =>
          p.id === a.id &&
          p.name === a.name &&
          p.started === a.started &&
          p.state === "blocked" &&
          p.kind === a.kind &&
          p.turn === a.turn,
      ),
  );
}
export function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m";
  if (seconds < 86400)
    return (
      Math.floor(seconds / 3600) +
      "h " +
      Math.floor((seconds % 3600) / 60) +
      "m"
    );
  return Math.floor(seconds / 86400) + "d";
}
export function groups(agents: Agent[]) {
  const live = agents.filter((a) => a.live);
  const waiting = live.filter((a) => a.state === "blocked");
  const running = live.filter((a) => a.state === "working");
  const completed = agents.filter(
    (a) => a.state === "done" || a.state === "exited",
  );
  const failed = agents.filter((a) => a.state === "error");
  const ordered = [
    ...waiting,
    ...running,
    ...live.filter((a) => a.state !== "blocked" && a.state !== "working"),
    ...agents.filter((a) => !a.live),
  ];
  return { ordered, waiting, running, completed, failed };
}

import { useEffect, useRef, useState } from "react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowUpRight,
  Bell,
  BellOff,
  Check,
  CircleAlert,
  GitBranch,
  Pencil,
  RefreshCw,
  SquareTerminal,
  X,
} from "lucide-react";
import { SiClaude } from "@icons-pack/react-simple-icons";
import {
  elapsed,
  groups,
  labels,
  newlyBlocked,
  statusLabel,
  type Agent,
  type AgentState,
} from "./activity";
import type { Worktree } from "./session";

const button =
  "rounded-md px-3 py-2 text-xs font-medium hover:bg-white/10 disabled:opacity-50";
const tone: Record<AgentState, string> = {
  live: "text-zinc-300",
  idle: "text-zinc-400",
  working: "text-sky-300",
  blocked: "text-amber-300",
  done: "text-emerald-300",
  exited: "text-emerald-300",
  error: "text-rose-300",
  stopped: "text-zinc-400",
};
type Props = {
  alerts: boolean;
  enable: (value: boolean) => void;
  watch?: (agent: Agent, enabled: boolean) => Promise<void>;
  agents: Agent[];
  trees: Worktree[];
  open: (name: string) => void;
  stale: boolean;
  streaming: boolean;
  busy: boolean;
  refresh: () => void;
  save: (name: string, task: string) => Promise<void>;
  hooks: (agent: Agent, install: boolean) => Promise<void>;
};
export function Monitor({
  alerts,
  enable,
  watch,
  agents,
  trees,
  open,
  stale,
  streaming,
  busy,
  refresh,
  save,
  hooks,
}: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const [filter, setFilter] =
    useState<keyof ReturnType<typeof groups>>("ordered");
  const all = groups(agents);
  const [confirmWatch, setConfirmWatch] = useState("");
  const [notice, setNotice] = useState("");
  const previous = useRef(agents);
  const [editing, edit] = useState("");
  const [confirmHooks, confirm] = useState("");
  const [error, setError] = useState("");
  const shown = useRef(new Map<string, Notification>());
  const test = useRef<Notification | null>(null);
  const [now, tick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (modal.current?.open) tick(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  function testAlert() {
    if (isTauri()) {
      void invoke("native_alert", { test: true })
        .then(() => setNotice("Sent a test alert to the operating system."))
        .catch(() => setNotice("Unable to send a native alert."));
      return;
    }
    try {
      test.current?.close();
      const n = new Notification("Pikka · Test alert", {
        body: "Agent alerts are enabled for this workspace.",
        tag: "pikka-test",
      });
      test.current = n;
      setNotice("Waiting for the browser to show the test alert…");
      const timeout = window.setTimeout(() => {
        if (test.current === n)
          setNotice(
            "The browser hasn’t confirmed delivery. Check system notification settings.",
          );
      }, 10000);
      n.onclose = () => window.clearTimeout(timeout);
      n.onshow = () => {
        window.clearTimeout(timeout);
        setNotice(
          "Browser confirmed the test alert. If you didn’t see it, check system notification settings.",
        );
        window.setTimeout(() => n.close(), 6000);
      };
      n.onerror = () => {
        window.clearTimeout(timeout);
        setNotice(
          "The browser couldn’t show the alert. Check notification permissions.",
        );
      };
    } catch {
      setNotice("This client supports in-app alerts only.");
    }
  }
  const supported = isTauri() || typeof Notification !== "undefined";
  const jump = (name: string) => {
    modal.current?.close();
    open(name);
  };
  async function toggle() {
    setNotice("");
    if (alerts) {
      test.current?.close();
      enable(false);
      return;
    }
    try {
      if (isTauri() || (await Notification.requestPermission()) === "granted")
        enable(true);
      else
        setNotice(
          "Desktop alerts are off. Allow notifications in your browser settings to enable them.",
        );
    } catch {
      setNotice("This client supports in-app alerts only.");
    }
  }
  useEffect(() => {
    const requests = newlyBlocked(previous.current, agents);
    previous.current = agents;
    for (const [id, n] of shown.current) {
      if (
        !alerts ||
        !agents.some((a) => a.id === id && a.state === "blocked")
      ) {
        n.close();
        shown.current.delete(id);
      }
    }
    if (!alerts || stale) return;
    if (isTauri()) {
      if (requests.length)
        void invoke("native_alert", { test: false }).catch(() =>
          setNotice("Unable to send a native alert."),
        );
      return;
    }
    for (const a of requests) {
      try {
        const n = new Notification("Pikka · " + a.app + " needs input", {
          body: statusLabel(a) + " · " + a.id,
          tag: "pikka-" + a.id,
        });
        n.onerror = () => {
          setNotice("Desktop alert failed. Check notification permissions.");
          enable(false);
        };
        n.onclick = () => {
          window.focus();
          jump(a.name);
          n.close();
        };
        shown.current.set(a.id, n);
      } catch {
        enable(false);
        setNotice("Desktop alerts are unavailable. In-app alerts remain on.");
      }
    }
  }, [agents, alerts, stale]);
  useEffect(() => {
    const current = shown.current;
    return () => {
      test.current?.close();
      for (const n of current.values()) n.close();
      current.clear();
    };
  }, []);
  const counts = [
    ["ordered", "All agents", "text-zinc-100"],
    ["running", "Working", "text-sky-300"],
    ["waiting", "Needs input", "text-amber-300"],
    ["completed", "Completed", "text-emerald-300"],
    ["failed", "Failed", "text-rose-300"],
  ] as const;
  return (
    <>
      <button
        className={
          button +
          " " +
          (all.waiting.length
            ? "bg-amber-400/10 text-amber-200"
            : "text-zinc-200")
        }
        onClick={() => {
          setFilter("ordered");
          modal.current?.showModal();
        }}
      >
        <Activity size={15} />
        Monitor
        <span className="font-mono text-xs">
          {all.waiting.length
            ? all.waiting.length + " waiting"
            : all.running.length + " working"}
        </span>
      </button>
      <dialog
        ref={modal}
        aria-label="Agent monitor"
        onClose={() => {
          edit("");
          confirm("");
          setConfirmWatch("");
          setError("");
        }}
        className="w-[min(94vw,61rem)] max-h-[88dvh] overflow-auto rounded-xl border border-solid border-white/15 bg-[#141416] p-0 text-sm text-zinc-100 shadow-2xl backdrop:bg-black/70"
      >
        <div className="sticky top-0 z-10 border-0 border-b border-solid border-white/10 bg-[#19191c] p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Activity size={19} className="text-orange-400" />
            <h2 className="m-0 mr-auto text-lg font-semibold tracking-tight">
              Agent monitor
            </h2>
            {supported && (
              <button
                className={
                  button +
                  " order-last sm:order-none " +
                  (alerts ? "text-emerald-300" : "text-zinc-300")
                }
                aria-pressed={alerts}
                onClick={toggle}
              >
                {alerts ? <Bell size={14} /> : <BellOff size={14} />}Desktop
                alerts {alerts ? "on" : "off"}
              </button>
            )}
            {alerts && (
              <button
                className={button + " order-last sm:order-none text-orange-300"}
                onClick={testAlert}
              >
                Test alert
              </button>
            )}
            <button
              aria-label="Refresh monitor"
              className={button}
              disabled={busy}
              onClick={refresh}
            >
              <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
            </button>
            <button
              aria-label="Close monitor"
              className={button}
              onClick={() => modal.current?.close()}
            >
              <X size={17} />
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-zinc-400">
            <span
              className={
                "size-1.5 rounded-full " +
                (stale ? "bg-amber-400" : "bg-emerald-400")
              }
            />
            {stale
              ? "Updates paused · retrying"
              : streaming
                ? "Live updates"
                : "Polling · 3s"}{" "}
            · {agents.filter((a) => a.live).length} live
          </div>
          {(notice || error) && (
            <p role="status" className="mb-0 text-xs text-amber-200">
              {error || notice}
            </p>
          )}
          <div className="mt-4 grid grid-cols-3 gap-1.5 sm:grid-cols-5 sm:gap-3">
            {counts.map(([id, label, color]) => (
              <button
                key={id}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={
                  "flex-col items-start gap-1 rounded-lg border border-solid p-2 text-left hover:bg-white/10 sm:p-3 " +
                  (filter === id
                    ? "border-orange-400/60 bg-orange-400/5"
                    : "border-white/10 bg-white/[.02]")
                }
              >
                <span className="text-xs text-zinc-300">{label}</span>
                <span className={"text-xl font-medium tabular-nums " + color}>
                  {all[id].length}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="divide-x-0">
          {all[filter].length === 0 && (
            <div className="p-10 text-center text-zinc-400">
              {agents.length
                ? "No agents match this filter."
                : "Launch Claude Code or Codex to follow a task here."}
            </div>
          )}
          {all[filter].map((a) => {
            const branch = trees.find((t) => t.name === a.name)?.branch;
            const duration = elapsed(
              (a.live ? now : (a.changed ?? a.started)) - a.started,
            );
            return (
              <article
                key={a.id}
                className={
                  "grid items-start gap-3 border-0 border-b border-solid border-white/10 p-4 sm:grid-cols-[11rem_minmax(0,1fr)_9rem] sm:p-5 " +
                  (a.state === "blocked" ? "bg-amber-400/5" : "")
                }
              >
                <div className="flex flex-wrap items-center gap-2 sm:block">
                  <div className="flex items-center gap-2 font-semibold">
                    {a.app === "Claude Code" ? (
                      <SiClaude size={16} color="#ff875a" />
                    ) : (
                      <SquareTerminal size={16} color="#91b6ff" />
                    )}
                    {a.app}
                    <span className="font-mono text-xs font-normal text-zinc-500">
                      {a.id}
                    </span>
                  </div>
                  <div
                    className={
                      "flex items-center gap-1.5 text-xs sm:mt-2 " +
                      tone[a.state]
                    }
                  >
                    <i
                      className={
                        "size-1.5 rounded-full bg-current " +
                        (a.state === "working"
                          ? "motion-safe:animate-pulse"
                          : "")
                      }
                    />
                    {statusLabel(a)}
                  </div>
                </div>
                <div className="min-w-0">
                  {editing === a.id && a.live ? (
                    <form
                      className="flex gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const task = String(
                          new FormData(e.currentTarget).get("task") ?? "",
                        );
                        setError("");
                        try {
                          await save(a.name, task);
                          edit("");
                        } catch (e) {
                          setError(
                            e instanceof Error
                              ? e.message
                              : "Could not save task.",
                          );
                        }
                      }}
                    >
                      <input
                        aria-label="Task label"
                        placeholder="Name this task"
                        autoFocus
                        name="task"
                        defaultValue={a.task}
                        maxLength={100}
                        className="min-w-0 flex-1 rounded border border-solid border-zinc-600 bg-zinc-900 p-2 text-sm text-zinc-100"
                      />
                      <button
                        aria-label="Save task label"
                        disabled={busy}
                        className={button + " text-emerald-300"}
                      >
                        <Check size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel editing"
                        onClick={() => edit("")}
                      >
                        <X size={15} />
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          "truncate font-medium " +
                          (a.task ? "" : "text-zinc-400")
                        }
                        title={a.task}
                      >
                        {a.task ||
                          (a.live
                            ? "Untitled task"
                            : a.reason === "killed"
                              ? "Stopped by user"
                              : a.reason === "stopped_by_restart"
                                ? "Runtime restarted"
                                : "Session ended")}
                      </span>
                      {a.live && (
                        <button
                          aria-label={"Edit task for " + a.id}
                          title="Edit task label"
                          className="p-1 text-zinc-400 hover:text-white"
                          onClick={() => edit(a.id)}
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                    </div>
                  )}
                  {a.message && (
                    <div className="mt-1 break-words text-xs leading-relaxed text-zinc-300">
                      {a.message}
                    </div>
                  )}
                  {a.state === "live" && !a.watching && (
                    <p className="my-1 text-xs text-zinc-400">
                      Waiting for an agent status report
                    </p>
                  )}
                  {a.live && a.app === "Claude Code" && watch && (
                    <div className="my-2 text-xs leading-relaxed text-zinc-300">
                      {a.watching && (
                        <p className="mb-1 mt-0 text-zinc-400">
                          {a.unavailable
                            ? "Visible screen unavailable. Retrying…"
                            : a.estimated
                              ? "Estimated from Claude’s visible controls."
                              : a.state === "live"
                                ? "Watching for recognizable prompts."
                                : "Agent reporting active. Screen checks paused."}
                        </p>
                      )}
                      {confirmWatch === a.id && !a.watching ? (
                        <div className="rounded bg-white/5 p-2">
                          Check this terminal’s visible screen locally every two
                          seconds, including while locked? Pikka discards the
                          text after each check. Estimates may miss prompts.
                          <div className="mt-2 flex gap-3">
                            <button
                              disabled={busy}
                              className="text-orange-300"
                              onClick={async () => {
                                setError("");
                                try {
                                  await watch(a, true);
                                  setConfirmWatch("");
                                } catch (e) {
                                  setError(
                                    e instanceof Error
                                      ? e.message
                                      : "Could not watch prompts.",
                                  );
                                }
                              }}
                            >
                              Start watching
                            </button>
                            <button onClick={() => setConfirmWatch("")}>
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          disabled={busy}
                          className="text-orange-300 hover:underline"
                          onClick={async () => {
                            if (!a.watching) {
                              setConfirmWatch(a.id);
                              return;
                            }
                            try {
                              await watch(a, false);
                            } catch (e) {
                              setError(
                                e instanceof Error
                                  ? e.message
                                  : "Could not stop watching.",
                              );
                            }
                          }}
                        >
                          {a.watching
                            ? "Stop watching prompts"
                            : "Watch prompts without hooks"}
                        </button>
                      )}
                    </div>
                  )}
                  {a.hooks === "existing" && (
                    <p className="my-1 text-xs text-amber-200">
                      Existing local settings preserved.
                    </p>
                  )}
                  {(a.hooks === "available" || a.hooks === "local") && (
                    <div className="my-2 text-xs leading-relaxed text-zinc-300">
                      {a.hooks === "local" && a.live && a.state === "live" && (
                        <p className="my-1">
                          Waiting for Claude to load hooks. Check{" "}
                          <code>/hooks</code> if updates don’t appear.
                        </p>
                      )}
                      {confirmHooks === a.id ? (
                        <div className="rounded bg-white/5 p-2">
                          {a.hooks === "available"
                            ? "Create .claude/settings.local.json in this checkout? It runs hc label for this terminal only. Claude may ask you to review the hooks."
                            : "Remove Pikka’s unchanged .claude/settings.local.json from this checkout?"}
                          <div className="mt-1 flex gap-2">
                            <button
                              disabled={busy}
                              className={button + " text-orange-300"}
                              onClick={async () => {
                                setError("");
                                try {
                                  await hooks(a, a.hooks === "available");
                                  confirm("");
                                } catch (e) {
                                  setError(
                                    e instanceof Error
                                      ? e.message
                                      : "Could not change hooks.",
                                  );
                                }
                              }}
                            >
                              Confirm
                            </button>
                            <button
                              className={button}
                              onClick={() => confirm("")}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className="text-orange-300 hover:underline"
                          onClick={() => confirm(a.id)}
                        >
                          {a.hooks === "available"
                            ? "Connect Claude hooks"
                            : "Remove local hooks"}
                        </button>
                      )}
                    </div>
                  )}
                  {branch && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-400">
                      <GitBranch size={12} />
                      <code className="truncate" title={branch}>
                        {branch}
                      </code>
                    </div>
                  )}
                  {a.progress !== null && a.live && (
                    <div className="mt-2 flex items-center gap-2 text-xs text-sky-300">
                      <progress
                        max={100}
                        value={a.progress}
                        className="h-1.5 w-full accent-sky-400"
                      />
                      {a.progress}%
                    </div>
                  )}
                  {a.tasks.map((t, i) => (
                    <div
                      key={i}
                      className="mt-2 flex items-center gap-2 text-xs text-zinc-300"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {t.title || t.message || "Subtask"}
                      </span>
                      <span className="text-zinc-400">
                        {labels[t.state as AgentState] ?? "Active"}{" "}
                        {t.progress != null && t.progress + "%"}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  {a.live && (
                    <button
                      className={
                        button +
                        " " +
                        (a.state === "blocked"
                          ? "bg-amber-300 text-black hover:bg-amber-200"
                          : "bg-white/5")
                      }
                      onClick={() => jump(a.name)}
                    >
                      {a.state === "blocked" ? "Respond" : "Open terminal"}
                      <ArrowUpRight size={13} />
                    </button>
                  )}
                  <span
                    className="text-xs tabular-nums text-zinc-400"
                    title={new Date(a.started).toLocaleString()}
                  >
                    {a.live
                      ? duration + " elapsed"
                      : a.changed
                        ? elapsed(now - a.changed) + " ago · " + duration
                        : "Ended"}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
        <p className="m-0 p-4 text-xs leading-relaxed text-zinc-400">
          Showing live agents and up to 20 recent sessions. Completed includes
          finished turns and clean exits. Task labels are for tracking only.
        </p>
      </dialog>
    </>
  );
}

export function InputNotice({
  agents,
  open,
}: {
  agents: Agent[];
  open: (name: string) => void;
}) {
  const waiting = agents.filter((a) => a.live && a.state === "blocked");
  return (
    <div role="status" aria-live="polite" className="shrink-0 overflow-x-auto">
      {waiting.length > 0 && (
        <div className="flex w-max min-w-full items-center gap-3 bg-amber-400/10 px-4 py-2 text-xs text-amber-200">
          <CircleAlert size={15} />
          Needs input
          {waiting.map((a) => (
            <button
              className="rounded bg-amber-300/10 px-2 py-1 hover:bg-amber-300/20"
              key={a.id}
              onClick={() => open(a.name)}
            >
              {a.app} · {a.id} · {statusLabel(a)}
              <ArrowUpRight size={13} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  Columns2,
  Rows2,
  Lock,
  Plus,
  RefreshCw,
  SquareTerminal,
  Terminal,
  X,
} from "lucide-react";
import { SiClaude } from "@icons-pack/react-simple-icons";
import {
  initial,
  manage,
  reconcile,
  select,
  split,
  title,
  type Kind,
  type Action,
  type Layout,
  type Session,
  type Snapshot,
} from "./session";
import { Worktrees } from "./worktrees";
import { Tasks } from "./tasks";
import { Monitor, InputNotice } from "./monitor";
import { statusLabel } from "./activity";
import { watchEvents } from "./events";
import type { LockedWatch } from "./locked-monitor";
import { Pane } from "./pane";
import { AddRepository } from "./add-repository";
import { Machines } from "./machines";
import { Runs } from "./runs";

const storage = "pikka.layout.v1";
function restore(sessions: Session[]) {
  try {
    const saved = JSON.parse(localStorage.getItem(storage) ?? "null");
    if (
      saved &&
      Array.isArray(saved.panes) &&
      saved.panes.length <= 2 &&
      [0, 1].includes(saved.focus) &&
      saved.ratio >= 25 &&
      saved.ratio <= 75 &&
      Object.values(saved.aliases).every((v) => typeof v === "string")
    )
      return reconcile(saved, sessions);
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
  return reconcile(initial, sessions);
}
const btn =
  "shrink-0 rounded-md px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:cursor-wait disabled:opacity-50";
export function Desk({
  secret,
  start,
  lock,
}: {
  secret: string;
  start: Snapshot;
  lock: (message: string, background?: LockedWatch) => void;
}) {
  const [
    { sessions, worktrees, agents, tasks, repository, repositories },
    setSnapshot,
  ] = useState(start);
  const reviewPanel = useRef<{ open: (name: string) => void }>(null);
  const [stale, setStale] = useState(false);
  const [alerts, enable] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [focusRequest, requestFocus] = useState(0);
  const generation = useRef(0);
  const [layout, update] = useState(() => restore(start.sessions));
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [dialog, setDialog] = useState<{
    mode: "stop" | "rename";
    session: Session;
  } | null>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const paired = layout.panes.length === 2;
  const active = layout.panes[layout.focus];
  const display = (s: Session) => layout.aliases[s.name] || title(s);
  const monitoring = agents !== undefined;
  function accept(result: Snapshot) {
    setSnapshot(result);
    setStale(false);
    update((l) => reconcile(l, result.sessions));
  }
  function openAgent(name: string) {
    update((l) => select(l, name));
    requestFocus((n) => n + 1);
  }
  useEffect(() => {
    if (!monitoring) return;
    let disposed = false;
    let polling = false;
    let queued = false;
    let timer: number;
    function schedule(delay = 40) {
      if (disposed || queued) return;
      queued = true;
      timer = window.setTimeout(poll, delay);
    }
    async function poll() {
      if (disposed) return;
      if (pending.current || polling) {
        timer = window.setTimeout(poll, 150);
        return;
      }
      queued = false;
      const version = generation.current;
      polling = true;
      try {
        const result = await manage(secret, { action: "list" }, repository);
        if (!disposed && generation.current === version) accept(result);
      } catch (e) {
        if (disposed || generation.current !== version) return;
        if (e instanceof Error && e.message === "Invalid workspace key.")
          lock(e.message);
        else {
          setStale(true);
          schedule(3000);
        }
      } finally {
        polling = false;
      }
    }
    const stop = watchEvents(
      secret,
      () => schedule(),
      setStreaming,
      () => lock("Invalid workspace key."),
    );
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stop();
    };
  }, [secret, monitoring, lock, repository]);
  async function changeAgent(action: Action) {
    if (pending.current) throw Error("Wait for the current request to finish.");
    pending.current = true;
    generation.current++;
    setBusy(true);
    try {
      const result = await manage(secret, action, repository);
      accept(result);
      if (action.action === "runTask") {
        if (
          !result.created ||
          !result.sessions.some((s) => s.name === result.created)
        )
          throw Error(
            "Agent exited. Check your CLI setup and refresh the board.",
          );
        openAgent(result.created);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    try {
      localStorage.setItem(storage, JSON.stringify(layout));
    } catch {}
  }, [layout]);
  useEffect(() => {
    if (dialog) modal.current?.showModal();
  }, [dialog]);
  async function run(
    operation: "list" | "stop" | Kind | "both",
    name = "",
    repo = repository,
  ) {
    if (pending.current) return;
    pending.current = true;
    generation.current++;
    setBusy(true);
    report("");
    try {
      const kinds: Kind[] =
        operation === "both"
          ? ["claude", "codex"]
          : operation === "list" || operation === "stop"
            ? []
            : [operation];
      if (!kinds.length) {
        const result = await manage(
          secret,
          operation === "stop" ? { action: "stop", name } : { action: "list" },
          repo,
        );
        accept(result);
      }
      for (const kind of kinds) {
        const result = await manage(
          secret,
          {
            action: "create",
            kind,
          },
          repo,
        );
        setSnapshot(result);
        setStale(false);
        const { sessions: live, created } = result;
        update((l) => {
          const current = reconcile(l, live);
          if (!created || !live.some((s) => s.name === created)) return current;
          if (operation === "both" && kind === "claude")
            return { ...current, panes: [created], focus: 0 };
          if (operation === "both" || name === "split")
            return split(current, created);
          return select(current, created);
        });
        if (!live.some((s) => s.name === created))
          throw Error(
            kind + " exited immediately. Check the CLI installation.",
          );
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Session request failed";
      if (message === "Invalid workspace key.") lock(message);
      else report(message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function toggleSplit() {
    if (paired) {
      update({ ...layout, panes: [active!], focus: 0 });
      return;
    }
    const next = sessions.find((s) => s.name !== active);
    if (next) update(split(layout, next.name));
    else void run("shell", "split");
  }
  function resize(value: number) {
    update((l) => ({
      ...l,
      ratio: Math.min(75, Math.max(25, Math.round(value))),
    }));
  }
  const alternate = layout.vertical;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-0 border-b border-solid border-white/10 bg-zinc-900 px-2 py-2 sm:px-4">
        {repositories && (
          <AddRepository
            busy={busy}
            add={(path) => changeAgent({ action: "addRepository", path })}
          />
        )}
        {repositories && (
          <select
            aria-label="Repository"
            title={repository}
            disabled={busy}
            className="max-w-44 truncate rounded-md border border-solid border-white/15 bg-zinc-800 px-2 py-2 text-xs text-zinc-100"
            value={repository}
            onChange={(e) => run("list", "", e.target.value)}
          >
            {repositories.map((dir) => (
              <option key={dir} value={dir}>
                {dir.split(/[\\/]/).filter(Boolean).at(-1)} · {dir}
              </option>
            ))}
          </select>
        )}
        <button disabled={busy} className={btn} onClick={() => run("shell")}>
          <Plus size={15} />
          Shell
        </button>
        <button
          disabled={busy || !worktrees}
          className={btn}
          onClick={() => run("claude")}
        >
          <SiClaude size={16} color="#ff875a" />
          Claude Code
        </button>
        <button
          disabled={busy || !worktrees}
          className={btn}
          onClick={() => run("codex")}
        >
          <SquareTerminal size={16} color="#91b6ff" />
          Codex
        </button>
        <button
          disabled={busy || !worktrees}
          className="rounded-md bg-orange-500 px-3 py-2 text-xs font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          onClick={() => run("both")}
        >
          Run both
        </button>
        {tasks !== undefined && (
          <Tasks
            key={"tasks-" + repository}
            repository={repository}
            secret={secret}
            board={tasks}
            agents={agents ?? []}
            trees={worktrees ?? []}
            busy={busy}
            change={changeAgent}
            open={openAgent}
            review={(name) => reviewPanel.current?.open(name)}
            refresh={() => run("list")}
          />
        )}
        {agents && <Machines agents={agents} secret={secret} />}
        {tasks && (
          <Runs
            key={"runs-" + repository}
            secret={secret}
            repository={repository}
            board={tasks}
            agents={agents ?? []}
            refresh={() => run("list")}
            open={openAgent}
            review={(name) => reviewPanel.current?.open(name)}
            busy={busy}
          />
        )}
        {agents && (
          <Monitor
            alerts={alerts}
            enable={enable}
            watch={
              start.summaryToken
                ? (a, enabled) =>
                    changeAgent({
                      action: "watchPrompts",
                      name: a.name,
                      id: a.id,
                      enabled,
                    })
                : undefined
            }
            agents={agents}
            trees={worktrees ?? []}
            open={openAgent}
            stale={stale}
            streaming={streaming}
            busy={busy}
            refresh={() => run("list")}
            save={(name, task) => changeAgent({ action: "task", name, task })}
            hooks={(a, install) =>
              changeAgent({
                action: install ? "installHooks" : "removeHooks",
                name: a.name,
                id: a.id,
              })
            }
          />
        )}
        {worktrees && (
          <Worktrees
            switching={busy}
            key={"review-" + repository}
            repository={repository}
            ref={reviewPanel}
            tasks={tasks?.items ?? []}
            requestChanges={(task) =>
              changeAgent({
                action: "moveTask",
                id: task.id,
                rev: task.rev,
                stage: "active",
              })
            }
            trees={worktrees}
            sessions={sessions}
            secret={secret}
            active={active}
          />
        )}
        <div className="ml-auto flex items-center">
          <button
            className={btn}
            disabled={busy || !active}
            title={
              paired
                ? "Keep focused pane"
                : "Open another session beside this one"
            }
            onClick={toggleSplit}
          >
            {paired ? <X size={15} /> : <Columns2 size={15} />}
            {paired ? "Unsplit" : "Split"}
          </button>
          {paired && (
            <button
              className={btn}
              aria-label="Rotate split"
              title="Rotate split"
              onClick={() => update({ ...layout, vertical: !alternate })}
            >
              {alternate ? <Columns2 size={16} /> : <Rows2 size={16} />}
            </button>
          )}
          <button
            className={btn}
            aria-label="Refresh sessions"
            title="Refresh sessions"
            disabled={busy}
            onClick={() => run("list")}
          >
            <RefreshCw className={busy ? "animate-spin" : ""} size={15} />
          </button>
          <button
            className={btn}
            onClick={() =>
              lock(
                "Locked. Running sessions are preserved.",
                start.summaryToken
                  ? { token: start.summaryToken, alerts }
                  : undefined,
              )
            }
          >
            <Lock size={14} />
            Lock
          </button>
        </div>
      </div>
      {stale && (
        <div
          role="alert"
          className="bg-amber-950 px-4 py-2 text-xs text-amber-200"
        >
          Agent updates paused. Showing the last known status while
          reconnecting.
        </div>
      )}
      {agents && !stale && <InputNotice agents={agents} open={openAgent} />}
      {worktrees && !agents && (
        <div
          role="status"
          className="bg-amber-950 px-4 py-2 text-xs text-amber-200"
        >
          Restart with <code>bun run daemon</code> and unlock again to enable
          agent monitoring.
        </div>
      )}
      {!worktrees && (
        <div
          role="alert"
          className="bg-amber-950 px-4 py-2 text-sm text-amber-200"
        >
          Restart the daemon with <code>bun run daemon</code> and unlock with
          the new key to enable isolated agents.
        </div>
      )}
      {error && (
        <div role="alert" className="bg-red-950 px-4 py-2 text-red-200">
          {error}
        </div>
      )}
      {sessions.length > 0 ? (
        <>
          <div className="flex shrink-0 overflow-x-auto px-2 pt-2">
            {sessions.map((s) => (
              <button
                key={s.name}
                aria-pressed={active === s.name}
                title={s.cwd}
                onClick={() => update((l) => select(l, s.name))}
                onDoubleClick={() => setDialog({ mode: "rename", session: s })}
                className={
                  btn +
                  " " +
                  (active === s.name ? "bg-white/10 text-orange-300" : "")
                }
              >
                <Terminal size={14} />
                {display(s)}
                {agents
                  ?.filter((a) => a.live && a.id === s.id)
                  .map((a) => (
                    <span
                      key={a.id}
                      className={
                        a.state === "blocked"
                          ? "text-amber-300"
                          : a.state === "working"
                            ? "text-sky-300"
                            : a.state === "done"
                              ? "text-emerald-300"
                              : "text-zinc-400"
                      }
                    >
                      {statusLabel(a)}
                    </span>
                  ))}
                {layout.panes.includes(s.name) && (
                  <i className="size-1.5 rounded-full bg-orange-400" />
                )}
              </button>
            ))}
          </div>
          <div
            ref={group}
            className="grid min-h-0 flex-1 p-2"
            style={{
              gridTemplateColumns:
                paired && !alternate
                  ? layout.ratio + "% 10px minmax(0,1fr)"
                  : "minmax(0,1fr)",
              gridTemplateRows:
                paired && alternate
                  ? layout.ratio + "% 10px minmax(0,1fr)"
                  : "minmax(0,1fr)",
            }}
          >
            {layout.panes.map((name, i) => {
              const s = sessions.find((item) => item.name === name)!;
              return (
                <Fragment key={name}>
                  {i === 1 && (
                    <div
                      role="separator"
                      aria-label="Resize panes"
                      tabIndex={0}
                      aria-valuemin={25}
                      aria-valuemax={75}
                      aria-valuenow={layout.ratio}
                      aria-orientation={alternate ? "horizontal" : "vertical"}
                      className={
                        "touch-none rounded hover:bg-orange-400/30 " +
                        (alternate ? "cursor-row-resize" : "cursor-col-resize")
                      }
                      onDoubleClick={() => resize(50)}
                      onKeyDown={(e) => {
                        if (["ArrowRight", "ArrowDown"].includes(e.key))
                          resize(layout.ratio + 5);
                        if (["ArrowLeft", "ArrowUp"].includes(e.key))
                          resize(layout.ratio - 5);
                      }}
                      onPointerDown={(e) =>
                        e.currentTarget.setPointerCapture(e.pointerId)
                      }
                      onPointerMove={(e) => {
                        if (!e.currentTarget.hasPointerCapture(e.pointerId))
                          return;
                        const rect = group.current!.getBoundingClientRect();
                        resize(
                          100 *
                            (alternate
                              ? (e.clientY - rect.top) / rect.height
                              : (e.clientX - rect.left) / rect.width),
                        );
                      }}
                    />
                  )}
                  <Pane
                    session={s}
                    secret={secret}
                    name={display(s)}
                    active={layout.focus === i}
                    focusRequest={focusRequest}
                    paired={paired}
                    focus={() =>
                      update((l) => (l.focus === i ? l : { ...l, focus: i }))
                    }
                    expand={() =>
                      update({ ...layout, panes: [name], focus: 0 })
                    }
                    stop={() => setDialog({ mode: "stop", session: s })}
                    rename={() => setDialog({ mode: "rename", session: s })}
                    onExit={() => run("list")}
                  />
                </Fragment>
              );
            })}
          </div>
        </>
      ) : (
        <div className="m-auto max-w-sm p-6 text-center">
          <Terminal className="text-orange-400" size={30} />
          <h2 className="text-2xl tracking-tight">Start a session</h2>
          <p className="leading-relaxed text-zinc-400">
            Choose Shell, Claude Code or Codex above. Run both opens a new pair
            of agents side by side.
          </p>
        </div>
      )}
      <div className="flex shrink-0 flex-wrap justify-between gap-1 px-4 pb-3 text-xs text-zinc-400">
        <span>
          {sessions.length} live ·{" "}
          {sessions.find((s) => s.name === active)?.cwd}
        </span>
        {worktrees && (
          <span>
            New agents start from HEAD · Uncommitted edits stay in the original
            checkout
          </span>
        )}
      </div>
      <dialog
        ref={modal}
        className="w-80 rounded-xl border border-solid border-zinc-700 bg-zinc-900 p-5 text-zinc-100 backdrop:bg-black/60"
        onClose={() => setDialog(null)}
      >
        {dialog && (
          <form
            method="dialog"
            onSubmit={(e) => {
              const s = dialog.session;
              if (dialog.mode === "stop") void run("stop", s.name);
              else {
                const alias = (
                  e.currentTarget.elements.namedItem(
                    "alias",
                  ) as HTMLInputElement
                ).value.trim();
                update((l) => ({
                  ...l,
                  aliases: { ...l.aliases, [s.name]: alias },
                }));
              }
            }}
          >
            <h2 className="mt-0 text-lg">
              {dialog.mode === "stop"
                ? "Stop " + display(dialog.session) + "?"
                : "Rename tab"}
            </h2>
            {dialog.mode === "stop" ? (
              <p>
                This ends the running process. Unsaved work may be lost.{" "}
                {dialog.session.branch &&
                  "Your branch and files stay available under Worktrees."}
              </p>
            ) : (
              <input
                name="alias"
                aria-label="Tab name"
                autoFocus
                maxLength={32}
                defaultValue={display(dialog.session)}
                className="w-full rounded-md border border-solid border-zinc-600 bg-black/20 p-3 text-white"
              />
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                className={btn}
                type="button"
                onClick={() => modal.current?.close()}
              >
                Cancel
              </button>
              <button disabled={busy} className={btn + " bg-white/10"}>
                {dialog.mode === "stop" ? "Stop session" : "Save"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}

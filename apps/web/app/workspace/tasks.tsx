import { useRef, useState } from "react";
import {
  Archive,
  ArrowUpRight,
  Check,
  GitBranch,
  GitPullRequest,
  Kanban,
  Play,
  Plus,
  RefreshCw,
  Search,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { SiClaude } from "@icons-pack/react-simple-icons";
import { statusLabel, type Agent } from "./activity";
import { review as inspect } from "./session";
import { sharedPaths } from "./shared-paths";
import type {
  Board,
  Task,
  TaskAction,
  Worktree,
  Stage,
  Details,
} from "./session";

const lanes = [
  ["backlog", "Backlog", "bg-zinc-400"],
  ["active", "In progress", "bg-sky-400"],
  ["review", "In review", "bg-amber-400"],
  ["done", "Done", "bg-emerald-400"],
] as const;
const btn =
  "rounded-md px-2.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50";
const primary =
  btn + " bg-orange-500 font-semibold text-black hover:bg-orange-400";
const input =
  "w-full rounded-md border border-solid border-white/15 bg-zinc-900 p-2.5 text-sm text-zinc-100 disabled:opacity-60";
const label = "mb-1.5 block text-xs font-medium text-zinc-300";
type Props = {
  repository?: string;
  secret: string;
  board: Board | null;
  agents: Agent[];
  trees: Worktree[];
  busy: boolean;
  open: (name: string) => void;
  review: (name: string) => void;
  refresh: () => void;
  change: (action: TaskAction) => Promise<void>;
};
type View = { mode: "new" } | { mode: "edit" | "run" | "remove"; task: Task };

export function Tasks({
  repository,
  secret,
  board,
  agents,
  trees,
  busy,
  open,
  review,
  refresh,
  change,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, show] = useState<View | null>(null);
  const [archive, toggle] = useState(false);
  const [query, search] = useState("");
  const [error, report] = useState("");
  const [sending, send] = useState(false);
  const [checking, check] = useState(false);
  const [overlaps, setOverlaps] = useState<ReturnType<
    typeof sharedPaths
  > | null>(null);
  const items = board?.items ?? [];
  const candidates = items.filter(
    (t) => t.name && !t.removed && t.stage !== "done" && t.stage !== "archived",
  );
  async function checkOverlap() {
    check(true);
    report("");
    setOverlaps(null);
    try {
      const results = [];
      for (const t of candidates) {
        const result = await inspect(secret, t.name!, repository, true);
        results.push({ title: t.title, files: result.files });
      }
      setOverlaps(sharedPaths(results));
    } catch (e) {
      report(e instanceof Error ? e.message : "Could not compare worktrees.");
    } finally {
      check(false);
    }
  }
  const matches = items.filter(
    (t) =>
      (t.stage === "archived") === archive &&
      [t.title, t.brief, t.kind, t.base, t.name]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function navigate(v: View | null) {
    setOverlaps(null);
    report("");
    show(v);
  }
  function jump(name: string) {
    dialog.current?.close();
    open(name);
  }
  async function submit(action: TaskAction) {
    if (busy || sending) return;
    send(true);
    report("");
    try {
      await change(action);
      navigate(null);
      if (action.action === "runTask") dialog.current?.close();
      if (action.action === "newTask") {
        search("");
        toggle(false);
      }
    } catch (e) {
      report(e instanceof Error ? e.message : "Task request failed.");
    } finally {
      send(false);
    }
  }
  function move(t: Task, stage: Stage) {
    return submit({ action: "moveTask", id: t.id, rev: t.rev, stage });
  }
  function card(t: Task) {
    const agent = agents.find((a) => a.live && a.name === t.name);
    const tree = trees.find((w) => w.name === t.name);
    const missing = t.name && !tree && !t.removed;
    return (
      <article
        key={t.id}
        className="rounded-lg border border-solid border-white/10 bg-zinc-900 p-3 shadow-sm"
      >
        <div className="flex items-center gap-1.5 text-xs text-zinc-400">
          {t.kind === "claude" ? (
            <>
              <SiClaude color="#ff875a" size={14} />
              Claude Code
            </>
          ) : (
            <>
              <SquareTerminal color="#91b6ff" size={14} />
              Codex
            </>
          )}
          <button
            title={archive ? "Restore to backlog" : "Archive task"}
            aria-label={(archive ? "Restore " : "Archive ") + t.title}
            className="ml-auto rounded p-1 hover:bg-white/10 hover:text-white"
            disabled={busy}
            onClick={() => move(t, archive ? "backlog" : "archived")}
          >
            <Archive size={14} />
          </button>
        </div>
        <button
          className="my-2 block w-full break-words text-left text-sm font-semibold leading-snug hover:text-orange-300"
          title="Edit task"
          onClick={() => navigate({ mode: "edit", task: t })}
        >
          {t.title}
        </button>
        {t.brief && (
          <p className="my-2 line-clamp-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-400">
            {t.brief}
          </p>
        )}
        <div className="mt-3 flex items-center gap-1.5 font-mono text-xs text-zinc-400">
          <GitBranch size={13} className="shrink-0" />
          <span className="truncate" title={tree?.branch ?? t.base}>
            {tree?.branch ?? "From " + t.base}
          </span>
        </div>
        {t.name && (
          <div
            className={
              "mt-2 text-xs " +
              (agent?.state === "blocked" || missing
                ? "text-amber-300"
                : agent
                  ? "text-sky-300"
                  : "text-zinc-500")
            }
          >
            {agent
              ? statusLabel(agent)
              : t.removed
                ? "Checkout removed"
                : missing
                  ? "Checkout unavailable"
                  : "Agent stopped"}
          </div>
        )}
        {!archive && (
          <>
            <select
              aria-label={"Stage for " + t.title}
              className="mt-3 w-full rounded border border-solid border-white/10 bg-zinc-800 p-1.5 text-xs text-zinc-300"
              disabled={busy}
              value={t.stage}
              onChange={(e) => move(t, e.target.value as Stage)}
            >
              {lanes.map(([s, text]) => (
                <option key={s} value={s}>
                  {text}
                </option>
              ))}
            </select>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {agent ? (
                <button
                  className={btn + " bg-white/5"}
                  onClick={() => jump(agent.name)}
                >
                  Terminal <ArrowUpRight size={13} />
                </button>
              ) : (
                t.stage !== "done" &&
                !t.removed &&
                !missing && (
                  <button
                    className={btn + " bg-orange-500/10 text-orange-300"}
                    disabled={busy}
                    onClick={() => navigate({ mode: "run", task: t })}
                  >
                    <Play size={12} />
                    {tree ? "Run again" : "Run task"}
                  </button>
                )
              )}
              {tree && (
                <button className={btn} onClick={() => review(tree.name)}>
                  <GitPullRequest size={13} /> Review
                </button>
              )}
              {tree && !agent && t.stage === "done" && (
                <button
                  aria-label={"Remove checkout for " + t.title}
                  title="Remove checkout"
                  disabled={busy}
                  className={btn + " ml-auto text-zinc-400 hover:text-red-300"}
                  onClick={() => navigate({ mode: "remove", task: t })}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </>
        )}
      </article>
    );
  }
  return (
    <>
      <button
        disabled={busy}
        className={btn}
        onClick={() => dialog.current?.showModal()}
      >
        <Kanban size={16} /> Tasks ·{" "}
        {
          items.filter((t) => t.stage !== "archived" && t.stage !== "done")
            .length
        }
      </button>
      <dialog
        ref={dialog}
        aria-label="Task board"
        onClose={() => {
          navigate(null);
          search("");
          toggle(false);
        }}
        onCancel={(e) => {
          if (sending || view) {
            e.preventDefault();
            if (!sending) navigate(null);
          }
        }}
        className="h-[min(86dvh,49rem)] w-[min(96vw,76rem)] overflow-hidden rounded-xl border border-solid border-zinc-700 bg-[#131315] p-0 text-sm text-zinc-100 shadow-2xl backdrop:bg-black/70"
      >
        <div className="flex h-full flex-col">
          <div className="flex flex-wrap items-center gap-2 border-0 border-b border-solid border-white/10 bg-zinc-900 px-4 py-3">
            <Kanban className="text-orange-400" size={19} />
            <h2 className="m-0 mr-auto text-lg font-semibold tracking-tight">
              Task board
            </h2>
            {!view && board && (
              <>
                {!archive && candidates.length > 1 && (
                  <button
                    className={btn}
                    disabled={checking || busy}
                    onClick={checkOverlap}
                  >
                    {checking ? "Comparing…" : "Check overlap"}
                  </button>
                )}
                <button
                  aria-pressed={archive}
                  className={btn}
                  onClick={() => {
                    setOverlaps(null);
                    toggle(!archive);
                    search("");
                  }}
                >
                  <Archive size={14} />
                  {archive ? "Show board" : "Archived"}
                </button>
                <button
                  onClick={refresh}
                  title="Refresh tasks"
                  aria-label="Refresh tasks"
                  disabled={busy}
                  className={btn}
                >
                  <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
                </button>
                <button
                  className={primary}
                  disabled={busy || board.branches.length === 0}
                  onClick={() => navigate({ mode: "new" })}
                >
                  <Plus size={14} /> New task
                </button>
              </>
            )}
            <button
              disabled={sending}
              aria-label="Close tasks"
              className={btn}
              onClick={() => dialog.current?.close()}
            >
              <X size={17} />
            </button>
          </div>
          {error && (
            <div
              className="flex items-center gap-2 bg-red-950 px-4 py-2 text-sm text-red-100"
              role="alert"
            >
              {error}
              <button
                className={btn}
                onClick={() => {
                  navigate(null);
                  refresh();
                }}
              >
                Refresh
              </button>
            </div>
          )}
          {!board ? (
            <p className="m-auto p-5">
              Task storage unavailable. Start the daemon in a writable Git
              repository.
            </p>
          ) : view ? (
            <div className="min-h-0 flex-1 overflow-auto p-5">
              <div className="mx-auto max-w-xl">
                {view.mode === "new" || view.mode === "edit" ? (
                  <TaskForm
                    board={board}
                    task={view.mode === "edit" ? view.task : undefined}
                    busy={busy}
                    submit={submit}
                    cancel={() => navigate(null)}
                  />
                ) : (
                  <>
                    <h3 className="text-xl tracking-tight">
                      {view.mode === "remove"
                        ? "Remove the checkout?"
                        : "Run with " +
                          (view.task.kind === "claude"
                            ? "Claude Code"
                            : "Codex") +
                          "?"}
                    </h3>
                    <strong className="break-words">{view.task.title}</strong>
                    <p className="break-all font-mono text-xs text-zinc-400">
                      {trees.find((w) => w.name === view.task.name)?.path ??
                        board.repository + " · " + view.task.base}
                    </p>
                    {view.mode === "run" ? (
                      <>
                        <p className="leading-relaxed text-zinc-300">
                          {view.task.name
                            ? "Start a new agent process in the existing task checkout. Files and commits are preserved."
                            : "Create a new isolated worktree from the latest local commit on " +
                              view.task.base +
                              "."}{" "}
                          The agent will receive this title and brief as its
                          initial prompt.
                        </p>
                        <div className="whitespace-pre-wrap break-words rounded-lg bg-zinc-900 p-4 text-sm leading-relaxed">
                          {view.task.brief ||
                            "Use the task title as the prompt."}
                        </div>
                      </>
                    ) : (
                      <p className="leading-relaxed text-zinc-300">
                        This removes the task directory. Its branch, commits and
                        task record will remain. Pikka checks for unmerged
                        changes, running agents and local files first.
                      </p>
                    )}
                    <div className="mt-6 flex justify-end gap-2">
                      <button
                        disabled={sending}
                        className={btn}
                        onClick={() => navigate(null)}
                      >
                        Cancel
                      </button>
                      <button
                        disabled={busy}
                        className={
                          view.mode === "run" ? primary : btn + " bg-red-800"
                        }
                        onClick={() =>
                          submit({
                            action:
                              view.mode === "run"
                                ? "runTask"
                                : "removeCheckout",
                            id: view.task.id,
                            rev: view.task.rev,
                          })
                        }
                      >
                        {sending
                          ? "Working…"
                          : view.mode === "run"
                            ? "Launch agent"
                            : "Remove checkout"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <span
                  className="min-w-0 truncate font-mono text-xs text-zinc-400"
                  title={board.repository}
                >
                  {board.repository} · {board.current || "Detached HEAD"}
                </span>
                <label className="flex items-center gap-2 rounded-md border border-solid border-white/10 bg-zinc-900 px-3 text-zinc-400">
                  <Search size={13} />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                    aria-label="Search tasks"
                    placeholder="Search tasks"
                    className="w-36 border-0 bg-transparent py-2 text-xs text-white"
                  />
                </label>
              </div>
              {overlaps && !archive && (
                <div
                  role="status"
                  className={
                    "mx-4 mb-3 max-h-36 overflow-auto rounded-lg p-3 text-xs " +
                    (overlaps.length
                      ? "bg-amber-400/10 text-amber-200"
                      : "bg-emerald-400/10 text-emerald-200")
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong>
                      {overlaps.length
                        ? "Shared edits in the last check. Git may still merge them cleanly."
                        : "No shared file paths in the last check."}
                    </strong>
                    <button
                      aria-label="Dismiss overlap results"
                      onClick={() => setOverlaps(null)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  {overlaps.map(([path, titles]) => (
                    <div key={path} className="mt-2 break-all">
                      <code>{path}</code> · {titles.join(" / ")}
                    </div>
                  ))}
                </div>
              )}
              {board.branches.length === 0 && (
                <p className="px-4 text-amber-200">
                  Make a first commit to enable tasks.
                </p>
              )}
              {archive ? (
                <div className="grid flex-1 content-start gap-3 overflow-auto p-4 sm:grid-cols-2 lg:grid-cols-4">
                  {matches.length ? (
                    matches.map(card)
                  ) : (
                    <p>No archived tasks.</p>
                  )}
                </div>
              ) : (
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-auto px-4 pb-4 sm:grid-cols-2 lg:grid-cols-4">
                  {lanes.map(([stage, text, tone]) => {
                    const column = matches.filter((t) => t.stage === stage);
                    return (
                      <section
                        key={stage}
                        aria-label={text}
                        className="min-w-0 rounded-xl bg-black/20 p-2 lg:overflow-y-auto"
                      >
                        <h3 className="mx-1 my-2 flex items-center gap-2 text-sm font-medium">
                          <i className={"size-2 rounded-full " + tone} />
                          {text}
                          <span className="ml-auto font-mono text-xs text-zinc-500">
                            {column.length}
                          </span>
                        </h3>
                        <div className="mt-4 space-y-2">
                          {column.length ? (
                            column.map(card)
                          ) : (
                            <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-xs leading-relaxed text-zinc-500">
                              {query
                                ? "No matches"
                                : stage === "backlog"
                                  ? "Use New task to plan work."
                                  : stage === "active"
                                    ? "Launched tasks appear here."
                                    : stage === "review"
                                      ? "Move tasks here for review."
                                      : "Mark tasks done after review."}
                            </div>
                          )}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}

function TaskForm({
  board,
  task,
  busy,
  submit,
  cancel,
}: {
  board: Board;
  task?: Task;
  busy: boolean;
  submit: (command: TaskAction) => Promise<void>;
  cancel: () => void;
}) {
  const fixed = !!task?.name;
  const [kind, pick] = useState<Details["kind"]>(task?.kind ?? "claude");
  const branches = Array.from(
    new Set([...(task ? [task.base] : []), ...board.branches]),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const details = {
          kind,
          base: fixed ? task!.base : String(form.get("base")),
          title: String(form.get("title")).trim(),
          brief: String(form.get("brief")).trim(),
        };
        void submit(
          task
            ? { action: "editTask", id: task.id, rev: task.rev, details }
            : { action: "newTask", details },
        );
      }}
    >
      <h3 className="mb-2 text-xl font-semibold tracking-tight">
        {task ? "Edit task" : "New task"}
      </h3>
      <p className="mt-0 break-all font-mono text-xs text-zinc-400">
        {board.repository}
      </p>
      <label className={label + " mt-6"} htmlFor="task-title">
        Task title
      </label>
      <input
        className={input}
        id="task-title"
        name="title"
        autoFocus
        maxLength={100}
        required
        defaultValue={task?.title}
        placeholder="Add a dark theme"
      />
      <label className={label + " mt-4"} htmlFor="task-brief">
        Brief
      </label>
      <textarea
        id="task-brief"
        className={input + " resize-y font-sans leading-relaxed"}
        rows={6}
        name="brief"
        defaultValue={task?.brief}
        maxLength={4000}
        placeholder="Describe the outcome, constraints and checks to run."
      />
      <div className="mt-4 grid items-end gap-3 sm:grid-cols-2">
        <div>
          <span className={label}>Agent</span>
          <div className="flex gap-1 rounded-md bg-zinc-900 p-1">
            {(["claude", "codex"] as const).map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={kind === a}
                disabled={fixed}
                className={
                  btn +
                  " flex-1 justify-center " +
                  (kind === a ? "bg-white/10" : "")
                }
                onClick={() => pick(a)}
              >
                {a === "claude" ? (
                  <>
                    <SiClaude color="#ff875a" size={14} />
                    Claude Code
                  </>
                ) : (
                  <>
                    <SquareTerminal color="#91b6ff" size={14} />
                    Codex
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className={label} htmlFor="task-base">
            Base branch
          </label>
          <select
            id="task-base"
            name="base"
            className={input}
            disabled={fixed}
            defaultValue={task?.base || board.current || branches[0]}
          >
            {branches.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </div>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-zinc-400">
        Saved locally in this repository’s Git directory. Saving never sends a
        prompt. Keep secrets out of the brief because launching passes it as a
        CLI argument.
      </p>
      <div className="mt-6 flex justify-end gap-2">
        <button className={btn} type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button className={primary} disabled={busy}>
          <Check size={14} />
          {task ? "Save changes" : "Create task"}
        </button>
      </div>
    </form>
  );
}

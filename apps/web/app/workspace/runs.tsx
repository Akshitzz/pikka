import { useRef, useState } from "react";
import {
  Workflow,
  X,
  Plus,
  RefreshCw,
  Check,
  Play,
  GitBranch,
  ArrowUpRight,
} from "lucide-react";
import { pipeline, type Board } from "./session";
import { type Agent, statusLabel } from "./activity";
import { button, input, light } from "../remote/styles";

type Step = { title: string; brief: string; kind: string; needs: number[] };
type Job = {
  name: string | null;
  attempts: number;
  result: string | null;
  note: string;
};
type Run = {
  id: string;
  rev: number;
  objective: string;
  base: string;
  start: string;
  lead: string;
  planner: Job;
  specs: Step[];
  jobs: Job[];
  reviewer: Job;
  released: boolean;
  completed: boolean;
};
type Props = {
  secret: string;
  repository?: string;
  board: Board;
  busy: boolean;
  agents: Agent[];
  refresh: () => Promise<void>;
  open: (name: string) => void;
  review: (name: string) => void;
};
const blank = (): Step => ({ title: "", brief: "", kind: "codex", needs: [] });
const panel = "rounded-xl border border-solid border-white/10 bg-zinc-900 p-4";
const muted = "text-xs leading-relaxed text-zinc-400";
const provider = (
  <>
    <option value="codex">Codex</option>
    <option value="claude">Claude Code</option>
  </>
);
const label = (k: string) => (k === "claude" ? "Claude Code" : "Codex");
export function Runs({
  secret,
  repository,
  board,
  busy,
  agents,
  refresh,
  open,
  review,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [runs, set] = useState<Run[]>([]);
  const [id, select] = useState("");
  const [steps, edit] = useState<Step[]>([blank()]);
  const [pending, wait] = useState(false);
  const [error, report] = useState("");
  const [intent, prompt] = useState<{
    op: string;
    index?: number;
    indices?: number[];
    title: string;
    description: string;
    note?: string;
  }>();
  const r = runs.find((x) => x.id === id);
  const live = (job: Job) => agents.find((a) => a.name === job.name && a.live);
  const ready =
    r?.specs
      .map((s, i) =>
        !r.jobs[i].name && s.needs.every((d) => r.jobs[d].result) ? i : -1,
      )
      .filter((i) => i >= 0)
      .slice(
        0,
        Math.max(0, 3 - r.jobs.filter((j) => !j.result && live(j)).length),
      ) ?? [];
  const allDone = r && r.jobs.length > 0 && r.jobs.every((j) => j.result);
  const disabled = busy || pending;
  function change(id: string) {
    select(id);
    edit([blank()]);
    report("");
    prompt(undefined);
  }
  async function send(op: string, params: Record<string, unknown> = {}) {
    if (pending) return;
    wait(true);
    report("");
    try {
      const response = await pipeline(secret, repository, op, {
        id,
        rev: r?.rev,
        ...params,
      });
      if (response.runs) set(response.runs);
      if (response.steps) edit(response.steps);
      if (response.run) {
        const run: Run = response.run;
        set((old) => [run, ...old.filter((x) => x.id !== run.id)]);
        select(run.id);
      }
      prompt(undefined);
      if (!["list", "create", "save", "import"].includes(op)) await refresh();
    } catch (e) {
      report(e instanceof Error ? e.message : "Could not update run.");
      prompt(undefined);
      try {
        set((await pipeline(secret, repository, "list")).runs);
        await refresh();
      } catch {}
    } finally {
      wait(false);
    }
  }
  function update(i: number, patch: Partial<Step>) {
    edit((old) => old.map((s, j) => (i === j ? { ...s, ...patch } : s)));
  }
  function links(j: Job) {
    if (!j.name) return null;
    const a = live(j);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className={muted}>
          {a ? statusLabel(a) : "Stopped"} · Attempt {j.attempts}
        </span>
        {a && (
          <button
            className={light}
            onClick={() => {
              dialog.current?.close();
              open(j.name!);
            }}
          >
            Terminal <ArrowUpRight size={13} />
          </button>
        )}
        <button className={light} onClick={() => review(j.name!)}>
          Diff
        </button>
      </div>
    );
  }
  return (
    <>
      <button
        className={light}
        disabled={busy}
        onClick={() => {
          dialog.current?.showModal();
          void send("list");
        }}
      >
        <Workflow size={15} />
        Runs
      </button>
      <dialog
        ref={dialog}
        aria-label="Agent runs"
        onClose={() => {
          prompt(undefined);
          report("");
        }}
        onCancel={(e) => {
          if (intent || pending) {
            e.preventDefault();
            if (!pending) prompt(undefined);
          }
        }}
        className="h-[min(90dvh,54rem)] w-[min(96vw,68rem)] overflow-hidden rounded-xl border border-solid border-zinc-700 bg-[#121214] p-0 text-sm text-zinc-100 backdrop:bg-black/70"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 border-0 border-b border-solid border-white/10 bg-zinc-900 px-4 py-3">
            <Workflow className="text-orange-400" size={18} />
            <strong className="mr-auto">Agent runs</strong>
            <button
              aria-label="Refresh runs"
              className={light}
              disabled={disabled || !!intent}
              onClick={() => {
                void send("list");
                void refresh();
              }}
            >
              <RefreshCw size={15} />
            </button>
            <button
              className={light}
              disabled={disabled}
              onClick={() => change("")}
            >
              <Plus size={14} />
              New run
            </button>
            <button
              className={light}
              disabled={pending}
              aria-label="Close runs"
              onClick={() => dialog.current?.close()}
            >
              <X size={16} />
            </button>
          </div>
          {error && (
            <p
              role="alert"
              className="m-0 bg-rose-500/10 px-5 py-3 text-rose-200"
            >
              {error}
            </p>
          )}
          {pending && (
            <div
              role="status"
              className="bg-orange-500/10 px-5 py-2 text-xs text-orange-300"
            >
              Updating run…
            </div>
          )}
          {intent ? (
            <form
              className="m-auto grid max-h-full w-full max-w-xl gap-4 overflow-auto p-6"
              onSubmit={(e) => {
                e.preventDefault();
                void send(intent.op, {
                  index: intent.index,
                  indices: intent.indices,
                  note: new FormData(e.currentTarget).get("note"),
                });
              }}
            >
              <h2 className="m-0 text-xl">{intent.title}</h2>
              <p className="m-0 whitespace-pre-wrap break-words leading-relaxed text-zinc-300">
                {intent.description}
              </p>
              {intent.note && (
                <label className="grid gap-2">
                  {intent.note}
                  <textarea
                    name="note"
                    required
                    maxLength={500}
                    rows={4}
                    className={input}
                  />
                </label>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className={light}
                  disabled={pending}
                  onClick={() => prompt(undefined)}
                >
                  Cancel
                </button>
                <button className={button} disabled={disabled}>
                  Confirm
                </button>
              </div>
            </form>
          ) : (
            <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[14rem_minmax(0,1fr)] md:grid-rows-1">
              <aside className="flex max-h-28 gap-1 overflow-auto border-0 border-solid border-white/10 bg-black/15 p-3 md:max-h-full md:flex-col md:border-r">
                <div className={muted + " hidden px-2 py-3 md:block"}>
                  REPOSITORY RUNS · {runs.length}
                </div>
                {runs.map((x) => (
                  <button
                    key={x.id}
                    disabled={pending}
                    onClick={() => change(x.id)}
                    className={
                      "block w-44 shrink-0 rounded-lg p-3 text-left md:w-full " +
                      (x.id === id ? "bg-white/10" : "hover:bg-white/5")
                    }
                  >
                    <span className="line-clamp-2 break-words text-sm">
                      {x.objective}
                    </span>
                    <span className={muted}>
                      {x.completed
                        ? "Integrated"
                        : x.released
                          ? "Awaiting merge"
                          : x.jobs.length
                            ? x.jobs.filter((j) => j.result).length +
                              " / " +
                              x.jobs.length +
                              " accepted"
                            : "Planning"}
                    </span>
                  </button>
                ))}
              </aside>
              <section key={id} className="min-w-0 overflow-y-auto p-4 sm:p-6">
                {!r ? (
                  <form
                    className="mx-auto mt-5 grid max-w-xl gap-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void send(
                        "create",
                        Object.fromEntries(new FormData(e.currentTarget)),
                      );
                    }}
                  >
                    <h2 className="m-0 text-2xl tracking-tight">
                      What should the agents build?
                    </h2>
                    <p className={muted + " m-0 break-all"}>
                      {board.repository}
                    </p>
                    <textarea
                      name="objective"
                      aria-label="Objective"
                      required
                      rows={5}
                      maxLength={1400}
                      placeholder="Describe the outcome, constraints and checks that matter."
                      className={input}
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid min-w-0 gap-2">
                        Base branch
                        <select
                          required
                          className={input}
                          name="base"
                          defaultValue={board.current}
                        >
                          {board.branches.map((b) => (
                            <option key={b}>{b}</option>
                          ))}
                        </select>
                      </label>
                      <label className="grid min-w-0 gap-2">
                        Planner and reviewer
                        <select name="lead" className={input}>
                          {provider}
                        </select>
                      </label>
                    </div>
                    <p className={muted}>
                      Saving an objective pins the starting commit. Each launch
                      needs confirmation. Keep secrets out of prompts and
                      handoff notes.
                    </p>
                    <button
                      className={button}
                      disabled={disabled || !board.branches.length}
                    >
                      Create run
                    </button>
                  </form>
                ) : (
                  <>
                    <div className={muted + " flex items-center gap-2"}>
                      <GitBranch size={14} />
                      {r.base} · {r.start.slice(0, 8)} · {label(r.lead)} lead
                    </div>
                    <h2 className="my-3 whitespace-pre-wrap break-words text-xl">
                      {r.objective}
                    </h2>
                    {!r.jobs.length ? (
                      <div className="grid gap-4">
                        <div className={panel}>
                          <div className="flex flex-wrap gap-2">
                            {!live(r.planner) && (
                              <button
                                className={light}
                                disabled={disabled}
                                onClick={() =>
                                  prompt({
                                    op: "plan",
                                    title: "Launch planner",
                                    description:
                                      "Send the objective to " +
                                      label(r.lead) +
                                      " in an isolated checkout to write pikka-plan.json. Review and edit the imported plan before launching workers.",
                                  })
                                }
                              >
                                Launch planner
                              </button>
                            )}
                            {r.planner.name && (
                              <button
                                className={light}
                                disabled={disabled}
                                onClick={() => send("import")}
                              >
                                Import planner output
                              </button>
                            )}
                            {links(r.planner)}
                          </div>
                          <p className={muted + " mb-0"}>
                            Use the planning agent or enter steps below.
                            Importing replaces the draft.
                          </p>
                        </div>
                        {steps.map((s, i) => (
                          <div key={i} className={panel + " grid gap-3"}>
                            <div className="flex flex-wrap items-center gap-2">
                              <strong>Step {i + 1}</strong>
                              <input
                                aria-label={"Step " + (i + 1) + " title"}
                                placeholder="Step title"
                                className={input + " flex-1"}
                                value={s.title}
                                maxLength={100}
                                onChange={(e) =>
                                  update(i, { title: e.target.value })
                                }
                              />
                              <select
                                className={input}
                                aria-label={"Agent " + (i + 1)}
                                value={s.kind}
                                onChange={(e) =>
                                  update(i, { kind: e.target.value })
                                }
                              >
                                {provider}
                              </select>
                              {i === steps.length - 1 && i > 0 && (
                                <button
                                  aria-label="Remove last step"
                                  className={light}
                                  onClick={() => edit(steps.slice(0, -1))}
                                >
                                  <X size={15} />
                                </button>
                              )}
                            </div>
                            <textarea
                              className={input}
                              rows={3}
                              maxLength={1900}
                              aria-label={"Instructions " + (i + 1)}
                              placeholder="Scope, expected result and checks"
                              value={s.brief}
                              onChange={(e) =>
                                update(i, { brief: e.target.value })
                              }
                            />
                            {i > 0 && (
                              <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
                                Wait for
                                {steps.slice(0, i).map((d, j) => (
                                  <label key={j} className="break-all">
                                    <input
                                      type="checkbox"
                                      checked={s.needs.includes(j)}
                                      onChange={(e) =>
                                        update(i, {
                                          needs: e.target.checked
                                            ? [...s.needs, j]
                                            : s.needs.filter((n) => n !== j),
                                        })
                                      }
                                    />{" "}
                                    {j + 1}. {d.title}
                                  </label>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                        <div className="flex justify-between gap-2">
                          <button
                            className={light}
                            disabled={steps.length >= 12}
                            onClick={() => edit([...steps, blank()])}
                          >
                            <Plus size={14} />
                            Add step
                          </button>
                          <button
                            className={button}
                            disabled={
                              disabled ||
                              steps.some(
                                (s) => !s.title.trim() || !s.brief.trim(),
                              )
                            }
                            onClick={() => send("save", { steps })}
                          >
                            Approve plan
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                          <span className={muted}>
                            {r.jobs.filter((j) => j.result).length} of{" "}
                            {r.jobs.length} accepted · Up to 3 launches per
                            batch
                          </span>
                          {ready.length > 0 && (
                            <button
                              className={button}
                              disabled={disabled}
                              onClick={() =>
                                prompt({
                                  op: "dispatch",
                                  indices: ready,
                                  title: "Launch ready steps",
                                  description:
                                    "Start these agents with the approved instructions and prerequisite handoffs in separate checkouts?\n\n" +
                                    ready
                                      .map(
                                        (i) =>
                                          label(r.specs[i].kind) +
                                          " · " +
                                          r.specs[i].title,
                                      )
                                      .join("\n"),
                                })
                              }
                            >
                              <Play size={14} />
                              Run ready ({ready.length})
                            </button>
                          )}
                        </div>
                        <div className="grid gap-3">
                          {r.jobs.map((j, i) => {
                            const s = r.specs[i];
                            return (
                              <article key={i} className={panel}>
                                <div className="flex flex-wrap items-center gap-2">
                                  <strong className="mr-auto break-words">
                                    {i + 1}. {s.title}
                                  </strong>
                                  <span className={muted}>{label(s.kind)}</span>
                                  <span
                                    className={
                                      j.result
                                        ? "text-emerald-300"
                                        : "text-orange-300"
                                    }
                                  >
                                    {j.result
                                      ? "Accepted"
                                      : j.name
                                        ? "In progress"
                                        : ready.includes(i)
                                          ? "Ready"
                                          : "Waiting"}
                                  </span>
                                </div>
                                <p className="whitespace-pre-wrap break-words text-sm text-zinc-300">
                                  {s.brief}
                                </p>
                                {!!s.needs.length && (
                                  <p className={muted}>
                                    Depends on{" "}
                                    {s.needs.map((n) => n + 1).join(", ")}
                                  </p>
                                )}
                                {j.note && (
                                  <p className="break-words rounded-md bg-black/20 p-3 text-xs leading-relaxed text-zinc-300">
                                    {j.result?.slice(0, 8)} {j.note}
                                  </p>
                                )}
                                {j.name && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    {links(j)}
                                    {!j.result && !live(j) && (
                                      <button
                                        className={light}
                                        onClick={() =>
                                          prompt({
                                            op: "retry",
                                            index: i,
                                            title: "Retry step",
                                            description:
                                              "Relaunch this agent with its current checkout, approved instructions and latest feedback.",
                                          })
                                        }
                                      >
                                        Retry
                                      </button>
                                    )}
                                    {!r.completed && (
                                      <button
                                        className={light}
                                        onClick={() =>
                                          prompt({
                                            op: "revise",
                                            index: i,
                                            title: "Request changes",
                                            description:
                                              "This resets dependent handoffs and the final review. Existing checkouts and terminals stay intact. Stop the current worker and retry to send feedback.",
                                            note: "Feedback",
                                          })
                                        }
                                      >
                                        Request changes
                                      </button>
                                    )}
                                    {!j.result && (
                                      <button
                                        className={light}
                                        onClick={() =>
                                          prompt({
                                            op: "accept",
                                            index: i,
                                            title: "Accept handoff",
                                            description:
                                              "Inspect the diff and test results first. Capture current changes including new non-ignored files. Later edits are excluded. Your note goes to dependent agents.",
                                            note: "Results, checks and risks",
                                          })
                                        }
                                      >
                                        <Check size={14} />
                                        Accept handoff
                                      </button>
                                    )}
                                  </div>
                                )}
                              </article>
                            );
                          })}
                          {allDone && (
                            <div className={panel + " border-orange-500/40"}>
                              <strong>
                                {r.completed
                                  ? "Integrated"
                                  : "Integration review"}
                              </strong>
                              <p className={muted}>
                                {r.reviewer.note ||
                                  "Combine accepted snapshots in an isolated checkout. The reviewer runs in Codex read-only mode or Claude plan mode."}
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {links(r.reviewer)}
                                {!r.released && !live(r.reviewer) && (
                                  <button
                                    className={button}
                                    disabled={disabled}
                                    onClick={() =>
                                      prompt({
                                        op: "review",
                                        title: "Launch reviewer",
                                        description:
                                          "Start " +
                                          label(r.lead) +
                                          " on the combined changes and all handoff notes. The destination stays unchanged.",
                                      })
                                    }
                                  >
                                    Launch reviewer
                                  </button>
                                )}
                                {r.reviewer.name && !r.released && (
                                  <button
                                    className={light}
                                    onClick={() =>
                                      prompt({
                                        op: "release",
                                        title: "Accept review",
                                        description:
                                          "Confirm you read the reviewer’s findings. You will still need to approve the final Git diff and confirm the merge.",
                                        note: "Review findings and decision",
                                      })
                                    }
                                  >
                                    Accept review
                                  </button>
                                )}
                                {r.released && !r.completed && (
                                  <>
                                    <button
                                      className={button}
                                      onClick={() => review(r.reviewer.name!)}
                                    >
                                      Final review
                                    </button>
                                    <button
                                      className={light}
                                      onClick={() => send("finish")}
                                    >
                                      Verify merge
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </>
                )}
              </section>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

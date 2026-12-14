import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileCode2,
  GitBranch,
  GitMerge,
  RefreshCw,
  X,
} from "lucide-react";
import { useRef, useState, useImperativeHandle, type Ref } from "react";
import { FileDiff } from "./file-diff";
import {
  merge,
  review,
  type Choices,
  type Review,
  type Session,
  type Task,
  type Worktree,
} from "./session";

const button =
  "shrink-0 rounded-md px-3 py-2 text-xs font-medium hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50";
const primary =
  button + " bg-orange-500 font-semibold text-black hover:bg-orange-400";
const row =
  "flex items-center gap-2 border-0 border-b border-solid border-white/10 px-4 py-3";
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Review unavailable. Refresh to try again.";

export function Worktrees({
  switching,
  repository,
  tasks,
  requestChanges,
  ref,
  trees,
  sessions,
  secret,
  active,
}: {
  switching: boolean;
  repository?: string;
  tasks: Task[];
  requestChanges: (task: Task) => Promise<void>;
  ref?: Ref<{ open: (name: string) => void }>;
  trees: Worktree[];
  sessions: Session[];
  secret: string;
  active: string | undefined;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState("");
  const [data, setData] = useState<Review | null>(null);
  const [error, report] = useState("");
  const [success, announce] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const tree = trees.find((t) => t.name === selected);
  const task = tasks.find((t) => t.name === selected);
  useImperativeHandle(ref, () => ({
    open(name: string) {
      modal.current?.showModal();
      void inspect(name);
    },
  }));

  async function inspect(
    name: string,
    notice = "",
    sinceLaunch = false,
    includeWorking = false,
  ) {
    const id = ++latest.current;
    select(name);
    announce(notice);
    report("");
    setData(null);
    try {
      const result = await review(
        secret,
        name,
        repository,
        sinceLaunch,
        includeWorking,
      );
      if (id === latest.current) setData(result);
    } catch (e) {
      if (id === latest.current) report(message(e));
    }
  }
  async function apply(choices: Choices) {
    if (!data || busy) return;
    setBusy(true);
    report("");
    announce("");
    try {
      const result = await merge(secret, selected, data.snapshot, choices);
      await inspect(
        selected,
        "Merged into " +
          result.destination +
          " · " +
          result.commit.slice(0, 8) +
          ". The agent worktree is still available.",
      );
    } catch (e) {
      report(message(e));
      setData(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        disabled={switching}
        className={button + " text-zinc-200"}
        onClick={() => {
          modal.current?.showModal();
          const target = trees.find((t) => t.name === active) ?? trees[0];
          if (target) void inspect(target.name);
        }}
      >
        <GitBranch size={15} /> Worktrees · {trees.length}
      </button>
      <dialog
        ref={modal}
        aria-label="Review worktrees"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          latest.current++;
          setData(null);
          report("");
          announce("");
        }}
        className="h-[min(88dvh,52rem)] w-[min(95vw,72rem)] overflow-hidden rounded-xl border border-solid border-zinc-700 bg-zinc-900 p-0 text-sm text-zinc-100 shadow-2xl backdrop:bg-black/70"
      >
        <div className="flex h-full min-h-0 flex-col">
          <div className={row + " flex-wrap"}>
            <GitMerge className="text-orange-400" size={19} />
            <h2 className="m-0 mr-auto text-base font-semibold tracking-tight">
              {task?.title || "Review changes"}
            </h2>
            {trees.length > 0 && (
              <select
                aria-label="Choose worktree"
                disabled={busy}
                className="order-last w-full min-w-0 rounded-md border border-solid border-zinc-700 bg-zinc-800 p-2 font-mono text-xs text-zinc-100 sm:order-none sm:w-auto sm:max-w-1/2"
                value={selected}
                onChange={(e) => inspect(e.target.value)}
              >
                {trees.map((t) => (
                  <option key={t.name} value={t.name}>
                    {sessions.some((s) => s.name === t.name)
                      ? "Live"
                      : "Stopped"}{" "}
                    · {t.branch}
                  </option>
                ))}
              </select>
            )}
            {tree && (
              <button
                disabled={busy}
                aria-label="Refresh changes"
                title="Refresh changes"
                className={button}
                onClick={() => inspect(tree.name)}
              >
                <RefreshCw size={15} />
              </button>
            )}
            <button
              disabled={busy}
              aria-label="Close review"
              onClick={() => modal.current?.close()}
              className={button}
            >
              <X size={17} />
            </button>
          </div>
          {success && (
            <div
              role="status"
              className={row + " bg-emerald-500/10 text-emerald-200"}
            >
              <CheckCircle2 size={16} />
              {success}
            </div>
          )}
          {tree ? (
            <>
              <div
                title={tree.path}
                className={row + " flex-wrap text-xs text-zinc-400"}
              >
                <span className="min-w-0 flex-1 select-all truncate font-mono">
                  {tree.path}
                </span>
                {data && (
                  <span className="font-mono text-zinc-300">
                    {data.snapshot.sinceLaunch
                      ? "Since launch · " + data.snapshot.launch.slice(0, 8)
                      : (data.snapshot.captured ? "Snapshot · " : "") +
                        (data.snapshot.tip ?? data.snapshot.source).slice(
                          0,
                          8,
                        ) +
                        " → " +
                        (data.snapshot.destination || "Detached HEAD") +
                        " @ " +
                        data.snapshot.target.slice(0, 8)}
                  </span>
                )}
                {data?.snapshot.dirty && !data.snapshot.captured && (
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => inspect(tree.name, "", false, true)}
                  >
                    Preview working files
                  </button>
                )}
                {data &&
                  (!data.snapshot.dirty || data.snapshot.captured) &&
                  data.snapshot.launch && (
                    <button
                      className={button + " bg-white/5 text-zinc-200"}
                      disabled={busy}
                      onClick={() =>
                        inspect(tree.name, "", !data.snapshot.sinceLaunch)
                      }
                    >
                      {data.snapshot.sinceLaunch
                        ? "Show merge preview"
                        : "Show changes since launch"}
                    </button>
                  )}
              </div>
              {data ? (
                <ReviewPanel
                  task={task}
                  requestChanges={async () => {
                    if (!task) return;
                    setBusy(true);
                    try {
                      await requestChanges(task);
                      announce(
                        "Moved to In progress. Open the terminal to give the agent feedback.",
                      );
                    } catch (e) {
                      announce(message(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                  key={selected}
                  secret={secret}
                  name={tree.name}
                  data={data}
                  apply={apply}
                  busy={busy}
                />
              ) : (
                <p
                  role="status"
                  className="m-auto p-6 text-center text-zinc-300"
                >
                  {error || (busy ? "Updating review…" : "Reading changes…")}
                </p>
              )}
            </>
          ) : (
            <div className="m-auto max-w-sm p-6 text-center">
              <GitBranch size={30} className="text-orange-400" />
              <h3 className="mb-2 text-xl">No agent worktrees yet</h3>
              <p className="mt-0 leading-relaxed text-zinc-400">
                Launch Claude Code or Codex to create an isolated branch. Return
                here to review and merge its commits.
              </p>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

function ReviewPanel({
  task,
  requestChanges,
  secret,
  name,
  data,
  busy,
  apply,
}: {
  task?: Task;
  requestChanges: () => Promise<void>;
  secret: string;
  name: string;
  data: Review;
  busy: boolean;
  apply: (choices: Choices) => Promise<void>;
}) {
  const { snapshot, files, blocked, supported } = data;
  const [index, select] = useState(0);
  const [choices, choose] = useState<Choices>({});
  const [confirm, setConfirm] = useState(false);
  const [approved, approve] = useState(false);
  const file = files[index];
  const selection = file && choices[file.path];
  const conflicts = files.filter((f) => f.conflict);
  const unresolved = conflicts.filter((f) => {
    const choice = choices[f.path];
    return (
      !Object.hasOwn(choices, f.path) ||
      (typeof choice === "object" &&
        (/^(<<<<<<<|=======\r?$|>>>>>>>)/m.test(choice.text) ||
          new TextEncoder().encode(choice.text).length > 262144))
    );
  }).length;
  const ready = !blocked && !unresolved;
  const locked = approved || busy;
  return (
    <>
      <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[17rem_minmax(0,1fr)] md:grid-rows-1">
        <div className="flex max-h-[22dvh] min-h-0 flex-col border-0 border-b border-solid border-white/10 bg-black/10 md:max-h-none md:border-r md:border-b-0">
          <div
            className={
              row + " justify-between text-xs font-semibold text-zinc-300"
            }
          >
            {files.length} {files.length === 1 ? "file" : "files"}
            {conflicts.length > 0 && (
              <span className="text-amber-300">
                {conflicts.length} conflicting
              </span>
            )}
          </div>
          <div className="min-h-0 overflow-auto p-1.5">
            {files.map((f, i) => (
              <button
                key={f.path}
                aria-pressed={index === i}
                title={f.path}
                onClick={() => select(i)}
                className={
                  "w-full rounded px-2 py-2.5 text-left text-xs hover:bg-white/5 " +
                  (index === i ? "bg-white/10 text-white" : "text-zinc-400")
                }
              >
                {f.conflict ? (
                  Object.hasOwn(choices, f.path) ? (
                    <Check size={14} className="shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle
                      size={14}
                      className="shrink-0 text-amber-300"
                    />
                  )
                ) : (
                  <FileCode2 size={14} className="shrink-0" />
                )}
                <span className="min-w-0 flex-1 truncate font-mono" dir="rtl">
                  <bdi>{f.path}</bdi>
                </span>
                {f.conflict ? (
                  <span className="text-amber-200">
                    {Object.hasOwn(choices, f.path)
                      ? typeof choices[f.path] === "object"
                        ? "Edited"
                        : String(choices[f.path])
                      : "Conflict"}
                  </span>
                ) : f.untracked ? (
                  "Untracked"
                ) : f.added === null ? (
                  "Binary"
                ) : (
                  <span className="shrink-0 font-mono">
                    <span className="text-emerald-400">+{f.added}</span>{" "}
                    <span className="text-rose-400">−{f.removed}</span>
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-col bg-[#101012]">
          {file ? (
            <>
              <div className={row + " bg-zinc-900/75 font-mono text-xs"}>
                <span className="truncate" title={file.path}>
                  {file.path}
                </span>
              </div>
              {file.conflict && supported && (
                <div
                  className={
                    row + " flex-wrap bg-amber-400/5 text-xs text-amber-100"
                  }
                >
                  <span className="mr-auto">
                    {file.relocated
                      ? "Git moved this file to avoid a directory collision. The directory will remain."
                      : "Choose a version, delete the file or edit the merged text."}
                  </span>
                  {(file.relocated
                    ? (["preserve", "delete"] as const)
                    : (["target", "agent", "delete"] as const)
                  ).map((side) => (
                    <button
                      key={side}
                      disabled={locked}
                      aria-pressed={choices[file.path] === side}
                      className={
                        button +
                        (choices[file.path] === side
                          ? " bg-white/15"
                          : " bg-white/5")
                      }
                      onClick={() => choose({ ...choices, [file.path]: side })}
                    >
                      {choices[file.path] === side && <Check size={14} />}
                      {side === "target"
                        ? "Keep destination"
                        : side === "agent"
                          ? "Use agent"
                          : side === "preserve"
                            ? "Keep relocated file"
                            : "Delete file"}
                    </button>
                  ))}
                </div>
              )}
              <FileDiff
                locked={locked}
                draft={
                  typeof selection === "object" ? selection.text : undefined
                }
                edit={(text) => choose({ ...choices, [file.path]: { text } })}
                key={file.path}
                secret={secret}
                name={name}
                snapshot={snapshot}
                path={file.path}
              />
            </>
          ) : (
            <p className="m-auto p-4 text-zinc-400">No file differences</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-white/10 p-4">
        <span
          role="status"
          className={
            "mr-auto min-w-0 basis-full break-words text-xs leading-relaxed sm:flex-1 " +
            (blocked || unresolved ? "text-amber-200" : "text-zinc-300")
          }
        >
          {blocked ||
            (unresolved
              ? unresolved +
                " unresolved. Choose a version or edit the file and remove all conflict markers."
              : confirm
                ? "Create a local merge commit on " +
                  snapshot.destination +
                  " from " +
                  snapshot.agent +
                  " at " +
                  (snapshot.tip ?? snapshot.source).slice(0, 8) +
                  (snapshot.captured
                    ? "? This includes new files and preserves the agent’s uncommitted work."
                    : "? This updates the destination checkout.")
                : !approved
                  ? "Review changes for " +
                    snapshot.destination +
                    " at " +
                    snapshot.target.slice(0, 8) +
                    ". Approval applies to this preview only."
                  : "Review approved. Ready to merge into " +
                    snapshot.destination +
                    ". The agent branch will be kept.")}
        </span>
        {task && !approved && (
          <button
            disabled={busy}
            className={button}
            title="Move the task back to In progress without sending input"
            onClick={requestChanges}
          >
            Request changes
          </button>
        )}
        {approved && (
          <button
            disabled={busy}
            className={button}
            onClick={() => {
              setConfirm(false);
              approve(false);
            }}
          >
            {confirm ? "Cancel" : "Revoke approval"}
          </button>
        )}
        <button
          className={primary}
          disabled={!ready || busy}
          onClick={() =>
            !approved
              ? approve(true)
              : confirm
                ? apply(choices)
                : setConfirm(true)
          }
        >
          <GitMerge size={15} />
          {busy
            ? "Working…"
            : !approved
              ? "Approve review"
              : confirm
                ? "Confirm merge"
                : "Merge branch"}
        </button>
      </div>
    </>
  );
}

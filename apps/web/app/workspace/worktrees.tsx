import { GitBranch, X } from "lucide-react";
import { useRef, useState } from "react";
import { changes, type Changes, type Session, type Worktree } from "./session";

export function Worktrees({
  trees,
  sessions,
  secret,
  active,
}: {
  trees: Worktree[];
  sessions: Session[];
  secret: string;
  active: string | undefined;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState("");
  const [result, setResult] = useState<Changes | string>("");
  const latest = useRef(0);
  async function inspect(name: string) {
    select(name);
    const id = ++latest.current;
    setResult("Reading changes…");
    try {
      const data = await changes(secret, name);
      if (latest.current === id) setResult(data);
    } catch (error) {
      if (latest.current === id)
        setResult(
          error instanceof Error ? error.message : "Unable to read changes.",
        );
    }
  }
  const tree = trees.find((t) => t.name === selected);
  return (
    <>
      <button
        className="rounded-md px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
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
        aria-label="Agent worktrees"
        className="w-[min(38rem,90vw)] rounded-xl border border-solid border-zinc-700 bg-zinc-900 p-5 text-sm text-zinc-100 backdrop:bg-black/70"
      >
        <div className="flex items-center justify-between">
          <h2 className="m-0 text-lg">Agent worktrees</h2>
          <button
            aria-label="Close worktrees"
            onClick={() => modal.current?.close()}
            className="rounded p-2 hover:bg-white/10"
          >
            <X size={16} />
          </button>
        </div>
        <p className="leading-relaxed text-zinc-400">
          Each new agent gets a branch from the latest local commit. Stopping an
          agent keeps its files here.
        </p>
        {trees.length === 0 ? (
          <p className="text-orange-300">
            Launch Claude Code or Codex to create a worktree.
          </p>
        ) : (
          <>
            <select
              aria-label="Choose worktree"
              className="w-full rounded-md border border-solid border-zinc-700 bg-zinc-800 p-2 text-zinc-100"
              value={selected}
              onChange={(e) => void inspect(e.target.value)}
            >
              {trees.map((t) => (
                <option key={t.name} value={t.name}>
                  {sessions.some((s) => s.name === t.name) ? "Live" : "Stopped"}{" "}
                  · {t.branch}
                </option>
              ))}
            </select>
            {tree && (
              <>
                <p className="select-all break-all font-mono text-xs text-zinc-300">
                  {tree.path}
                </p>
                <div className="mt-5 flex items-center justify-between">
                  <strong>
                    Changes{" "}
                    {typeof result !== "string" &&
                      "since " + result.base.slice(0, 8)}
                  </strong>
                  <button
                    className="rounded px-2 py-1 text-xs text-orange-300 hover:bg-white/10"
                    onClick={() => inspect(tree.name)}
                  >
                    Refresh changes
                  </button>
                </div>
                <div className="mt-2 max-h-[40vh] overflow-auto rounded-md bg-black/30 p-3 text-xs">
                  {typeof result === "string" ? (
                    result
                  ) : (
                    <>
                      <pre className="m-0">
                        {result.stat || "No tracked changes"}
                      </pre>
                      {result.total > 0 && (
                        <>
                          <p className="text-emerald-300">
                            Untracked files · {result.total}
                            {result.total > 100 && " (first 100 shown)"}
                          </p>
                          <pre className="m-0">
                            {result.untracked.join("\n")}
                          </pre>
                        </>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </dialog>
    </>
  );
}

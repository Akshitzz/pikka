"use client";
import { useState } from "react";
import { GitBranch, ArrowUpRight, Code2, LoaderCircle } from "lucide-react";
export type Coding = {
  repo: string;
  host: string;
  phase:
    | "ready"
    | "reading"
    | "writing"
    | "checking"
    | "review"
    | "saving"
    | "saved"
    | "error";
  id?: string;
  base: string;
  paths: string[];
  publish: boolean;
  task?: string;
  diff?: string;
  message?: string;
  commit?: string;
  link?: string;
  branch?: string;
};
const action =
  "py-3 px-4 rounded-xl bg-[#ff8656] text-black font-medium disabled:opacity-40 justify-center";
export function CodePanel({
  coding: c,
  send,
}: {
  coding: Coding;
  send: (m: object) => void;
}) {
  const [task, setTask] = useState("");
  const idle = ["ready", "error", "saved"].includes(c.phase);
  const base = { repo: c.repo, base: c.base };
  const busy =
    c.phase === "reading"
      ? "Reading selected files"
      : c.phase === "writing"
        ? "Codex is editing"
        : c.phase === "checking"
          ? "Checking patch"
          : c.phase === "saving"
            ? "Saving branch"
            : "";
  return (
    <section className="grid min-w-0 gap-3 p-4 bg-[#252422] rounded-2xl ring-1 ring-white/10">
      <div className="flex items-center gap-2">
        <Code2 size={18} className="text-orange-300" />
        <strong>Coding task</strong>
        <span className="text-xs text-stone-300 ml-auto">{c.host} · Codex</span>
      </div>
      <div className="font-mono text-xs text-stone-300">
        {c.repo} · main @ {c.base.slice(0, 8)}
      </div>
      <div className="flex flex-wrap gap-1">
        {c.paths.map((p) => (
          <code
            key={p}
            className="rounded bg-black/25 px-2 py-1 text-xs text-orange-200"
          >
            {p}
          </code>
        ))}
      </div>
      {!idle && <p className="m-0 whitespace-pre-wrap">{c.task}</p>}
      {busy && (
        <div role="status" className="flex gap-2 items-center">
          <LoaderCircle className="animate-spin" size={16} />
          {busy}
        </div>
      )}
      {c.phase === "error" && (
        <div role="alert" className="text-orange-200">
          {c.message}
        </div>
      )}
      {c.commit && (
        <div className="text-xs text-emerald-300 flex items-center gap-2 flex-wrap">
          <GitBranch size={15} />
          {c.branch} · {c.commit.slice(0, 8)}
          {c.link ===
            "https://github.com/" + c.repo + "/commit/" + c.commit && (
            <a href={c.link} target="_blank" rel="noopener noreferrer">
              GitHub <ArrowUpRight size={15} />
            </a>
          )}
        </div>
      )}
      {c.diff && (
        <details open={c.phase === "review"} className="min-w-0">
          <summary className="text-sm p-1">Review changes</summary>
          <pre className="max-h-72 overflow-auto p-3 rounded-xl bg-[#161615] text-xs leading-relaxed">
            {c.diff.split("\n").map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith("+")
                    ? "text-emerald-300"
                    : line.startsWith("-")
                      ? "text-red-300"
                      : line.startsWith("@@")
                        ? "text-sky-300"
                        : "text-stone-300"
                }
              >
                {line + "\n"}
              </span>
            ))}
          </pre>
        </details>
      )}
      {c.phase === "review" && (
        <>
          <div className="text-xs text-stone-300">
            Review before saving to {c.branch}. Git whitespace and JS/TS/JSON
            syntax checks only. No project tests ran.
          </div>
          <button
            className={action}
            onClick={() => {
              send({
                ...base,
                id: c.id,
                type: c.publish ? "codePublish" : "codeSave",
              });
              setTask("");
            }}
          >
            {c.publish ? "Push private branch" : "Save local branch"}
          </button>
          <button
            className="justify-center py-2"
            onClick={() => send({ ...base, id: c.id, type: "codeDiscard" })}
          >
            Discard changes
          </button>
        </>
      )}
      {idle && (
        <>
          <label>
            What should Codex change?
            <textarea
              className="mt-2 w-full bg-black/20 text-white text-base font-sans rounded-xl border border-solid border-white/15 p-3 resize-none"
              placeholder="Add a copy button beside the title…"
              rows={3}
              maxLength={1000}
              value={task}
              onChange={(e) => setTask(e.target.value)}
            />
          </label>
          <button
            className={action}
            disabled={!task.trim()}
            onClick={() => send({ ...base, type: "codeTask", task })}
          >
            Generate changes
          </button>
          <small className="text-stone-400">
            Each task starts from main. Only the listed source files are sent to
            Codex. Review the diff before saving a new branch.
          </small>
        </>
      )}
    </section>
  );
}

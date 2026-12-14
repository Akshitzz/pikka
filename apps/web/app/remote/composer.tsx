import { useRef, useState, useEffect, type RefObject } from "react";
import {
  ArrowUp,
  FolderOpen,
  GitBranch,
  Monitor,
  ChevronDown,
  X,
} from "lucide-react";
import { request, type Target } from "./owner";
import { type Host, label } from "./connection";
import { input, light } from "./styles";

export function Composer({
  selection,
  hosts,
  targets,
  filter,
  composer,
  connect,
  manage,
}: {
  selection: number;
  hosts: Host[];
  targets: Record<number, Target>;
  filter: number;
  composer: RefObject<HTMLTextAreaElement | null>;
  connect: () => void;
  manage: (id: number) => void;
}) {
  const cancel = useRef(false);
  const connected = useRef(hosts);
  useEffect(() => {
    connected.current = hosts;
  }, [hosts]);
  useEffect(
    () => () => {
      cancel.current = true;
    },
    [],
  );
  const [paths, setPaths] = useState<Record<number, string>>({});
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [show, expand] = useState(false);
  const [task, edit] = useState("");
  const [title, name] = useState("");
  const [kind, choose] = useState("codex");
  const [model, pick] = useState("openrouter/auto");
  const [isolate, check] = useState(false);
  const [busy, wait] = useState(false);
  const [results, report] = useState<string[]>([]);
  const [custom, customize] = useState(false);
  useEffect(() => {
    customize(false);
    setCounts({});
  }, [selection]);
  useEffect(() => {
    if (Object.keys(targets).length) customize(false);
    setPaths((old) => ({
      ...old,
      ...Object.fromEntries(
        Object.values(targets).map((t) => [t.peer.id, t.path]),
      ),
    }));
  }, [targets]);
  const rows = hosts.map(({ peer, frame }) => ({
    peer,
    path: paths[peer.id] ?? frame.home ?? "",
    count: custom
      ? (counts[peer.id] ?? 0)
      : Number(
          filter
            ? peer.id === filter
            : Object.keys(targets).length
              ? !!targets[peer.id]
              : hosts.length === 1,
        ),
  }));
  const selected = rows.filter((r) => r.count > 0);
  const total = selected.reduce((n, r) => n + r.count, 0);
  const valid =
    selected.every(
      (r) => r.path.trim() && Number.isSafeInteger(r.count) && r.count <= 32,
    ) && total > 0;
  function count(id: number, n: number) {
    customize(true);
    setCounts({
      ...Object.fromEntries(rows.map((r) => [r.peer.id, r.count])),
      [id]: Math.max(0, Math.min(32, Math.floor(n))),
    });
  }
  async function launch() {
    if (
      !valid ||
      busy ||
      !task.trim() ||
      (kind === "openrouter" && !/^[a-zA-Z0-9-]+\/[\w.:-]+$/.test(model))
    )
      return;
    const summary = selected
      .map((r) => r.count + " × " + r.peer.address + " · " + r.path)
      .join("\n");
    if (
      !confirm(
        "Launch " +
          total +
          " " +
          (kind === "openrouter"
            ? "OpenRouter agents using " + model
            : kind + " agents") +
          "?\n" +
          summary +
          "\n" +
          (isolate
            ? "Each agent gets its own Git worktree."
            : "Agents in the same folder can overwrite each other."),
      )
    )
      return;
    cancel.current = false;
    wait(true);
    report([]);
    expand(false);
    const jobs = selected
      .flatMap((r) => Array.from({ length: r.count }, (_, i) => ({ ...r, i })))
      .sort((a, b) => a.i - b.i);
    async function worker() {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        if (cancel.current) return;
        const { peer, path, i, count } = job;
        if (!connected.current.some((h) => h.peer.id === peer.id)) {
          report((old) => [
            ...old,
            label(peer) + " disconnected. Skipped launch.",
          ]);
          continue;
        }
        const titleText =
          (title.trim() || "Remote task") + (count > 1 ? " #" + (i + 1) : "");
        let message;
        try {
          const result = await request<{ name: string }>(peer, {
            action: "launch",
            kind,
            model,
            path,
            title: titleText,
            prompt: task,
            isolate,
            confirm: true,
          });
          message = "Started " + result.name;
        } catch (e) {
          message = String(e);
        }
        report((old) => [...old, label(peer) + " · " + message]);
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));
    wait(false);
  }
  return (
    <div className="relative mx-auto w-full max-w-[950px] shrink-0 px-3 pb-4 sm:px-7 sm:pb-6">
      {show && (
        <div className="absolute inset-x-3 bottom-full z-10 mb-2 grid max-h-[46dvh] gap-3 overflow-auto rounded-2xl bg-[#302f2d] p-4 shadow-xl ring-1 ring-white/15 sm:inset-x-7">
          <div className="flex items-center justify-between">
            <strong>Launch settings</strong>
            <button
              className={light}
              onClick={() => expand(false)}
              aria-label="Close launch settings"
            >
              <X size={15} />
            </button>
          </div>
          <input
            aria-label="Task name"
            maxLength={36}
            className={input}
            placeholder="Task name on board (optional)"
            value={title}
            onChange={(e) => name(e.target.value)}
          />
          {!hosts.length && (
            <button className={light} onClick={connect}>
              Connect with an owner code to launch agents
            </button>
          )}
          {rows.map(({ peer, path, count: n }) => (
            <div className="grid min-w-0 gap-2" key={peer.id}>
              <div className="flex items-center gap-2">
                <label className="flex min-w-0 flex-1 gap-2">
                  <input
                    className="accent-orange-300"
                    type="checkbox"
                    checked={n > 0}
                    onChange={(e) => count(peer.id, e.target.checked ? 1 : 0)}
                  />
                  <span className="truncate">{label(peer)}</span>
                </label>
                <span className="text-xs text-stone-400">Agents</span>
                <input
                  type="number"
                  min={0}
                  max={32}
                  aria-label={"Count " + label(peer)}
                  className={input + " w-16 p-2"}
                  value={n}
                  onChange={(e) => count(peer.id, Number(e.target.value))}
                />
              </div>
              <div className="flex gap-2">
                <input
                  className={input + " flex-1 font-mono text-xs"}
                  aria-label={"Folder " + label(peer)}
                  value={path}
                  onChange={(e) =>
                    setPaths({ ...paths, [peer.id]: e.target.value })
                  }
                />
                <button
                  className={light}
                  onClick={() => manage(peer.id)}
                  aria-label={"Browse " + label(peer)}
                >
                  <FolderOpen size={16} />
                </button>
              </div>
            </div>
          ))}
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="accent-orange-300"
              checked={isolate}
              onChange={(e) => check(e.target.checked)}
            />
            Separate Git worktree from HEAD for every agent
          </label>
          <button
            className={light + " justify-center"}
            onClick={() => {
              expand(false);
              composer.current?.focus();
            }}
          >
            Done · {total} agents
          </button>
        </div>
      )}
      {(busy || results.length > 0) && (
        <div
          className="mb-2 max-h-[14dvh] overflow-y-auto rounded-xl bg-black/20 p-3 text-xs text-stone-300"
          role="status"
        >
          {busy ? (
            <button
              className={light}
              onClick={() => {
                cancel.current = true;
                report((old) => [
                  ...old,
                  "Cancelled queued launches. Requests already sent may still start.",
                ]);
              }}
            >
              Launching… Cancel queued agents
            </button>
          ) : (
            <button
              className="float-right p-1"
              aria-label="Dismiss results"
              onClick={() => report([])}
            >
              <X size={14} />
            </button>
          )}
          {results.map((r, i) => (
            <div className="break-all py-0.5" key={i}>
              {r}
            </div>
          ))}
        </div>
      )}
      <div className="rounded-[20px] border border-solid border-white/10 bg-[#30302f] p-2.5 shadow-lg focus-within:border-white/25">
        <textarea
          ref={composer}
          rows={2}
          value={task}
          aria-label="Agent task"
          placeholder="What should the agents work on?"
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy) {
              if (!valid) expand(true);
              else void launch();
            }
          }}
          className="block w-full resize-none border-none bg-transparent px-2 py-1 font-sans text-[15px] leading-6 text-white outline-none placeholder:text-stone-400"
        />
        {kind === "openrouter" && (
          <div className="mb-2 grid gap-1 px-1">
            <input
              aria-label="OpenRouter model"
              placeholder="provider/model"
              className={input + " font-mono"}
              value={model}
              onChange={(e) => pick(e.target.value.trim())}
            />
            <span className="text-xs text-stone-400">
              Via OpenCode on each host · OpenRouter usage may incur charges
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1">
          <select
            aria-label="Agent provider"
            className="max-w-32 rounded-lg border-none bg-[#30302f] px-1 py-2 text-xs font-semibold text-stone-200"
            value={kind}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="codex">Codex</option>
            <option value="claude">Claude Code</option>
            <option value="openrouter">OpenRouter</option>
          </select>
          <button
            className="max-w-[48%] gap-1 rounded-lg px-2 py-2 text-xs text-stone-300 hover:bg-white/5"
            aria-label="Launch settings"
            onClick={() => expand(!show)}
          >
            <Monitor size={14} className="shrink-0" />
            <span className="truncate">
              {total
                ? total +
                  " on " +
                  (selected.length === 1
                    ? label(selected[0].peer)
                    : selected.length + " hosts")
                : "Machines"}
            </span>
            <ChevronDown className="shrink-0" size={13} />
          </button>
          {isolate && <GitBranch size={15} className="text-orange-200" />}
          <button
            aria-label={"Launch " + total + " agents"}
            onClick={() =>
              !hosts.length ? connect() : !valid ? expand(true) : void launch()
            }
            disabled={
              busy ||
              !task.trim() ||
              (kind === "openrouter" && !/^[\w-]+\/[\w.:-]+$/.test(model))
            }
            className="ml-auto size-9 justify-center rounded-full bg-[#f09b72] text-black disabled:opacity-40"
          >
            <ArrowUp size={19} />
          </button>
        </div>
      </div>
    </div>
  );
}

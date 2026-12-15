import { useState, useEffect, useCallback, useRef } from "react";
import {
  Boxes,
  Plus,
  PanelsTopLeft,
  Server,
  Laptop,
  ChevronRight,
  X,
  Search,
  CircleDashed,
  CircleCheck,
  CircleAlert,
  Terminal,
  Network,
  PanelLeft,
  ArrowUpRight,
  Cpu,
  Unplug,
  Layers,
  Workflow,
  Asterisk,
  SquareTerminal,
} from "lucide-react";
import {
  Machine,
  address,
  label,
  type Host,
  type Frame,
  type Peer,
} from "./connection";
import { type Target } from "./owner";
import { Composer } from "./composer";
import { button, input, light } from "./styles";
export type { Peer } from "./connection";
const lanes = [
  {
    title: "Running",
    icon: CircleDashed,
    color: "text-sky-300",
    empty: "No active agents",
  },
  {
    title: "Needs attention",
    icon: CircleAlert,
    color: "text-amber-300",
    empty: "No requests for input",
  },
  {
    title: "Finished",
    icon: CircleCheck,
    color: "text-emerald-300",
    empty: "No finished sessions",
  },
];
export function lane(s: string) {
  return ["blocked", "error"].includes(s)
    ? 1
    : ["done", "exited", "stopped"].includes(s)
      ? 2
      : 0;
}
const row =
  "w-full rounded-lg px-3 py-2.5 text-left text-[13px] hover:bg-white/5 ";
const muted = "text-[#a5a5a3]";
function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2 text-xl font-semibold tracking-tight">
      <div className="flex size-8 items-center justify-center rounded-[10px] bg-[#ef9067] text-[#221913]">
        <Layers size={21} strokeWidth={2.4} />
      </div>
      Pikka
    </div>
  );
}
export function Remote({
  peersFound = [],
  embedded = false,
}: {
  peersFound?: string[];
  embedded?: boolean;
}) {
  const [peers, set] = useState<Peer[]>([]);
  const [frames, update] = useState<Record<number, Frame | undefined>>({});
  const [targets, setTargets] = useState<Record<number, Target>>({});
  const [selection, setSelection] = useState(0);
  const [filter, select] = useState(0);
  const [query, search] = useState("");
  const [drawer, view] = useState<number | "add" | "providers" | null>(null);
  const [focus, open] = useState<{ id: string; host: number }>();
  const [error, report] = useState("");
  const [menu, toggle] = useState(false);
  const [origin, setOrigin] = useState("");
  const counter = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const onFrame = useCallback(
    (id: number, data?: Frame) => update((old) => ({ ...old, [id]: data })),
    [],
  );
  useEffect(() => {
    if (!embedded)
      try {
        setOrigin(address(location.origin));
      } catch {}
  }, [embedded]);
  useEffect(() => {
    const d = dialog.current!;
    if (drawer !== null) {
      if (!d.open) d.showModal();
      d.scrollTop = 0;
    } else d.close();
  }, [drawer]);
  function show(d: typeof drawer, id?: string) {
    toggle(false);
    report("");
    open(typeof d === "number" && id ? { id, host: d } : undefined);
    view(d);
  }
  function remove(id: number) {
    set((old) => old.filter((p) => p.id !== id));
    onFrame(id);
    if (filter === id) select(0);
    show(null);
  }
  const hosts: Host[] = peers.flatMap((peer) => {
    const frame = frames[peer.id];
    return frame ? [{ peer, frame }] : [];
  });
  const all = hosts.flatMap(({ peer, frame }) =>
    frame.agents.map((agent) => ({ peer, agent, frame })),
  );
  const cards = all.filter(
    ({ peer, agent }) =>
      (!filter || filter === peer.id) &&
      [agent.app, agent.task, agent.model, agent.id, label(peer)]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const detail =
    focus && frames[focus.host]?.agents.find((a) => a.id === focus.id);
  const current = peers.find((p) => p.id === filter);
  const askHosts = hosts.filter(
    (h) =>
      (h.frame.scope === "agent" || h.frame.scope === "project") &&
      (!filter || filter === h.peer.id),
  );
  const owners = hosts.filter(
    (h) => h.frame.scope === "owner" && !h.frame.offline,
  );
  function choose(id: number) {
    select(id);
    setSelection((v) => v + 1);
    toggle(false);
    search("");
  }
  function sidebar() {
    return (
      <div
        role="navigation"
        aria-label="Mesh machines"
        className="flex h-full min-h-0 w-[235px] shrink-0 flex-col gap-5 bg-[#181818] px-3 py-5"
      >
        <Brand />
        <button
          className={row + (filter ? muted : "bg-white/[.075] text-white")}
          onClick={() => choose(0)}
        >
          <PanelsTopLeft size={16} />
          All machines
          <span className="ml-auto font-mono text-xs text-zinc-400">
            {all.filter((x) => x.agent.live !== false).length}
          </span>
        </button>
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className={
              "mb-2 flex items-center justify-between px-3 text-xs font-medium " +
              muted
            }
          >
            Machines
            <button aria-label="Add machine" onClick={() => show("add")}>
              <Plus size={16} />
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto">
            {peers.map((p) => {
              const f = frames[p.id];
              const Icon = f?.platform === "linux" ? Server : Laptop;
              return (
                <div
                  key={p.id}
                  className={
                    "mb-1 flex items-center rounded-lg " +
                    (filter === p.id ? "bg-white/10" : "hover:bg-white/5")
                  }
                >
                  <button
                    className="min-w-0 flex-1 px-3 py-2.5 text-left"
                    onClick={() => choose(p.id)}
                  >
                    <span className="relative">
                      <Icon size={17} />
                      <span
                        className={
                          "absolute -bottom-1 -right-1 size-2 rounded-full ring-2 ring-[#181818] " +
                          (f ? "bg-emerald-400" : "bg-zinc-500")
                        }
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">
                        {label(p)}
                      </span>
                      <span className={"mt-1 block text-[11px] " + muted}>
                        {f
                          ? (f.platform || f.scope) +
                            " · " +
                            f.agents.filter((a) => a.live !== false).length +
                            " live"
                          : "Not connected"}
                      </span>
                    </span>
                  </button>
                  <button
                    className="p-2 text-zinc-400 hover:text-white"
                    aria-label={"Manage " + label(p)}
                    onClick={() => show(p.id)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              );
            })}
          </div>
          <button className={row + muted} onClick={() => show("add")}>
            <Plus size={16} />
            Connect machine
          </button>
        </div>
        <div>
          <button className={row + muted} onClick={() => show("providers")}>
            <Cpu size={16} />
            Providers
          </button>
          <div className={"flex items-center gap-2 px-3 pt-3 text-xs " + muted}>
            <Network size={15} />
            {hosts.length} connected
          </div>
        </div>
      </div>
    );
  }
  return (
    <div
      className={
        (embedded ? "h-[calc(96dvh-3.5rem)]" : "h-dvh") +
        " relative flex min-w-0 overflow-hidden bg-[#212120] text-sm text-[#eeeDE9]"
      }
    >
      <div className="hidden lg:block">{sidebar()}</div>
      {menu && (
        <div className="absolute inset-0 z-30 flex lg:hidden">
          <div className="z-10 h-full">{sidebar()}</div>
          <button
            aria-label="Close sidebar"
            className="absolute inset-0 bg-black/60"
            onClick={() => toggle(false)}
          />
        </div>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 border-0 border-b border-solid border-white/[.08] px-4 text-xs text-stone-400 sm:px-7">
          <button
            className="p-1 lg:hidden"
            onClick={() => toggle(true)}
            aria-label="Machines"
          >
            <PanelLeft size={18} />
          </button>
          <button
            className="shrink-0 hover:text-white"
            onClick={() => choose(0)}
          >
            Mesh
          </button>
          <ChevronRight size={13} />
          <span className="truncate text-stone-200">
            {current ? label(current) : "All machines"}
          </span>
          <button
            className="ml-auto shrink-0 rounded-lg bg-white/[.07] px-3 py-2 font-medium text-stone-200 hover:bg-white/10"
            onClick={() => show(current?.id ?? "add")}
          >
            {current ? (
              <>
                <Terminal size={14} />
                Machine
              </>
            ) : (
              <>
                <Plus size={14} />
                Connect
              </>
            )}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-6 sm:px-7">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="m-0 font-serif text-[32px] font-normal tracking-tight sm:text-[36px]">
                Agent board
              </h1>
              <div className={"mt-1 text-xs " + muted}>
                {cards.filter((a) => a.agent.live !== false).length} live ·{" "}
                {cards.filter((a) => lane(a.agent.state) === 1).length} need
                attention
              </div>
            </div>
            {peers.length > 0 && (
              <label className="flex min-w-0 items-center gap-2 rounded-lg bg-black/15 px-3 py-2 text-stone-400 ring-1 ring-white/10">
                <Search size={15} />
                <input
                  aria-label="Search agents"
                  className="w-36 border-none bg-transparent text-sm text-white outline-none"
                  placeholder="Search agents"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            )}
          </div>
          {!peers.length ? (
            <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-[4vh] text-center">
              <div className="flex h-20 items-center justify-center text-orange-300">
                <Laptop size={27} />
                <div className="w-9 border-0 border-t border-dashed border-[#9e705b]" />
                <div className="flex size-14 items-center justify-center rounded-2xl bg-[#3e3029] ring-1 ring-[#80523b]">
                  <Boxes size={30} />
                </div>
                <div className="w-9 border-0 border-t border-dashed border-[#9e705b]" />
                <Server size={26} />
              </div>
              <h2 className="m-0 font-serif text-3xl font-normal">
                Where should we work?
              </h2>
              <p className={"m-0 max-w-xs text-sm leading-6 " + muted}>
                Connect a laptop or server to launch agents and follow their
                work here.
              </p>
              <button
                className="mt-2 rounded-xl bg-[#ef986e] px-4 py-3 font-semibold text-[#291910] hover:bg-orange-200"
                onClick={() => show("add")}
              >
                <Plus size={16} />
                Connect a machine
              </button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              {lanes.map(({ title, color, icon: Icon, empty }, i) => {
                const tasks = cards.filter((x) => lane(x.agent.state) === i);
                return (
                  <section key={title} className="min-w-0">
                    <div className="mb-3 flex items-center gap-2 text-[13px] font-medium">
                      <Icon size={16} className={color} />
                      {title}
                      <span className="rounded-md bg-white/[.06] px-1.5 py-0.5 font-mono text-[11px] text-stone-400">
                        {tasks.length}
                      </span>
                    </div>
                    {!tasks.length && (
                      <div className="rounded-xl border border-dashed border-white/10 p-5 text-center text-xs text-stone-500">
                        {empty}
                      </div>
                    )}
                    {tasks.map(({ peer, agent: a, frame }) => (
                      <button
                        key={peer.id + "-" + a.id}
                        onClick={() => show(peer.id, a.id)}
                        className="mb-3 block w-full rounded-xl bg-[#2b2b2a] p-4 text-left shadow-sm ring-1 ring-white/[.075] transition hover:-translate-y-0.5 hover:ring-orange-300/40"
                      >
                        <span className="flex items-center gap-2 text-xs text-stone-300">
                          {a.app === "Claude Code" ? (
                            <Asterisk className="text-orange-300" size={18} />
                          ) : a.app === "Codex" ? (
                            <SquareTerminal
                              className="text-sky-300"
                              size={16}
                            />
                          ) : (
                            <Workflow size={16} className="text-purple-300" />
                          )}
                          {a.app}
                          <span className="ml-auto font-mono text-[11px] text-stone-400">
                            {a.id}
                          </span>
                        </span>
                        <span className="my-3 line-clamp-3 break-words text-[15px] font-medium leading-5">
                          {a.task || "Untitled session"}
                        </span>
                        {a.model && (
                          <span className="mb-3 block truncate font-mono text-[11px] text-purple-200">
                            {a.model}
                          </span>
                        )}
                        {a.progress != null && (
                          <span className="mb-3 block h-1 rounded bg-white/10">
                            <span
                              style={{ width: a.progress + "%" }}
                              className="block h-full rounded bg-sky-300"
                            />
                          </span>
                        )}
                        <span className="flex items-center gap-1.5 text-[11px] text-stone-400">
                          {frame.platform === "linux" ? (
                            <Server size={13} />
                          ) : (
                            <Laptop size={13} />
                          )}
                          <span className="truncate">{label(peer)}</span>
                          <span className={"ml-auto shrink-0 " + color}>
                            {a.state === "blocked"
                              ? "Input requested"
                              : a.state}
                            {a.progress != null ? " " + a.progress + "%" : ""}
                          </span>
                        </span>
                      </button>
                    ))}
                  </section>
                );
              })}
            </div>
          )}
          {peers
            .filter((p) => !frames[p.id])
            .map((p) => (
              <button
                key={p.id}
                className={light + " mt-3 break-all"}
                onClick={() => show(p.id)}
              >
                <Unplug size={15} />
                {label(p)} · Check connection
              </button>
            ))}
        </div>
        {askHosts.length > 0 && (
          <div className="flex flex-wrap justify-center gap-2 p-4">
            {askHosts.map((h) => (
              <button
                key={h.peer.id}
                className={button}
                onClick={() => show(h.peer.id)}
              >
                {h.frame.scope === "project"
                  ? "Chat · " + h.frame.project
                  : "Ask Codex · " + h.frame.platform}
              </button>
            ))}
          </div>
        )}
        {(!askHosts.length || owners.length > 0) && (
          <Composer
            selection={selection}
            hosts={owners}
            targets={targets}
            filter={filter}
            composer={composer}
            connect={() => show("add")}
            manage={(id) => show(id)}
          />
        )}
      </main>
      <dialog
        ref={dialog}
        onCancel={() => show(null)}
        aria-label="Mesh details"
        className="m-auto max-h-[90dvh] w-[min(94vw,48rem)] rounded-2xl border border-solid border-white/10 bg-[#1c1c1c] p-4 text-stone-100 shadow-2xl backdrop:bg-black/60 sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between">
          <strong className="text-base">
            {drawer === "add"
              ? "Connect a machine"
              : drawer === "providers"
                ? "Agent providers"
                : "Machine workspace"}
          </strong>
          <button
            aria-label="Close details"
            className={light}
            onClick={() => show(null)}
          >
            <X size={16} />
          </button>
        </div>
        {detail && focus && frames[focus.host]?.scope !== "project" && (
          <div className="mb-4 rounded-lg bg-white/5 p-3">
            <div className="mb-2 text-xs text-orange-200">
              {detail.app} · {detail.id} · {detail.state}
            </div>
            <strong className="break-words">
              {detail.task || "Untitled session"}
            </strong>
            {detail.live === false && detail.reply === undefined && (
              <div className="mt-2 text-xs text-stone-400">
                This process has ended. The terminal is closed.
              </div>
            )}
          </div>
        )}
        {drawer === "providers" && (
          <div className="grid gap-3 leading-relaxed text-stone-300">
            <strong>Codex & Claude Code</strong>Install and sign into each CLI
            on the machines that will run your agents.
            <strong>OpenRouter via OpenCode</strong>Install OpenCode with mini
            support on the host. Run /connect in OpenCode, choose OpenRouter and
            enter the key there. Use a provider/model ID from /models. Requests
            may incur charges.
            <a
              href="https://opencode.ai/docs/providers/"
              target="_blank"
              rel="noreferrer"
              className="text-orange-300"
            >
              Provider setup <ArrowUpRight size={15} />
            </a>
          </div>
        )}
        {drawer === "add" && (
          <form
            className="grid min-w-0 gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              try {
                const host = address(String(f.get("url")).trim());
                const token = String(f.get("code")).trim();
                if (!/^[0-9a-f]{64}$/.test(token))
                  return report("Enter a 64-character device code.");
                if (peers.some((p) => p.address === host))
                  return report(
                    "Already added. Disconnect before changing codes.",
                  );
                const p = { address: host, token, id: ++counter.current };
                set((old) => [p, ...old]);
                choose(0);
                show(p.id);
              } catch {
                report(
                  "Use a private https://machine.tailnet.ts.net address or local 127.0.0.1 endpoint.",
                );
              }
            }}
          >
            <p className={"m-0 leading-relaxed " + muted}>
              Use the device code issued by the host. Only enter codes on
              trusted machines. Never use the workspace key.
            </p>
            {peersFound.map((p) => (
              <button
                type="button"
                key={p}
                className={light + " break-all"}
                onClick={() => {
                  if (field.current) field.current.value = p;
                }}
              >
                {p}
              </button>
            ))}
            <input
              ref={field}
              defaultValue={origin}
              name="url"
              type="url"
              required
              aria-label="Machine address"
              placeholder="https://machine.tailnet.ts.net"
              className={input}
            />
            <input
              name="code"
              type="password"
              required
              autoComplete="off"
              aria-label="Device code"
              placeholder="Device code"
              className={input}
            />
            {error && (
              <span role="alert" className="text-amber-300">
                {error}
              </span>
            )}
            <button className={button}>Connect</button>
          </form>
        )}
        {peers.map((p) => (
          <div key={p.id} hidden={drawer !== p.id}>
            <Machine
              peer={p}
              onFrame={onFrame}
              visible={drawer === p.id}
              focus={focus?.host === p.id ? focus : undefined}
              compose={() => {
                choose(0);
                show(null);
                requestAnimationFrame(() => composer.current?.focus());
              }}
              remove={() => remove(p.id)}
              setTargets={setTargets}
            />
          </div>
        ))}
      </dialog>
    </div>
  );
}

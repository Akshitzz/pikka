"use client";
import { CodePanel, type Coding } from "./code-panel";
import { NextProject, type Project } from "./next-project";
import { useState, useRef, useEffect } from "react";
import {
  ArrowUp,
  Columns2,
  Terminal,
  Network,
  Download,
  FileCode,
  Monitor,
  Menu,
  Plus,
  Paperclip,
  LogOut,
  MessagesSquare,
  Inbox,
  X,
  Laptop,
  Smartphone,
} from "lucide-react";

type Thread = {
  id: string;
  host: string;
  files?: Record<string, string>;
  turns: { id: string; prompt: string; state: string; reply: string }[];
};
type State = {
  coding?: Coding;
  project?: Project;
  you: string;
  hosts: string[];
  drafts?: boolean;
  devices: { id: string; name: string }[];
  sessions: Thread[];
  requests: {
    id: string;
    host: string;
    from: string;
    prompt: string;
    state: string;
  }[];
};
type Offer = {
  id: string;
  name: string;
  file?: string;
  prompt?: string;
  from: string;
  size: number;
};
const field =
  "rounded-xl border border-solid border-white/15 bg-[#262524] p-3 text-base text-white w-full";
const button =
  "rounded-xl bg-white/10 hover:bg-white/15 py-2 px-3 text-sm disabled:opacity-40";
const primary = button + " bg-[#ff8656]! text-black! font-medium!";
const brand = (
  <div className="flex items-center gap-2 font-semibold text-xl tracking-tight">
    <span className="bg-[#ff8656] text-black rounded-lg px-2 py-0.5">P</span>
    Pikka
  </div>
);

export default function Mesh() {
  const socket = useRef<WebSocket | null>(null),
    bottom = useRef<HTMLDivElement>(null);
  const [online, setOnline] = useState<boolean | null>(null),
    [state, setState] = useState<State>(),
    [error, setError] = useState(""),
    [name, setName] = useState("");
  const [host, setHost] = useState(""),
    [id, setId] = useState(""),
    [draft, setDraft] = useState(""),
    [mode, setMode] = useState("Chat"),
    [menu, setMenu] = useState(false);
  const [offers, setOffers] = useState<Offer[]>([]),
    [recipient, setRecipient] = useState(""),
    [request, setRequest] = useState("");
  const [installed, setInstalled] = useState(false);
  const [build, setBuild] = useState(false),
    [pin, setPin] = useState("");
  const pinned = state?.sessions.find((t) => t.id === pin && pin !== id);
  const thread = state?.sessions.find((t) => t.id === id);
  const building = thread ? !!thread.files : build;
  const machine = thread?.host || host || state?.hosts[0] || "";
  const others = state?.devices.filter((d) => d.id !== state.you) || [];
  const target = others.find((d) => d.id === recipient)?.id || others[0]?.id;
  useEffect(() => {
    setInstalled(navigator.userAgent.includes("PikkaAndroid/"));
    setName(
      localStorage.getItem("pikka-device") ||
        (/Android/.test(navigator.userAgent)
          ? "Android"
          : /Win/.test(navigator.userAgent)
            ? "Windows"
            : "Desktop"),
    );
    fetch("/me")
      .then((r) =>
        setOnline(
          r.ok &&
            r.headers.get("content-type")?.includes("application/json") ===
              true,
        ),
      )
      .catch(() => setOnline(false));
  }, []);
  useEffect(() => {
    if (!online) return;
    let stopped = false,
      timer: number;
    function connect() {
      const ws = (socket.current = new WebSocket(
        location.origin.replace(/^http/, "ws") + "/channel",
      ));
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", name }));
      ws.onmessage = (e) => {
        if (stopped) return;
        const m = JSON.parse(e.data);
        if (m.type === "state") setState(m);
        if (m.type === "selected") {
          setId(m.id);
          setBuild(false);
          setDraft("");
        }
        if (m.type === "queued") {
          setDraft("");
          setMode("Tasks");
        }
        if (m.type === "request" || m.type === "offer")
          setOffers((old) => [m, ...old].slice(0, 20));
        if (m.type === "download") {
          const link = document.createElement("a");
          link.href = m.url;
          link.download = m.name;
          link.click();
        }
        if (m.info || m.error) setError(m.info || m.error);
      };
      ws.onclose = () => {
        if (stopped) return;
        setState(undefined);
        setOffers([]);
        timer = window.setTimeout(async () => {
          const r = await fetch("/me").catch(() => null);
          if (stopped) return;
          if (r?.status === 401) setOnline(false);
          else connect();
        }, 2000);
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket.current?.close();
    };
  }, [online, name]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [thread, mode]);
  function send(data: object) {
    if (socket.current?.readyState !== 1) {
      setError("Connection interrupted.");
      return;
    }
    setError("");
    socket.current.send(JSON.stringify(data));
  }
  function select(host: string, id = "") {
    setHost(host);
    setBuild(false);
    setId(id);
    setDraft("");
    setMode("Chat");
    setMenu(false);
  }
  async function upload(file: File, to: string) {
    if (!file.size || file.size > 8388608)
      return setError("Choose a nonempty file up to 8 MiB.");
    const reader = new FileReader();
    reader.onload = () =>
      send({
        type: "offer",
        name: file.name,
        base64: String(reader.result).split(",")[1],
        to,
      });
    reader.onerror = () => setError("Cannot read this file.");
    reader.readAsDataURL(file);
  }
  const picker = (to: string) => (
    <label
      className={button + " inline-flex items-center gap-2 cursor-pointer"}
    >
      <Paperclip size={16} /> Choose file
      <input
        type="file"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload(file, to);
          e.target.value = "";
        }}
      />
    </label>
  );
  const shell =
    "h-dvh bg-[#1b1b1a] text-[#f5f3ec] text-sm [color-scheme:dark] [&_button]:cursor-pointer";
  if (!online || !state)
    return (
      <div className={shell + " grid place-items-center px-6 overflow-auto"}>
        {online !== false ? (
          <div>
            {brand}
            <p>Connecting…</p>
          </div>
        ) : (
          <form
            className="grid gap-4 max-w-sm w-full"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const r = await fetch("/signin", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  login: data.get("login"),
                  password: data.get("password"),
                }),
              }).catch(() => null);
              if (r?.status !== 204)
                return setError(
                  r?.status === 429
                    ? "Too many attempts. Wait a minute."
                    : r?.status === 401
                      ? "Check your login and password."
                      : "Relay unavailable. Check your address.",
                );
              localStorage.setItem("pikka-device", name);
              setError("");
              setOnline(true);
            }}
          >
            {brand}
            <h1 className="text-3xl tracking-tight font-medium my-3">
              Sign in to your devices
            </h1>
            <label>
              Login
              <input
                className={field + " mt-2"}
                name="login"
                defaultValue="pikka"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <input
                className={field + " mt-2"}
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              This device
              <input
                className={field + " mt-2"}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={48}
                required
              />
            </label>
            {error && <div role="alert">{error}</div>}
            <button
              disabled={!name.trim()}
              className={primary + " justify-center py-3!"}
            >
              Sign in
            </button>
          </form>
        )}
      </div>
    );
  return (
    <div className={shell + " flex overflow-hidden"}>
      {menu && (
        <button
          aria-label="Close sidebar"
          className="absolute inset-0 z-10 bg-black/50 md:hidden"
          onClick={() => setMenu(false)}
        />
      )}
      <div
        className={
          (menu ? "flex" : "hidden") +
          " absolute md:static z-20 md:flex h-full flex-col w-64 shrink-0 bg-[#141413] p-4 gap-2"
        }
      >
        <div className="flex justify-between items-center mb-5">
          {brand}
          <button aria-label="New chat" onClick={() => select(machine)}>
            <Plus />
          </button>
        </div>
        <div className="text-xs text-stone-400">Computers</div>
        {state.hosts.map((h) => (
          <button
            key={h}
            onClick={() => select(h)}
            className={button + (h === machine ? "" : " bg-transparent!")}
          >
            <Monitor size={16} />
            {h}
            <span className="ml-auto size-2 bg-green-400 rounded-full" />
          </button>
        ))}
        <div className="text-xs text-stone-400 mt-5">Sessions</div>

        <div className="overflow-auto flex-1 min-w-0">
          {state.sessions
            .slice()
            .reverse()
            .map((t) => (
              <button
                key={t.id}
                className={
                  button +
                  " w-full text-left mb-1 " +
                  (id === t.id ? "" : "bg-transparent!")
                }
                onClick={() => select(t.host, t.id)}
              >
                <MessagesSquare size={15} className="shrink-0" />
                <span className="truncate">
                  {t.turns[0]?.prompt}
                  <small className="block text-stone-400">
                    {t.host} · {t.turns.at(-1)?.state}
                  </small>
                </span>
              </button>
            ))}
        </div>
        {!installed && (
          <a href="/android" download className="text-stone-400 text-xs">
            <Smartphone size={15} />
            Download Android APK
          </a>
        )}
        <button
          className="pt-3 text-stone-300"
          onClick={async () => {
            const r = await fetch("/signout", { method: "POST" }).catch(
              () => null,
            );
            if (r?.ok) location.reload();
            else setError("Sign out failed. Try again.");
          }}
        >
          <LogOut size={15} />
          Sign out · {name}
        </button>
      </div>
      <div className="min-w-0 flex-1 flex flex-col">
        <div className="flex p-3 gap-2 items-center border-b border-solid border-white/10 border-x-0 border-t-0">
          <button
            className="md:hidden"
            aria-label="Open sidebar"
            onClick={() => setMenu(true)}
          >
            <Menu size={20} />
          </button>
          <select
            aria-label="Computer"
            className="bg-transparent text-inherit text-sm min-w-0 max-w-36 border-none"
            value={machine}
            onChange={(e) => select(e.target.value)}
          >
            {machine && !state.hosts.includes(machine) && (
              <option>{machine}</option>
            )}
            {state.hosts.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <div className="ml-auto flex gap-1">
            {["Chat", "Tasks", "Files"].map((m, i) => (
              <button
                key={m}
                onClick={() => {
                  setMode(m);
                  setError("");
                }}
                className={
                  button +
                  " px-2! " +
                  (mode === m ? "" : "bg-transparent! text-stone-400")
                }
              >
                {m}
                {(i === 2
                  ? offers.length
                  : i === 1
                    ? state.requests.length
                    : 0) || ""}
              </button>
            ))}
          </div>
        </div>
        {mode === "Chat" && state.sessions.length > 0 && (
          <div className="flex overflow-auto shrink-0 items-center px-3 py-2 gap-2 bg-black/15">
            <button
              className={button}
              aria-label="Workspace"
              onClick={() => select(machine)}
            >
              <Plus size={15} />
            </button>
            {state.sessions.map((t) => (
              <div
                key={t.id}
                className={
                  "flex items-center rounded-lg shrink-0 pr-2 " +
                  (id === t.id ? "bg-white/10" : "")
                }
              >
                <button
                  className={button + " bg-transparent!"}
                  onClick={() => select(t.host, t.id)}
                >
                  <span
                    className={
                      "size-2 rounded-full " +
                      (t.turns.at(-1)?.state === "running"
                        ? "bg-orange-400 animate-pulse"
                        : t.turns.at(-1)?.state === "error"
                          ? "bg-red-400"
                          : "bg-emerald-400")
                    }
                  />
                  <span className="max-w-32 truncate">
                    {t.turns[0]?.prompt}
                  </span>
                </button>
                {t.id !== id && (
                  <button
                    className="hidden lg:flex"
                    aria-label={"Pin " + t.host}
                    onClick={() => setPin(t.id)}
                  >
                    <Columns2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {error && (
          <button
            className="bg-orange-300/10 p-3 justify-center text-orange-200"
            onClick={() => setError("")}
          >
            {error}
            <X size={14} />
          </button>
        )}
        <div className="flex min-h-0 flex-1">
          <div className="overflow-auto flex-1 min-w-0">
            <div className="max-w-3xl mx-auto px-5 py-7 grid gap-5 [overflow-wrap:anywhere]">
              {mode === "Chat" ? (
                thread ? (
                  <>
                    <button
                      className="text-xs text-stone-400 justify-self-end"
                      disabled={thread.turns.at(-1)?.state === "running"}
                      onClick={() => send({ type: "close", id })}
                    >
                      Close shared chat <X size={14} />
                    </button>
                    {thread.files && Object.keys(thread.files).length > 0 && (
                      <div className="grid min-w-0 gap-2">
                        <div className="text-stone-400 text-xs">
                          Project files · Latest revision
                        </div>
                        {Object.entries(thread.files).map(([file, content]) => (
                          <details
                            key={file}
                            className="bg-black/20 rounded-xl p-3"
                          >
                            <summary className="font-mono text-orange-200">
                              {file}
                            </summary>
                            <pre className="max-h-64 overflow-auto text-xs">
                              {content}
                            </pre>
                            <button
                              className={button}
                              onClick={() =>
                                send({ type: "downloadFile", id, name: file })
                              }
                            >
                              <Download size={15} />
                              Download
                            </button>
                          </details>
                        ))}
                        <select
                          className={field}
                          aria-label="Hand off a copy"
                          value=""
                          onChange={(e) =>
                            send({ type: "fork", id, host: e.target.value })
                          }
                        >
                          <option disabled value="">
                            Hand off a copy to…
                          </option>
                          {state.hosts.map((h) => (
                            <option key={h}>{h}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {thread.turns.map((t) => (
                      <div
                        key={t.id}
                        className="grid gap-5 text-base leading-relaxed whitespace-pre-wrap"
                      >
                        <div className="justify-self-end bg-[#343332] px-4 py-3 rounded-2xl max-w-[90%]">
                          {t.prompt}
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-orange-300 mb-2">
                            {machine} · {t.state}
                          </div>
                          {t.reply || "Thinking…"}
                        </div>
                      </div>
                    ))}
                  </>
                ) : (
                  <div className="grid gap-4 min-w-0">
                    <div className="flex gap-2 items-center text-stone-400 font-mono text-xs">
                      <Network size={16} /> MESH / {state.hosts.length} HOSTS /{" "}
                      {state.devices.length} CLIENTS
                    </div>
                    <h1 className="m-0 font-medium text-3xl tracking-tight">
                      Workspace
                    </h1>
                    {state.coding && (
                      <CodePanel coding={state.coding} send={send} />
                    )}
                    {state.project && (
                      <NextProject project={state.project} send={send} />
                    )}
                    <div className="grid sm:grid-cols-2 gap-3">
                      {state.hosts.map((h) => (
                        <button
                          key={h}
                          onClick={() => select(h)}
                          className={
                            button +
                            " flex-col items-start! p-4! " +
                            (machine === h ? "ring-1 ring-orange-400" : "")
                          }
                        >
                          <div className="flex w-full gap-2 items-center">
                            <Laptop size={18} />
                            {h}
                            <span className="ml-auto text-emerald-400 text-xs">
                              Online
                            </span>
                          </div>
                          <span className="text-stone-400 text-xs">
                            {
                              state.sessions.filter(
                                (t) =>
                                  t.host === h &&
                                  t.turns.at(-1)?.state === "running",
                              ).length
                            }{" "}
                            running
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      {state.devices.map((d) => (
                        <span
                          key={d.id}
                          className="bg-black/20 text-xs text-stone-300 px-3 py-2 rounded-lg"
                        >
                          {d.name}
                          {d.id === state.you ? " · You" : ""}
                        </span>
                      ))}
                    </div>
                    <div className="font-mono text-xs text-stone-400 mt-3">
                      AGENT SESSIONS
                    </div>
                    {!state.sessions.length && (
                      <div className="text-stone-400">
                        Select a computer and send your first request below.
                      </div>
                    )}
                    {state.sessions
                      .slice()
                      .reverse()
                      .map((t) => (
                        <button
                          key={t.id}
                          className={button + " w-full min-w-0 text-left"}
                          onClick={() => select(t.host, t.id)}
                        >
                          <Terminal size={16} className="shrink-0" />
                          <span className="truncate">{t.turns[0]?.prompt}</span>
                          <span className="ml-auto text-stone-400 shrink-0 text-xs">
                            {t.host} · {t.turns.at(-1)?.state}
                          </span>
                        </button>
                      ))}
                  </div>
                )
              ) : mode === "Tasks" ? (
                <>
                  <Inbox color="#ff8656" />
                  <h2 className="m-0">Tasks for review</h2>
                  <div className="text-stone-400">
                    Copy a task into your coding agent on the chosen computer.
                    Queuing a task does not run it.
                  </div>
                  {state.requests.map((t) => (
                    <div key={t.id} className="bg-white/5 p-4 rounded-xl">
                      <small>
                        {t.from} → {t.host} · {t.state}
                      </small>
                      <p className="whitespace-pre-wrap">{t.prompt}</p>
                      <div className="flex gap-2">
                        <button
                          className={button}
                          onClick={() =>
                            navigator.clipboard.writeText(t.prompt).then(
                              () => setError("Task copied."),
                              () =>
                                setError("Select and copy the text manually."),
                            )
                          }
                        >
                          Copy task
                        </button>
                        <button
                          className={button}
                          onClick={() => send({ type: "dismiss", id: t.id })}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <h2 className="m-0">Share files</h2>
                  {offers.map((o) => (
                    <div key={o.id} className="p-4 bg-white/5 rounded-xl">
                      {o.name} ·{" "}
                      {o.file ? o.file + " (" + o.size + " bytes)" : o.prompt}
                      <div className="flex gap-3 mt-4">
                        {o.file ? (
                          <button
                            className={primary}
                            onClick={() => {
                              send({ type: "accept", id: o.id });
                              setOffers((a) => a.filter((f) => f !== o));
                            }}
                          >
                            Accept
                          </button>
                        ) : (
                          picker(o.from)
                        )}
                        <button
                          className={button}
                          onClick={() => {
                            if (o.file) send({ type: "decline", id: o.id });
                            setOffers((a) => a.filter((f) => f !== o));
                          }}
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                  {target ? (
                    <>
                      <select
                        className={field}
                        aria-label="Send to"
                        value={target}
                        onChange={(e) => setRecipient(e.target.value)}
                      >
                        {others.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <div>{picker(target)}</div>
                      <div>Up to 8 MiB. Offers expire in five minutes.</div>
                      <input
                        className={field}
                        placeholder="Which file do you need?"
                        value={request}
                        onChange={(e) => setRequest(e.target.value)}
                      />
                      <button
                        className={button}
                        disabled={!request.trim()}
                        onClick={() => {
                          send({
                            type: "request",
                            to: target,
                            prompt: request,
                          });
                          setRequest("");
                        }}
                      >
                        Request file
                      </button>
                    </>
                  ) : (
                    <p>
                      Sign in on another device and keep both apps open to share
                      files.
                    </p>
                  )}
                </>
              )}
              <div ref={bottom} />
            </div>
          </div>
          {pinned && mode === "Chat" && (
            <div className="hidden lg:block w-[42%] overflow-auto bg-black/20 p-5">
              <div className="flex gap-2 items-center text-stone-300">
                <Terminal size={16} />
                {pinned.host} · {pinned.turns.at(-1)?.state}
                <button
                  className="ml-auto"
                  aria-label="Unpin"
                  onClick={() => setPin("")}
                >
                  <X size={16} />
                </button>
              </div>
              {pinned.turns.map((t) => (
                <div
                  key={t.id}
                  className="whitespace-pre-wrap break-words leading-6"
                >
                  <p className="text-orange-300">{t.prompt}</p>
                  {t.reply || "Thinking…"}
                </div>
              ))}
            </div>
          )}
        </div>
        {mode !== "Files" && (
          <form
            className="w-full max-w-3xl mx-auto p-4"
            onSubmit={(e) => {
              e.preventDefault();
              send({
                type: mode === "Chat" ? "ask" : "task",
                prompt: draft,
                host: machine,
                session: thread?.id,
                build: building,
              });
            }}
          >
            {mode === "Chat" && state.drafts && !thread && (
              <div className="mb-2 flex gap-2">
                <button
                  type="button"
                  aria-pressed={!build}
                  className={button + (!build ? " text-orange-300" : "")}
                  onClick={() => setBuild(false)}
                >
                  Ask
                </button>
                <button
                  type="button"
                  aria-pressed={build}
                  className={button + (build ? " text-orange-300" : "")}
                  onClick={() => setBuild(true)}
                >
                  <FileCode size={15} />
                  Build site
                </button>
              </div>
            )}
            <div className="bg-[#292826] rounded-2xl p-3 flex items-end gap-2">
              <textarea
                aria-label="Message"
                placeholder={
                  mode === "Chat"
                    ? building
                      ? "Describe a small site or change…"
                      : "Message " + machine + "…"
                    : "Describe a task for " + machine + "…"
                }
                className="bg-transparent p-2 text-white text-base font-sans flex-1 min-w-0 resize-none border-none"
                rows={2}
                maxLength={3500}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    matchMedia("(pointer:fine)").matches
                  ) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit(
                      e.currentTarget.form.querySelector<HTMLButtonElement>(
                        "button[aria-label=Send]",
                      )!,
                    );
                  }
                }}
              />
              <button
                aria-label="Send"
                className={primary}
                disabled={
                  !draft.trim() ||
                  !state.hosts.includes(machine) ||
                  (mode === "Chat" && thread?.turns.at(-1)?.state === "running")
                }
              >
                {mode === "Chat" ? <ArrowUp size={18} /> : "Queue"}
              </button>
            </div>
            <div className="text-center text-xs mt-2 text-stone-400">
              {mode === "Chat"
                ? building
                  ? "Static files · Temporary project · Download to keep"
                  : "Text only · Recent context · Temporary history"
                : "Requires local review"}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

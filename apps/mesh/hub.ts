import { CodeSession, codeConfig } from "./code";
import { checkout } from "./heading";
import { NextJob } from "./next-job";
import { planFor } from "./next-project";
import { providers } from "./providers";
// Single-account WSS relay behind a trusted HTTPS reverse proxy.
import type { ServerWebSocket } from "bun";
import { join, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { projectPrompt, revise, type Snapshot } from "./draft";
import { bridge } from "./worker";

const key = () => randomBytes(24).toString("hex");
type Peer = {
  id: string;
  name: string;
  role: "client" | "worker";
  session: string;
  last: number;
};
type Socket = ServerWebSocket<Peer>;
type Turn = {
  id: string;
  prompt: string;
  reply: string;
  state: "running" | "done" | "error";
};
type Thread = { id: string; host: string; files?: Snapshot; turns: Turn[] };
type Request = {
  id: string;
  host: string;
  prompt: string;
  state: string;
  from: string;
};
const peers = new Map<string, Socket>();
const sessions = new Map<string, Thread>();
const requests = new Map<string, Request>();
const transfers = new Map<
  string,
  { bytes: Buffer; name: string; expires: number; session?: string }
>();
const offers = new Map<
  string,
  { from: string; to: string; name: string; size: number; expires: number }
>();
const workers = new Map<string, (id: string, prompt: string) => void>();
const active = new Map<
  string,
  { thread: Thread; timer: ReturnType<typeof setTimeout> }
>();
const max = 8 * 1024 * 1024;
const coding = process.env.PIKKA_CODE_REPO
  ? await CodeSession.open(
      codeConfig(
        process.env.PIKKA_CODE_REPO,
        process.env.PIKKA_CODE_HOST || "",
        JSON.parse(process.env.PIKKA_CODE_FILES || "[]"),
        process.env.PIKKA_CODE_PUBLISH === "private",
      ),
      sync,
    )
  : undefined;
const nextJob = process.env.PIKKA_NEXT_REPO
  ? new NextJob(
      planFor(process.env.PIKKA_NEXT_REPO, process.env.PIKKA_NEXT_HOST || ""),
      sync,
    )
  : undefined;
if (nextJob && process.env.PIKKA_NEXT_EDITS === "heading")
  nextJob.resume(
    await checkout(planFor(nextJob.state.repo, nextJob.state.host)),
  );
const login = process.env.PIKKA_LOGIN || "pikka";
const passwordHash = process.env.PIKKA_PASSWORD_HASH;
if (!passwordHash?.startsWith("$argon2id$"))
  throw Error(
    "Set PIKKA_PASSWORD_HASH to the Argon2id hash of the account password.",
  );
const auto = process.env.PIKKA_TUNNEL === "ngrok";
let origin = auto ? "" : process.env.PIKKA_ORIGIN || "";
const local =
  origin ===
  "http://127.0.0.1:" + Number(process.env.PIKKA_RELAY_PORT || 17780);
if (
  !auto &&
  !local &&
  (!origin.startsWith("https://") || new URL(origin).origin !== origin)
)
  throw Error("Set the exact public HTTPS origin");
const cookie = local ? "pikka" : "__Host-pikka";
const auth = new Map<string, number>();
const secure = local ? "" : "; Secure";
const attempts: number[] = [];
function valid(session: string) {
  return (auth.get(session) || 0) > Date.now();
}
function revoke(session: string) {
  auth.delete(session);
  for (const client of peers.values())
    if (client.data.session === session) client.close(1008, "Sign in again");
}
setInterval(() => {
  for (const session of auth.keys()) if (!valid(session)) revoke(session);
}, 30000);
const out = resolve(import.meta.dir, "../web/out");
const apk = resolve(
  import.meta.dir,
  "../android/app/build/outputs/apk/debug/app-debug.apk",
);
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' " +
    origin.replace(/^http/, "ws") +
    "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
};
function push(ws: Socket, msg: object) {
  ws.send(JSON.stringify(msg));
}
function fail(ws: Socket, error: string) {
  push(ws, { error });
}
function sync() {
  const state = {
    type: "state",
    hosts: [...workers.keys()],
    drafts: true,
    coding:
      coding && (coding.available || coding.state.phase !== "ready")
        ? coding.state
        : undefined,
    project:
      nextJob && (nextJob.available || nextJob.state.status !== "ready")
        ? nextJob.state
        : undefined,
    sessions: [...sessions.values()],
    requests: [...requests.values()],
    devices: [...peers.values()]
      .filter((p) => p.data.role === "client" && p.data.name)
      .map((p) => ({ id: p.data.id, name: p.data.name })),
  };
  for (const p of peers.values())
    if (p.data.role === "client" && p.data.name)
      push(p, { ...state, you: p.data.id, login });
}
function complete(id: string, reply: string, error = false) {
  const job = active.get(id);
  if (!job) return;
  clearTimeout(job.timer);
  active.delete(id);
  const t = job.thread.turns.at(-1)!;
  if (!error && job.thread.files) {
    try {
      const update = revise(job.thread.files, reply);
      job.thread.files = update.files;
      reply = update.summary;
    } catch {
      error = true;
      reply =
        "No files changed. Ask for a smaller static page with index.html and under 2400 bytes.";
    }
  }
  t.reply = reply.slice(0, 24000);
  t.state = error ? "error" : "done";
  sync();
}
function attach(name: string, run: (id: string, prompt: string) => void) {
  if (workers.has(name)) throw Error("Duplicate host");
  workers.set(name, run);
  sync();
  return () => {
    if (workers.get(name) !== run) return;
    workers.delete(name);
    for (const [id, j] of active)
      if (j.thread.host === name)
        complete(id, "Computer disconnected. Check before retrying.", true);
    sync();
  };
}
const removers = new Map<string, () => void>();
function text(v: unknown, n: number) {
  return typeof v === "string" && v.trim().length <= n && !v.includes("\0")
    ? v.trim()
    : "";
}
function handle(ws: Socket, m: any) {
  const user = ws.data;
  if (!m || typeof m !== "object") return;
  if (m.type === "hello" && !user.name) {
    const name = text(m.name, 48);
    if (!name || /[\x00-\x1f]/.test(name)) return ws.close();
    if (user.role === "worker") {
      if (workers.has(name)) return ws.close(1008, "Name in use");
      removers.set(
        user.id,
        attach(name, (id, prompt) => push(ws, { type: "turn", id, prompt })),
      );
    }
    user.name = name;
    sync();
    return;
  }
  if (!user.name) return ws.close();
  if (user.role === "worker") {
    if (
      m.type === "result" &&
      active.get(m.id)?.thread.host === user.name &&
      typeof m.reply === "string"
    )
      complete(m.id, m.reply, m.error === true);
    return;
  }
  if (typeof m.type === "string" && m.type.startsWith("code")) {
    if (!coding?.handle(m))
      fail(ws, "This coding session is busy, unavailable or out of date.");
    return;
  }
  if (m.type === "createNext" || m.type === "updateNext") {
    if (!nextJob?.start(m))
      fail(
        ws,
        "The project is unavailable, changed, or busy. Check the heading and latest revision.",
      );
    return;
  }
  if (m.type === "fork") {
    const source = sessions.get(m.id);
    if (
      !source?.files ||
      !source.files["index.html"] ||
      !workers.has(m.host) ||
      sessions.size >= 40 ||
      source.turns.at(-1)?.state === "running"
    )
      return fail(ws, "Cannot hand off this project right now.");
    const id = key();
    sessions.set(id, {
      id,
      host: m.host,
      files: { ...source.files },
      turns: [
        {
          id: key(),
          state: "done",
          prompt: "Project from " + source.host,
          reply: "Files copied. Describe the next change.",
        },
      ],
    });
    push(ws, { type: "selected", id });
    sync();
    return;
  }
  if (m.type === "downloadFile") {
    const files = sessions.get(m.id)?.files;
    const name = text(m.name, 32);
    if (!files || !Object.hasOwn(files, name) || transfers.size >= 8)
      return fail(ws, "File unavailable.");
    const token = key();
    transfers.set(token, {
      bytes: Buffer.from(files[name]!),
      name,
      expires: Date.now() + 300000,
      session: user.session,
    });
    push(ws, { type: "download", url: "/receive/" + token, name });
    return;
  }
  const to = peers.get(m.to);
  const peer =
    to?.data.role === "client" && to !== ws && to.data.name ? to : null;
  const prompt = text(m.prompt, 3500);
  if (m.type === "ask" && prompt) {
    const thread: Thread | undefined = m.session
      ? sessions.get(m.session)
      : {
          host: m.host,
          id: key(),
          turns: [],
          files: m.build === true ? {} : undefined,
        };
    if (!thread || thread.host !== m.host || !workers.has(thread.host))
      return fail(ws, "Computer unavailable.");
    if (thread.turns.at(-1)?.state === "running")
      return fail(ws, "Wait for this response before continuing.");
    if (thread.turns.length >= 24 || (!m.session && sessions.size >= 40))
      return fail(
        ws,
        "Session limit reached. Start a new chat or close an old one.",
      );
    if (active.size >= 4) return fail(ws, "Four agents are already working.");
    const id = key();
    const prior = thread.turns
      .slice(-4)
      .filter((t) => t.state === "done")
      .map((t) => [t.prompt, t.reply.slice(0, 1200)]);
    thread.turns.push({ id, prompt, reply: "", state: "running" });
    sessions.set(thread.id, thread);
    let question = thread.files ? projectPrompt(thread.files, prompt) : prompt;
    while (!thread.files && prior.length) {
      const candidate =
        "Continue this conversation. Earlier messages: " +
        JSON.stringify(prior) +
        "\nNew user message: " +
        prompt;
      if (Buffer.byteLength(candidate) <= 3900) {
        question = candidate;
        break;
      }
      prior.shift();
    }
    if (Buffer.byteLength(question) > 3900) {
      thread.turns.pop();
      if (!thread.turns.length) sessions.delete(thread.id);
      return fail(
        ws,
        "The project and request exceed the context limit. Shorten your request.",
      );
    }
    active.set(id, {
      thread,
      timer: setTimeout(
        () => complete(id, "Timed out. Check before retrying.", true),
        210000,
      ),
    });
    push(ws, { type: "selected", id: thread.id });
    sync();
    workers.get(thread.host)!(id, question);
    return;
  }
  if (
    m.type === "close" &&
    sessions.get(m.id)?.turns.at(-1)?.state !== "running"
  ) {
    sessions.delete(m.id);
    sync();
    return;
  }
  if (
    m.type === "task" &&
    prompt &&
    workers.has(m.host) &&
    requests.size < 40
  ) {
    const id = key();
    requests.set(id, {
      id,
      host: m.host,
      prompt,
      state: "Awaiting local review",
      from: user.name,
    });
    sync();
    push(ws, { type: "queued" });
    return;
  }
  if (m.type === "dismiss") {
    requests.delete(m.id);
    sync();
    return;
  }
  if (m.type === "request" && peer && prompt) {
    push(peer, {
      type: "request",
      id: key(),
      from: user.id,
      name: user.name,
      prompt,
    });
    push(ws, { info: "File request delivered." });
    return;
  }
  if (
    m.type === "offer" &&
    peer &&
    typeof m.base64 === "string" &&
    transfers.size < 8
  ) {
    const name = text(m.name, 128)
      .replace(/[^A-Za-z0-9_. -]/g, "_")
      .replace(/^\.+/, "");
    const bytes = Buffer.from(m.base64, "base64");
    if (!name || bytes.length > max || !bytes.length)
      return fail(ws, "Choose a non-empty file up to 8 MiB.");
    const id = key(),
      expires = Date.now() + 300000;
    transfers.set(id, { name, bytes, expires });
    offers.set(id, {
      from: user.id,
      to: peer.data.id,
      name,
      size: bytes.length,
      expires,
    });
    push(peer, {
      type: "offer",
      id,
      from: user.id,
      name: user.name,
      file: name,
      size: bytes.length,
    });
    push(ws, {
      info: "Sent to " + peer.data.name + ". Available for five minutes.",
    });
    return;
  }
  if (m.type === "accept" || m.type === "decline") {
    const o = offers.get(m.id);
    if (!o || o.to !== user.id || Date.now() > o.expires)
      return fail(ws, "This file offer expired.");
    const file = transfers.get(m.id)!;
    offers.delete(m.id);
    transfers.delete(m.id);
    if (m.type === "accept") {
      const token = key();
      transfers.set(token, { ...file, session: user.session });
      push(ws, { type: "download", url: "/receive/" + token, name: o.name });
    }
    const sender = peers.get(o.from);
    if (sender)
      push(sender, {
        info:
          user.name +
          (m.type === "accept" ? " accepted " : " declined ") +
          o.name,
      });
    return;
  }
  fail(
    ws,
    "Could not complete the request. Check the selected device and limits.",
  );
}
setInterval(() => {
  for (const [id, file] of transfers)
    if (file.expires <= Date.now()) {
      transfers.delete(id);
      offers.delete(id);
    }
}, 15000);
const server = Bun.serve<Peer>({
  development: false,
  hostname: "127.0.0.1",
  port: auto ? 0 : Number(process.env.PIKKA_RELAY_PORT || 17780),
  maxRequestBodySize: 1024,
  async fetch(req, srv) {
    if (!origin) return new Response(null, { status: 503 });
    const url = new URL(req.url),
      p = url.pathname;
    if (req.headers.get("host") !== new URL(origin).host)
      return new Response("Wrong host", { status: 403 });
    const session =
      (req.headers.get("cookie") || "")
        .split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(cookie + "="))
        ?.slice(cookie.length + 1) || "";
    if (req.method === "POST" && req.headers.get("origin") === origin) {
      if (
        p === "/signin" &&
        req.headers.get("content-type") === "application/json"
      ) {
        while (attempts.length && attempts[0]! < Date.now() - 60000)
          attempts.shift();
        if (attempts.length >= 12) return new Response(null, { status: 429 });
        attempts.push(Date.now());
        const credentials = (await req.json().catch(() => null)) as any;
        if (
          typeof credentials?.password !== "string" ||
          credentials.password.length > 200 ||
          credentials.login !== login ||
          !(await Bun.password.verify(credentials.password, passwordHash!))
        )
          return new Response(null, { status: 401 });
        revoke(session);
        if (auth.size >= 30) revoke(auth.keys().next().value!);
        const id = key();
        auth.set(id, Date.now() + 86400000);
        return new Response(null, {
          status: 204,
          headers: {
            ...headers,
            "Set-Cookie":
              cookie +
              "=" +
              id +
              "; HttpOnly; Path=/; SameSite=Strict; Max-Age=86400" +
              secure,
          },
        });
      }
      if (p === "/signout") {
        revoke(session);
        return new Response(null, {
          status: 204,
          headers: {
            ...headers,
            "Set-Cookie":
              cookie +
              "=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0" +
              secure,
          },
        });
      }
    }
    if (req.method !== "GET") return new Response(null, { status: 405 });
    if (p !== "/" && !p.startsWith("/_next/static/") && !valid(session))
      return new Response(null, { status: 401 });
    if (p === "/me") return Response.json({ login }, { headers });
    if (p === "/channel" || p === "/worker") {
      if (req.headers.get("origin") !== origin || peers.size >= 30)
        return new Response(null, { status: 403 });
      if (
        srv.upgrade(req, {
          data: {
            id: key(),
            name: "",
            session,
            last: 0,
            role: p === "/channel" ? "client" : "worker",
          },
        })
      )
        return;
      return new Response(null, { status: 400 });
    }
    if (p.startsWith("/receive/")) {
      const token = p.slice(9);
      const file = transfers.get(token);
      if (
        !file ||
        file.session !== session ||
        offers.has(token) ||
        file.expires <= Date.now()
      )
        return new Response(null, { status: 410 });
      transfers.delete(token);
      return new Response(file.bytes, {
        headers: {
          ...headers,
          "Content-Type": "application/octet-stream",
          "Content-Disposition": 'attachment; filename="' + file.name + '"',
        },
      });
    }
    if (p === "/android" && existsSync(apk))
      return new Response(Bun.file(apk), {
        headers: {
          ...headers,
          "Content-Type": "application/vnd.android.package-archive",
          "Content-Disposition": 'attachment; filename="Pikka.apk"',
        },
      });
    const file =
      p === "/"
        ? join(out, "mesh/index.html")
        : p.startsWith("/_next/static/")
          ? resolve(out, "." + p)
          : null;
    if (!file || !file.startsWith(out + sep) || !existsSync(file))
      return new Response(null, { status: 404 });
    return new Response(Bun.file(file), { headers });
  },
  websocket: {
    maxPayloadLength: 12 * 1024 * 1024,
    idleTimeout: 90,
    sendPings: true,
    open(ws) {
      peers.set(ws.data.id, ws);
    },
    message(ws, raw) {
      if (!valid(ws.data.session)) return ws.close();
      if (typeof raw !== "string") return ws.close();
      try {
        handle(ws, JSON.parse(raw));
      } catch {
        fail(ws, "Invalid request.");
      }
    },
    close(ws) {
      peers.delete(ws.data.id);
      removers.get(ws.data.id)?.();
      removers.delete(ws.data.id);
      sync();
    },
  },
});
providers(attach, complete);
for (const [name, url, token] of JSON.parse(
  process.env.PIKKA_LOCAL_AGENTS || "[]",
)) {
  bridge({
    url,
    token,
    ready(run) {
      const project = nextJob?.state.host === name ? nextJob : undefined;
      const code = coding?.state.host === name ? coding : undefined;
      code?.connect(run);
      project?.connect(run);
      const detach = attach(name, run);
      return () => {
        code?.disconnect();
        project?.disconnect();
        detach();
      };
    },
    result(id, reply, error) {
      if (coding?.state.host === name && coding?.answer(id, reply, error))
        return;
      if (nextJob?.state.host !== name || !nextJob?.answer(id, reply, error))
        complete(id, reply, error);
    },
  });
}
if (auto) {
  origin = await (await import("./tunnel")).tunnel(server.port!);
  headers["Content-Security-Policy"] = headers[
    "Content-Security-Policy"
  ].replace(
    "connect-src 'self' ",
    "connect-src 'self' " + origin.replace(/^http/, "ws"),
  );
}
console.log("Pikka ready", origin, server.port);

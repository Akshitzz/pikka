import { limited } from "./providers";
import { test, expect } from "bun:test";
import { randomBytes } from "node:crypto";
test("relay requires sign-in, synchronizes chats, scopes downloads and revokes sessions", async () => {
  const password = randomBytes(18).toString("hex");
  const origin = "http://127.0.0.1:18779";
  const child = Bun.spawn([process.execPath, import.meta.dir + "/hub.ts"], {
    env: {
      ...process.env,
      PIKKA_TUNNEL: "",
      PIKKA_CODE_REPO: "",
      PIKKA_NEXT_REPO: "",
      PIKKA_LOGIN: "pikka",
      PIKKA_ORIGIN: origin,
      PIKKA_RELAY_PORT: "18779",
      PIKKA_PASSWORD_HASH: await Bun.password.hash(password),
      PIKKA_LOCAL_AGENTS: "[]",
    },
    stdout: "pipe",
  });
  try {
    await child.stdout.getReader().read();
    const get = (path: string, cookie = "") =>
      fetch(origin + path, { headers: { cookie } });
    for (const path of [
      "/me",
      "/channel",
      "/worker",
      "/receive/x",
      "/android",
      "/v1/stream",
    ])
      expect((await get(path)).status).toBe(401);
    const post = (path: string, pass: string, cookie = "", site = origin) =>
      fetch(origin + path, {
        method: "POST",
        headers: { origin: site, cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ login: "pikka", password: pass }),
      });
    expect((await post("/signin", "wrong")).status).toBe(401);
    expect(
      (await post("/signin", password, "", "https://example.org")).ok,
    ).toBeFalse();
    async function join(name: string, worker = false) {
      const cookie = (await post("/signin", password)).headers
        .get("set-cookie")!
        .split(";")[0]!;
      const ws = new WebSocket(
        origin.replace("http", "ws") + (worker ? "/worker" : "/channel"),
        { headers: { cookie, Origin: origin } },
      );
      const send = (msg: object) => ws.send(JSON.stringify(msg));
      const messages: any[] = [];
      ws.onmessage = (e) => messages.push(JSON.parse(String(e.data)));
      ws.onopen = () => send({ type: "hello", name });
      async function next(type: string) {
        for (let i = 0; i < 150; i++) {
          const index = messages.findIndex((m) => m.type === type);
          if (index >= 0) return messages.splice(index, 1)[0];
          await Bun.sleep(15);
        }
        throw Error("Missing " + type);
      }
      return { cookie, ws, send, next };
    }
    const a = await join("A"),
      b = await join("B"),
      w = await join("PC", true);
    const bid = (await b.next("state")).you;
    while (!(await a.next("state")).hosts.includes("PC")) {}
    a.send({ type: "ask", host: "PC", prompt: "test" });
    const turn = await w.next("turn");
    w.send({ type: "result", id: turn.id, reply: "hello" });
    let state;
    do {
      state = await b.next("state");
    } while (!state.sessions[0]?.turns[0]?.reply);
    expect(state.sessions[0].turns[0].reply).toBe("hello");
    a.send({
      type: "ask",
      host: "PC",
      build: true,
      prompt: "Build a landing page",
    });
    const job = await w.next("turn");
    expect(job.prompt).toContain("index.html");
    w.send({
      type: "result",
      id: job.id,
      reply: JSON.stringify({
        summary: "Done",
        files: { "index.html": "<h1>Demo</h1>" },
      }),
    });
    do {
      state = await b.next("state");
    } while (!state.sessions[1]?.files?.["index.html"]);
    b.send({ type: "fork", id: state.sessions[1].id, host: "PC" });
    const copy = await b.next("selected");
    b.send({ type: "ask", session: copy.id, host: "PC", prompt: "Improve it" });
    const edit = await w.next("turn");
    expect(edit.prompt).toContain("<h1>Demo</h1>");
    w.send({
      type: "result",
      id: edit.id,
      reply: JSON.stringify({ summary: "Bad", files: { "../escape": "x" } }),
    });
    do {
      state = await b.next("state");
    } while (state.sessions[2]?.turns[1]?.state !== "error");
    expect(state.sessions[2].files).toEqual({ "index.html": "<h1>Demo</h1>" });
    a.send({ type: "offer", to: bid, name: "test.txt", base64: "YWJj" });
    const offer = await b.next("offer");
    a.send({ type: "accept", id: offer.id });
    b.send({ type: "accept", id: offer.id });
    const file = await b.next("download");
    expect((await get(file.url, a.cookie)).status).toBe(410);
    expect(await (await get(file.url, b.cookie)).text()).toBe("abc");
    expect((await get(file.url, b.cookie)).status).toBe(410);
    await post("/signout", "", a.cookie);
    expect((await get("/me", a.cookie)).status).toBe(401);
    await Bun.sleep(100);
    expect(a.ws.readyState).toBe(3);
    b.ws.close();
    w.ws.close();
  } finally {
    child.kill();
  }
}, 20000);

test("optional providers stop at the launch limit", async () => {
  let calls = 0;
  const results: string[] = [];
  const run = limited(
    async (prompt) => {
      calls++;
      return prompt;
    },
    (_, message) => results.push(message),
  );
  for (let n = 0; n < 9; n++) await run(String(n), "hello");
  expect(calls).toBe(8);
  expect(results[0]).toBe("hello");
  expect(results[8]).toContain("limit");
});

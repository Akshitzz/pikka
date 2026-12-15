// Serve nothing until ngrok reports the HTTPS origin of this exact listener.
export async function tunnel(port: number) {
  const addr = "http://127.0.0.1:" + port;
  const proc = Bun.spawn(
    [
      process.env.PIKKA_NGROK_EXE || "ngrok",
      "http",
      addr,
      "--inspect=false",
      "--log=stdout",
      "--log-format=json",
    ],
    {
      stdout: "ignore",
      stderr: "ignore",
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([k]) => !k.startsWith("PIKKA_")),
        ),
      },
    },
  );
  const close = () => {
    proc.kill();
  };
  process.once("exit", close);
  process.once("SIGINT", () => process.exit(0));
  process.once("SIGTERM", () => process.exit(0));
  for (let n = 0; n < 40 && proc.exitCode === null; n++) {
    await Bun.sleep(500);
    const response = await fetch("http://127.0.0.1:4040/api/tunnels", {
      redirect: "error",
    }).catch(() => null);
    if (!response?.ok) continue;
    const data = (await response.json()) as {
      tunnels: {
        public_url: string;
        config: { addr: string; inspect: boolean };
      }[];
    };
    const url = data.tunnels.find(
      (t) =>
        t.config.addr === addr &&
        t.config.inspect === false &&
        /^https:\/\/[a-z0-9-]+\.ngrok-free\.(app|dev)$/.test(t.public_url),
    )?.public_url;
    if (url) {
      proc.exited.then(() => process.exit(1));
      return url;
    }
  }
  close();
  throw Error("No verified ngrok tunnel. Check ngrok sign-in and port 4040.");
}

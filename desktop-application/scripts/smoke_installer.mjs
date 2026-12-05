import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const [, , installer] = process.argv;
if (process.argv.length !== 3) throw new Error("Pass exactly one desktop installer");
const windows = process.platform === "win32";
const run = promisify(execFile);

const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
await new Promise((done) => server.close(done));

const temporary = await mkdtemp(join(tmpdir(), "sheetmind-installer-"));
const logs = [];
const flags = [`--remote-debugging-port=${port}`];
if (process.env.SHEETMIND_SMOKE_NO_SANDBOX === "1") flags.push("--no-sandbox");

async function rendererReady(url) {
  const socket = new WebSocket(url);
  try {
    const timeout = { signal: AbortSignal.timeout(3000) };
    await once(socket, "open", timeout);
    const response = once(socket, "message", timeout);
    socket.send(JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: {
        expression: `Boolean(document.querySelector('#root h1')?.textContent.includes('SheetMind')
          && window.__SHEETMIND_API_TOKEN__ && window.__SHEETMIND_API_URL__)`,
        returnByValue: true,
      },
    }));
    const [message] = await response;
    return JSON.parse(message.data).result?.result?.value === true;
  } finally {
    socket.close();
  }
}

let app;
try {
  const installDirectory = join(temporary, "install");
  const executable = windows ? join(installDirectory, "SheetMind.exe") : resolve(installer);
  if (windows) {
    await run(resolve(installer), ["/S", `/D=${installDirectory}`], {
      timeout: 120_000,
      windowsVerbatimArguments: true,
    });
    await access(executable);
    flags.push(`--user-data-dir=${join(temporary, "config")}`);
  }
  app = spawn(executable, flags, {
    cwd: temporary,
    detached: !windows,
    env: {
      ...process.env,
      APPIMAGE_EXTRACT_AND_RUN: "1",
      SHEETMIND_DATA_DIR: join(temporary, "data"),
      XDG_CONFIG_HOME: join(temporary, "config"),
    },
  });
  for (const output of [app.stdout, app.stderr]) {
    output.on("data", (data) => {
      logs.push(data.toString());
      if (logs.length > 60) logs.shift();
    });
  }
  app.on("error", (error) => logs.push(error.message));
  let ready = false;
  const deadline = Date.now() + 90_000;
  while (!ready && Date.now() < deadline && app.exitCode === null && app.pid) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(1000),
    }).catch(() => null);
    const pages = response?.ok ? await response.json() : [];
    const page = pages.find(({ type, url }) => type === "page" && url.startsWith("file:"));
    if (page) ready = await rendererReady(page.webSocketDebuggerUrl);
    if (!ready) await delay(500);
  }
  if (!ready) throw new Error("The installed app did not open the onboarding screen");
  const backendLog = await readFile(join(temporary, "data", "logs", "app.log"), "utf8");
  if (!backendLog.includes("Application starting up")) throw new Error("The bundled API did not start");
  console.log("The installer opened the packaged frontend and connected to its bundled backend.");
} catch (error) {
  console.error(logs.join(""));
  throw error;
} finally {
  if (app?.pid && app.exitCode === null && app.signalCode === null) {
    if (windows) {
      await run("taskkill", ["/PID", String(app.pid), "/T", "/F"], { timeout: 7000 });
    } else {
      process.kill(-app.pid, "SIGTERM");
      await once(app, "close", { signal: AbortSignal.timeout(7000) }).catch(() => {
        if (app.exitCode === null && app.signalCode === null) process.kill(-app.pid, "SIGKILL");
      });
    }
  }
  await rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}

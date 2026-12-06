const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { mkdirSync, mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium, request: apiRequest } = require(process.env.SHEETMIND_PLAYWRIGHT || "playwright");
const { serveDesktop } = require("./verify-liquid-glass.cjs");

const output = process.env.SHEETMIND_WORKFLOW_EVIDENCE || mkdtempSync(path.join(tmpdir(), "sheetmind-workflow-"));

async function fixtureProvider() {
  let calls = 0;
  const server = createServer(async (request, response) => {
    let data = "";
    for await (const chunk of request) data += chunk;
    const body = JSON.parse(data);
    calls++;
    const table = body.prompt.match(/DuckDB Table Name: (file_\w+)/)?.[1];
    const content = table
      ? { sql: "SELECT label, SUM(amount) AS amount FROM " + table + " GROUP BY label ORDER BY label", message: "Grouped totals" }
      : { summary: "Grouped amounts", followups: [], chart_config: { should_generate: false } };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ response: JSON.stringify(content), prompt_eval_count: 250, eval_count: 10 }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: "http://127.0.0.1:" + server.address().port, calls: () => calls, stop: () => server.close() };
}

async function main() {
  mkdirSync(output, { recursive: true });
  const desktop = await serveDesktop(path.resolve(__dirname, "../desktop-application/frontend/dist"));
  const provider = await fixtureProvider();
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    let contextRequests = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/chat/context") contextRequests++;
    });
    const username = "workflow";
    await page.goto(desktop.base);
    await page.locator("#username-input").fill(username);
    await page.getByRole("button", { name: "Get Started", exact: true }).click();
    await page.getByRole("button", { name: "New Chat", exact: true }).waitFor();
    const token = await page.evaluate(() => window.__SHEETMIND_API_TOKEN__);
    const api = await apiRequest.newContext({
      baseURL: desktop.base,
      extraHTTPHeaders: { "X-Username": username, "X-SheetMind-Token": token },
    });
    const request = async (method, route, options) => {
      const res = await api.fetch("/api" + route, { method, ...options });
      assert(res.ok(), route + " returned " + res.status());
      return res;
    };
    const json = async (...args) => (await request(...args)).json();
    const interact = (route) => page.goto(desktop.base + "/#/" + route);
    const shot = (name) => page.screenshot({ path: path.join(output, name + ".png") });
    await json("PUT", "/settings", { data: {
      llm_provider: "ollama", ollama: { url: provider.base, model: "workflow-fixture", max_input_tokens: 6000 },
    } });
    await interact("data-sources");
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await page.getByRole("dialog", { name: "Upload Data Sources" }).locator('input[type="file"]').setInputFiles({
      name: "Regional totals.csv", mimeType: "text/csv",
      buffer: Buffer.from("label,amount\nNorth,100\nSouth,400\nNorth,150\n"),
    });
    await page.getByText(/CSV files support data analysis/).waitFor();
    await page.getByRole("button", { name: "Convert to Excel", exact: true }).click();
    await page.getByRole("button", { name: "Save to file", exact: true }).waitFor();
    const fileId = new URL(page.url().replace("#/", "")).searchParams.get("fileId");
    assert(fileId);
    const history = async () => (await json("GET", "/excel-editor/history/" + fileId)).history;
    assert.deepEqual((await history()).map(({ version }) => version), [1]);
    const original = (await json("GET", "/data-sources")).find((file) => file.original_filename.endsWith(".csv"));
    const copy = (await json("GET", "/data-sources")).find((file) => file.id === fileId);
    const sheetId = copy.sheets[0].id;
    const session = await json("POST", "/chat/sessions", { data: { title: "Regional review", source_sheet_ids: [sheetId] } });
    for (let i = 1; i <= 17; i++) {
      await json("POST", "/chat/sessions/" + session.id + "/messages", {
        data: { content: "Question " + String(i).padStart(2, "0") + " # regional totals", source_sheet_ids: [sheetId] },
      });
    }

    let olderRequests = 0;
    await page.route("**/message-page?before=*", async (route) => {
      olderRequests++;
      await delay(450);
      await route.continue();
    });
    await interact(session.id);
    const rail = page.getByRole("navigation", { name: "Chat questions" });
    await rail.waitFor();
    assert.equal(await rail.getByRole("button").count(), 17);
    const questions = page.locator("[data-message-user]");
    assert.equal(await questions.count(), 8);
    const transcript = page.locator("[data-chat-transcript]");
    const railY = (await rail.boundingBox()).y;
    await transcript.evaluate((element) => { element.scrollTop = 0; });
    await page.getByText("Loading older messages…", { exact: true }).waitFor();
    await transcript.evaluate((element) => {
      for (let i = 0; i < 6; i++) element.dispatchEvent(new Event("scroll"));
    });
    await shot("chat-history-loading");
    await page.waitForFunction(() => document.querySelectorAll("[data-message-user]").length === 16);
    assert.equal(olderRequests, 1);
    assert.equal((await rail.boundingBox()).y, railY);
    assert(await transcript.evaluate((element) => element.scrollTop > 0));
    const oldest = rail.getByRole("button", { name: "Question 01 # regional totals" });
    await oldest.hover();
    const preview = page.locator('[data-slot="tooltip-content"]').filter({ hasText: "Question 01" });
    await preview.waitFor();
    await oldest.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await preview.waitFor();
    await oldest.click();
    await page.getByText("Question 01 # regional totals", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: "Jump to latest", exact: true }).click();
    await page.getByText("Question 17 # regional totals", { exact: true }).first().waitFor();

    const contextLabel = page.locator("summary").filter({ hasText: /Context · \d+%/ });
    const percentage = await contextLabel.textContent();
    const composer = page.getByPlaceholder("Ask anything about your data...");
    await composer.fill("This # is ordinary text");
    await delay(550);
    assert.equal(await contextLabel.textContent(), percentage);
    assert.equal(contextRequests, 0);
    assert.equal(await composer.inputValue(), "This # is ordinary text");
    await page.reload();
    await contextLabel.waitFor();
    assert.equal(await contextLabel.textContent(), percentage);
    await page.setViewportSize({ width: 390, height: 844 });
    await rail.waitFor();
    assert.equal(await rail.getByRole("button").count(), 17);
    let transcriptBounds = await transcript.boundingBox();
    assert((await rail.boundingBox()).x >= transcriptBounds.x + transcriptBounds.width - 1);
    await shot("chat-compact");
    await page.setViewportSize({ width: 768, height: 1024 });
    await rail.waitFor();
    await shot("chat-tablet");
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole("button", { name: "Pin to dashboard", exact: true }).last().click();
    const pin = page.getByRole("dialog", { name: "Pin to dashboard" });
    await pin.getByLabel("Dashboard name").fill("Regional dashboard");
    await pin.getByLabel("Widget name").fill("Regional amounts");
    await pin.getByRole("button", { name: "Pin result" }).click();
    await pin.getByRole("link", { name: "Open Regional dashboard" }).click();
    await page.getByRole("heading", { name: "Regional amounts" }).waitFor();
    await page.getByText("250", { exact: true }).waitFor();
    const dashboard = (await json("GET", "/dashboards"))[0];
    const current = await json("GET", "/excel-editor/draft/open?file_id=" + fileId);
    const rows = current.sheets[0];
    rows.rows[0][1] = 200;
    await json("POST", "/excel-editor/draft/sync", { data: {
      fileId, revision: current.revision, sheets: [rows], formattingMap: {},
    } });
    await interact("excel-editor?fileId=" + fileId);
    const saving = page.waitForResponse((response) => response.url().endsWith("/excel-editor/draft/save"));
    await page.getByRole("button", { name: "Save to file", exact: true }).click();
    assert((await saving).ok());
    await page.getByRole("button", { name: "Discard draft", exact: true }).waitFor({ state: "hidden" });
    assert.deepEqual((await history()).map(({ version }) => version), [2, 1]);
    const beforeRefresh = provider.calls();
    await interact("dashboards?dashboard=" + dashboard.id);
    await page.getByRole("button", { name: "Refresh dashboard", exact: true }).click();
    await page.getByText("350", { exact: true }).waitFor();
    assert.equal(provider.calls(), beforeRefresh);
    await shot("dashboard-refreshed");
    await page.getByRole("button", { name: "Export result" }).click();
    await page.getByText("Saved to Exports").waitFor();
    await interact("exports");
    await page.getByRole("heading", { name: "Regional amounts" }).waitFor();
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByRole("dialog").getByText("350", { exact: true }).waitFor();
    await shot("exports-preview");
    await page.keyboard.press("Escape");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download", exact: true }).click();
    assert.match((await download).suggestedFilename(), /\.xlsx$/);

    await interact("excel-editor?fileId=" + fileId);
    await page.getByText("Version history", { exact: true }).click();
    const versions = await history();
    await page.getByLabel("Workbook revision").selectOption(versions.at(-1).id);
    await page.getByRole("button", { name: "Restore", exact: true }).click();
    await page.getByRole("button", { name: "Load revision", exact: true }).click();
    const restoreButton = page.getByRole("button", { name: "Save to file", exact: true });
    await page.getByRole("button", { name: "Discard draft", exact: true }).waitFor();
    await restoreButton.click();
    await page.getByRole("button", { name: "Discard draft", exact: true }).waitFor({ state: "hidden" });
    assert.deepEqual((await history()).map(({ version, restoredFrom }) => [version, restoredFrom]), [[3, 1], [2, null], [1, null]]);
    const originalBytes = await request("GET", "/data-sources/" + original.id + "/download?format=original");
    assert.match(await originalBytes.text(), /North,100/);
    const sheetJson = await json("GET", "/data-sources/" + copy.id + "/download?format=json&sheet_id=" + sheetId);
    assert.equal(sheetJson.rows[0][1], 100);

    await interact("settings");
    await page.getByRole("button", { name: "light", exact: true }).click();
    await page.getByText("Saved", { exact: true }).waitFor();
    const rowLimit = page.getByLabel("Result Row Limit");
    await rowLimit.fill("0");
    await rowLimit.press("Enter");
    assert.equal((await json("GET", "/settings")).result_row_limit, 500);
    await rowLimit.fill("125");
    await rowLimit.press("Enter");
    await page.getByText("Saved", { exact: true }).waitFor();
    const failPreference = async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await page.unroute("**/api/settings", failPreference);
      await route.fulfill({ status: 503, json: { detail: "Test write failed." } });
    };
    await page.route("**/api/settings", failPreference);
    await page.getByLabel("Auto-Generate Charts").press("Space");
    await page.getByText("Save failed", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("Saved", { exact: true }).waitFor();
    assert.equal((await json("GET", "/settings")).auto_chart_display, true);
    await page.route("**/api/settings", async (route) => {
      if (route.request().method() === "PUT") await delay(180);
      await route.continue();
    });
    const latest = page.waitForResponse((response) =>
      response.url().endsWith("/api/settings") && response.request().method() === "PUT"
      && response.request().postDataJSON().auto_chart_display === true);
    await page.getByLabel("Auto-Generate Charts").press("Space");
    await page.getByLabel("Auto-Generate Charts").press("Space");
    assert((await latest).ok());
    await page.unroute("**/api/settings");
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#query-row-limit")?.value === "125");
    assert(await page.evaluate(() => document.documentElement.classList.contains("light")));
    assert.deepEqual(errors, []);
    console.log("Browser workflow passed. Evidence:", output);
  } finally {
    await browser?.close();
    provider.stop();
    desktop.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

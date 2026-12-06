const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	symlinkSync,
} = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const playwright = require(process.env.SHEETMIND_PLAYWRIGHT || "playwright");
const output =
	process.env.SHEETMIND_GLASS_EVIDENCE ||
	mkdtempSync(path.join(tmpdir(), "sheetmind-glass-"));
const site = "http://127.0.0.1";
const backend = path.join(root, "desktop-application/backend");
const docsSidebar = readFileSync(
	path.join(
		root,
		"web-application/frontend/src/components/docs/DocsSidebar.tsx",
	),
	"utf8",
);
const docRoutes = [...docsSidebar.matchAll(/path: '(\/docs\/[^']+)'/g)].map(
	([, route]) => route,
);
const webRoutes = [
	"/",
	"/download",
	"/docs",
	"/500",
	"/maintenance",
	"/missing",
	"/login",
	"/auth/callback",
	"/welcome",
	...docRoutes,
];
const desktopRoutes = {
	"": "SheetMind",
	"data-sources": "Data Sources",
	"saved-queries": "Saved Queries",
	artifacts: "Artifacts",
	dashboards: "Dashboards",
	"excel-editor": "Excel Editor",
	settings: "Settings",
};
const viewports = [
	{ width: 1440, height: 900, colorScheme: "dark" },
	{ width: 768, height: 1024, colorScheme: "light" },
	{ width: 390, height: 844, colorScheme: "dark" },
];
const types = {
	".html": "text/html",
	".js": "text/javascript",
	".css": "text/css",
	".png": "image/png",
	".svg": "image/svg+xml",
	".woff2": "font/woff2",
};

async function serveWeb(dist) {
	const server = createServer((request, response) => {
		const pathname = new URL(request.url, site).pathname;
		const download = pathname.startsWith("/downloads/");
		const file = path.resolve(dist, `.${pathname}`);
		if (download) {
			if (pathname.endsWith(".AppImage")) {
				response
					.writeHead(200, { "Content-Type": "application/octet-stream" })
					.end();
			} else {
				response.writeHead(404).end();
			}
		} else if (
			file.startsWith(dist + path.sep) &&
			existsSync(file) &&
			types[path.extname(file)]
		) {
			response
				.writeHead(200, { "Content-Type": types[path.extname(file)] })
				.end(readFileSync(file));
		} else if (pathname.startsWith("/assets/")) {
			response.writeHead(404).end();
		} else {
			response
				.writeHead(200, { "Content-Type": types[".html"] })
				.end(readFileSync(path.join(dist, "index.html")));
		}
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		base: `${site}:${server.address().port}`,
		stop: () => server.close(),
	};
}

async function serveDesktop(dist) {
	const temporary = mkdtempSync(path.join(tmpdir(), "sheetmind-glass-api-"));
	const listener = createServer();
	await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
	const port = listener.address().port;
	await new Promise((resolve) => listener.close(resolve));
	const base = `${site}:${port}`;
	copyFileSync(
		path.join(backend, "preview.py"),
		path.join(temporary, "preview.py"),
	);
	symlinkSync(dist, path.join(temporary, "frontend-dist"), "dir");
	const child = spawn(
		process.env.SHEETMIND_PYTHON || path.join(backend, ".venv/bin/python"),
		[
			"-B",
			"-c",
			"import preview, uvicorn; uvicorn.run(preview.app, host='127.0.0.1', port=preview.PORT, access_log=False)",
		],
		{
			cwd: temporary,
			env: {
				...process.env,
				PYTHONPATH: backend,
				SHEETMIND_PREVIEW_PORT: String(port),
				SHEETMIND_DATA_DIR: path.join(temporary, "data"),
				MPLCONFIGDIR: path.join(temporary, "matplotlib"),
			},
			stdio: ["ignore", "ignore", "inherit"],
		},
	);
	child.on("error", (error) => console.error(error.message));
	for (let attempt = 0; attempt < 60; attempt++) {
		if (
			await fetch(`${base}/api/health`).then(
				(response) => response.ok,
				() => false,
			)
		) {
			return { base, stop: () => child.kill() };
		}
		if (child.exitCode !== null) break;
		await delay(250);
	}
	child.kill();
	throw new Error("Desktop test preview failed to start");
}

async function newContext(
	browser,
	{ width, height, colorScheme },
	reducedMotion = "reduce",
) {
	const context = await browser.newContext({
		viewport: { width, height },
		colorScheme,
		reducedMotion,
		deviceScaleFactor: 1,
	});
	await context.route("**/*", (route) =>
		route.request().url().startsWith(`${site}:`)
			? route.continue()
			: route.abort(),
	);
	return context;
}

async function capture(page, name, options) {
	return page.screenshot({
		path: path.join(output, `${name}.png`),
		...options,
	});
}

async function checkAxe(page, label) {
	if (!process.env.SHEETMIND_AXE) return;
	await page.addScriptTag({ path: process.env.SHEETMIND_AXE });
	const result = await page.evaluate(() =>
		window.axe.run({ runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }),
	);
	console.log(
		"axe",
		label,
		JSON.stringify(
			result.violations.map(({ id, nodes }) => ({
				id,
				targets: nodes.map(({ target }) => target),
			})),
		),
	);
}

async function landingFrameSample(page) {
	return page.evaluate(async () => {
		const intervals = [];
		let previous;
		for (let step = 0; step < 48; step++) {
			const now = await new Promise(requestAnimationFrame);
			window.scrollTo(0, step * 25);
			if (previous !== undefined) intervals.push(now - previous);
			previous = now;
		}
		window.scrollTo(0, 0);
		intervals.sort((a, b) => a - b);
		return { median: intervals[23], p95: intervals[44], worst: intervals[46] };
	});
}

async function webMatrix(browser, base, phase) {
	for (const viewport of viewports) {
		const context = await newContext(browser, viewport);
		const page = await context.newPage();
		page.on("pageerror", (error) =>
			console.error("web pageerror", page.url(), error.message),
		);
		const routes = viewport.width === 1440 ? webRoutes : webRoutes.slice(0, 6);
		for (const route of routes) {
			await page.goto(base + route);
			await page.locator("h1").first().waitFor();
			if (route === "/" || route.startsWith("/docs")) {
				assert(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
					`Web content overflows at ${route}`,
				);
			}
			if (webRoutes.indexOf(route) < 6) {
				await capture(
					page,
					[phase, "web", viewport.width, route.slice(1) || "home"].join("-"),
				);
			}
			if (phase === "after" && route === "/download") {
				await page.getByRole("link", { name: "Download for Linux" }).waitFor();
				await page
					.getByText("Installer unavailable", { exact: true })
					.waitFor();
			}
			if (route === "/" && viewport.width === 1440) {
				console.log(
					"scroll frame intervals (ms)",
					phase,
					await landingFrameSample(page),
				);
				await checkAxe(page, `${phase} landing`);
			}
			if (route === "/docs" && viewport.width === 1440)
				await checkAxe(page, `${phase} docs`);
			if (phase === "after" && route === "/docs" && viewport.width < 1024) {
				const button = page.getByRole("button", {
					name: "Open documentation navigation",
				});
				await button.click();
				const dialog = page.getByRole("dialog", {
					name: "Documentation navigation",
				});
				await dialog.getByRole("link", { name: "Quick Start Guide" }).focus();
				await capture(page, `after-web-${viewport.width}-docs-drawer`);
				await page.keyboard.press("Escape");
				await dialog.waitFor({ state: "hidden" });
				assert(
					await button.evaluate(
						(element) => element === document.activeElement,
					),
				);
				await button.click();
				await dialog.getByRole("link", { name: "Quick Start Guide" }).click();
				await page.waitForURL("**/docs/getting-started/quick-start");
				await dialog.waitFor({ state: "hidden" });
			}
		}
		if (phase === "after" && viewport.width === 390) {
			await page.goto(base);
			await page.getByRole("button", { name: "Open menu" }).click();
			await page
				.getByRole("navigation", { name: "Mobile navigation" })
				.waitFor();
			await capture(page, "after-web-390-menu");
			await page.keyboard.press("Escape");
			await page
				.getByRole("navigation", { name: "Mobile navigation" })
				.waitFor({ state: "hidden" });
			assert(
				await page
					.getByRole("button", { name: "Open menu" })
					.evaluate((element) => element === document.activeElement),
			);
		}
		await context.close();
	}
	console.log(
		browser.browserType().name(),
		phase,
		"web",
		webRoutes.length,
		"desktop-viewport routes, 6 at tablet and phone",
	);
}

async function verifyDesktopData(page, base) {
	await page.goto(`${base}/#/data-sources`);
	const upload = page.getByRole("button", { name: "Upload", exact: true });
	await upload.click();
	const dialog = page.getByRole("dialog", { name: "Upload Data Sources" });
	await dialog.getByRole("button", { name: "From URL" }).click();
	await dialog.getByRole("button", { name: "Download & Import" }).waitFor();
	await capture(page, "after-desktop-1440-upload-url");
	await dialog.getByRole("button", { name: "Folder" }).click();
	await dialog.getByRole("button", { name: "Browse folders" }).waitFor();
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });
	await upload.click();
	await dialog.getByRole("button", { name: "Files" }).click();
	await dialog.locator('input[type="file"]').setInputFiles({
		name: "audit-orders.csv",
		mimeType: "text/csv",
		buffer: Buffer.from("category,amount\nHardware,100\nSoftware,200\n"),
	});
	const preview = page.getByRole("button", { name: "Preview", exact: true });
	await preview.waitFor();
	await capture(page, "after-desktop-1440-data-populated");
	await preview.click();
	const previewDialog = page.getByRole("dialog", {
		name: /Preview.*audit-orders/,
	});
	await previewDialog.waitFor();
	await previewDialog.getByText("Hardware", { exact: true }).waitFor();
	await capture(page, "after-desktop-1440-data-preview");
	await page.keyboard.press("Escape");
	await previewDialog.waitFor({ state: "hidden" });

	await page.goto(`${base}/#/settings`);
	await page.getByRole("button", { name: /^light$/i }).click();
	await page.waitForFunction(() =>
		document.documentElement.classList.contains("light"),
	);
	await page.getByRole("button", { name: "Save All Changes" }).click();
	await page.getByText("Settings Saved", { exact: true }).waitFor();
	const deleteFiles = page.getByRole("button", {
		name: "Delete All Files",
		exact: true,
	});
	await deleteFiles.click();
	const confirmation = page.getByRole("dialog");
	const cancel = confirmation.getByRole("button", { name: "Cancel" });
	assert(
		await cancel.evaluate((element) => element === document.activeElement),
	);
	await capture(page, "after-desktop-1440-confirmation-light");
	await page.keyboard.press("Escape");
	await confirmation.waitFor({ state: "hidden" });
	assert(
		await deleteFiles.evaluate((element) => element === document.activeElement),
	);
	console.log(
		"Desktop data upload, preview, theme, toast and confirmation passed",
	);
}

async function desktopMatrix(browser, base, phase) {
	for (const viewport of viewports) {
		const context = await newContext(browser, viewport);
		const page = await context.newPage();
		page.on("pageerror", (error) =>
			console.error("desktop pageerror", page.url(), error.message),
		);
		await page.goto(base);
		const username = `glass${viewport.width}`;
		if (viewport.width !== viewports[0].width) {
			await page.getByRole("button", { name: "New User", exact: true }).click();
		}
		await page.locator("#username-input").fill(username);
		await capture(page, `${phase}-desktop-${viewport.width}-onboarding`);
		await page
			.getByRole("button", { name: "Get Started", exact: true })
			.click();
		await page.getByRole("button", { name: "New Chat", exact: true }).waitFor();
		for (const [route, heading] of Object.entries(desktopRoutes)) {
			await page.goto(`${base}/#/${route}`);
			await page
				.getByRole("button", { name: "New Chat", exact: true })
				.waitFor();
			await page.getByRole("heading", { name: heading, exact: true }).waitFor();
			await capture(
				page,
				[phase, "desktop", viewport.width, route || "chat"].join("-"),
			);
			if (viewport.width === 1440 && ["", "settings"].includes(route)) {
				await checkAxe(page, `${phase} desktop ${route || "chat"}`);
			}
		}
		if (phase === "after") {
			await page.getByRole("button", { name: "New Chat", exact: true }).click();
			const history = page.getByRole("button", {
				name: "Chat History",
				exact: true,
			});
			await history.click();
			assert.equal(await history.getAttribute("aria-pressed"), "true");
			await capture(page, `after-desktop-${viewport.width}-history`);
			await page.keyboard.press("Escape");
			assert.equal(await history.getAttribute("aria-pressed"), "false");
			assert(
				await history.evaluate((element) => element === document.activeElement),
			);
			await page.waitForFunction(
				() =>
					document.querySelector(".desktop-navigation")?.dataset
						.renderMaterial === "refractive",
			);
			if (viewport.width === 1440) await verifyDesktopData(page, base);
		}
		await context.close();
	}
	console.log(
		browser.browserType().name(),
		phase,
		"desktop",
		Object.keys(desktopRoutes).length,
		"workspace route families and onboarding at all three widths",
	);
}

async function sampleStripes(page, screenshots, x) {
	return page.evaluate(
		async ({ images, x }) => {
			const offsets = {};
			for (const [name, encoded] of Object.entries(images)) {
				const image = new Image();
				image.src = `data:image/png;base64,${encoded}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				canvas.width = image.width;
				canvas.height = image.height;
				const context = canvas.getContext("2d");
				context.drawImage(image, 0, 0);
				offsets[name] = [23, 40, 57].map((edge) => {
					const strip = context.getImageData(x, edge - 11, 1, 23).data;
					for (let i = 4; i < strip.length; i += 4) {
						if (Math.abs(strip[i] - strip[i - 4]) > 110) return i / 4 - 11;
					}
					return null;
				});
			}
			return offsets;
		},
		{
			x,
			images: Object.fromEntries(
				Object.entries(screenshots).map(([key, bytes]) => [
					key,
					bytes.toString("base64"),
				]),
			),
		},
	);
}

async function checkOptics(browser, base, expected) {
	const context = await newContext(browser, viewports[0]);
	const page = await context.newPage();
	await page.goto(base);
	const lens = page.getByRole("navigation", { name: "Main navigation" });
	await page.waitForFunction(
		() => !!document.querySelector(".material-lens")?.dataset.renderMaterial,
	);
	await page
		.waitForFunction(
			(mode) =>
				document.querySelector(".material-lens")?.dataset.renderMaterial ===
				mode,
			expected,
			{ timeout: 5000 },
		)
		.catch(async () => {
			throw new Error(
				"Expected " +
					expected +
					" on " +
					browser.browserType().name() +
					", got " +
					(await lens.getAttribute("data-render-material")),
			);
		});
	const mode = await lens.getAttribute("data-render-material");
	console.log("lens", browser.browserType().name(), browser.version(), mode);
	const browserName = browser.browserType().name();
	if (mode === "refractive") {
		const fixture = await page.addStyleTag({
			content: `
      .marketing-scene { background: repeating-linear-gradient(to bottom,#fff 0 17px,#080808 17px 34px) 0 6px !important; }
      .marketing-scene > * { display:none !important; }
      .material-lens { background:transparent !important; box-shadow:none !important; }
    `,
		});
		const label = lens.getByRole("link", { name: "Features", exact: true });
		const foreground = await label.boundingBox();
		const box = await lens.boundingBox();
		const screenshots = {
			optical: await capture(page, "optics-chromium-refractive"),
		};
		await lens.evaluate((element) => {
			element.style.backdropFilter = "none";
		});
		screenshots.clear = await capture(page, "optics-chromium-clear");
		await lens.evaluate((element) => {
			element.style.backdropFilter = "blur(5px)";
		});
		screenshots.blur = await capture(page, "optics-chromium-blur");
		assert.deepEqual(await label.boundingBox(), foreground);
		const measured = await sampleStripes(
			page,
			screenshots,
			Math.round(box.x + 95),
		);
		console.log("stripe edge offsets (CSS pixels)", JSON.stringify(measured));
		assert.deepEqual(measured.clear, [0, 0, 0]);
		assert.deepEqual(measured.blur, [null, null, null]);
		assert(
			measured.optical[1] !== null && Math.abs(measured.optical[1]) <= 1,
			"The flat center must stay aligned",
		);
		assert(
			measured.optical[0] !== null &&
				measured.optical[0] <= -2 &&
				measured.optical[2] !== null &&
				measured.optical[2] >= 2,
			"No measurable rim displacement against a clear background",
		);
		await lens.evaluate((element) => {
			element.style.removeProperty("backdrop-filter");
		});
		await page.locator(".marketing-scene").evaluate((element) => {
			element.style.setProperty("background-position-y", "9px", "important");
		});
		const moved = await capture(page, "optics-chromium-moved");
		const translated = await sampleStripes(
			page,
			{ moved },
			Math.round(box.x + 95),
		);
		assert.equal(
			translated.moved[1],
			3,
			"The live backdrop must follow the shift",
		);
		assert.deepEqual(await label.boundingBox(), foreground);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForFunction(
			() =>
				Number(
					document
						.querySelector(".material-lens-definition feImage")
						?.getAttribute("width"),
				) < 400,
		);
		await capture(page, "optics-chromium-resized");
		await fixture.evaluate((element) => element.remove());
	} else {
		assert.match(
			await lens.evaluate(
				(element) => getComputedStyle(element).backdropFilter,
			),
			/^blur\(/,
		);
		await capture(page, `optics-${browserName}-frosted`);
	}
	await page.emulateMedia({ forcedColors: "active" });
	await page.waitForFunction(
		() =>
			document.querySelector(".material-lens").dataset.renderMaterial ===
			"solid",
	);
	assert.equal(
		await lens.evaluate((element) => getComputedStyle(element).backdropFilter),
		"none",
	);
	await capture(page, `optics-${browserName}-opaque`);
	await context.close();
}

async function main() {
	mkdirSync(output, { recursive: true });
	const defaultWeb =
		process.env.SHEETMIND_WEB_DIST ||
		path.join(root, "web-application/frontend/dist");
	const defaultDesktop = path.join(root, "desktop-application/frontend/dist");
	if (process.env.SHEETMIND_WEBKIT_ONLY) {
		const web = await serveWeb(defaultWeb);
		const webkit = await playwright.webkit.launch();
		try {
			await checkOptics(webkit, web.base, "frosted");
		} finally {
			await webkit.close();
			web.stop();
		}
		return;
	}
	const chromium = await playwright.chromium.launch();
	const servers = [];
	try {
		if (process.env.SHEETMIND_DESKTOP_ONLY) {
			const desktop = await serveDesktop(defaultDesktop);
			servers.push(desktop);
			await desktopMatrix(chromium, desktop.base, "after");
			return;
		}
		if (
			process.env.SHEETMIND_BASELINE_WEB &&
			process.env.SHEETMIND_BASELINE_DESKTOP
		) {
			const web = await serveWeb(process.env.SHEETMIND_BASELINE_WEB);
			servers.push(web);
			const desktop = await serveDesktop(
				process.env.SHEETMIND_BASELINE_DESKTOP,
			);
			servers.push(desktop);
			await webMatrix(chromium, web.base, "before");
			await desktopMatrix(chromium, desktop.base, "before");
		}
		const web = await serveWeb(defaultWeb);
		servers.push(web);
		await checkOptics(chromium, web.base, "refractive");
		if (!process.env.SHEETMIND_OPTICS_ONLY) {
			await webMatrix(chromium, web.base, "after");
			if (!process.env.SHEETMIND_WEB_ONLY) {
				const desktop = await serveDesktop(defaultDesktop);
				servers.push(desktop);
				await desktopMatrix(chromium, desktop.base, "after");
			}
		}
		const firefox = await playwright.firefox.launch();
		try {
			await checkOptics(firefox, web.base, "frosted");
		} finally {
			await firefox.close();
		}
		console.log("Evidence directory", output);
	} finally {
		await chromium.close();
		for (const server of servers) server.stop();
	}
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});

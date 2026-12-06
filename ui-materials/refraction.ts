const SVG_NS = "http://www.w3.org/2000/svg";
const opaquePreference =
	"(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)";
const displacementScale = 24;
let nextLensId = 0;

function makeDisplacementMap(
	width: number,
	height: number,
	radius: number,
): string | undefined {
	const resolution = Math.min(1, Math.sqrt(100_000 / (width * height)));
	const canvas = document.createElement("canvas");
	canvas.width = Math.ceil(width * resolution);
	canvas.height = Math.ceil(height * resolution);
	const context = canvas.getContext("2d");
	if (!context) return;

	const map = context.createImageData(canvas.width, canvas.height);
	const halfWidth = width / 2;
	const halfHeight = height / 2;
	const corner = Math.min(radius, halfWidth, halfHeight);
	const bevel = Math.min(17, halfWidth, halfHeight);

	for (let y = 0; y < canvas.height; y++) {
		const pointY = ((y + 0.5) * height) / canvas.height - halfHeight;
		const edgeY = Math.abs(pointY) - (halfHeight - corner);
		for (let x = 0; x < canvas.width; x++) {
			const pointX = ((x + 0.5) * width) / canvas.width - halfWidth;
			const edgeX = Math.abs(pointX) - (halfWidth - corner);
			const outsideX = Math.max(edgeX, 0);
			const outsideY = Math.max(edgeY, 0);
			const length = Math.hypot(outsideX, outsideY);
			const distance = corner - length - Math.min(Math.max(edgeX, edgeY), 0);
			const rim = Math.max(0, 1 - Math.abs(distance) / bevel);
			// Sample inward along the rounded rectangle's normal. The center stays neutral.
			const bend = 0.42 * rim * rim * (3 - 2 * rim);
			const normalX =
				(length ? outsideX / length : Number(edgeX > edgeY)) *
				Math.sign(pointX);
			const normalY =
				(length ? outsideY / length : Number(edgeY >= edgeX)) *
				Math.sign(pointY);
			const offset = (y * canvas.width + x) * 4;
			map.data[offset] = 255 * (0.5 - normalX * bend);
			map.data[offset + 1] = 255 * (0.5 - normalY * bend);
			map.data[offset + 2] = 128;
			map.data[offset + 3] = 255;
		}
	}

	context.putImageData(map, 0, 0);
	return canvas.toDataURL();
}

/** Apply a rounded backdrop lens and return its teardown for use by either app. */
export function mountRefraction(surface: HTMLElement): () => void {
	const opaque = window.matchMedia(opaquePreference);
	const canFrost = CSS.supports("backdrop-filter", "blur(1px)");
	// CSS.supports alone accepts URL syntax in engines that do not displace backdrop pixels.
	const canRefract =
		/\b(?:Headless)?Chrome\/\d+/.test(navigator.userAgent) &&
		CSS.supports("backdrop-filter", "url(#sheetmind-lens)") &&
		typeof ResizeObserver !== "undefined";
	const id = `sheetmind-lens-${++nextLensId}`;
	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("width", "0");
	svg.setAttribute("height", "0");
	svg.classList.add("material-lens-definition");
	const filter = document.createElementNS(SVG_NS, "filter");
	filter.id = id;
	for (const [attribute, value] of [
		["x", "0%"],
		["y", "0%"],
		["width", "100%"],
		["height", "100%"],
		["color-interpolation-filters", "sRGB"],
	]) {
		filter.setAttribute(attribute, value);
	}
	const map = document.createElementNS(SVG_NS, "feImage");
	map.setAttribute("preserveAspectRatio", "none");
	map.setAttribute("result", "map");
	const displacement = document.createElementNS(SVG_NS, "feDisplacementMap");
	displacement.setAttribute("in", "SourceGraphic");
	displacement.setAttribute("in2", "map");
	displacement.setAttribute("scale", String(displacementScale));
	displacement.setAttribute("xChannelSelector", "R");
	displacement.setAttribute("yChannelSelector", "G");
	filter.append(map, displacement);
	svg.append(filter);

	let frame = 0;
	let revision = 0;
	let geometry = "";
	const useFallback = () => {
		surface.style.removeProperty("--material-refraction");
		surface.dataset.renderMaterial =
			canFrost && !opaque.matches ? "frosted" : "solid";
	};

	const update = () => {
		const width = surface.offsetWidth;
		const height = surface.offsetHeight;
		const radius = Number.parseFloat(
			getComputedStyle(surface).borderTopLeftRadius,
		);
		const dimensions = `${width}x${height}/${radius}`;
		if (dimensions === geometry) return;
		geometry = dimensions;
		const current = ++revision;
		if (!width || !height || !Number.isFinite(radius)) {
			useFallback();
			return;
		}
		const source = makeDisplacementMap(width, height, radius);
		if (!source) {
			useFallback();
			return;
		}

		const image = new Image();
		image.src = source;
		void image
			.decode()
			.then(() => {
				if (current !== revision) return;
				map.setAttribute("width", String(width));
				map.setAttribute("height", String(height));
				map.setAttribute("href", source);
				surface.style.setProperty("--material-refraction", `url("#${id}")`);
				surface.dataset.renderMaterial = "refractive";
			})
			.catch(() => {
				if (current === revision) useFallback();
			});
	};

	const observer = canRefract
		? new ResizeObserver(() => {
				cancelAnimationFrame(frame);
				frame = requestAnimationFrame(update);
			})
		: undefined;

	function syncPreference() {
		revision++;
		geometry = "";
		cancelAnimationFrame(frame);
		observer?.disconnect();
		useFallback();
		if (observer && !opaque.matches) {
			document.body.append(svg);
			observer.observe(surface);
		} else {
			svg.remove();
		}
	}

	syncPreference();
	opaque.addEventListener("change", syncPreference);
	return () => {
		revision++;
		cancelAnimationFrame(frame);
		observer?.disconnect();
		opaque.removeEventListener("change", syncPreference);
		svg.remove();
		surface.style.removeProperty("--material-refraction");
		delete surface.dataset.renderMaterial;
	};
}

import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
	faviconDataUri,
	findFaviconSource,
	generateDefaultIcon,
	tintPng,
	tintSvg,
} from "../src/favicon.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "fixtures");

describe("tintSvg", () => {
	it("wraps the svg content in a tinting filter", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="5"/></svg>';
		const out = tintSvg(svg, "#ff0000");

		expect(out).toContain("<filter");
		expect(out).toContain('flood-color="#ff0000"');
		expect(out).toContain('<g filter="url(#whereami-tint)">');
		expect(out).toContain('<circle r="5"/>');
		expect(out.indexOf("<svg")).toBeLessThan(out.indexOf("<filter"));
	});

	it("tints an svg that has a comment after the closing tag", () => {
		const out = tintSvg("<svg><circle/></svg>\n<!-- made with x -->\n", "#ff0000");
		expect(out).toContain('<g filter="url(#whereami-tint)"><circle/></g></svg>');
	});

	it("returns the input unchanged if it doesn't look like an svg", () => {
		expect(tintSvg("not an svg", "#ff0000")).toBe("not an svg");
	});
});

describe("tintPng", () => {
	it("recolors opaque pixels toward the target hue while keeping alpha", async () => {
		const png = new PNG({ width: 2, height: 1 });
		// one gray pixel, one transparent pixel
		png.data[0] = 128;
		png.data[1] = 128;
		png.data[2] = 128;
		png.data[3] = 255;
		png.data[4] = 10;
		png.data[5] = 20;
		png.data[6] = 30;
		png.data[7] = 0;
		const buffer = PNG.sync.write(png);

		const tinted = PNG.sync.read(await tintPng(buffer, "#0000ff"));

		// gray pixel should shift toward blue
		expect(tinted.data[2]).toBeGreaterThan(tinted.data[0]);
		expect(tinted.data[3]).toBe(255);
		// transparent pixel keeps alpha 0
		expect(tinted.data[7]).toBe(0);
	});
});

describe("faviconDataUri", () => {
	it("base64-encodes svg content, including non-ASCII, without Buffer", () => {
		const uri = faviconDataUri({ ext: "svg", content: "<svg>ü</svg>" });
		expect(uri.startsWith("data:image/svg+xml;base64,")).toBe(true);
		const decoded = new TextDecoder().decode(
			Uint8Array.from(atob(uri.slice("data:image/svg+xml;base64,".length)), (c) => c.charCodeAt(0)),
		);
		expect(decoded).toBe("<svg>ü</svg>");
	});

	it("base64-encodes binary png content", () => {
		const uri = faviconDataUri({ ext: "png", content: new Uint8Array([137, 80, 78, 71]) });
		expect(uri).toBe("data:image/png;base64,iVBORw==");
	});
});

describe("findFaviconSource", () => {
	it("finds a favicon in SvelteKit's static/ dir", async () => {
		const root = path.join(fixtures, "sveltekit-static");
		const found = await findFaviconSource(root, undefined);
		expect(found).toBe(path.join(root, "static/favicon.svg"));
	});

	it("finds a favicon at the sv create scaffold path, src/lib/assets/", async () => {
		const root = path.join(fixtures, "sveltekit-assets");
		const found = await findFaviconSource(root, undefined);
		expect(found).toBe(path.join(root, "src/lib/assets/favicon.svg"));
	});

	it("prefers public/ over static/ when both exist", async () => {
		const root = path.join(fixtures, "public-over-static");
		const found = await findFaviconSource(root, undefined);
		expect(found).toBe(path.join(root, "public/favicon.svg"));
	});

	it("finds the icon index.html links from public/, ignoring its query string", async () => {
		const root = path.join(fixtures, "linked-public");
		const found = await findFaviconSource(root, undefined);
		expect(found).toBe(path.join(root, "public/logo.svg"));
	});

	it("doesn't let a linked .ico hide the favicon.svg next to it", async () => {
		const root = path.join(fixtures, "linked-ico");
		const found = await findFaviconSource(root, undefined);
		expect(found).toBe(path.join(root, "public/favicon.svg"));
	});

	it("looks in a custom publicDir", async () => {
		const root = path.join(fixtures, "custom-dirs");
		const found = await findFaviconSource(root, undefined, path.join(root, "assets"));
		expect(found).toBe(path.join(root, "assets/favicon.svg"));
	});

	it("returns null when no candidate exists", async () => {
		const root = path.join(fixtures, "basic");
		const found = await findFaviconSource(root, undefined);
		expect(found).toBeNull();
	});
});

describe("generateDefaultIcon", () => {
	it("produces an svg using the given color and first letter of the name", () => {
		const svg = generateDefaultIcon("#22c55e", "my-app");
		expect(svg).toContain('fill="#22c55e"');
		expect(svg).toContain(">M<");
	});

	it("falls back to W when the name has no alphanumeric characters", () => {
		expect(generateDefaultIcon("#22c55e", "---")).toContain(">W<");
	});
});

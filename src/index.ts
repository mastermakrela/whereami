import { execFileSync } from "node:child_process";
import type { Plugin, ResolvedConfig } from "vite";
import { loadEnv } from "vite";
import { resolveDetect } from "./detect.js";
import {
	type FaviconResult,
	faviconMimeType,
	findFaviconSource,
	resolveFavicon,
} from "./favicon.js";
import {
	applyTitlePrefix,
	badgeTag,
	consoleBannerTag,
	faviconLinkTag,
	metaTags,
	stripFaviconLinks,
	titleKeeperTag,
} from "./html.js";
import { DEFAULT_ENVIRONMENTS, resolveBanner, resolveBadge } from "./options.js";
import { readPkgInfo } from "./pkg.js";
import type { EnvironmentConfig, PkgInfo, WhereAmIBuild, WhereAmIOptions } from "./types.js";

export type {
	WhereAmIOptions,
	EnvironmentConfig,
	DetectContext,
	FaviconOptions,
	BannerOptions,
	BadgeOptions,
	BadgeEndpointOptions,
	WhereAmIBuild,
	PkgInfo,
} from "./types.js";

const FAVICON_BASENAME = "__whereami-favicon";
const BUILD_MODULE = "vite-plugin-whereami/build";
const RESOLVED_BUILD_MODULE = `\0${BUILD_MODULE}`;

function faviconFileNameFor(ext: "svg" | "png"): string {
	return `${FAVICON_BASENAME}.${ext}`;
}

/**
 * The deploy artifact carries no `.git`, so the commit has to be read while building.
 * shortcut: only GitLab's CI variable and a local `git` checkout, add other CIs' vars when one lacks `.git`.
 */
function buildCommit(root: string, env: Record<string, string>): string | undefined {
	if (env.CI_COMMIT_SHORT_SHA) return env.CI_COMMIT_SHORT_SHA;
	try {
		const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		return sha || undefined;
	} catch {
		return undefined;
	}
}

function joinUrl(base: string, fileName: string): string {
	return `${base.replace(/\/+$/, "")}/${fileName}`;
}

export default function whereami(options: WhereAmIOptions = {}): Plugin {
	const detect = resolveDetect(options);
	const environments = { ...DEFAULT_ENVIRONMENTS, ...options.environments };
	const banner = resolveBanner(options.banner);
	const badge = resolveBadge(options.badge);
	const metadata = options.metadata ?? {};
	const faviconEnabled = options.favicon?.enabled ?? true;

	let root: string;
	let base: string;
	let publicDir: string | undefined;
	let command: "build" | "serve";
	let env: Record<string, string>;
	let envKey: string;
	let envConfig: EnvironmentConfig;
	let pkg: PkgInfo;
	let faviconPromise: Promise<FaviconResult | null> | null = null;
	let faviconSourcePath: string | null = null;
	let buildModule: string | undefined;

	function invalidateFavicon(): void {
		faviconPromise = null;
	}

	function computeFavicon(): Promise<FaviconResult | null> {
		if (!faviconPromise) {
			const promise: Promise<FaviconResult | null> = (async () => {
				if (!faviconEnabled || !envConfig.color) return null;
				const source = await findFaviconSource(root, options.favicon, publicDir);
				faviconSourcePath = source;
				return resolveFavicon(source, envConfig.color, pkg.name);
			})();
			faviconPromise = promise.catch((err) => {
				// Don't cache a rejected promise forever — a transient failure (locked file,
				// momentary EMFILE) shouldn't permanently break every future request.
				invalidateFavicon();
				throw err;
			});
		}
		return faviconPromise;
	}

	const plugin: Plugin = {
		name: "vite-plugin-whereami",

		// Read package.json here so the letter favicon, console banner, and badge can label
		// themselves with the app's name/version — `config.root` is already resolved to an
		// absolute path by this point.
		configResolved: {
			// Before SvelteKit's own `configResolved`, which warns about any `transformIndexHtml`.
			order: "pre",
			async handler(config: ResolvedConfig) {
				// SvelteKit never serves index.html: `whereamiHandle()` does the injection there, and
				// this plugin only answers `vite-plugin-whereami/build`.
				if (config.plugins.some((p) => p.name.startsWith("vite-plugin-sveltekit"))) {
					delete plugin.transformIndexHtml;
					delete plugin.buildStart;
					delete plugin.configureServer;
				}
				root = config.root;
				base = config.base;
				publicDir = config.publicDir || undefined;
				command = config.command;
				pkg = options.pkg ?? (await readPkgInfo(root, options.packageJsonPath));
				env = loadEnv(config.mode, config.envDir, "");
				envKey = detect({ mode: config.mode, command, env });
				envConfig = environments[envKey] ?? {};
			},
		},

		// Code in node_modules is SSR-externalized, so `whereamiHandle()` itself can never see
		// build-time values; the app's own `hooks.server.ts` imports them from here instead.
		// `./build` is a types-only export, so there's no file for Vite to externalize first.
		resolveId: {
			order: "pre",
			handler(id) {
				return id === BUILD_MODULE ? RESOLVED_BUILD_MODULE : undefined;
			},
		},

		load(id) {
			if (id !== RESOLVED_BUILD_MODULE) return;
			// Once per run: every Vite environment (client, SSR) loads it, and git is a subprocess.
			buildModule ??= (() => {
				const commit =
					options.pkg || pkg.version.includes("+") ? undefined : buildCommit(root, env);
				const build: WhereAmIBuild = {
					environment: envKey,
					// Build metadata rather than a bare SHA, which the banner and badge would render as `vabc1234`.
					pkg: commit ? { ...pkg, version: `${pkg.version}+${commit}` } : pkg,
				};
				return `export default ${JSON.stringify(build)};`;
			})();
			return buildModule;
		},

		async buildStart() {
			if (command !== "build") return;
			const favicon = await computeFavicon();
			// `vite build --watch` reuses this plugin instance across rebuilds — watch the
			// actual favicon source so we only recompute when it (not unrelated files) changes.
			if (faviconSourcePath) this.addWatchFile(faviconSourcePath);
			if (!favicon) return;
			this.emitFile({
				type: "asset",
				fileName: faviconFileNameFor(favicon.ext),
				source: favicon.content,
			});
		},

		watchChange(id) {
			if (id === faviconSourcePath) invalidateFavicon();
		},

		configureServer(server) {
			const faviconUrlPrefix = joinUrl(base, FAVICON_BASENAME);
			server.middlewares.use((req, res, next) => {
				const url = req.url?.split("?")[0];
				if (!url?.startsWith(faviconUrlPrefix)) return next();
				computeFavicon()
					.then((favicon) => {
						if (!favicon || url !== joinUrl(base, faviconFileNameFor(favicon.ext))) return next();
						res.setHeader("Content-Type", faviconMimeType(favicon.ext));
						res.end(favicon.content);
					})
					.catch(next);
			});
		},

		async transformIndexHtml(html, { path }) {
			let out = applyTitlePrefix(html, envConfig.titlePrefix ?? "");
			const tags = [];

			// SSR gives the first paint the right title; the keeper re-applies it after any
			// later client-side `document.title` write (e.g. a framework re-rendering <title>,
			// or the app itself setting it on client-side navigation).
			if (envConfig.titlePrefix) {
				tags.push(titleKeeperTag(envConfig.titlePrefix));
			}

			const favicon = await computeFavicon();
			if (favicon) {
				out = stripFaviconLinks(out);
				// A relative `base` resolves against the page, so a nested page has to climb back up.
				const up = base.startsWith(".") ? "../".repeat(path.split("/").length - 2) : "";
				const href = joinUrl(base, up + faviconFileNameFor(favicon.ext));
				tags.push(faviconLinkTag(href, favicon.ext));
			}

			if (banner.enabled) {
				tags.push(...metaTags(banner, pkg, envKey));
				if (banner.console) {
					tags.push(consoleBannerTag(pkg, envKey, envConfig.color ?? "#6b7280", metadata));
				}
			}

			if (badge.enabled && envConfig.color) {
				tags.push(badgeTag(pkg, envKey, envConfig.color, metadata));
			}

			return { html: out, tags };
		},
	};
	return plugin;
}

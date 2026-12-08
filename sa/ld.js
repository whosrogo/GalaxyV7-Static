const CONFIG = {"key":"BFjmjz+ZFn0JlUBBXJ4Sfy3Gcar7+bBtfUAg+4aLOq/dMH6cZ1fkG2a7MAdq0ouYnZIjbVgeDYZ1hHamJJ2TgIc=","heads":["https://raw.esm.sh/gh/whosrogo/GalaxyV7-Static@main/","https://gh-proxy.com/https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/main/","https://ghfast.top/https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/main/","https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/main/","https://cdn.jsdmirror.com/gh/whosrogo/GalaxyV7-Static@main/","https://jsd.onmicrosoft.cn/gh/whosrogo/GalaxyV7-Static@main/","https://jsd.liiiu.cn/gh/whosrogo/GalaxyV7-Static@main/","https://jsdelivr.b-cdn.net/gh/whosrogo/GalaxyV7-Static@main/","https://fastly.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@main/","https://testingcf.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@main/","https://gcore.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@main/","https://cdn.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@main/","https://originfastly.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@main/","https://quantil.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@main/","https://cdn.githubraw.com/whosrogo/GalaxyV7-Static/main/","https://cdn.statically.io/gh/whosrogo/GalaxyV7-Static@main/","https://ghproxy.net/https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/main/","https://raw.githack.com/whosrogo/GalaxyV7-Static/main/"],"bases":["https://raw.esm.sh/gh/whosrogo/GalaxyV7-Static@{ref}/","https://gh-proxy.com/https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/{ref}/","https://ghfast.top/https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/{ref}/","https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/{ref}/","https://cdn.jsdmirror.com/gh/whosrogo/GalaxyV7-Static@{ref}/","https://jsd.onmicrosoft.cn/gh/whosrogo/GalaxyV7-Static@{ref}/","https://jsd.liiiu.cn/gh/whosrogo/GalaxyV7-Static@{ref}/","https://jsdelivr.b-cdn.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://fastly.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://testingcf.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://gcore.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://cdn.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://originfastly.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://quantil.jsdelivr.net/gh/whosrogo/GalaxyV7-Static@{ref}/","https://cdn.githubraw.com/whosrogo/GalaxyV7-Static/{ref}/","https://cdn.statically.io/gh/whosrogo/GalaxyV7-Static@{ref}/","https://ghproxy.net/https://raw.githubusercontent.com/whosrogo/GalaxyV7-Static/{ref}/","https://rawcdn.githack.com/whosrogo/GalaxyV7-Static/{ref}/"],"entry":"index.html"};
/*
 * Galaxy single-file loader -- the service worker.
 *
 * The host serves only two files: the loader page (index.svg) and this
 * worker. Everything else -- the prerendered pages, _app/, the proxy engines --
 * comes from mirrors of the published build (jsDelivr, GitHub raw, ...).
 *
 *   1. A signed manifest (m.json) names every file of a build with its SHA-256
 *      and size. The signature is checked against the public key baked into
 *      this file, so a mirror cannot swap the manifest.
 *   2. Each file is fetched from the mirrors pinned to the manifest's git ref
 *      and rejected unless its hash matches, so a mirror cannot swap a file
 *      either. Files are cached by hash; an update downloads only what changed.
 *   3. Galaxy's own service worker (servy.js and the engine scripts it
 *      imports) is evaluated INSIDE this worker. Its fetch/message listeners
 *      are captured and called from here, because a scope can only have one
 *      service worker and Galaxy's would otherwise replace this one.
 *   4. Page loads are answered from the cache. HTML documents get a small
 *      script injected that makes navigator.serviceWorker.register() resolve
 *      to this worker instead of installing servy.js.
 *
 * lib/loader.mjs prepends `const CONFIG = {...}`:
 *   key    base64 raw P-256 public key that signs m.json
 *   heads  base URLs where m.json is published, freshest first
 *   bases  base URLs of the build files; "{ref}" becomes the manifest's ref
 *   entry  file name of the loader page, e.g. "index.svg"
 */

const CACHE = 'galaxy-ld-1';
const SCOPE = new URL(self.registration.scope);
const SELF_URL = self.location.href.split('?')[0];
const STATE_KEY = new URL('~ld/state', SCOPE).href;
const fileKey = (hash) => new URL('~ld/f/' + encodeURIComponent(hash), SCOPE).href;

const CHECK_EVERY = 60 * 1000; // at most one update check a minute
const MIRROR_DOWN_FOR = 6 * 3600 * 1000; // a failing mirror goes last for 6h
const HEDGE_MS = 1500; // ask the next mirror if the current one is this slow
const MANIFEST_TIMEOUT = 8000;
const FILE_TIMEOUT = 120 * 1000;
const BOOT_PARALLEL = 6;

// Saved before Galaxy's code can see the patched versions below.
const addListener = self.addEventListener.bind(self);
const removeListener = self.removeEventListener.bind(self);
const nativeImportScripts = self.importScripts.bind(self);
const nativeFetch = self.fetch.bind(self);

const MIME = {
	html: 'text/html; charset=utf-8',
	js: 'text/javascript',
	mjs: 'text/javascript',
	cjs: 'text/javascript',
	css: 'text/css',
	json: 'application/json',
	svg: 'image/svg+xml',
	wasm: 'application/wasm',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	gif: 'image/gif',
	avif: 'image/avif',
	ico: 'image/x-icon',
	woff: 'font/woff',
	woff2: 'font/woff2',
	ttf: 'font/ttf',
	mp4: 'video/mp4',
	webm: 'video/webm',
	mp3: 'audio/mpeg',
	txt: 'text/plain; charset=utf-8'
};
const mimeOf = (path) =>
	MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] || 'application/octet-stream';

const toB64 = (buf) => {
	let s = '';
	for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
	return btoa(s);
};
const fromB64 = (s) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
const sha256 = async (bytes) => toB64(await crypto.subtle.digest('SHA-256', bytes));
const openCache = () => caches.open(CACHE);

/* ------------------------------------------------------------------ manifest */

let keyPromise = null;
const publicKey = () =>
	(keyPromise ||= crypto.subtle.importKey(
		'raw',
		fromB64(CONFIG.key),
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['verify']
	));

function validate(m) {
	const str = (v) => typeof v === 'string' && v.length > 0;
	if (!m || typeof m !== 'object') throw new Error('not a manifest');
	if (m.v !== 1) throw new Error('unsupported manifest version ' + m.v);
	if (!Number.isSafeInteger(m.seq) || m.seq <= 0) throw new Error('manifest has no sequence');
	if (!str(m.ref) || typeof m.dir !== 'string' || !str(m.entry) || !str(m.sw))
		throw new Error('manifest is incomplete');
	if (!m.files || typeof m.files !== 'object') throw new Error('manifest has no files');
	for (const list of [m.boot, m.swImports])
		if (!Array.isArray(list) || !list.every(str)) throw new Error('manifest has a bad file list');
	for (const p of [m.entry, m.sw, ...m.boot, ...m.swImports])
		if (!m.files[p]) throw new Error('manifest does not list ' + p);
	for (const f of Object.values(m.files))
		if (!Array.isArray(f) || !str(f[0]) || !Number.isInteger(f[1]))
			throw new Error('manifest has a bad file entry');
	return m;
}

/* An envelope is {"m": "<manifest JSON text>", "s": "<base64 signature>"}. */
async function openEnvelope(text) {
	const { m, s } = JSON.parse(text);
	if (typeof m !== 'string' || typeof s !== 'string') throw new Error('not a signed manifest');
	const ok = await crypto.subtle.verify(
		{ name: 'ECDSA', hash: 'SHA-256' },
		await publicKey(),
		fromB64(s),
		new TextEncoder().encode(m)
	);
	if (!ok) throw new Error('bad manifest signature');
	return { m: validate(JSON.parse(m)), text };
}

function withTimeout(ms, signal) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(new Error('timeout')), ms);
	signal?.addEventListener('abort', () => ctl.abort(signal.reason), { once: true });
	return { signal: ctl.signal, done: () => clearTimeout(timer) };
}

async function fetchEnvelope(url) {
	const t = withTimeout(MANIFEST_TIMEOUT);
	try {
		const res = await nativeFetch(url, { cache: 'no-store', mode: 'cors', credentials: 'omit', signal: t.signal });
		if (!res.ok) throw new Error('http ' + res.status);
		return await openEnvelope(await res.text());
	} finally {
		t.done();
	}
}

/*
 * Ask every head at once and keep the newest valid manifest. The host's own
 * m.json counts too: a host with the whole build (Netlify) is then "local" and
 * its files are fetched from it first. On a tie the local copy wins.
 *
 * There are many heads and some are slow, so this does not wait for all of
 * them: MANIFEST_GRACE after the first valid answer, it takes the newest so
 * far. A newer build only a slow mirror has is picked up at the next check.
 */
const MANIFEST_GRACE = 2000;
function findNewestManifest() {
	const heads = [...CONFIG.heads.map((h) => h + 'm.json'), new URL('m.json', SCOPE).href];
	const found = [];
	return new Promise((resolve) => {
		let pending = heads.length;
		let timer = null;
		const finish = () => {
			clearTimeout(timer);
			resolve(found.sort((a, b) => b.m.seq - a.m.seq || b.local - a.local)[0] || null);
		};
		heads.forEach((u, i) =>
			fetchEnvelope(u)
				.then((b) => {
					found.push({ ...b, local: i === heads.length - 1 });
					timer ??= setTimeout(finish, MANIFEST_GRACE);
				}, () => {})
				.finally(() => --pending === 0 && finish())
		);
	});
}

/* --------------------------------------------------------------------- files */

let builds = []; // [{ m, text, local }], newest first, at most two
let down = {}; // mirror base -> when it last failed
let lastCheck = 0;

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

/* Where to look for a file: the mirrors (failing ones last) and this host. */
function mirrorsFor(build, path) {
	const { m } = build;
	const now = Date.now();
	const isDown = (b) => now - (down[b] || 0) < MIRROR_DOWN_FOR;
	const bases = [...CONFIG.bases.filter((b) => !isDown(b)), ...CONFIG.bases.filter(isDown)];
	const remote = bases.map((b) => ({ base: b, url: b.replace('{ref}', m.ref) + m.dir + encodePath(path) }));
	const host = { base: null, url: new URL(encodePath(path), SCOPE).href };
	return build.local ? [host, ...remote] : [...remote, host];
}

function markDown(base) {
	if (!base) return;
	down[base] = Date.now();
	saveState().catch(() => {});
}

async function fetchVerified(url, hash, signal) {
	const t = withTimeout(FILE_TIMEOUT, signal);
	try {
		const res = await nativeFetch(url, { mode: 'cors', credentials: 'omit', signal: t.signal });
		if (!res.ok) throw new Error('http ' + res.status);
		const bytes = new Uint8Array(await res.arrayBuffer());
		if ((await sha256(bytes)) !== hash) throw new Error('wrong bytes');
		return bytes;
	} finally {
		t.done();
	}
}

/*
 * Hedged race: start with the first mirror, add the next one whenever the
 * current attempts are slower than HEDGE_MS or one fails, and take the first
 * verified answer.
 */
function raceMirrors(build, path) {
	const hash = build.m.files[path][0];
	const candidates = mirrorsFor(build, path);
	return new Promise((resolve, reject) => {
		const controllers = new Set();
		let next = 0;
		let running = 0;
		let settled = false;
		let timer = null;

		const launch = () => {
			clearTimeout(timer);
			if (settled) return;
			if (next >= candidates.length) {
				if (running === 0) {
					settled = true;
					reject(new Error('no mirror has ' + path));
				}
				return;
			}
			const { base, url } = candidates[next++];
			const ctl = new AbortController();
			controllers.add(ctl);
			running++;
			timer = setTimeout(launch, HEDGE_MS);
			fetchVerified(url, hash, ctl.signal).then(
				(bytes) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					for (const c of controllers) if (c !== ctl) c.abort();
					resolve(bytes);
				},
				() => {
					controllers.delete(ctl);
					running--;
					if (!ctl.signal.aborted) markDown(base);
					launch();
				}
			);
		};
		launch();
	});
}

const inflight = new Map(); // hash -> Promise<Uint8Array>

/* The bytes of a build file, from the cache or the mirrors. */
async function fileBytes(build, path) {
	const hash = build.m.files[path][0];
	const cache = await openCache();
	const hit = await cache.match(fileKey(hash));
	if (hit) return new Uint8Array(await hit.arrayBuffer());
	let p = inflight.get(hash);
	if (!p) {
		p = raceMirrors(build, path).then(async (bytes) => {
			await cache.put(fileKey(hash), new Response(bytes));
			return bytes;
		});
		p.finally(() => inflight.delete(hash)).catch(() => {});
		inflight.set(hash, p);
	}
	return p;
}

async function isCached(build, path) {
	return !!(await (await openCache()).match(fileKey(build.m.files[path][0])));
}

/* The build that has this path: the current one first, then the previous. */
const buildWith = (path) => builds.find((b) => b.m.files[path]) || null;

/* ------------------------------------------------ Galaxy's worker, in here */

/*
 * Galaxy's worker code registers listeners with the global addEventListener.
 * Listeners added after a worker's first evaluation are not reliable, and the
 * order matters (build files must win over servy.js's catch-all fetch), so
 * these event types are kept here and dispatched by hand.
 */
const CAPTURED = new Set(['fetch', 'message', 'install', 'activate']);
let appListeners = new Map();
let appSeq = 0;

self.addEventListener = function (type, fn, options) {
	if (!CAPTURED.has(type)) return addListener(type, fn, options);
	if (typeof fn !== 'function' && !(fn && typeof fn.handleEvent === 'function')) return;
	if (!appListeners.has(type)) appListeners.set(type, []);
	appListeners.get(type).push(fn);
};
self.removeEventListener = function (type, fn, options) {
	if (!CAPTURED.has(type)) return removeListener(type, fn, options);
	const list = appListeners.get(type);
	if (list) appListeners.set(type, list.filter((f) => f !== fn));
};

function callListeners(type, event) {
	for (const fn of appListeners.get(type) || []) {
		try {
			typeof fn === 'function' ? fn.call(self, event) : fn.handleEvent(event);
		} catch (err) {
			console.error('[ld] Galaxy ' + type + ' listener threw', err);
		}
		if (event.__stop) break;
	}
}

/*
 * importScripts can only fetch new URLs during a worker's first evaluation,
 * so servy.js's importScripts(...) is served from texts preloaded out of the
 * cache, evaluated in global scope like the real thing.
 */
let scriptTexts = new Map(); // scope-relative path -> source
self.importScripts = function (...urls) {
	for (const u of urls) {
		const path = pathInScope(new URL(u, SELF_URL));
		const text = path === null ? undefined : scriptTexts.get(path);
		if (text === undefined) {
			nativeImportScripts(u);
			continue;
		}
		(0, eval)(text + '\n//# sourceURL=' + new URL(path, SCOPE).href);
	}
};

async function loadApp(build) {
	const { m } = build;
	const dec = new TextDecoder();
	const texts = new Map();
	for (const p of [m.sw, ...m.swImports]) texts.set(p, dec.decode(await fileBytes(build, p)));
	scriptTexts = texts;
	appListeners = new Map();
	// servy.js runs in a function scope so its top-level consts can be
	// declared again when a newer build is loaded into the same worker.
	new Function(texts.get(m.sw) + '\n//# sourceURL=' + new URL(m.sw, SCOPE).href).call(self);
	appSeq = m.seq;
	// This worker is long installed and active, so Galaxy's install/activate
	// listeners would never run on their own.
	const lifecycle = (type) => ({
		type,
		waitUntil: (p) => Promise.resolve(p).catch((e) => console.error('[ld]', type, e))
	});
	callListeners('install', lifecycle('install'));
	callListeners('activate', lifecycle('activate'));
}

function dispatchFetch(event) {
	let response = null;
	const fake = {
		type: 'fetch',
		request: event.request,
		clientId: event.clientId,
		resultingClientId: event.resultingClientId,
		replacesClientId: event.replacesClientId,
		preloadResponse: event.preloadResponse,
		handled: event.handled,
		respondWith(r) {
			if (response) throw new DOMException('respondWith already called', 'InvalidStateError');
			response = Promise.resolve(r);
			this.__stop = true;
		},
		waitUntil(p) {
			try {
				event.waitUntil(p);
			} catch {
				Promise.resolve(p).catch(() => {});
			}
		},
		stopImmediatePropagation() {
			this.__stop = true;
		},
		stopPropagation() {},
		preventDefault() {}
	};
	callListeners('fetch', fake);
	return response;
}

function dispatchMessage(event) {
	callListeners('message', {
		type: 'message',
		data: event.data,
		ports: event.ports,
		source: event.source,
		origin: event.origin,
		lastEventId: event.lastEventId,
		waitUntil(p) {
			try {
				event.waitUntil(p);
			} catch {
				Promise.resolve(p).catch(() => {});
			}
		},
		stopImmediatePropagation() {
			this.__stop = true;
		},
		stopPropagation() {},
		preventDefault() {}
	});
}

/* --------------------------------------------------------------- lifecycle */

async function saveState() {
	const state = { builds: builds.map((b) => ({ text: b.text, local: b.local })), down, lastCheck };
	await (await openCache()).put(STATE_KEY, new Response(JSON.stringify(state)));
}

async function collectGarbage() {
	const keep = new Set([STATE_KEY]);
	for (const b of builds) for (const [hash] of Object.values(b.m.files)) keep.add(fileKey(hash));
	const cache = await openCache();
	for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
}

/* A worker is restarted whenever the browser likes; restore before serving. */
let restored = false;
const init = (async () => {
	try {
		const res = await (await openCache()).match(STATE_KEY);
		if (!res) return;
		const state = await res.json();
		down = state.down || {};
		lastCheck = state.lastCheck || 0;
		for (const saved of state.builds || []) {
			try {
				builds.push({ ...(await openEnvelope(saved.text)), local: !!saved.local });
			} catch (err) {
				console.warn('[ld] dropped a stored build:', err.message);
			}
		}
		if (builds[0]) await loadApp(builds[0]);
	} catch (err) {
		console.error('[ld] restore failed', err);
	} finally {
		restored = true;
	}
})();

async function pool(items, width, fn) {
	let i = 0;
	await Promise.all(
		Array.from({ length: Math.min(width, items.length) }, async () => {
			while (i < items.length) await fn(items[i++]);
		})
	);
}

/*
 * Fetch the newest manifest and, if it is newer than what we have, download
 * its boot set and switch to it. Resolves true when the build changed.
 */
let preparing = null;
function prepare(onProgress) {
	return (preparing ||= (async () => {
		await init;
		lastCheck = Date.now();
		const found = await findNewestManifest();
		if (!found) {
			if (builds[0]) return false;
			throw new Error('no mirror returned a validly signed manifest');
		}
		if (builds[0] && found.m.seq <= builds[0].m.seq) return false;

		const m = found.m;
		const total = m.boot.reduce((n, p) => n + m.files[p][1], 0);
		let bytes = 0;
		let done = 0;
		await pool(m.boot, BOOT_PARALLEL, async (p) => {
			if (!(await isCached(found, p))) await fileBytes(found, p);
			bytes += m.files[p][1];
			onProgress?.({ done: ++done, count: m.boot.length, bytes, total });
		});

		builds = [found, ...builds].slice(0, 2);
		try {
			await loadApp(found);
		} catch (err) {
			// Pages still load; only the proxy engines are missing.
			console.error('[ld] Galaxy worker failed to start', err);
		}
		await saveState();
		collectGarbage().catch(() => {});
		return true;
	})().finally(() => {
		preparing = null;
	}));
}

async function notifyClients(message, exceptId) {
	for (const c of await self.clients.matchAll({ type: 'window' }))
		if (c.id !== exceptId) c.postMessage(message);
}

/* ----------------------------------------------------------------- serving */

function pathInScope(url) {
	if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return null;
	const rest = url.pathname.slice(SCOPE.pathname.length);
	try {
		return decodeURIComponent(rest);
	} catch {
		return rest;
	}
}

function injectScript() {
	// Galaxy registers servy.js itself; inside the loader that would replace
	// this worker, so registration resolves to the worker already running.
	// Run in a lone index.svg's frame (see loader.src.svg), it also reports the
	// page title to that page, so Galaxy's tab cloak shows on the real tab.
	const info = JSON.stringify({ sw: SELF_URL, seq: builds[0] ? builds[0].m.seq : 0 });
	return (
		'<script>window.__GALAXY_LD__=' +
		info +
		';(function(){var c=navigator.serviceWorker;if(c)c.register=function(){return c.ready;};' +
		'if(parent===window)return;var last;function tab(){if(document.title!==last){last=document.title;' +
		"parent.postMessage({ld:'tab',title:last},'*');}}" +
		"addEventListener('DOMContentLoaded',function(){tab();" +
		'new MutationObserver(tab).observe(document.head,{subtree:true,childList:true,characterData:true});});' +
		'})();</script>'
	);
}

async function serveFile(build, path) {
	const bytes = await fileBytes(build, path);
	const headers = { 'content-type': mimeOf(path) };
	if (!path.endsWith('.html')) return new Response(bytes, { headers });
	headers['cache-control'] = 'no-store';
	const html = new TextDecoder().decode(bytes).replace('<head>', () => '<head>' + injectScript());
	return new Response(html, { headers });
}

function resetPage(entryUrl) {
	const html =
		'<!doctype html><meta charset="utf-8"><title>Resetting</title><p>Resetting...</p>' +
		'<script>location.replace(' + JSON.stringify(entryUrl) + ')</script>';
	return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function handleFetch(event, path) {
	await init;
	const req = event.request;
	const url = new URL(req.url);
	const navigate = req.mode === 'navigate';

	if (path !== null && navigate && url.searchParams.has('ld-reset')) {
		builds = [];
		appListeners = new Map();
		await caches.delete(CACHE);
		await self.registration.unregister();
		return resetPage(new URL(CONFIG.entry, SCOPE).href);
	}

	if (path !== null && req.method === 'GET') {
		const file = navigate && (path === '' || path === CONFIG.entry) && builds[0] ? builds[0].m.entry : path;
		const build = buildWith(file);
		if (build) {
			if (navigate && Date.now() - lastCheck > CHECK_EVERY) {
				event.waitUntil(
					prepare()
						.then((changed) => changed && notifyClients({ ld: 'update' }))
						.catch(() => {})
				);
			}
			try {
				return await serveFile(build, file);
			} catch (err) {
				return new Response('Galaxy loader: ' + err.message, { status: 504 });
			}
		}
	}

	const fromApp = appSeq ? dispatchFetch(event) : null;
	if (fromApp) return fromApp;
	return nativeFetch(req);
}

/*
 * A worker's own fetch() does not pass through its fetch handler, so when
 * Galaxy's worker code fetches one of its files (polygon's wasm, a page) it
 * would go to the host, which only has the loader. Serve those from the build.
 */
self.fetch = function (input, init) {
	try {
		const req = new Request(input, init);
		const path = req.method === 'GET' ? pathInScope(new URL(req.url)) : null;
		const build = path === null ? null : buildWith(path);
		if (build) return serveFile(build, path);
	} catch {
		// Not a request this can read; let the browser decide.
	}
	return nativeFetch(input, init);
};

addListener('install', () => self.skipWaiting());
addListener('activate', (event) => event.waitUntil(self.clients.claim()));

addListener('fetch', (event) => {
	const path = pathInScope(new URL(event.request.url));
	// Out of scope with nothing loaded: leave it to the browser.
	if (path === null && restored && !appSeq) return;
	event.respondWith(handleFetch(event, path));
});

addListener('message', (event) => {
	const data = event.data;
	if (data && data.ld === 'prepare') {
		const source = event.source;
		event.waitUntil(
			prepare((p) => source.postMessage({ ld: 'progress', ...p })).then(
				(changed) => {
					source.postMessage({ ld: 'ready' });
					if (changed) return notifyClients({ ld: 'update' }, source.id);
				},
				(err) => source.postMessage({ ld: 'failed', why: String((err && err.message) || err) })
			)
		);
		return;
	}
	if (restored) dispatchMessage(event);
	else event.waitUntil(init.then(() => dispatchMessage(event)));
});

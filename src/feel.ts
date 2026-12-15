// Resonance's interaction layer: touch ripple, the pointer field that lifts notes, the press wave, the hover
// ring, chrome that rests when idle, and the weight of a Weave note being carried and landing.
// Pure event delegation on a root element, so Board and Weave need no changes to use it.

const RIPPLE_HOSTS = ".yarn-card, .yarn-fab, .yarn-icon-btn, .yarn-suggest-chip, .yarn-sheet-action, .yw-btn, .yw-seg button, .yw-open, .yw-add-scene";
const reducedQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const reduced = () => !!reducedQuery?.matches;

export interface FeelOptions {
	/** Fade the search pill and + button away after this many ms without input (0 = never). */
	restAfter: () => number;
}

export function attachFeel(root: HTMLElement, opts: FeelOptions): () => void {
	const ac = new AbortController();
	const sig = { signal: ac.signal, passive: true } as AddEventListenerOptions;

	// A finger that lands on the board is as likely to start a scroll as a press. The ripple and the press wave
	// wait until the touch is clearly a press (it lifts, or it stays put for a moment) so that scrolling never
	// sets them off; a mouse press plays them at once.
	const whenPressed = (e: PointerEvent, play: (lifted: boolean) => void) => {
		if (e.pointerType === "mouse") return play(false);
		const x = e.clientX, y = e.clientY;
		const ok = new AbortController();
		const done = (go: boolean, lifted = false) => {
			if (ok.signal.aborted) return;
			ok.abort();
			window.clearTimeout(timer);
			if (go) play(lifted);
		};
		const timer = window.setTimeout(() => done(true), 110);
		const o = { signal: ok.signal, passive: true };
		window.addEventListener("pointerup", () => done(true, true), o);
		window.addEventListener("pointercancel", () => done(false), o);
		window.addEventListener("pointermove", (m) => Math.hypot(m.clientX - x, m.clientY - y) > 10 && done(false), o);
		ac.signal.addEventListener("abort", () => done(false));
	};

	// ---- ripple: a soft ring of ink from where you touched ----
	root.addEventListener(
		"pointerdown",
		(e) => {
			if (reduced() || e.button > 0) return;
			const t = e.target as HTMLElement;
			if (t.closest(".yarn-card-tool, .yarn-tag")) return;
			const host = t.closest<HTMLElement>(RIPPLE_HOSTS);
			if (!host || !root.contains(host)) return;
			const cx = e.clientX, cy = e.clientY;
			whenPressed(e, (lifted) => ripple(host, cx, cy, lifted));
		},
		sig,
	);
	const ripple = (host: HTMLElement, cx: number, cy: number, lifted: boolean) => {
		const r = host.getBoundingClientRect();
		const x = cx - r.left, y = cy - r.top;
		const size = 2 * Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
		const s = document.createElement("span");
		s.className = "yg-ripple";
		s.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px`;
		host.appendChild(s);
		const big = r.width > 120;
		const grow = s.animate(
			[{ transform: "translate(-50%,-50%) scale(0)", opacity: big ? 0.085 : 0.16 }, { transform: "translate(-50%,-50%) scale(1)", opacity: big ? 0.05 : 0.1 }],
			{ duration: big ? 620 : 420, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" },
		);
		let released = false;
		const release = () => {
			if (released) return;
			released = true;
			void grow.finished.catch(() => 0).then(() => {
				s.animate([{ opacity: big ? 0.05 : 0.1 }, { opacity: 0 }], { duration: 380, easing: "ease-out", fill: "forwards" }).finished.then(() => s.remove(), () => s.remove());
			});
		};
		// A quick tap has already lifted by the time its ripple starts; then the ripple simply runs through.
		if (lifted) release();
		window.addEventListener("pointerup", release, { once: true, signal: ac.signal });
		window.addEventListener("pointercancel", release, { once: true, signal: ac.signal });
		window.setTimeout(release, 1500);
	};

	// ---- field: the surface swells toward the pointer, and a press sends a wave through it ----
	// Only while the pointer is over this board. The cards and their positions are read once and kept until the
	// board changes, scrolls or resizes (or a quarter second passes), so a moving pointer costs one pass of
	// arithmetic per frame and never forces a layout; only notes whose lift actually changes are written to.
	const CARDS = ".yarn-column .yarn-card";
	const fieldRoot = (): HTMLElement | null => (root.matches(".yarn-root.yg") ? root : root.querySelector<HTMLElement>(".yarn-root.yg"));
	let raf = 0, px = -1e4, py = -1e4;
	let cards: HTMLElement[] = [], rects: DOMRect[] = [], readAt = -1e9;
	const lifted = new Map<HTMLElement, string>();
	const stale = () => (readAt = -1e9);
	const read = (fr: HTMLElement) => {
		if (performance.now() - readAt < 250) return;
		cards = Array.from(fr.querySelectorAll<HTMLElement>(CARDS));
		rects = cards.map((c) => c.getBoundingClientRect());
		readAt = performance.now();
	};
	const setLift = (c: HTMLElement, v: string | null) => {
		if (v === null) {
			if (!lifted.has(c)) return;
			lifted.delete(c);
			c.style.removeProperty("--l");
			c.style.removeProperty("--lt");
			return;
		}
		if (lifted.get(c) === v) return;
		lifted.set(c, v);
		c.style.setProperty("--l", v);
		c.style.setProperty("--lt", v);
	};
	const R = 90;
	const paint = () => {
		raf = 0;
		const fr = fieldRoot();
		if (!fr || px < -1e3) return;
		fr.classList.add("has-field");
		read(fr);
		const next = new Set<HTMLElement>();
		for (let i = 0; i < cards.length; i++) {
			const r = rects[i];
			// Measured before the note rose; a lifted note sits up to 5px higher, which the field ignores.
			if (r.bottom < py - R || r.top > py + R || r.right < px - R || r.left > px + R) continue;
			const dx = Math.max(r.left - px, 0, px - r.right), dy = Math.max(r.top - py, 0, py - r.bottom);
			const t = Math.max(0, 1 - Math.hypot(dx, dy) / R);
			if (t <= 0.02) continue;
			const c = cards[i];
			// In steps of 1/25: the note's own transition smooths them, and most frames then change nothing.
			setLift(c, String(Math.round(t * t * t * (t * (6 * t - 15) + 10) * 25) / 25));
			next.add(c);
		}
		for (const c of Array.from(lifted.keys())) if (!next.has(c)) setLift(c, null);
	};
	const clear = () => {
		px = py = -1e4;
		for (const c of Array.from(lifted.keys())) setLift(c, null);
	};
	root.addEventListener(
		"pointermove",
		(e) => {
			if (e.pointerType !== "mouse" || reduced()) return;
			px = e.clientX; py = e.clientY;
			if (!raf) raf = requestAnimationFrame(paint);
		},
		sig,
	);
	root.addEventListener("pointerleave", clear, sig);
	window.addEventListener("resize", stale, sig);
	// While the board scrolls the field rests (the notes sliding under a still pointer settle back into the
	// surface); it picks up again with the next movement of the pointer.
	let scrollingUntil = 0, scrollEnd = 0;
	root.addEventListener(
		"scroll",
		() => {
			stale();
			scrollingUntil = performance.now() + 200;
			if (lifted.size) { const x = px, y = py; clear(); px = x; py = y; }
			// Once the scroll settles, the note now under the still pointer rises (its glow comes on with :hover
			// either way, and a glowing note must not stay pressed in).
			window.clearTimeout(scrollEnd);
			scrollEnd = window.setTimeout(() => { if (px > -1e3 && !raf) raf = requestAnimationFrame(paint); }, 220);
		},
		{ ...sig, capture: true },
	);
	root.addEventListener(
		"pointerdown",
		(e) => {
			if (reduced() || e.button > 0) return;
			const src = (e.target as HTMLElement).closest<HTMLElement>(".yarn-column .yarn-card, .yarn-fab");
			const fr = src?.closest<HTMLElement>(".yarn-root.yg");
			if (!src || !fr) return;
			const x = e.clientX, y = e.clientY;
			whenPressed(e, () => pressWave(fr, src, x, y));
		},
		sig,
	);
	const pressWave = (fr: HTMLElement, src: HTMLElement, x: number, y: number) => {
		const W = 520;
		read(fr);
		const h = window.innerHeight;
		for (let i = 0; i < cards.length; i++) {
			const c = cards[i], r = rects[i];
			if (c === src || r.bottom < 0 || r.top > h) continue;
			const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
			if (d > W) continue;
			const k = 1 - d / W;
			c.animate(
				[{ translate: "0 0" }, { translate: `0 ${(2.2 * k).toFixed(2)}px`, offset: 0.3 }, { translate: `0 ${(-1.6 * k).toFixed(2)}px`, offset: 0.62 }, { translate: "0 0" }],
				{ duration: 620, delay: d * 0.55, easing: "cubic-bezier(.3,.6,.3,1)", composite: "add" },
			);
		}
	};

	// ---- entrance: each batch of cards settles in one after another ----
	let n = 0, burst = 0;
	// ---- first touch of the pointer: a ring leaves the note, then (in CSS) a rest, then its light fills in ----
	let over: HTMLElement | null = null;
	root.addEventListener(
		"pointerover",
		(e) => {
			if (e.pointerType !== "mouse") return;
			const c = (e.target as HTMLElement).closest<HTMLElement>(".yarn-column .yarn-card, .yw-card");
			if (c === over) return;
			over = c;
			// Notes sliding under a still pointer while the board scrolls are not being touched: no ring for them.
			if (performance.now() < scrollingUntil) return;
			if (!c || reduced() || root.querySelector(".yw-is-dragging, .yw-ghost") || !c.closest(".yg, [data-skin='resonance']")) return;
			const cs = getComputedStyle(c);
			const ring = cs.getPropertyValue("--tint").trim() || cs.getPropertyValue("--yg-accent").trim() || "currentColor";
			c.animate(
				[{ outline: `1.5px solid ${ring}`, outlineOffset: "0px", opacity: 1 }, { outline: "1.5px solid transparent", outlineOffset: "9px", opacity: 1 }],
				{ duration: 680, easing: "cubic-bezier(.2,.7,.2,1)" },
			);
		},
		sig,
	);
	let heldId = "";
	const noteHeld = (e: Event) => (heldId = (e.target as HTMLElement).closest<HTMLElement>(".yarn-column .yarn-card")?.dataset.id ?? heldId);
	root.addEventListener("pointerdown", noteHeld, sig);
	root.addEventListener("contextmenu", noteHeld, { signal: ac.signal, capture: true });
	let sheetWasOpen = false;
	const syncHeld = () => {
		const open = !!root.querySelector(".yarn-sheet-overlay");
		if (open === sheetWasOpen && !open) return;
		sheetWasOpen = open;
		root.querySelectorAll<HTMLElement>(".yarn-column .yarn-card").forEach((c) => c.classList.toggle("yg-held", open && !!heldId && c.dataset.id === heldId));
	};
	// Guard: a stray pointer event at exactly (0,0) during a Weave drag would throw the carried note into the corner.
	const noOrigin = (e: PointerEvent) => {
		if (e.clientX === 0 && e.clientY === 0 && root.querySelector(".yw-ghost")) e.stopImmediatePropagation();
	};
	// Only listened for while a note is being carried: a raw-update listener makes the browser hand every tiny
	// movement of a finger to the page, which a scrolling weave should not have to pay for.
	let guard: AbortController | null = null;
	const guardOn = () => {
		if (guard) return;
		guard = new AbortController();
		window.addEventListener("pointermove", noOrigin, { capture: true, signal: guard.signal });
		window.addEventListener("pointerrawupdate", noOrigin as EventListener, { capture: true, signal: guard.signal });
	};
	const guardOff = () => {
		guard?.abort();
		guard = null;
	};
	// ---- weave: grab, carry, land ----
	// Weave turns the picked-up card into a floating "ghost", tilts and scales it inline, and on release
	// slides it to its slot. Here the carry is kept level and unscaled, and the release is given weight:
	// the note is pulled in faster and faster, lands, dips into the surface and comes back to rest, and the
	// landing is what sends out the ring, wakes the bead on the thread and nudges the notes around it.
	const landing = new WeakSet<HTMLElement>();
	// A soft wave runs out along the thread from where a note lands, drawn in place of the straight line of light.
	const waveRun = new WeakMap<HTMLElement, number>();
	const wave = (card: HTMLElement) => {
		const rows = card.closest<HTMLElement>(".yw-rows");
		const mids = rows ? Array.from(rows.querySelectorAll<HTMLElement>(".yw-row > .yw-cell.yw-mid")) : [];
		if (!rows || mids.length < 2) return;
		const host = rows.parentElement as HTMLElement;
		host.querySelector(".yg-wave")?.remove();
		const fused = !!rows.closest("[data-form='snap']");
		const T = 1900, t0 = performance.now();
		// the same travelling shape either way: how far the thread is pushed sideways at a distance s from the landing
		const push = (s: number, t: number) => {
			const front = t * 0.2, fade = Math.min(1, t / 180) * (1 - t / T) ** 1.3;
			return 2.6 * Math.exp(-(((s - front) / 80) ** 2)) * fade * Math.sin((s - front) / 17);
		};
		if (fused) {
			// Fused: the thread is the stitches drawn in each note's own background. The wave moves those very
			// stitches sideways (each seam's two halves together) and lets them come back, so there is no second
			// drawing to swap in and out: what wiggles is what rests.
			const run = (waveRun.get(rows) ?? 0) + 1;
			waveRun.set(rows, run);
			const y0 = card.getBoundingClientRect().top + 21;
			const cards = mids.map((m) => m.firstElementChild as HTMLElement | null).filter((c): c is HTMLElement => !!c);
			const ys = cards.map((c) => { const q = c.getBoundingClientRect(); return [Math.abs(q.top - y0), Math.abs(q.bottom - y0)]; });
			// one push per seam: the stitch's two halves (the bottom of one note, the top of the next) stay in line
			for (let i = 0; i + 1 < ys.length; i++) ys[i][1] = ys[i + 1][0];
			const last = cards.map(() => ["", ""]);
			const step = (now: number) => {
				const t = now - t0, over = t >= T || waveRun.get(rows) !== run;
				cards.forEach((c, i) => {
					for (const j of [0, 1]) {
						const v = over ? "" : (Math.round(push(ys[i][j], t) * 20) / 20 || 0) + "px";
						if (v === last[i][j]) continue;
						last[i][j] = v;
						if (v && v !== "0px") c.style.setProperty(j ? "--w2" : "--w1", v);
						else c.style.removeProperty(j ? "--w2" : "--w1");
					}
				});
				if (!over) requestAnimationFrame(step);
			};
			return void requestAnimationFrame(step);
		}
		const R = host.getBoundingClientRect(), a = mids[0].getBoundingClientRect(), z = mids[mids.length - 1].getBoundingClientRect();
		const lx = 6, ly = 21;
		const top = a.top + ly - R.top, h = z.top - a.top, cx = 12;
		if (h < 8) return;
		const y0 = Math.min(h, Math.max(0, card.getBoundingClientRect().top + ly - R.top - top));
		const NS = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(NS, "svg");
		svg.setAttribute("class", "yg-wave");
		svg.setAttribute("width", "24");
		svg.setAttribute("height", String(h));
		svg.style.cssText = `left:${a.left + lx - cx - R.left + host.scrollLeft}px;top:${top + host.scrollTop}px`;
		const path = document.createElementNS(NS, "path");
		svg.appendChild(path);
		host.appendChild(svg);
		rows.classList.add("yg-waving");
		const draw = (now: number) => {
			const t = now - t0;
			if (t >= T || !svg.isConnected) {
				svg.remove();
				if (!host.querySelector(".yg-wave")) rows.classList.remove("yg-waving");
				return;
			}
			let d = "";
			for (let y = 0; y <= h; y += 3) d += (y ? "L" : "M") + (cx + push(Math.abs(y - y0), t)).toFixed(2) + " " + y;
			path.setAttribute("d", d);
			requestAnimationFrame(draw);
		};
		draw(t0);
	};
	const impact = (card: HTMLElement) => {
		const cs = getComputedStyle(card);
		const hue = cs.getPropertyValue("--yg-accent").trim() || "currentColor";
		// Fused into a slab, a note comes to rest level with its neighbours: it sinks a little past them and settles back.
		const fused = !!card.closest("[data-form='snap'] .yw-rows");
		if (fused) {
			card.classList.add("yg-landed");
			card.animate(
				[
					{ "--l": 1, "--g": 1, easing: "cubic-bezier(.3,0,.6,1)" },
					{ "--l": -0.45, "--g": 0.85, offset: 0.22, easing: "cubic-bezier(.2,.6,.3,1)" },
					{ "--l": 0.16, "--g": 0.4, offset: 0.58, easing: "ease-in-out" },
					{ "--l": 0, "--g": 0 },
				] as Keyframe[],
				{ duration: 660 },
			).finished.then(() => card.classList.remove("yg-landed"), () => card.classList.remove("yg-landed"));
		} else card.animate(
			[
				// --bk 0: the real shadows, not the resting picture, for as long as the note is moving (see styles.css)
				{ "--l": 1, "--g": 1, "--bk": 0, easing: "cubic-bezier(.3,0,.6,1)" },
				{ "--l": -0.25, "--g": 0.9, "--bk": 0, offset: 0.2, easing: "cubic-bezier(.2,.6,.3,1)" },
				{ "--l": 0.66, "--g": 0.55, "--bk": 0, offset: 0.55, easing: "ease-in-out" },
				{ "--l": 0.5, "--g": 0.4, "--bk": 0 },
			] as Keyframe[],
			{ duration: 620 },
		);
		card.animate([{ outline: `1.5px solid color-mix(in oklab, ${hue} 70%, transparent)`, outlineOffset: "0px" }, { outline: "1.5px solid transparent", outlineOffset: "12px" }], { duration: 640, easing: "cubic-bezier(.15,.7,.2,1)" });
		const cell = card.closest<HTMLElement>(".yw-cell.yw-mid");
		card.querySelector(".yw-num")?.animate([{ scale: ".3" }, { scale: "1.3", offset: 0.45 }, { scale: "1" }], { duration: 420, easing: "cubic-bezier(.2,.8,.3,1)" });
		wave(card);
		const r = card.getBoundingClientRect(), W = 320;
		card.closest(".yw-root")?.querySelectorAll<HTMLElement>(".yw-card:not(.yw-ghost)").forEach((c) => {
			if (c === card) return;
			const q = c.getBoundingClientRect();
			const d = Math.hypot(Math.max(q.left - r.right, 0, r.left - q.right), Math.max(q.top - r.bottom, 0, r.top - q.bottom));
			if (d > W) return;
			const k = (1 - d / W) ** 2;
			c.animate(
				[{ translate: "0 0" }, { translate: `0 ${(2.4 * k).toFixed(2)}px`, offset: 0.3 }, { translate: `0 ${(-1.2 * k).toFixed(2)}px`, offset: 0.65 }, { translate: "0 0" }],
				{ duration: 520, delay: 30 + d * 0.5, easing: "cubic-bezier(.3,.6,.3,1)", composite: "add" },
			);
		});
	};
	const level = (g: HTMLElement) => {
		const t = g.style.transform;
		const u = t.replace(/\s*rotate\([^)]*\)/, "").replace(/\s*scale\([^)]*\)/, "");
		if (u !== t) g.style.transform = u;
		// Weave has let go: it set a slide to the slot. Take the landing over from here.
		if (landing.has(g) || !g.style.transition.includes("width") || reduced()) return;
		landing.add(g);
		const FLY = 140;
		g.style.transition = `transform ${FLY}ms cubic-bezier(.5,0,.85,.45), width ${FLY}ms`;
		const id = g.dataset.id ?? "";
		const dest = g.closest(".yw-root")?.querySelector<HTMLElement>(`.yw-card[data-id="${CSS.escape(id)}"]:not(.yw-ghost)`);
		window.setTimeout(() => {
			if (!dest?.isConnected) return;
			g.style.visibility = "hidden";
			dest.style.visibility = "";
			impact(dest);
		}, FLY);
	};
	const lift = (g: HTMLElement) => {
		if (!g.style.transition.includes("width")) g.style.transition = "none";
		const t = g.querySelector<HTMLElement>(".yw-t");
		if (t && grabT) { t.style.fontSize = grabT; t.style.paddingRight = grabPad; }
		if (!reduced()) g.animate([{ "--l": 0.5, "--g": 0.4 }, { "--l": 1, "--g": 1 }] as Keyframe[], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
	};
	const ghostMo = new MutationObserver((ms) => ms.forEach((m) => level(m.target as HTMLElement)));
	const mo = new MutationObserver((muts) => {
		stale();
		syncHeld();
		if (guard && !root.querySelector(".yw-ghost")) guardOff();
		for (const m of muts)
			m.addedNodes.forEach((node) => {
				if (!(node instanceof HTMLElement) || !node.classList.contains("yw-ghost") || !node.closest("[data-skin='resonance']")) return;
				guardOn();
				level(node);
				lift(node);
				ghostMo.observe(node, { attributes: true, attributeFilter: ["style"] });
			});
		for (const m of muts)
			m.addedNodes.forEach((node) => {
				if (!(node instanceof HTMLElement) || !node.classList.contains("yarn-card") || node.classList.contains("is-settled") || node.style.getPropertyValue("--yg-i")) return;
				node.style.setProperty("--yg-i", String(Math.min(n++, 14)));
				window.clearTimeout(burst);
				burst = window.setTimeout(() => (n = 0), 120);
			});
	});
	mo.observe(root, { childList: true, subtree: true });

	// ---- rest: when you stop, the chrome leaves; the notes stay ----
	let restTimer = 0, wokeAt = 0;
	const board = () => (root.classList.contains("yarn-root") ? root : root.querySelector<HTMLElement>(".yarn-root"));
	const wake = () => {
		const ms = opts.restAfter();
		if (!ms && !wokeAt) return;
		// A moving pointer sends dozens of these a second; while the chrome is awake, once every 200ms is plenty.
		const now = performance.now();
		const b = board();
		if (b && now - wokeAt < 200 && !b.classList.contains("is-resting")) return;
		wokeAt = now;
		b?.classList.remove("is-resting");
		window.clearTimeout(restTimer);
		if (!ms || !b) return;
		restTimer = window.setTimeout(() => {
			const busy = b.querySelector(".yarn-search:focus-within, .yarn-sheet-overlay, .yarn-fab:hover, .yarn-search:hover") || (b.querySelector<HTMLInputElement>(".yarn-search-input")?.value ?? "") !== "";
			if (busy) return wake();
			b.classList.add("is-resting");
		}, ms);
	};
	for (const ev of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, wake, sig);
	root.addEventListener("scroll", wake, { ...sig, capture: true });
	wake();

	// ---- weave: remember how the note's text is set where it sits, so it does not change size when lifted out ----
	let grabT = "", grabPad = "";
	root.addEventListener(
		"pointerdown",
		(e) => {
			const card = (e.target as HTMLElement).closest<HTMLElement>(".yw-card");
			// Weave leaves a "transform" transition on any note it has slid aside. Picked up like that, the note
			// would fly in from the corner of the view, so it is cleared before a drag can begin.
			if (card && !card.style.transform && card.style.transition.includes("transform")) card.style.transition = "";
			const t = card?.querySelector<HTMLElement>(".yw-t");
			if (!t) return;
			const cs = getComputedStyle(t);
			grabT = cs.fontSize;
			grabPad = cs.paddingRight;
		},
		{ signal: ac.signal, capture: true, passive: true },
	);

	// ---- weave: the pressed-in shading, drawn once ----
	// The soft shade inside every resting note and every scene is a stack of wide inset shadows, by far the
	// costliest thing on the page to draw, and a scrolling weave draws it again for each stretch that comes into
	// view. Here it is drawn once per palette into two small pictures (one for notes, one for scenes) that the
	// stylesheet lays into each shape as a nine-slice image; the browser then only stretches a picture. If any
	// step fails the class is never set and the stylesheet keeps the real shadows.
	const BAKED = "yg-baked";
	let bakedKey = "", bakedOn: HTMLElement | null = null;
	// The pictures go into a small stylesheet of their own, written out once, rather than into CSS variables:
	// a variable would have its long data URL read again for every note that uses it.
	const BK = ".yw-root.yw-root[data-skin='resonance']." + BAKED;
	let bakedCss: HTMLStyleElement | null = null;
	const unbake = () => {
		bakedOn?.classList.remove(BAKED);
		bakedOn?.style.removeProperty("--yg-bk-k");
		bakedCss?.remove();
		bakedCss = null;
		bakedOn = null;
		bakedKey = "";
	};
	const bake = () => {
		const yw = root.querySelector<HTMLElement>(".yw-root.yg-scope[data-skin='resonance']");
		if (yw !== bakedOn) unbake();
		if (!yw) return;
		try {
			const probe = document.createElement("i");
			probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;color:var(--yg-lip);background-color:var(--yg-well-a);border:0 solid var(--yg-well-b);border-top-left-radius:var(--radius);border-top-right-radius:var(--radius-zone)";
			yw.appendChild(probe);
			const cs = getComputedStyle(probe);
			const lip = cs.color, wa = cs.backgroundColor, wb = cs.borderTopColor, rNote = parseFloat(cs.borderTopLeftRadius), rZone = parseFloat(cs.borderTopRightRadius);
			probe.remove();
			const k = Math.max(1, Math.min(4, Math.ceil((window.devicePixelRatio || 1) - 0.01)));
			const key = [lip, wa, wb, rNote, rZone, k].join("|");
			if (key === bakedKey) return;
			if (!(rNote >= 0) || !(rZone >= 0)) throw new Error("no radius");
			const V = 96;
			const draw = (r: number, shadows: [number, number, number, number, string, number][]): string => {
				const cv = document.createElement("canvas");
				cv.width = cv.height = V * k;
				const ctx = cv.getContext("2d");
				if (!ctx) throw new Error("no canvas");
				const rr = (x: number, y: number, w: number, h: number, q: number) => {
					q = Math.max(0, Math.min(q, w / 2, h / 2));
					ctx.moveTo(x + q, y);
					ctx.arcTo(x + w, y, x + w, y + h, q);
					ctx.arcTo(x + w, y + h, x, y + h, q);
					ctx.arcTo(x, y + h, x, y, q);
					ctx.arcTo(x, y, x + w, y, q);
					ctx.closePath();
				};
				ctx.scale(k, k);
				ctx.beginPath();
				rr(0, 0, V, V, r);
				ctx.clip();
				// An inset shadow is the blurred shadow of everything outside a hole; the shape itself is drawn far
				// off to the side so that only its shadow lands in the picture. Last in the list is painted first.
				const FAR = V * 4;
				for (const [x, y, blur, spread, color, alpha] of shadows.slice().reverse()) {
					ctx.save();
					ctx.globalAlpha = alpha;
					ctx.shadowColor = "rgba(1,2,3,0.5)";
					ctx.shadowColor = color;
					if (ctx.shadowColor === "rgba(1, 2, 3, 0.5)") throw new Error("colour not understood");
					ctx.shadowBlur = blur * k;
					ctx.shadowOffsetX = FAR * k;
					ctx.translate(-FAR, 0);
					ctx.beginPath();
					ctx.rect(-V, -V, V * 3, V * 3);
					rr(x + spread, y + spread, V - 2 * spread, V - 2 * spread, r - spread);
					ctx.fill("evenodd");
					ctx.restore();
				}
				return `url(${cv.toDataURL("image/png")})`;
			};
			// The same lists as --yg-note at rest (a weave note rests half raised, so half strength) and as the scene wells.
			const note = draw(rNote, [[1, 1, 1, 0, lip, 0.19], [2, 2, 4, 0, wa, 0.225], [8, 8, 20, -6, wa, 0.5], [-7, -7, 18, -6, wb, 0.5]]);
			const zone = draw(rZone, [[3, 3, 9, 0, wa, 1], [-3, -3, 9, 0, wb, 1]]);
			if (!bakedCss) bakedCss = yw.ownerDocument.head.appendChild(yw.ownerDocument.createElement("style"));
			// The same two places as the nine-slice rules at the end of styles.css.
			bakedCss.textContent =
				`${BK} .yw-card { border-image-source: ${note}; }\n` +
				`${BK} .yw-basket, ${BK} .yw-scene { border-image-source: ${zone}; }`;
			yw.style.setProperty("--yg-bk-k", String(k));
			yw.classList.add(BAKED);
			bakedOn = yw;
			bakedKey = key;
		} catch {
			unbake();
		}
	};
	bake();
	const bakeMo = new MutationObserver(bake);
	bakeMo.observe(root, { attributes: true, subtree: true, attributeFilter: ["data-yp", "data-ys", "data-mode", "data-skin"] });
	window.addEventListener("resize", bake, sig);

	return () => {
		ac.abort();
		guardOff();
		bakeMo.disconnect();
		unbake();
		mo.disconnect();
		ghostMo.disconnect();
		window.clearTimeout(restTimer);
		window.clearTimeout(scrollEnd);
		cancelAnimationFrame(raf);
	};
}

/**
 * A note opening out of the board. Obsidian swaps the board for the editor in the same pane, so the motion is a
 * sheet of the surface laid over that pane: it grows from the card (or spreads from the + button) and fades as it
 * goes, never covering the editor once it has arrived.
 */
export function openFrom(from: HTMLElement, kind: "card" | "new"): void {
	const scope = from.closest<HTMLElement>(".yarn-root.yg");
	if (!scope || reduced()) return;
	const p = scope.getBoundingClientRect(), r = from.getBoundingClientRect();
	if (!p.width || !r.width) return;
	const veil = document.createElement("div");
	veil.className = "yg-scope yg-veil";
	if (scope.dataset.yp) veil.dataset.yp = scope.dataset.yp;
	if (scope.dataset.ys) veil.dataset.ys = scope.dataset.ys;
	veil.style.cssText = `left:${p.left}px;top:${p.top}px;width:${p.width}px;height:${p.height}px`;
	document.body.appendChild(veil);
	const FLOW = "cubic-bezier(.22,.82,.2,1)";
	const top = r.top - p.top, left = r.left - p.left, right = p.right - r.right, bottom = p.bottom - r.bottom;
	// One short motion that never holds the note back: the sheet grows out of the card (or the + button) while it
	// fades, so the note underneath shows through from the first frames instead of waiting behind a blank surface.
	let grow: Animation;
	if (kind === "card") {
		grow = veil.animate(
			[
				{ clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${getComputedStyle(from).borderRadius})`, opacity: 0.55 },
				{ opacity: 0.75, offset: 0.3 },
				{ clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 0 },
			],
			{ duration: 280, easing: FLOW, fill: "forwards" },
		);
	} else {
		const cx = left + r.width / 2, cy = top + r.height / 2;
		const far = Math.hypot(Math.max(cx, p.width - cx), Math.max(cy, p.height - cy)) + 8;
		grow = veil.animate(
			[{ clipPath: `circle(${r.width / 2}px at ${cx}px ${cy}px)`, opacity: 0.75 }, { opacity: 0.75, offset: 0.3 }, { clipPath: `circle(${far}px at ${cx}px ${cy}px)`, opacity: 0 }],
			{ duration: 300, easing: FLOW, fill: "forwards" },
		);
	}
	void grow.finished.then(() => veil.remove(), () => veil.remove());
	window.setTimeout(() => veil.remove(), 2000);
}

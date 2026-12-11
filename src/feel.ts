// Resonance's interaction layer: touch ripple, the pointer field that lifts notes, the press wave, the hover
// ring, chrome that rests when idle, and the weight of a Weave note being carried and landing.
// Pure event delegation on a root element, so Board and Weave need no changes to use it.

const RIPPLE_HOSTS = ".yarn-card, .yarn-fab, .yarn-icon-btn, .yarn-suggest-chip, .yarn-sheet-action, .yw-btn, .yw-seg button, .yw-open, .yw-add-scene";
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface FeelOptions {
	/** Fade the search pill and + button away after this many ms without input (0 = never). */
	restAfter: () => number;
}

export function attachFeel(root: HTMLElement, opts: FeelOptions): () => void {
	const ac = new AbortController();
	const sig = { signal: ac.signal, passive: true } as AddEventListenerOptions;

	// ---- ripple: a soft ring of ink from where you touched ----
	root.addEventListener(
		"pointerdown",
		(e) => {
			if (reduced() || e.button > 0) return;
			const t = e.target as HTMLElement;
			if (t.closest(".yarn-card-tool, .yarn-tag")) return;
			const host = t.closest<HTMLElement>(RIPPLE_HOSTS);
			if (!host || !root.contains(host)) return;
			const r = host.getBoundingClientRect();
			const x = e.clientX - r.left, y = e.clientY - r.top;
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
			window.addEventListener("pointerup", release, { once: true, signal: ac.signal });
			window.addEventListener("pointercancel", release, { once: true, signal: ac.signal });
			window.setTimeout(release, 1500);
		},
		sig,
	);

	// ---- field: the surface swells toward the pointer, and a press sends a wave through it ----
	const CARDS = ".yarn-column .yarn-card";
	const fieldRoots = () => (root.matches(".yarn-root.yg") ? [root] : Array.from(root.querySelectorAll<HTMLElement>(".yarn-root.yg")));
	let raf = 0, px = -1e4, py = -1e4, lit: HTMLElement[] = [];
	const R = 90;
	const paint = () => {
		raf = 0;
		const next: HTMLElement[] = [];
		for (const fr of fieldRoots()) {
			if (!fr.offsetParent && fr !== root) continue;
			fr.classList.add("has-field");
			fr.querySelectorAll<HTMLElement>(CARDS).forEach((c) => {
				const r = c.getBoundingClientRect();
				if (r.bottom < py - R || r.top > py + R || r.right < px - R || r.left > px + R) return;
				const dx = Math.max(r.left - px, 0, px - r.right), dy = Math.max(r.top - py, 0, py - r.bottom);
				const t = Math.max(0, 1 - Math.hypot(dx, dy) / R);
				if (t <= 0) return;
				c.style.setProperty("--l", (t * t * t * (t * (6 * t - 15) + 10)).toFixed(3));
				next.push(c);
			});
		}
		for (const c of lit) if (!next.includes(c)) c.style.removeProperty("--l");
		lit = next;
	};
	const clear = () => {
		px = py = -1e4;
		for (const c of lit) c.style.removeProperty("--l");
		lit = [];
	};
	window.addEventListener(
		"pointermove",
		(e) => {
			if (e.pointerType !== "mouse" || reduced()) return;
			px = e.clientX; py = e.clientY;
			if (!raf) raf = requestAnimationFrame(paint);
		},
		sig,
	);
	document.addEventListener("pointerleave", clear, sig);
	root.addEventListener("scroll", () => { if (px > -1e4 && !raf) raf = requestAnimationFrame(paint); }, { ...sig, capture: true });
	root.addEventListener(
		"pointerdown",
		(e) => {
			if (reduced() || e.button > 0) return;
			const src = (e.target as HTMLElement).closest<HTMLElement>(".yarn-column .yarn-card, .yarn-fab");
			const fr = src?.closest<HTMLElement>(".yarn-root.yg");
			if (!src || !fr) return;
			const x = e.clientX, y = e.clientY, W = 520;
			fr.querySelectorAll<HTMLElement>(".yarn-column .yarn-card").forEach((c) => {
				if (c === src) return;
				const r = c.getBoundingClientRect();
				if (r.bottom < 0 || r.top > innerHeight) return;
				const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
				if (d > W) return;
				const k = 1 - d / W;
				c.animate(
					[{ translate: "0 0" }, { translate: `0 ${(2.2 * k).toFixed(2)}px`, offset: 0.3 }, { translate: `0 ${(-1.6 * k).toFixed(2)}px`, offset: 0.62 }, { translate: "0 0" }],
					{ duration: 620, delay: d * 0.55, easing: "cubic-bezier(.3,.6,.3,1)" },
				);
			});
		},
		sig,
	);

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
	const syncHeld = () => {
		const open = !!root.querySelector(".yarn-sheet-overlay");
		root.querySelectorAll<HTMLElement>(".yarn-column .yarn-card").forEach((c) => c.classList.toggle("yg-held", open && !!heldId && c.dataset.id === heldId));
	};
	// Guard: a stray pointer event at exactly (0,0) during a Weave drag would throw the carried note into the corner.
	const noOrigin = (e: PointerEvent) => {
		if (e.clientX === 0 && e.clientY === 0 && root.querySelector(".yw-ghost")) e.stopImmediatePropagation();
	};
	window.addEventListener("pointermove", noOrigin, { capture: true, signal: ac.signal });
	window.addEventListener("pointerrawupdate", noOrigin as EventListener, { capture: true, signal: ac.signal });
	// ---- weave: grab, carry, land ----
	// Weave turns the picked-up card into a floating "ghost", tilts and scales it inline, and on release
	// slides it to its slot. Here the carry is kept level and unscaled, and the release is given weight:
	// the note is pulled in faster and faster, lands, dips into the surface and comes back to rest, and the
	// landing is what sends out the ring, wakes the bead on the thread and nudges the notes around it.
	const landing = new WeakSet<HTMLElement>();
	// A soft wave runs out along the thread from where a note lands, drawn in place of the straight line of light.
	const wave = (card: HTMLElement) => {
		const rows = card.closest<HTMLElement>(".yw-rows");
		const mids = rows ? Array.from(rows.querySelectorAll<HTMLElement>(".yw-row > .yw-cell.yw-mid")) : [];
		if (!rows || mids.length < 2) return;
		const host = rows.parentElement as HTMLElement;
		host.querySelector(".yg-wave")?.remove();
		const R = host.getBoundingClientRect(), a = mids[0].getBoundingClientRect(), z = mids[mids.length - 1].getBoundingClientRect();
		const top = a.top + 21 - R.top, h = z.top + 21 - a.top - 21, cx = 12;
		if (h < 8) return;
		const y0 = Math.min(h, Math.max(0, card.getBoundingClientRect().top + 21 - R.top - top));
		const NS = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(NS, "svg");
		svg.setAttribute("class", "yg-wave");
		svg.setAttribute("width", "24");
		svg.setAttribute("height", String(h));
		svg.style.cssText = `left:${a.left + 6 - cx - R.left + host.scrollLeft}px;top:${top + host.scrollTop}px`;
		const path = document.createElementNS(NS, "path");
		svg.appendChild(path);
		host.appendChild(svg);
		rows.classList.add("yg-waving");
		const T = 1900, t0 = performance.now();
		const draw = (now: number) => {
			const t = now - t0;
			if (t >= T || !svg.isConnected) {
				svg.remove();
				if (!host.querySelector(".yg-wave")) rows.classList.remove("yg-waving");
				return;
			}
			const front = t * 0.2, fade = Math.min(1, t / 180) * (1 - t / T) ** 1.3;
			let d = "";
			for (let y = 0; y <= h; y += 3) {
				const s = Math.abs(y - y0);
				const env = Math.exp(-(((s - front) / 80) ** 2)) * fade;
				const x = cx + 2.6 * env * Math.sin((s - front) / 17);
				d += (y ? "L" : "M") + x.toFixed(2) + " " + y;
			}
			path.setAttribute("d", d);
			requestAnimationFrame(draw);
		};
		draw(t0);
	};
	const impact = (card: HTMLElement) => {
		const cs = getComputedStyle(card);
		const hue = cs.getPropertyValue("--yg-accent").trim() || "currentColor";
		card.animate(
			[
				{ "--l": 1, "--g": 1, easing: "cubic-bezier(.3,0,.6,1)" },
				{ "--l": -0.25, "--g": 0.9, offset: 0.2, easing: "cubic-bezier(.2,.6,.3,1)" },
				{ "--l": 0.66, "--g": 0.55, offset: 0.55, easing: "ease-in-out" },
				{ "--l": 0.5, "--g": 0.4 },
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
		syncHeld();
		for (const m of muts)
			m.addedNodes.forEach((node) => {
				if (!(node instanceof HTMLElement) || !node.classList.contains("yw-ghost") || !node.closest("[data-skin='resonance']")) return;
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
	let restTimer = 0;
	const board = () => (root.classList.contains("yarn-root") ? root : root.querySelector<HTMLElement>(".yarn-root"));
	const wake = () => {
		const b = board();
		b?.classList.remove("is-resting");
		window.clearTimeout(restTimer);
		const ms = opts.restAfter();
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

	return () => {
		ac.abort();
		mo.disconnect();
		ghostMo.disconnect();
		window.clearTimeout(restTimer);
		cancelAnimationFrame(raf);
	};
}

/**
 * A note opening out of the board. Obsidian swaps the board for the editor in the same pane, so the motion is a
 * sheet of the surface laid over that pane: it grows from the card (or spreads from the + button), holds while
 * the editor arrives underneath, then clears.
 */
export function openFrom(from: HTMLElement, kind: "card" | "new"): void {
	const scope = from.closest<HTMLElement>(".yarn-root.yg");
	if (!scope || reduced()) return;
	const p = scope.getBoundingClientRect(), r = from.getBoundingClientRect();
	if (!p.width || !r.width) return;
	const veil = document.createElement("div");
	veil.className = "yg-scope yg-veil";
	if (scope.dataset.yp) veil.dataset.yp = scope.dataset.yp;
	veil.style.cssText = `left:${p.left}px;top:${p.top}px;width:${p.width}px;height:${p.height}px`;
	document.body.appendChild(veil);
	const FLOW = "cubic-bezier(.22,.82,.2,1)";
	const top = r.top - p.top, left = r.left - p.left, right = p.right - r.right, bottom = p.bottom - r.bottom;
	let grow: Animation;
	if (kind === "card") {
		grow = veil.animate(
			[{ clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${getComputedStyle(from).borderRadius})`, opacity: 0.4 }, { opacity: 1, offset: 0.35 }, { clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 1 }],
			{ duration: 420, easing: FLOW, fill: "forwards" },
		);
	} else {
		const cx = left + r.width / 2, cy = top + r.height / 2;
		const far = Math.hypot(Math.max(cx, p.width - cx), Math.max(cy, p.height - cy)) + 8;
		grow = veil.animate([{ clipPath: `circle(${r.width / 2}px at ${cx}px ${cy}px)` }, { clipPath: `circle(${far}px at ${cx}px ${cy}px)` }], { duration: 480, easing: FLOW, fill: "forwards" });
	}
	const clear = () => veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-out", fill: "forwards" }).finished.then(() => veil.remove(), () => veil.remove());
	void grow.finished.then(() => window.setTimeout(clear, 60), () => veil.remove());
	window.setTimeout(() => veil.remove(), 2000);
}

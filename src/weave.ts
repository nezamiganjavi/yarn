// The weave board: scenes, each with a thread of beats, side lanes and a loose strip.
// Plain DOM only (like Board), so it mounts both inside Obsidian and in the browser harness.

import { WBeat, WItem, WScene, WeaveModel, allItems, newItem, newLane, newScene, removeItem } from "./weavemodel";
import { contrastInk } from "./palette";

export interface WeaveUi {
	skin: string;
	density: "titles" | "peek";
	loosePos: "top" | "bottom";
	looseDefaultMin: boolean;
	/** Keep the basket in view while the scenes scroll: at the top, at the bottom, or not at all. */
	basketPin: "off" | "top" | "bottom";
	/** What an open basket or loose strip shows: all its notes, or one row that scrolls sideways. */
	trayRows: "full" | "one";
	/** Number the beats along the thread (1, 2, 3...). Off hides the numbers. */
	showNumbers: boolean;
	/** How wide the scenes may grow on a wide window: about 900px ("narrow", the original), 1240px, or the
	 * whole view. A phone-sized view is narrower than all of these, so it always uses the whole screen. */
	width?: "narrow" | "medium" | "wide";
	/** Keep the thread in the middle of the window when there are more lanes on one side than the other: the board moves sideways into its free margin, and no lane gets narrower. */
	centerThread?: boolean;
	/** Defaults for new weaves: comma-separated lane names. */
	defLeft: string;
	defThread: string;
	defRight: string;
	/** Resonance only: lay the notes out fused together, as the Snap look does. */
	form?: "snap";
	/** How a carried note shows where it will land: a line of light at the place while everything holds
	 * still ("seam"), or the notes rearranging under it as it moves ("live", the default). */
	carry?: "seam" | "live";
	/** Where the + button links its new notes in the weave's note: under this heading (made if missing), or at the very end when empty. */
	addHeading?: string;
}

export interface WeaveHost {
	/** Name shown in the header (the note the weave lives in). */
	title: string;
	info(link: string): { title: string; missing: boolean };
	/** Plain-text preview of the linked note. */
	read(link: string): Promise<string>;
	/** Optional: the linked note's text in lowercase, for finding notes by what they say. In Obsidian this is the
	 * board's own search index, so notes it has already read cost nothing (the preview is searched otherwise). */
	searchText?(link: string): Promise<string>;
	/** Optional: the linked note's whole text as written, for the line shown under a search result. */
	noteText?(link: string): Promise<string>;
	open(link: string): void;
	openSource?(): void;
	/** Called after every change the user makes. */
	save(model: WeaveModel): void;
	/** Optional (desktop): show a right-click menu for a note at the pointer. Without it, right-click does nothing. */
	menu?(e: MouseEvent, items: WeaveMenuItem[]): void;
	/**
	 * Optional: snip a note out of the weave. Remove its [[links]] from the weave's note and save the
	 * weave as `model` (already without it), in one write. Resolves to a function that puts the links
	 * back and saves the weave as the model it is given (for Undo), or null if nothing could be done.
	 */
	snip?(link: string, model: WeaveModel): Promise<((model: WeaveModel) => Promise<void>) | null>;
	/**
	 * Optional: make a new note the way the app makes one, link it in the weave's note, and save the weave as
	 * `place` returns it for that link, in one write. Resolves to that weave, or null if no note was made.
	 */
	addNote?(place: (link: string) => WeaveModel): Promise<WeaveModel | null>;
	/** Optional: the colour chosen for the board's + button ("" for the look's own). */
	fabColor?: string;
	ui: WeaveUi;
	/** Remembered per weave: which scenes are folded and which loose strips are minimized. */
	flags: Record<string, boolean>;
	saveUi(): void;
	isDark(): boolean;
	/** Optional: hide/show the surrounding app UI (Obsidian's header and bottom bar), shared with the board. */
	chromeHidden?: boolean;
	setChromeHidden?(hidden: boolean): void;
}

/** One entry of a note's right-click menu. */
export interface WeaveMenuItem {
	title: string;
	/** Lucide icon name, as Obsidian's menus take it. */
	icon?: string;
	/** Drawn as a destructive action. */
	warning?: boolean;
	run(): void;
}

/** The weave looks. An archived look is kept (its styles too) but no longer offered; a weave still set to one
 * is drawn in Snap. */
export const WEAVE_SKINS: Array<{ id: string; name: string; sw: string[]; archived?: true }> = [
	{ id: "yarn", name: "Yarn", sw: ["#f3f2f6", "#fbf0d4", "#d9567f", "#d9f1ec", "#7c5bed"], archived: true },
	{ id: "indigo", name: "Indigo", sw: ["#e6eaf3", "#dfe7fa", "#2f47a8", "#f3eedf", "#1c2340"], archived: true },
	{ id: "margin", name: "Margin", sw: ["#fbfbfa", "#b3362b", "#1d1d1f", "#2c4f9e", "#cfcfcc"] },
	{ id: "snap", name: "Snap", sw: ["#ebe8e0", "#f6e3c8", "#fffdf9", "#dde7d3", "#c2623a"] },
	{ id: "quiet", name: "Quiet", sw: ["#f5f5f6", "#ffffff", "#74747e", "#dedee2", "#7c5bed"], archived: true },
	{ id: "resonance", name: "Resonance", sw: ["#f9f8fb", "#ffffff", "var(--yg-g1, #f4a9cf)", "var(--yg-g2, #b9a2f5)", "var(--yg-accent, #8a3fd6)"] }, // follows the chosen Resonance palette
];

type Target =
	| { type: "basket"; index: number }
	| { type: "loose"; scene: number; index: number }
	| { type: "chain"; scene: number; index: number }
	| { type: "side"; scene: number; beat: number; lane: string; index: number };

interface Press {
	id: string;
	pid?: number;
	x: number;
	y: number;
	touch: boolean;
	card: HTMLElement;
	timer: number;
}

interface Drag {
	id: string;
	ids: Set<string>;
	base: WeaveModel;
	key: string | null;
	t: Target | null;
	ghost: HTMLElement;
	ox: number;
	oy: number;
	x: number;
	y: number;
	sx: number;
	sy: number;
	armed: boolean;
	cool: number;
	moved: boolean;
	/** Seam carry: the line of light that marks the landing place, whether the place is where the note
	 * came from, and whether the pointer or the page has moved since the place was last worked out. */
	seam: HTMLElement | null;
	home: boolean;
	dirty: boolean;
	baseKey: string;
}

/** A scene picked up by its grip: all scenes fold to their headers while it is carried. */
interface SceneDrag {
	id: string;
	base: WeaveModel;
	ghost: HTMLElement;
	left: number;
	oy: number;
	x: number;
	y: number;
	sx: number;
	sy: number;
	armed: boolean;
	key: number;
	cool: number;
	touch: boolean;
}

/** Class names are written bare in this file and prefixed here, to stay clear of Obsidian's and themes' own. */
const K = (s: string) => s.split(/\s+/).filter(Boolean).map((n) => "yw-" + n).join(" ");
const Q = (sel: string) => sel.replace(/\.(?=[a-zA-Z])/g, ".yw-");
const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));
/** Where the k-th of the shown entries of `arr` sits (just before it), or the end when there are not that many. */
function at<T>(arr: T[], k: number, shown: (x: T) => boolean): number {
	let n = 0;
	for (let i = 0; i < arr.length; i++) if (shown(arr[i]) && n++ === k) return i;
	return arr.length;
}

const SIDES = "sides:hidden";
/** Per weave: the basket is closed. (The older "basket:min" meant folded to one row, which is now a setting.) */
const BASKET_MIN = "basket:closed";
const SVG = "http://www.w3.org/2000/svg";

/** A plain line eye (open, or struck through when the lanes are hidden), drawn in currentColor. */
function eyeIcon(off: boolean): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	const paths = ["M2.1 12.3a1 1 0 0 1 0-.6C3.6 7.9 7.5 5 12 5s8.4 2.9 9.9 6.7a1 1 0 0 1 0 .6C20.4 16.1 16.5 19 12 19s-8.4-2.9-9.9-6.7Z", "M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z"];
	if (off) paths.push("M4 4l16 16");
	for (const d of paths) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** A magnifying glass (Lucide's search), drawn like the eye. */
function findIcon(): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	for (const d of ["M11 3a8 8 0 1 0 0 16a8 8 0 1 0 0-16Z", "M21 21l-4.3-4.3"]) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** Lowercase, without accents, with a map from each folded character back to the original, so a match can be shown in the original text. */
function fold(s: string): { f: string; map: number[] } {
	let f = "";
	const map: number[] = [];
	for (let i = 0; i < s.length; i++) {
		const c = s[i].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
		for (let j = 0; j < c.length; j++) {
			f += c[j];
			map.push(i);
		}
	}
	return { f, map };
}
const foldText = (s: string): string => fold(s).f;

/** Note text as it reads, for searching and for the line shown under a result: no front matter, link brackets or markup. */
function plain(md: string): string {
	return md
		.replace(/^---\n[\s\S]*?\n---\n?/, "")
		.replace(/%%[\s\S]*?%%/g, " ")
		.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^\s*(#+|>|[-*+] \[.\]|[-*+]|\d+\.)\s+/gm, "")
		.replace(/[*_`~=]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Where a note sits in the weave, for the search results. */
interface Place {
	id: string;
	link: string;
	title: string;
	where: string;
	/** Hidden, or a side note of a hidden thread note: not on the board unless hidden notes are shown. */
	hidden: boolean;
}

/** A plus (Lucide's plus), drawn like the eye. */
function plusIcon(): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	for (const d of ["M12 5v14", "M5 12h14"]) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** Lucide's maximize-2 / minimize-2 (the board's fullscreen icons), drawn like the eye. */
function fullIcon(on: boolean): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
	const paths = on
		? ["M4 14h6v6", "M20 10h-6V4", "M14 10l7-7", "M3 21l7-7"]
		: ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"];
	for (const d of paths) {
		const p = document.createElementNS(SVG, "path");
		p.setAttribute("d", d);
		svg.appendChild(p);
	}
	return svg;
}

/** The look a weave is drawn in: the one asked for, or Snap when that one is archived or unknown. */
export function liveSkin(id: string | undefined): string {
	return WEAVE_SKINS.some((k) => k.id === id && !k.archived) ? (id as string) : "snap";
}

function el<T extends keyof HTMLElementTagNameMap>(tag: T, cls?: string, parent?: HTMLElement | null, text?: string): HTMLElementTagNameMap[T] {
	const e = document.createElement(tag);
	if (cls) e.className = K(cls);
	if (text !== undefined) e.textContent = text;
	if (parent) parent.appendChild(e);
	return e;
}

export class Weave {
	private host: WeaveHost;
	private root: HTMLElement;
	private board!: HTMLElement;
	/** The full-width bar across the top or bottom of the weave that holds a pinned basket. */
	private shelf!: HTMLElement;
	private wrap!: HTMLElement;
	private scroller!: HTMLElement;
	private panel!: HTMLElement;
	private laneList!: HTMLElement;
	private undoBtn!: HTMLButtonElement;
	private eyeBtn!: HTMLButtonElement;
	private fullBtn: HTMLButtonElement | null = null;
	private fab: HTMLButtonElement | null = null;
	private findBtn!: HTMLButtonElement;
	/** The search field that opens over the top bar, and its list of results. */
	private findBox: HTMLElement | null = null;
	private findInput!: HTMLInputElement;
	private findCount!: HTMLElement;
	private findList!: HTMLElement;
	private findHits: Place[] = [];
	private findSel = 0;
	/** Each linked note's text for searching, lowercase and without accents (cleared with refreshTexts). */
	private hay = new Map<string, string>();
	/** Notes' text as written, for the line under a result; read only for results that show one. */
	private raws = new Map<string, { raw: string; f: string; map: number[] } | null>();
	private hayRun = 0;
	/** The note just found: it is lit up for a moment where it sits. */
	private found: { id: string; timer: number } | null = null;
	private state: WeaveModel;
	private drag: Drag | null = null;
	private press: Press | null = null;
	private sdrag: SceneDrag | null = null;
	private spress: { id: string; x: number; y: number; grip: HTMLElement } | null = null;
	private openSet = new Set<string>();
	/** Hidden notes are drawn (faded, with an Unhide button) while this is on. Not saved: a weave always
	 * opens with them out of the way. */
	private showHidden = false;
	/** The Options panel's "Hidden notes" part, shown only while the weave has some. */
	private hiddenOpt!: HTMLElement;
	private hiddenBtn!: HTMLButtonElement;
	private undo: WeaveModel[] = [];
	/** Undo steps that also changed the note's text (a snip): how to put that text back. */
	private restores = new WeakMap<WeaveModel, (model: WeaveModel) => Promise<void>>();
	private texts = new Map<string, string>();
	private loading = new Set<string>();
	private ac = new AbortController();
	private raf = 0;
	/** Watches notes that their row can stretch taller (see fillStretched). */
	private fill: ResizeObserver | null = null;
	private centreRo: ResizeObserver | null = null;
	private sortedEl!: HTMLElement;
	private midCol = 0;
	private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

	constructor(parent: HTMLElement, host: WeaveHost, model: WeaveModel) {
		this.host = host;
		this.state = model;
		this.adoptOldCollapsed();
		this.root = el("div", "root", parent);
		this.build();
		this.restyle();
	}

	/** Collapsed scenes used to be kept in the plugin's settings; move them into the weave itself. */
	private adoptOldCollapsed(): void {
		const flags = this.host.flags;
		const old = Object.keys(flags).filter((k) => k.startsWith("col:"));
		if (!old.length) return;
		let moved = false;
		for (const sc of this.state.scenes)
			if (flags["col:" + sc.name] && !sc.collapsed) {
				sc.collapsed = true;
				moved = true;
			}
		for (const k of old) delete flags[k];
		this.host.saveUi();
		if (moved) this.host.save(this.state);
	}

	/** True while a note is in the air; the host should not swap the model then. */
	get busy(): boolean {
		return !!this.drag || !!this.sdrag;
	}

	get model(): WeaveModel {
		return this.state;
	}

	/** The note changed outside the board (links added or removed, or the block edited by hand). */
	setModel(model: WeaveModel): void {
		this.endDrag(true);
		this.endSceneDrag(true);
		this.state = model;
		this.undo = [];
		this.render(false);
		this.renderLanes();
		this.syncEye();
	}

	/** Forget cached note text, e.g. after notes were edited. */
	refreshTexts(): void {
		this.texts.clear();
		this.hay.clear();
		this.raws.clear();
		if (!this.drag) this.render(false);
	}

	/** Apply look and theme again after a setting changed. */
	restyle(): void {
		const ui = this.host.ui;
		this.root.dataset.mode = this.host.isDark() ? "dark" : "light";
		this.root.dataset.skin = liveSkin(ui.skin);
		if (ui.showNumbers === false) this.root.dataset.nums = "off";
		else delete this.root.dataset.nums;
		if (ui.width === "medium" || ui.width === "wide") this.root.dataset.width = ui.width;
		else delete this.root.dataset.width;
		this.centre();
		if (ui.trayRows === "one") this.root.dataset.rows = "one";
		else delete this.root.dataset.rows;
		if (ui.form === "snap" && ui.skin === "resonance") this.root.dataset.form = ui.form;
		else delete this.root.dataset.form;
		this.syncControls();
		this.render(false);
	}

	/** Side lanes can be folded away for this weave (handy on a phone); their notes stay where they are. */
	private get sidesHidden(): boolean {
		return !!this.host.flags[SIDES];
	}
	private syncEye(): void {
		const b = this.eyeBtn, hidden = this.sidesHidden;
		b.hidden = !this.state.lanes.length;
		b.replaceChildren(eyeIcon(hidden));
		const label = hidden ? "Show side lanes" : "Hide side lanes";
		b.setAttribute("aria-label", label);
		b.title = label;
		b.setAttribute("aria-pressed", String(hidden));
	}

	/** The + takes the board's "+ button colour" when one is set, and the look's accent otherwise. */
	applyFabColor(): void {
		const b = this.fab;
		if (!b) return;
		const c = (this.host.fabColor || "").trim();
		b.style.backgroundColor = c;
		b.style.color = c ? contrastInk(c) : "";
	}

	/** Show the fullscreen button in step with the shared setting (it may be changed from the board). */
	syncFull(): void {
		const b = this.fullBtn;
		if (!b) return;
		const on = !!this.host.chromeHidden;
		b.replaceChildren(fullIcon(on));
		const label = on ? "Show Obsidian toolbars" : "Hide Obsidian toolbars";
		b.setAttribute("aria-label", label);
		b.title = label;
	}

	setBottomInset(px: number): void {
		this.root.style.setProperty("--yw-inset", px + "px");
	}

	destroy(): void {
		this.ac.abort();
		if (this.found) clearTimeout(this.found.timer);
		this.fill?.disconnect();
		this.centreRo?.disconnect();
		cancelAnimationFrame(this.raf);
		if (this.press) clearTimeout(this.press.timer);
		this.root.remove();
	}

	// ---------- shell ----------

	private build(): void {
		const sig = { signal: this.ac.signal };
		const bar = el("header", "bar", this.root);
		const bt = el("div", "bar-title", bar);
		const eyeline = el("div", "eyeline", bt);
		const eyebrow = el("div", "eyebrow", eyeline, "Weave");
		this.sortedEl = el("span", "sorted", eyeline);
		if (this.host.openSource) {
			eyebrow.textContent = "Weave · open note";
			eyebrow.addEventListener("click", () => this.host.openSource?.());
		}
		el("h1", "", bt, this.host.title);
		// beside the title, so on a phone it takes the room next to the name, not a place in the full row of tools
		const fb0 = (this.findBtn = el("button", "btn eye find-btn", bar));
		fb0.append(findIcon());
		fb0.setAttribute("aria-label", "Find a note in this weave");
		fb0.title = "Find a note";
		fb0.addEventListener("click", () => this.openFind());
		const tools = el("div", "tools", bar);
		const seg = el("div", "seg", tools);
		for (const d of ["titles", "peek"] as const) {
			const b = el("button", "", seg, d === "titles" ? "Titles" : "Peek");
			b.dataset.density = d;
			b.addEventListener("click", () => {
				this.host.ui.density = d;
				this.host.saveUi();
				this.syncControls();
				this.render(true);
			});
		}
		this.undoBtn = el("button", "btn", tools, "Undo");
		this.undoBtn.addEventListener("click", () => {
			const prev = this.undo.pop();
			if (!prev) return;
			// undo puts notes back, not folding: scenes stay open or collapsed as they are now
			const now = new Map(this.state.scenes.map((sc) => [sc.id, !!sc.collapsed]));
			for (const sc of prev.scenes) if (now.has(sc.id)) sc.collapsed = now.get(sc.id) || undefined;
			this.state = prev;
			const restore = this.restores.get(prev);
			if (!restore) return this.changed();
			// a snip: the host puts the links back and saves this arrangement in the same write
			this.restores.delete(prev);
			this.redraw();
			void restore(prev).catch(() => this.toast("Couldn't put the link back in the note"));
		});
		this.eyeBtn = el("button", "btn eye", tools);
		this.eyeBtn.addEventListener("click", () => {
			const hide = !this.sidesHidden;
			this.host.flags[SIDES] = hide;
			this.host.saveUi();
			this.syncEye();
			this.render(true);
			if (hide) this.toast("Side lanes hidden. Their notes are kept");
		});
		const optsBtn = el("button", "btn", tools, "Options");
		optsBtn.dataset.role = "opts";
		optsBtn.addEventListener("click", () => this.showPanel(this.panel.hasAttribute("hidden")));
		if (this.host.setChromeHidden) {
			const fb = (this.fullBtn = el("button", "btn eye full", tools));
			fb.addEventListener("click", () => {
				this.host.setChromeHidden!(!this.host.chromeHidden);
				this.syncFull();
			});
			this.syncFull();
		}

		const wrap = (this.wrap = el("div", "wrap", this.root));
		this.scroller = el("div", "scroller", wrap);
		this.board = el("div", "board", this.scroller);
		this.shelf = el("div", "shelf");
		if (this.host.addNote) {
			// the board's big floating +, in the corner of the scenes
			const fab = (this.fab = el("button", "fab", wrap));
			fab.classList.add("yarn-fab");
			fab.append(plusIcon());
			fab.setAttribute("aria-label", "New note in the scene in view");
			fab.addEventListener("click", () => void this.addNote());
			this.applyFabColor();
		}
		this.buildPanel(wrap);
		this.syncEye();

		for (const b of [this.board, this.shelf]) {
			b.addEventListener("pointerdown", (e) => this.onPointerDown(e), sig);
			b.addEventListener("touchstart", (e) => this.onTouchStart(e), { passive: true, signal: this.ac.signal });
			b.addEventListener("contextmenu", (e) => this.onContextMenu(e), sig);
			b.addEventListener("click", (e) => this.onClick(e), sig);
		}
		const b = this.board;
		window.addEventListener("pointermove", (e) => this.onPointerMove(e), sig);
		window.addEventListener("pointerup", (e) => this.onPointerUp(e), sig);
		window.addEventListener("pointercancel", (e) => { if (e.pointerType !== "touch") { this.clearPress(); this.spress = null; this.endDrag(false); this.endSceneDrag(false); } }, sig);
		// a tap or click anywhere else puts the search away (what was typed is kept for next time)
		window.addEventListener("pointerdown", (e) => {
			const t = e.target as Node;
			if (this.findBox && !this.findBox.hidden && !this.findBox.contains(t) && !this.findBtn.contains(t)) this.closeFind(false);
		}, sig);
		window.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			if (this.drag) this.endDrag(true);
			if (this.sdrag) this.endSceneDrag(true);
		}, sig);
		b.addEventListener("keydown", (e) => this.onGripKey(e), sig);
		// Once a note is lifted, the finger moves the note, not the page.
		document.addEventListener("touchmove", (e) => { if ((this.drag || this.sdrag) && e.cancelable) e.preventDefault(); }, { passive: false, signal: this.ac.signal });
		b.addEventListener("change", (e) => this.onChange(e), sig);
		this.scroller.addEventListener("scroll", () => { if (this.drag) this.drag.dirty = true; }, { passive: true, signal: this.ac.signal });
	}

	private buildPanel(wrap: HTMLElement): void {
		const ui = this.host.ui;
		const p = (this.panel = el("aside", "panel", wrap));
		p.hidden = true;
		const head = el("div", "panel-head", p);
		el("h2", "", head, "Options");
		el("button", "btn small", head, "Close").addEventListener("click", () => this.showPanel(false));
		const o = el("div", "opts", p);

		el("h3", "", o, "Look");
		const skins = el("div", "skins", o);
		for (const s of WEAVE_SKINS.filter((k) => !k.archived)) {
			const b = el("button", "skin", skins);
			b.dataset.skin = s.id;
			const sw = el("span", "swatches", b);
			for (const c of s.sw) el("i", "", sw).style.background = c;
			el("span", "", b, s.name);
			b.addEventListener("click", () => {
				ui.skin = s.id;
				this.host.saveUi();
				this.restyle();
			});
		}

		const numLab = el("label", "", el("div", "opt-row", o));
		const numChk = el("input", "", numLab);
		numChk.type = "checkbox";
		numChk.dataset.role = "nums";
		numLab.append(" Number the notes on the thread");
		numChk.addEventListener("change", () => {
			ui.showNumbers = numChk.checked;
			this.host.saveUi();
			this.restyle();
		});
		const cenLab = el("label", "", el("div", "opt-row", o));
		const cenChk = el("input", "", cenLab);
		cenChk.type = "checkbox";
		cenChk.dataset.role = "center";
		cenLab.append(" Keep the thread centred");
		cenChk.addEventListener("change", () => {
			ui.centerThread = cenChk.checked;
			this.host.saveUi();
			this.restyle();
		});

		el("h3", "", o, "Width");
		const wid = el("div", "seg", el("div", "opt-row", o));
		for (const v of ["narrow", "medium", "wide"] as const) {
			const b = el("button", "", wid, v[0].toUpperCase() + v.slice(1));
			b.dataset.width = v;
			b.addEventListener("click", () => {
				ui.width = v;
				this.host.saveUi();
				this.restyle();
			});
		}
		el("p", "", o, "How wide the scenes may grow on a wide window. On a phone the weave always fills the screen.");

		const hs = (this.hiddenOpt = el("div", "hidden-opt", o));
		hs.hidden = true;
		el("h3", "", hs, "Hidden notes");
		this.hiddenBtn = el("button", "btn small", el("div", "opt-row", hs));
		this.hiddenBtn.addEventListener("click", () => this.toggleShowHidden());
		el("p", "", hs, "A hidden note keeps its place and its link in the note; it just isn't drawn. Hide a note from its right-click menu. While hidden notes are shown, each has an Unhide button.");

		el("h3", "", o, "Lanes in this weave");
		this.laneList = el("div", "lane-list", o);
		const add = el("div", "opt-row", o);
		el("button", "btn small", add, "+ Lane on the left").addEventListener("click", () => this.commit(() => this.state.lanes.unshift(newLane("New lane", "L"))));
		el("button", "btn small", add, "+ Lane on the right").addEventListener("click", () => this.commit(() => this.state.lanes.push(newLane("New lane", "R"))));
		el("p", "", o, "Removing a lane moves its notes to each scene's loose strip. You can also rename a lane by tapping its name above a scene.");

		el("h3", "", o, "Basket");
		const pin = el("div", "seg", el("div", "opt-row", o));
		for (const v of ["off", "top", "bottom"] as const) {
			const b = el("button", "", pin, v === "off" ? "Not pinned" : v === "top" ? "Pin to top" : "Pin to bottom");
			b.dataset.basketPin = v;
			b.addEventListener("click", () => {
				ui.basketPin = v;
				this.host.saveUi();
				this.syncControls();
				this.render(false);
			});
		}
		el("p", "", o, "A pinned basket stays in view while the scenes scroll. Tap its name to close or open it; each weave remembers that.");

		el("h3", "", o, "Open basket and loose strips show");
		const rows = el("div", "seg", el("div", "opt-row", o));
		for (const v of ["full", "one"] as const) {
			const b = el("button", "", rows, v === "full" ? "All their notes" : "One row");
			b.dataset.trayRows = v;
			b.addEventListener("click", () => {
				ui.trayRows = v;
				this.host.saveUi();
				this.restyle();
			});
		}
		el("p", "", o, "One row keeps them short: swipe or scroll it sideways to see the rest.");

		el("h3", "", o, "Loose strip");
		const pos = el("div", "seg", el("div", "opt-row", o));
		for (const v of ["top", "bottom"] as const) {
			const b = el("button", "", pos, v === "top" ? "Above the thread" : "Below the thread");
			b.dataset.loosePos = v;
			b.addEventListener("click", () => {
				ui.loosePos = v;
				this.host.saveUi();
				this.syncControls();
				this.render(true);
			});
		}
		const lab = el("label", "", el("div", "opt-row", o));
		const chk = el("input", "", lab);
		chk.type = "checkbox";
		chk.dataset.role = "loose-min";
		lab.append(" Start minimized");
		chk.addEventListener("change", () => {
			ui.looseDefaultMin = chk.checked;
			for (const k of Object.keys(this.host.flags)) if (k.startsWith("min:")) delete this.host.flags[k];
			this.host.saveUi();
			this.render(false);
		});
		el("p", "", o, "Each scene remembers whether you opened or minimized its strip.");

		el("h3", "", o, "Defaults for new weaves");
		const field = (label: string, key: "defLeft" | "defThread" | "defRight") => {
			const l = el("label", "stack", o, label);
			const i = el("input", "field", l);
			i.type = "text";
			i.value = ui[key];
			i.addEventListener("change", () => {
				ui[key] = i.value;
				this.host.saveUi();
			});
		};
		field("Lanes left of the thread, comma separated", "defLeft");
		field("Name of the middle lane", "defThread");
		field("Lanes right of the thread, comma separated", "defRight");
		this.renderLanes();
	}

	private showPanel(show: boolean): void {
		this.panel.hidden = !show;
		this.root.querySelector('[data-role="opts"]')?.setAttribute("aria-pressed", String(show));
	}

	private syncControls(): void {
		const ui = this.host.ui;
		const press = (sel: string, on: (e: HTMLElement) => boolean) => this.root.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute("aria-pressed", String(on(b))));
		press("[data-density]", (b) => b.dataset.density === ui.density);
		press("[data-skin]:not(." + K("root") + ")", (b) => b.dataset.skin === liveSkin(ui.skin));
		press("[data-loose-pos]", (b) => b.dataset.loosePos === ui.loosePos);
		press("[data-basket-pin]", (b) => b.dataset.basketPin === (ui.basketPin || "off"));
		press("[data-width]:not(." + K("root") + ")", (b) => b.dataset.width === (ui.width || "narrow"));
		press("[data-tray-rows]", (b) => b.dataset.trayRows === (ui.trayRows || "full"));
		const chk = this.root.querySelector<HTMLInputElement>('[data-role="loose-min"]');
		if (chk) chk.checked = ui.looseDefaultMin;
		const nums = this.root.querySelector<HTMLInputElement>('[data-role="nums"]');
		if (nums) nums.checked = ui.showNumbers !== false;
		const cen = this.root.querySelector<HTMLInputElement>('[data-role="center"]');
		if (cen) cen.checked = !!ui.centerThread;
	}

	private renderLanes(): void {
		const list = this.laneList;
		list.replaceChildren();
		const row = (id: string, name: string, label: string) => {
			const r = el("div", "lane-row", list);
			el("span", "", r, label);
			const i = el("input", "field", r);
			i.type = "text";
			i.value = name;
			i.setAttribute("aria-label", label + " lane name");
			i.addEventListener("change", () => this.commit(() => this.renameLane(id, i.value)));
			const x = el("button", "icon-btn", r, "×");
			x.setAttribute("aria-label", "Remove lane " + name);
			x.disabled = id === "thread";
			x.addEventListener("click", () =>
				this.commit(() => {
					for (const sc of this.state.scenes)
						for (const b of sc.beats) {
							sc.loose.push(...(b.sides[id] ?? []));
							delete b.sides[id];
						}
					this.state.lanes = this.state.lanes.filter((l) => l.id !== id);
				}),
			);
		};
		this.state.lanes.filter((l) => l.side === "L").forEach((l) => row(l.id, l.name, "Left"));
		row("thread", this.state.thread, "Middle");
		this.state.lanes.filter((l) => l.side === "R").forEach((l) => row(l.id, l.name, "Right"));
	}

	private renameLane(id: string, value: string): void {
		const v = value.trim();
		if (id === "thread") this.state.thread = v || "Thread";
		else {
			const l = this.state.lanes.find((x) => x.id === id);
			if (l) l.name = v || "Lane";
		}
	}

	// ---------- model helpers ----------

	private sideItems(s: WeaveModel, b: WBeat): WItem[] {
		return s.lanes.flatMap((l) => b.sides[l.id] ?? []);
	}
	/** Whether a note is drawn on the board: a hidden one only while hidden notes are shown. */
	private shown(it: WItem): boolean {
		return this.showHidden || !it.hidden;
	}
	private hiddenCount(): number {
		return allItems(this.state).filter((x) => x.hidden).length;
	}
	private nameOf(link: string): string {
		return this.host.info(link).title || link.split("/").pop() || link;
	}
	private flag(kind: "min", sc: WScene): boolean {
		const k = kind + ":" + sc.name;
		return k in this.host.flags ? this.host.flags[k] : this.host.ui.looseDefaultMin;
	}
	/** A change made through a control: remember the old state, apply, redraw, save. */
	private commit(fn: () => void): void {
		this.undo.push(clone(this.state));
		if (this.undo.length > 50) this.undo.shift();
		fn();
		this.changed();
	}
	private changed(): void {
		this.redraw();
		this.host.save(this.state);
	}
	private redraw(): void {
		this.render(true);
		this.renderLanes();
		this.syncEye();
	}

	// ---------- right-click menu ----------

	private onContextMenu(e: MouseEvent): void {
		const card = (e.target as HTMLElement).closest<HTMLElement>(Q(".card"));
		if (!card) return;
		e.preventDefault(); // no browser or long-press menu on a note
		if (!this.host.menu || this.drag || this.sdrag || (e.target as HTMLElement).closest("input")) return;
		const id = card.dataset.id || "";
		const it = allItems(this.state).find((x) => x.id === id);
		if (!it) return;
		this.clearPress();
		const items: WeaveMenuItem[] = [];
		if (it.hidden) items.push({ title: "Unhide", icon: "eye", run: () => this.setHidden(it.id, false) });
		else items.push({ title: "Hide", icon: "eye-off", run: () => this.setHidden(it.id, true) });
		if (this.host.snip) items.push({ title: "Snip", icon: "scissors", warning: true, run: () => void this.snip(it) });
		const n = this.hiddenCount();
		if (n) items.push({ title: this.showHidden ? "Stop showing hidden notes" : `Show hidden notes (${n})`, icon: this.showHidden ? "eye-off" : "eye", run: () => this.toggleShowHidden() });
		this.host.menu(e, items);
	}

	/** Hide a note from the board (it keeps its place, and its link stays in the note), or bring it back. Undo-able.
	 * A hidden thread note takes its row with it, side notes included. */
	private setHidden(id: string, hide: boolean): void {
		if (this.busy) return;
		const it = allItems(this.state).find((x) => x.id === id);
		if (!it || !!it.hidden === hide) return;
		const beat = this.state.scenes.flatMap((sc) => sc.beats).find((b) => b.item.id === id);
		const sides = beat ? this.sideItems(this.state, beat).length : 0;
		if (hide) this.openSet.delete(id);
		this.commit(() => {
			if (hide) it.hidden = true;
			else delete it.hidden;
		});
		const name = this.nameOf(it.link);
		if (!hide) return this.toast(`“${name}” is back in the weave`);
		const also = sides ? ` with its ${sides === 1 ? "side note" : sides + " side notes"}` : "";
		this.toast(this.showHidden ? `“${name}” is hidden${also}. It shows while hidden notes are shown` : `Hid “${name}”${also}. Its link stays in the note`);
	}

	/** Show the hidden notes (faded, each with an Unhide button), or put them away again. For this visit only. */
	private toggleShowHidden(on = !this.showHidden): void {
		const n = this.hiddenCount();
		this.showHidden = on && n > 0;
		this.render(true);
		if (this.showHidden) this.toast(n === 1 ? "Showing 1 hidden note" : `Showing ${n} hidden notes`);
	}

	private syncHiddenOpt(): void {
		const n = this.hiddenCount();
		if (!n) this.showHidden = false;
		this.hiddenOpt.hidden = !n;
		this.hiddenBtn.textContent = this.showHidden ? "Hide them again" : n === 1 ? "Show the hidden note" : `Show the ${n} hidden notes`;
		this.hiddenBtn.setAttribute("aria-pressed", String(this.showHidden));
	}

	/** Take a note out of the weave and its link out of the weave's note (the note itself stays). Undo puts both back. */
	private async snip(it: WItem): Promise<void> {
		if (!this.host.snip || this.busy) return;
		const base = clone(this.state);
		const next = clone(this.state);
		if (!removeItem(next, it.id)) return;
		this.state = next;
		this.openSet.delete(it.id);
		this.redraw();
		const restore = await this.host.snip(it.link, next).catch(() => null);
		if (!restore) {
			if (this.state === next) {
				this.state = base;
				this.redraw();
			}
			return this.toast("Couldn't snip that note");
		}
		this.undo.push(base);
		if (this.undo.length > 50) this.undo.shift();
		this.restores.set(base, restore);
		this.undoBtn.disabled = false;
		const name = this.nameOf(it.link);
		this.toast(`Snipped “${name}”. The note itself is kept`);
	}

	// ---------- new note ----------

	/** The scene the reader is on: the one across the upper third of the view, else the one most in view. Null when no scene shows. */
	private sceneInView(): WScene | null {
		const v = this.scroller.getBoundingClientRect(), mark = v.top + v.height / 3;
		let best: WScene | null = null, most = 0;
		for (const e of Array.from(this.board.querySelectorAll<HTMLElement>(`${Q(".scene")}[data-si]`))) {
			const sc = this.state.scenes[Number(e.dataset.si)];
			if (!sc) continue;
			const r = e.getBoundingClientRect();
			if (r.top <= mark && r.bottom > mark) return sc;
			const seen = Math.min(r.bottom, v.bottom) - Math.max(r.top, v.top);
			if (seen > most) (most = seen), (best = sc);
		}
		return best;
	}

	/** A new note, made as the app makes new notes, linked in the weave's note and put loose in the scene in view (in the basket when there is none). */
	private async addNote(): Promise<void> {
		if (!this.host.addNote || this.busy) return;
		const id = this.sceneInView()?.id;
		let name = "";
		const made = await this.host
			.addNote((link) => {
				const m = clone(this.state), sc = m.scenes.find((x) => x.id === id);
				(sc ? sc.loose : m.basket).push(newItem(link));
				name = sc?.name ?? "";
				return m;
			})
			.catch(() => null);
		if (!made) return this.toast("Couldn't make a new note");
		// where it went is open, so it is there to see on coming back
		const sc = made.scenes.find((x) => x.id === id);
		if (sc && this.flag("min", sc)) this.host.flags["min:" + sc.name] = false;
		if (!sc) this.host.flags[BASKET_MIN] = false;
		this.host.saveUi();
		this.state = made;
		this.redraw();
		this.toast(name ? `New note added to “${name}”` : "New note added to the basket");
	}

	// ---------- render ----------

	private text(it: WItem): string {
		const t = this.texts.get(it.link);
		if (t === undefined && !this.loading.has(it.link)) {
			this.loading.add(it.link);
			void this.host.read(it.link).then(
				(body) => {
					this.loading.delete(it.link);
					this.texts.set(it.link, body);
					// fill it in where the card already stands, without redrawing the board
					this.root.querySelectorAll<HTMLElement>(Q(".card")).forEach((c) => {
						if (c.dataset.link !== it.link) return;
						const b = c.querySelector<HTMLElement>(Q(".b"));
						if (b) b.textContent = body;
						c.classList.toggle(K("no-body"), !body);
					});
				},
				() => this.loading.delete(it.link),
			);
		}
		return t ?? "";
	}

	private card(it: WItem, num?: number): HTMLElement {
		const d = this.drag;
		const info = this.host.info(it.link);
		const c = el("div", "card");
		c.dataset.id = it.id;
		c.dataset.link = it.link;
		if (d && d.ids.has(it.id)) c.classList.add(K("is-carried"));
		if (d && d.id === it.id) c.classList.add(K("is-slot"));
		if (this.openSet.has(it.id)) c.classList.add(K("is-open"));
		if (info.missing) c.classList.add(K("is-missing"));
		if (it.hidden) c.classList.add(K("is-hidden"));
		if (this.found?.id === it.id && this.found.timer) c.classList.add(K("is-found"));
		const body = this.text(it);
		if (!body) c.classList.add(K("no-body"));
		el("div", "grip", c);
		if (num) el("span", "num", c, String(num));
		if (info.title) el("div", "t", c, info.title);
		el("div", "b", c, body);
		el("button", "open", c, info.missing ? "Create note" : "Open note").dataset.act = "open";
		if (it.hidden) {
			const u = el("button", "unhide", c, "Unhide");
			u.dataset.act = "unhide";
			u.title = "Show this note in the weave again";
		}
		return c;
	}

	/** Where each scrolling tray (basket, a scene's loose strip) was scrolled to before a redraw, so
	 * opening or closing a note in it doesn't send it back to the start. */
	private trayScroll = new Map<string, [number, number]>();
	private trayBack: HTMLElement[] = [];

	private tray(parent: HTMLElement, items: WItem[], emptyText: string, key: string): HTMLElement {
		const t = el("div", "tray", parent);
		t.dataset.tray = key;
		items.forEach((it) => t.appendChild(this.card(it)));
		if (!items.length) el("span", "tray-empty", t, emptyText);
		// put back once the whole board is built (see render): setting it here would lay the page out half built
		if (this.trayScroll.has(key)) this.trayBack.push(t);
		return t;
	}

	private looseStrip(parent: HTMLElement, sc: WScene, si: number): void {
		const min = this.flag("min", sc);
		const t = this.drag?.t;
		const targeted = !!t && t.type === "loose" && t.scene === si;
		const w = el("div", "loose" + (min ? " is-min" : "") + (targeted ? " is-target" : ""), parent);
		const h = el("button", "loose-head", w);
		h.dataset.act = "loose-toggle";
		h.setAttribute("aria-expanded", String(!min));
		el("span", "chev", h, "▼");
		const items = sc.loose.filter((x) => this.shown(x));
		el("span", "zone-label", h, "Loose · " + items.length);
		if (!min) this.fadeEdges(this.tray(w, items, "Drop notes here.", "loose:" + sc.id));
	}

	/** Notes cut off at an edge of a scrolling tray fade out there, while there is more to scroll that way. */
	private fadeEdges(t: HTMLElement): void {
		const row = this.host.ui.trayRows === "one";
		const edge = () => {
			const pos = row ? t.scrollLeft : t.scrollTop;
			const end = row ? t.scrollLeft + t.clientWidth >= t.scrollWidth - 2 : t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
			t.classList.toggle(K("more-start"), pos > 2);
			t.classList.toggle(K("more"), !end);
		};
		t.addEventListener("scroll", edge, { passive: true });
		requestAnimationFrame(edge);
	}

	/** The notes not placed yet: on the board above the scenes, or pinned in a bar across the top or bottom
	 * of the weave. Closed, it shows only its name. */
	private basket(parent: HTMLElement): void {
		const { state } = this;
		const min = !!this.host.flags[BASKET_MIN];
		const bk = el("section", "basket" + (min ? " is-min" : ""), parent);
		bk.dataset.key = "basket";
		const bh = el("button", "zone-head basket-head", bk);
		bh.dataset.act = "basket-toggle";
		bh.setAttribute("aria-expanded", String(!min));
		bh.title = min ? "Open the basket" : "Close the basket";
		el("span", "chev", bh, "▼");
		el("span", "zone-label", bh, "Basket · not placed yet");
		const items = state.basket.filter((x) => this.shown(x));
		el("span", "count", bh, String(items.length));
		if (!min) this.fadeEdges(this.tray(bk, items, state.scenes.length ? "Everything is placed." : "Add a scene below, then drag notes into it.", "basket"));
	}

	private render(animate: boolean): void {
		const { state, board, drag } = this;
		const ui = this.host.ui;
		const before = animate && !this.reduced ? this.rects() : null;
		const hide = this.sidesHidden;
		const lanes = hide ? [] : state.lanes;
		const cols = [...lanes.filter((l) => l.side === "L"), { id: "thread", name: state.thread, side: "M" }, ...lanes.filter((l) => l.side === "R")];
		const mid = cols.findIndex((c) => c.side === "M");
		board.className = K("board " + ui.density);
		board.style.setProperty("--cols", cols.map((c) => (c.side === "M" ? "minmax(118px, 1.4fr)" : "minmax(84px, 1fr)")).join(" "));
		this.midCol = mid;
		this.trayScroll.clear();
		this.trayBack = [];
		for (const t of this.root.querySelectorAll<HTMLElement>(Q(".tray")))
			if (t.dataset.tray && (t.scrollLeft || t.scrollTop)) this.trayScroll.set(t.dataset.tray, [t.scrollLeft, t.scrollTop]);
		// Where the page is scrolled to. The board is emptied and built again below; if anything makes the
		// browser lay the page out while it is half built, the view is thrown to the top, so it is put back after.
		const scrollAt = this.scroller.scrollTop;
		board.replaceChildren();

		const total = state.basket.length + state.scenes.reduce((n, sc) => n + sc.loose.length + sc.beats.length, 0);
		if (!total && !state.scenes.length) el("p", "empty", board, "This note doesn't link to any notes yet. Add [[links]] to it and they will show up here, ready to arrange.");

		const pin = ui.basketPin || "off";
		this.shelf.replaceChildren();
		if (pin === "off") {
			this.shelf.remove();
			this.basket(board);
		} else {
			this.shelf.className = K("shelf " + pin);
			if (pin === "top" ? this.shelf.nextSibling !== this.wrap : this.wrap.nextSibling !== this.shelf)
				this.root.insertBefore(this.shelf, pin === "top" ? this.wrap : this.wrap.nextSibling);
			this.basket(this.shelf);
		}

		const stretchy: HTMLElement[] = [];
		state.scenes.forEach((sc, si) => {
			const collapsed = !!sc.collapsed;
			const s = el("section", "scene" + (collapsed ? " is-collapsed" : ""), board);
			s.dataset.si = String(si);
			s.dataset.key = sc.id;
			if (this.sdrag) s.classList.add(K("is-collapsed"), ...(this.sdrag.id === sc.id ? [K("is-slot")] : []));
			const h = el("div", "zone-head", s);
			const grip = el("button", "scene-grip", h);
			grip.setAttribute("aria-label", "Move scene " + sc.name + " (drag, or use the arrow keys)");
			grip.title = "Drag to move this scene";
			const chev = el("button", "chev", h, "▼");
			chev.dataset.act = "collapse";
			chev.setAttribute("aria-label", collapsed ? "Expand scene" : "Collapse scene");
			const name = el("input", "scene-name", h);
			name.type = "text";
			name.value = sc.name;
			name.setAttribute("aria-label", "Scene name");
			const beats = sc.beats.filter((b) => this.shown(b.item));
			const notes = beats.reduce((n, b) => n + 1 + this.sideItems(state, b).filter((x) => this.shown(x)).length, sc.loose.filter((x) => this.shown(x)).length);
			const hid = this.showHidden ? 0 : sc.beats.reduce((n, b) => n + (b.item.hidden ? 1 : 0) + this.sideItems(state, b).filter((x) => x.hidden).length, sc.loose.filter((x) => x.hidden).length);
			el("span", "count", h, beats.length + " beats · " + notes + " notes" + (hid ? " · " + hid + " hidden" : ""));
			const zap = el("button", "zap", h, "×");
			zap.dataset.act = "remove-scene";
			zap.setAttribute("aria-label", "Remove scene " + sc.name);
			if (collapsed || this.sdrag) return;
			if (ui.loosePos === "top") this.looseStrip(s, sc, si);
			const loom = el("div", "loom", s);
			const lanes = el("div", "lanes", loom);
			cols.forEach((c) => {
				const i = el("input", "lane-name", lanes);
				i.type = "text";
				i.value = c.name;
				i.dataset.lane = c.id;
				i.setAttribute("aria-label", "Lane name");
			});
			const rows = el("div", "rows", loom);
			if (!beats.length) el("span", "rows-empty", rows, "Drop a note here to start the thread");
			beats.forEach((b, bi) => {
				const r = el("div", "row" + (drag && drag.id === b.item.id ? " is-drag" : "") + (b.item.hidden ? " is-hidden" : ""), rows);
				const side = (id: string) => (b.sides[id] ?? []).filter((x) => this.shown(x));
				const has = cols.map((c) => c.side !== "M" && side(c.id).length > 0);
				if (has.some(Boolean)) stretchy.push(r);
				cols.forEach((c, ci) => {
					if (c.side === "M") {
						const m = el("div", "cell mid", r);
						m.dataset.lane = "thread";
						const card = m.appendChild(this.card(b.item, bi + 1));
						// with the side lanes hidden, a small mark on the edge says notes wait on that side
						if (hide)
							for (const s of ["L", "R"] as const) {
								const n = state.lanes.filter((l) => l.side === s).reduce((k, l) => k + side(l.id).length, 0);
								if (n) el("span", "hid " + s, card).title = n + (n === 1 ? " hidden note" : " hidden notes");
							}
						return;
					}
					// an empty lane between a note and the thread carries the stitch across
					const outer = ci < mid ? has.slice(0, ci).some(Boolean) : has.slice(ci + 1).some(Boolean);
					const cell = el("div", "cell side " + c.side + (has[ci] ? " has" : outer ? " bridge" : ""), r);
					cell.dataset.lane = c.id;
					side(c.id).forEach((it) => cell.appendChild(this.card(it)));
				});
			});
			if (ui.loosePos === "bottom") this.looseStrip(s, sc, si);
		});
		el("button", "add-scene", board, "+ Add scene").dataset.act = "add-scene";
		this.fillStretched(stretchy);
		for (const t of this.trayBack) {
			const at = this.trayScroll.get(t.dataset.tray || "");
			if (at) [t.scrollLeft, t.scrollTop] = at;
		}
		if (this.scroller.scrollTop !== scrollAt) this.scroller.scrollTop = scrollAt;
		this.centre();

		if (before) this.flip(before);
		this.undoBtn.disabled = !this.undo.length;
		this.syncHiddenOpt();
		this.syncSorted();
	}

	/** "Sorted 34/52" beside the weave's name: how many of its notes have a place on a thread or in a lane.
	 * Notes still in the basket or a loose strip are not sorted yet; a hidden note is done with, so it counts as sorted. */
	private syncSorted(): void {
		let all = 0, done = 0;
		const tally = (items: WItem[], placed: boolean) => {
			for (const it of items) {
				all++;
				if (placed || it.hidden) done++;
			}
		};
		tally(this.state.basket, false);
		for (const sc of this.state.scenes) {
			tally(sc.loose, false);
			for (const b of sc.beats) {
				tally([b.item], true);
				for (const side of Object.values(b.sides)) tally(side, true);
			}
		}
		const s = this.sortedEl;
		s.hidden = !all;
		s.textContent = `Sorted ${done}/${all}`;
		s.classList.toggle(K("all"), all > 0 && done === all);
		s.title = `${done} of ${all} notes are on a thread or in a lane. Notes in the basket or a loose strip are not sorted yet; hidden notes count as sorted.`;
	}

	/** "Keep the thread centred": with more lanes on one side, the thread sits off to the other. The board moves
	 * sideways, as far as its free margin allows, until the thread is in the middle of the window. Nothing gets
	 * narrower, and on a full-width board (a phone) nothing moves. */
	private centre(): void {
		const { board, scroller } = this;
		if (!this.host.ui.centerThread) return void (board.style.left = "");
		this.centreRo ??= new ResizeObserver(() => this.centre());
		this.centreRo.observe(scroller);
		const midEl = board.querySelector(Q(".lanes"))?.children[this.midCol] as HTMLElement | undefined;
		if (!midEl) return; // every scene folded: keep the place it had
		const cur = parseFloat(board.style.left) || 0;
		const s = scroller.getBoundingClientRect(), m = midEl.getBoundingClientRect(), cs = getComputedStyle(scroller);
		const inner = scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		const room = Math.max(0, (inner - board.offsetWidth) / 2);
		const want = s.left + scroller.clientLeft + scroller.clientWidth / 2 - (m.left + m.width / 2 - cur);
		const to = Math.round(Math.max(-room, Math.min(room, want)));
		if (to !== cur) board.style.left = to ? to + "px" : "";
	}

	/** In skins where a note stretches to the height of its row (Snap), a thread note beside taller side
	 * notes, or a side note beside a taller thread note, shows as many lines of its text as the extra
	 * height holds, instead of three lines and a blank. Only rows with side notes are watched, and a
	 * ResizeObserver reads card sizes after layout, so nothing is measured while the board is being built. */
	private fillStretched(rows: HTMLElement[]): void {
		this.fill?.disconnect();
		if ((this.root.dataset.skin !== "snap" && this.root.dataset.form !== "snap") || this.host.ui.density !== "peek" || !rows.length) return;
		this.fill ??= new ResizeObserver((entries) => {
			let lh = 0;
			for (const e of entries) {
				const c = e.target as HTMLElement, b = c.querySelector<HTMLElement>(Q(".b"));
				if (!b || !c.isConnected || c.classList.contains(K("is-open"))) continue;
				if (!c.classList.contains(K("fills"))) {
					// all of it already shows: nothing more to give
					if (b.scrollHeight <= b.clientHeight + 1) continue;
					c.classList.add(K("fills"));
				}
				lh ||= parseFloat(getComputedStyle(b).lineHeight) || 17.75;
				// the room under the title, down to the card's bottom padding
				const room = e.contentRect.height + e.contentRect.top - b.offsetTop;
				const n = String(Math.max(3, Math.floor((room + 1) / lh)));
				if (b.style.getPropertyValue("--yw-lines") !== n) b.style.setProperty("--yw-lines", n);
			}
		});
		for (const r of rows) {
			for (const cell of Array.from(r.children)) {
				const card = cell.classList.contains(K("mid")) ? cell.firstElementChild : cell.lastElementChild;
				if (card) this.fill.observe(card);
			}
		}
	}

	private keyed(): HTMLElement[] {
		const sel = Q(".card[data-id], [data-key]");
		return [...Array.from(this.board.querySelectorAll<HTMLElement>(sel)), ...Array.from(this.shelf.querySelectorAll<HTMLElement>(sel))];
	}
	private rects(): Map<string, DOMRect> {
		const m = new Map<string, DOMRect>();
		this.keyed().forEach((e) => m.set(e.dataset.id || e.dataset.key || "", e.getBoundingClientRect()));
		return m;
	}
	/** Slide everything that moved from where it was to where it is now. All the places are read first and
	 * the slides set after, so the page is laid out once however many notes there are. */
	private flip(before: Map<string, DOMRect>, ms = 190): void {
		const els = this.keyed();
		const view = this.root.getBoundingClientRect();
		const delta = new Map<HTMLElement, [number, number]>();
		for (const e of els) {
			const a = before.get(e.dataset.id || e.dataset.key || "");
			if (!a) continue;
			const b = e.getBoundingClientRect();
			// nothing to see: it starts and ends outside the weave
			if ((a.bottom < view.top - 80 || a.top > view.bottom + 80) && (b.bottom < view.top - 80 || b.top > view.bottom + 80)) continue;
			delta.set(e, [a.left - b.left, a.top - b.top]);
		}
		const moved: HTMLElement[] = [];
		delta.forEach(([dx, dy], e) => {
			// a note inside a scene or basket that slides is carried along by it
			const zone = e.dataset.key ? null : e.closest<HTMLElement>("[data-key]");
			const z = zone ? delta.get(zone) : null;
			if (z) { dx -= z[0]; dy -= z[1]; }
			if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
			e.style.transition = "none";
			e.style.transform = `translate(${dx}px,${dy}px)`;
			moved.push(e);
		});
		if (!moved.length) return;
		this.board.getBoundingClientRect(); // commit the start positions
		requestAnimationFrame(() =>
			moved.forEach((e) => {
				e.style.transition = `transform ${ms}ms cubic-bezier(.2,.9,.25,1)`;
				e.style.transform = "";
			}),
		);
		// Don't leave the slide switched on: a note picked up with it would fly in from the corner of the view.
		window.setTimeout(() => moved.forEach((e) => e.style.transform || (e.style.transition = "")), ms + 70);
	}

	// ---------- moves ----------

	private payloadIds(s: WeaveModel, id: string): string[] {
		for (const sc of s.scenes) for (const b of sc.beats) if (b.item.id === id) return [id, ...this.sideItems(s, b).map((i) => i.id)];
		return [id];
	}
	private take(s: WeaveModel, id: string): WBeat | null {
		const pull = (arr: WItem[]) => {
			const i = arr.findIndex((x) => x.id === id);
			return i < 0 ? null : arr.splice(i, 1)[0];
		};
		let it = pull(s.basket);
		if (it) return { item: it, sides: {} };
		for (const sc of s.scenes) {
			if ((it = pull(sc.loose))) return { item: it, sides: {} };
			for (let i = 0; i < sc.beats.length; i++) {
				const b = sc.beats[i];
				if (b.item.id === id) return sc.beats.splice(i, 1)[0];
				for (const k of Object.keys(b.sides)) if ((it = pull(b.sides[k]))) return { item: it, sides: {} };
			}
		}
		return null;
	}
	private applyMove(base: WeaveModel, id: string, t: Target): WeaveModel {
		const s = clone(base);
		const p = this.take(s, id);
		if (!p) return s;
		const flat = [p.item, ...this.sideItems(s, p)];
		// the target counts only the notes on the board; hidden ones in between keep their places
		const v = (x: WItem) => this.shown(x), vb = (b: WBeat) => this.shown(b.item);
		if (t.type === "basket") s.basket.splice(at(s.basket, t.index, v), 0, ...flat);
		else if (t.type === "loose") s.scenes[t.scene].loose.splice(at(s.scenes[t.scene].loose, t.index, v), 0, ...flat);
		else if (t.type === "chain") s.scenes[t.scene].beats.splice(at(s.scenes[t.scene].beats, t.index, vb), 0, p);
		else {
			const sc = s.scenes[t.scene];
			const b = sc.beats[at(sc.beats, t.beat, vb)];
			if (b) {
				const arr = (b.sides[t.lane] = b.sides[t.lane] ?? []);
				arr.splice(at(arr, t.index, v), 0, ...flat);
			} else sc.beats.push(p);
		}
		return s;
	}

	// ---------- hit testing: where would this note snap? ----------

	private flowIndex(trayEl: Element, x: number, y: number): number {
		let i = 0;
		trayEl.querySelectorAll(Q(".card:not(.is-carried)")).forEach((c) => {
			const r = c.getBoundingClientRect();
			if (y > r.bottom || (y >= r.top && x > r.left + r.width / 2)) i++;
		});
		return i;
	}
	private hit(x: number, y: number): Target {
		const drag = this.drag as Drag;
		const FREE = Q(".card:not(.is-carried)");
		const pinned = this.shelf.isConnected;
		const bk = (pinned ? this.shelf : this.board).querySelector(Q(".basket")) as HTMLElement;
		const br = (pinned ? this.shelf : bk).getBoundingClientRect();
		if (this.shelf.classList.contains(K("bottom")) && pinned ? y > br.top - 4 : y < br.bottom + 4) {
			const tr = bk.querySelector(Q(".tray"));
			return { type: "basket", index: tr ? this.flowIndex(tr, x, y) : drag.base.basket.filter((i) => !drag.ids.has(i.id)).length };
		}
		let best: HTMLElement | null = null, bd = Infinity;
		this.board.querySelectorAll<HTMLElement>(Q(".scene")).forEach((s) => {
			const r = s.getBoundingClientRect();
			const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
			if (d < bd) { bd = d; best = s; }
		});
		if (!best) return { type: "basket", index: 0 };
		const sceneEl = best as HTMLElement;
		const si = Number(sceneEl.dataset.si), base = drag.base.scenes[si];
		const rowsEl = sceneEl.querySelector(Q(".rows"));
		if (!rowsEl) return { type: "chain", scene: si, index: base.beats.filter((b) => b.item.id !== drag.id).length };
		const loose = sceneEl.querySelector(Q(".loose")) as HTMLElement;
		const lr = loose.getBoundingClientRect();
		if (y >= lr.top - 4 && y <= lr.bottom + 4) {
			const tr = loose.querySelector(Q(".tray"));
			return { type: "loose", scene: si, index: tr ? this.flowIndex(tr, x, y) : base.loose.filter((i) => !drag.ids.has(i.id)).length };
		}
		const rows = Array.from(rowsEl.querySelectorAll<HTMLElement>(Q(".row:not(.is-drag)")));
		if (!rows.length) return { type: "chain", scene: si, index: 0 };
		// which lane is the pointer over?
		let lane = "thread", ld = Infinity;
		for (const c of Array.from(rows[0].children) as HTMLElement[]) {
			const r = c.getBoundingClientRect();
			const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
			if (d < ld) { ld = d; lane = c.dataset.lane || "thread"; }
		}
		if (lane === "thread") {
			let i = 0;
			rows.forEach((r) => { const b = r.getBoundingClientRect(); if (y > b.top + b.height / 2) i++; });
			return { type: "chain", scene: si, index: i };
		}
		let bi = 0, d0 = Infinity;
		rows.forEach((r, i) => {
			const b = r.getBoundingClientRect();
			const d = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
			if (d < d0) { d0 = d; bi = i; }
		});
		let i = 0;
		rows[bi].querySelector(`[data-lane="${lane}"]`)?.querySelectorAll(FREE).forEach((c) => { const b = c.getBoundingClientRect(); if (y > b.top + b.height / 2) i++; });
		return { type: "side", scene: si, beat: bi, lane, index: i };
	}

	// ---------- dragging ----------
	// The picked-up card itself becomes the floating one and stays in the page for the whole drag,
	// so the finger that pressed it keeps sending its moves to us.

	private startDrag(p: Press): void {
		const g = p.card;
		if (!g.isConnected || this.drag) return;
		this.unlight();
		const r = g.getBoundingClientRect(), cs = getComputedStyle(g);
		const ids = this.payloadIds(this.state, p.id);
		for (const k of ["backgroundColor", "backgroundImage", "borderColor", "padding", "color"] as const) g.style[k] = cs[k];
		g.style.width = r.width + "px";
		g.style.transition = "none"; // it may still carry the slide from a re-layout (see flip)
		g.classList.remove(K("is-pressing"), K("is-open"));
		g.classList.add(K("ghost"));
		if (ids.length > 1) el("span", "more", g, "+" + (ids.length - 1));
		this.root.appendChild(g);
		if (!p.touch && p.pid !== undefined) try { g.setPointerCapture(p.pid); } catch { /* pointer already gone */ }
		this.drag = { id: p.id, ids: new Set(ids), base: clone(this.state), key: null, t: null, ghost: g, ox: p.x - r.left, oy: p.y - r.top, x: p.x, y: p.y, sx: p.x, sy: p.y, armed: false, cool: 0, moved: false, seam: null, home: true, dirty: true, baseKey: "" };
		this.root.classList.add(K("is-dragging"));
		if (this.host.ui.carry === "seam") {
			this.drag.baseKey = JSON.stringify(this.state);
			this.drag.seam = el("div", "seam", this.root);
			this.root.classList.add(K("is-seam"));
		}
		if (p.touch && navigator.vibrate) navigator.vibrate(10);
		this.placeGhost();
		this.render(false);
		this.autoScroll();
	}
	/** The ghost is positioned inside the weave's own box: Obsidian's panes clip and offset "fixed" children. */
	private placeGhost(): void {
		const d = this.drag as Drag, o = this.root.getBoundingClientRect();
		d.ghost.style.transform = `translate(${d.x - d.ox - o.left}px,${d.y - d.oy - o.top}px) scale(1.03)`;
	}
	private moveTo(x: number, y: number): void {
		const d = this.drag as Drag;
		d.x = x;
		d.y = y;
		this.placeGhost();
		// with a seam, the landing place is worked out once per frame (in autoScroll's loop), not per event
		if (d.seam) d.dirty = true;
		else this.retarget();
	}
	private retarget(): void {
		const d = this.drag;
		if (d?.seam) return this.reseam();
		if (!d || performance.now() < d.cool) return;
		const t = this.hit(d.x, d.y);
		const key = JSON.stringify(t);
		if (key === d.key) return;
		d.key = key;
		d.t = t;
		d.moved = true;
		d.cool = performance.now() + 140;
		this.state = this.applyMove(d.base, d.id, t);
		this.render(true);
	}
	// ---------- seam carry ----------
	// Nothing on the board moves while a note is in the air. The place it came from stays open as a hollow, and
	// a line of light glides to wherever it would land; the notes rearrange once, when it is let go.

	private reseam(): void {
		const d = this.drag as Drag;
		d.dirty = false;
		const t = this.hit(d.x, d.y);
		const key = JSON.stringify(t);
		if (key !== d.key) {
			d.key = key;
			d.t = t;
			d.moved = true;
			d.home = JSON.stringify(this.applyMove(d.base, d.id, t)) === d.baseKey;
			this.root.classList.toggle(K("is-home"), d.home);
			this.root.querySelectorAll(Q(".loose.is-target")).forEach((x) => x.classList.remove(K("is-target")));
		}
		this.placeSeam();
	}
	/** Where the line of light goes for a landing place: across a seam of the thread or a side lane, upright
	 * between two loose notes, or as a soft outline around an empty place. Null when the place is not on the page. */
	private seamBox(t: Target): { x: number; y: number; w: number; h: number; kind: "h" | "v" | "box"; edge?: "start" | "end"; ra?: string[] } | null {
		const d = this.drag as Drag;
		const FREE = Q(".card:not(.is-carried)");
		const box = (e: Element | null | undefined) => {
			if (!e) return null;
			const r = e.getBoundingClientRect();
			return { x: r.left, y: r.top, w: r.width, h: r.height, kind: "box" as const };
		};
		// the outer edge of a note, with its corners, so the line can follow them
		const edge = (e: HTMLElement, at: "start" | "end") => {
			const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
			const ra = at === "start" ? [cs.borderTopLeftRadius, cs.borderTopRightRadius] : [cs.borderBottomLeftRadius, cs.borderBottomRightRadius];
			return { x: r.left, y: at === "start" ? r.top : r.bottom - 3, w: r.width, h: 3, kind: "h" as const, edge: at, ra };
		};
		if (t.type === "basket" || t.type === "loose") {
			const zone = t.type === "basket"
				? (this.shelf.isConnected ? this.shelf : this.board).querySelector(Q(".basket"))
				: this.board.querySelector(`${Q(".scene")}[data-si="${t.scene}"] ${Q(".loose")}`);
			const tr = zone?.querySelector(Q(".tray"));
			if (!tr) return box(zone?.querySelector(Q(".basket-head, .loose-head")) ?? zone);
			const cards = Array.from(tr.querySelectorAll(FREE)).map((c) => c.getBoundingClientRect());
			if (!cards.length) return box(tr);
			const gap = 8, tb = tr.getBoundingClientRect();
			const i = Math.min(t.index, cards.length);
			let c = cards[Math.min(i, cards.length - 1)], after = i >= cards.length;
			// the first note of a line: when the pointer is still on the line above, the place is at that line's end
			if (!after && i > 0 && cards[i - 1].top < c.top - 4 && d.y < c.top) { c = cards[i - 1]; after = true; }
			const x = Math.max(tb.left + 1, Math.min(tb.right - 4, after ? c.right + gap / 2 - 1.5 : c.left - gap / 2 - 1.5));
			return { x, y: c.top + 3, w: 3, h: c.height - 6, kind: "v" };
		}
		const scene = this.board.querySelector(`${Q(".scene")}[data-si="${t.scene}"]`);
		const rowsEl = scene?.querySelector(Q(".rows"));
		if (!rowsEl) return box(scene?.querySelector(Q(".zone-head")));
		const rows = Array.from(rowsEl.querySelectorAll<HTMLElement>(Q(".row:not(.is-drag)")));
		if (!rows.length) return box(rowsEl);
		if (t.type === "side" && rows[t.beat]) {
			const cell = rows[t.beat].querySelector(`[data-lane="${CSS.escape(t.lane)}"]`);
			if (!cell) return null;
			const cards = Array.from(cell.querySelectorAll(FREE)).map((c) => c.getBoundingClientRect());
			if (!cards.length) return box(cell);
			const r = cell.getBoundingClientRect();
			const els = Array.from(cell.querySelectorAll<HTMLElement>(FREE));
			// a lane's first or last place is an outer edge unless the row beyond carries a note in the same lane
			const filled = (row?: HTMLElement) => !!row?.querySelector(`[data-lane="${CSS.escape(t.lane)}"] ${FREE}`);
			if (t.index <= 0 && !filled(rows[t.beat - 1])) return edge(els[0], "start");
			if (t.index >= cards.length && !filled(rows[t.beat + 1])) return edge(els[els.length - 1], "end");
			return { x: r.left, y: (t.index < cards.length ? cards[t.index].top : cards[cards.length - 1].bottom) - 1.5, w: r.width, h: 3, kind: "h" };
		}
		const i = t.type === "chain" ? Math.min(t.index, rows.length) : rows.length;
		const cell = rows[Math.min(i, rows.length - 1)].querySelector(Q(".cell.mid")) as HTMLElement;
		const m = cell.getBoundingClientRect();
		// before the first note and after the last there is no seam between two notes: the line runs along the note's own edge
		const own = Array.from(cell.querySelectorAll<HTMLElement>(FREE));
		if (i <= 0 && own.length) return edge(own[0], "start");
		if (i >= rows.length && own.length) return edge(own[own.length - 1], "end");
		return { x: m.left, y: (i < rows.length ? m.top : m.bottom) - 1.5, w: m.width, h: 3, kind: "h" };
	}
	private placeSeam(): void {
		const d = this.drag as Drag, s = d.seam as HTMLElement;
		let b = d.t && !d.home ? this.seamBox(d.t) : null;
		if (b && d.t?.type !== "basket") {
			// not over the edge of what can be seen
			const v = this.scroller.getBoundingClientRect();
			if (b.y + b.h < v.top + 2 || b.y > v.bottom - 2) b = null;
		}
		if (d.t?.type === "loose" && !d.home) this.board.querySelector(`${Q(".scene")}[data-si="${d.t.scene}"] ${Q(".loose")}`)?.classList.add(K("is-target"));
		if (!b) return void s.classList.remove(K("on"));
		const o = this.root.getBoundingClientRect();
		const was = s.classList.contains(K("on")) && s.dataset.kind === b.kind;
		// it glides from one place to the next, but appears where it is needed rather than flying in
		s.style.transition = was && !this.reduced ? "" : "none";
		s.dataset.kind = b.kind;
		s.dataset.edge = b.edge ?? "";
		s.style.setProperty("--ea", b.ra?.[0] ?? "0px");
		s.style.setProperty("--eb", b.ra?.[1] ?? "0px");
		s.style.width = b.w + "px";
		s.style.height = b.h + "px";
		s.style.transform = `translate(${b.x - o.left}px,${b.y - o.top}px)`;
		s.classList.add(K("on"));
	}

	private autoScroll(): void {
		const d = this.drag ?? this.sdrag;
		if (!d) return;
		this.raf = requestAnimationFrame(() => this.autoScroll());
		if (this.drag?.seam && this.drag.dirty) this.reseam();
		// a note picked up near the edge shouldn't start the page moving until it has travelled a bit
		if (!d.armed) return void (d.armed = Math.hypot(d.x - d.sx, d.y - d.sy) > 28);
		const r = this.scroller.getBoundingClientRect(), edge = 56;
		// over a pinned basket the page holds still
		if (this.shelf.isConnected) {
			const sr = this.shelf.getBoundingClientRect();
			if (d.y >= sr.top && d.y <= sr.bottom) return;
		}
		let v = 0;
		// gentle at the rim of the edge zone, quick only deep inside it
		const ramp = (k: number) => Math.min(1, k) ** 2 * 18 + 1;
		if (d.y < r.top + edge) v = -ramp((r.top + edge - d.y) / edge);
		else if (d.y > r.bottom - edge) v = ramp((d.y - (r.bottom - edge)) / edge);
		if (v) {
			this.scroller.scrollTop += v;
			if (this.drag) this.retarget();
			else this.retargetScene();
		}
	}
	private endDrag(cancel: boolean): void {
		const d = this.drag;
		if (!d) return;
		cancelAnimationFrame(this.raf);
		const seam = !!d.seam;
		if (seam) {
			d.seam?.remove();
			this.root.classList.remove(K("is-seam"), K("is-home"));
			if (!cancel && d.t && !d.home) this.state = this.applyMove(d.base, d.id, d.t);
		}
		const did = !cancel && d.moved && JSON.stringify(this.state) !== JSON.stringify(d.base);
		if (cancel) this.state = d.base;
		else if (did) {
			this.undo.push(d.base);
			if (this.undo.length > 50) this.undo.shift();
		}
		this.drag = null;
		this.root.classList.remove(K("is-dragging"));
		const sel = Q(".card") + `[data-id="${d.id}"]`;
		const find = () => this.board.querySelector<HTMLElement>(sel) ?? this.shelf.querySelector<HTMLElement>(sel);
		let dest: HTMLElement | null, r: DOMRect | null = null;
		if (seam && !this.reduced) {
			// the one rearrangement of the whole carry: the notes part for the one coming in, and the place it left closes
			const before = this.rects();
			before.delete(d.id);
			this.render(false);
			dest = find();
			r = dest?.getBoundingClientRect() ?? null; // its true place, read before the slides are set
			this.flip(before, 240);
		} else {
			this.render(cancel);
			dest = find();
		}
		if (did) this.host.save(this.state);
		if (!dest || this.reduced) return void d.ghost.remove();
		r ??= dest.getBoundingClientRect();
		const o = this.root.getBoundingClientRect();
		dest.style.visibility = "hidden";
		d.ghost.style.transition = "transform 170ms cubic-bezier(.2,.9,.25,1), width 170ms";
		d.ghost.style.width = r.width + "px";
		d.ghost.style.transform = `translate(${r.left - o.left}px,${r.top - o.top}px)`;
		window.setTimeout(() => {
			d.ghost.remove();
			dest.style.visibility = "";
		}, 180);
	}

	private clearPress(): void {
		if (!this.press) return;
		clearTimeout(this.press.timer);
		this.press.card.classList.remove(K("is-pressing"));
		this.press = null;
	}
	/** Open or close a note where it stands: only its own class changes, and the notes around it slide to
	 * their new places. (Building the whole board again for this is what could make the view jump.) */
	private toggleOpen(id: string): void {
		const open = !this.openSet.has(id);
		if (open) this.openSet.add(id);
		else this.openSet.delete(id);
		const c = this.cardEl(id);
		if (!c) return this.render(true);
		const before = this.reduced ? null : this.rects();
		c.classList.toggle(K("is-open"), open);
		if (!open && this.scroller.contains(c)) {
			// closed from somewhere down a long note: bring its top back into view rather than leave the reader lost
			const top = c.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
			if (top < 8) this.scroller.scrollTop += top - 12;
		}
		if (before) this.flip(before);
	}
	private pressable(e: Event): HTMLElement | null {
		const t = e.target as HTMLElement;
		const c = t.closest<HTMLElement>(Q(".card"));
		return c && !t.closest("button, input") ? c : null;
	}

	// Mouse and pen.
	private onPointerDown(e: PointerEvent): void {
		if (e.pointerType === "touch" || e.button !== 0 || this.drag || this.sdrag) return;
		const g = (e.target as HTMLElement).closest<HTMLElement>(Q(".scene-grip"));
		if (g) {
			const id = g.closest<HTMLElement>(Q(".scene"))?.dataset.key;
			if (id) this.spress = { id, x: e.clientX, y: e.clientY, grip: g };
			e.preventDefault(); // no text selection while dragging
			return;
		}
		const c = this.pressable(e);
		if (c) this.press = { id: c.dataset.id || "", pid: e.pointerId, x: e.clientX, y: e.clientY, touch: false, card: c, timer: 0 };
	}
	private onPointerMove(e: PointerEvent): void {
		if (e.pointerType === "touch") return;
		if (this.sdrag) return this.moveScene(e.clientX, e.clientY);
		if (this.spress) {
			const p = this.spress;
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) {
				this.spress = null;
				e.preventDefault();
				this.startSceneDrag(p.id, p.grip, p.x, p.y, false);
				this.moveScene(e.clientX, e.clientY);
			}
			return;
		}
		if (this.drag) this.moveTo(e.clientX, e.clientY);
		else if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 5) {
			const p = this.press;
			this.clearPress();
			this.startDrag(p);
		}
	}
	private onPointerUp(e: PointerEvent): void {
		if (e.pointerType === "touch") return;
		if (this.sdrag) return this.endSceneDrag(false);
		if (this.spress) return void (this.spress = null);
		if (this.drag) return this.endDrag(false);
		if (!this.press) return;
		const id = this.press.id;
		this.clearPress();
		this.toggleOpen(id);
	}

	// Fingers. The listeners sit on the pressed card itself: a touch keeps reporting to the element
	// it started on wherever that element goes, so the drag can't lose the finger mid-way.
	private onTouchStart(e: TouchEvent): void {
		if (this.drag || this.press || this.sdrag || e.touches.length > 1) return;
		const g = (e.target as HTMLElement).closest<HTMLElement>(Q(".scene-grip"));
		if (g) return this.onGripTouch(e, g);
		const c = this.pressable(e);
		if (!c) return;
		const t0 = e.changedTouches[0];
		const p: Press = { id: c.dataset.id || "", x: t0.clientX, y: t0.clientY, touch: true, card: c, timer: 0 };
		const mine = (ev: TouchEvent) => Array.from(ev.changedTouches).find((t) => t.identifier === t0.identifier);
		const move = (ev: TouchEvent) => {
			const t = mine(ev);
			if (!t) return;
			if (this.drag) {
				if (ev.cancelable) ev.preventDefault();
				this.moveTo(t.clientX, t.clientY);
			} else if (this.press === p && Math.hypot(t.clientX - p.x, t.clientY - p.y) > 8) this.clearPress(); // it's a scroll
		};
		const end = (ev: TouchEvent) => {
			if (!mine(ev)) return;
			c.removeEventListener("touchmove", move);
			c.removeEventListener("touchend", end);
			c.removeEventListener("touchcancel", end);
			if (this.drag) {
				if (ev.cancelable) ev.preventDefault();
				this.endDrag(false);
			} else if (this.press === p) {
				this.clearPress();
				if (ev.type === "touchend") {
					if (ev.cancelable) ev.preventDefault();
					this.toggleOpen(p.id);
				}
			}
		};
		c.addEventListener("touchmove", move, { passive: false });
		c.addEventListener("touchend", end);
		c.addEventListener("touchcancel", end);
		if ((e.target as HTMLElement).closest(Q(".grip"))) return void this.startDrag(p);
		this.press = p;
		c.classList.add(K("is-pressing"));
		p.timer = window.setTimeout(() => {
			if (this.press !== p) return;
			this.clearPress();
			this.startDrag(p);
		}, 230);
	}

	// ---------- moving scenes ----------
	// A scene is carried by the grip in its header. While it is in the air every scene folds to its
	// header, so a whole weave fits on screen and the order is easy to see; they open again on drop.

	/** A finger on a scene's grip: the scene lifts as soon as the finger moves (the grip never scrolls). */
	private onGripTouch(e: TouchEvent, g: HTMLElement): void {
		const id = g.closest<HTMLElement>(Q(".scene"))?.dataset.key;
		if (!id) return;
		const t0 = e.changedTouches[0];
		const mine = (ev: TouchEvent) => Array.from(ev.changedTouches).find((t) => t.identifier === t0.identifier);
		const move = (ev: TouchEvent) => {
			const t = mine(ev);
			if (!t) return;
			if (ev.cancelable) ev.preventDefault();
			if (this.sdrag) this.moveScene(t.clientX, t.clientY);
			else if (Math.hypot(t.clientX - t0.clientX, t.clientY - t0.clientY) > 4 && !this.drag) {
				this.startSceneDrag(id, g, t0.clientX, t0.clientY, true);
				this.moveScene(t.clientX, t.clientY);
			}
		};
		const end = (ev: TouchEvent) => {
			if (!mine(ev)) return;
			g.removeEventListener("touchmove", move);
			g.removeEventListener("touchend", end);
			g.removeEventListener("touchcancel", end);
			if (this.sdrag) {
				if (ev.cancelable) ev.preventDefault();
				this.endSceneDrag(false);
			}
		};
		g.addEventListener("touchmove", move, { passive: false });
		g.addEventListener("touchend", end);
		g.addEventListener("touchcancel", end);
	}

	private sceneEl(id: string): HTMLElement | null {
		return this.board.querySelector<HTMLElement>(Q(".scene") + `[data-key="${id}"]`);
	}

	private startSceneDrag(id: string, grip: HTMLElement, x: number, y: number, touch: boolean): void {
		const head = grip.closest<HTMLElement>(Q(".zone-head"));
		const sec = grip.closest<HTMLElement>(Q(".scene"));
		const si = this.state.scenes.findIndex((s) => s.id === id);
		if (!head || !sec || si < 0 || this.sdrag || this.drag) return;
		(document.activeElement as HTMLElement | null)?.blur?.();
		const r = head.getBoundingClientRect();
		// The header itself becomes the floating piece, so the finger on its grip keeps reporting to us.
		head.style.width = r.width + "px";
		head.style.backgroundColor = getComputedStyle(sec).backgroundColor;
		head.classList.add(K("ghost"), K("scene-ghost"));
		this.root.appendChild(head);
		this.sdrag = { id, base: clone(this.state), ghost: head, left: r.left, oy: y - r.top, x, y, sx: x, sy: y, armed: false, key: si, cool: 0, touch };
		this.root.classList.add(K("is-dragging"), K("is-scene-drag"));
		if (touch && navigator.vibrate) navigator.vibrate(10);
		this.render(false);
		// everything folded: bring the scene's slot back under the finger
		const slot = this.sceneEl(id);
		if (slot) this.scroller.scrollTop += slot.getBoundingClientRect().top - r.top;
		this.placeSceneGhost();
		this.autoScroll();
	}
	private placeSceneGhost(): void {
		const d = this.sdrag as SceneDrag, o = this.root.getBoundingClientRect();
		d.ghost.style.transform = `translate(${d.left - o.left}px,${d.y - d.oy - o.top}px)`;
	}
	private moveScene(x: number, y: number): void {
		const d = this.sdrag;
		if (!d) return;
		d.x = x;
		d.y = y;
		this.placeSceneGhost();
		this.retargetScene();
	}
	/** Scene order with the carried scene put at index i among the others. */
	private orderWith(base: WeaveModel, id: string, i: number): WeaveModel {
		const s = clone(base);
		const at = s.scenes.findIndex((x) => x.id === id);
		const [sc] = s.scenes.splice(at, 1);
		s.scenes.splice(i, 0, sc);
		return s;
	}
	private retargetScene(): void {
		const d = this.sdrag;
		if (!d || performance.now() < d.cool) return;
		let i = 0;
		this.board.querySelectorAll<HTMLElement>(Q(".scene:not(.is-slot)")).forEach((s) => {
			const r = s.getBoundingClientRect();
			if (d.y > r.top + r.height / 2) i++;
		});
		if (i === d.key) return;
		d.key = i;
		d.cool = performance.now() + 120;
		this.state = this.orderWith(d.base, d.id, i);
		this.render(true);
	}
	private endSceneDrag(cancel: boolean): void {
		const d = this.sdrag;
		if (!d) return;
		cancelAnimationFrame(this.raf);
		const order = (m: WeaveModel) => m.scenes.map((s) => s.id).join();
		const did = !cancel && order(this.state) !== order(d.base);
		if (cancel || !did) this.state = d.base;
		else {
			this.undo.push(d.base);
			if (this.undo.length > 50) this.undo.shift();
		}
		this.sdrag = null;
		this.root.classList.remove(K("is-dragging"), K("is-scene-drag"));
		const o = this.root.getBoundingClientRect();
		const top = d.y - d.oy;
		this.render(false);
		if (did) this.host.save(this.state);
		const dest = this.sceneEl(d.id)?.querySelector<HTMLElement>(Q(".zone-head"));
		if (!dest) return void d.ghost.remove();
		// scenes open again: keep the dropped one where it was let go
		this.scroller.scrollTop += dest.getBoundingClientRect().top - top;
		if (this.reduced) return void d.ghost.remove();
		const r = dest.getBoundingClientRect();
		dest.style.visibility = "hidden";
		d.ghost.style.transition = "transform 170ms cubic-bezier(.2,.9,.25,1)";
		d.ghost.style.transform = `translate(${r.left - o.left}px,${r.top - o.top}px)`;
		window.setTimeout(() => {
			d.ghost.remove();
			dest.style.visibility = "";
		}, 180);
	}
	/** Keyboard: arrow up or down on a focused grip moves its scene one place. */
	private onGripKey(e: KeyboardEvent): void {
		const g = (e.target as HTMLElement).closest?.(Q(".scene-grip"));
		if (!g || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
		const id = g.closest<HTMLElement>(Q(".scene"))?.dataset.key;
		const at = this.state.scenes.findIndex((s) => s.id === id);
		const to = at + (e.key === "ArrowUp" ? -1 : 1);
		if (!id || at < 0 || to < 0 || to >= this.state.scenes.length) return;
		e.preventDefault();
		this.commit(() => (this.state = this.orderWith(this.state, id, to)));
		this.sceneEl(id)?.querySelector<HTMLElement>(Q(".scene-grip"))?.focus();
	}

	// ---------- finding a note ----------
	// A field opens over the top bar. Titles match at once; what notes say is read in the background on
	// first use. Picking a result opens whatever hides the note (a folded scene, a closed loose strip or
	// basket, hidden side lanes), scrolls it into the middle of the view and lights it up, ready to move.

	/** Open the search field (also from Obsidian's command or Ctrl/Cmd+F). */
	openFind(): void {
		if (!this.findBox) this.buildFind();
		const box = this.findBox as HTMLElement;
		box.hidden = false;
		this.findBtn.setAttribute("aria-expanded", "true");
		this.findInput.focus();
		this.findInput.select();
		this.runFind();
		void this.loadHay();
	}

	private closeFind(refocus: boolean): void {
		if (!this.findBox || this.findBox.hidden) return;
		this.findBox.hidden = true;
		this.findBtn.setAttribute("aria-expanded", "false");
		if (refocus) this.findBtn.focus();
	}

	private buildFind(): void {
		const bar = this.root.querySelector<HTMLElement>(Q(".bar")) as HTMLElement;
		const box = (this.findBox = el("div", "find", bar));
		box.hidden = true;
		const field = el("div", "find-field", box);
		el("span", "find-icon", field).append(findIcon());
		const input = (this.findInput = el("input", "find-input", field));
		input.type = "search";
		input.placeholder = "Find a note in this weave";
		input.setAttribute("aria-label", "Find a note in this weave");
		input.setAttribute("role", "combobox");
		input.setAttribute("aria-autocomplete", "list");
		input.enterKeyHint = "go";
		this.findCount = el("span", "find-count", field);
		const x = el("button", "find-close", field, "Done");
		x.addEventListener("click", () => this.closeFind(true));
		const list = (this.findList = el("div", "find-list", box));
		list.id = "yw-find-list-" + Math.random().toString(36).slice(2, 8);
		list.setAttribute("role", "listbox");
		input.setAttribute("aria-controls", list.id);
		input.addEventListener("input", () => {
			this.findSel = 0;
			this.runFind();
		});
		input.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				this.closeFind(true);
			} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				if (!this.findHits.length) return;
				const n = Math.min(this.findHits.length, 60);
				this.findSel = (this.findSel + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
				this.markSel();
			} else if (e.key === "Enter") {
				e.preventDefault();
				const hit = this.findHits[this.findSel];
				if (hit) this.goTo(hit.id);
			}
		});
		// keep the field focused while a result is pressed
		list.addEventListener("pointerdown", (e) => e.preventDefault());
		list.addEventListener("click", (e) => {
			const row = (e.target as HTMLElement).closest<HTMLElement>(Q(".find-hit"));
			if (row?.dataset.id) this.goTo(row.dataset.id);
		});
	}

	/** Every note in the weave, in the order it reads from top to bottom. */
	private places(): Place[] {
		const s = this.state, ui = this.host.ui, out: Place[] = [];
		const add = (it: WItem, where: string, under = false) => {
			out.push({ id: it.id, link: it.link, title: this.nameOf(it.link), where, hidden: !!it.hidden || under });
		};
		const basket = () => s.basket.forEach((it) => add(it, "Basket"));
		if (ui.basketPin !== "bottom") basket();
		s.scenes.forEach((sc) => {
			const loose = () => sc.loose.forEach((it) => add(it, sc.name + " · Loose"));
			if (ui.loosePos === "top") loose();
			let n = 0; // numbered as on the board, where a hidden note may not be drawn
			sc.beats.forEach((b) => {
				const num = this.shown(b.item) ? " " + ++n : "";
				const side = (l: { id: string; name: string }) => (b.sides[l.id] ?? []).forEach((it) => add(it, `${sc.name} · ${l.name}${num ? ", by" + num : ""}`, !!b.item.hidden));
				s.lanes.filter((l) => l.side === "L").forEach(side);
				add(b.item, `${sc.name} · ${s.thread}${num}`);
				s.lanes.filter((l) => l.side === "R").forEach(side);
			});
			if (ui.loosePos !== "top") loose();
		});
		if (ui.basketPin === "bottom") basket();
		return out;
	}

	/** Read every linked note's text once, a few at a time, refreshing the results as it comes in. */
	private async loadHay(): Promise<void> {
		const run = ++this.hayRun;
		const links = [...new Set(this.places().map((p) => p.link))].filter((l) => !this.hay.has(l));
		const host = this.host;
		for (let i = 0; i < links.length; i += 24) {
			await Promise.all(
				links.slice(i, i + 24).map(async (l) => {
					try {
						if (host.searchText) this.hay.set(l, (await host.searchText(l)).normalize("NFD").replace(/\p{M}/gu, ""));
						else {
							const raw = plain(await host.read(l));
							const fr = fold(raw);
							this.raws.set(l, { raw, ...fr });
							this.hay.set(l, fr.f);
						}
					} catch {
						this.hay.set(l, "");
					}
				}),
			);
			if (run !== this.hayRun) return;
			if (this.findBox && !this.findBox.hidden && this.findInput.value.trim()) this.runFind();
		}
	}

	private runFind(): void {
		const q = this.findInput.value;
		const terms = foldText(q).split(/\s+/).filter(Boolean);
		const list = this.findList;
		list.replaceChildren();
		this.findHits = [];
		const all = this.places();
		if (!terms.length) {
			this.findCount.textContent = "";
			el("div", "find-note", list, all.length ? `Type part of a title or of what a note says. ${all.length} notes in this weave.` : "This weave has no notes yet.");
			this.findInput.removeAttribute("aria-activedescendant");
			return;
		}
		const whole = terms.join(" ");
		const scored: Array<{ p: Place; score: number; n: number }> = [];
		all.forEach((p, n) => {
			const t = foldText(p.title), h = this.hay.get(p.link) ?? "";
			if (!terms.every((w) => t.includes(w) || h.includes(w))) return;
			scored.push({ p, n, score: t === whole ? -1 : t.startsWith(whole) ? 0 : terms.every((w) => t.includes(w)) ? 1 : 2 });
		});
		scored.sort((a, b) => a.score - b.score || a.n - b.n);
		this.findHits = scored.map((x) => x.p);
		const n = this.findHits.length;
		this.findCount.textContent = n === 1 ? "1 note" : n + " notes";
		if (!n) {
			const reading = this.hay.size < new Set(all.map((p) => p.link)).size;
			el("div", "find-note", list, reading ? "Nothing yet. Still reading the notes…" : "No note here matches that.");
		}
		this.findSel = Math.min(this.findSel, Math.max(0, n - 1));
		scored.slice(0, 60).forEach(({ p, score }, i) => {
			const row = el("div", "find-hit", list);
			row.id = list.id + "-" + i;
			row.dataset.id = p.id;
			row.setAttribute("role", "option");
			this.marked(el("div", "find-title", row), p.title, terms);
			el("div", "find-where", row, p.where + (p.hidden ? " · hidden" : ""));
			if (score === 2) this.snippet(row, p, terms);
		});
		if (n > 60) el("div", "find-note", list, `${n - 60} more. Type a bit more to narrow it down.`);
		this.markSel();
	}

	/** Under a result that matched only by its text: the words that matched, with a little around them. */
	private snippet(row: HTMLElement, p: Place, terms: string[]): void {
		const box = el("div", "find-snip", row);
		const fill = (h: { raw: string; f: string; map: number[] } | null | undefined) => {
			if (!h) return void box.remove();
			const ft = foldText(p.title);
			const w = terms.find((x) => !ft.includes(x)) ?? terms[0];
			const at = h.f.indexOf(w);
			if (at < 0) return void box.remove();
			let a = Math.max(0, h.map[at] - 36);
			if (a > 0) a = h.raw.indexOf(" ", a) + 1 || a;
			const snip = (a > 0 ? "…" : "") + h.raw.slice(a, a + 110).trim() + (a + 110 < h.raw.length ? "…" : "");
			this.marked(box, snip, terms);
		};
		if (this.raws.has(p.link)) return fill(this.raws.get(p.link));
		const read = this.host.noteText;
		if (!read) return void box.remove();
		// read just this note as written (the search index keeps it in lowercase), then fill the line in
		void read.call(this.host, p.link).then(
			(md) => {
				const raw = plain(md);
				const h = { raw, ...fold(raw) };
				this.raws.set(p.link, h);
				if (box.isConnected) fill(h);
			},
			() => this.raws.set(p.link, null),
		);
	}

	private markSel(): void {
		const rows = this.findList.querySelectorAll<HTMLElement>(Q(".find-hit"));
		rows.forEach((r, i) => r.setAttribute("aria-selected", String(i === this.findSel)));
		const cur = rows[this.findSel];
		if (cur) {
			this.findInput.setAttribute("aria-activedescendant", cur.id);
			const lr = this.findList.getBoundingClientRect(), r = cur.getBoundingClientRect();
			if (r.top < lr.top) this.findList.scrollTop -= lr.top - r.top + 6;
			else if (r.bottom > lr.bottom) this.findList.scrollTop += r.bottom - lr.bottom + 6;
		} else this.findInput.removeAttribute("aria-activedescendant");
	}

	/** Write text into an element with the searched words marked. */
	private marked(parent: HTMLElement, text: string, terms: string[]): void {
		const { f, map } = fold(text);
		const spans: Array<[number, number]> = [];
		for (const w of terms) for (let i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + w.length)) spans.push([map[i], map[i + w.length - 1] + 1]);
		spans.sort((a, b) => a[0] - b[0]);
		let at = 0;
		for (const [a0, b] of spans) {
			const a = Math.max(a0, at);
			if (b <= a) continue;
			if (a > at) parent.append(text.slice(at, a));
			el("mark", "", parent, text.slice(a, b));
			at = b;
		}
		if (at < text.length) parent.append(text.slice(at));
	}

	private cardEl(id: string): HTMLElement | null {
		const sel = Q(".card") + `[data-id="${CSS.escape(id)}"]:not(${Q(".ghost")})`;
		return this.board.querySelector<HTMLElement>(sel) ?? (this.shelf.isConnected ? this.shelf.querySelector<HTMLElement>(sel) : null);
	}

	/** Take the view to a note: open whatever hides it, bring it to the middle of the screen and light it up. */
	private goTo(id: string): void {
		if (this.drag || this.sdrag) return;
		this.closeFind(false);
		const s = this.state;
		let si = -1, kind: "basket" | "loose" | "chain" | "side" | "" = s.basket.some((x) => x.id === id) ? "basket" : "";
		for (let i = 0; i < s.scenes.length; i++) {
			const sc = s.scenes[i];
			if (sc.loose.some((x) => x.id === id)) (si = i), (kind = "loose");
			for (const b of sc.beats)
				if (b.item.id === id) (si = i), (kind = "chain");
				else if (Object.values(b.sides).some((a) => a.some((x) => x.id === id))) (si = i), (kind = "side");
		}
		if (!kind) return;
		let saveModel = false, saveUi = false;
		const sc = s.scenes[si];
		if (sc?.collapsed) {
			sc.collapsed = undefined;
			saveModel = true;
		}
		if (sc && kind === "loose" && this.flag("min", sc)) {
			this.host.flags["min:" + sc.name] = false;
			saveUi = true;
		}
		if (!this.showHidden && this.places().find((p) => p.id === id)?.hidden) {
			// a hidden note: show the hidden ones, so it can be seen (and unhidden)
			this.showHidden = true;
			this.toast("Showing hidden notes");
		}
		if (kind === "side" && this.sidesHidden) {
			this.host.flags[SIDES] = false;
			saveUi = true;
			this.syncEye();
			this.toast("Side lanes shown again");
		}
		this.unlight();
		this.render(false);
		let card = this.cardEl(id);
		if (!card && kind === "basket" && this.host.flags[BASKET_MIN]) {
			// a closed basket: open it
			this.host.flags[BASKET_MIN] = false;
			saveUi = true;
			this.render(false);
			card = this.cardEl(id);
		}
		if (saveModel) this.host.save(this.state);
		if (saveUi) this.host.saveUi();
		if (!card) return;
		const wait = this.bringIntoView(card);
		const light = () => {
			const c = this.cardEl(id);
			if (!c) return;
			this.unlight();
			this.found = { id, timer: window.setTimeout(() => this.unlight(), 2600) };
			c.classList.add(K("is-found"));
		};
		if (!wait) return light();
		// light it once the scrolling has brought it into view
		let done = false;
		const go = () => {
			if (done) return;
			done = true;
			this.scroller.removeEventListener("scrollend", go);
			light();
		};
		this.scroller.addEventListener("scrollend", go, { once: true });
		window.setTimeout(go, Math.min(900, 250 + wait * 0.4));
	}

	private unlight(): void {
		const f = this.found;
		if (!f) return;
		clearTimeout(f.timer);
		this.found = null;
		this.root.querySelectorAll(Q(".is-found")).forEach((c) => c.classList.remove(K("is-found")));
	}

	/**
	 * Scroll every box around the card so it is in the middle: sideways strips and lanes at once, then the
	 * page itself, smoothly. Returns how far the page has to travel (0 when it is already there).
	 */
	private bringIntoView(card: HTMLElement): number {
		for (let a = card.parentElement; a && a !== this.scroller && a !== this.root; a = a.parentElement) {
			const cs = getComputedStyle(a);
			const sx = /auto|scroll/.test(cs.overflowX) && a.scrollWidth > a.clientWidth + 1;
			const sy = /auto|scroll/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 1;
			if (!sx && !sy) continue;
			const r = card.getBoundingClientRect(), ar = a.getBoundingClientRect();
			if (sx) a.scrollLeft += r.left + r.width / 2 - (ar.left + ar.width / 2);
			if (sy) a.scrollTop += r.top + r.height / 2 - (ar.top + ar.height / 2);
		}
		if (!this.scroller.contains(card)) return 0;
		const sc = this.scroller, r = card.getBoundingClientRect(), sr = sc.getBoundingClientRect();
		// centred; a note taller than most of the view shows its top instead
		const dy = r.height > sr.height * 0.7 ? r.top - sr.top - 24 : r.top + r.height / 2 - (sr.top + sr.height / 2);
		const to = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, sc.scrollTop + dy));
		const dist = Math.abs(to - sc.scrollTop);
		if (dist < 2) return 0;
		sc.scrollTo({ top: to, behavior: this.reduced ? "auto" : "smooth" });
		return this.reduced ? 0 : dist;
	}

	// ---------- other controls ----------

	private toast(msg: string): void {
		this.root.querySelectorAll(Q(".toast")).forEach((t) => t.remove());
		const t = el("div", "toast", this.root, msg);
		window.setTimeout(() => t.remove(), 2200);
	}

	private onClick(e: MouseEvent): void {
		const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
		if (!b) return;
		const sceneEl = b.closest<HTMLElement>(Q(".scene"));
		const sc = sceneEl ? this.state.scenes[Number(sceneEl.dataset.si)] : null;
		const act = b.dataset.act;
		if (act === "add-scene") {
			let n = this.state.scenes.length + 1;
			while (this.state.scenes.some((s) => s.name === "Scene " + n)) n++;
			this.commit(() => this.state.scenes.push(newScene("Scene " + n)));
		} else if (act === "basket-toggle") {
			this.host.flags[BASKET_MIN] = !this.host.flags[BASKET_MIN];
			this.host.saveUi();
			this.render(true);
		} else if (act === "open") {
			const link = b.closest<HTMLElement>(Q(".card"))?.dataset.link;
			if (link) this.host.open(link);
		} else if (act === "unhide") {
			const id = b.closest<HTMLElement>(Q(".card"))?.dataset.id;
			if (id) this.setHidden(id, false);
		} else if (!sc) return;
		else if (act === "collapse") {
			// saved with the weave, outside undo: folding a scene is not an edit to the arrangement
			sc.collapsed = !sc.collapsed || undefined;
			this.keepInPlace(sc.id, () => this.render(false));
			this.host.save(this.state);
		} else if (act === "loose-toggle") {
			this.host.flags["min:" + sc.name] = !this.flag("min", sc);
			this.keepInPlace(sc.id, () => this.render(false));
			this.host.saveUi();
		} else if (act === "remove-scene") {
			this.commit(() => {
				for (const x of sc.beats) this.state.basket.push(x.item, ...this.sideItems(this.state, x));
				this.state.basket.push(...sc.loose);
				this.state.scenes = this.state.scenes.filter((x) => x !== sc);
			});
			this.toast("Scene removed. Its notes are in the basket");
		}
	}

	/**
	 * Redraw without the view jumping: the scene's header stays where it was on screen, also if
	 * the redraw briefly empties the board and the scroll position gets clamped to the top.
	 */
	private keepInPlace(key: string, redraw: () => void): void {
		const head = () => this.board.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"] > ${Q(".zone-head")}`);
		const sc = this.scroller, h = head();
		if (!h) return redraw();
		const top = sc.scrollTop, y = h.getBoundingClientRect().top;
		redraw();
		const fix = () => {
			const n = head();
			sc.scrollTop = n ? sc.scrollTop + n.getBoundingClientRect().top - y : top;
		};
		fix();
		// Obsidian may still settle the layout a frame later
		requestAnimationFrame(fix);
	}

	private onChange(e: Event): void {
		const t = e.target as HTMLInputElement;
		if (t.classList.contains(K("scene-name"))) {
			const sc = this.state.scenes[Number(t.closest<HTMLElement>(Q(".scene"))?.dataset.si)];
			if (!sc) return;
			let name = t.value.replace(/\s+/g, " ").trim() || "Untitled scene";
			// scene names are how the file tells scenes apart
			while (this.state.scenes.some((s) => s !== sc && s.name === name)) name += " 2";
			const flags = this.host.flags;
			if ("min:" + sc.name in flags) flags["min:" + name] = flags["min:" + sc.name];
			delete flags["min:" + sc.name];
			this.commit(() => (sc.name = name));
		} else if (t.classList.contains(K("lane-name"))) this.commit(() => this.renameLane(t.dataset.lane || "", t.value));
	}
}

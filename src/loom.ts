// A Loom: a story in one note, written on a page and rearranged as cards. The page is loompage.ts, the way the story is
// kept is loommodel.ts; this is what stands around them: the bar, the cards of Titles and Peek, the timeline, the options.
import { At, CommentsShown, LoomPage, SCALPEL, Spot, nameOf } from "./loompage";
import { fits, holds, inside, nestOf, resize, rowFor } from "./loomnest";
import { LOOM_COLORS, nameOpening, LineEdit, LoomNote, LoomScene, Move, addNote, addScene, countWords, cutAtHeadings, cutAtParagraphs, isOrnament, joinNote, joinScene, linesOf, moveNote, moveScene, removeNote, renameScene, setAside, setTitle } from "./loommodel";
import { escapeText, plainText } from "./loominline";
import { Box, Lain, LoomTheme, Smear, address, chance, hang, lay, layRows, themeIn, tooNear } from "./loomthemes";
import { LOOM_THEMES } from "./themes";

export type LoomMode = "titles" | "peek" | "full";
export interface LoomLook {
	/** A font family of this computer, or "" for Yarn's own. */
	font: string;
	/** Letters, in pixels. */
	size: number;
	/** The width of the text, in letters' sizes. */
	width: number;
	leading: number;
	/** The first line's indent, in letters' sizes. */
	indent: number;
	length: "line" | "words" | "off";
	comments: CommentsShown;
}
// a Word page (Letter, 12 pt, one inch margins) is 39 letters' sizes wide
export const LOOM_LOOK: LoomLook = { font: "EB Garamond", size: 22, width: 39, leading: 1.4, indent: 0.75, length: "line", comments: "open" };

export interface MenuItem { title: string; icon?: string; section?: string; warning?: boolean; run(): void }
export interface LoomHost {
	name: string;
	picture: string | null;
	look: LoomLook;
	saveLook(): void;
	mode: LoomMode;
	line: number;
	remember(mode: LoomMode, line: number): void;
	/** Whether this story hasn't shown its front page yet today; and that it has now. */
	readonly coverDue: boolean;
	covered(): void;
	edited(): void;
	icon(el: HTMLElement, name: string): void;
	menu(e: MouseEvent, items: MenuItem[], text: boolean): void;
	say(text: string, undo?: () => void): void;
	exportWord(): void;
	pickNote(): Promise<string | null>;
	showNote(el: HTMLElement, link: string): () => void;
	openLink(link: string, e: MouseEvent): void;
	/** Whether to offer to make comments of the "[AS1]" in the text; and that it has been answered. */
	readonly asks: boolean;
	asked(): void;
	spellcheck: boolean;
	readonly chromeHidden: boolean;
	setChromeHidden(on: boolean): void;
	/** How far something of Obsidian's reaches over the foot of the page. */
	lift(): number;
}

const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const MODES: [LoomMode, string][] = [["full", "Full"], ["peek", "Peek"], ["titles", "Titles"]];
const WIDE = 900; // below this there is no room for cards beside a scene
/** The first or the last sentence of a paragraph, and of a very long one the part that is nearest. */
export function sentence(text: string, last: boolean): string {
	const cut = (Intl as unknown as { Segmenter?: new (l: undefined, o: { granularity: "sentence" }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
	const all = (cut ? Array.from(new cut(undefined, { granularity: "sentence" }).segment(text.trim()), (s) => s.segment.trim()) : [text.trim()]).filter(Boolean);
	const s = (last ? all[all.length - 1] : all[0]) ?? "", most = 210;
	if (s.length <= most) return s;
	return last ? "…" + s.slice(-most).replace(/^\S*\s/, "") : s.slice(0, most).replace(/\s\S*$/, "") + "…";
}
const many = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

interface Cover { el: HTMLElement | null; line: number; mode: LoomMode; seen: boolean }

export class Loom {
	readonly root: HTMLElement;
	readonly page: LoomPage;
	private mode: LoomMode = "full";
	private bar: HTMLElement;
	private pageEl: HTMLElement;
	private cards: HTMLElement;
	private line: HTMLElement;
	private hero: HTMLElement;
	/** The look this story has of its own. */
	private theme: LoomTheme | null = null;
	private heroEnd = 0;
	private findBar: HTMLElement;
	private count!: HTMLElement;
	private title!: HTMLElement;
	private undoBtn!: HTMLButtonElement;
	private fullBtn!: HTMLButtonElement;
	private tools!: HTMLElement;
	private wholeBtn!: HTMLButtonElement;
	/** Surgery: the scene shown alone, its notes as small cards, and the sentences that stand before and after it. */
	private lone = -1;
	private back: LoomMode = "full";
	private mini: HTMLElement;
	private edges: HTMLElement[];
	private past = false;
	private segs = new Map<LoomMode, HTMLElement>();
	private pop: { el: HTMLElement; close(): void } | null = null;
	private stop = new AbortController();
	private later = 0;
	/** The front page is shown first, and this is where the writer left off. Seen: it has been at the top of the page. */
	private cover: Cover | null = null;
	private rolling: ((rest?: boolean) => void) | null = null;
	private touched = Date.now();
	private clock = 0;
	private drawn = "";
	private drawnDoc: unknown = null;
	private counted: { doc: unknown; words: number[][] } | null = null;
	private lined: { doc: unknown; width: number; row: number } | null = null;
	/** The scene read or written in, for stories with sections inside sections. */
	private reading = -1;
	/** A row of the timeline asked for, until the reader goes on to another scene. */
	private asked: { row: number; near: number; till: number } | null = null;
	private trail = 0;
	private was: { doc: unknown; head: number } | null = null;
	private seen: ResizeObserver;
	private name: string;

	constructor(parent: HTMLElement, private host: LoomHost) {
		this.name = host.name;
		this.root = parent.createDiv({ cls: "lm-root yd-scope" });
		const me = this, pageEl = (this.pageEl = this.root.createDiv({ cls: "lm-page" }));
		this.cards = this.root.createDiv({ cls: "lm-cards" });
		this.bar = this.root.createDiv({ cls: "lm-bar" });
		this.line = this.root.createDiv({ cls: "lm-line-of-scenes" });
		this.mini = this.root.createDiv({ cls: "lm-mini" });
		this.edges = [-1, 1].map((d) => {
			const b = this.root.createEl("button", { cls: "lm-edge " + (d < 0 ? "is-before" : "is-after") });
			b.addEventListener("click", () => this.surgery(this.lone + d));
			return b as HTMLElement;
		});
		this.findBar = this.root.createDiv({ cls: "lm-find" });
		this.drawBar();
		this.drawFind();
		this.page = new LoomPage(
			pageEl,
			{
				edited: () => {
					this.uncover();
					host.edited();
				},
				moved: () => this.changed(),
				icon: (el, n) => host.icon(el, n),
				say: (t, undo) => host.say(t, undo ? () => this.undo() : undefined),
				comments: () => host.look.comments,
				pickNote: () => host.pickNote(),
				showNote: (el, link) => host.showNote(el, link),
				openLink: (link, e) => host.openLink(link, e),
				get mini() {
					return me.hasMini;
				},
				surgery: (si) => this.surgery(si),
				get smears() {
					return me.theme?.smears ?? [];
				},
				get pictureTo() {
					return me.lone < 0 ? (me.theme?.openTo?.(me.pageEl.clientWidth) ?? 0) : 0;
				},
				get pictureEnd() {
					return me.heroEnd;
				},
				menu: (e, at, where) => this.noteMenu(e, at, where === "text"),
			},
			host.spellcheck,
		);
		const scroller = this.page.view.scrollDOM;
		this.hero = createDiv({ cls: "lm-hero" });
		scroller.prepend(this.hero);
		this.setPicture(host.picture);
		const sig = { signal: this.stop.signal };
		this.line.addEventListener("wheel", (e) => this.rollLine(e), { signal: this.stop.signal });
		for (const el of [scroller, this.cards]) el.addEventListener("scroll", () => this.scrolled(), { ...sig, passive: true });
		this.root.addEventListener("keydown", (e) => this.key(e), sig);
		for (const type of ["keydown", "pointerdown", "wheel"]) this.root.addEventListener(type, () => (this.touched = Date.now()), { ...sig, capture: true, passive: true });
		// (left open overnight, it is a new day all the same)
		window.addEventListener("focus", () => this.morning(), sig);
		this.clock = window.setInterval(() => this.morning(), 60000);
		this.seen = new ResizeObserver(() => {
			this.restyle();
			this.paintCards();
			this.thumb(true);
			this.lift();
			this.morning();
		});
		this.seen.observe(this.root);
		this.seen.observe(this.segs.get("full")!); // its letters may come later
		this.applyLook();
	}
	destroy(): void {
		this.stop.abort();
		this.arrive?.();
		this.seen.disconnect();
		window.clearTimeout(this.later);
		window.clearTimeout(this.trail);
		window.clearInterval(this.clock);
		this.rolling?.(false);
		this.pop?.close();
		this.page.destroy();
		this.root.remove();
	}

	open(text: string): void {
		this.arrive?.();
		if (this.lone >= 0) this.whole();
		this.page.open(text, this.name);
		this.drawn = "";
		this.dressUp();
		const line = this.host.line < this.page.doc.lines ? this.host.line : 0;
		if (this.theme?.open && this.host.coverDue) this.showCover(line, this.host.mode);
		else {
			this.setMode(this.host.mode);
			if (line > 0) this.ready(() => this.page.goTo(line, this.mode === "full"));
		}
		this.draw();
		this.ask();
		window.setTimeout(() => this.root.addClass("is-ready"), 400);
	}
	/**
	 * Once the page has its looks: when the plugin is turned on (or updated), Obsidian brings its styles a moment after the page.
	 * Until then the page is as tall as its text, so it can't be scrolled and every line counts as being in sight.
	 */
	private ready(run: () => void, left = 300): void {
		window.requestAnimationFrame(() => {
			if (this.stop.signal.aborted) return;
			if (left && getComputedStyle(this.page.view.scrollDOM).overflowX !== "hidden") return this.ready(run, left - 1);
			if (left === 300) return run();
			// (everything had another size until now)
			this.page.view.requestMeasure();
			window.requestAnimationFrame(() => !this.stop.signal.aborted && run());
		});
	}
	/** The first time each day, and when the plugin was turned on, a story with a look of its own shows its front page, and a button that leads on to where the writer left off. */
	private showCover(line: number, mode: LoomMode): void {
		const cover: Cover = { el: null, line, mode, seen: false };
		this.cover = cover;
		if (this.mode !== "full" || !this.root.dataset.mode) this.setMode("full");
		this.page.front(line);
		cover.line = this.page.doc.lineAt(this.page.view.state.selection.main.head).number - 1; // (a line that can be written in)
		if (this.root.clientWidth) this.host.covered();
		this.ready(() => {
			if (this.cover !== cover) return;
			cover.seen = true;
			this.page.view.scrollDOM.scrollTop = 0;
			this.focus();
			// nothing to lead on to
			if (!line || (mode === "full" && this.page.nearTop(line))) return void (this.cover = null);
			const at = this.page.at, { story, doc } = this.page, s = at && story.scenes[at[0]], n = s && at && s.notes[at[1]], scene = s && s.head >= 0 ? plainText(s.name) : "";
			const b = (cover.el = this.root.createEl("button", { cls: "lm-on", attr: { title: "Enter" } }));
			b.createSpan({ text: n?.title || scene ? "Continue at" : "Continue where you left off" });
			if (n?.title || scene) b.createEl("b", { text: n ? (n.title ? nameOf(doc, n).text : scene) : scene });
			this.host.icon(b.createSpan({ cls: "lm-ic" }), "arrow-down");
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", () => this.goOn());
		});
	}
	/** From the front page to where the writer left off. */
	private goOn(): void {
		const { cover, page } = this;
		if (!cover) return;
		if (cover.mode !== "full") {
			page.front(cover.line);
			const { at } = page;
			this.uncover();
			return this.setMode(cover.mode, at);
		}
		this.uncover();
		this.rolling = page.roll(cover.line, Math.round(Math.max(120, this.root.clientHeight * 0.3)), !!reduced?.matches, () => {
			this.rolling = null;
			this.remember();
		});
	}
	private uncover(): void {
		const el = this.cover?.el;
		if (!this.cover) return;
		this.cover = null;
		el?.addClass("is-off");
		window.setTimeout(() => el?.remove(), 260);
		if (this.page.view.dom.ownerDocument.activeElement === this.page.view.scrollDOM) this.page.view.contentDOM.focus({ preventScroll: true });
	}
	/** A story that was left open shows its front page too once the day is a new one, but never under the writer's hands. */
	private morning(): void {
		if (this.cover && this.root.clientWidth) return this.host.covered();
		if (!this.theme?.open || this.lone >= 0 || this.pop || this.rolling || !this.root.clientWidth || !this.root.dataset.mode) return;
		if (Date.now() - this.touched < 2 * 3600000 || !this.host.coverDue || this.root.querySelector(".is-editing")) return;
		const { page } = this;
		this.showCover(page.doc.lineAt(page.view.state.selection.main.head).number - 1, this.mode);
	}
	/** Where Word could only copy its comments as text, offer to make them comments. Nothing changes unasked. */
	private ask(): void {
		this.root.querySelector(".lm-ask-marks")?.remove();
		const n = this.host.asks ? this.page.wordMarks : 0;
		if (!n) return;
		const el = this.root.createDiv({ cls: "lm-ask-marks" });
		el.createSpan({ text: n === 1 ? "A Word comment is written into this text, like [AS1]." : `${n} Word comments are written into this text, like [AS1].` });
		const answer = (cls: string, text: string, run: () => void) => el.createEl("button", { cls, text }).addEventListener("click", () => {
			el.remove();
			this.host.asked();
			run();
		});
		answer("is-main", n === 1 ? "Make it a comment" : "Make them comments", () => this.takeMarks());
		answer("", "Leave them", () => undefined);
	}
	private takeMarks(): void {
		this.page.finish();
		const n = this.page.takeWordMarks();
		this.changed();
		if (n) this.host.say(`${many(n, "comment")} now beside the text.`, () => this.undo());
	}
	/** Keep what is being written beside the page. */
	finish(): void {
		this.page.finish();
	}
	merge(text: string): void {
		const head = () => this.page.doc.lineAt(this.page.view.state.selection.main.head).number - 1, waits = this.cover?.line === head();
		this.page.merge(text);
		if (this.cover && waits) this.cover.line = head();
		this.changed();
	}
	rename(name: string): void {
		this.name = name;
		this.page.rename(name);
		this.draw();
	}
	setPicture(url: string | null): void {
		this.host.picture = url;
		const open = this.theme?.open;
		this.root.toggleClass("has-picture", !!(open || url));
		this.hero.style.backgroundImage = url && !open ? `url(${JSON.stringify(url)})` : "";
		this.hero.empty();
		if (open) this.hero.createEl("i").style.backgroundImage = `url(${address(open)})`;
		this.scrolled();
	}
	/** Give the page the look the note asks for. A theme this version doesn't know leaves it as it is everywhere else. */
	private dressUp(): void {
		const id = themeIn(this.page.doc), theme = LOOM_THEMES.find((t) => t.id === id) ?? null;
		if (theme === this.theme) return;
		this.theme = theme;
		if (theme) this.root.dataset.story = theme.id;
		else delete this.root.dataset.story;
		const g = theme?.ground;
		this.root.setCssProps({ "--ground-l": g ? `url(${address(g.light)})` : "", "--ground-d": g ? `url(${address(g.dark)})` : "" });
		this.setPicture(this.host.picture);
		this.measureHero();
		this.page.repaint();
		this.lined = null;
		this.drawn = "";
		this.draw();
	}
	private measureHero(): void {
		this.heroEnd = this.theme?.open ? this.hero.offsetHeight : 0; // (the top of it may lie above the page)
	}
	focus(): void {
		if (this.cover) this.page.view.scrollDOM.focus({ preventScroll: true }); // the keys scroll, and nothing is written out of sight
		else if (this.mode === "full") this.page.view.focus();
		else this.root.focus();
	}

	// --- the bar ---

	private button(into: HTMLElement, icon: string, label: string, run: (e: MouseEvent) => void, text = ""): HTMLButtonElement {
		const b = into.createEl("button", { cls: "lm-btn" + (text ? " has-text" : ""), attr: { "aria-label": label } });
		this.host.icon(b.createSpan({ cls: "lm-ic" }), icon);
		if (text) b.createSpan({ text });
		b.addEventListener("mousedown", (e) => e.preventDefault());
		b.addEventListener("click", run);
		return b;
	}
	private drawBar(): void {
		const left = this.bar.createDiv({ cls: "lm-name" });
		this.title = left.createEl("b");
		this.count = left.createEl("small");
		const right = (this.tools = this.bar.createDiv({ cls: "lm-tools" }));
		const seg = right.createDiv({ cls: "lm-seg is-modes" });
		for (const [id, text] of MODES) {
			const b = seg.createEl("button", { text });
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", () => this.setMode(id));
			this.segs.set(id, b);
		}
		this.undoBtn = this.button(right, "undo-2", "Undo", () => this.undo());
		this.button(right, "search", "Find", () => this.toggleFind());
		this.button(right, "sliders-horizontal", "Options", (e) => this.options(e.currentTarget as HTMLElement));
		this.fullBtn = this.button(right, "maximize-2", "Fullscreen", () => {
			this.host.setChromeHidden(!this.host.chromeHidden);
			this.syncFull();
		});
		this.button(right, "share", "Export to Word", () => this.host.exportWord(), "Export to Word").addClass("is-export");
		this.wholeBtn = this.button(right, "arrow-left", "Back to the whole story (Esc)", () => this.leaveSurgery(), "Whole story");
		this.wholeBtn.addClass("is-whole");
	}
	syncFull(): void {
		const on = this.host.chromeHidden, i = this.fullBtn.querySelector<HTMLElement>(".lm-ic");
		if (this.fullBtn.dataset.on === String(on) || !i) return;
		this.fullBtn.dataset.on = String(on);
		i.empty();
		this.host.icon(i, on ? "minimize-2" : "maximize-2");
		this.fullBtn.setAttribute("aria-label", on ? "Leave fullscreen" : "Fullscreen");
	}
	lift(): void {
		this.root.style.setProperty("--lm-lift", this.host.lift() + "px");
		this.layout();
	}
	private restyle(): void {
		this.root.toggleClass("is-tight", this.root.clientWidth < WIDE);
		this.pageEl.toggleClass("has-mini", this.hasMini);
		this.root.toggleClass("has-mini", this.hasMini);
		this.root.toggleClass("is-small", this.root.clientWidth < 620);
		this.measureHero();
	}
	private scrolled(): void {
		const top = this.lone < 0 && this.mode === "full" && this.page?.view.scrollDOM.scrollTop < Math.max(330, this.heroEnd - 260) && this.root.hasClass("has-picture");
		this.bar.toggleClass("on-picture", !!top);
		// whoever reads on from here has no need of the button
		if (this.cover?.seen && this.page.view.scrollDOM.scrollTop > Math.max(this.heroEnd, this.root.clientHeight)) this.uncover();
		if (this.lone >= 0 && this.past !== this.page.headOut(this.lone, this.page.room.top)) this.head();
		if (!this.trail && this.page && nestOf(this.page.story).nested) this.trail = window.setTimeout(() => this.follow(), 140);
	}
	undo(): void {
		this.page.undo();
		this.changed();
	}
	private key(e: KeyboardEvent): void {
		const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
		if (e.key === "Escape" && this.pop) {
			e.preventDefault();
			this.pop.close();
			this.focus();
			return;
		}
		if ((e.target as HTMLElement).closest("input, [contenteditable=plaintext-only]")) return;
		if (this.cover?.el && !(e.target as HTMLElement).closest(".cm-content, button") && !mod && !e.altKey && !e.isComposing && (e.key === "Enter" || (e.key.length === 1 && e.key !== " "))) {
			e.preventDefault();
			e.stopPropagation();
			return this.goOn();
		}
		if (e.key === "Escape" && this.lone >= 0 && !e.isComposing) {
			e.preventDefault();
			e.stopPropagation();
			if (this.findBar.hasClass("is-on")) this.toggleFind(false);
			else this.leaveSurgery();
			return;
		}
		if (mod && k === "f") {
			e.preventDefault();
			e.stopPropagation();
			this.toggleFind(true);
		} else if (this.mode !== "full" && mod && (k === "z" || k === "y")) {
			e.preventDefault();
			e.stopPropagation();
			if (k === "y" || e.shiftKey) this.page.redo();
			else this.page.undo();
			this.changed();
		}
	}

	// --- what is drawn when ---

	/** Show the story another way: the note looked at stays where it is on the screen, or `to` comes there. */
	setMode(mode: LoomMode, to: At | null = null): void {
		const was = this.mode;
		if (this.root.dataset.mode && this.cover?.seen) this.uncover();
		this.page.finish();
		this.arrive?.();
		if (this.lone >= 0 && mode === "full") return void this.leaveSurgery();
		if (was === mode && this.root.dataset.mode === mode) return void (to && mode === "full" && this.page.show(to, 200));
		const from = this.root.dataset.mode ? this.spots() : new Map<string, Spot>(), r = this.root.getBoundingClientRect();
		const sheets = this.root.dataset.mode ? this.sheets() : from;
		const at = to ?? this.looked(from, r), spot = at && from.get(at.join("."));
		const y = Math.max(104, Math.min(r.height - 300, spot ? spot.y - r.top : r.height * 0.3));
		const old = was === "full" ? this.pageEl : this.cards, edges = this.lone >= 0 ? this.stills(this.edges) : null;
		if (this.lone >= 0) this.whole(true);
		// (the cards shown now stay until the change is over; beside the page there are only empty ones)
		if (was === "full") this.cards.remove();
		this.cards = createDiv({ cls: "lm-cards" });
		this.root.insertBefore(this.cards, this.bar);
		old.addClass("is-leaving");
		this.mode = mode;
		this.root.dataset.mode = mode;
		this.segs.forEach((b, id) => b.toggleClass("is-on", id === mode));
		this.thumb();
		this.drawn = "";
		this.draw();
		this.scrolled();
		const now = mode === "full" ? this.pageEl : this.cards;
		if (mode === "full") {
			if (at) this.page.show(at, y);
			else this.page.view.requestMeasure();
		} else {
			this.root.tabIndex = -1;
			this.root.focus({ preventScroll: true });
			const card = at && this.cardAt(at);
			if (card) this.cards.scrollTop += card.getBoundingClientRect().top - r.top - y;
		}
		if (from.size) this.travel(from, sheets, old, now, edges);
		else this.leave(old);
		this.remember();
	}

	// --- surgery: one scene alone ---

	/** The scene that is shown alone, or -1. */
	get inSurgery(): number {
		return this.lone;
	}
	private get hasMini(): boolean {
		return this.lone >= 0 && this.root.clientWidth >= WIDE;
	}
	/** Work on the scene with the cursor alone, or go back to the whole story. */
	toggleSurgery(): void {
		if (this.lone >= 0) return this.leaveSurgery();
		const { at, story } = this.page, first = story.scenes.findIndex((s) => !s.aside);
		this.surgery(at && !story.scenes[at[0]].aside ? at[0] : first);
	}
	/** Everything but one scene goes out of sight. */
	surgery(si: number): void {
		const { page } = this, s = page.story.scenes[si];
		if (!s || s.aside || si === this.lone) return;
		this.uncover();
		page.finish();
		this.arrive?.();
		this.pop?.close();
		if (this.findBar.hasClass("is-on")) this.toggleFind(false);
		const r = this.root.getBoundingClientRect(), was = this.lone, cards = this.mode !== "full", moving = !reduced?.matches;
		const sheet = cards || was >= 0 ? undefined : this.sheets().get(String(si)), old = this.cards;
		// (a scene that isn't in sight comes from where it stands in the story)
		const from = was >= 0 ? was : page.at?.[0] ?? 0, late = !sheet, dir = Math.sign(si - from) || 1;
		const spots = was >= 0 ? new Map<string, Spot>() : cards ? this.spots() : this.tabs();
		const layer = this.root.createDiv({ cls: "lm-ghosts" });
		this.root.prepend(layer);
		const ghosts: [HTMLElement, number][] = [];
		let mid: HTMLElement | null = null;
		if (moving && !cards) {
			if (sheet) {
				const top = sheet.y - r.top, foot = top + sheet.h;
				if (top > 60) ghosts.push([this.still(layer, 0, top - 17), -1]);
				if (foot < r.height - 60) ghosts.push([this.still(layer, foot + 17, r.height), 1]);
				mid = this.still(layer, Math.max(0, top - 17), Math.min(r.height, foot + 17));
			} else ghosts.push([this.still(layer, 0, r.height), -dir]);
			if (was < 0) for (const g of this.stills([this.line])) layer.append(g), ghosts.push([g, 1]);
		}
		// where to begin: at its heading if that is in sight, and otherwise at the words that are looked at
		const seen = sheet && sheet.y - r.top < 40 ? page.sight() : null;
		if (was < 0) this.back = this.mode;
		if (cards) {
			old.addClass("is-leaving");
			this.cards = createDiv({ cls: "lm-cards" });
			this.root.insertBefore(this.cards, this.bar);
			this.mode = this.root.dataset.mode = "full";
		}
		this.lone = si;
		this.past = false;
		this.root.addClass("is-surgery");
		this.pageEl.addClass("is-alone");
		this.restyle();
		page.only(si, seen?.pos ?? page.doc.line(s.from + 1).from, seen?.down ?? 9999);
		this.drawn = "";
		this.draw();
		this.layout();
		this.scrolled();
		page.view.focus();
		if (!moving) {
			layer.remove();
			return this.leave(old);
		}
		this.mini.addClass("is-moving");
		this.pageEl.addClass("is-coming");
		const high = r.height;
		this.stage(layer, () => {
			mid?.remove();
			this.pageEl.removeClass("is-coming");
			const out: [Element, Keyframe[], KeyframeAnimationOptions][] = [], IN = "cubic-bezier(.16,1,.3,1)", OUT = "cubic-bezier(.4,.1,.8,.6)";
			for (const [g, d] of ghosts) out.push([g, [{ transform: "none", opacity: 1 }, { transform: `translateY(${d * high * 0.75}px)`, opacity: 0.4 }], { duration: 280, easing: OUT, fill: "both" }]);
			if (cards)
				old.querySelectorAll<HTMLElement>("[data-scene], .lm-new").forEach((row) => {
					const b = row.getBoundingClientRect(), d = row.dataset.scene === undefined ? 1 : Math.sign(+row.dataset.scene - si);
					if (b.bottom < r.top || b.top > r.bottom) return row.addClass("is-gone");
					if (!d) row.querySelectorAll("[data-at]").forEach((c) => c.addClass("is-gone"));
					out.push([row, [{ transform: "none", opacity: 1 }, { transform: `translateY(${d * high * 0.75}px)`, opacity: d ? 0.5 : 0 }], { duration: d ? 280 : 140, easing: OUT, fill: "both" }]);
				});
			const now = this.sheets().get(String(si)), by = late ? [0, was >= 0 ? dir * high * 0.7 : 60] : [sheet.x - (now?.x ?? sheet.x), sheet.y - (now?.y ?? sheet.y)];
			out.push([this.pageEl, [{ transform: `translate(${by[0]}px,${by[1]}px)`, opacity: late ? 0 : 1 }, { transform: "none", opacity: 1 }], { duration: 480, delay: late ? 140 : 90, easing: IN, fill: "both" }]);
			this.edges.forEach((e, i) => out.push([e, [{ transform: `translateY(${i ? 110 : -170}px)` }, { transform: "none" }], { duration: 460, delay: 210, easing: IN, fill: "both" }]));
			this.minis().forEach((m, i) => {
				const a = spots.get(m.dataset.at!), b = m.getBoundingClientRect();
				let start: Keyframe = { transform: "translateX(-40px)", opacity: 0 };
				if (a && a.y < r.bottom && a.y + a.h > r.top) start = cards ? { transform: `translate(${a.x - b.left}px,${a.y - b.top}px) scale(${a.w / b.width},${a.h / b.height})`, opacity: 1 } : { transform: `translate(${a.x + a.w - b.right}px,${a.y - b.top}px)`, opacity: 0.6 };
				out.push([m, [start, { transform: "none", opacity: 1 }], { duration: 480, delay: (cards ? 0 : 80) + Math.min(i, 14) * 20, easing: IN, fill: "both" }]);
			});
			if (was < 0) out.push([this.wholeBtn, [{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: 200, easing: IN, fill: "both" }]);
			out.push([this.bar.firstElementChild!, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 120, fill: "both" }]);
			return out;
		}, () => {
			this.mini.removeClass("is-moving");
			this.pageEl.removeClass("is-coming");
			this.leave(old);
			page.view.requestMeasure();
		});
	}
	/** The others come back, and what was looked at stays where it is. */
	leaveSurgery(): void {
		const { page } = this, si = this.lone;
		if (si < 0) return;
		if (this.back !== "full") return this.setMode(this.back);
		page.finish();
		this.arrive?.();
		this.pop?.close();
		if (this.findBar.hasClass("is-on")) this.toggleFind(false);
		const r = this.root.getBoundingClientRect(), was = this.sheets().get(String(si)), { pos, down } = page.sight(), moving = !reduced?.matches;
		const layer = this.root.createDiv({ cls: "lm-ghosts" });
		this.root.prepend(layer);
		const mid = moving ? this.still(layer, 0, r.height) : null;
		const old = moving ? this.stills([...this.edges, ...(this.hasMini ? this.minis() : [])]) : [];
		old.forEach((g) => layer.append(g));
		this.whole();
		page.only(-1, pos, down);
		this.changed();
		this.draw();
		this.scrolled();
		page.view.focus();
		if (!moving) return layer.remove();
		this.pageEl.addClass("is-coming");
		this.line.addClass("is-coming");
		this.stage(layer, () => {
			const out: [Element, Keyframe[], KeyframeAnimationOptions][] = [], IN = "cubic-bezier(.16,1,.3,1)", now = this.sheets().get(String(si));
			mid?.remove();
			this.pageEl.removeClass("is-coming");
			this.line.removeClass("is-coming");
			for (const g of old) out.push([g, [{ transform: "none", opacity: 1 }, { transform: g.hasClass("lm-edge") ? `translateY(${g.hasClass("is-after") ? 120 : -170}px)` : "translateX(-50px)", opacity: 0 }], { duration: 200, easing: "ease-in", fill: "both" }]);
			if (now && was) {
				const top = now.y - r.top - 17, foot = now.y + now.h - r.top + 17;
				if (top > 0) out.push([this.still(layer, 0, top), [{ transform: `translateY(${-r.height * 0.6}px)`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 500, easing: IN, fill: "both" }]);
				if (foot < r.height) out.push([this.still(layer, foot, r.height), [{ transform: `translateY(${r.height * 0.6}px)`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 500, easing: IN, fill: "both" }]);
				this.pageEl.style.clipPath = `inset(${Math.max(0, top)}px 0 ${Math.max(0, r.height - foot)}px 0)`;
				out.push([this.pageEl, [{ transform: `translate(${was.x - now.x}px,${was.y - now.y}px)` }, { transform: "none" }], { duration: 460, easing: IN, fill: "both" }]);
			}
			this.pageEl.querySelectorAll(".lm-tab").forEach((t) => out.push([t, [{ opacity: 0, transform: "translateX(-24px)" }, { opacity: 1, transform: "none" }], { duration: 340, delay: 90, easing: IN, fill: "both" }]));
			out.push([this.line, [{ transform: "translateY(110px)" }, { transform: "none" }], { duration: 460, delay: 50, easing: IN, fill: "both" }]);
			out.push([this.bar.firstElementChild!, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 80, fill: "both" }]);
			return out;
		}, () => {
			this.pageEl.style.clipPath = "";
			this.pageEl.removeClass("is-coming");
			this.line.removeClass("is-coming");
			page.view.requestMeasure();
		});
	}
	/** The bar and the margins are those of the whole story again; the page follows at once, or when it is out of sight. */
	private whole(later = false): void {
		this.lone = -1;
		this.root.removeClass("is-surgery");
		this.mini.empty();
		this.page.room = { top: 96, bottom: 140 };
		if (!later) this.pageEl.removeClass("is-alone");
		else this.root.removeClass("has-mini");
		if (!later) this.restyle();
	}
	/** Moves things once the page knows where its lines are, and then puts everything where it ends. */
	private stage(layer: HTMLElement, plan: () => [Element, Keyframe[], KeyframeAnimationOptions][], done: () => void): void {
		const running: Animation[] = [];
		let frame = 0, over = false;
		const arrive = (this.arrive = () => {
			if (over) return;
			over = true;
			this.arrive = null;
			cancelAnimationFrame(frame);
			running.forEach((a) => a.cancel());
			layer.remove();
			done();
		});
		frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => {
			for (const [el, frames, how] of plan()) running.push(el.animate(frames, how));
			Promise.all(running.map((a) => a.finished)).then(arrive, () => undefined);
		})));
	}
	/** A picture of the page as it is, from one height to another. */
	private still(layer: HTMLElement, from: number, to: number): HTMLElement {
		const g = this.pageEl.cloneNode(true) as HTMLElement, high = this.root.clientHeight, st = getComputedStyle(this.root);
		g.removeClass("is-coming");
		g.addClass("is-still");
		g.querySelectorAll("[contenteditable]").forEach((e) => e.removeAttribute("contenteditable"));
		for (const v of ["--lm-top", "--lm-bot"]) g.style.setProperty(v, st.getPropertyValue(v));
		g.style.clipPath = `inset(${Math.max(0, from)}px 0 ${Math.max(0, high - to)}px 0)`;
		layer.append(g);
		g.querySelector(".cm-scroller")!.scrollTop = this.page.view.scrollDOM.scrollTop;
		return g;
	}
	private stills(els: Iterable<HTMLElement>): HTMLElement[] {
		const r = this.root.getBoundingClientRect(), out: HTMLElement[] = [];
		for (const el of els) {
			const b = el.getBoundingClientRect();
			if (!b.width || b.bottom < r.top || b.top > r.bottom) continue;
			const g = el.cloneNode(true) as HTMLElement;
			g.style.cssText = `position:absolute;left:${b.left - r.left}px;top:${b.top - r.top}px;right:auto;bottom:auto;width:${b.width}px;height:${b.height}px;max-height:none`;
			out.push(g);
		}
		return out;
	}
	private minis(): HTMLElement[] {
		return Array.from(this.mini.querySelectorAll<HTMLElement>(".lm-m"));
	}
	/** Where the titles in the margin are. */
	private tabs(): Map<string, Spot> {
		const out = new Map<string, Spot>();
		this.pageEl.querySelectorAll<HTMLElement>(".lm-tab[data-tab]").forEach((t) => {
			const b = t.getBoundingClientRect();
			out.set(t.dataset.tab!, { x: b.left, y: b.top, w: b.width, h: b.height });
		});
		return out;
	}
	private sceneName(s: LoomScene): string {
		return plainText(s.name) || (s.head < 0 ? "Opening" : "Untitled scene");
	}
	/** The last or the first sentence of a scene. */
	private sentenceOf(s: LoomScene, last: boolean): string {
		const { doc } = this.page, lines = s.notes.flatMap((n) => Array.from({ length: n.to - n.from }, (_, i) => n.from + i));
		if (last) lines.reverse();
		for (const i of lines) {
			const t = plainText(doc.line(i + 1).text);
			if (/\S/.test(t) && !isOrnament(t)) return sentence(t, last);
		}
		return "";
	}
	/** What stands around a scene that is alone. */
	private drawSurgery(words: number[][]): void {
		const { story } = this.page, si = this.lone, s = story.scenes[si];
		this.head();
		this.edges.forEach((el, i) => {
			const o = story.scenes[si + (i ? 1 : -1)], on = !!o && !o.aside, text = on ? this.sentenceOf(o, !i) : "", sig = on + "|" + (on ? this.sceneName(o) : "") + "|" + text;
			if (el.dataset.sig === sig) return;
			el.dataset.sig = sig;
			el.empty();
			el.toggleClass("is-none", !on);
			if (!on) return;
			el.setAttribute("aria-label", "Move on to " + this.sceneName(o));
			const name = el.createEl("em");
			name.createSpan({ text: this.sceneName(o) });
			this.host.icon(name.createSpan({ cls: "lm-ic" }), i ? "chevron-down" : "chevron-up");
			if (text) el.createSpan({ cls: "lm-edge-text", text });
		});
		// (a title is being written)
		if (this.mini.querySelector(".is-editing")) return;
		const { doc } = this.page, { length } = this.host.look, longest = Math.max(1, ...words[si]), top = this.mini.scrollTop;
		this.mini.empty();
		s.notes.forEach((n, ni) => {
			const name = nameOf(doc, n), card = this.mini.createDiv({ cls: "lm-m" + (name.own ? "" : " is-untitled") });
			card.dataset.at = si + "." + ni;
			if (n.color) card.dataset.color = n.color;
			card.createEl("b", { text: name.text });
			card.dataset.name = name.text;
			if (length === "line") card.createEl("u").createEl("i").parentElement!.style.width = `max(9px, ${((160 * words[si][ni]) / longest).toFixed(1)}px)`;
			else if (length === "words") card.createEl("small", { text: String(words[si][ni]) });
			this.badge(card, n);
			this.wireMini(card, [si, ni]);
		});
		this.mini.scrollTop = top;
		this.layout();
		this.mark();
	}
	/** In the bar: how long the scene is, and its name once the heading is out of sight. */
	private head(): void {
		const s = this.page.story.scenes[this.lone], words = this.counted?.words[this.lone] ?? [];
		if (!s) return;
		this.past = this.page.headOut(this.lone, this.page.room.top);
		this.title.setText(this.past ? this.sceneName(s) : "");
		this.count.setText(many(words.reduce((a, b) => a + b, 0), "word"));
	}
	/** The page goes between the two sentences, and the cards beside it. */
	private layout(): void {
		if (this.lone < 0 || !this.page) return;
		const st = this.root.style, r = this.root.getBoundingClientRect(), left = this.page.view.contentDOM.offsetLeft, width = this.page.view.contentDOM.offsetWidth, lift = this.host.lift();
		st.setProperty("--paper-x", left + "px");
		st.setProperty("--paper-w", width + "px");
		const low = r.width - left - width < this.tools.offsetWidth + 22;
		this.root.toggleClass("is-low", low);
		st.setProperty("--mini-w", Math.max(240, Math.min(300, left - 44)) + "px");
		this.fit();
		const [a, b] = this.edges, top = a.hasClass("is-none") ? 92 : a.offsetHeight + (low ? 66 : 0) + 26, bot = b.hasClass("is-none") ? lift : b.offsetHeight + lift;
		if (this.page.room.top === top + 14 && this.page.room.bottom === bot + 50) return;
		st.setProperty("--lm-top", top + "px");
		st.setProperty("--lm-bot", bot + "px");
		this.page.room = { top: top + 14, bottom: bot + 50 };
		this.page.view.requestMeasure();
	}
	/** The small cards are all one size: with room for a second line when one of the titles needs it. */
	private fit(): void {
		const all = this.minis(), top = this.mini.scrollTop;
		if (!all.length || !this.hasMini || this.mini.querySelector(".is-editing")) return;
		const names = all.map((m) => m.querySelector("b")!);
		const own = names.filter((_, i) => !all[i].hasClass("is-untitled"));
		all.forEach((m) => m.removeClass("is-two"));
		const two = own.some((b) => b.scrollWidth > b.clientWidth);
		all.forEach((m, i) => {
			m.toggleClass("is-two", two);
			if (!m.hasClass("is-untitled")) return;
			// (the first words of a note without a title)
			const text = m.dataset.name ?? "", most = two ? 44 : 22, begins = text.length < most + 4 ? "" : new RegExp(`^.{0,${most}}(?=\\s)`).exec(text)?.[0];
			names[i].setText(begins ? begins.replace(/[\s,;:.…]+$/, "") + "…" : text);
		});
		// what is still too long is said when the mouse is on it
		const cut = own.map((b) => b.scrollHeight > b.clientHeight + 2 || b.scrollWidth > b.clientWidth);
		own.forEach((b, i) => (cut[i] ? b.setAttribute("aria-label", b.textContent ?? "") : b.removeAttribute("aria-label")));
		this.mini.scrollTop = top;
	}
	private wireMini(card: HTMLElement, at: At): void {
		card.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.noteMenu(e, at, false);
		});
		card.addEventListener("pointerdown", (e) => {
			if (e.button || (e.target as HTMLElement).isContentEditable) return;
			e.preventDefault(); // the cursor stays in the text
			let to = -1;
			const slot = createDiv({ cls: "lm-slot" });
			this.hold(e, card, {
				start: () => card.addClass("is-held"),
				move: (_x, y) => {
					let far = Infinity;
					const all = this.minis();
					all.forEach((m, i) => {
						const b = m.getBoundingClientRect();
						for (const [yy, t] of [[b.top - 4, i], [b.bottom + 4, i + 1]] as const) {
							if (Math.abs(yy - y) >= far) continue;
							far = Math.abs(yy - y);
							to = t;
							m.append(slot);
							slot.toggleClass("is-below", t > i);
						}
					});
				},
				drop: () => {
					if (to >= 0 && this.do(moveNote(this.page.story, linesOf(this.page.doc), at, [at[0], to]))) this.seek(this.page.at);
				},
				end: () => {
					slot.remove();
					card.removeClass("is-held");
				},
				click: () => this.seek(at),
			}, this.mini, 40);
		});
	}
	private seek(at: At | null): void {
		const n = at && this.page.story.scenes[at[0]]?.notes[at[1]];
		if (n) this.page.glide(n.from < n.to ? n.from : Math.max(0, n.mark), this.page.room.top + 46, !!reduced?.matches);
	}
	/** Stands while one view turns into another: puts everything where it ends at once. */
	private arrive: (() => void) | null = null;
	private leave(old: HTMLElement): void {
		old.removeClass("is-leaving");
		if (this.lone < 0 && this.page.alone >= 0) {
			this.pageEl.removeClass("is-alone");
			this.restyle();
			this.page.only(-1, this.page.view.state.selection.main.head, 300);
		}
		if (old !== this.pageEl && old !== this.cards) old.remove();
	}
	/** Where the sheets of the scenes are, in the two views that have them. */
	private sheets(): Map<string, Spot> {
		const out = new Map<string, Spot>(), r = this.root.getBoundingClientRect();
		if (this.mode === "titles") return out;
		for (const el of Array.from(this.mode === "full" ? this.pageEl.querySelectorAll<HTMLElement>(".lm-sheet") : this.cards.querySelectorAll<HTMLElement>(".lm-peek"))) {
			const b = el.getBoundingClientRect();
			if (b.bottom > r.top && b.top < r.bottom) out.set(el.dataset.k?.slice(1) ?? el.dataset.scene!, { x: b.left, y: b.top, w: b.width, h: b.height });
		}
		return out;
	}
	/** Where the notes in sight are, whichever way they are shown. */
	private spots(): Map<string, Spot> {
		if (this.mode === "full" && !this.hasMini) return this.page.places();
		const out = new Map<string, Spot>(), r = this.root.getBoundingClientRect();
		for (const el of Array.from((this.hasMini ? this.mini : this.cards).querySelectorAll<HTMLElement>("[data-at]:not(.lm-smear)"))) {
			const b = el.getBoundingClientRect();
			if (b.bottom < r.top || !b.width) continue;
			if (b.top > r.bottom) break;
			out.set(el.dataset.at!, { x: b.left, y: b.top, w: b.width, h: b.height });
		}
		return out;
	}
	/** The note with the cursor, if it is in sight, or else the one in the middle. */
	private looked(spots: Map<string, Spot>, r: DOMRect): At | null {
		const { at } = this.page, mid = r.top + r.height * 0.45;
		const own = at && spots.get(at.join("."));
		if (!spots.size || (own && own.y + own.h > r.top + 90 && own.y < r.bottom - 130)) return at;
		let best: At | null = null, far = Infinity;
		spots.forEach((s, key) => {
			const d = Math.max(0, s.y - mid, mid - s.y - s.h);
			if (d < far) (far = d), (best = key.split(".").map(Number) as At);
		});
		return best;
	}
	/** The paper of each note in sight goes from where it was to where it is now, while one text gives way to the other. */
	private travel(notes: Map<string, Spot>, sheets: Map<string, Spot>, old: HTMLElement, now: HTMLElement, edges: HTMLElement[] | null = null): void {
		if (reduced?.matches) return this.leave(old);
		now.addClass("is-coming");
		const layer = createDiv({ cls: "lm-moving" }), running: Animation[] = [];
		this.root.prepend(layer);
		const away = edges?.length ? this.root.createDiv({ cls: "lm-ghosts is-over" }) : null;
		edges?.forEach((e) => away!.append(e));
		let frame = 0, over = false;
		const arrive = (this.arrive = () => {
			if (over) return;
			over = true;
			this.arrive = null;
			cancelAnimationFrame(frame);
			running.forEach((a) => a.cancel());
			layer.remove();
			away?.remove();
			now.removeClass("is-coming");
			this.leave(old);
		});
		const go = () => {
			// a page and its shorter self are the same sheets; cards are cut out of them, or put together again
			const whole = this.mode !== "titles" && sheets.size > 0, from = whole ? sheets : notes, to = whole ? this.sheets() : this.spots(), r = this.root.getBoundingClientRect(), ease = "cubic-bezier(.22,.8,.24,1)";
			// (of a note longer than the window, only what is in sight moves)
			const clip = (s: Spot) => {
				const y = Math.max(r.top - 60, s.y), foot = Math.min(r.bottom + 60, s.y + s.h);
				return { x: s.x - r.left, y: y - r.top, w: s.w, h: Math.max(1, foot - y) };
			};
			let n = 0;
			to.forEach((spot, key) => {
				const start = from.get(key);
				if (!start || n++ > 40) return;
				const a = clip(start), b = clip(spot), el = layer.createDiv(), color = whole ? "" : this.cardAt(key.split(".").map(Number) as At)?.dataset.color;
				if (color) el.dataset.color = color;
				el.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
				running.push(el.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${a.w / b.w},${a.h / b.h})` }, { transform: "none" }], { duration: 280, easing: ease, fill: "both" }));
			});
			for (const e of edges ?? []) running.push(e.animate([{ transform: "none" }, { transform: `translateY(${e.hasClass("is-after") ? 130 : -180}px)` }], { duration: 200, easing: "ease-in", fill: "both" }));
			running.push(old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: "ease-out", fill: "both" }));
			const last = now.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 190, delay: 80, easing: "ease-out", fill: "both" });
			running.push(last);
			now.removeClass("is-coming");
			last.finished.then(arrive, () => undefined);
		};
		// the page needs a moment to know where its lines are
		frame = requestAnimationFrame(() => (frame = requestAnimationFrame(go)));
	}
	/** The light part of the switch slides to the word chosen. */
	private thumb(measure = false): void {
		if (measure) this.segs.forEach((b, id) => this.at.set(id, [b.offsetLeft, b.offsetWidth]));
		const [x, w] = this.at.get(this.mode) ?? [0, 0], seg = this.segs.get(this.mode)?.parentElement;
		seg?.style.setProperty("--x", x + "px");
		seg?.style.setProperty("--w", w + "px");
	}
	private at = new Map<LoomMode, [number, number]>();
	private remember(): void {
		if (this.cover) return; // (the place to go on to)
		this.host.remember(this.lone >= 0 ? this.back : this.mode, this.page.doc.lineAt(this.page.view.state.selection.main.head).number - 1);
	}
	private changed(): void {
		if (!this.page) return;
		this.undoBtn.toggleClass("is-off", !this.page.canUndo);
		this.dressUp();
		// (undoing something elsewhere in the story goes there)
		if (this.lone >= 0 && this.page.alone !== this.lone) {
			this.lone = this.page.alone;
			if (this.lone < 0) {
				this.whole();
				this.segs.forEach((b, id) => b.toggleClass("is-on", id === this.mode));
			}
			this.draw();
		}
		// (a click beside the page only takes the cursor's light away)
		const { doc } = this.page, { head } = this.page.view.state.selection.main;
		if (this.was?.doc !== doc || this.was.head !== head) {
			this.reading = this.page.at?.[0] ?? -1;
			this.asked = null;
		}
		this.was = { doc, head };
		this.mark();
		window.clearTimeout(this.later);
		this.later = window.setTimeout(() => {
			this.draw();
			this.remember();
		}, this.mode === "full" ? 350 : 0);
	}
	private textOf(n: LoomNote): string {
		const out: string[] = [];
		for (let i = n.from; i < n.to; i++) out.push(plainText(this.page.doc.line(i + 1).text));
		return out.join("\n");
	}
	private draw(): void {
		const { story, doc } = this.page;
		if (this.counted?.doc !== doc) this.counted = { doc, words: story.scenes.map((s) => s.notes.map((n) => countWords(this.textOf(n)))) };
		const { words } = this.counted;
		const total = story.scenes.reduce((t, s, i) => (s.aside ? t : t + words[i].reduce((a, b) => a + b, 0)), 0);
		if (this.lone >= 0) return this.drawSurgery(words);
		this.title.setText(plainText(story.title >= 0 ? story.name : this.name) || "Untitled");
		this.count.setText(many(total, "word"));
		// (only what has changed is drawn anew: a long story has thousands of notes)
		const width = this.root.clientWidth;
		if (nestOf(story).nested) this.reading = this.seeing();
		if (this.lined?.doc !== doc || this.lined.width !== width) this.drawLine(words);
		else this.mark();
		if (this.mode === "full" || (this.drawn === this.mode && this.drawnDoc === doc)) return;
		this.drawn = this.mode;
		this.drawnDoc = doc;
		const top = this.cards.scrollTop;
		this.cards.empty();
		if (this.mode === "titles") this.drawTitles(words);
		else this.drawPeek();
		this.paintCards();
		this.cards.scrollTop = top;
		this.dim();
	}
	/** Paint on the page round the cards, where nothing else is. */
	private paintCards(): void {
		this.cards.querySelector(".lm-paint")?.remove();
		const { theme } = this;
		if (!theme || this.mode === "full") return;
		const box = this.cards.getBoundingClientRect(), width = this.cards.clientWidth, layer = createDiv({ cls: "lm-paint" });
		const place = (el: Element): Box => {
			const b = el.getBoundingClientRect(), top = this.cards.scrollTop - box.top;
			return { left: b.left - box.left, right: b.right - box.left, top: b.top + top, bottom: b.bottom + top };
		};
		if (this.mode === "titles") {
			const rows: { top: number; bottom: number; end: number; widest: number }[] = [];
			this.cards.querySelectorAll(".lm-row").forEach((row) => {
				const cards = row.querySelectorAll(".lm-card"), end = cards[cards.length - 1], b = place(end ?? row);
				rows.push({ top: b.top, bottom: b.bottom, end: end ? b.right : width, widest: Math.max(...Array.from(cards, (c) => place(c).right)) });
			});
			const foot = rows.length ? rows[rows.length - 1].bottom + 30 : 0;
			for (const l of layRows(theme, width, rows, foot)) hang(layer, l);
		} else {
			const used: Lain[] = [];
			this.cards.querySelectorAll(".lm-peek").forEach((sheet, si) => {
				const b = place(sheet), taken = Array.from(sheet.querySelectorAll(".lm-tab, .lm-badge, .lm-scene-name"), place);
				for (let y = b.top + 60 + 260 * chance(si, 21), j = 0; y < b.bottom - 80; y += 620 + 360 * chance(si, j, 22), j++) {
					const one = chance(si, j, 23) < 0.56, near = tooNear(used, y);
					if (!near) continue;
					for (const right of [one, !one]) {
						const got = lay(theme.smears, right, right ? width - b.right : b.left, width, y, b.bottom, taken, near, si, j);
						if (!got) continue;
						used.push({ smear: got.smear, y: got.top });
						hang(layer, got);
						break;
					}
				}
			});
		}
		this.cards.prepend(layer);
	}

	// --- the timeline ---

	/** The scene looked at. */
	private seeing(): number {
		return this.mode === "full" ? this.page.seeing() : (this.looked(this.spots(), this.root.getBoundingClientRect())?.[0] ?? -1);
	}
	/** The timeline goes along with whoever scrolls into another part. */
	private follow(): void {
		this.trail = 0;
		if (this.lone >= 0 || !this.lined) return;
		const { asked } = this;
		this.reading = this.seeing();
		if (asked && Date.now() < asked.till) asked.near = this.reading;
		else if (asked && asked.near !== this.reading) this.asked = null;
		this.mark();
	}
	/** The scene whose sections the timeline shows side by side; -1 is the story itself, which is all there is where nothing stands in anything. */
	private get row(): number {
		const nest = nestOf(this.page.story);
		return !nest.nested ? -1 : this.asked ? this.asked.row : rowFor(nest, this.reading);
	}
	private ask1(row: number, wait = 0): void {
		this.asked = { row, near: this.reading, till: Date.now() + wait };
		this.mark();
	}
	private drawLine(words: number[][]): void {
		const { story, doc } = this.page, nest = nestOf(story), up = this.row, turned = !!this.lined && this.lined.row !== up;
		this.lined = { doc, width: this.root.clientWidth, row: up };
		// each scene stands for all that is in it; the text a part begins with has a place of its own before its sections
		const own = up >= 0 && words[up].some((n) => n) ? [{ si: up, end: up + 1 }] : [];
		const shown = [...own, ...inside(nest, up).map((si) => ({ si, end: nest.end[si] }))];
		const counts = shown.flatMap(({ si, end }) => words.slice(si, end).flat()), total = counts.length || 1;
		const all = counts.reduce((a, b) => a + b, 0) || 1;
		const room = Math.max(300, this.root.clientWidth - 260), gap = total > 120 ? 1 : total > 60 ? 2 : 4, least = total > 120 ? 2 : total > 60 ? 3 : 5;
		const k = Math.min(0.4, Math.max(0.002, (room - total * gap) / all));
		const keep = turned ? 0 : this.line.scrollLeft;
		this.line.empty();
		const row = this.line.createDiv({ cls: "lm-scenes" + (turned ? " is-turned" : "") });
		row.style.setProperty("--gap", gap + "px");
		if (up >= 0) {
			const back = row.createDiv({ cls: "lm-up", attr: { "aria-label": "One level up" } });
			back.createSpan({ text: plainText(story.scenes[up].name) || "Untitled scene" });
			back.addEventListener("click", () => this.ask1(nest.up[up]));
		}
		for (const { si, end } of shown) {
			const s = story.scenes[si], el = row.createDiv({ cls: "lm-scene" + (s.aside ? " is-aside" : "") });
			el.dataset.s = String(si);
			el.dataset.end = String(end);
			const name = el.createSpan({ text: s.head < 0 || si === up ? "Opening" : plainText(s.name) || "Untitled scene" });
			const d = el.createDiv();
			if (s.aside) d.setText(many(s.notes.length, "note"));
			else
				for (let i = si; i < end; i++)
					story.scenes[i].notes.forEach((n, ni) => {
						const u = d.createEl("u");
						u.dataset.n = i + "." + ni;
						u.style.width = Math.max(least, Math.round(words[i][ni] * k)) + "px";
						if (i > si && !ni) u.addClass("is-next");
						if (n.color) u.dataset.color = n.color;
						u.setAttribute("aria-label", nameOf(doc, n).text);
					});
			if (!s.aside)
				el.addEventListener("contextmenu", (e) => {
					e.preventDefault();
					if (name.isContentEditable) return;
					const open = s.head < 0 || si === up;
					this.host.menu(e, [{ title: open ? "Give it a name" : "Rename", icon: "pencil", section: "loom", run: () => this.editPill(name, si, si === up) }], false);
				});
			el.addEventListener("click", (e) => {
				if (name.isContentEditable) return;
				const u = (e.target as HTMLElement).closest<HTMLElement>("u"), [i, ni] = u ? u.dataset.n!.split(".").map(Number) : [si, 0];
				const to = story.scenes[i], n = to.notes[ni], into = si !== up && holds(nest, si);
				// (who is in there already only wants to see it from nearer)
				if (into && !u && this.reading >= si && this.reading < end) return this.ask1(si);
				if (this.mode === "full") return this.page.goTo(u && n ? n.from : to.head >= 0 ? to.head : to.from);
				(u ? this.cardAt([i, ni]) : this.cards.querySelector(`[data-scene="${i}"]`))?.scrollIntoView({ block: "center", behavior: "smooth" });
				if (nest.nested) this.ask1(rowFor(nest, i), 900);
			});
		}
		this.line.scrollLeft = keep;
		this.point();
	}
	/** Show on the timeline where the cursor is. */
	private mark(): void {
		// (what has been written since is drawn when the writer pauses)
		if (this.lone < 0 && this.lined && this.counted?.doc === this.page?.doc && this.lined.row !== this.row) this.drawLine(this.counted!.words);
		else this.point();
	}
	/** A longer row than fits goes sideways by the wheel. */
	private rollLine(e: WheelEvent): void {
		const el = this.line, most = el.scrollWidth - el.clientWidth;
		if (most <= 0 || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
		e.preventDefault();
		const by = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? el.clientWidth : 1), now = Date.now();
		// (the notches of a wheel add up while the row is still on its way)
		const from = this.rolled && now - this.rolled.at < 300 ? this.rolled.to : el.scrollLeft, to = Math.max(0, Math.min(most, from + by));
		this.rolled = { to, at: now };
		el.scrollTo({ left: to, behavior: Math.abs(by) < 40 || reduced?.matches ? "auto" : "smooth" });
	}
	private rolled: { to: number; at: number } | null = null;
	/** The scene last brought into sight on the timeline: whoever scrolls it away from there has reasons. */
	private shown = "";
	private point(): void {
		const at = this.page?.at;
		this.line.querySelectorAll(".is-here").forEach((e) => e.removeClass("is-here"));
		if (!at) return;
		if (this.lone >= 0) {
			this.minis().forEach((m, i) => {
				const on = at[0] === this.lone && at[1] === i, fill = m.querySelector<HTMLElement>("u i");
				if (on && !m.hasClass("is-here")) m.scrollIntoView({ block: "nearest" });
				m.toggleClass("is-here", on);
				if (fill) fill.style.width = (on ? this.page.into * 100 : 0) + "%";
			});
			return;
		}
		const el = Array.from(this.line.querySelectorAll<HTMLElement>(".lm-scene")).find((x) => at[0] >= +x.dataset.s! && at[0] < +x.dataset.end!);
		el?.addClass("is-here");
		el?.querySelector(`[data-n="${at.join(".")}"]`)?.addClass("is-here");
		const left = this.line.querySelector<HTMLElement>(".lm-up")?.offsetWidth ?? 0;
		const here = el ? (this.lined?.row ?? -1) + "/" + el.dataset.s + "/" + at[0] : "";
		if (here === this.shown) return;
		this.shown = here;
		if (el && (el.offsetLeft < this.line.scrollLeft + left || el.offsetLeft + el.offsetWidth > this.line.scrollLeft + this.line.clientWidth)) this.line.scrollLeft = el.offsetLeft - 60 - left;
	}

	// --- cards ---

	private cardAt(at: At): HTMLElement | null {
		return this.cards.querySelector<HTMLElement>(`[data-at="${at.join(".")}"]`);
	}
	private do(move: Move | null, say = "", cursor?: { was: number }): boolean {
		const done = this.page.do(move, false, cursor);
		this.changed();
		if (this.lone >= 0) this.draw();
		if (done && say) this.host.say(say, () => this.undo());
		return done;
	}
	private change(edits: LineEdit[]): void {
		this.page.change(edits);
		this.changed();
	}
	private open1(at: At): void {
		const n = this.page.story.scenes[at[0]]?.notes[at[1]];
		if (!n) return;
		this.setMode("full", at);
	}

	private drawTitles(words: number[][]): void {
		const { story, doc } = this.page, { length } = this.host.look;
		const longest = Math.max(1, ...words.flat());
		story.scenes.forEach((s, si) => {
			const row = this.cards.createDiv({ cls: "lm-row" + (s.aside ? " is-aside" : "") });
			row.dataset.scene = String(si);
			this.sceneHead(row, si, s.aside ? "Not in the story" : many(words.slice(si, nestOf(story).end[si]).flat().reduce((a, b) => a + b, 0), "word"));
			const grid = row.createDiv({ cls: "lm-grid" });
			s.notes.forEach((n, ni) => {
				const name = nameOf(doc, n), card = grid.createDiv({ cls: "lm-card" + (name.own ? "" : " is-untitled") });
				card.dataset.at = si + "." + ni;
				if (n.color) card.dataset.color = n.color;
				card.createEl("b", { text: name.text });
				// the longest leaves room for a count of comments, so that all of them stay true to each other
				if (length === "line") card.createEl("u").style.width = `max(5px, ${Math.min(words[si][ni] * 1.2, (100 * words[si][ni]) / longest).toFixed(1)}px)`;
				else if (length === "words") card.createEl("small", { text: String(words[si][ni]) });
				this.badge(card, n);
				this.wire(card, [si, ni]);
			});
			const add = grid.createEl("button", { cls: "lm-add", attr: { "aria-label": s.aside ? "Add a note set aside" : "Add a note to this scene" } });
			this.host.icon(add, "plus");
			add.addEventListener("click", () => {
				const st = this.page.story;
				if (this.do(addNote(st, linesOf(this.page.doc), [si, st.scenes[si].notes.length]))) {
					this.setMode("full", this.page.at);
				}
			});
		});
		this.newScene();
	}
	/** How many comments are open in a note. */
	private badge(card: HTMLElement, n: LoomNote): void {
		const open = this.host.look.comments === "off" ? 0 : this.page.openIn(n.from, n.to);
		if (!open) return;
		const b = card.createSpan({ cls: "lm-badge", attr: { "aria-label": many(open, "comment") } });
		this.host.icon(b, "message-square");
		if (open > 1) b.createSpan({ text: String(open) });
	}
	private newScene(): void {
		const at = this.page.story.scenes.findIndex((s) => s.aside), b = createEl("button", { cls: "lm-new" });
		this.host.icon(b.createSpan({ cls: "lm-ic" }), "plus");
		b.createSpan({ text: "New scene" });
		b.addEventListener("click", () => {
			const { story } = this.page, to = story.scenes.findIndex((s) => s.aside);
			const where = to < 0 ? story.scenes.length : to;
			if (this.do(addScene(story, where, ""))) window.setTimeout(() => this.editScene(where), 30);
		});
		if (at >= 0) this.cards.insertBefore(b, this.cards.querySelector(`[data-scene="${at}"]`));
		else this.cards.append(b);
	}
	private sceneHead(row: HTMLElement, si: number, small: string): void {
		const s = this.page.story.scenes[si], h = row.createDiv({ cls: "lm-head" }), nest = nestOf(this.page.story);
		if (nest.nested && !s.aside) row.dataset.depth = String(Math.min(3, nest.depth[si]));
		const name = h.createDiv({ cls: "lm-scene-name", text: plainText(s.name) || (s.head < 0 ? "Before the first scene" : "Untitled scene") });
		if (!s.name) name.addClass("is-none");
		if (small) h.createEl("small", { text: small });
		name.addEventListener("click", () => this.editScene(si));
		if (!s.aside) {
			const b = this.button(h, SCALPEL, "Surgery", () => this.surgery(si), "Surgery");
			b.addClass("lm-knife");
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
		}
		h.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.sceneMenu(e, si);
		});
		if (s.head >= 0) this.dragScene(h, row, si);
	}
	private editScene(si: number): void {
		const el = this.cards.querySelector<HTMLElement>(`[data-scene="${si}"] .lm-scene-name`), s = this.page.story.scenes[si];
		if (!el || !s) return;
		this.write(el, plainText(s.name), "Name of the scene", (text) => this.change(renameScene(this.page.story, linesOf(this.page.doc), si, escapeText(text.trim(), false))));
	}
	/** A name written on the timeline. What a part begins with gets a heading that way. */
	private editPill(el: HTMLElement, si: number, opening: boolean): void {
		const { story, doc } = this.page, s = story.scenes[si];
		if (!s || !el.isConnected) return;
		this.write(el, opening ? "" : plainText(s.name), "Name", (text) => {
			const name = escapeText(text.trim(), false);
			this.change(opening ? nameOpening(story, si, name) : renameScene(story, linesOf(doc), si, name));
		});
		el.addEventListener("blur", () => ((this.lined = null), this.draw()), { once: true });
	}
	private editCard(at: At): void {
		const card = this.lone >= 0 ? this.minis()[at[1]] : this.cardAt(at), el = card?.querySelector<HTMLElement>("b"), n = this.page.story.scenes[at[0]]?.notes[at[1]];
		if (!el || !n) return;
		el.closest(".is-untitled")?.removeClass("is-untitled");
		this.write(el, n.title, "Title", (text) => this.change(setTitle(this.page.story, at, text)));
	}
	/** Write a name where it stands. */
	private write(el: HTMLElement, text: string, hint: string, done: (text: string) => void): void {
		if (el.isContentEditable) return;
		const doc = this.page.doc;
		el.setText(text);
		el.dataset.hint = hint;
		el.addClass("is-editing");
		el.contentEditable = "plaintext-only";
		el.focus();
		const r = document.createRange();
		r.selectNodeContents(el);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(r);
		const ac = new AbortController();
		const end = (keep: boolean) => {
			ac.abort();
			el.contentEditable = "false";
			const now = el.textContent ?? "";
			this.drawn = "";
			// (a change from another device in the meantime: the place may be another's now)
			if (keep && now !== text && this.page.doc.eq(doc)) done(now);
			el.removeClass("is-editing");
			this.changed();
			if (this.lone >= 0) this.draw();
		};
		el.addEventListener("blur", () => end(true), ac);
		el.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key !== "Enter" && e.key !== "Escape") return;
			e.preventDefault();
			end(e.key === "Enter");
			if (this.lone >= 0 || this.mode === "full") this.page.view.contentDOM.focus({ preventScroll: true });
			else this.root.focus({ preventScroll: true });
		}, ac);
	}

	private drawPeek(): void {
		const { story, doc } = this.page;
		story.scenes.forEach((s, si) => {
			const sheet = this.cards.createDiv({ cls: "lm-peek" + (s.aside ? " is-aside" : "") });
			sheet.dataset.scene = String(si);
			this.sceneHead(sheet, si, s.aside ? "Not in the story" : "");
			s.notes.forEach((n, ni) => {
				const el = sheet.createDiv({ cls: "lm-peek-note" });
				el.dataset.at = si + "." + ni;
				if (n.title || n.color) {
					const t = el.createDiv({ cls: "lm-tab", text: n.title });
					if (n.color) t.dataset.color = n.color;
				}
				const text = this.textOf(n).split("\n").filter((l) => l.trim());
				el.createDiv({ cls: "lm-peek-text" + (text.length ? "" : " is-none"), text: text.length ? text.slice(0, 4).join("\n").slice(0, 700) : "Nothing written yet" });
				this.badge(el, n);
				this.wire(el, [si, ni]);
			});
			void doc;
		});
		this.newScene();
	}

	/** Click opens it on the page, dragging moves it. */
	private wire(card: HTMLElement, at: At): void {
		card.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.noteMenu(e, at, false);
		});
		card.addEventListener("pointerdown", (e) => {
			if (e.button || (e.target as HTMLElement).isContentEditable) return;
			const peek = this.mode === "peek";
			let slot: HTMLElement | null = null, to: At | null = null;
			this.hold(e, card, {
				start: () => {
					slot = createDiv({ cls: peek ? "lm-slot is-on" : "lm-hole" });
					card.addClass(peek ? "is-held" : "is-out");
				},
				move: (x, y) => {
					to = peek ? this.nearNote(x, y, slot!) : this.nearCell(x, y, at, slot!);
				},
				drop: () => to && this.do(moveNote(this.page.story, linesOf(this.page.doc), at, to)),
				end: () => {
					slot?.remove();
					card.removeClass("is-out", "is-held");
				},
				click: () => this.open1(at),
			});
		});
	}
	private nearCell(x: number, y: number, at: At, slot: HTMLElement): At | null {
		let best: HTMLElement | null = null, far = Infinity;
		this.cards.querySelectorAll<HTMLElement>(".lm-grid").forEach((g) => {
			const r = g.getBoundingClientRect(), d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
			if (d < far) (far = d), (best = g);
		});
		const grid = best as HTMLElement | null;
		if (!grid) return null;
		const s = +grid.parentElement!.dataset.scene!, r = grid.getBoundingClientRect(), cs = getComputedStyle(grid);
		const cols = cs.gridTemplateColumns.split(" ").length, gap = parseFloat(cs.columnGap) || 9, w = (r.width + gap) / cols, h = (parseFloat(cs.gridAutoRows) || 112) + gap;
		const col = Math.max(0, Math.min(cols - 1, Math.floor((x - r.left) / w))), row = Math.max(0, Math.floor((y - r.top) / h));
		const cards = Array.from(grid.querySelectorAll<HTMLElement>(".lm-card:not(.is-out)"));
		const i = Math.min(cards.length, row * cols + col), before = cards[i] ?? grid.querySelector(".lm-add");
		if (slot.nextElementSibling !== before || slot.parentElement !== grid) grid.insertBefore(slot, before);
		return [s, s === at[0] && i >= at[1] ? i + 1 : i];
	}
	private nearNote(_x: number, y: number, slot: HTMLElement): At | null {
		const spots: { y: number; at: At; el: HTMLElement; after: boolean }[] = [];
		this.cards.querySelectorAll<HTMLElement>(".lm-peek").forEach((sheet) => {
			const s = +sheet.dataset.scene!, notes = Array.from(sheet.querySelectorAll<HTMLElement>(".lm-peek-note"));
			notes.forEach((n, i) => {
				const r = n.getBoundingClientRect();
				spots.push({ y: r.top, at: [s, i], el: n, after: false });
				if (i === notes.length - 1) spots.push({ y: r.bottom, at: [s, i + 1], el: n, after: true });
			});
			if (!notes.length) spots.push({ y: sheet.getBoundingClientRect().bottom, at: [s, 0], el: sheet.lastElementChild as HTMLElement, after: true });
		});
		spots.sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y));
		const b = spots[0];
		if (!b) return null;
		b.el.append(slot);
		slot.toggleClass("is-below", b.after);
		return b.at;
	}
	private dragScene(h: HTMLElement, row: HTMLElement, si: number): void {
		h.addEventListener("pointerdown", (e) => {
			if (e.button || (e.target as HTMLElement).isContentEditable) return;
			let to = -1;
			const slot = createDiv({ cls: "lm-slot is-on is-wide" });
			this.hold(e, h, {
				start: () => row.addClass("is-held"),
				move: (_x, y) => {
					const rows = Array.from(this.cards.querySelectorAll<HTMLElement>("[data-scene]"));
					let far = Infinity;
					rows.forEach((r, i) => {
						const b = r.getBoundingClientRect();
						for (const [yy, t] of [[b.top - 10, i], [b.bottom + 10, i + 1]] as const) {
							if (Math.abs(yy - y) >= far || (this.page.story.scenes[t]?.head ?? 0) < 0 || !fits(this.page.story, si, t)) continue;
							far = Math.abs(yy - y);
							to = t;
							r.append(slot);
							slot.toggleClass("is-below", t > i);
						}
					});
				},
				drop: () => to >= 0 && this.do(moveScene(this.page.story, linesOf(this.page.doc), si, to)),
				end: () => {
					slot.remove();
					row.removeClass("is-held");
				},
			});
		});
	}
	private hold(e: PointerEvent, el: HTMLElement, on: { start(): void; move(x: number, y: number): void; drop(): void; end(): void; click?(): void }, scroller = this.cards, edge = 130): void {
		const from = { x: e.clientX, y: e.clientY }, box = el.getBoundingClientRect(), doc = this.page.doc, ac = new AbortController();
		let ghost: HTMLElement | null = null, last = from, roll = 0;
		const place = () => {
			const r = this.root.getBoundingClientRect();
			ghost!.style.left = last.x - r.left - (from.x - box.left) + "px";
			ghost!.style.top = last.y - r.top - (from.y - box.top) + "px";
			on.move(last.x, last.y);
		};
		const step = () => {
			const r = scroller.getBoundingClientRect(), up = r.top + edge - last.y, down = last.y - (r.bottom - edge);
			const by = up > 0 ? -Math.min(24, up / 5) : down > 0 ? Math.min(24, down / 5) : 0;
			if (by) {
				scroller.scrollTop += by;
				on.move(last.x, last.y);
			}
			roll = requestAnimationFrame(step);
		};
		window.addEventListener("pointermove", (m) => {
			last = { x: m.clientX, y: m.clientY };
			if (!ghost) {
				if (Math.hypot(last.x - from.x, last.y - from.y) < 5) return;
				ghost = el.cloneNode(true) as HTMLElement;
				ghost.addClass("is-lifted");
				ghost.style.width = box.width + "px";
				ghost.style.maxHeight = "220px";
				this.root.append(ghost);
				this.root.addClass("is-dragging");
				on.start();
				roll = requestAnimationFrame(step);
			}
			place();
		}, ac);
		const end = (drop: boolean) => {
			ac.abort();
			cancelAnimationFrame(roll);
			if (!ghost) return drop && on.click?.();
			ghost.remove();
			this.root.removeClass("is-dragging");
			on.end();
			if (drop && this.page.doc.eq(doc)) on.drop();
		};
		window.addEventListener("pointerup", () => end(true), ac);
		window.addEventListener("pointercancel", () => end(false), ac);
		window.addEventListener("keydown", (k) => {
			if (k.key !== "Escape" || !ghost) return;
			k.preventDefault();
			k.stopPropagation();
			end(false);
		}, { signal: ac.signal, capture: true });
	}

	// --- menus ---

	noteMenu(e: MouseEvent, at: At | null, text: boolean): void {
		const items: MenuItem[] = [], { page } = this, scene = at && page.story.scenes[at[0]], n = at && scene && scene.notes[at[1]];
		if (n && at && scene) {
			const add = (title: string, icon: string, run: () => void, warning = false) => items.push({ title, icon, run, warning, section: "loom" });
			if (text) {
				if (page.canComment) add("Comment", "message-square-plus", () => page.comment());
				add("Start a new scene here", "heading", () => page.sceneHere());
			}
			add(n.title ? "Change title" : "Add title", "pencil", () => (this.mode === "titles" || this.hasMini ? this.editCard(at) : this.mode === "full" ? page.editTitle(at) : (this.setMode("full", at), page.editTitle(at))));
			add("Colour", "palette", () => this.colours(e, at));
			if (at[1] > 0) add("Join to the note above", "fold-vertical", () => this.do(joinNote(page.story, linesOf(page.doc), at)));
			if (!scene.aside) add("Set aside", "archive", () => this.do(setAside(page.story, linesOf(page.doc), at), "Set aside, at the end of the story.", this.lone >= 0 ? { was: page.doc.line(Math.max(1, (n.mark < 0 ? n.from : n.mark) + 1)).from } : undefined));
			add("Delete note", "trash-2", () => this.do(removeNote(page.story, at), "Note deleted."), true);
		}
		if (at && scene && text && at[1] < 0) this.sizes(items, at[0], true);
		if (items.length || text) this.host.menu(e, items, text);
	}
	/** A heading smaller than the one above it stands inside it. */
	private sizes(items: MenuItem[], si: number, keys: boolean): void {
		for (const by of [1, -1] as const) {
			if (!resize(this.page.story, si, by).set.length) continue;
			const title = (by > 0 ? "Smaller heading" : "Bigger heading") + (keys ? (by > 0 ? " (Tab)" : " (Shift+Tab)") : "");
			items.push({ title, icon: by > 0 ? "a-arrow-down" : "a-arrow-up", section: "loom", run: () => (this.page.size(si, by), this.changed()) });
		}
	}
	private sceneMenu(e: MouseEvent, si: number): void {
		const { page } = this, s = page.story.scenes[si], items: MenuItem[] = [];
		const add = (title: string, icon: string, run: () => void) => items.push({ title, icon, run, section: "loom" });
		add("Rename", "pencil", () => this.editScene(si));
		this.sizes(items, si, false);
		if (!s.aside) add("New scene above", "plus", () => this.do(addScene(page.story, si, "")) && window.setTimeout(() => this.editScene(si), 30));
		if (!s.aside && s.head >= 0 && si > 0) add("Join to the scene above", "fold-vertical", () => this.change(joinScene(page.story, si)));
		this.host.menu(e, items, false);
	}

	// --- things that float ---

	private float(cls: string, place: (el: HTMLElement) => void, fill: (el: HTMLElement) => void): void {
		this.pop?.close();
		const el = this.root.createDiv({ cls: "lm-pop " + cls }), ac = new AbortController();
		fill(el);
		place(el);
		const close = () => {
			ac.abort();
			el.remove();
			if (this.pop?.el === el) this.pop = null;
		};
		this.pop = { el, close };
		window.setTimeout(() => window.addEventListener("pointerdown", (e) => !el.contains(e.target as Node) && close(), { signal: ac.signal, capture: true }));
	}
	private colours(e: MouseEvent, at: At): void {
		const r = this.root.getBoundingClientRect();
		this.float("lm-colours", (el) => {
			el.style.left = Math.max(8, Math.min(r.width - el.offsetWidth - 8, e.clientX - r.left)) + "px";
			el.style.top = Math.max(8, Math.min(r.height - el.offsetHeight - 8, e.clientY - r.top)) + "px";
		}, (el) => {
			const n = this.page.story.scenes[at[0]]?.notes[at[1]];
			for (const c of ["", ...LOOM_COLORS]) {
				const b = el.createEl("button", { cls: "lm-dot" + ((n?.color ?? "") === c ? " is-on" : ""), attr: { "aria-label": c ? c[0].toUpperCase() + c.slice(1) : "No colour" } });
				if (c) b.dataset.color = c;
				b.addEventListener("click", () => {
					this.pop?.close();
					const now = this.page.story.scenes[at[0]]?.notes[at[1]];
					if (now) this.change(setTitle(this.page.story, at, now.title, c));
				});
			}
		});
	}

	applyLook(): void {
		const { font, size, width, leading, indent } = this.host.look, st = this.root.style;
		st.setProperty("--lm-font", font ? `${JSON.stringify(font)}, "Yarn Page", Georgia, serif` : `"Yarn Page", Georgia, serif`);
		st.setProperty("--lm-size", size + "px");
		st.setProperty("--lm-lh", Math.round(size * leading) + "px");
		st.setProperty("--lm-em", String(width));
		st.setProperty("--lm-indent", indent + "em");
		this.root.dataset.comments = this.host.look.comments;
		this.layout();
		this.page?.redraw();
		this.page?.view.requestMeasure();
	}
	private options(from: HTMLElement): void {
		if (this.pop?.el.hasClass("lm-options")) return this.pop.close();
		from.addEventListener("pointerdown", (e) => this.pop && e.stopPropagation(), { once: true });
		const { look } = this.host;
		const set = (part: Partial<LoomLook>) => {
			Object.assign(look, part);
			this.host.saveLook();
			this.applyLook();
			if (part.length || part.comments) {
				this.drawn = "";
				this.draw();
			}
		};
		this.float("lm-options", () => undefined, (el) => {
			this.themes(el);
			el.createEl("hr");
			if (this.mode !== "titles") {
				el.createEl("h4", { text: "Typeface" });
				this.fonts(el, (font) => set({ font }));
				el.createEl("hr");
				const slide = (label: string, min: number, max: number, step: number, now: number, say: (n: number) => string, put: (n: number) => void) => {
					const row = el.createDiv({ cls: "lm-opt" });
					row.createEl("label", { text: label });
					const i = row.createEl("input", { type: "range", attr: { min, max, step, "aria-label": label } }), v = row.createSpan({ text: say(now) });
					i.value = String(now);
					const paint = () => i.style.setProperty("--at", (100 * (+i.value - min)) / (max - min) + "%");
					paint();
					i.addEventListener("input", () => {
						v.setText(say(+i.value));
						paint();
						put(+i.value);
					});
				};
				slide("Text size", 14, 34, 1, look.size, String, (size) => set({ size }));
				slide("Page width", 26, 64, 1, look.width, (n) => (n === 39 ? "As in Word" : n < 39 ? "Narrower" : "Wider"), (width) => set({ width }));
				slide("Line spacing", 1.1, 2.2, 0.05, look.leading, (n) => String(+n.toFixed(2)), (leading) => set({ leading }));
				slide("Indent", 0, 3, 0.25, look.indent, (n) => (n === 0 ? "None" : n === 0.75 ? "Half" : n === 1.5 ? "Full" : String(n)), (indent) => set({ indent }));
			}
			const pick = <T extends string>(label: string, list: readonly (readonly [T, string])[], now: T, put: (v: T) => void) => {
				const row = el.createDiv({ cls: "lm-opt" });
				row.createEl("label", { text: label });
				const seg = row.createDiv({ cls: "lm-seg is-small" });
				for (const [id, text] of list) {
					const b = seg.createEl("button", { text, cls: now === id ? "is-on" : "" });
					b.addEventListener("click", () => {
						seg.querySelectorAll(".is-on").forEach((x) => x.removeClass("is-on"));
						b.addClass("is-on");
						put(id);
					});
				}
			};
			if (this.mode === "titles" || this.hasMini) pick("Length on cards", [["line", "Line"], ["words", "Words"], ["off", "Off"]] as const, look.length, (length) => set({ length }));
			pick("Comments", [["open", "Open"], ["all", "All"], ["off", "Off"]] as const, look.comments, (comments) => set({ comments }));
			const marks = this.page.wordMarks;
			if (marks) {
				const b = el.createDiv({ cls: "lm-cuts" }).createEl("button", { text: marks === 1 ? "Make the [AS1] in the text a comment" : `Make the ${marks} marks like [AS1] comments` });
				b.addEventListener("click", () => {
					this.pop?.close();
					this.root.querySelector(".lm-ask-marks")?.remove();
					this.takeMarks();
				});
			}
		});
	}
	/** The whole story cut into notes anew: how many there are, how many there would be, and doing it. */
	recut(how: "paragraphs" | "headings"): { now: number; then: number; run(): void } {
		this.page.finish();
		const { story, doc } = this.page, now = story.scenes.reduce((n, s) => n + s.notes.length, 0);
		const edits = how === "paragraphs" ? cutAtParagraphs(story, linesOf(doc)) : cutAtHeadings(story);
		return {
			now,
			then: how === "paragraphs" ? now + edits.length : now - edits.length,
			run: () => {
				// (another device may have changed it in the meantime)
				if (!edits.length || !this.page.doc.eq(doc)) return this.host.say("The story has changed since. Please try again.");
				this.change(edits);
				this.host.say("Cut into notes again. The text is as it was.", () => this.undo());
			},
		};
	}
	/** The looks there are, as small pictures of the page. */
	private themes(el: HTMLElement): void {
		el.createEl("h4", { text: "Theme of this Loom" });
		const grid = el.createDiv({ cls: "lm-themes" });
		const add = (id: string, name: string, by: string, tile: LoomTheme["tile"] | null) => {
			const b = grid.createEl("button", { cls: "lm-theme" + ((this.theme?.id ?? "") === id ? " is-on" : "") }), i = b.createEl("i");
			if (tile) i.setCssProps({ "--by-day": `url(${address(tile.light)})`, "--by-night": `url(${address(tile.dark)})` });
			else {
				// the look every Loom has, drawn small
				i.addClass("is-plain");
				if (this.host.picture) i.createEl("em").style.backgroundImage = `url(${JSON.stringify(this.host.picture)})`;
				const p = i.createEl("s");
				for (const w of [62, 100, 92, 100, 45, 100, 84]) p.createEl("u").style.width = w + "%";
			}
			b.createEl("b", { text: name });
			b.createEl("small", { text: by });
			b.addEventListener("click", () => {
				grid.querySelectorAll(".is-on").forEach((x) => x.removeClass("is-on"));
				b.addClass("is-on");
				this.page.setTheme(id);
				this.dressUp();
			});
		};
		add("", "Default", this.host.picture ? "A picture from your board" : "No picture", null);
		for (const t of LOOM_THEMES) add(t.id, t.name, t.by, t.tile);
	}
	private fonts(el: HTMLElement, pick: (font: string) => void): void {
		const find = el.createDiv({ cls: "lm-search" });
		this.host.icon(find.createSpan({ cls: "lm-ic" }), "search");
		const input = find.createEl("input", { type: "text", placeholder: "Search this computer’s fonts" });
		const list = el.createDiv({ cls: "lm-fonts" });
		let all: string[] = [];
		const { look } = this.host;
		const show = () => {
			const q = input.value.trim().toLowerCase(), names = all.filter((f) => f.toLowerCase().includes(q));
			if (look.font && !q && !names.includes(look.font)) names.unshift(look.font);
			list.empty();
			for (const f of [...("yarn’s own".includes(q) ? [""] : []), ...names].slice(0, 400)) {
				const b = list.createEl("button", { cls: "lm-font" + (f === look.font ? " is-on" : "") });
				const t = b.createSpan({ text: f || "Atelier’s own" });
				t.style.fontFamily = f ? `${JSON.stringify(f)}, "Yarn Page"` : `"Yarn Page"`;
				if (f === look.font) this.host.icon(b.createSpan({ cls: "lm-ic" }), "check");
				b.addEventListener("click", () => {
					pick(f);
					show();
				});
			}
			if (!names.length && q && list.childElementCount === 0) list.createDiv({ cls: "lm-none", text: "No font by that name on this computer." });
		};
		input.addEventListener("input", show);
		show();
		const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
		if (!query) return void list.createDiv({ cls: "lm-none", text: "This device doesn’t say which fonts it has." });
		query.call(window).then(
			(got) => {
				all = [...new Set(got.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
				if (!list.isConnected) return;
				show();
				list.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
			},
			() => list.createDiv({ cls: "lm-none", text: "This device doesn’t say which fonts it has." }),
		);
	}

	// --- finding ---

	private findInput!: HTMLInputElement;
	private findCount!: HTMLElement;
	private drawFind(): void {
		this.host.icon(this.findBar.createSpan({ cls: "lm-ic" }), "search");
		this.findInput = this.findBar.createEl("input", { type: "text", placeholder: "Find in the story" });
		this.findCount = this.findBar.createEl("small");
		this.button(this.findBar, "chevron-up", "The one before", () => this.jump(-1));
		this.button(this.findBar, "chevron-down", "The next one", () => this.jump(1));
		this.button(this.findBar, "x", "Close", () => this.toggleFind(false));
		this.findInput.addEventListener("input", () => {
			const n = this.page.find(this.findInput.value);
			if (n && this.mode === "full") this.findCount.setText(`${this.page.next(1, this.page.view.state.selection.main.from)} of ${n}`);
			else this.findCount.setText(this.findInput.value ? (n ? String(n) : "None") : "");
			this.dim();
		});
		this.findInput.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") this.jump(e.shiftKey ? -1 : 1);
			else if (e.key === "Escape") this.toggleFind(false);
			else return;
			e.preventDefault();
		});
	}
	private jump(d: 1 | -1): void {
		if (this.mode !== "full") return;
		const i = this.page.next(d);
		if (i) this.findCount.setText(`${i} of ${this.page.hits.length}`);
	}
	toggleFind(on = !this.findBar.hasClass("is-on")): void {
		this.findInput.placeholder = this.lone >= 0 ? "Find in this scene" : "Find in the story";
		this.findBar.toggleClass("is-on", on);
		if (on) {
			const sel = this.page.view.state.selection.main;
			if (!sel.empty && this.mode === "full" && this.page.doc.lineAt(sel.from).number === this.page.doc.lineAt(sel.to).number) {
				this.findInput.value = plainText(this.page.doc.sliceString(sel.from, sel.to));
				this.findInput.dispatchEvent(new Event("input"));
			}
			this.findInput.focus();
			this.findInput.select();
		} else {
			this.findInput.value = "";
			this.findCount.setText("");
			this.page.find("");
			this.dim();
			this.focus();
		}
	}
	/** Among cards, what is looked for stays bright. */
	private dim(): void {
		const q = this.findInput.value, { doc, story, hits } = this.page;
		if (this.mode === "full") return;
		const lines = new Set(q ? hits.map((h) => doc.lineAt(h.from).number - 1) : []);
		this.cards.querySelectorAll<HTMLElement>("[data-at]").forEach((c) => {
			const [s, n] = c.dataset.at!.split(".").map(Number), it = story.scenes[s]?.notes[n];
			let hit = !q || !!it?.title.toLowerCase().includes(q.toLowerCase());
			for (let i = it?.from ?? 0; !hit && it && i < it.to; i++) hit = lines.has(i);
			c.toggleClass("is-dim", !hit);
		});
	}
}

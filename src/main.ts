import {
	App,
	FuzzySuggestModal,
	ItemView,
	MarkdownView,
	Notice,
	Menu,
	Platform,
	addIcon,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	ViewStateResult,
	WorkspaceLeaf,
	Editor,
	TFolder,
	debounce,
	getAllTags,
	parseFrontMatterTags,
	MarkdownPostProcessorContext,
	normalizePath,
	setIcon,
	Scope,
} from "obsidian";
import { Board, BoardHost, BoardState, NoteRef, NoteStyle, SearchTiming } from "./board";
import { SearchIndex } from "./searchindex";
import { FAB_PRESETS } from "./palette";
import { buildPreview, isPlaceholderTitle } from "./preview";
import { WEAVE_SKINS, Weave, WeaveHost, WeaveUi, liveSkin } from "./weave";
import { attachFeel, openFrom } from "./feel";
import { WeaveModel, addLink, allItems, cutLinks, extractLinks, findBlock, parseWeave, reconcile, replaceBlock, seedWeave, serializeWeave, uncutLinks } from "./weavemodel";

export const VIEW_TYPE = "yarn-view";
export const WEAVE_VIEW = "yarn-weave";
const WEAVE_ICON = "waypoints";
const COLOR_KEY = "card-color";
const WALLPAPER_KEY = "card-wallpaper";
const PINNED_KEY = "card-pinned";
const CHROME_CLASS = "yarn-chrome-hidden";
const ICON = "yarn-ball";
/** A little ball of yarn with a loose thread (drawn on Obsidian's 100×100 icon grid). */
const ICON_SVG =
	'<g fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">' +
	'<circle cx="55" cy="45" r="34"/>' +
	// three long wraps sweeping across the ball
	'<path d="M33 19 Q 50 50 88 53"/><path d="M24 31 Q 42 60 84 63"/><path d="M21 44 Q 36 68 76 72"/>' +
	// shorter wraps crossing behind them
	'<path d="M57 11 Q 56 26 45 35"/><path d="M73 16 Q 70 33 55 43"/><path d="M84.5 28 Q 80 42 67 48.7"/>' +
	// the loose end, curling away
	'<path d="M27 65 C 15 65 9 74 12 81 C 15 88 24 88 36 88"/></g>';
const NEEDLE = "yarn-needle";
/** A sewing needle with a thread through its eye. */
const NEEDLE_SVG =
	'<g fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">' +
	// the needle: point at bottom left, long eye at top right
	'<path d="M10 90 L 60 40"/><path d="M60 40 C 63 27 74 16 84 16 C 84 26 73 37 60 40 Z"/>' +
	// the thread, out of the eye and trailing off below
	'<path d="M76 24 C 94 34 96 56 80 62 C 66 67 62 78 70 90"/></g>';
/** Google Keep colour names (as written by the Keep importer) → Yarn palette. */
const KEEP_COLORS: Record<string, string> = {
	red: "coral",
	orange: "peach",
	yellow: "sand",
	green: "mint",
	teal: "sage",
	blue: "fog",
	darkblue: "storm",
	cerulean: "storm",
	purple: "dusk",
	pink: "blossom",
	brown: "clay",
	gray: "chalk",
	grey: "chalk",
};
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"]);

interface YarnSettings {
	openOnStartup: boolean;
	folder: string;
	exclude: string;
	sort: "modified" | "created" | "name";
	previewLines: number;
	scrubber: boolean;
	overflow: "ellipsis" | "fade" | "none";
	chipOverflow: "fade" | "ellipsis";
	layout: "grid" | "list";
	fabColor: string;
	/** Lines of "tag = Display name". */
	tagNames: string;
	hideChrome: boolean;
	cardFont: "system" | "obsidian";
	/** The look of the whole plugin: the board, its sheets and weaves. */
	globalTheme: "basic" | "resonance";
	/** Resonance: the colour of its light. */
	resonancePalette: "aura" | "tide" | "ember" | "meadow";
	/** The shade of pressed-in shapes in Resonance: in the hue of the palette, or plain grey. */
	resonanceShade: "colour" | "grey";
	/** Resonance: the search bar and + button fade away after a few idle seconds. */
	resonanceRest: boolean;
	/** Templater template for pulled threads; empty = Templater's folder template, if any. */
	pullTemplate: string;
	/** After pulling: stay in the note, or open the new one (here or in a new tab). */
	pullOpen: "stay" | "open" | "tab";
	/** What the new note says about where it came from. */
	pullTraceNew: "none" | "property" | "link";
	/** Leave a link to the new note where the text was. */
	pullTraceOld: boolean;
	/** Carry the source note's tags over to the new note. */
	pullTags: boolean;
	/** Give the new note some of the source note's properties, over whatever the template set. */
	pullProps: boolean;
	/** Which properties, one name per line. */
	pullPropNames: string;
	weave: WeaveUi;
	/** Per note path: which scenes are folded and which loose strips are minimized. */
	weaveFlags: Record<string, Record<string, boolean>>;
}

const DEFAULTS: YarnSettings = {
	openOnStartup: true,
	folder: "",
	exclude: "",
	sort: "modified",
	previewLines: 10,
	scrubber: true,
	overflow: "ellipsis",
	chipOverflow: "fade",
	layout: "grid",
	fabColor: "",
	tagNames: "",
	hideChrome: false,
	cardFont: "system",
	globalTheme: "basic",
	resonancePalette: "aura",
	resonanceShade: "colour",
	resonanceRest: true,
	pullTemplate: "",
	pullOpen: "stay",
	pullTraceNew: "none",
	pullTraceOld: false,
	pullTags: false,
	pullProps: false,
	pullPropNames: "created",
	weave: { skin: "snap", form: "snap", carry: "seam", density: "peek", loosePos: "bottom", looseDefaultMin: false, basketPin: "off", trayRows: "full", showNumbers: true, width: "narrow", defLeft: "Keep in mind", defThread: "Thread", defRight: "Texture" },
	weaveFlags: {},
};


export default class YarnPlugin extends Plugin {
	settings!: YarnSettings;
	/** Last board state, used as a fallback when the view is re-created. */
	lastState: BoardState = {};
	/** Every note's text for searching. Kept here so it survives the board being closed and re-opened. */
	searchIndex = new SearchIndex(async (id) => {
		const f = this.file(id);
		return f ? this.app.vault.cachedRead(f) : "";
	});
	/** Search timings of the last board that was closed, for the timing report. */
	lastTimings: SearchTiming[] = [];

	async onload(): Promise<void> {
		this.settings = Object.assign({}, DEFAULTS, await this.loadData());
		this.settings.weave = Object.assign({}, DEFAULTS.weave, this.settings.weave);
		// Yarn, Indigo and Quiet are archived: a weave that was set to one of them is drawn in Snap.
		this.settings.weave.skin = liveSkin(this.settings.weave.skin);
		this.settings.weaveFlags = this.settings.weaveFlags ?? {};

		this.registerView(VIEW_TYPE, (leaf) => new YarnView(leaf, this));
		addIcon(ICON, ICON_SVG);
		this.addRibbonIcon(ICON, "Open Yarn", () => void this.activate(true));
		this.addCommand({ id: "open", name: "Open board", callback: () => void this.activate(true) });
		this.addCommand({ id: "new-note", name: "New note", callback: () => void this.createNote() });
		this.addCommand({
			id: "search",
			name: "Search notes",
			callback: async () => {
				const view = await this.activate(true);
				view?.board?.focusSearch();
			},
		});
		this.addSettingTab(new YarnSettingTab(this.app, this));

		// Pull thread: cut the selection out into a note of its own.
		addIcon(NEEDLE, NEEDLE_SVG);
		this.addCommand({
			id: "pull-thread",
			name: "Pull thread (move selection to a new note)",
			icon: NEEDLE,
			editorCheckCallback: (checking, editor, ctx) => {
				if (!editor.getSelection().trim()) return false;
				if (!checking) void this.pullThread(editor, ctx.file);
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor, info) => {
				if (!editor.getSelection().trim()) return;
				menu.addItem((i) => i.setTitle("Pull thread").setIcon(NEEDLE).setSection("selection").onClick(() => void this.pullThread(editor, info.file)));
			}),
		);

		// Weaves: arrange the notes a note links to.
		this.registerView(WEAVE_VIEW, (leaf) => new WeaveView(leaf, this));
		this.addCommand({
			id: "weave-note",
			name: "Weave this note",
			checkCallback: (checking) => {
				const f = this.app.workspace.getActiveFile();
				if (!f || f.extension !== "md") return false;
				if (!checking) void this.openWeave(f);
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, f) => {
				if (f instanceof TFile && f.extension === "md") menu.addItem((i) => i.setTitle("Open as weave").setIcon(WEAVE_ICON).onClick(() => void this.openWeave(f)));
			}),
		);
		this.addCommand({
			id: "weave-find",
			name: "Find a note in this weave",
			checkCallback: (checking) => {
				const v = this.app.workspace.getActiveViewOfType(WeaveView);
				if (!v?.weave) return false;
				if (!checking) v.weave.openFind();
				return true;
			},
		});
		this.registerMarkdownCodeBlockProcessor("weave", (src, elm, ctx) => this.renderWeaveEmbed(src, elm, ctx));
		this.addCommand({
			id: "copy-layout-report",
			name: "Copy layout report (for troubleshooting)",
			callback: async () => {
				await navigator.clipboard.writeText(this.layoutReport());
				new Notice("Yarn layout report copied");
			},
		});
		this.addCommand({
			id: "copy-search-timing-report",
			name: "Copy search timing report (for troubleshooting)",
			callback: async () => {
				const notice = new Notice("Yarn: measuring search…", 0);
				let report: string;
				try {
					report = await this.searchReport();
				} finally {
					notice.hide();
				}
				await navigator.clipboard.writeText(report);
				new Notice("Yarn search timing report copied");
			},
		});

		const refresh = debounce(
			() => {
				this.searchIndex.warm(this.listNotes());
				this.forEachView((v) => void v.board?.refresh());
			},
			400,
			true,
		);
		this.app.workspace.onLayoutReady(() => {
			// Read the notes for searching in the background, once startup has settled.
			window.setTimeout(() => this.searchIndex.warm(this.listNotes()), 1500);
			this.registerEvent(this.app.vault.on("create", refresh));
			this.registerEvent(this.app.vault.on("delete", refresh));
			this.registerEvent(this.app.vault.on("rename", refresh));
			this.registerEvent(this.app.vault.on("modify", refresh));
			const weaveTexts = debounce(() => this.forEachWeave((v) => v.weave?.refreshTexts()), 1500, true);
			this.registerEvent(
				this.app.vault.on("modify", (f) => {
					let own = false;
					this.forEachWeave((v) => {
						if (v.file === f) {
							own = true;
							v.sourceChanged();
						}
					});
					if (!own) weaveTexts();
				}),
			);
			this.registerEvent(this.app.vault.on("delete", (f) => this.forEachWeave((v) => v.file === f && v.leaf.detach())));
			this.registerEvent(
				this.app.vault.on("rename", (f, old) => {
					this.noteRenamed(f, old);
					this.forEachWeave((v) => (v.file === f ? v.renamed(old) : v.sourceChanged()));
				}),
			);
			this.registerEvent(this.app.workspace.on("css-change", () => this.forEachWeave((v) => v.weave?.restyle())));
			this.registerEvent(this.app.metadataCache.on("changed", (file) => this.forEachView((v) => v.board?.styleChanged(file.path))));
			this.registerEvent(this.app.workspace.on("css-change", () => this.forEachView((v) => v.board?.restyle())));
			this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.updateChrome()));
			this.registerEvent(this.app.workspace.on("layout-change", () => this.updateChrome()));
			if (this.settings.openOnStartup) void this.activate(false);
		});
	}

	onunload(): void {
		this.reclaimTopSpace(null);
		document.body.classList.remove(CHROME_CLASS, "yarn-system-font");
	}

	/** Hide Obsidian's header and bottom bar only while a Yarn board or a weave is the active tab. */
	updateChrome(): void {
		const ws = this.app.workspace;
		const active = ws.getActiveViewOfType(YarnView) ?? ws.getActiveViewOfType(WeaveView);
		const hide = !!active && this.settings.hideChrome;
		document.body.classList.toggle(CHROME_CLASS, hide);
		document.body.classList.toggle("yarn-system-font", this.settings.cardFont === "system");
		this.reclaimTopSpace(hide ? active : null);
		this.forEachView((v) => {
			v.board?.updateInsets();
			v.board?.updateChromeBtn();
		});
		this.forEachWeave((v) => {
			v.weave?.setBottomInset(this.bottomInset());
			v.weave?.syncFull();
		});
		this.applyTheme();
	}

	/** The fullscreen button on the board and on weaves: one shared setting. */
	setChromeHidden(hidden: boolean): void {
		this.settings.hideChrome = hidden;
		if (!Platform.isMobile) this.toggleSidebars(hidden);
		void this.saveSettings();
		this.updateChrome();
	}

	get resonant(): boolean {
		return this.settings.globalTheme === "resonance";
	}

	/** Put the global theme on every open board and weave. Safe to call often. */
	applyTheme(): void {
		const on = this.resonant;
		this.forEachView((v) => v.syncTheme(on));
		this.forEachWeave((v) => v.syncTheme());
	}

	/** The theme's colours live in CSS variables scoped to this element. */
	themeScope(el: HTMLElement | null | undefined): void {
		if (!el) return;
		el.classList.add("yg-scope");
		el.dataset.yp = this.settings.resonancePalette;
		el.dataset.ys = this.settings.resonanceShade === "grey" ? "grey" : "colour";
	}

	private sidebarsWereOpen: { left: boolean; right: boolean } | null = null;

	/** Desktop "focus" mode: tuck both sidebars away, and bring back the ones that were open. */
	toggleSidebars(hide: boolean): void {
		const { leftSplit, rightSplit } = this.app.workspace;
		if (hide) {
			this.sidebarsWereOpen = { left: !leftSplit.collapsed, right: !rightSplit.collapsed };
			leftSplit.collapse();
			rightSplit.collapse();
		} else if (this.sidebarsWereOpen) {
			if (this.sidebarsWereOpen.left) leftSplit.expand();
			if (this.sidebarsWereOpen.right) rightSplit.expand();
			this.sidebarsWereOpen = null;
		}
	}

	private reclaimed: Array<{ el: HTMLElement; padding: string; margin: string }> = [];

	/**
	 * Obsidian's mobile layout reserves room above each tab for its floating header.
	 * With the header hidden, that room is empty, so zero the top padding/margin of
	 * the board's ancestors (restored as soon as the toolbars come back), then add
	 * back just the phone's status-bar inset ourselves.
	 */
	private reclaimTopSpace(view: ItemView | null): void {
		for (const r of this.reclaimed) {
			r.el.style.paddingTop = r.padding;
			r.el.style.marginTop = r.margin;
		}
		this.reclaimed = [];
		document.body.style.removeProperty("--yarn-safe-top");
		// Desktop has no reserved header space (and the window title bar must stay put).
		if (!view || !Platform.isMobile) return;
		let e: HTMLElement | null = view.contentEl;
		while (e && e !== document.body) {
			const cs = getComputedStyle(e);
			if (parseFloat(cs.paddingTop) > 0 || parseFloat(cs.marginTop) > 0) {
				this.reclaimed.push({ el: e, padding: e.style.paddingTop, margin: e.style.marginTop });
				e.style.setProperty("padding-top", "0px", "important");
				e.style.setProperty("margin-top", "0px", "important");
			}
			e = e.parentElement;
		}
		// Measure the status-bar inset (0 when the app doesn't draw under it).
		const probe = document.body.createDiv();
		probe.style.cssText = "position:fixed;visibility:hidden;top:0;padding-top:max(env(safe-area-inset-top, 0px), var(--safe-area-inset-top, 0px));";
		const inset = probe.getBoundingClientRect().height;
		probe.remove();
		// Whatever still sits above the board (and isn't status bar) gets no extra padding.
		const top = view.contentEl.getBoundingClientRect().top;
		document.body.style.setProperty("--yarn-safe-top", Math.max(0, inset - top) + "px");
	}

	/** Snapshot of the layout around the board, for troubleshooting on a device. */
	layoutReport(): string {
		const view = this.app.workspace.getActiveViewOfType(YarnView) ?? this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]?.view;
		const lines = [`Yarn ${this.manifest.version} · Obsidian ${(this.app as unknown as { appVersion?: string }).appVersion ?? "?"} · ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`];
		lines.push(`toolbars hidden: ${document.body.classList.contains(CHROME_CLASS)}`);
		let e: HTMLElement | null = view instanceof YarnView ? view.contentEl : null;
		while (e && e !== document.documentElement) {
			const cs = getComputedStyle(e);
			const r = e.getBoundingClientRect();
			lines.push(`${e.tagName.toLowerCase()}.${[...e.classList].join(".")} top=${Math.round(r.top)} h=${Math.round(r.height)} pad=${cs.paddingTop} mar=${cs.marginTop} pos=${cs.position}`);
			e = e.parentElement;
		}
		const header = document.querySelector(".workspace-leaf.mod-active .view-header");
		if (header) lines.push(`view-header display=${getComputedStyle(header).display} h=${Math.round(header.getBoundingClientRect().height)}`);
		return lines.join("\n");
	}

	/**
	 * Where search time goes on this device: how fast notes can be read, how fast they
	 * can be matched, and how long the most recent searches took. Contains no note text
	 * and no search words.
	 */
	async searchReport(): Promise<string> {
		const ms = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n))) + " ms";
		const notes = this.listNotes();
		const files = notes.map((n) => this.file(n.id)).filter((f): f is TFile => !!f);
		const where = Platform.isMobile ? (Platform.isAndroidApp ? "Android" : Platform.isIosApp ? "iOS" : "mobile") : "desktop";
		const lines = [`Yarn ${this.manifest.version} · Obsidian ${(this.app as unknown as { appVersion?: string }).appVersion ?? "?"} · ${where} · ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`];
		const before = this.searchIndex.stats();
		lines.push(`notes: ${notes.length} · in the search index: ${before.notes} (${(before.chars / 1e6).toFixed(2)}M characters) · files read so far: ${before.reads}`);
		lines.push(before.warmMs < 0 ? "background fill: has not run yet" : `background fill: read ${before.warmNotes} notes in ${ms(before.warmMs)}`);

		// How long reading every note takes: from disk, and through Obsidian's cache.
		const readAll = async (read: (f: TFile) => Promise<string>): Promise<number> => {
			const t0 = performance.now();
			for (let i = 0; i < files.length; i += 40) await Promise.all(files.slice(i, i + 40).map((f) => read(f).catch(() => "")));
			return performance.now() - t0;
		};
		const disk = await readAll((f) => this.app.vault.read(f));
		lines.push(`read every note from disk: ${ms(disk)} (${(disk / Math.max(1, files.length)).toFixed(2)} ms per note)`);
		lines.push(`read every note again (Obsidian's cache): ${ms(await readAll((f) => this.app.vault.cachedRead(f)))}`);

		// How long matching takes once the text is in memory.
		await this.searchIndex.fill(notes);
		let t0 = performance.now();
		let hits = 0;
		for (const n of notes) if (this.searchIndex.text(n)?.includes("the")) hits++;
		lines.push(`match one word against every note: ${ms(performance.now() - t0)} (${hits} matches)`);
		t0 = performance.now();
		for (const n of notes) this.getStyle(n.id);
		lines.push(`look up pin and colour of every note: ${ms(performance.now() - t0)}`);
		t0 = performance.now();
		for (const n of notes) this.getTags(n.id);
		lines.push(`look up tags of every note: ${ms(performance.now() - t0)}`);

		let timings = this.lastTimings;
		this.forEachView((v) => {
			if (v.board?.timings.length) timings = v.board.timings;
		});
		lines.push(timings.length ? "recent searches (oldest first):" : "recent searches: none yet (search on the board, then run this again)");
		for (const t of timings) {
			const words = t.query.split(/\s+/).length;
			lines.push(
				`  ${t.query.length} chars, ${words} word${words === 1 ? "" : "s"}: ${t.matched}/${t.notes} matched · ` +
					(t.unread ? `${t.unread} notes unread, read in ${ms(t.readMs)} · ` : "all notes already read · ") +
					`match ${ms(t.filterMs)} · first cards ${ms(t.firstCardsMs)} · done ${ms(t.totalMs)} · ${t.cards} cards`,
			);
		}
		return lines.join("\n");
	}

	/** Height of Obsidian's floating mobile bottom bar, if it is showing. */
	bottomInset(): number {
		const nav = document.querySelector<HTMLElement>(".mobile-navbar");
		if (!nav || document.body.classList.contains(CHROME_CLASS) || getComputedStyle(nav).display === "none") return 0;
		const r = nav.getBoundingClientRect();
		if (r.height === 0) return 0;
		// While Obsidian slides the bar away on scroll, fall back to its own height.
		return r.top < window.innerHeight ? window.innerHeight - r.top : r.height + 12;
	}

	forEachView(fn: (v: YarnView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof YarnView) fn(leaf.view);
		}
	}

	forEachWeave(fn: (v: WeaveView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(WEAVE_VIEW)) {
			if (leaf.view instanceof WeaveView) fn(leaf.view);
		}
	}

	// ---------- weaves and renamed notes ----------
	// A weave lives in a code block, and Obsidian does not update links inside code blocks when a
	// note is renamed or moved. So we remember renames, let a weave's old links still find their
	// note, and rewrite the blocks of the weaves that link to it.

	/** Old path (lower case) to new path, for files renamed or moved since Yarn loaded. */
	private renames = new Map<string, string>();
	private renameQueue = new Set<string>();
	private renameTimer = 0;

	private noteRenamed(f: TFile | TFolder | { path: string }, oldPath: string): void {
		const pairs: Array<[string, string]> = [];
		const walk = (x: unknown, from: string) => {
			if (x instanceof TFile) pairs.push([from, x.path]);
			else if (x instanceof TFolder) for (const c of x.children) walk(c, from + "/" + c.name);
		};
		walk(f, oldPath);
		for (const [from, to] of pairs) {
			for (const [k, v] of this.renames) if (v === from) this.renames.set(k, to); // renamed again
			this.renames.delete(to.toLowerCase()); // renamed back
			this.renames.set(from.toLowerCase(), to);
			this.renameQueue.add(to);
		}
		// Obsidian updates the links in other notes a moment after the rename; follow it once it has.
		window.clearTimeout(this.renameTimer);
		this.renameTimer = window.setTimeout(() => void this.fixWeavesAfterRename(), 2000);
	}

	/** Where a link in `sourcePath` points: the file it names, or the file it named before a rename. */
	linkDest(link: string, sourcePath: string): TFile | null {
		const d = this.app.metadataCache.getFirstLinkpathDest(link, sourcePath);
		if (d || !this.renames.size) return d;
		const l = link.trim().toLowerCase();
		if (!l) return null;
		for (const [from, to] of this.renames) {
			const bare = from.replace(/\.md$/, "");
			if (from === l || bare === l || from.endsWith("/" + l) || bare.endsWith("/" + l)) {
				const f = this.file(to);
				if (f) return f;
			}
		}
		return null;
	}

	/** Two links in a weave's note are the same note if they resolve to the same file. */
	weaveKey(file: TFile): (link: string) => string {
		return (link) => this.linkDest(link, file.path)?.path ?? "?" + link.toLowerCase();
	}

	/** Read a note's weave and bring it in step with the note's links. `body` is the block as it stands (null if none). */
	readWeave(file: TFile, text: string): { model: WeaveModel; dirty: boolean; body: string | null } {
		const w = this.settings.weave;
		const defaults = { left: w.defLeft, thread: w.defThread, right: w.defRight };
		const dest = (link: string) => this.linkDest(link, file.path);
		const keyOf = this.weaveKey(file);
		// only notes can be woven: links to images, PDFs and the like are left out
		const links = extractLinks(text).filter((l) => {
			const d = dest(l.link);
			return !d || d.extension === "md";
		});
		const block = findBlock(text);
		if (!block || !block.body.trim()) return { model: seedWeave(text, links, keyOf, defaults), dirty: true, body: null };
		const model = parseWeave(block.body, defaults);
		return { model, dirty: reconcile(model, links, keyOf), body: block.body };
	}

	/** Rewrite the weave blocks (in notes that are not open as a weave) that still name renamed notes by their old links. */
	private async fixWeavesAfterRename(): Promise<void> {
		const moved = [...this.renameQueue];
		this.renameQueue.clear();
		const open = new Set<string>();
		this.forEachWeave((v) => v.file && open.add(v.file.path)); // an open weave saves itself
		const resolved = this.app.metadataCache.resolvedLinks;
		for (const path in resolved) {
			if (open.has(path) || !moved.some((m) => resolved[path][m])) continue;
			const f = this.file(path);
			if (!f || f.extension !== "md") continue;
			if (!findBlock(await this.app.vault.cachedRead(f))) continue;
			await this.app.vault.process(f, (text) => {
				const { model, dirty, body } = this.readWeave(f, text);
				return dirty && body !== null ? replaceBlock(text, serializeWeave(model)) : text;
			});
		}
	}

	/** Open the weave of a note: on a phone in place of the note (Back returns to it), on desktop in a new tab. */
	async openWeave(file: TFile): Promise<void> {
		const ws = this.app.workspace;
		let leaf: WorkspaceLeaf | null = null;
		this.forEachWeave((v) => {
			if (v.file === file) leaf = v.leaf;
		});
		if (!leaf) {
			leaf = Platform.isMobile ? ws.getLeaf(false) : ws.getLeaf("tab");
			await leaf.setViewState({ type: WEAVE_VIEW, active: true, state: { file: file.path } });
		}
		await ws.revealLeaf(leaf);
		ws.setActiveLeaf(leaf, { focus: true });
	}

	/** What a ```weave block shows inside its note: a card that opens the board. */
	private renderWeaveEmbed(src: string, elm: HTMLElement, ctx: MarkdownPostProcessorContext): void {
		const model = parseWeave(src, { left: "", thread: "", right: "" });
		const notes = allItems(model).length;
		const card = elm.createDiv({ cls: "yarn-weave-embed" });
		setIcon(card.createDiv({ cls: "yarn-weave-embed-icon" }), WEAVE_ICON);
		const text = card.createDiv();
		text.createDiv({ cls: "yarn-weave-embed-title", text: "Open weave" });
		text.createDiv({
			cls: "yarn-weave-embed-sub",
			text: src.trim() ? `${notes} note${notes === 1 ? "" : "s"} in ${model.scenes.length} scene${model.scenes.length === 1 ? "" : "s"}` : "Arranges the notes this note links to",
		});
		card.addEventListener("click", () => {
			const f = this.file(ctx.sourcePath);
			if (f) void this.openWeave(f);
		});
	}

	/** Show the board: reuse an existing one, else take over the current tab (Back returns to what was there). */
	async activate(focus: boolean): Promise<YarnView | null> {
		const ws = this.app.workspace;
		let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(VIEW_TYPE)[0] ?? null;
		if (!leaf) {
			// Phone: take over the current tab (Back returns to it). Desktop: never replace an
			// open note; reuse an empty tab or open a new one.
			const recent = ws.getMostRecentLeaf();
			leaf = Platform.isMobile ? ws.getLeaf(false) : recent && recent.view.getViewType() === "empty" ? recent : ws.getLeaf("tab");
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		await ws.revealLeaf(leaf);
		if (focus) ws.setActiveLeaf(leaf, { focus: true });
		return leaf.view instanceof YarnView ? leaf.view : null;
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	// ---------- notes ----------

	listNotes(): NoteRef[] {
		const folder = normalizePath(this.settings.folder.trim() || "/");
		const exclude = this.settings.exclude
			.split(/[,\n]/)
			.map((s) => s.trim())
			.filter(Boolean)
			.map((s) => normalizePath(s) + "/");
		const configDir = this.app.vault.configDir + "/";
		const files = this.app.vault.getMarkdownFiles().filter((f) => {
			if (folder !== "/" && !f.path.startsWith(folder + "/")) return false;
			if (f.path.startsWith(configDir)) return false;
			return !exclude.some((e) => f.path.startsWith(e));
		});
		const s = this.settings.sort;
		files.sort((a, b) =>
			s === "name" ? a.basename.localeCompare(b.basename) : s === "created" ? b.stat.ctime - a.stat.ctime : b.stat.mtime - a.stat.mtime,
		);
		return files.map((f) => ({ id: f.path, title: f.basename, mtime: f.stat.mtime, date: s === "created" ? f.stat.ctime : f.stat.mtime }));
	}

	file(id: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(id);
		return f instanceof TFile ? f : null;
	}

	/** All tags on a note exactly as Obsidian sees them, without "#". */
	private rawTags(id: string): string[] {
		const f = this.file(id);
		const cache = f ? this.app.metadataCache.getFileCache(f) : null;
		return ((cache && getAllTags(cache)) ?? []).map((t) => t.replace(/^#/, "")).filter(Boolean);
	}

	/**
	 * Tags to show on the card. The Google Keep importer writes labels as "Keep/Label/Traits"
	 * (shown as "Traits", sub-labels as "Traits/sub") and stores pins/colours as tags like
	 * "Keep/Pinned" and "Keep/Color/Green"; those become Yarn pins/colours instead of chips.
	 */
	private tagNameCache: { src: string; map: Array<[string, string]> } | null = null;

	/**
	 * Display name for a tag, from the "Label names" setting. The longest matching
	 * prefix wins, so "Stories/lalkaomilad/Dates" shows as "A Portrait of Lalka by Milād/Dates".
	 */
	tagLabel(tag: string): string {
		const src = this.settings.tagNames;
		if (!this.tagNameCache || this.tagNameCache.src !== src) {
			const map: Array<[string, string]> = [];
			for (const line of src.split(/\r?\n/)) {
				const i = line.indexOf("=");
				if (i < 0) continue;
				const key = line.slice(0, i).trim().replace(/^#/, "").replace(/\/+$/, "").toLowerCase();
				const name = line.slice(i + 1).trim();
				if (key && name) map.push([key, name]);
			}
			map.sort((a, b) => b[0].length - a[0].length);
			this.tagNameCache = { src, map };
		}
		const lower = tag.toLowerCase();
		for (const [key, name] of this.tagNameCache.map) {
			if (lower === key) return name;
			if (lower.startsWith(key + "/")) return name + tag.slice(key.length);
		}
		return tag;
	}

	getTags(id: string): string[] {
		const seen = new Map<string, string>();
		for (const raw of this.rawTags(id)) {
			let tag = raw;
			const label = /^keep\/label\/(.+)$/i.exec(raw);
			if (label) tag = label[1];
			else if (/^keep(\/|$)/i.test(raw)) continue;
			if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
		}
		return [...seen.values()];
	}

	/** Pin/colour carried over from Google Keep import tags, if any. */
	private keepImport(id: string): { pinned: boolean; color?: string } {
		let pinned = false;
		let color: string | undefined;
		for (const raw of this.rawTags(id)) {
			if (/^keep\/pinned$/i.test(raw)) pinned = true;
			const c = /^keep\/colou?r\/(.+)$/i.exec(raw);
			if (c) color = KEEP_COLORS[c[1].toLowerCase().replace(/[^a-z]/g, "")];
		}
		return { pinned, color };
	}

	getStyle(id: string): NoteStyle {
		const f = this.file(id);
		const fm = f ? this.app.metadataCache.getFileCache(f)?.frontmatter : undefined;
		const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
		const keep = this.keepImport(id);
		// Yarn's own properties win; otherwise fall back to what Keep had.
		const pin = fm?.[PINNED_KEY];
		const pinned = pin === undefined || pin === null ? keep.pinned : pin === true || pin === "true";
		const ownColor = str(fm?.[COLOR_KEY]);
		const color = ownColor === "none" ? undefined : ownColor ?? keep.color;
		return { color, wallpaper: str(fm?.[WALLPAPER_KEY]), pinned };
	}

	async setStyle(id: string, patch: NoteStyle): Promise<void> {
		const f = this.file(id);
		if (!f) return;
		const set = (fm: Record<string, unknown>, key: string, v: string | undefined) => {
			if (v) fm[key] = v;
			else delete fm[key];
		};
		// Clearing a colour or pin that came from Keep needs an explicit "off" to override the tag.
		const keep = this.keepImport(id);
		// Keep the original modified time so colouring a note doesn't bump it to the top.
		await this.app.fileManager.processFrontMatter(
			f,
			(fm) => {
				if ("color" in patch) set(fm, COLOR_KEY, patch.color ?? (keep.color ? "none" : undefined));
				if ("wallpaper" in patch) set(fm, WALLPAPER_KEY, patch.wallpaper);
				if ("pinned" in patch) {
					if (patch.pinned) fm[PINNED_KEY] = true;
					else if (keep.pinned) fm[PINNED_KEY] = false;
					else delete fm[PINNED_KEY];
				}
			},
			{ mtime: f.stat.mtime },
		);
	}

	resolveImage(link: string, sourceId: string): string | null {
		// Only vault files: never fetch remote images.
		if (/^[a-z][a-z0-9+.-]*:/i.test(link)) return null;
		let path = link;
		try {
			path = decodeURIComponent(link);
		} catch {
			/* not URL-encoded, e.g. "50% off.png" */
		}
		const dest = this.app.metadataCache.getFirstLinkpathDest(path, sourceId);
		return dest && IMAGE_EXT.has(dest.extension.toLowerCase()) ? this.app.vault.getResourcePath(dest) : null;
	}

	/** A free "Untitled" path where Obsidian would put a new note (made from `source`, or from the open note). */
	untitledPath(source?: string): { parent: TFolder; path: string } {
		const parent = this.app.fileManager.getNewFileParent(source ?? this.app.workspace.getActiveFile()?.path ?? "");
		const dir = parent.isRoot() ? "" : parent.path + "/";
		let path = normalizePath(`${dir}Untitled.md`);
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${dir}Untitled ${i}.md`);
		return { parent, path };
	}

	/**
	 * Cut the selection out of the note and put it in a new note. The new note is written
	 * first, and the selection is only removed once the text is safely in it.
	 */
	async pullThread(editor: Editor, from?: TFile | null): Promise<void> {
		const text = editor.getSelection().replace(/^\s*\n/, "").replace(/\s+$/, "");
		if (!text) return;
		const st = this.settings;
		const src = from ?? this.app.workspace.getActiveFile();
		const { parent, path } = this.untitledPath();

		// The source note's tags, kept the way they were written: properties stay properties, #tags stay #tags.
		const cache = st.pullTags && src ? this.app.metadataCache.getFileCache(src) : null;
		const uniq = (tags: string[]) => tags.filter((t, i) => tags.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i);
		const propTags = uniq((parseFrontMatterTags(cache?.frontmatter) ?? []).map((t) => t.replace(/^#/, "")));
		const inlineTags = uniq((cache?.tags ?? []).map((t) => t.tag));
		const hasTag = (body: string, tag: string) => body.toLowerCase().split(/[\s,.;:!?()[\]{}"']+/).includes(tag.toLowerCase());
		/** The new note's text: whatever the template made, the pulled text, then the link back and the tags. */
		const build = (data: string): string => {
			let out = (data && !data.endsWith("\n") ? data + "\n" : data) + text + "\n";
			if (st.pullTraceNew === "link" && src) out += `\nPulled from ${this.app.fileManager.generateMarkdownLink(src, path)}\n`;
			const tags = inlineTags.filter((t) => !hasTag(out, t));
			if (tags.length) out += `\n${tags.join(" ")}\n`;
			return out;
		};

		let file: TFile | null = null;
		try {
			file = await this.createFromTemplate(parent, path);
			if (file) await this.app.vault.process(file, build);
			// Created with its text, so Templater's new-file trigger never sees an empty note to overwrite.
			else file = await this.app.vault.create(path, build(""));
			if (!(await this.app.vault.read(file)).includes(text)) throw new Error("the text did not arrive in the new note");
		} catch (e) {
			console.error("Yarn: pull thread failed", e);
			new Notice("Couldn't pull the thread. Nothing was removed from this note.");
			return;
		}
		const made = file;
		const fromProp = st.pullTraceNew === "property" && src ? `[[${this.app.metadataCache.fileToLinktext(src, made.path)}]]` : "";
		// The properties to carry over from the source note, matched whatever their capitalisation.
		const srcFm: Record<string, unknown> = (st.pullProps && src ? this.app.metadataCache.getFileCache(src)?.frontmatter : null) ?? {};
		const wanted = st.pullPropNames.split("\n").map((n) => n.trim().replace(/:$/, "").toLowerCase()).filter(Boolean);
		const kept = Object.keys(srcFm).filter((k) => wanted.includes(k.toLowerCase()) && srcFm[k] != null);
		if (fromProp || propTags.length || kept.length) {
			try {
				await this.app.fileManager.processFrontMatter(made, (fm) => {
					for (const k of kept) fm[Object.keys(fm).find((n) => n.toLowerCase() === k.toLowerCase()) ?? k] = srcFm[k];
					if (fromProp) fm["pulled-from"] = fromProp;
					if (propTags.length) {
						const have: string[] = (Array.isArray(fm.tags) ? fm.tags : typeof fm.tags === "string" ? fm.tags.split(/[,\s]+/) : []).filter(Boolean).map(String);
						fm.tags = uniq([...have.map((t) => t.replace(/^#/, "")), ...propTags]);
					}
				});
			} catch (e) {
				console.error("Yarn: pull thread could not set properties", e);
				new Notice("Pulled, but the new note's properties could not be set.");
			}
		}
		editor.replaceSelection(st.pullTraceOld ? this.app.fileManager.generateMarkdownLink(made, src?.path ?? "") : "");
		if (st.pullOpen === "stay") {
			const note = new Notice(`Pulled into “${made.basename}”. Tap to open.`, 6000);
			note.noticeEl.addEventListener("click", () => void this.app.workspace.getLeaf("tab").openFile(made));
		} else await this.app.workspace.getLeaf(st.pullOpen === "tab" ? "tab" : false).openFile(made);
	}

	/** A new note made by Templater from the pull-thread template (or its folder template); null when there is none. */
	private async createFromTemplate(parent: TFolder, path: string): Promise<TFile | null> {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const tp = (this.app as any).plugins?.plugins?.["templater-obsidian"]?.templater;
		if (typeof tp?.create_new_note_from_template !== "function") return null;
		let name = this.settings.pullTemplate.trim();
		if (!name && typeof tp.get_new_file_template_for_folder === "function") name = tp.get_new_file_template_for_folder(parent) ?? "";
		if (!name) return null;
		const template = [name, name + ".md"].map((n) => this.app.vault.getAbstractFileByPath(normalizePath(n))).find((f) => f instanceof TFile);
		if (!template) {
			if (this.settings.pullTemplate.trim()) new Notice(`Yarn: template “${name}” not found, pulling without it.`);
			return null;
		}
		const basename = path.slice(path.lastIndexOf("/") + 1, -3);
		const made = await tp.create_new_note_from_template(template, parent, basename, false);
		return made instanceof TFile ? made : null;
	}

	async createNote(leaf?: WorkspaceLeaf): Promise<void> {
		const { path } = this.untitledPath();
		const file = await this.app.vault.create(path, "");
		const target = leaf ?? this.app.workspace.getLeaf(false);
		await target.openFile(file, { active: true, state: { mode: "source" } });
		const view = target.view;
		if (view instanceof MarkdownView) view.editor.focus();
	}
}

class YarnView extends ItemView {
	plugin: YarnPlugin;
	board: Board | null = null;
	private pending: BoardState | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: YarnPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}
	getDisplayText(): string {
		return "Yarn";
	}
	getIcon(): string {
		return ICON;
	}

	getState(): Record<string, unknown> {
		const s: BoardState = this.board ? this.board.state : this.plugin.lastState;
		return { ...super.getState(), ...s };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state ?? {}) as BoardState;
		if (this.board) await this.board.restore(s);
		else this.pending = s;
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		const p = this.plugin;
		const host: BoardHost = {
			listNotes: () => p.listNotes(),
			read: async (id) => {
				const f = p.file(id);
				return f ? this.app.vault.cachedRead(f) : "";
			},
			getStyle: (id) => p.getStyle(id),
			getTags: (id) => p.getTags(id),
			tagLabel: (tag) => p.tagLabel(tag),
			setStyle: (id, patch) => p.setStyle(id, patch),
			resolveImage: (link, src) => p.resolveImage(link, src),
			open: (id, newTab) => {
				const f = p.file(id);
				if (!f) return;
				const card = newTab || !p.resonant ? null : this.contentEl.querySelector<HTMLElement>(`.yarn-column .yarn-card[data-id="${CSS.escape(id)}"]`);
				if (card) openFrom(card, "card");
				const target = newTab ? this.app.workspace.getLeaf("tab") : this.leaf;
				void target.openFile(f, { active: true });
			},
			create: () => {
				const fab = p.resonant ? this.contentEl.querySelector<HTMLElement>(".yarn-fab") : null;
				if (fab) openFrom(fab, "new");
				void p.createNote(this.leaf);
			},
			remove: async (id) => {
				const f = p.file(id);
				if (!f) return;
				await this.app.fileManager.trashFile(f);
				new Notice(`Deleted “${f.basename}”`);
			},
			pickImage: () => new ImagePicker(this.app).pick(),
			isDark: () => document.body.classList.contains("theme-dark"),
			icon: (el, name) => setIcon(el, name),
			get previewLines() {
				return p.settings.previewLines;
			},
			get chipOverflow() {
				return p.settings.chipOverflow;
			},
			get overflow() {
				return p.settings.overflow;
			},
			get layout() {
				return p.settings.layout;
			},
			get sortKind() {
				return p.settings.sort === "name" ? ("name" as const) : ("date" as const);
			},
			get scrubber() {
				return p.settings.scrubber;
			},
			get fabColor() {
				return p.settings.fabColor;
			},
			get chromeHidden() {
				return p.settings.hideChrome;
			},
			setChromeHidden: (hidden) => p.setChromeHidden(hidden),
			bottomInset: () => p.bottomInset(),
			index: p.searchIndex,
			setLayout: (layout) => {
				p.settings.layout = layout;
				void p.saveSettings();
			},
		};
		this.contentEl.empty();
		this.board = new Board(this.contentEl, host);
		p.updateChrome();
		await this.board.restore(this.pending ?? p.lastState);
		this.pending = null;
		// Android back button closes the colour sheet first.
		this.scope?.register([], "Escape", () => {
			if (this.board?.sheetOpen) {
				this.board.closeSheet();
				return false;
			}
			return true;
		});
	}

	async onClose(): Promise<void> {
		if (this.board) {
			this.plugin.lastState = this.board.state;
			if (this.board.timings.length) this.plugin.lastTimings = this.board.timings;
			this.board.destroy();
			this.board = null;
		}
		this.syncTheme(false);
		this.plugin.updateChrome();
	}

	private feel: (() => void) | null = null;
	/** Resonance on or off for this board: its class, its palette and its interaction layer. */
	syncTheme(on: boolean): void {
		// Board turns the element it is given into its root (it adds "yarn-root" to contentEl itself), so the
		// root is this view's own content element, not a child of it.
		const p = this.plugin, root = this.board ? this.contentEl : null;
		if (root) p.themeScope(root);
		this.contentEl.classList.toggle("yg", on && !!root);
		if (on && root && !this.feel) this.feel = attachFeel(this.contentEl, { restAfter: () => (p.settings.resonanceRest ? 3500 : 0) });
		else if ((!on || !root) && this.feel) {
			this.feel();
			this.feel = null;
			this.contentEl.classList.remove("is-resting");
		}
	}
}

/** The board for one note's weave. The arrangement is kept in a ```weave block inside that note. */
class WeaveView extends ItemView {
	plugin: YarnPlugin;
	weave: Weave | null = null;
	file: TFile | null = null;
	navigation = true;
	/** What we last wrote to (or read from) the block, to tell our own saves from outside edits. */
	private lastBody = "";
	private saveTimer = 0;
	private pendingModel: WeaveModel | null = null;
	private reloadTimer = 0;

	constructor(leaf: WorkspaceLeaf, plugin: YarnPlugin) {
		super(leaf);
		this.plugin = plugin;
		// Ctrl/Cmd+F finds a note in the weave, as it finds text in a note
		this.scope = new Scope(this.app.scope);
		this.scope.register(["Mod"], "f", () => {
			this.weave?.openFind();
			return false;
		});
	}

	getViewType(): string {
		return WEAVE_VIEW;
	}
	getDisplayText(): string {
		return this.file ? "Weave: " + this.file.basename : "Weave";
	}
	getIcon(): string {
		return WEAVE_ICON;
	}
	getState(): Record<string, unknown> {
		return { ...super.getState(), file: this.file?.path };
	}
	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const path = (state as { file?: string } | null)?.file;
		const f = path ? this.plugin.file(path) : null;
		if (f && f !== this.file) {
			await this.flush();
			this.file = f;
			await this.loadWeave();
		}
		await super.setState(state, result);
	}
	async onClose(): Promise<void> {
		await this.flush();
		window.clearTimeout(this.reloadTimer);
		this.weave?.destroy();
		this.weave = null;
		this.syncTheme();
		this.plugin.updateChrome();
	}

	private feel: (() => void) | null = null;
	/** The Resonance look is one of the weave looks; when it is the one in use, give it its palette and motion. */
	syncTheme(): void {
		const p = this.plugin, root = this.weave ? this.contentEl.querySelector<HTMLElement>(".yw-root") : null;
		p.themeScope(root);
		const on = !!root && p.settings.weave.skin === "resonance";
		if (on && !this.feel) this.feel = attachFeel(this.contentEl, { restAfter: () => 0 });
		else if (!on && this.feel) {
			this.feel();
			this.feel = null;
		}
	}

	private dest(link: string): TFile | null {
		return this.file ? this.plugin.linkDest(link, this.file.path) : null;
	}

	/** Read the note and bring its weave in step with its links. Returns the model and whether the block needs rewriting. */
	private read(text: string): { model: WeaveModel; dirty: boolean } {
		const file = this.file as TFile;
		const { model, dirty, body } = this.plugin.readWeave(file, text);
		if (body !== null) this.lastBody = body;
		return { model, dirty };
	}

	private async loadWeave(): Promise<void> {
		const file = this.file;
		if (!file) return;
		const p = this.plugin;
		const { model, dirty } = this.read(await this.app.vault.read(file));
		const host: WeaveHost = {
			title: file.basename,
			info: (link) => {
				const d = this.dest(link);
				const name = d ? d.basename : link.split("/").pop() || link;
				return { title: d && isPlaceholderTitle(name) ? "" : name, missing: !d };
			},
			read: async (link) => {
				const d = this.dest(link);
				if (!d) return "";
				const pv = buildPreview(await this.app.vault.cachedRead(d), d.basename, 12);
				return pv.lines.map((l) => (l.kind === "bullet" ? "• " : l.kind === "task" ? (l.done ? "☑ " : "☐ ") : "") + l.text).join("\n") + (pv.truncated ? " …" : "");
			},
			// the board's search index: notes it has already read are free, and what is read here helps the board too
			searchText: async (link) => {
				const d = this.dest(link);
				if (!d) return "";
				const note = { id: d.path, title: d.basename, mtime: d.stat.mtime };
				if (!p.searchIndex.has(note)) await p.searchIndex.fill([note]);
				return p.searchIndex.text(note) ?? "";
			},
			noteText: async (link) => {
				const d = this.dest(link);
				return d ? this.app.vault.cachedRead(d) : "";
			},
			open: (link) => {
				const d = this.dest(link);
				if (d) void this.app.workspace.getLeaf(!Platform.isMobile).openFile(d);
				else void this.app.workspace.openLinkText(link, file.path, !Platform.isMobile);
			},
			openSource: () => void this.app.workspace.getLeaf(Platform.isMobile ? false : "tab").openFile(file, { active: true }),
			save: (m) => this.queueSave(m),
			// right-click menu on a note: desktop only (on a phone a long press lifts the note)
			menu: Platform.isMobile
				? undefined
				: (e, items) => {
						const menu = new Menu();
						for (const it of items)
							menu.addItem((mi) => {
								mi.setTitle(it.title).onClick(() => it.run());
								if (it.icon) mi.setIcon(it.icon);
								if (it.warning) mi.setWarning(true);
							});
						menu.showAtMouseEvent(e);
					},
			snip: (link, m) => this.snip(link, m),
			addNote: (place) => this.addNote(place),
			get fabColor() {
				return p.settings.fabColor;
			},
			ui: p.settings.weave,
			flags: (p.settings.weaveFlags[file.path] = p.settings.weaveFlags[file.path] ?? {}),
			saveUi: () => {
				void p.saveSettings();
				p.applyTheme(); // the look may have been switched from the weave's own Options
			},
			isDark: () => document.body.classList.contains("theme-dark"),
			get chromeHidden() {
				return p.settings.hideChrome;
			},
			setChromeHidden: (hidden) => p.setChromeHidden(hidden),
		};
		this.weave?.destroy();
		this.contentEl.empty();
		this.weave = new Weave(this.contentEl, host, model);
		this.syncTheme();
		p.updateChrome(); // also sets the bottom inset
		if (dirty) this.queueSave(model);
		// refresh the tab title
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
	}

	private queueSave(model: WeaveModel): void {
		this.pendingModel = model;
		window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => void this.flush(), 400);
	}
	private async flush(): Promise<void> {
		window.clearTimeout(this.saveTimer);
		const model = this.pendingModel, file = this.file;
		this.pendingModel = null;
		if (!model || !file) return;
		const body = serializeWeave(model);
		if (body === this.lastBody) return;
		this.lastBody = body;
		await this.app.vault.process(file, (text) => replaceBlock(text, body));
	}

	/**
	 * Snip a note: remove its links from this note and write the weave without it, in one go.
	 * Returns how to undo that: links back, weave saved as given.
	 */
	private async snip(link: string, model: WeaveModel): Promise<((m: WeaveModel) => Promise<void>) | null> {
		const file = this.file;
		if (!file) return null;
		// this write carries the whole arrangement, so a save still waiting would only repeat it
		window.clearTimeout(this.saveTimer);
		this.pendingModel = null;
		const keyOf = this.plugin.weaveKey(file);
		const key = keyOf(link);
		const body = serializeWeave(model);
		let before = "", after = "";
		await this.app.vault.process(file, (text) => {
			const cut = cutLinks(text, (l) => keyOf(l) === key);
			before = text;
			after = replaceBlock(cut.text, body);
			return after;
		});
		this.lastBody = body;
		return async (m) => {
			if (this.file !== file) return;
			window.clearTimeout(this.saveTimer);
			this.pendingModel = null;
			const back = serializeWeave(m);
			await this.app.vault.process(file, (now) => uncutLinks(now, before, after, [link], back));
			this.lastBody = back;
		};
	}

	/**
	 * The weave's + button: a new note where Obsidian puts new notes made from this one (Templater's folder
	 * templates apply as they do to any new note), its link added to this note and the weave saved with it in
	 * one write, then the note opened to write in.
	 */
	private async addNote(place: (link: string) => WeaveModel): Promise<WeaveModel | null> {
		const file = this.file;
		if (!file) return null;
		// this write carries the whole arrangement, so a save still waiting would only repeat it
		window.clearTimeout(this.saveTimer);
		this.pendingModel = null;
		const made = await this.app.vault.create(this.plugin.untitledPath(file.path).path, "");
		let model: WeaveModel | null = null;
		await this.app.vault.process(file, (text) => {
			const link = this.app.metadataCache.fileToLinktext(made, file.path, true);
			model = place(link);
			const body = serializeWeave(model);
			this.lastBody = body;
			return replaceBlock(addLink(text, link, this.plugin.settings.weave.addHeading ?? ""), body);
		});
		// opened once the weave has taken the new arrangement (on a phone the note takes the weave's place)
		window.setTimeout(async () => {
			const leaf = this.app.workspace.getLeaf(!Platform.isMobile);
			await leaf.openFile(made, { active: true, state: { mode: "source" } });
			if (leaf.view instanceof MarkdownView) leaf.view.editor.focus();
		}, 0);
		return model;
	}

	/** The note was modified: by us (ignored), or by the user or a sync (links may have come or gone). */
	sourceChanged(): void {
		window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(() => void this.reload(), 500);
	}
	private async reload(): Promise<void> {
		const file = this.file, weave = this.weave;
		if (!file || !weave) return;
		if (weave.busy || this.pendingModel) return this.sourceChanged();
		const before = serializeWeave(weave.model);
		const { model, dirty } = this.read(await this.app.vault.read(file));
		if (serializeWeave(model) === before) return;
		weave.setModel(model);
		if (dirty) this.queueSave(model);
	}
	renamed(oldPath: string): void {
		const flags = this.plugin.settings.weaveFlags;
		if (this.file && flags[oldPath]) {
			flags[this.file.path] = flags[oldPath];
			delete flags[oldPath];
			void this.plugin.saveSettings();
		}
		void this.loadWeave();
	}
}

class ImagePicker extends FuzzySuggestModal<TFile> {
	private resolve: (v: string | null) => void = () => {};
	private chosen = false;

	constructor(app: App) {
		super(app);
		this.setPlaceholder("Pick an image from your vault");
	}
	pick(): Promise<string | null> {
		return new Promise((res) => {
			this.resolve = res;
			this.open();
		});
	}
	getItems(): TFile[] {
		return this.app.vault.getFiles().filter((f) => IMAGE_EXT.has(f.extension.toLowerCase()));
	}
	getItemText(item: TFile): string {
		return item.path;
	}
	onChooseItem(item: TFile): void {
		this.chosen = true;
		this.resolve(`[[${item.path}]]`);
	}
	onClose(): void {
		super.onClose();
		// onChooseItem fires after close on some versions; wait a tick before reporting "cancelled".
		window.setTimeout(() => {
			if (!this.chosen) this.resolve(null);
		}, 50);
	}
}

class YarnSettingTab extends PluginSettingTab {
	plugin: YarnPlugin;
	constructor(app: App, plugin: YarnPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const s = this.plugin.settings;
		const save = async (refresh = true) => {
			await this.plugin.saveSettings();
			if (refresh)
				this.plugin.forEachView((v) => {
					v.board?.clearCache();
					void v.board?.refresh();
				});
		};

		new Setting(containerEl)
			.setName("Global theme")
			.setDesc("The look of the board and of weaves. Basic follows your Obsidian theme. Resonance is a white surface whose notes rise out of it on soft coloured light.")
			.addDropdown((d) =>
				d
					.addOptions({ basic: "Basic", resonance: "Resonance" })
					.setValue(s.globalTheme)
					.onChange(async (v) => {
						s.globalTheme = v as YarnSettings["globalTheme"];
						// Weaves follow the global theme, and can still be given another look of their own afterwards.
						if (s.globalTheme === "resonance") s.weave.skin = "resonance";
						else if (s.weave.skin === "resonance") s.weave.skin = "snap";
						await save(false);
						this.plugin.forEachWeave((w) => w.weave?.restyle());
						this.plugin.updateChrome();
						this.display();
					}),
			);
		if (s.globalTheme === "resonance") {
			new Setting(containerEl)
				.setName("Resonance palette")
				.setDesc("The colour of the light under the notes and of the accent.")
				.addDropdown((d) =>
					d
						.addOptions({ aura: "Aura (pink and violet)", tide: "Tide (blue and aqua)", ember: "Ember (coral and amber)", meadow: "Meadow (green and teal)" })
						.setValue(s.resonancePalette)
						.onChange(async (v) => {
							s.resonancePalette = v as YarnSettings["resonancePalette"];
							await save(false);
							this.plugin.updateChrome();
						}),
				);
			new Setting(containerEl)
				.setName("Resonance shadows")
				.setDesc("The soft shade inside notes and scenes: tinted with the palette's colour, or plain grey.")
				.addDropdown((d) =>
					d
						.addOptions({ colour: "Coloured", grey: "Grey" })
						.setValue(s.resonanceShade === "grey" ? "grey" : "colour")
						.onChange(async (v) => {
							s.resonanceShade = v as YarnSettings["resonanceShade"];
							await save(false);
							this.plugin.updateChrome();
						}),
				);
			new Setting(containerEl)
				.setName("Rest when idle")
				.setDesc("Resonance: the search bar and the + button fade away after a few seconds without input, and return when you move, scroll or tap.")
				.addToggle((t) => t.setValue(s.resonanceRest).onChange(async (v) => ((s.resonanceRest = v), await save(false))));
		}

		new Setting(containerEl)
			.setName("Open on startup")
			.setDesc("Show the board when Obsidian starts, instead of the usual landing page.")
			.addToggle((t) => t.setValue(s.openOnStartup).onChange(async (v) => ((s.openOnStartup = v), await save(false))));

		new Setting(containerEl)
			.setName("Folder")
			.setDesc("Only show notes inside this folder. Leave empty for the whole vault. New notes still follow Obsidian's “Default location for new notes”.")
			.addText((t) => t.setPlaceholder("e.g. Notes").setValue(s.folder).onChange(async (v) => ((s.folder = v), await save())));

		new Setting(containerEl)
			.setName("Label names")
			.setDesc("Show a short tag under a longer name on cards and in the label list, one per line: Stories/lalkaomilad = A Portrait of Lalka by Milād. Searching still uses the tag itself, and sub-tags carry the name, e.g. Stories/lalkaomilad/Dates.")
			.addTextArea((t) => {
				t.setPlaceholder("Stories/lalkaomilad = A Portrait of Lalka by Milād")
					.setValue(s.tagNames)
					.onChange(async (v) => {
						s.tagNames = v;
						await save(false);
						this.plugin.forEachView((view) => view.board?.retag());
					});
				t.inputEl.rows = 4;
				t.inputEl.style.width = "100%";
			});

		new Setting(containerEl)
			.setName("Excluded folders")
			.setDesc("Comma-separated folders to hide, e.g. Templates, Archive.")
			.addTextArea((t) => t.setValue(s.exclude).onChange(async (v) => ((s.exclude = v), await save())));

		new Setting(containerEl)
			.setName("Hide Obsidian toolbars")
			.setDesc("While the board or a weave is open, hide Obsidian's top header and bottom bar. You can also toggle this from the button in the board's search bar or at the end of a weave's buttons.")
			.addToggle((t) =>
				t.setValue(s.hideChrome).onChange(async (v) => {
					s.hideChrome = v;
					await save(false);
					this.plugin.updateChrome();
				}),
			);

		new Setting(containerEl)
			.setName("Card font")
			.setDesc("Your phone's system font (airier, like most note apps) or Obsidian's interface font.")
			.addDropdown((d) =>
				d
					.addOptions({ system: "System font", obsidian: "Obsidian font" })
					.setValue(s.cardFont)
					.onChange(async (v) => {
						s.cardFont = v as YarnSettings["cardFont"];
						await save(false);
						this.plugin.updateChrome();
					}),
			);

		new Setting(containerEl).setName("Sort by").addDropdown((d) =>
			d
				.addOptions({ modified: "Last edited", created: "Created", name: "Name" })
				.setValue(s.sort)
				.onChange(async (v) => ((s.sort = v as YarnSettings["sort"]), await save())),
		);

		new Setting(containerEl)
			.setName("Preview lines")
			.setDesc("How many lines of each note to show on its card.")
			.addSlider((sl) =>
				sl
					.setLimits(2, 20, 1)
					.setValue(s.previewLines)
					.setDynamicTooltip()
					.onChange(async (v) => ((s.previewLines = v), await save())),
			);

		new Setting(containerEl)
			.setName("Date scrubber")
			.setDesc("A handle on the right edge appears while you scroll. Drag it to jump through your notes by month (or by letter when sorted by name).")
			.addToggle((t) =>
				t.setValue(s.scrubber).onChange(async (v) => {
					s.scrubber = v;
					await save(false);
					this.plugin.forEachView((view) => view.board?.updateScrubber());
				}),
			);

		new Setting(containerEl)
			.setName("Long label chips")
			.setDesc("How a label that is too long for its card ends.")
			.addDropdown((d) =>
				d
					.addOptions({ fade: "Fade out", ellipsis: "Three dots …" })
					.setValue(s.chipOverflow)
					.onChange(async (v) => {
						s.chipOverflow = v as YarnSettings["chipOverflow"];
						await save(false);
						this.plugin.forEachView((view) => view.board?.retag());
					}),
			);

		new Setting(containerEl)
			.setName("Long note indicator")
			.setDesc("How a card shows that its note continues past the preview.")
			.addDropdown((d) =>
				d
					.addOptions({ ellipsis: "Three dots …", fade: "Fade out", none: "None" })
					.setValue(s.overflow)
					.onChange(async (v) => ((s.overflow = v as YarnSettings["overflow"]), await save())),
			);

		const fabSetting = new Setting(containerEl)
			.setName("+ button colour")
			.setDesc("Pick a preset, or choose any colour with the picker.");
		const swatches = fabSetting.controlEl.createDiv({ cls: "yarn-fab-presets" });
		let picker: { setValue(v: string): unknown } | null = null;
		const setFab = async (color: string) => {
			s.fabColor = color;
			paintPresets();
			if (color) picker?.setValue(color);
			await this.plugin.saveSettings();
			this.plugin.forEachView((v) => v.board?.applyFabColor());
			this.plugin.forEachWeave((v) => v.weave?.applyFabColor());
		};
		const paintPresets = () =>
			swatches.querySelectorAll<HTMLElement>(".yarn-fab-preset").forEach((b) =>
				b.toggleClass("is-selected", (b.dataset.color || "").toLowerCase() === s.fabColor.toLowerCase()),
			);
		for (const preset of FAB_PRESETS) {
			const b = swatches.createEl("button", { cls: "yarn-fab-preset", attr: { "aria-label": preset.label, "data-color": preset.color } });
			if (preset.color) b.style.backgroundColor = preset.color;
			else b.addClass("is-accent");
			b.addEventListener("click", () => void setFab(preset.color));
		}
		paintPresets();
		fabSetting.addColorPicker((cp) => {
			picker = cp;
			cp.setValue(s.fabColor || "#8e6cef").onChange((v) => {
				if (v.toLowerCase() !== s.fabColor.toLowerCase()) void setFab(v);
			});
		});
		fabSetting.controlEl.addClass("yarn-fab-setting");

		new Setting(containerEl).setName("Pull thread").setDesc("Select text in a note and choose “Pull thread” to move it into a new note of its own.").setHeading();

		new Setting(containerEl)
			.setName("After pulling")
			.setDesc("Stay to keep pulling threads out of the same note, or go straight to the new one.")
			.addDropdown((d) =>
				d
					.addOptions({ stay: "Stay in this note", open: "Open the new note", tab: "Open the new note in a new tab" })
					.setValue(s.pullOpen)
					.onChange(async (v) => ((s.pullOpen = v as YarnSettings["pullOpen"]), await save(false))),
			);

		new Setting(containerEl)
			.setName("Trace in the new note")
			.setDesc("How the new note remembers where it came from: a “pulled-from” property, or a “Pulled from” link under the text.")
			.addDropdown((d) =>
				d
					.addOptions({ none: "None", property: "Property", link: "Link under the text" })
					.setValue(s.pullTraceNew)
					.onChange(async (v) => ((s.pullTraceNew = v as YarnSettings["pullTraceNew"]), await save(false))),
			);

		new Setting(containerEl)
			.setName("Trace in the old note")
			.setDesc("Leave a link to the new note where the text was.")
			.addToggle((t) => t.setValue(s.pullTraceOld).onChange(async (v) => ((s.pullTraceOld = v), await save(false))));

		new Setting(containerEl)
			.setName("Keep tags")
			.setDesc("Give the new note the old note's tags. Tags in properties go to properties; #tags in the text go on a last line.")
			.addToggle((t) => t.setValue(s.pullTags).onChange(async (v) => ((s.pullTags = v), await save(false))));

		new Setting(containerEl)
			.setName("Keep properties")
			.setDesc("Give the new note these properties from the old note, one name per line. They replace what the template sets, so with “created” a pulled thread keeps the date it was first written.")
			.addToggle((t) => t.setValue(s.pullProps).onChange(async (v) => ((s.pullProps = v), await save(false))))
			.addTextArea((t) => {
				t.setPlaceholder("created").setValue(s.pullPropNames).onChange(async (v) => ((s.pullPropNames = v), await save(false)));
				t.inputEl.rows = 3;
			});

		new Setting(containerEl)
			.setName("Template")
			.setDesc("With Templater installed, the new note starts from this template, and the pulled text goes at the end. Leave empty to use the folder template set in Templater, if there is one.")
			.addText((t) => t.setPlaceholder("e.g. Templates/New note").setValue(s.pullTemplate).onChange(async (v) => ((s.pullTemplate = v), await save(false))));

		new Setting(containerEl).setName("Weaves").setHeading();
		const w = s.weave;
		const saveWeave = async () => {
			await this.plugin.saveSettings();
			this.plugin.forEachWeave((v) => v.weave?.restyle());
			this.plugin.applyTheme();
		};
		new Setting(containerEl)
			.setName("Look")
			.setDesc("How weaves are drawn. You can also switch this from Options inside a weave.")
			.addDropdown((d) =>
				d
					.addOptions(WEAVE_SKINS.filter((k) => !k.archived).reduce<Record<string, string>>((o, k) => ((o[k.id] = k.name), o), {}))
					.setValue(w.skin)
					.onChange(async (v) => ((w.skin = v), await saveWeave())),
			);
		new Setting(containerEl)
			.setName("Default lanes left of the thread")
			.setDesc("For new weaves. Comma separated; leave empty for none.")
			.addText((t) => t.setValue(w.defLeft).onChange(async (v) => ((w.defLeft = v), await saveWeave())));
		new Setting(containerEl)
			.setName("Default name of the middle lane")
			.addText((t) => t.setPlaceholder("Thread").setValue(w.defThread).onChange(async (v) => ((w.defThread = v), await saveWeave())));
		new Setting(containerEl)
			.setName("Default lanes right of the thread")
			.setDesc("For new weaves. Comma separated; leave empty for none.")
			.addText((t) => t.setValue(w.defRight).onChange(async (v) => ((w.defRight = v), await saveWeave())));
		new Setting(containerEl)
			.setName("Heading for new notes")
			.setDesc("The + button in a weave makes a new note, puts it loose in the scene you are on and links it at the end of the weave's note. Name a heading, such as “Weave Seams”, to gather those links under it instead; it is added at the end of the note when the note has none.")
			.addText((t) => t.setPlaceholder("End of the note").setValue(w.addHeading ?? "").onChange(async (v) => ((w.addHeading = v), await this.plugin.saveSettings())));
		new Setting(containerEl)
			.setName("Pin the basket")
			.setDesc("Keeps the basket in view at the top or bottom of a weave while the scenes scroll.")
			.addDropdown((d) =>
				d
					.addOptions({ off: "Not pinned", top: "Pin to top", bottom: "Pin to bottom" })
					.setValue(w.basketPin)
					.onChange(async (v) => ((w.basketPin = v as WeaveUi["basketPin"]), await saveWeave())),
			);
		new Setting(containerEl)
			.setName("Open basket and loose strips show")
			.setDesc("All their notes, or one row you scroll sideways. Closing either hides its notes.")
			.addDropdown((d) =>
				d
					.addOptions({ full: "All their notes", one: "One row" })
					.setValue(w.trayRows)
					.onChange(async (v) => ((w.trayRows = v as WeaveUi["trayRows"]), await saveWeave())),
			);
		new Setting(containerEl)
			.setName("Loose strip")
			.setDesc("Where each scene keeps its loose notes.")
			.addDropdown((d) =>
				d
					.addOptions({ bottom: "Below the thread", top: "Above the thread" })
					.setValue(w.loosePos)
					.onChange(async (v) => ((w.loosePos = v as WeaveUi["loosePos"]), await saveWeave())),
			);
		new Setting(containerEl)
			.setName("Loose strips start minimized")
			.setDesc("Each scene still remembers it once you open or minimize its strip.")
			.addToggle((t) => t.setValue(w.looseDefaultMin).onChange(async (v) => ((w.looseDefaultMin = v), await saveWeave())));
		new Setting(containerEl)
			.setName("Weave width")
			.setDesc("How wide the scenes may grow on a wide window. On a phone the weave always fills the screen.")
			.addDropdown((d) =>
				d
					.addOptions({ narrow: "Narrow", medium: "Medium", wide: "Wide" })
					.setValue(w.width ?? "narrow")
					.onChange(async (v) => ((w.width = v as WeaveUi["width"]), await saveWeave())),
			);
		new Setting(containerEl)
			.setName("Number the notes on the thread")
			.setDesc("Shows 1, 2, 3… beside each note in the middle lane. Turn off to hide the numbers in every weave.")
			.addToggle((t) => t.setValue(w.showNumbers).onChange(async (v) => ((w.showNumbers = v), await saveWeave())));
		new Setting(containerEl)
			.setName("Keep the thread centred")
			.setDesc("With lanes on one side only, the scenes move sideways into the free margin so the thread sits in the middle of the window. No lane gets narrower; with no margin to spare (a phone, or the Wide setting on a small window) nothing moves.")
			.addToggle((t) => t.setValue(!!w.centerThread).onChange(async (v) => ((w.centerThread = v), await saveWeave())));

		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: `Long-press a card to colour it or give it a wallpaper. These, and pins, are stored in the note's properties as “${COLOR_KEY}”, “${WALLPAPER_KEY}” and “${PINNED_KEY}”, so they sync with the note.`,
		});
	}
}

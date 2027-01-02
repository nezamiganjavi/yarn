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
	EditorPosition,
	TFolder,
	debounce,
	getFrontMatterInfo,
	parseYaml,
	getAllTags,
	parseFrontMatterTags,
	MarkdownPostProcessorContext,
	normalizePath,
	setIcon,
	Scope,
} from "obsidian";
import { Board, BoardHost, BoardLook, BoardState, NoteRef, NoteStyle, RISE, SearchTiming } from "./board";
import { FloatWindow } from "./float";
import { SearchIndex } from "./searchindex";
import { openSyncLog, readSyncStatus, watchSyncStatus } from "./syncstatus";
import { NativePlus } from "./nativeplus";
import { FileListWeaves } from "./filelist";
import { FreshNote } from "./freshnote";
import { NoteSheet } from "./notesheet";
import { FAB_PRESETS, colorById } from "./palette";
import { weaveText, isPlaceholderTitle } from "./preview";
import { WEAVE_SKINS, Weave, WeaveHost, WeaveSpot, WeaveUi, Written, liveSkin } from "./weave";
import { attachFeel, openFrom } from "./feel";
import { WeaveModel, addLink, allItems, cleanId, cutLinks, extractLinks, findBlock, parseWeave, reconcile, relinkBlock, replaceBlock, seedWeave, serializeWeave, unaddLink, triagedKey, uncutLinks } from "./weavemodel";
import { NotePicker, TaggedPicker } from "./pickers";
import { PAINTINGS, ofTheDay } from "./pictures";
import { LOOM_ICON, LOOM_ICON_SVG, LOOM_KEY, LOOM_VIEW, LoomImport, LoomRecut, LoomView, makeLoom } from "./loomview";
import type { LoomLook } from "./loom";
import { SCALPEL, SCALPEL_SVG } from "./loompage";
import { forgetAddresses } from "./loomthemes";

export const VIEW_TYPE = "yarn-view";
export const WEAVE_VIEW = "yarn-weave";
const WEAVE_ICON = "yarn-weave";
/** Basket weave. Drawn on Obsidian's 24 grid; the bars sit where a 16px icon has whole pixels. */
const WEAVE_ICON_SVG =
	'<g transform="scale(4.16667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
	'<path d="M3 3.75h7.5M3 8.25h7.5"/><path d="M15.75 3v7.5M20.25 3v7.5"/>' +
	'<path d="M3.75 13.5V21M8.25 13.5V21"/><path d="M13.5 15.75H21M13.5 20.25H21"/></g>';
const COLOR_KEY = "card-color";
const WALLPAPER_KEY = "card-wallpaper";
const PINNED_KEY = "card-pinned";
const BIG_KEY = "card-big";
/** On a weave's note: its ID, and the tag notes were last added from. */
const WEAVE_ID_KEY = "weave-id";
const WEAVE_TAG_KEY = "weave-tag";
/** Where this device keeps which notes were renamed (see noteRenamed). */
const RENAMES = "yarn-renamed-notes";
const HEIGHT = "yarn-picture-height";
const CHROME_CLASS = "yarn-chrome-hidden";
/** No header above boards and weaves, whichever tab is active: they must not change height when their tab is opened. */
const BARE_CLASS = "yarn-bare";
const ICON = "yarn-ball";
/** A little ball of yarn with a loose thread (drawn on a 24×24 grid, scaled up to Obsidian's 100×100). */
const ICON_SVG =
	'<g transform="scale(4.16667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
	// one thread: the lowest wrap turns up into the ball's right side, round the top and down the left, and runs off as the loose end
	'<path d="M2.39 9.17A24.95 24.95 0 0 0 13.07 17.47A4.1 4.1 0 0 0 17.8 16.26A8.75 8.75 0 1 0 2.25 10.75A9.5 11 0 0 0 11.75 21.75H21.5"/>' +
	// two more wraps, their left ends free so they don't clot at 14 to 16px
	'<path d="M7.17 7.78A20.35 20.35 0 0 0 18.95 14.41"/><path d="M11.23 5.82A16.05 16.05 0 0 0 19.73 10.18"/></g>';
const PULL_ICON = "yarn-pull-thread";
/** A note whose own outline comes undone into a loose thread (24×24 grid, scaled up to Obsidian's 100×100). */
const PULL_ICON_SVG =
	'<g transform="scale(4.16667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
	// the outline: from its open right side, over the top, down the left, and off along the bottom as the thread
	'<path d="M17 12V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4c4 0 3-4.5 6.5-4.5 3 0 3 3 6.5 3"/>' +
	// two lines of text
	'<path d="M7 8h6"/><path d="M7 12.5h3"/></g>';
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
	fabColor: string;
	/** Lines of "tag = Display name". */
	tagNames: string;
	hideChrome: boolean;
	/** Android: what Obsidian's own + does outside weaves: its whole menu, or a new note at once. */
	nativePlus: "menu" | "note";
	cardFont: "system" | "obsidian";
	/** The look of the whole plugin: the board, its sheets and weaves. */
	globalTheme: "basic" | "default" | "resonance";
	/** Default: a book serif for titles alone, for titles and writing, or a sans for everything. Up to 1.6.1 this was `defaultType`, without the first. */
	typeface: "titles" | "book" | "cozy";
	/** Default: what lies above the pinned notes when none has a picture: "yarn" (its paintings), "none", or "folder:" and a path. */
	pinPicture: string;
	/** Default: big notes on phones too. Of its own, since settings may be synced with a computer. */
	bigOnPhone: boolean;
	/** Settings may sync between devices, so whether phones show the picture is asked apart from which one it is. */
	pictureOnPhone: boolean;
	/** How much of the picture shows above the pinned notes, 1 being the usual. Only where a new device starts from: see rise. */
	pictureRise: number;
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
	/** Desktop: the shortcut that goes between the floating window and the app in use before it. */
	floatKey: string;
	weave: WeaveUi;
	/** Per note path: which scenes are folded and which loose strips are minimized. */
	weaveFlags: Record<string, Record<string, boolean>>;
	/** How the page of a Loom looks, on every device. */
	loom: Partial<LoomLook>;
}

/** The Default theme's board: roomier cards that fill the width, and the row of tags. */
const DEFAULT_LOOK: BoardLook = { card: 250, maxCard: 360, gap: 16, tagRow: true, panel: true, big: true };

const DEFAULTS: YarnSettings = {
	openOnStartup: true,
	folder: "",
	exclude: "",
	sort: "modified",
	previewLines: 10,
	scrubber: true,
	overflow: "ellipsis",
	chipOverflow: "fade",
	fabColor: "",
	tagNames: "",
	hideChrome: false,
	nativePlus: "menu",
	cardFont: "system",
	globalTheme: "basic",
	typeface: "titles",
	pinPicture: "yarn",
	bigOnPhone: false,
	pictureOnPhone: false,
	pictureRise: 1,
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
	floatKey: "Ctrl+Shift+Y",
	weave: { skin: "snap", form: "snap", carry: "seam", density: "peek", loosePos: "bottom", looseDefaultMin: false, basketPin: "off", timeline: true, trayRows: "full", showNumbers: true, width: "narrow", defLeft: "Keep in mind", defThread: "Thread", defRight: "Texture" },
	weaveFlags: {},
	loom: {},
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
	/** The small window that stays on top of other apps. Null on phones and tablets. */
	floating: FloatWindow | null = null;
	turnedOn: Set<string> | null = null;

	async onload(): Promise<void> {
		if (this.app.workspace.layoutReady) this.turnedOn = new Set();
		this.settings = this.settingsFrom(await this.loadData());
		const height = this.rise;
		this.rise = height; // from now on this device's own, whatever another one saves
		this.loadRenames();

		this.registerView(VIEW_TYPE, (leaf) => new YarnView(leaf, this));
		addIcon(ICON, ICON_SVG);
		addIcon(WEAVE_ICON, WEAVE_ICON_SVG);
		addIcon(LOOM_ICON, LOOM_ICON_SVG);
		addIcon(SCALPEL, SCALPEL_SVG);
		this.addRibbonIcon(ICON, "Open Yarn", () => void this.activate(true));
		// Every command has an icon: Obsidian's phone bar shows a question mark for one without.
		this.addCommand({ id: "open", icon: ICON, name: "Open Yarn", callback: () => void this.activate(true) });
		this.addCommand({ id: "new-note", icon: "square-pen", name: "New note", callback: () => void this.createNote() });
		this.addCommand({
			id: "search",
			name: "Search notes",
			icon: "search",
			callback: async () => {
				const view = await this.activate(true);
				view?.board?.focusSearch();
			},
		});
		this.addSettingTab(new YarnSettingTab(this.app, this));

		// Pull thread: cut the selection out into a note of its own.
		addIcon(PULL_ICON, PULL_ICON_SVG);
		this.addCommand({
			id: "pull-thread",
			name: "Pull thread (move selection to a new note)",
			icon: PULL_ICON,
			editorCheckCallback: (checking, editor, ctx) => {
				if (!selections(editor).length) return false;
				if (!checking) void this.pullThread(editor, ctx.file);
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor, info) => {
				if (!selections(editor).length) return;
				menu.addItem((i) => i.setTitle("Pull thread").setIcon(PULL_ICON).setSection("selection").onClick(() => void this.pullThread(editor, info.file)));
			}),
		);

		// Weaves: arrange the notes a note links to.
		this.registerView(WEAVE_VIEW, (leaf) => new WeaveView(leaf, this));
		this.addCommand({
			id: "weave-note",
			name: "Weave this note",
			icon: WEAVE_ICON,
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
			icon: "text-search",
			checkCallback: (checking) => {
				const v = this.app.workspace.getActiveViewOfType(WeaveView);
				if (!v?.weave) return false;
				if (!checking) v.weave.openFind();
				return true;
			},
		});
		// Looms: a story written in one note.
		this.registerView(LOOM_VIEW, (leaf) => new LoomView(leaf, this));
		this.addCommand({
			id: "open-loom",
			name: "Open this note as a Loom",
			icon: LOOM_ICON,
			checkCallback: (checking) => {
				const f = this.app.workspace.getActiveFile();
				if (!f || f.extension !== "md" || this.app.workspace.getActiveViewOfType(LoomView)) return false;
				if (!checking) void this.openLoom(f);
				return true;
			},
		});
		this.addCommand({ id: "import-loom", name: "Bring a Word document into a Loom", icon: "file-text", callback: () => new LoomImport(this.app, (f) => void this.openLoom(f)).open() });
		this.addCommand({ id: "paste-loom", name: "Paste copied text into a new Loom", icon: "clipboard-paste", callback: () => new LoomImport(this.app, (f) => void this.openLoom(f), true).open() });
		this.addCommand({
			id: "new-loom",
			name: "New Loom",
			icon: "file-plus-2",
			callback: () => void this.newLoom(),
		});
		this.addCommand({
			id: "comment-loom",
			name: "Comment on the selected words of a Loom",
			icon: "message-square-plus",
			checkCallback: (checking) => {
				const page = this.app.workspace.getActiveViewOfType(LoomView)?.loom?.page;
				if (!page?.canComment || page.view.dom.closest<HTMLElement>(".lm-root")?.dataset.mode !== "full") return false;
				if (!checking) page.comment();
				return true;
			},
		});
		this.addCommand({
			id: "surgery-loom",
			name: "Surgery on this scene of a Loom, or back to the whole story",
			icon: SCALPEL,
			checkCallback: (checking) => {
				const loom = this.app.workspace.getActiveViewOfType(LoomView)?.loom;
				if (!loom) return false;
				if (!checking) loom.toggleSurgery();
				return true;
			},
		});
		this.addCommand({
			id: "recut-loom",
			name: "Cut this whole Loom into notes again",
			icon: "scissors",
			checkCallback: (checking) => {
				const loom = this.app.workspace.getActiveViewOfType(LoomView)?.loom;
				if (!loom) return false;
				if (!checking) new LoomRecut(this.app, loom).open();
				return true;
			},
		});
		this.addCommand({
			id: "export-loom",
			name: "Export this Loom to Word",
			icon: "share",
			checkCallback: (checking) => {
				const v = this.app.workspace.getActiveViewOfType(LoomView);
				if (!v?.loom) return false;
				if (!checking) void v.exportWord();
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, f) => {
				if (f instanceof TFolder) {
					// beside Obsidian's own New note, New folder and the rest
					menu.addItem((i) => i.setSection("action-primary").setTitle("New Loom").setIcon(LOOM_ICON).onClick(() => void this.newLoom(f)));
					menu.addItem((i) => i.setSection("action-primary").setTitle("Bring a story into a Loom...").setIcon("file-text").onClick(() => new LoomImport(this.app, (l) => void this.openLoom(l), false, f).open()));
				}
				if (f instanceof TFile && f.extension === "md") menu.addItem((i) => i.setTitle("Open as Loom").setIcon(LOOM_ICON).onClick(() => void this.openLoom(f)));
			}),
		);
		if (Platform.isDesktopApp) this.floating = new FloatWindow(this);
		this.registerMarkdownCodeBlockProcessor("weave", (src, elm, ctx) => this.renderWeaveEmbed(src, elm, ctx));
		this.addCommand({
			id: "copy-layout-report",
			name: "Copy layout report (for troubleshooting)",
			icon: "clipboard-list",
			callback: async () => {
				await navigator.clipboard.writeText(this.layoutReport());
				new Notice("Atelier layout report copied");
			},
		});
		this.addCommand({
			id: "copy-search-timing-report",
			name: "Copy search timing report (for troubleshooting)",
			icon: "timer",
			callback: async () => {
				const notice = new Notice("Atelier: measuring search…", 0);
				let report: string;
				try {
					report = await this.searchReport();
				} finally {
					notice.hide();
				}
				await navigator.clipboard.writeText(report);
				new Notice("Atelier search timing report copied");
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
			const edited = new Set<string>();
			const relinked = new Set<TFile>();
			const fixWeaves = debounce(
				() => {
					const files = [...relinked];
					relinked.clear();
					for (const f of files) void this.fixWeave(f).catch((e) => console.error("Atelier: could not update the weave in", f.path, e));
				},
				600,
				true,
			);
			const weaveTexts = debounce(
				() => {
					const paths = new Set(edited);
					edited.clear();
					this.forEachWeave((v) => v.notesEdited(paths));
				},
				1500,
				true,
			);
			this.registerEvent(
				this.app.vault.on("modify", (f) => {
					let own = false;
					this.forEachWeave((v) => {
						if (v.file === f) {
							own = true;
							v.sourceChanged();
						}
					});
					edited.add(f.path);
					if (!own) weaveTexts();
					if (!own && this.renames.size && f instanceof TFile && f.extension === "md") {
						relinked.add(f);
						fixWeaves();
					}
				}),
			);
			this.registerEvent(this.app.vault.on("delete", (f) => this.forEachWeave((v) => v.file === f && v.leaf.detach())));
			// deleted notes leave the open weaves, and restored ones come back
			const comeAndGo = debounce(() => this.forEachWeave((v) => v.weave?.syncMissing()), 300, true);
			this.registerEvent(this.app.vault.on("delete", comeAndGo));
			this.registerEvent(this.app.vault.on("create", comeAndGo));
			// a new note by an old name: links with that name mean this one now
			this.registerEvent(this.app.vault.on("create", (f) => void (this.renames.delete(f.path.toLowerCase()) && this.keepRenames())));
			this.registerEvent(
				this.app.vault.on("rename", (f, old) => {
					this.noteRenamed(f, old);
					this.forEachWeave((v) => (v.file === f ? v.renamed() : v.sourceChanged()));
				}),
			);
			this.registerEvent(this.app.workspace.on("css-change", () => this.forEachWeave((v) => v.weave?.restyle())));
			this.registerEvent(this.app.metadataCache.on("changed", (file) => this.forEachView((v) => v.board?.styleChanged(file.path))));
			this.registerEvent(this.app.workspace.on("css-change", () => this.forEachView((v) => v.board?.restyle())));
			this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.updateChrome()));
			this.registerEvent(this.app.workspace.on("layout-change", () => this.updateChrome()));
			this.nativePlus.attach();
			new FileListWeaves(this, WEAVE_ICON, (f) => void this.openWeave(f)).attach();
			new FileListWeaves(this, LOOM_ICON, (f) => void this.openLoom(f), { name: "loom", label: "Open Loom", known: (f) => this.app.metadataCache.getFileCache(f)?.frontmatter?.[LOOM_KEY] === true }).attach();
			if (Platform.isMobile) {
				const showSync = () => this.forEachView((v) => v.board?.updateSync());
				for (const ref of watchSyncStatus(this.app, showSync)) this.registerEvent(ref);
				showSync();
			}
			const statusBar = document.querySelector(".status-bar");
			if (!Platform.isMobile && statusBar) {
				const seen = new ResizeObserver(() => this.liftFabs());
				seen.observe(statusBar);
				this.register(() => seen.disconnect());
				this.registerEvent(this.app.workspace.on("resize", () => this.liftFabs()));
			}
			if (this.settings.openOnStartup) void this.activate(false);
		});
	}

	onunload(): void {
		this.floating?.destroy();
		forgetAddresses();
		this.forEachWeave((v) => v.sheet?.close());
		this.nativePlus.detach();
		this.reclaimTopSpace(null);
		document.body.classList.remove(CHROME_CLASS, BARE_CLASS, "yarn-system-font");
	}

	/** Obsidian's own + on Android: in a weave it adds to the weave. */
	nativePlus = new NativePlus(
		this.app,
		() => {
			const weave = this.activeWeave()?.weave;
			return weave ? weave.plusOptions().reverse() : this.settings.nativePlus === "note" ? "note" : null;
		},
		() => this.updateChrome(),
	);

	/** The weave in use, also while a new note is being written over it. */
	private activeWeave(): WeaveView | null {
		let under: WeaveView | null = null;
		this.forEachWeave((v) => v.sheet && (under = v));
		return under ?? this.app.workspace.getActiveViewOfType(WeaveView);
	}

	/** Where the reader last was in each weave, by its note's path. On a phone a note opens in the weave's place, and Back makes the weave anew. */
	weaveSpots = new Map<string, WeaveSpot>();

	/** Hide Obsidian's header and bottom bar only while a Yarn board or a weave is the active tab. */
	updateChrome(): void {
		const ws = this.app.workspace;
		const active = ws.getActiveViewOfType(YarnView) ?? this.activeWeave() ?? ws.getActiveViewOfType(LoomView);
		const hide = !!active && this.settings.hideChrome;
		document.body.classList.toggle(CHROME_CLASS, hide);
		document.body.classList.toggle(BARE_CLASS, hide || (this.settings.hideChrome && !Platform.isMobile));
		document.body.classList.toggle("yarn-system-font", this.settings.cardFont === "system");
		this.reclaimTopSpace(hide ? active : null);
		this.forEachView((v) => {
			if (v.contentEl.offsetHeight) v.board?.updateInsets();
			v.board?.updateChromeBtn();
		});
		this.forEachWeave((v) => {
			v.weave?.setBottomInset(this.bottomInset());
			v.weave?.setNativeFoot(this.nativeFoot());
			this.liftFab(v);
			v.weave?.syncFull();
		});
		this.forEachLoom((v) => {
			v.loom?.syncFull();
			v.loom?.lift();
		});
		this.nativePlus.refresh();
		this.applyTheme();
	}

	/** The fullscreen button on the board and on weaves: one shared setting. */
	setChromeHidden(hidden: boolean): void {
		this.settings.hideChrome = hidden;
		if (!Platform.isMobile) this.toggleSidebars(hidden);
		void this.saveSettings();
		this.updateChrome();
	}

	/** The Default theme's typefaces are in the styles; the browser reads them on first use, and cards measured before that come out wrong. */
	async fontsReady(): Promise<void> {
		if (this.settings.globalTheme !== "default") return;
		const faces = { titles: ["Yarn Page", "Yarn Text"], book: ["Yarn Book", "Yarn Mona"], cozy: ["Yarn Mona"] }[this.settings.typeface]
			.flatMap((name) => [`16px "${name}"`, `italic 16px "${name}"`])
			.map((f) => document.fonts.load(f, "aāạ").catch(() => [])); // plain and accented letters are in files of their own;
		await Promise.race([Promise.all(faces), new Promise((r) => window.setTimeout(r, 500))]);
	}

	/** Put the global theme on every open board and weave. Safe to call often. */
	applyTheme(): void {
		this.forEachView((v) => v.syncTheme(this.settings.globalTheme));
		this.forEachWeave((v) => v.syncTheme());
		this.forEachLoom((v) => v.syncTheme());
	}

	/** The theme's colours live in CSS variables scoped to this element. */
	themeScope(el: HTMLElement | null | undefined): void {
		if (!el) return;
		el.classList.add("yg-scope", "yd-scope");
		el.dataset.yp = this.settings.resonancePalette;
		el.dataset.ys = this.settings.resonanceShade === "grey" ? "grey" : "colour";
		el.dataset.yt = this.settings.typeface;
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
		const lines = [`Atelier ${this.manifest.version} · Obsidian ${(this.app as unknown as { appVersion?: string }).appVersion ?? "?"} · ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`];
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
		const lines = [`Atelier ${this.manifest.version} · Obsidian ${(this.app as unknown as { appVersion?: string }).appVersion ?? "?"} · ${where} · ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`];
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

	private hasNativeBar(): boolean {
		const body = document.body.classList;
		return body.contains("is-phone") && body.contains("has-native-chrome") && !body.contains("has-native-bar");
	}

	/** Where Obsidian's native buttons stand at the foot of the page, once its + is in Yarn's hands (Android). */
	private nativeFoot(): { left: number; right: number; mid: number } | null {
		const n = this.nativePlus.buttons;
		if (n === null || !this.hasNativeBar()) return null;
		// Drawn 16px in from the sides: buttons of 48px in a bar with 8px at either end, and a + of 56px.
		const bar = parseFloat(getComputedStyle(document.body).getPropertyValue("--navbar-height")) || 64;
		return { left: n ? 16 + 8 + n * 48 + 8 : 0, right: 16 + 56, mid: this.bottomInset() - bar / 2 };
	}

	/** Height of Obsidian's floating mobile bottom bar, if it is showing. */
	bottomInset(): number {
		// Obsidian 1.16's native bar is drawn over the page, outside it: it can't be hidden or
		// measured from here, so take its size from the variables Obsidian lays pages out with.
		// (Callers add env(safe-area-inset-bottom) themselves.)
		if (this.hasNativeBar()) {
			const probe = document.body.createDiv();
			probe.style.cssText =
				"position:fixed;visibility:hidden;pointer-events:none;height:calc(var(--navbar-height, 64px) + var(--navbar-bottom-offset, 16px) - env(safe-area-inset-bottom, 0px));";
			const covered = probe.getBoundingClientRect().height;
			probe.remove();
			return covered;
		}
		const nav = document.querySelector<HTMLElement>(".mobile-navbar");
		if (!nav || document.body.classList.contains(CHROME_CLASS) || getComputedStyle(nav).display === "none") return 0;
		const r = nav.getBoundingClientRect();
		if (r.height === 0) return 0;
		// While Obsidian slides the bar away on scroll, fall back to its own height.
		return r.top < window.innerHeight ? window.innerHeight - r.top : r.height + 12;
	}

	/** Desktop: how far Obsidian's status bar, which floats over the bottom right of the window, reaches up over this view. */
	statusBarLift(el: HTMLElement): number {
		if (Platform.isMobile || el.ownerDocument !== document) return 0;
		const bar = document.querySelector<HTMLElement>(".status-bar")?.getBoundingClientRect();
		const view = el.getBoundingClientRect();
		if (!bar?.height || !view.height || bar.left >= view.right || bar.right <= view.left || bar.top >= view.bottom) return 0;
		return Math.ceil(view.bottom - bar.top);
	}

	/** Keep each + clear of the status bar as panes move and as the bar appears, goes or grows. */
	private liftFabs(): void {
		this.forEachView((v) => v.contentEl.offsetHeight && v.board?.updateInsets());
		this.forEachWeave((v) => this.liftFab(v));
		this.forEachLoom((v) => v.loom?.lift());
	}
	/** A weave in a background tab has no size to go by, and keeps what it had. */
	private liftFab(v: WeaveView): void {
		if (v.contentEl.offsetHeight) v.weave?.setFabLift(this.statusBarLift(v.contentEl));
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

	forEachLoom(fn: (v: LoomView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(LOOM_VIEW)) {
			if (leaf.view instanceof LoomView) fn(leaf.view);
		}
	}

	// ---------- weaves and renamed notes ----------
	// A weave lives in a code block, and Obsidian does not update links inside code blocks when a
	// note is renamed or moved. So we remember renames, let a weave's old links still find their
	// note, and rewrite the blocks of the weaves that link to it.

	/** Old path (lower case) to new path, for files renamed or moved. Kept on this device, also when Obsidian closes before the blocks are rewritten. */
	private renames = new Map<string, string>();
	private keepRenames(): void {
		this.app.saveLocalStorage(RENAMES, [...this.renames].slice(-300));
	}
	private loadRenames(): void {
		const kept: unknown = this.app.loadLocalStorage(RENAMES);
		if (Array.isArray(kept)) this.renames = new Map(kept.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === "string")));
	}

	private noteRenamed(f: TFile | TFolder | { path: string }, oldPath: string): void {
		const pairs: Array<[string, string]> = [];
		const walk = (x: unknown, from: string) => {
			if (x instanceof TFile) pairs.push([from, x.path]);
			else if (x instanceof TFolder) for (const c of x.children) walk(c, from + "/" + c.name);
		};
		walk(f, oldPath);
		const flags = this.settings.weaveFlags;
		let flagged = false;
		for (const [from, to] of pairs) {
			for (const [k, v] of this.renames) if (v === from) this.renames.set(k, to); // renamed again
			this.renames.delete(from.toLowerCase());
			this.renames.set(from.toLowerCase(), to);
			this.renames.delete(to.toLowerCase()); // renamed back, or another note's old name
			// how a weave was left (side lanes hidden, strips closed) goes with its note
			if (!flags[from]) continue;
			flags[to] = flags[from];
			delete flags[from];
			flagged = true;
		}
		if (pairs.length) this.keepRenames();
		if (flagged) void this.saveSettings();
	}

	/** Where a link in `sourcePath` points: the file it names, or the file it named before a rename. */
	linkDest(link: string, sourcePath: string): TFile | null {
		return this.app.metadataCache.getFirstLinkpathDest(link, sourcePath) ?? this.renamedDest(link);
	}
	private renamedDest(link: string): TFile | null {
		const l = link.trim().toLowerCase();
		if (!l) return null;
		for (const [from, to] of [...this.renames].reverse()) {
			const bare = from.replace(/\.md$/, "");
			if (from === l || bare === l || from.endsWith("/" + l) || bare.endsWith("/" + l)) {
				const f = this.file(to);
				if (f) return f;
			}
		}
		return null;
	}

	/** The weave's ID and tag, from the properties in the note's text. */
	weaveOwn(text: string): { id?: string; tag?: string } {
		const info = getFrontMatterInfo(text);
		if (!info.exists) return {};
		try {
			const fm = (parseYaml(info.frontmatter) ?? {}) as Record<string, unknown>;
			const str = (k: string) => (typeof fm[k] === "string" || typeof fm[k] === "number" ? String(fm[k]).trim() : "");
			return { id: cleanId(str(WEAVE_ID_KEY)) || undefined, tag: str(WEAVE_TAG_KEY).replace(/^#/, "") || undefined };
		} catch {
			return {}; // properties that can't be read
		}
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

	/**
	 * Obsidian has updated a note's links after a rename, which can be long after it: it may ask first. The weave block
	 * gets the new links too, unless the note is open as a weave, which sees to itself.
	 */
	private async fixWeave(f: TFile): Promise<void> {
		let open = false;
		this.forEachWeave((v) => (open ||= v.file === f));
		if (open || !this.renames.size) return;
		const w = this.settings.weave;
		const fix = (text: string) => {
			const direct = (link: string) => this.app.metadataCache.getFirstLinkpathDest(link, f.path);
			const now = new Map<TFile, string>();
			for (const { link } of extractLinks(text)) {
				const d = direct(link);
				if (d && !now.has(d)) now.set(d, link);
			}
			return relinkBlock(text, { left: w.defLeft, thread: w.defThread, right: w.defRight }, (link) => {
				const d = direct(link);
				if (d && now.has(d)) return null;
				const to = this.renamedDest(link);
				return (to && now.get(to)) ?? null;
			});
		};
		if (fix(await this.app.vault.cachedRead(f)) !== null) await this.app.vault.process(f, (text) => fix(text) ?? text);
	}

	/** Open the weave of a note: on a phone in place of the note (Back returns to it), on desktop in a new tab. */
	async openWeave(file: TFile): Promise<void> {
		const ws = this.app.workspace;
		// by its state, as a tab not shown since Obsidian started has no view yet
		let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(WEAVE_VIEW).find((l) => l.getViewState().state?.file === file.path) ?? null;
		if (!leaf) {
			leaf = Platform.isMobile ? ws.getLeaf(false) : ws.getLeaf("tab");
			await leaf.setViewState({ type: WEAVE_VIEW, active: true, state: { file: file.path } });
		}
		await ws.revealLeaf(leaf);
		ws.setActiveLeaf(leaf, { focus: true });
	}

	async newLoom(into?: TFolder): Promise<void> {
		try {
			await this.openLoom(await makeLoom(this.app, "Untitled story", "# Untitled story\n", into));
			this.app.workspace.getActiveViewOfType(LoomView)?.nameIt();
		} catch (e) {
			console.error("Atelier: could not make a Loom", e);
			new Notice("The Loom could not be made.");
		}
	}

	async openLoom(file: TFile): Promise<void> {
		const ws = this.app.workspace;
		if (findBlock(await this.app.vault.read(file))) {
			new Notice("This note holds a Weave, so it can’t also be a Loom.");
			return;
		}
		let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(LOOM_VIEW).find((l) => l.getViewState().state?.file === file.path) ?? null;
		if (!leaf) {
			leaf = Platform.isMobile ? ws.getLeaf(false) : ws.getLeaf("tab");
			await leaf.setViewState({ type: LOOM_VIEW, active: true, state: { file: file.path } });
		}
		await ws.revealLeaf(leaf);
		ws.setActiveLeaf(leaf, { focus: true });
	}

	/** What a ```weave block shows inside its note: a card that opens the board. */
	private renderWeaveEmbed(src: string, elm: HTMLElement, ctx: MarkdownPostProcessorContext): void {
		const model = parseWeave(src, { left: "", thread: "", right: "" });
		const notes = allItems(model).filter((it) => this.linkDest(it.link, ctx.sourcePath)).length;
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

	private settingsFrom(saved: Partial<YarnSettings> | null): YarnSettings {
		const s: YarnSettings = Object.assign({}, DEFAULTS, saved);
		delete (s as { layout?: string }).layout; // up to 1.3.0 the board could also be a list
		s.weave = Object.assign({}, DEFAULTS.weave, s.weave);
		// Yarn, Indigo and Quiet are archived: a weave that was set to one of them is drawn in Snap.
		s.weave.skin = liveSkin(s.weave.skin);
		s.weaveFlags = s.weaveFlags ?? {};
		return s;
	}

	/** The picture's height is kept on this device, out of the settings that may sync: what fits one screen is too long on another. */
	get rise(): number {
		const own: unknown = this.app.loadLocalStorage(HEIGHT);
		return typeof own === "number" && own >= RISE.min && own <= RISE.max ? own : this.settings.pictureRise;
	}
	set rise(rise: number) {
		this.app.saveLocalStorage(HEIGHT, rise);
	}
	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** Obsidian calls this when the settings file was changed by something else: Sync brought what another device saved. */
	async onExternalSettingsChange(): Promise<void> {
		const saved: unknown = await this.loadData();
		if (!saved || typeof saved !== "object") return; // gone, or not whole yet
		const { weave, weaveFlags, ...rest } = this.settingsFrom(saved);
		const own = this.settings;
		const look = () => JSON.stringify({ ...this.settings, weave: 0, weaveFlags: 0 });
		const was = look();
		// open weaves hold on to these objects, so they are filled anew and not replaced
		const fill = (into: object, from: object) => {
			for (const k of Object.keys(into)) if (!(k in from)) delete (into as Record<string, unknown>)[k];
			Object.assign(into, from);
		};
		fill(own.weave, weave);
		for (const path of new Set([...Object.keys(own.weaveFlags), ...Object.keys(weaveFlags)])) fill((own.weaveFlags[path] ??= {}), weaveFlags[path] ?? {});
		fill(own, { ...rest, weave: own.weave, weaveFlags: own.weaveFlags });

		this.forEachWeave((v) => {
			v.weave?.restyle();
			v.weave?.applyFabColor();
		});
		this.updateChrome();
		if (look() === was) return;
		this.floating?.bindKey();
		this.forEachView(({ board }) => {
			if (!board) return;
			board.clearCache();
			board.applyFabColor();
			board.updateScrubber();
			board.retag();
			board.relook();
			void board.refresh();
		});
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
		const notes = files.map((f) => {
			const mtime = this.mtimeOf(f);
			return { id: f.path, title: f.basename, mtime, date: s === "created" ? f.stat.ctime : mtime };
		});
		return notes.sort((a, b) => (s === "name" ? a.title.localeCompare(b.title) : b.date - a.date));
	}

	/** Notes whose style Yarn saved: when they were last edited, and the time their file has since. */
	private styled = new Map<string, { edited: number; file: number }>();
	/** When a note was last edited, not counting its colour, pin and the like. */
	mtimeOf(f: TFile): number {
		const s = this.styled.get(f.path);
		return s?.file === f.stat.mtime ? s.edited : f.stat.mtime;
	}

	file(id: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(id);
		return f instanceof TFile ? f : null;
	}

	/** All tags on a note exactly as Obsidian sees them, without "#". */
	rawTags(id: string): string[] {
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
		return { color, wallpaper: str(fm?.[WALLPAPER_KEY]), pinned, big: typeof fm?.[BIG_KEY] === "boolean" ? fm[BIG_KEY] : undefined };
	}

	/** Save a colour, wallpaper, pin or size in the note's properties. False if that failed; the user has been told then. */
	async setStyle(id: string, patch: NoteStyle): Promise<boolean> {
		const f = this.file(id);
		if (!f) return false;
		const set = (fm: Record<string, unknown>, key: string, v: string | undefined) => {
			if (v) fm[key] = v;
			else delete fm[key];
		};
		// Clearing a colour or pin that came from Keep needs an explicit "off" to override the tag.
		const keep = this.keepImport(id);
		// Styling a note must not bump it to the top, so its file keeps its modified time. Almost: with the very same time,
		// Obsidian misses a change that leaves the file as long as it was ("mint" to "sage"). Some disks keep whole seconds only.
		const edited = this.mtimeOf(f), was = f.stat.mtime;
		const time = was + (was % 1000 ? 1 : 2000);
		this.styled.set(id, { edited, file: time });
		try {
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
					if ("big" in patch) {
						if (typeof patch.big === "boolean") fm[BIG_KEY] = patch.big;
						else delete fm[BIG_KEY];
					}
				},
				{ mtime: time },
			);
			return true;
		} catch (e) {
			console.error("Atelier: could not save a note's style", e);
			new Notice(`Couldn't change “${f.basename}”. Its properties may have a mistake in them: open the note to check the lines at its top.`, 8000);
			return false;
		} finally {
			this.styled.set(id, { edited, file: f.stat.mtime }); // as the disk has it
		}
	}

	/** The vault's folders that hold pictures, with the pictures in each. */
	pictureFolders(): Map<string, TFile[]> {
		const out = new Map<string, TFile[]>();
		for (const f of this.app.vault.getFiles()) {
			if (!IMAGE_EXT.has(f.extension.toLowerCase())) continue;
			const path = f.parent?.path ?? "/";
			const list = out.get(path);
			if (list) list.push(f);
			else out.set(path, [f]);
		}
		return out;
	}

	/** The writer's own pictures for above the pinned notes: none in the list where Yarn's paintings are meant, null for no picture. */
	ownPictures(): string[] | null {
		const from = this.settings.pinPicture;
		if (from === "none" || (Platform.isPhone && !this.settings.pictureOnPhone)) return null;
		if (!from.startsWith("folder:")) return [];
		const dir = this.app.vault.getAbstractFileByPath(from.slice(7) || "/");
		const own = dir instanceof TFolder ? dir.children.filter((f): f is TFile => f instanceof TFile && IMAGE_EXT.has(f.extension.toLowerCase())) : [];
		return own.sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => this.app.vault.getResourcePath(f));
	}
	/** Today's picture for above the pinned notes. A folder that is gone or empty gives way to Yarn's own. */
	panelPicture(): string | null {
		const own = this.ownPictures();
		return own && ofTheDay(own.length ? own : PAINTINGS);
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
		const picked = selections(editor);
		const text = picked.map((p) => p.text.replace(/^\s*\n/, "").replace(/\s+$/, "")).join("\n\n");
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
			console.error("Atelier: pull thread failed", e);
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
				console.error("Atelier: pull thread could not set properties", e);
				new Notice("Pulled, but the new note's properties could not be set.");
			}
		}
		// Take out exactly what is in the new note now. The old note may have been typed in, or left, while that was made.
		if (picked.every((p) => editor.getRange(p.from, p.to) === p.text)) {
			const trace = st.pullTraceOld ? this.app.fileManager.generateMarkdownLink(made, src?.path ?? "") : "";
			const at = editor.posToOffset(picked[0].from) + trace.length;
			editor.transaction({ changes: picked.map(({ from, to }, i) => ({ from, to, text: i ? "" : trace })) });
			editor.setCursor(editor.offsetToPos(at));
		} else new Notice("Pulled, but this note changed meanwhile, so the text is still here too.", 8000);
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
			if (this.settings.pullTemplate.trim()) new Notice(`Atelier: template “${name}” not found, pulling without it.`);
			return null;
		}
		const basename = path.slice(path.lastIndexOf("/") + 1, -3);
		const made = await tp.create_new_note_from_template(template, parent, basename, false);
		return made instanceof TFile ? made : null;
	}

	/** An "Untitled" note, made as Obsidian's own New note makes it: in its folder and with its template, if one is set (1.16). */
	async makeNote(source?: string): Promise<TFile> {
		const from = source ?? this.app.workspace.getActiveFile()?.path ?? "";
		const manager = this.app.fileManager as unknown as { createNewNote?(o: { sourcePath: string }): Promise<unknown> };
		if (typeof manager.createNewNote === "function") {
			const made = await manager.createNewNote({ sourcePath: from });
			if (made instanceof TFile) return made;
		}
		return this.app.vault.create(this.untitledPath(from).path, "");
	}

	async createNote(leaf?: WorkspaceLeaf): Promise<void> {
		const file = await this.makeNote();
		const target = leaf ?? this.app.workspace.getLeaf(false);
		await target.openFile(file, { active: true, state: { mode: "source" } });
		const view = target.view;
		if (view instanceof MarkdownView) view.editor.focus();
	}
}

/** The selected pieces of text, in the order they stand in the note. There can be several (Alt+click, or a column). */
function selections(editor: Editor): Array<{ from: EditorPosition; to: EditorPosition; text: string }> {
	return editor
		.listSelections()
		.map(({ anchor, head }) => {
			const [from, to] = editor.posToOffset(anchor) <= editor.posToOffset(head) ? [anchor, head] : [head, anchor];
			return { from, to, text: editor.getRange(from, to) };
		})
		.filter((p) => p.text.trim())
		.sort((a, b) => editor.posToOffset(a.from) - editor.posToOffset(b.from));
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
		const s: BoardState = this.pending ?? (this.board ? this.board.state : this.plugin.lastState);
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
			panelPicture: () => p.panelPicture(),
			panelRise: () => p.rise,
			setPanelRise: (rise) => {
				p.rise = rise;
				p.forEachView((view) => void (view !== this && view.board?.relook()));
			},
			open: (id, newTab) => {
				const f = p.file(id);
				if (!f) return;
				const card = newTab || p.settings.globalTheme === "basic" ? null : this.contentEl.querySelector<HTMLElement>(`:is(.yarn-column, .yarn-panel) > .yarn-card[data-id="${CSS.escape(id)}"]`);
				if (card) openFrom(card, "card");
				const target = newTab ? this.app.workspace.getLeaf("tab") : this.leaf;
				void target.openFile(f, { active: true });
			},
			create: () => {
				const fab = p.settings.globalTheme !== "basic" ? this.contentEl.querySelector<HTMLElement>(".yarn-fab") : null;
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
			sheet: (open) => this.holdBack(open),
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
			bottomInset: () => p.bottomInset() + p.statusBarLift(this.contentEl),
			// Desktop has Obsidian's own icon in the status bar; on phones and tablets it is tucked in the sidebar.
			syncStatus: () => (Platform.isMobile ? readSyncStatus(this.app) : null),
			openSync: () => openSyncLog(this.app),
			index: p.searchIndex,
			get look() {
				return p.settings.globalTheme === "default" ? { ...DEFAULT_LOOK, big: !Platform.isPhone || p.settings.bigOnPhone } : null;
			},
		};
		this.contentEl.empty();
		this.board = new Board(this.contentEl, host);
		p.updateChrome();
		await p.fontsReady();
		await this.board?.restore(this.pending ?? p.lastState);
		this.pending = null;
	}

	/**
	 * Android's Back closes an open colour sheet first. Obsidian passes Back on to the tab's history, and only if there
	 * is something in it to go back to.
	 */
	private holdBack(on: boolean): void {
		this.letBack?.();
		this.letBack = null;
		if (!on || !Platform.isMobile) return;
		const history = (this.leaf as unknown as { history?: { back?(): Promise<void>; backHistory?: unknown[] } }).history;
		const list = history?.backHistory;
		if (!history?.back || !Array.isArray(list)) return;
		const stand = list.length ? null : { title: "Yarn", state: { type: "empty" }, eState: null };
		if (stand) list.push(stand);
		history.back = async () => this.board?.closeSheet();
		this.letBack = () => {
			delete history.back; // the class's own again
			if (stand && list.includes(stand)) list.splice(list.indexOf(stand), 1);
		};
	}
	private letBack: (() => void) | null = null;

	async onClose(): Promise<void> {
		if (this.board) {
			this.plugin.lastState = this.board.state;
			if (this.board.timings.length) this.plugin.lastTimings = this.board.timings;
			this.board.destroy();
			this.board = null;
		}
		this.syncTheme("basic");
		this.plugin.updateChrome();
	}

	private feel: (() => void) | null = null;
	private look = "";
	/** The global theme on this board: its class, its palette or typeface, and its interaction layer. */
	syncTheme(theme: YarnSettings["globalTheme"]): void {
		// Board turns the element it is given into its root (it adds "yarn-root" to contentEl itself), so the
		// root is this view's own content element, not a child of it.
		const p = this.plugin, root = this.board ? this.contentEl : null;
		if (root) p.themeScope(root);
		const on = theme !== "basic";
		this.contentEl.classList.toggle("yg", theme === "resonance" && !!root);
		this.contentEl.classList.toggle("yd", theme === "default" && !!root);
		for (const c of ["yd-scope", "yd-view"]) this.containerEl.classList.toggle(c, theme === "default" && !!root);
		// another look, or another typeface, takes other room: lay an open board out again
		const look = root ? theme + (theme === "default" ? p.settings.typeface : "") : "";
		const was = this.look;
		this.look = look;
		if (was && look && was !== look) void p.fontsReady().then(() => this.board?.relook());
		if (on && root && !this.feel) this.feel = attachFeel(this.contentEl, { restAfter: () => (p.settings.globalTheme === "resonance" && p.settings.resonanceRest ? 3500 : 0) });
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
	/** A new note being written over this weave. */
	sheet: NoteSheet | null = null;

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
	/** Obsidian asks for this just before another view takes this one's place. */
	getEphemeralState(): Record<string, unknown> {
		this.keepSpot();
		return super.getEphemeralState();
	}
	private keepSpot(): void {
		const spot = this.weave?.spot;
		if (spot && this.file) this.plugin.weaveSpots.set(this.file.path, spot);
	}
	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const path = (state as { file?: string } | null)?.file;
		const f = path ? this.plugin.file(path) : null;
		if (f && f !== this.file) {
			this.keepSpot();
			await this.flush();
			this.file = f;
			await this.loadWeave();
		}
		await super.setState(state, result);
	}
	async onClose(): Promise<void> {
		this.keepSpot();
		this.sheet?.close();
		await this.flush();
		window.clearTimeout(this.reloadTimer);
		this.weave?.destroy();
		this.weave = null;
		this.syncTheme();
		this.plugin.updateChrome();
	}

	private feel: (() => void) | null = null;
	/** The global themes are weave looks too; when one of them is in use, give it its palette or typeface, and its motion. */
	syncTheme(): void {
		const p = this.plugin, root = this.weave ? this.contentEl.querySelector<HTMLElement>(".yw-root") : null;
		p.themeScope(root);
		const on = !!root && ["resonance", "default"].includes(p.settings.weave.skin);
		for (const c of ["yd-scope", "yd-view"]) this.containerEl.classList.toggle(c, !!root && p.settings.weave.skin === "default");
		if (on && !this.feel) this.feel = attachFeel(this.contentEl, { restAfter: () => 0 });
		else if (!on && this.feel) {
			this.feel();
			this.feel = null;
		}
	}

	private dest(link: string): TFile | null {
		return this.file ? this.plugin.linkDest(link, this.file.path) : null;
	}

	/** Notes at these paths were changed. */
	notesEdited(paths: Set<string>): void {
		void this.weave?.refreshTexts((link) => {
			const d = this.dest(link);
			return !!d && paths.has(d.path);
		});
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
		const text = await this.app.vault.read(file);
		const { model, dirty } = this.read(text);
		this.own = p.weaveOwn(text);
		const view = this;
		const host: WeaveHost = {
			get own() {
				return view.own;
			},
			setOwn: (own) => this.setOwn(own),
			title: file.basename,
			info: (link) => {
				const d = this.dest(link);
				const name = d ? d.basename : link.split("/").pop() || link;
				return { title: d && isPlaceholderTitle(name) ? "" : name, missing: !d, color: d ? colorById(p.getStyle(d.path).color)?.id : undefined };
			},
			read: async (link, whole) => {
				const d = this.dest(link);
				return d ? weaveText(await this.app.vault.cachedRead(d), d.basename, whole) : "";
			},
			// the board's search index: notes it has already read are free, and what is read here helps the board too
			searchText: async (link) => {
				const d = this.dest(link);
				if (!d) return "";
				const note = { id: d.path, title: d.basename, mtime: p.mtimeOf(d) };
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
			float: p.floating ? () => void p.floating?.open(file, true) : undefined,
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
			addNote: (place, written) => this.addNote(place, written),
			pickNote: async (have) => {
				const keyOf = p.weaveKey(file);
				const here = new Map(have.map((l) => [keyOf(l), l]));
				const f = await new NotePicker(this.app, p, file, (d) => here.has(d.path)).pick();
				return f && { link: this.app.metadataCache.fileToLinktext(f, file.path, true), here: here.get(f.path) };
			},
			linkNotes: (links, m) => this.linkNotes(links, m),
			pickTagged: async (from, have) => {
				const link = (f: TFile) => this.app.metadataCache.fileToLinktext(f, file.path, true);
				const got = await new TaggedPicker(this.app, p, file, from, new Set(have.map(p.weaveKey(file)))).pick();
				return got && { id: got.id, tag: got.tag, links: got.add.map(link) };
			},
			stamp: (links, id) => this.stamp(links, id),
			openSettings: () => {
				const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
				setting?.open();
				setting?.openTabById(p.manifest.id);
			},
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
		const spot = p.weaveSpots.get(file.path);
		if (spot) this.weave.goBack(spot);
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
	private async addNote(place: (link: string) => WeaveModel, written: Written): Promise<WeaveModel | null> {
		const file = this.file;
		if (!file) return null;
		// this write carries the whole arrangement, so a save still waiting would only repeat it
		window.clearTimeout(this.saveTimer);
		this.pendingModel = null;
		const p = this.plugin, made = await p.makeNote(file.path);
		const fresh = await FreshNote.of(this.app, made);
		let model: WeaveModel | null = null, before = "", after = "";
		await this.app.vault.process(file, (text) => {
			before = text;
			const link = this.app.metadataCache.fileToLinktext(made, file.path, true);
			model = place(link);
			const body = serializeWeave(model);
			this.lastBody = body;
			return (after = replaceBlock(addLink(text, link, this.plugin.settings.weave.addHeading ?? ""), body));
		});
		// opened once the weave has taken the new arrangement: over it, or else in a tab (on a phone, in its place)
		window.setTimeout(async () => {
			const under = this.contentEl.querySelector<HTMLElement>(".yw-root");
			this.sheet?.close();
			this.sheet = under && (await NoteSheet.open(this.app.workspace, this.leaf, under, made, async (untouched) => {
				this.sheet = null;
				this.plugin.updateChrome();
				// time for a late write, by a template or Sync, to show itself
				if (untouched) await sleep(1500);
				if (!this.weave || this.file !== file) return fresh.forget();
				const keyOf = p.weaveKey(file), key = made.path;
				const link = allItems(this.weave.model).find((x) => keyOf(x.link) === key)?.link ?? this.app.metadataCache.fileToLinktext(made, file.path, true);
				const empty = untouched && !this.sheet && !extractLinks(before).some((l) => keyOf(l.link) === key) && (await fresh.canGo(file));
				await written(link, made.basename, empty ? (m) => this.discard(fresh, link, before, after, m) : undefined);
				fresh.forget();
			}));
			if (this.sheet) return this.plugin.updateChrome();
			fresh.forget();
			const leaf = this.app.workspace.getLeaf(!Platform.isMobile);
			await leaf.openFile(made, { active: true, state: { mode: "source" } });
			if (leaf.view instanceof MarkdownView) leaf.view.editor.focus();
		}, 0);
		return model;
	}

	/**
	 * Take a new note that nothing was written in out of this note again, leaving it as it was `before` apart from the
	 * weave, now `model`; then move the note to the trash. Only if this note is still exactly as adding the link left
	 * it (`after`). Resolves to how to bring the note back, or to null if nothing was removed.
	 */
	private async discard(fresh: FreshNote, link: string, before: string, after: string, model: WeaveModel): Promise<((m: WeaveModel) => Promise<void>) | null> {
		const file = this.file;
		if (!file || this.pendingModel || this.weave?.busy) return null;
		const body = serializeWeave(model);
		const cut = replaceBlock(before, body);
		let done = false;
		await this.app.vault.process(file, (now) => ((done = now === after) ? cut : now));
		if (!done) return null;
		const was = this.lastBody;
		this.lastBody = body;
		if (!(await fresh.trash(file))) {
			this.lastBody = was;
			await this.app.vault.process(file, (now) => (now === cut ? after : addLink(now, link, this.plugin.settings.weave.addHeading ?? "")));
			return null;
		}
		return async (m) => {
			if (this.file !== file) return;
			await fresh.restore();
			window.clearTimeout(this.saveTimer);
			this.pendingModel = null;
			const back = serializeWeave(m);
			await this.app.vault.process(file, (now) => replaceBlock(addLink(now, link, this.plugin.settings.weave.addHeading ?? ""), back));
			this.lastBody = back;
		};
	}

	/** Link notes the vault already has in this note and write the weave with them, in one go. Returns how to undo that. */
	private async linkNotes(links: string[], model: WeaveModel): Promise<((m: WeaveModel) => Promise<void>) | null> {
		const file = this.file;
		if (!file) return null;
		window.clearTimeout(this.saveTimer);
		this.pendingModel = null;
		const body = serializeWeave(model);
		let before = "", after = "";
		await this.app.vault.process(file, (text) => {
			before = text;
			const heading = this.plugin.settings.weave.addHeading ?? "";
			after = replaceBlock(links.reduce((t, l) => addLink(t, l, heading), text), body);
			return after;
		});
		this.lastBody = body;
		return async (m) => {
			if (this.file !== file) return;
			window.clearTimeout(this.saveTimer);
			this.pendingModel = null;
			const back = serializeWeave(m);
			await this.app.vault.process(file, (now) => unaddLink(now, before, after, links, back));
			this.lastBody = back;
		};
	}

	private own: { id?: string; tag?: string } = {};
	/** Keep the weave's ID and tag in this note's properties. */
	private async setOwn(own: { id?: string; tag?: string }): Promise<void> {
		const file = this.file;
		if (!file) return;
		await this.app.fileManager.processFrontMatter(file, (fm) => {
			for (const [k, v] of [[WEAVE_ID_KEY, own.id], [WEAVE_TAG_KEY, own.tag]] as const)
				if (v) fm[k] = v;
				else delete fm[k];
		});
		this.own = own;
	}

	/**
	 * Give each note the property `<id>_triaged` with today's date, unless it has one. The notes keep their modified
	 * time, as when a card is coloured. A note whose properties can't be read is left alone and counted.
	 */
	private async stamp(links: string[], id: string): Promise<{ failed: number; undo: () => Promise<void> }> {
		const now = new Date(), two = (n: number) => String(n).padStart(2, "0");
		const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
		const name = triagedKey(id), dated = new RegExp(`^${name}[ \\t]*:[ \\t]*\\S`, "imu");
		const write = (f: TFile, fn: (fm: Record<string, unknown>) => void) =>
			this.app.fileManager.processFrontMatter(f, fn, { mtime: f.stat.mtime });
		const undo: Array<() => Promise<void>> = [];
		let failed = 0;
		for (const link of links) {
			const f = this.dest(link);
			if (!f) continue; // a link to a note not written yet
			try {
				// nothing to do for most notes that are moved about: don't write to them
				if (dated.test(getFrontMatterInfo(await this.app.vault.read(f)).frontmatter)) continue;
				await write(f, (fm) => {
					const key = Object.keys(fm).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
					const had = key in fm, was = fm[key];
					if (was) return;
					fm[key] = today;
					undo.push(() =>
						write(f, (cur) => {
							if (cur[key] !== today) return; // changed by hand since
							if (had) cur[key] = was;
							else delete cur[key];
						}),
					);
				});
			} catch (e) {
				console.error("Atelier: could not mark", f.path, e);
				failed++;
			}
		}
		return {
			failed,
			undo: async () => {
				for (const u of undo) await u();
			},
		};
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
		const text = await this.app.vault.read(file);
		this.own = this.plugin.weaveOwn(text);
		weave.syncId();
		const { model, dirty } = this.read(text);
		if (serializeWeave(model) === before) return;
		const keyOf = this.plugin.weaveKey(file);
		weave.setModel(model, (a, b) => keyOf(a) === keyOf(b));
		if (dirty) this.queueSave(weave.model);
	}
	renamed(): void {
		this.keepSpot();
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
			.setDesc("The look of the board and of weaves. Basic follows your Obsidian theme. Default is a new look still being tried out: white notes on soft lavender, strong colours, and pinned notes together under a picture. Resonance is a white surface whose notes rise out of it on soft coloured light.")
			.addDropdown((d) =>
				d
					.addOptions({ basic: "Basic", default: "Default (Experimental)", resonance: "Resonance (Beta)" })
					.setValue(s.globalTheme)
					.onChange(async (v) => {
						s.globalTheme = v as YarnSettings["globalTheme"];
						// Weaves follow the global theme, and can still be given another look of their own afterwards.
						if (s.globalTheme !== "basic") s.weave.skin = s.globalTheme;
						else if (s.weave.skin === "resonance" || s.weave.skin === "default") s.weave.skin = "snap";
						await save(false);
						this.plugin.forEachWeave((w) => w.weave?.restyle());
						this.plugin.updateChrome();
						this.display();
					}),
			);
		if (s.globalTheme === "default") {
			new Setting(containerEl)
				.setName("Typeface")
				.setDesc("For the Default theme. Bookish titles: a book serif for titles, a plain face for all the rest. Book: a serif for titles and writing, with a plain face for lists and buttons. Cozy: a rounder plain face for everything.")
				.addDropdown((d) =>
					d
						.addOptions({ titles: "Bookish titles", book: "Book", cozy: "Cozy" })
						.setValue(s.typeface)
						.onChange(async (v) => {
							s.typeface = v as YarnSettings["typeface"];
							await save(false);
							this.plugin.updateChrome();
						}),
				);
			new Setting(containerEl)
				.setName("Picture above pinned notes")
				.setDesc("For the Default theme. Atelier's four Monet paintings, or the pictures in one of your folders, a different one each day. A pinned note with a picture of its own is shown there instead.")
				.addDropdown((d) => {
					d.addOptions({ yarn: "Atelier's paintings", none: "No picture" });
					const folders = [...this.plugin.pictureFolders()].sort((a, b) => a[0].localeCompare(b[0]));
					for (const [path, pics] of folders) d.addOption("folder:" + path, `${path === "/" ? "Top of the vault" : path} (${pics.length})`);
					if (s.pinPicture.startsWith("folder:") && !folders.some(([path]) => "folder:" + path === s.pinPicture)) d.addOption(s.pinPicture, s.pinPicture.slice(7) + " (no pictures)");
					d.setValue(s.pinPicture).onChange(async (v) => {
						s.pinPicture = v;
						await save(false);
						this.plugin.forEachView((view) => view.board?.relook());
					});
				});
			new Setting(containerEl)
				.setName("Picture height")
				.setDesc("For the Default theme. How much of the picture shows above the pinned notes, in percent of the usual. On a computer you can also drag the bottom of the picture on the board; a double click there brings the usual height back. Each device keeps its own height, as screens differ.")
				.addSlider((sl) =>
					sl
						.setLimits(RISE.min * 100, RISE.max * 100, 5)
						.setValue(Math.round(this.plugin.rise * 100))
						.setDynamicTooltip()
						.onChange((v) => {
							this.plugin.rise = v / 100;
							this.plugin.forEachView((view) => view.board?.relook());
						}),
				);
			new Setting(containerEl)
				.setName("Picture on phones")
				.setDesc("For the Default theme. Shows that picture on phones too. Off, phones have none, whatever is chosen above. Computers and tablets always follow the choice above.")
				.addToggle((t) =>
					t.setValue(s.pictureOnPhone).onChange(async (v) => {
						s.pictureOnPhone = v;
						await save(false);
						this.plugin.forEachView((view) => view.board?.relook());
					}),
				);
			new Setting(containerEl)
				.setName("Big notes on phones")
				.setDesc("For the Default theme. Sets some of your longer notes larger on phones, as on a computer. Computers and tablets always have them.")
				.addToggle((t) =>
					t.setValue(s.bigOnPhone).onChange(async (v) => {
						s.bigOnPhone = v;
						await save(false);
						this.plugin.forEachView((view) => view.board?.relook());
					}),
				);
		}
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
				t.inputEl.addClass("yarn-label-names");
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

		if (this.plugin.nativePlus.buttons !== null)
			new Setting(containerEl)
				.setName("Obsidian's + button")
				.setDesc("What it does everywhere in Obsidian on this kind of phone: open its menu (new note, base, canvas, capture), or make a new note straight away. In a weave it always offers the weave's own options.")
				.addDropdown((d) =>
					d
						.addOptions({ menu: "Open the menu", note: "New note" })
						.setValue(s.nativePlus)
						.onChange(async (v) => {
							s.nativePlus = v as YarnSettings["nativePlus"];
							await save(false);
							this.plugin.nativePlus.refresh();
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
			.setName("Basket")
			.setDesc("In the page above the scenes, or kept in view while they scroll: across the top or bottom, or as a column on the right. A phone has no room on the right, so there a Basket button beside the weave's name opens it.")
			.addDropdown((d) =>
				d
					.addOptions({ off: "In the page", top: "Top", bottom: "Bottom", right: "Right" })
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
			.setName("Scene timeline")
			.setDesc("Lists a weave's scenes along the bottom, with a dash for each note on the thread, lit while it is on screen. Pick a scene to go to it.")
			.addToggle((t) => t.setValue(w.timeline !== false).onChange(async (v) => ((w.timeline = v), await saveWeave())));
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

		if (this.plugin.floating) {
			new Setting(containerEl).setName("Floating window").setDesc("Keeps a note, or the thread of a weave, in a small window on top of other apps.").setHeading();
			let key = s.floatKey;
			new Setting(containerEl)
				.setName("Shortcut to and from the floating window")
				.setDesc("Works in every app while the window is open: once to go to it, again to go back to what you were writing in. Written like Ctrl+Shift+Y or Ctrl+Alt+Space. Leave it empty for none.")
				.addText((t) => t.setValue(key).onChange((v) => (key = v)))
				.addButton((b) => b.setButtonText("Use").onClick(async () => {
					s.floatKey = key.trim();
					await this.plugin.saveSettings();
					if (this.plugin.floating?.bindKey()) new Notice("Shortcut saved.");
				}));
		}

		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: `Long-press a card to colour it or give it a wallpaper. These, and pins, are stored in the note's properties as “${COLOR_KEY}”, “${WALLPAPER_KEY}” and “${PINNED_KEY}”, so they sync with the note.`,
		});
	}
}

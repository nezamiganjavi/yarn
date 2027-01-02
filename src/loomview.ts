// Where a Loom meets Obsidian: the tab it is shown in, how it is saved, bringing in a Word document and writing one.
import { App, Component, Keymap, MarkdownRenderer, Menu, Modal, Modifier, Notice, Platform, Scope, Setting, TFile, TFolder, TextFileView, WorkspaceLeaf, normalizePath, parseLinktext, resolveSubpath, setIcon } from "obsidian";
import { LOOM_LOOK, Loom, LoomLook, LoomMode, MenuItem } from "./loom";
import { Cut, Source, hasGaps, readDocx, readHtml, readPlain, spacedOut, toLoom, writeDocx } from "./docx";
import { countWords, readLines } from "./loommodel";
import { remote } from "./nativewindow";
import { PAINTINGS } from "./pictures";
import { NotePicker, VaultNotes } from "./pickers";
import { bodyOf, nameIn, notesIn, spellOut, startOf } from "./loomlinks";

export const LOOM_VIEW = "yarn-loom";
/** A finished cloth with a curled top and a fringe, drawn for this plugin. */
export const LOOM_ICON = "yarn-loom";
export const LOOM_ICON_SVG = `<g transform="scale(4.16667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.500 11.250a3.750 3.750 0 1 1 3.750-3.750V14.250h9V6.750a3 3 0 0 0-3-3H7.500"/><path d="M11.250 14.250v6"/><path d="M15.750 14.250v6"/><path d="M20.250 14.250v6"/></g>`;
/** The property that says a note is a Loom. */
export const LOOM_KEY = "loom";
/** Kept on this device: the size of the page, and where each Loom was left. */
const SIZE = "yarn-loom-size";
const SPOTS = "yarn-loom-spots";
const SAVED_TO = "yarn-loom-word-files";
const ASKED = "yarn-loom-asked-marks";
const COVERS = "yarn-loom-front-pages";
/** The day it is for someone who writes into the night: it begins at four in the morning. */
const today = () => {
	const d = new Date(Date.now() - 4 * 3600000);
	return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
};

export interface LoomPlugin extends VaultNotes {
	app: App;
	settings: { loom: Partial<LoomLook>; hideChrome: boolean };
	/** The stories that have shown their front page since the plugin was turned on or updated by hand; null when it started with Obsidian. */
	turnedOn: Set<string> | null;
	saveSettings(): Promise<void>;
	themeScope(el: HTMLElement | null | undefined): void;
	updateChrome(): void;
	setChromeHidden(on: boolean): void;
	statusBarLift(el: HTMLElement): number;
	fontsReady(): Promise<void>;
	ownPictures(): string[] | null;
}

const local = <T>(app: App, key: string): Record<string, T> => {
	const v: unknown = app.loadLocalStorage(key);
	return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {};
};

interface ContextParams { webContentsId: number; misspelledWord?: string; dictionarySuggestions?: string[] }
interface Contents { cut(): void; copy(): void; paste(): void; pasteAndMatchStyle(): void; replaceMisspelling(w: string): void; session: { addWordToSpellCheckerDictionary(w: string): void } }
/** What Electron knows about the place of a right-click: the misspelt word there, and what it may have been. */
function clicked(e: MouseEvent): Promise<ContextParams | null> {
	const ipc = (window as unknown as { electron?: { ipcRenderer?: { once(n: string, f: (e: unknown, p: ContextParams) => void): void; send(n: string): void } } }).electron?.ipcRenderer;
	if (!ipc || !e.isTrusted) return Promise.resolve(null);
	return new Promise((done) => {
		const t = window.setTimeout(() => done(null), 600);
		ipc.once("context-menu", (_e, p) => (window.clearTimeout(t), done(p)));
		ipc.send("context-menu");
	});
}

export class LoomView extends TextFileView {
	loom: Loom | null = null;
	navigation = true;
	private soon = 0;

	constructor(leaf: WorkspaceLeaf, private plugin: LoomPlugin) {
		super(leaf);
		// Obsidian would take some of the page's own keys for itself (Ctrl+Enter opens a link): here they go to the page
		this.scope = new Scope(this.app.scope);
		const own: [Modifier[], string[]][] = [
			[["Mod"], ["Enter", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "Home", "End", "a", "b", "i", "u", "f", "z", "y"]],
			[["Mod", "Shift"], ["z", "ArrowLeft", "ArrowRight", "Home", "End"]],
			[["Alt"], ["ArrowUp", "ArrowDown"]],
			[["Mod", "Alt"], ["m"]],
		];
		for (const [mods, keys] of own) for (const k of keys) this.scope.register(mods, k, () => undefined);
	}
	getViewType(): string {
		return LOOM_VIEW;
	}
	getIcon(): string {
		return LOOM_ICON;
	}
	getDisplayText(): string {
		return this.file ? this.file.basename : "Loom";
	}
	/** No: or every note opened in this tab, from the file list or a link, would be shown as a Loom. */
	canAcceptExtension(): boolean {
		return false;
	}

	getViewData(): string {
		return this.loom ? this.loom.page.text() : this.data;
	}
	setViewData(data: string, clear: boolean): void {
		if (this.loom && !clear) return this.loom.merge(data);
		this.build();
		this.loom!.open(data);
	}
	clear(): void {
		window.clearTimeout(this.soon);
	}
	async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.loom?.rename(file.basename);
	}
	async onClose(): Promise<void> {
		this.loom?.finish();
		await super.onClose();
		this.loom?.destroy();
		this.loom = null;
		this.plugin.updateChrome();
	}
	onResize(): void {
		super.onResize();
		this.loom?.lift();
	}
	setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		if ((state as { focus?: boolean } | null)?.focus) this.loom?.focus();
	}

	/** The title of a new Loom stands ready to be written over. */
	nameIt(): void {
		const v = this.loom?.page.view, at = v?.state.doc.toString().indexOf("\n# ") ?? -1;
		if (!v || at < 0) return;
		v.dispatch({ selection: { anchor: at + 3, head: v.state.doc.lineAt(at + 1).to } });
		v.focus();
	}

	private look(): LoomLook {
		return { ...LOOM_LOOK, ...this.plugin.settings.loom, ...local<number>(this.app, SIZE) };
	}
	private build(): void {
		const { app, plugin } = this, file = this.file, view = this;
		this.loom?.destroy();
		this.contentEl.empty();
		this.contentEl.addClass("lm-view");
		const spots = local<{ mode: LoomMode; line: number }>(app, SPOTS), spot = file && spots[file.path];
		const look = this.look();
		this.loom = new Loom(this.contentEl, {
			name: file?.basename ?? "",
			picture: this.picture(),
			look,
			saveLook: () => {
				// letters and page fit this screen; the rest goes with him to every device
				const { size, width, ...rest } = look;
				app.saveLocalStorage(SIZE, { size, width });
				plugin.settings.loom = rest;
				void plugin.saveSettings();
			},
			mode: spot?.mode ?? "full",
			line: spot?.line ?? 0,
			remember: (mode, line) => {
				if (!view.file) return;
				const all = local<{ mode: LoomMode; line: number }>(app, SPOTS);
				delete all[view.file.path];
				all[view.file.path] = { mode, line };
				for (const old of Object.keys(all).slice(0, -200)) delete all[old];
				app.saveLocalStorage(SPOTS, all);
			},
			get coverDue() {
				return !!view.file && (!!plugin.turnedOn && !plugin.turnedOn.has(view.file.path) || local<string>(app, COVERS)[view.file.path] !== today());
			},
			covered: () => {
				if (!view.file) return;
				plugin.turnedOn?.add(view.file.path);
				const all = local<string>(app, COVERS);
				for (const p of Object.keys(all)) if (all[p] !== today()) delete all[p];
				app.saveLocalStorage(COVERS, { ...all, [view.file.path]: today() });
			},
			edited: () => {
				this.requestSave(); // Obsidian's own, which also saves when it quits
				window.clearTimeout(this.soon);
				this.soon = window.setTimeout(() => void this.save(), 600);
			},
			icon: setIcon,
			menu: (e, items, text) => void this.menu(e, items, text),
			say: (text, undo) => {
				const n = new Notice(text, undo ? 8000 : undefined);
				if (undo) {
					const b = n.messageEl.createEl("button", { text: "Undo", cls: "lm-undo" });
					b.addEventListener("click", undo);
				}
			},
			asks: !!file && !local<number>(app, ASKED)[file.path],
			asked: () => view.file && app.saveLocalStorage(ASKED, { ...local<number>(app, ASKED), [view.file.path]: 1 }),
			exportWord: () => void this.exportWord(),
			pickNote: async () => {
				if (!file) return null;
				const f = await new NotePicker(app, plugin, file, () => false, "Find a note to show in this comment").pick();
				return f && app.metadataCache.fileToLinktext(f, file.path, true);
			},
			showNote: (el, link) => this.showNote(el, link),
			openLink: (link, e) => this.openLink(link, e),
			spellcheck: !!(app.vault as unknown as { getConfig?(k: string): unknown }).getConfig?.("spellcheck"),
			get chromeHidden() {
				return plugin.settings.hideChrome;
			},
			setChromeHidden: (on) => plugin.setChromeHidden(on),
			lift: () => plugin.statusBarLift(this.contentEl),
		});
		this.syncTheme();
		plugin.updateChrome();
		void plugin.fontsReady().then(() => this.loom?.page.view.requestMeasure());
	}
	syncTheme(): void {
		this.plugin.themeScope(this.loom?.root);
	}
	/** One of the pictures for the board, always the same one for the same story. */
	private picture(): string | null {
		const list = this.plugin.ownPictures();
		if (!list || !this.file) return null;
		const all = list.length ? list : PAINTINGS;
		let n = 7;
		for (const c of this.file.basename) n = (n * 31 + c.charCodeAt(0)) >>> 0;
		return all[n % all.length];
	}

	private async menu(e: MouseEvent, items: MenuItem[], text: boolean): Promise<void> {
		const menu = new Menu();
		if (text) {
			e.stopPropagation();
			const p = Platform.isDesktopApp ? await clicked(e) : null;
			const from = remote() as unknown as { webContents?: { fromId(id: number): Contents } } | null;
			const web = p ? from?.webContents?.fromId(p.webContentsId) : null;
			if (web && p?.misspelledWord) {
				const words = (p.dictionarySuggestions ?? []).slice(0, 6);
				for (const w of words) menu.addItem((i) => i.setSection("correction").setTitle(w).setIcon("lucide-repeat").onClick(() => web.replaceMisspelling(w)));
				if (!words.length) menu.addItem((i) => i.setSection("correction").setTitle("No suggestions").setDisabled(true));
				const word = p.misspelledWord;
				menu.addItem((i) => i.setSection("correction").setTitle("Add to dictionary").setIcon("lucide-folder-tree").onClick(() => {
					web.session.addWordToSpellCheckerDictionary(word);
					web.replaceMisspelling(word);
				}));
			}
			if (web) {
				const some = !this.loom?.page.view.state.selection.main.empty;
				menu.addItem((i) => i.setSection("clipboard").setTitle("Cut").setIcon("scissors").setDisabled(!some).onClick(() => web.cut()));
				menu.addItem((i) => i.setSection("clipboard").setTitle("Copy").setIcon("copy").setDisabled(!some).onClick(() => web.copy()));
				menu.addItem((i) => i.setSection("clipboard").setTitle("Paste").setIcon("clipboard-paste").onClick(() => web.paste()));
			}
		}
		for (const it of items)
			menu.addItem((i) => {
				i.setTitle(it.title).setSection(it.section ?? "loom").onClick(() => it.run());
				if (it.icon) i.setIcon(it.icon);
				if (it.warning) i.setWarning(true);
			});
		menu.showAtMouseEvent(e);
	}

	private openLink(link: string, e: MouseEvent, from = this.file?.path ?? ""): void {
		// (the story stays open where it is)
		void this.app.workspace.openLinkText(link, from, Keymap.isModEvent(e) || "tab");
	}
	/** The note a link leads to, and what the link means of it: all, or the part under a heading. */
	private async linked(link: string): Promise<{ file: TFile; text: string } | null> {
		const { path, subpath } = parseLinktext(link), { app } = this, file = app.metadataCache.getFirstLinkpathDest(path, this.file?.path ?? "");
		if (!file || file.extension !== "md") return null;
		const text = await app.vault.cachedRead(file), cache = subpath && app.metadataCache.getFileCache(file), part = cache && resolveSubpath(cache, subpath);
		return { file, text: part ? text.slice(part.start.offset, part.end?.offset) : text };
	}
	/** A note in a comment. It is only shown there: what it says is read anew whenever it changes, and written in the note itself. */
	private showNote(el: HTMLElement, link: string): () => void {
		const { app } = this, life = new Component(), MOST = 6000;
		const title = el.createEl("a", { cls: "lm-note-name", attr: { "aria-label": "Open the note" } }), body = el.createDiv({ cls: "lm-note-text markdown-rendered" });
		setIcon(title.createSpan({ cls: "lm-ic" }), "file-text");
		title.createSpan({ text: nameIn(link) });
		title.addEventListener("click", (e) => this.openLink(link, e));
		let path = "", was: string | null = null, inner: Component | null = null, turn = 0;
		const draw = async () => {
			const mine = ++turn, got = await this.linked(link);
			if (mine !== turn) return;
			path = got?.file.path ?? "";
			el.toggleClass("is-none", !got);
			const all = !got ? "There is no note by this name." : got.file === this.file ? "This is the story itself." : bodyOf(got.text) || "Nothing written yet.";
			if (all === was) return;
			was = all;
			const fresh = createDiv(), text = startOf(all, MOST), next = life.addChild(new Component());
			if (got) await MarkdownRenderer.render(app, text, fresh, path, next);
			else fresh.setText(text);
			if (mine !== turn) return life.removeChild(next);
			if (text.length < all.length) fresh.createEl("p", { cls: "lm-note-more", text: "The rest is in the note." });
			if (inner) life.removeChild(inner);
			inner = next;
			body.replaceChildren(...Array.from(fresh.childNodes));
		};
		body.addEventListener("click", (e) => {
			const a = (e.target as HTMLElement).closest<HTMLElement>("a.internal-link");
			if (!a) return;
			e.preventDefault();
			this.openLink(a.dataset.href ?? a.getAttribute("href") ?? "", e, path);
		});
		life.load();
		life.registerEvent(app.metadataCache.on("changed", (f) => void (f.path === path && draw())));
		// (a note that gets this name, or loses it)
		for (const on of [app.vault.on("create", () => void (!path && draw())), app.vault.on("delete", (f) => void (f.path === path && draw())), app.vault.on("rename", (_, old) => void ((!path || old === path) && draw()))]) life.registerEvent(on);
		void draw();
		return () => (turn++, life.unload());
	}
	/** The story as somebody reads it who doesn't have the vault. */
	private async spelledOut(text: string): Promise<string> {
		const notes = new Map<string, string>();
		for (const link of notesIn(text)) {
			const got = await this.linked(link);
			if (got && got.file !== this.file) notes.set(link, got.text);
		}
		return spellOut(text, notes);
	}

	/** The story as a Word document, wherever the writer wants it. */
	async exportWord(): Promise<void> {
		const { file, loom, app } = this;
		if (!file || !loom) return;
		loom.finish();
		const look = this.look(), text = loom.page.text();
		const name = file.basename.replace(/[\\/:*?"<>|]/g, "-");
		try {
			// Word measures a line by the height of its letters, which is about 1.3 times their size
			const data = await writeDocx(await this.spelledOut(text), file.basename, { font: look.font || "Georgia", size: 12, leading: Math.max(1, look.leading / 1.3), indent: look.indent * 1.5 || 0 });
			const r = remote() as unknown as { dialog?: { showSaveDialog(o: object): Promise<{ canceled: boolean; filePath?: string }> }; shell?: { openPath(p: string): Promise<string> } } | null;
			const fs = (window as unknown as { require?: (id: string) => unknown }).require?.("fs") as { promises: { writeFile(p: string, d: Uint8Array): Promise<void> } } | undefined;
			if (Platform.isDesktopApp && r?.dialog && fs) {
				const kept = local<string>(app, SAVED_TO);
				const got = await r.dialog.showSaveDialog({ defaultPath: kept[file.path] ?? name + ".docx", filters: [{ name: "Word document", extensions: ["docx"] }], properties: ["showOverwriteConfirmation"] });
				if (got.canceled || !got.filePath) return;
				const path = got.filePath;
				await fs.promises.writeFile(path, new Uint8Array(data));
				app.saveLocalStorage(SAVED_TO, { ...kept, [file.path]: path });
				const n = new Notice(`Saved ${path.split(/[\\/]/).pop()}.`, 10000);
				const b = n.messageEl.createEl("button", { text: "Open in Word", cls: "lm-undo" });
				b.addEventListener("click", () => void r.shell?.openPath(path));
				return;
			}
			const path = freePath(app, file.parent?.path ?? "", name, "docx");
			await app.vault.createBinary(path, data);
			new Notice(`Saved ${path} in your vault.`);
		} catch (e) {
			console.error("Atelier: could not write the Word document", e);
			const busy = /EBUSY|EPERM|EACCES/.test(String((e as { code?: string }).code ?? e));
			new Notice(busy ? "Word is holding that file. Close it in Word, then export again." : "The Word document could not be written. Your Loom is as it was.", 10000);
		}
	}
}

/** A path no file has yet. */
function freePath(app: App, folder: string, name: string, ext: string): string {
	const at = (n: number) => normalizePath(`${folder && folder !== "/" ? folder + "/" : ""}${name}${n ? " " + n : ""}.${ext}`);
	let n = 0;
	while (app.vault.getAbstractFileByPath(at(n))) n++;
	return at(n);
}

/** A new Loom in the folder given, or else where Obsidian puts new notes. */
export async function makeLoom(app: App, name: string, story: string, into?: TFolder): Promise<TFile> {
	const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 120) || "Untitled story";
	const folder = (into ?? app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? "")).path;
	return app.vault.create(freePath(app, folder, clean, "md"), `---\n${LOOM_KEY}: true\n---\n${story}`);
}

/** What was copied last, with its formatting where there is any. Null where Obsidian may not look. */
async function copied(): Promise<{ html: string; text: string } | null> {
	const got = { html: "", text: "" };
	try {
		for (const item of await navigator.clipboard.read()) {
			if (item.types.includes("text/html")) got.html += await (await item.getType("text/html")).text();
			if (item.types.includes("text/plain")) got.text += await (await item.getType("text/plain")).text();
		}
		return got;
	} catch {
		/* perhaps the plain text alone */
	}
	try {
		return { html: "", text: await navigator.clipboard.readText() };
	} catch {
		return null;
	}
}

/** Asks before a whole story is cut into notes anew. */
export class LoomRecut extends Modal {
	private how: "paragraphs" | "headings" | null = null;
	constructor(app: App, private loom: Loom) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("lm-import", "yd-scope");
		this.titleEl.setText("Cut the whole story again?");
		this.draw();
	}
	onClose(): void {
		this.contentEl.empty();
	}
	private draw(): void {
		const { contentEl: el, loom } = this;
		el.empty();
		el.createDiv({ cls: "lm-hint", text: "This changes where every note begins and ends. The text stays as it is, and so do titles and colours." });
		const list = el.createDiv({ cls: "lm-choices" });
		const choose = (how: "paragraphs" | "headings", title: string, none: string) => {
			const { now, then } = loom.recut(how), b = list.createEl("button", { cls: "lm-choice" + (this.how === how ? " is-on" : "") });
			b.createEl("b", { text: title });
			b.createSpan({ text: now === then ? none : `${now} notes would become ${then}` });
			b.disabled = now === then;
			b.addEventListener("click", () => ((this.how = how), this.draw()));
		};
		choose("paragraphs", "At every paragraph", "It is cut like this already");
		choose("headings", "Only at headings", "There is nothing to join");
		new Setting(el)
			.addButton((b) => b.setButtonText("Leave it as it is").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Cut it again").setCta().setDisabled(!this.how).onClick(() => {
				const { how } = this;
				this.close();
				if (how) loom.recut(how).run();
			}));
	}
}

/** Brings a Word document, or anything copied, into a new Loom. The document itself is only read. */
export class LoomImport extends Modal {
	private source: Source | null = null;
	private name = "";
	private cut: Cut = "paragraphs";
	private keep = true;
	private busy = false;
	private hint = "";

	/** `pasting` begins with what was copied last; `into` is the folder the Loom goes in. */
	constructor(app: App, private done: (f: TFile) => void, private pasting = false, private into?: TFolder) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("lm-import", "yd-scope");
		this.titleEl.setText("Bring a story into a Loom");
		// Ctrl+V anywhere in the window
		this.modalEl.addEventListener("paste", (e) => {
			if ((e.target as HTMLElement).closest("input")) return;
			const html = e.clipboardData?.getData("text/html"), text = e.clipboardData?.getData("text/plain");
			if (!html && !text) return;
			e.preventDefault();
			// outside a place to write, Ctrl+V may bring the bare text alone
			if (html) this.pasted(html, text ?? "");
			else void copied().then((c) => this.pasted(c?.html ?? "", text ?? ""));
		});
		this.draw();
		if (this.pasting) void this.paste();
	}
	private async paste(): Promise<void> {
		const c = await copied();
		if (c) return this.pasted(c.html, c.text);
		this.hint = "Press Ctrl+V to paste what you copied.";
		this.draw();
	}
	private pasted(html: string, text: string): void {
		const some = (s: Source) => s.paras.some((p) => p.runs.some((r) => r.text.trim()));
		let s = readHtml(html);
		if (!some(s)) s = readPlain(text);
		if (some(s)) {
			this.take(s, "");
			// a pasted part has no name of its own: that is the first thing to write
			const name = this.contentEl.querySelector<HTMLInputElement>("input[type=text]");
			name?.focus();
			return name?.select();
		}
		this.hint = "There is no text to paste yet. Copy a part of your story first, then come back here.";
		this.draw();
	}
	onClose(): void {
		this.contentEl.empty();
	}
	private take(s: Source, name: string): void {
		this.source = s;
		this.name = name || s.paras.find((p) => p.level === 1)?.runs.map((r) => r.text).join("").trim() || "Untitled story";
		this.keep = !spacedOut(s.paras);
		this.cut = "paragraphs";
		this.draw();
	}
	private async read(f: File): Promise<void> {
		try {
			if (/\.doc$/i.test(f.name)) throw new Error("old");
			const s = /\.docx$/i.test(f.name) ? await readDocx(await f.arrayBuffer()) : readPlain(await f.text());
			this.take(s, f.name.replace(/\.[^.]+$/, ""));
		} catch (e) {
			console.error("Atelier: could not read", e);
			new Notice(/^Error: old/.test(String(e)) ? "That is an old .doc file. Save it as .docx in Word first." : "That file could not be read as a Word document. It is as it was.", 9000);
		}
	}
	private draw(): void {
		const { contentEl: el, source } = this;
		el.empty();
		if (!source) {
			const zone = el.createDiv({ cls: "lm-drop" });
			const choice = (icon: string, title: string, text: string, run: () => void) => {
				const b = zone.createEl("button", { cls: "lm-from" });
				setIcon(b.createDiv({ cls: "lm-ic" }), icon);
				b.createDiv({ cls: "lm-drop-1", text: title });
				b.createDiv({ cls: "lm-drop-2", text });
				b.addEventListener("click", run);
				return b;
			};
			const input = el.createEl("input", { type: "file", attr: { accept: ".docx,.txt,.md", hidden: "" } });
			const first = choice("file-text", "Word document", "The whole file. You can also drop it here.", () => input.click());
			choice("clipboard-paste", "Paste text", "Just the part you copied, with its italics and headings.", () => void this.paste());
			el.createDiv({ cls: "lm-hint", text: this.hint || "Your document is only read, never changed." });
			this.hint = "";
			input.addEventListener("change", () => input.files?.[0] && void this.read(input.files[0]));
			zone.addEventListener("dragover", (e) => (e.preventDefault(), zone.addClass("is-over")));
			zone.addEventListener("dragleave", () => zone.removeClass("is-over"));
			zone.addEventListener("drop", (e) => {
				e.preventDefault();
				zone.removeClass("is-over");
				const f = e.dataTransfer?.files[0];
				if (f) void this.read(f);
			});
			window.setTimeout(() => first.focus());
			return;
		}
		const words = countWords(source.paras.flatMap((p) => [...p.runs.map((r) => r.text), "\n"]).join(""));
		el.createDiv({ cls: "lm-got", text: `${words.toLocaleString("en")} word${words === 1 ? "" : "s"}${source.comments.length ? ` and ${source.comments.length} comment${source.comments.length === 1 ? "" : "s"}` : ""}` });
		// where it begins and ends, to see that it is the right part
		const lines = source.paras.map((p) => p.runs.map((r) => r.text).join("").replace(/\s+/g, " ").trim()).filter(Boolean);
		const ends = el.createDiv({ cls: "lm-ends" });
		ends.createDiv({ text: lines[0] ?? "" });
		if (lines.length > 1) ends.createDiv({ text: lines[lines.length - 1] });
		for (const l of source.left) el.createDiv({ cls: "lm-left", text: l });
		const named = new Setting(el).setName("Name");
		if (this.into) named.setDesc(this.into.isRoot() ? "It goes at the top of your vault." : `It goes in ${this.into.name}.`);
		named.addText((t) => t.setValue(this.name).onChange((v) => (this.name = v)));

		const count = (cut: Cut) => {
			const s = readLines(toLoom(source, this.name, cut, this.keep).split("\n"));
			return { notes: s.scenes.reduce((n, x) => n + x.notes.length, 0), scenes: s.scenes.filter((x) => x.head >= 0).length };
		};
		el.createDiv({ cls: "lm-ask", text: "Where does a note begin?" });
		const list = el.createDiv({ cls: "lm-choices" });
		const heads = count("headings").scenes, plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
		const choose = (cut: Cut, title: string, text: string) => {
			const b = list.createEl("button", { cls: "lm-choice" + (this.cut === cut ? " is-on" : "") });
			b.createEl("b", { text: title });
			b.createSpan({ text });
			b.addEventListener("click", () => {
				this.cut = cut;
				this.draw();
			});
		};
		choose("paragraphs", "At every paragraph", plural(count("paragraphs").notes, "note"));
		if (hasGaps(source.paras)) choose("gaps", "At its gaps", `${plural(count("gaps").notes, "note")}, one for each stretch between empty lines or * * *`);
		choose("headings", "At its headings", heads ? `${plural(heads, "scene")}, each one long note` : "It has no headings, so the whole story would be one note");
		el.createDiv({ cls: "lm-hint", text: "You can split and join notes yourself afterwards." });
		if (source.paras.some((p, i) => i && !p.level && !p.runs.some((r) => r.text.trim()))) {
			new Setting(el).setName("Keep empty lines").setDesc("The empty lines between paragraphs in your document.").addToggle((t) => t.setValue(this.keep).onChange((v) => ((this.keep = v), this.draw())));
		}
		new Setting(el)
			.addButton((b) => b.setButtonText("Back").onClick(() => ((this.source = null), this.draw())))
			.addButton((b) =>
				b.setButtonText("Make the Loom").setCta().onClick(async () => {
					if (this.busy) return;
					this.busy = true;
					try {
						const f = await makeLoom(this.app, this.name, toLoom(source, this.name, this.cut, this.keep), this.into);
						this.close();
						this.done(f);
					} catch (e) {
						console.error("Atelier: could not make the Loom", e);
						new Notice("The Loom could not be made. Your document is as it was.");
					} finally {
						this.busy = false;
					}
				}),
			);
	}
}

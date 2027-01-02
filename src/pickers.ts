// The windows that pick notes of the vault for a weave.
import { App, FuzzyMatch, FuzzySuggestModal, Modal, SearchResult, Setting, SuggestModal, TFile, prepareFuzzySearch, renderResults } from "obsidian";
import { buildPreview } from "./preview";
import type { SearchIndex } from "./searchindex";
import { cleanId, proposeId, triagedKey } from "./weavemodel";

/** What the pickers need of the plugin. */
export interface VaultNotes {
	searchIndex: SearchIndex;
	/** A note's tags (properties and text), without the #. */
	rawTags(path: string): string[];
}

interface NoteHit {
	file: TFile;
	/** Where the title matched, for highlighting. */
	match: SearchResult | null;
	/** What was looked for, when it was found in the note's text and not in its title. */
	inText?: string;
}

/** Pick any note of the vault, the way Obsidian's quick switcher does: recent notes first, then titles as you type, then notes that say it. */
export class NotePicker extends SuggestModal<NoteHit> {
	private resolve: (v: TFile | null) => void = () => {};
	private chosen = false;
	private files: Array<{ file: TFile; title: string }>;
	private recent: TFile[];

	constructor(app: App, private vault: VaultNotes, source: TFile, private isHere: (f: TFile) => boolean, ask = "Find a note to add") {
		super(app);
		this.limit = 60;
		this.setPlaceholder(ask);
		this.emptyStateText = "No notes found";
		const all = app.vault.getMarkdownFiles().filter((f) => f !== source);
		this.files = all.map((file) => ({ file, title: NotePicker.fold(file.basename) }));
		const opened = app.workspace.getLastOpenFiles();
		const rank = (f: TFile) => (opened.indexOf(f.path) + 1 || Infinity);
		const age = new Map(all.map((f) => [f, rank(f)]));
		this.recent = all.sort((a, b) => {
			const x = age.get(a) as number, y = age.get(b) as number;
			return x === y ? b.stat.mtime - a.stat.mtime : x - y;
		});
	}
	/** Lowercase and without accents, so "milad" finds "Milād". */
	private static fold(s: string): string {
		return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
	}
	pick(): Promise<TFile | null> {
		return new Promise((res) => {
			this.resolve = res;
			this.open();
		});
	}
	getSuggestions(query: string): NoteHit[] {
		const q = query.trim();
		if (!q) return this.recent.slice(0, this.limit).map((file) => ({ file, match: null }));
		const folded = NotePicker.fold(q), plain = q.toLowerCase();
		const search = prepareFuzzySearch(folded);
		const hits: NoteHit[] = [];
		const rest: TFile[] = [];
		for (const { file, title } of this.files) {
			const match = search(title);
			if (match) hits.push({ file, match });
			else rest.push(file);
		}
		hits.sort((a, b) => (b.match as SearchResult).score - (a.match as SearchResult).score);
		// the board's search index: what it has read so far, so nothing is waited for while typing
		if (q.length > 2)
			for (const file of rest) {
				if (hits.length >= this.limit) break;
				const text = this.vault.searchIndex.text({ id: file.path, title: file.basename, mtime: file.stat.mtime });
				if (text && (text.includes(plain) || text.includes(folded))) hits.push({ file, match: null, inText: folded });
			}
		return hits;
	}
	renderSuggestion(hit: NoteHit, el: HTMLElement): void {
		const { file, match, inText } = hit;
		el.addClass("yarn-pick");
		const top = el.createDiv({ cls: "yarn-pick-title" });
		const name = top.createSpan();
		// (an accent typed as its own character shifts the places, so such a title is shown plain)
		if (match && NotePicker.fold(file.basename).length === file.basename.length) renderResults(name, file.basename, match);
		else name.setText(file.basename);
		if (this.isHere(file)) top.createSpan({ cls: "yarn-pick-here", text: "In this weave" });
		const sub = el.createDiv({ cls: "yarn-pick-text" });
		void this.app.vault.cachedRead(file).then((md) => {
			const lines = buildPreview(md, file.basename, inText ? 400 : 3).lines.map((l) => l.text);
			const line = inText && lines.find((l) => NotePicker.fold(l).includes(inText));
			if (!line) return sub.setText(lines.join(" ").slice(0, 160));
			const from = Math.max(0, NotePicker.fold(line).indexOf(inText as string) - 30);
			sub.setText((from ? "…" : "") + line.slice(from, from + 160));
		});
	}
	onChooseSuggestion(hit: NoteHit): void {
		this.chosen = true;
		this.resolve(hit.file);
	}
	onClose(): void {
		super.onClose();
		// the choice is reported after the close; wait a tick before reporting "cancelled"
		window.setTimeout(() => {
			if (!this.chosen) this.resolve(null);
		}, 50);
	}
}

class TagPicker extends FuzzySuggestModal<string> {
	private chosen = false;
	constructor(app: App, private counts: Map<string, number>, private done: (tag: string | null) => void) {
		super(app);
		this.setPlaceholder("Add notes with which tag?");
	}
	getItems(): string[] {
		return Array.from(this.counts.keys());
	}
	getItemText(tag: string): string {
		return tag;
	}
	renderSuggestion(m: FuzzyMatch<string>, el: HTMLElement): void {
		const row = el.createDiv({ cls: "yarn-pick-title" });
		renderResults(row.createSpan(), m.item, m.match);
		row.createSpan({ cls: "yarn-pick-here", text: String(this.counts.get(m.item)) });
	}
	onChooseItem(tag: string): void {
		this.chosen = true;
		this.done(tag);
	}
	onClose(): void {
		super.onClose();
		window.setTimeout(() => {
			if (!this.chosen) this.done(null);
		}, 50);
	}
}

export interface TaggedPick {
	id: string;
	tag: string;
	/** Notes to add, oldest first. */
	add: TFile[];
}

/** Pick, from the notes with a tag, those this weave has not taken in before: a list with every one ticked, and the weave's ID, which names the property that remembers them. */
export class TaggedPicker extends Modal {
	private resolve: (v: TaggedPick | null) => void = () => {};
	private result: TaggedPick | null = null;
	private tag: string;
	private id: string;
	/** The user has settled on the ID (or the weave had one): it no longer follows the tag. */
	private idSet: boolean;
	/** Unticked notes, kept while the tag or ID changes. */
	private off = new Set<string>();
	private notes: TFile[];
	private tagBtn!: HTMLElement;
	private idInput!: HTMLInputElement;
	private idSays!: HTMLElement;
	private listEl!: HTMLElement;
	private allBtn!: HTMLButtonElement;
	private addBtn!: HTMLButtonElement;

	/** `have` holds the paths of the notes in the weave. */
	constructor(app: App, private vault: VaultNotes, private source: TFile, from: { id?: string; tag?: string }, private have: Set<string>) {
		super(app);
		this.tag = from.tag ?? "";
		this.id = from.id ?? "";
		this.idSet = !!from.id;
		this.notes = app.vault
			.getMarkdownFiles()
			.filter((f) => f !== source)
			.sort((a, b) => a.stat.ctime - b.stat.ctime);
	}
	pick(): Promise<TaggedPick | null> {
		return new Promise((res) => {
			this.resolve = res;
			if (this.tag) this.open();
			else
				this.chooseTag((tag) => {
					if (!tag) return res(null);
					this.tag = tag;
					this.open();
				});
		});
	}

	private chooseTag(done: (tag: string | null) => void): void {
		const counts = new Map<string, number>(), names = new Map<string, string>();
		for (const f of this.notes) {
			// a note with Stories/lalka is also one of Stories
			const seen = new Set<string>();
			for (const t of this.vault.rawTags(f.path)) {
				const parts = t.split("/");
				for (let i = 1; i <= parts.length; i++) {
					const name = parts.slice(0, i).join("/"), k = name.toLowerCase();
					if (!names.has(k)) names.set(k, name);
					seen.add(names.get(k) as string);
				}
			}
			for (const t of seen) counts.set(t, (counts.get(t) ?? 0) + 1);
		}
		new TagPicker(this.app, new Map(Array.from(counts).sort((a, b) => a[0].localeCompare(b[0]))), done).open();
	}

	private hasTag(f: TFile): boolean {
		const want = this.tag.toLowerCase();
		return this.vault.rawTags(f.path).some((t) => t.toLowerCase() === want || t.toLowerCase().startsWith(want + "/"));
	}
	/** The IDs whose mark a note carries. An emptied mark does not count, so clearing it lets the note be offered again. */
	private marks(f: TFile): string[] {
		const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
		return Object.keys(fm ?? {}).filter((k) => /._triaged$/i.test(k) && fm?.[k]).map((k) => k.slice(0, -"_triaged".length));
	}
	/**
	 * The ID already used for this tag's notes, if there is one: most of the notes it marks have the tag (a mark
	 * that only turns up on a few notes shared between stories belongs to another weave). Otherwise a new one.
	 */
	private suggestId(): string {
		const all = new Map<string, { id: string; n: number; tagged: number }>();
		for (const f of this.notes) {
			const tagged = this.hasTag(f);
			for (const id of this.marks(f)) {
				const k = id.toLowerCase(), e = all.get(k) ?? { id, n: 0, tagged: 0 };
				e.n++;
				if (tagged) e.tagged++;
				all.set(k, e);
			}
		}
		const best = Array.from(all.values()).filter((e) => e.tagged * 2 > e.n).sort((a, b) => b.tagged - a.tagged)[0];
		return best?.id ?? proposeId(this.source.basename, (id) => all.has(id.toLowerCase()));
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("yarn-tagged");
		this.setTitle("Add notes from a tag");
		new Setting(contentEl).setName("Tag").addButton((b) => {
			this.tagBtn = b.buttonEl;
			b.onClick(() =>
				this.chooseTag((tag) => {
					if (!tag) return;
					this.tag = tag;
					this.refresh();
				}),
			);
		});
		const idRow = new Setting(contentEl).setName("Weave ID").addText((t) => {
			this.idInput = t.inputEl;
			t.inputEl.autocapitalize = "off";
			t.inputEl.spellcheck = false;
			t.onChange((v) => {
				this.idSet = true;
				this.id = cleanId(v);
				this.refresh();
			});
		});
		this.idSays = idRow.descEl;
		this.allBtn = contentEl.createDiv({ cls: "yarn-tagged-head" }).createEl("button", { cls: "yarn-tagged-all" });
		this.allBtn.addEventListener("click", () => {
			const { add } = this.sort(), all = add.every((f) => !this.off.has(f.path));
			for (const f of add) all ? this.off.add(f.path) : this.off.delete(f.path);
			this.refresh();
		});
		this.listEl = contentEl.createDiv({ cls: "yarn-tagged-list" });
		const foot = contentEl.createDiv({ cls: "modal-button-container" });
		this.addBtn = foot.createEl("button", { cls: "mod-cta" });
		this.addBtn.addEventListener("click", () => {
			const { add } = this.sort(), ticked = add.filter((f) => !this.off.has(f.path));
			if (!this.id || !ticked.length) return;
			this.result = { id: this.id, tag: this.tag, add: ticked };
			this.close();
		});
		foot.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		this.refresh();
		// not the ID field, which would bring up a phone's keyboard over the list
		this.addBtn.focus();
	}
	onClose(): void {
		this.contentEl.empty();
		this.resolve(this.result);
	}

	/** The tag's notes to offer: not in the weave, and not marked as triaged for it (sorted or snipped before). */
	private sort(): { add: TFile[]; done: number } {
		const add: TFile[] = [], id = this.id.toLowerCase();
		let done = 0;
		for (const f of this.notes) {
			if (this.have.has(f.path) || !this.hasTag(f)) continue;
			if (id && this.marks(f).some((m) => m.toLowerCase() === id)) done++;
			else add.push(f);
		}
		return { add, done };
	}

	private refresh(): void {
		if (!this.idSet) this.id = this.suggestId();
		this.tagBtn.setText("#" + this.tag);
		if (document.activeElement !== this.idInput) this.idInput.value = this.id;
		const { add, done } = this.sort();
		this.idSays.setText(
			this.id
				? `A note gets the property ${triagedKey(this.id)} once you put it in a scene or snip it.` + (done ? ` ${done === 1 ? "1 note has" : `${done} notes have`} it already and ${done === 1 ? "is" : "are"} left out.` : "")
				: "Give this weave a short code, such as lom.",
		);
		this.listEl.empty();
		for (const f of add) {
			const row = this.listEl.createEl("label", { cls: "yarn-tagged-row" });
			const box = row.createEl("input", { type: "checkbox" });
			box.checked = !this.off.has(f.path);
			box.addEventListener("change", () => {
				if (box.checked) this.off.delete(f.path);
				else this.off.add(f.path);
				this.count(add);
			});
			const text = row.createDiv({ cls: "yarn-tagged-text" });
			text.createDiv({ cls: "yarn-tagged-title", text: f.basename });
			const sub = text.createDiv({ cls: "yarn-pick-text" });
			void this.app.vault.cachedRead(f).then((md) => sub.setText(buildPreview(md, f.basename, 3).lines.map((l) => l.text).join(" ").slice(0, 160)));
		}
		if (!add.length) this.listEl.createDiv({ cls: "yarn-tagged-none", text: "No new notes with this tag." });
		this.count(add);
	}
	private count(add: TFile[]): void {
		const n = add.filter((f) => !this.off.has(f.path)).length;
		this.allBtn.toggle(add.length > 0);
		this.allBtn.setText(n === add.length ? "Untick all" : "Tick all");
		this.addBtn.setText(n === 1 ? "Add 1 note" : `Add ${n} notes`);
		this.addBtn.disabled = !n || !this.id;
	}
}

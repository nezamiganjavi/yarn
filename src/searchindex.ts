// Plain-text search index for the board. It belongs to the plugin, not to a board, so the
// work of reading every note survives closing and re-opening the Yarn tab, and it can be
// filled in the background before the first search is typed.

import { searchTextOf } from "./preview";

export interface IndexedNote {
	id: string;
	title: string;
	mtime: number;
}

interface Entry {
	mtime: number;
	text: string;
}

export interface IndexStats {
	/** Notes whose text is in memory. */
	notes: number;
	chars: number;
	/** Files read since the plugin loaded, and the time spent waiting for them. */
	reads: number;
	/** Last background fill: how many notes it had to read and how long it took (-1 = never ran). */
	warmNotes: number;
	warmMs: number;
}

const BATCH = 40;

export class SearchIndex {
	private entries = new Map<string, Entry>();
	private inflight = new Map<string, Promise<void>>();
	private reads = 0;
	private warming = false;
	private warmAgain: IndexedNote[] | null = null;
	private warmNotes = 0;
	private warmMs = -1;

	constructor(private read: (id: string) => Promise<string>) {}

	/** The note's lowercase text, or undefined if it has not been read (or changed since). */
	text(note: IndexedNote): string | undefined {
		const e = this.entries.get(note.id);
		return e && e.mtime === note.mtime ? e.text : undefined;
	}

	has(note: IndexedNote): boolean {
		return this.entries.get(note.id)?.mtime === note.mtime;
	}

	missing(notes: IndexedNote[]): IndexedNote[] {
		return notes.filter((n) => !this.has(n));
	}

	/** Store text that was read anyway (a card preview), so it is not read a second time. */
	put(note: IndexedNote, markdown: string): void {
		this.entries.set(note.id, { mtime: note.mtime, text: searchTextOf(markdown, note.title) });
	}

	private ensure(note: IndexedNote): Promise<void> {
		if (this.has(note)) return Promise.resolve();
		const key = note.id + "\n" + note.mtime;
		let p = this.inflight.get(key);
		if (!p) {
			p = (async () => {
				let md = "";
				try {
					md = await this.read(note.id);
				} catch {
					md = "";
				}
				this.reads++;
				this.put(note, md);
			})().finally(() => this.inflight.delete(key));
			this.inflight.set(key, p);
		}
		return p;
	}

	/**
	 * Read the given notes now (a search is waiting). Returns false if `cancelled` became
	 * true on the way; what was read so far is kept.
	 */
	async fill(notes: IndexedNote[], cancelled?: () => boolean): Promise<boolean> {
		const todo = this.missing(notes);
		for (let i = 0; i < todo.length; i += BATCH) {
			await Promise.all(todo.slice(i, i + BATCH).map((n) => this.ensure(n)));
			if (cancelled?.()) return false;
		}
		return true;
	}

	/**
	 * Bring the index up to date with the note list in the background: small batches with
	 * a pause between them, so typing and scrolling stay smooth. Also forgets deleted notes.
	 */
	warm(notes: IndexedNote[]): void {
		if (this.warming) {
			this.warmAgain = notes;
			return;
		}
		this.warming = true;
		void (async () => {
			try {
				const ids = new Set(notes.map((n) => n.id));
				for (const id of this.entries.keys()) if (!ids.has(id)) this.entries.delete(id);
				const todo = this.missing(notes);
				const t0 = performance.now();
				for (let i = 0; i < todo.length; i += BATCH) {
					await Promise.all(todo.slice(i, i + BATCH).map((n) => this.ensure(n)));
					await new Promise((r) => window.setTimeout(r, 8));
				}
				if (todo.length) {
					this.warmNotes = todo.length;
					this.warmMs = performance.now() - t0;
				}
			} finally {
				this.warming = false;
				const next = this.warmAgain;
				this.warmAgain = null;
				if (next) this.warm(next);
			}
		})();
	}

	stats(): IndexStats {
		let chars = 0;
		for (const e of this.entries.values()) chars += e.text.length;
		return { notes: this.entries.size, chars, reads: this.reads, warmNotes: this.warmNotes, warmMs: this.warmMs };
	}
}

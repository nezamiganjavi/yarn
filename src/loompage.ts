// The page a Loom is written on: one CodeMirror editor over the whole note, dressed as sheets of paper. What it holds
// is the note's own text; the marks and signs in it are only hidden, and every change made here is a change of that
// text that can be undone.
import { Annotation, ChangeSpec, EditorSelection, EditorState, Extension, Prec, RangeSetBuilder, StateEffect, StateField, Text, Transaction, TransactionSpec, findClusterBreak } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, PluginValue, ViewPlugin, ViewUpdate, WidgetType, keymap } from "@codemirror/view";
import { standardKeymap, history, historyKeymap, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { B, COMMENT, I, Inline, Run, U, commentOf, escapeStart, plainText, readInline, shownAt, sourceAt, toMarkdown, toRuns } from "./loominline";
import { bitsOf, noteOf } from "./loomlinks";
import { levelAfter, nestOf, resize } from "./loomnest";
import { ASIDE, LineEdit, LoomScene, Move, Story, addNote, headingOf, isOrnament, joinNote, linesOf, markOf, moveNote, noteAt, readStory, setTitle, splitAt, toChanges } from "./loommodel";
import { Thread, numbersIn, paint, readComment, readThreads, renumber, stamp, takeMarks, threadLines } from "./loomcomments";
import { Box as Area, Laid, Smear, across, chance, hang, lay, paintOf, themeEdit, tooNear, touches, AGAIN } from "./loomthemes";
import { Para, Source, lineOf, readHtml, readPlain } from "./docx";

export type At = [number, number];
export interface Spot { x: number; y: number; w: number; h: number }
export interface PageHost {
	/** The writer changed the text. */
	edited(): void;
	/** Anything the bar and the timeline show may have changed. */
	moved(): void;
	menu(e: MouseEvent, at: At | null, where: "text" | "title"): void;
	icon(el: HTMLElement, name: string): void;
	say(text: string, undo?: boolean): void;
	/** Lets the writer pick a note of the vault, and gives what to write in a link to it. */
	pickNote(): Promise<string | null>;
	/** Shows a note in a comment for as long as it isn't told to stop. */
	showNote(el: HTMLElement, link: string): () => void;
	openLink(link: string, e: MouseEvent): void;
	/** Which comments stand beside the page. */
	comments(): CommentsShown;
	/** The cards of the scene stand left of the page, so it doesn't step aside there. */
	readonly mini: boolean;
	surgery(scene: number): void;
	/** Paint to lie beside the paper, and down to where the picture at the top reaches. */
	readonly smears: Smear[];
	readonly pictureEnd: number;
	/** And how far it does right beside the paper. */
	readonly pictureTo: number;
}
export type CommentsShown = "open" | "all" | "off";

/** The icon of Surgery, as Obsidian knows it. */
export const SCALPEL = "loom-scalpel";
export const SCALPEL_SVG = `<g transform="scale(4.16667)" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12.23 14.86C15.35 12.32 19.09 10.41 21.78 7.72A2.7 2.7 0 0 0 17.96 3.9C15.27 6.59 12.66 9.63 9.83 12.46"/><path d="M9.83 12.46L2.48 19.81C6.22 21.72 9.83 20.1 13.22 15.85Z"/></g>`;

/** Came from the file, not from the writer: a sync, or another window. */
const outside = Annotation.define<boolean>();
/** A change of whole lines, already right as it is. */
const whole = Annotation.define<boolean>();
const setPending = StateEffect.define<number | null>();
const setName = StateEffect.define<string>();
const setQuery = StateEffect.define<string>();
/** Show one scene alone: the place where it begins, or -1 for the whole story. */
const setAlone = StateEffect.define<number>();
/** The scene that is shown goes with the cursor. */
const follow = Annotation.define<boolean>();
/** What is said in the comments that come in with a change. */
const bringSaid = StateEffect.define<string[]>();

// --- a line and what is shown of it ---

interface Part { at: number; body: string; head: boolean }
/** The part of a line that is shown and written in: all of it, or a heading's name. */
function partOf(text: string): Part {
	const h = headingOf(text);
	if (!h) return { at: 0, body: text, head: false };
	const body = h.aside ? text.slice(h.at).replace(ASIDE, "") : text.slice(h.at);
	return { at: h.at, body, head: true };
}
const inlineOf = (p: Part): Inline => readInline(p.body);

function frontLines(doc: Text): number {
	let n = 0;
	if (/^---[ \t]*$/.test(doc.line(1).text)) for (let i = 2; i <= doc.lines; i++) if (/^---[ \t]*$/.test(doc.line(i).text)) { n = i; break; }
	while (n < doc.lines && readComment(doc.line(n + 1).text)) n++;
	return n;
}
const isMark = (doc: Text, n: number) => !!markOf(doc.line(n).text);

/** The nearest place that can be written in: not among the properties, not in a mark, and left of any hidden sign. */
function settle(doc: Text, pos: number, ahead: boolean, front = frontLines(doc)): number {
	let line = doc.lineAt(pos);
	if (line.number <= front) {
		if (front >= doc.lines) return doc.length;
		line = doc.line(front + 1);
		pos = line.from;
		ahead = true;
	}
	if (isMark(doc, line.number)) {
		let n = line.number;
		const step = (d: number) => {
			let k = n;
			while (k > front && k <= doc.lines && isMark(doc, k)) k += d;
			return k > front && k <= doc.lines ? k : 0;
		};
		n = (ahead ? step(1) || step(-1) : step(-1) || step(1)) || line.number;
		const was = line.number;
		line = doc.line(n);
		const p = partOf(line.text);
		pos = n > was ? line.from + p.at : line.from + p.at + p.body.length;
	}
	const p = partOf(line.text), { hidden } = inlineOf(p);
	let i = Math.max(0, Math.min(p.body.length, pos - line.from - p.at));
	while (i > 0 && hidden[i - 1]) i--;
	return line.from + p.at + i;
}
/** Past the hidden signs to the right, to the next letter that is shown. */
function skipRight(doc: Text, pos: number): number {
	const line = doc.lineAt(pos), p = partOf(line.text), { hidden } = inlineOf(p);
	let i = pos - line.from - p.at;
	if (i < 0) return line.from + p.at;
	while (i < p.body.length && hidden[i]) i++;
	return line.from + p.at + i;
}
function flagsAt(doc: Text, pos: number): number {
	const line = doc.lineAt(pos), p = partOf(line.text), { flags, hidden } = inlineOf(p);
	for (let i = pos - line.from - p.at - 1; i >= 0; i--) if (!hidden[i]) return flags[i] % COMMENT;
	return 0;
}
/** The comments of the letters on both sides of a place, 0 for none. */
function commentsAt(doc: Text, pos: number): [number, number] {
	const line = doc.lineAt(pos), p = partOf(line.text), { flags, hidden } = inlineOf(p), at = pos - line.from - p.at;
	let a = at - 1, b = Math.max(0, at);
	while (a >= 0 && hidden[a]) a--;
	while (b < p.body.length && hidden[b]) b++;
	return [a >= 0 ? commentOf(flags[a] ?? 0) : 0, b < p.body.length ? commentOf(flags[b]) : 0];
}

const join = (...parts: Run[][]): Run[] => {
	const out: Run[] = [];
	for (const r of parts.flat()) {
		const last = out[out.length - 1];
		if (!r.text) continue;
		if (last && last.f === r.f) last.text += r.text;
		else out.push({ ...r });
	}
	return out;
};
/** Whether every sign of a comment has its other half, and letters between them. */
const paired = (s: string) => !s.includes("%%") || !/%%\/?c\d+%%/.test(s.replace(/%%c(\d+)%%(?!%%\/c).+?%%\/c\1%%/g, ""));
const sameRuns = (a: Run[], b: Run[]) => a.length === b.length && a.every((r, i) => r.f === b[i].f && r.text === b[i].text);
const lengthOf = (r: Run[]) => r.reduce((n, x) => n + x.text.length, 0);

/**
 * Put text in place of a stretch of the story, keeping each letter's own formatting. The lines at its ends are written
 * anew only where cutting them would leave a sign without its other half, or make a paragraph into a heading.
 */
function replace(doc: Text, from: number, to: number, insert: string, how: { typed?: number | null; markdown?: boolean }): { changes: ChangeSpec; cursor: number } {
	// what is written in the middle of words with a comment belongs to them, and what is written after them doesn't
	const [before, after] = commentsAt(doc, from), inner = to > from ? commentsAt(doc, to)[0] : 0;
	const said = to > from ? (after === inner ? after : 0) : before === after ? before : 0;
	if (from === to && before && !said) {
		const past = /^%%\/c\d+%%/.exec(doc.sliceString(from, Math.min(doc.lineAt(from).to, from + 16)));
		if (past) from = to = from + past[0].length;
	}
	const a = doc.lineAt(from), b = doc.lineAt(to), pa = partOf(a.text), pb = partOf(b.text);
	const ia = Math.max(0, from - a.from - pa.at), ib = Math.max(0, Math.min(pb.body.length, to - b.from - pb.at));
	const head = toRuns(pa.body, 0, Math.min(ia, pa.body.length)), tail = toRuns(pb.body, ib);
	const signs = !how.markdown && !how.typed && /[*_~=\\<]/.test(insert);
	const f = said * COMMENT + (how.typed ?? (to > from ? flagsAt(doc, settle(doc, skipRight(doc, from) + 1, true)) : flagsAt(doc, from)));
	const runs = (l: string): Run[] => (how.markdown ? toRuns(l) : l ? [{ text: l, f }] : []);
	const lines = insert.split("\n");
	const pre = a.text.slice(0, pa.at), post = a.text.slice(pa.at + pa.body.length);
	// a heading taken into the paragraph above it leaves nothing of its mark behind
	const rest = a.number !== b.number && (post || pb.at + pb.body.length < b.length);
	const rawFrom = Math.max(from, a.from + pa.at), rawTo = b.from + pb.at + ib;

	const write = (r: Run[], raw: string, starts: boolean, was: boolean): string => {
		// (a comment whose words are all gone leaves nothing behind)
		let s = signs || (sameRuns(toRuns(raw), r) && paired(raw)) ? raw : toMarkdown(r, false);
		// a "#" that has come to stand first in a paragraph is still only a letter in it
		if (starts && !was && !insert.includes("#") && !insert.includes("%") && (headingOf(s) || markOf(s))) s = escapeStart(s.replace(/^%%/, "\\%%"));
		return s;
	};
	const rawHead = a.text.slice(pa.at, rawFrom - a.from), rawTail = pb.body.slice(ib);
	if (lines.length === 1) {
		const r = join(head, runs(insert), tail), raw = rawHead + insert + rawTail;
		const line = write(r, raw, !pa.head, pa.head);
		if (line === raw && rawTo === to && rawFrom === from && !rest) return { changes: { from, to, insert }, cursor: from + insert.length };
		const shown = lengthOf(head) + (signs ? plainText(insert).length : lengthOf(runs(insert)));
		return { changes: { from: a.from, to: b.to, insert: pre + line + post }, cursor: a.from + pre.length + (line === raw ? rawHead.length + insert.length : sourceAt(line, shown)) };
	}
	const last = lines[lines.length - 1];
	const first = pre + write(join(head, runs(lines[0])), rawHead + lines[0], !pa.head, pa.head) + post;
	const end = write(join(runs(last), tail), last + rawTail, true, false);
	const text = [first, ...lines.slice(1, -1), end].join("\n");
	return { changes: { from: a.from, to: b.to, insert: text }, cursor: a.from + text.length - end.length + (end === last + rawTail ? last.length : sourceAt(end, lengthOf(runs(last)))) };
}

const sceneAt = (story: Story, line: number): number => {
	const i = story.scenes.findIndex((s) => line < s.to);
	return i < 0 ? story.scenes.length - 1 : i;
};
/** Where the scene that is shown alone begins, after a change. It goes along with what is undone, pasted or synced elsewhere, so that nothing changes unseen. */
function aloneAfter(tr: Transaction, story: Story): number {
	const was = tr.startState.field(aloneField, false) ?? -1, doc = tr.newDoc;
	for (const e of tr.effects) if (e.is(setAlone)) return e.value;
	if (was < 0 || !tr.docChanged) return was;
	const line = (pos: number) => doc.lineAt(Math.min(pos, doc.length)).number - 1;
	let i = sceneAt(story, line(tr.changes.mapPos(was, 1)));
	if (tr.isUserEvent("undo") || tr.isUserEvent("redo")) {
		let there = -1, here = false;
		tr.changes.iterChanges((_a, _b, c, d) => {
			if (line(d) < story.front) return;
			const x = sceneAt(story, line(c)), y = sceneAt(story, line(d));
			if (x <= i && y >= i) here = true;
			if (there < 0) there = x;
		});
		if (!here && there >= 0) i = there;
	} else if (tr.annotation(outside) || tr.annotation(follow) || tr.isUserEvent("input.paste")) i = sceneAt(story, line(tr.newSelection.main.head));
	return i < 0 ? -1 : doc.line(story.scenes[i].from + 1).from;
}
const aloneField: StateField<number> = StateField.define<number>({
	create: () => -1,
	update: (v, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setAlone)) ? aloneAfter(tr, tr.state.field(storyField)) : v),
});
/** The scene shown alone, or -1. */
function aloneIn(state: EditorState): number {
	const pos = state.field(aloneField, false) ?? -1;
	return pos < 0 ? -1 : sceneAt(state.field(storyField), state.doc.lineAt(pos).number - 1);
}
/** A place inside the scene that is shown alone: this one, or the nearest. */
function within(doc: Text, story: Story, alone: number, pos: number, ahead: boolean): number {
	const s = alone < 0 ? null : story.scenes[sceneAt(story, doc.lineAt(Math.min(alone, doc.length)).number - 1)];
	if (!s) return settle(doc, pos, ahead, story.front);
	const from = doc.line(s.from + 1).from, to = doc.line(s.to).to;
	return Math.max(from, Math.min(to, settle(doc, Math.max(from, Math.min(to, pos)), pos <= from || (pos < to && ahead), story.front)));
}

/** Sees every change the writer makes before it happens, and every place the cursor goes. */
const keeper = EditorState.transactionFilter.of((tr) => {
	if (tr.annotation(outside)) return tr;
	const doc = tr.startState.doc, event = tr.annotation(Transaction.userEvent);
	const composing = tr.isUserEvent("input.type.compose");
	if (tr.docChanged && !tr.annotation(whole) && !composing && (tr.isUserEvent("input") || tr.isUserEvent("delete"))) {
		let n = 0, from = 0, to = 0, insert = "";
		tr.changes.iterChanges((a, b, _c, _d, text) => {
			n++;
			from = a;
			to = b;
			insert = text.toString();
		});
		if (n === 1) {
			const front = frontLines(doc), start = front >= doc.lines ? doc.length : front ? doc.line(front + 1).from : 0;
			if (front >= doc.lines && insert) return [{ changes: { from: doc.length, insert: "\n" + insert }, selection: { anchor: doc.length + 1 + insert.length }, userEvent: event, annotations: whole.of(true) }];
			from = Math.max(from, start);
			to = Math.max(to, from);
			// taking away up to where a note begins leaves that note where it is
			let b = doc.lineAt(to);
			if (to > from && b.from > from && to <= b.from + partOf(b.text).at && b.number > 1 && (partOf(b.text).head || isMark(doc, b.number - 1))) {
				let k = b.number - 1;
				while (k > front + 1 && isMark(doc, k)) k--;
				b = doc.line(k);
				to = Math.max(from, b.to);
				if (to === from && !insert) return [];
			}
			const said = tr.effects.flatMap((e) => (e.is(bringSaid) ? e.value : [])).map((l) => l + "\n").join("");
			const got = replace(doc, from, to, insert, { typed: tr.isUserEvent("input.type") ? tr.startState.field(pending) : null, markdown: tr.isUserEvent("input.paste") });
			const effects = [...tr.effects];
			if (tr.isUserEvent("input.type") && insert && !insert.trim()) {
				// a space at the edge of a formatted passage can't be written as part of it, but what follows is meant to be
				const f = tr.startState.field(pending) ?? flagsAt(doc, from), after = tr.startState.changes(got.changes).apply(doc);
				if (flagsAt(after, got.cursor) !== f) effects.push(setPending.of(f));
			}
			if (tr.isUserEvent("input.type") && /^[*_~=>]$/.test(insert)) {
				// a sign that closes a format has been typed: what follows is outside it
				const after = tr.startState.changes(got.changes).apply(doc), line = after.lineAt(got.cursor), p = partOf(line.text), at = got.cursor - line.from - p.at;
				if (at > 0 && inlineOf(p).hidden[at - 1]) effects.push(setPending.of(toRuns(p.body.slice(0, at) + " x").pop()!.f % COMMENT));
			}
			return [{ changes: said ? [{ from: start, insert: said }, got.changes] : got.changes, selection: { anchor: got.cursor + said.length }, effects, userEvent: event, scrollIntoView: tr.scrollIntoView, annotations: whole.of(true) }];
		}
	}
	if (composing || (!tr.selection && !tr.docChanged)) return tr;
	const now = tr.newDoc, sel = tr.newSelection.main, was = tr.changes.mapPos(tr.startState.selection.main.head, 1);
	const ahead = sel.head >= was;
	const lone = (tr.startState.field(aloneField, false) ?? -1) >= 0 || tr.effects.some((e) => e.is(setAlone));
	const story = !tr.docChanged ? tr.startState.field(storyField) : lone ? readStory(now) : null, front = story?.front ?? frontLines(now), alone = lone && story ? aloneAfter(tr, story) : -1;
	const place = (pos: number, on: boolean) => (alone >= 0 && story ? within(now, story, alone, pos, on) : settle(now, pos, on, front));
	const head = place(sel.head, ahead), anchor = sel.empty ? head : place(sel.anchor, sel.anchor < sel.head);
	return head === sel.head && anchor === sel.anchor ? tr : [tr, { selection: EditorSelection.single(anchor, head), sequential: true }];
});

/** Formatting asked for with nothing selected: it waits for the next letter. */
const pending = StateField.define<number | null>({
	create: () => null,
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setPending)) return e.value;
		return tr.selection || tr.docChanged ? null : v;
	},
});

export const storyField = StateField.define<Story>({
	create: (s) => readStory(s.doc),
	update: (v, tr) => (tr.docChanged ? readStory(tr.newDoc) : v),
});
/** What the comments say, by their numbers. */
export const saidField = StateField.define<Map<number, Thread>>({
	create: (s) => saidIn(s.doc),
	update: (v, tr) => (tr.docChanged && (v.size || saidLines(tr.newDoc).length) ? saidIn(tr.newDoc) : v),
});
function saidLines(doc: Text): string[] {
	const out: string[] = [];
	for (let n = frontLines(doc); n > 0 && readComment(doc.line(n).text); n--) out.unshift(doc.line(n).text);
	return out;
}
const saidIn = (doc: Text) => readThreads(saidLines(doc));
const setLit = StateEffect.define<number>();
/** The comment pointed at in the margin. */
const litField = StateField.define<number>({
	create: () => 0,
	update: (v, tr) => tr.effects.reduce((n, e) => (e.is(setLit) ? e.value : n), v),
});
/** The words a comment is being written on, before there is one. */
const setDraft = StateEffect.define<{ from: number; to: number } | null>();
const draftField = StateField.define<{ from: number; to: number } | null>({
	create: () => null,
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setDraft)) return e.value;
		if (!v || !tr.docChanged) return v;
		const from = tr.changes.mapPos(v.from, 1), to = tr.changes.mapPos(v.to, -1);
		return from < to ? { from, to } : null;
	},
	provide: (f) => EditorView.decorations.from(f, (v) => (v ? Decoration.set(Decoration.mark({ class: "lm-c is-lit" }).range(v.from, v.to)) : Decoration.none)),
});
/** The comment the cursor is in, or the one pointed at. */
function litIn(state: EditorState): number {
	const lit = state.field(litField), sel = state.selection.main;
	if (lit || !sel.empty) return lit;
	const [a, b] = commentsAt(state.doc, sel.head);
	return a || b;
}

const nameField = StateField.define<string>({
	create: () => "",
	update: (v, tr) => tr.effects.reduce((n, e) => (e.is(setName) ? e.value : n), v),
});

// --- how lines look ---

/** Stands where a mark is: the room between two notes. */
class Seam extends WidgetType {
	constructor(readonly first: boolean, readonly titled: boolean, readonly hollow: boolean, readonly last: boolean) {
		super();
	}
	eq(o: Seam): boolean {
		return o.first === this.first && o.titled === this.titled && o.hollow === this.hollow && o.last === this.last;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("div");
		el.className = `lm-seam${this.first ? " is-first" : ""}${this.titled ? " is-titled" : ""}${this.hollow ? " is-hollow" : ""}${this.last ? " is-last" : ""}`;
		if (this.hollow) el.createSpan({ text: "Write here" });
		return el;
	}
	get estimatedHeight(): number {
		return (this.first ? 0 : 31) + (this.hollow ? 31 : 0);
	}
	ignoreEvent(e: Event): boolean {
		return !(this.hollow && e.type === "mousedown");
	}
}
/** The story's name over the page, when the note has no "# Title" of its own. */
class Name extends WidgetType {
	constructor(readonly name: string) {
		super();
	}
	eq(o: Name): boolean {
		return o.name === this.name;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("div");
		el.className = "lm-h1 is-name";
		el.textContent = this.name;
		return el;
	}
	get estimatedHeight(): number {
		return 152;
	}
}
const lineClass: Record<string, Decoration> = {};
const lineDeco = (c: string) => (lineClass[c] ??= Decoration.line({ class: c }));
const gone = Decoration.replace({ block: true });

function dress(state: EditorState): DecorationSet {
	const { doc } = state, story = state.field(storyField), b = new RangeSetBuilder<Decoration>(), lone = aloneIn(state);
	const start = story.front < doc.lines ? doc.line(story.front + 1).from : doc.length, one = story.scenes[lone], nest = nestOf(story);
	// where sections stand in each other, the size of a name tells how deep
	const rank = (s: LoomScene, si: number) => (nest.nested && !s.aside ? ["lm-part", "", "lm-sub"][nest.depth[si]] ?? "lm-sub is-deep" : s.level === 1 ? "lm-part" : "");
	if (one) one.from && b.add(0, doc.line(one.from).to, gone);
	else if (story.front) b.add(0, doc.line(story.front).to, gone);
	if (!one && story.title < 0) b.add(start, start, Decoration.widget({ widget: new Name(state.field(nameField)), block: true, side: -1 }));
	else if (!one) {
		const t = doc.line(story.title + 1);
		b.add(t.from, t.from, lineDeco("lm-h1"));
	}
	story.scenes.forEach((s, si) => {
		if (one && s !== one) return;
		if (s.head >= 0) {
			const at = doc.line(s.head + 1).from;
			b.add(at, at, lineDeco(`lm-h2${si && !one ? " lm-gap" : ""}${rank(s, si) && " " + rank(s, si)}${s.aside ? " lm-aside" : ""}${s.to === s.head + 1 ? " lm-last" : ""}`));
		}
		let fresh = true, ni = 0;
		for (let i = s.head >= 0 ? s.head + 1 : s.from; i < s.to; i++) {
			const line = doc.line(i + 1), last = i === s.to - 1;
			while (ni < s.notes.length && s.notes[ni].mark < i && s.notes[ni].from <= i) ni++;
			const n = s.notes[ni];
			if (n && n.mark === i) {
				b.add(line.from, line.to, Decoration.replace({ widget: new Seam(!ni, !!(n.title || n.color), n.from === n.to, last), block: true }));
				continue;
			}
			const orn = line.length < 24 && isOrnament(plainText(line.text));
			const c = (orn ? "lm-orn " : fresh ? "lm-first " : "") + (last ? "lm-last " : "") + (s.aside ? "lm-out" : "");
			if (c) b.add(line.from, line.from, lineDeco(c.trim()));
			if (line.length) fresh = orn;
		}
	});
	if (one && one.to < doc.lines) b.add(doc.line(one.to + 1).from, doc.length, gone);
	return b.finish();
}
const dressField = StateField.define<DecorationSet>({
	create: dress,
	update: (v, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setName) || e.is(setAlone)) ? dress(tr.state) : v),
	provide: (f) => EditorView.decorations.from(f),
});

const hide = Decoration.replace({});
const marks: Record<number, Decoration> = {};
const markDeco = (f: number) => (marks[f] ??= Decoration.mark({ class: ["lm-b", "lm-i", "lm-s", "lm-u", "lm-hl"].filter((_, i) => f & (1 << i)).join(" ") }));
const saidDeco = [false, true].map((done) => [false, true].map((lit) => Decoration.mark({ class: `lm-c${done ? " is-done" : ""}${lit ? " is-lit" : ""}` })));
/** Letters as they are formatted, without the signs that say so. */
const letters = ViewPlugin.fromClass(
	class implements PluginValue {
		decorations: DecorationSet;
		private lit: number;
		constructor(view: EditorView) {
			this.lit = litIn(view.state);
			this.decorations = this.build(view);
		}
		update(u: ViewUpdate): void {
			const lit = litIn(u.state);
			if (!u.docChanged && !u.viewportChanged && lit === this.lit) return;
			this.lit = lit;
			this.decorations = this.build(u.view);
		}
		build(view: EditorView): DecorationSet {
			const b = new RangeSetBuilder<Decoration>(), { doc } = view.state, said = view.state.field(saidField);
			for (const { from, to } of view.visibleRanges) {
				for (let pos = from; pos <= to; ) {
					const line = doc.lineAt(pos);
					pos = line.to + 1;
					const p = partOf(line.text);
					if (p.at) b.add(line.from, line.from + p.at, hide);
					const { flags, hidden, plain } = inlineOf(p);
					if (!plain) {
						const at = line.from + p.at;
						for (let i = 0; i < p.body.length; ) {
							let j = i + 1;
							while (j < p.body.length && hidden[j] === hidden[i] && (hidden[i] || flags[j] === flags[i])) j++;
							if (hidden[i]) b.add(at + i, at + j, hide);
							else if (flags[i]) {
								const t = said.get(commentOf(flags[i]));
								if (t) b.add(at + i, at + j, saidDeco[+t.done][+(t.id === this.lit)]);
								if (flags[i] % COMMENT) b.add(at + i, at + j, markDeco(flags[i] % COMMENT));
							}
							i = j;
						}
					}
					if (p.at + p.body.length < line.length) b.add(line.from + p.at + p.body.length, line.to, hide);
				}
			}
			return b.finish();
		}
	},
	{ decorations: (v) => v.decorations },
);

// --- finding words ---

interface Found { query: string; hits: { from: number; to: number }[]; deco: DecorationSet }
const fold = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
function search(state: EditorState, query: string): Found {
	const { doc } = state, hits: Found["hits"] = [], q = fold(query), b = new RangeSetBuilder<Decoration>(), one = state.field(storyField).scenes[aloneIn(state)];
	if (q) {
		for (let n = (one ? one.from : frontLines(doc)) + 1; n <= (one ? one.to : doc.lines); n++) {
			const line = doc.line(n);
			if (markOf(line.text)) continue;
			const p = partOf(line.text), shown = plainText(p.body), hay = fold(shown);
			if (hay.length !== shown.length) continue; // a letter that has no lower case of its own length
			for (let i = hay.indexOf(q); i >= 0; i = hay.indexOf(q, i + q.length)) {
				const from = skipRight(doc, line.from + p.at + sourceAt(p.body, i)), to = line.from + p.at + sourceAt(p.body, i + q.length);
				hits.push({ from, to });
				b.add(from, to, Decoration.mark({ class: "lm-hit" }));
			}
		}
	}
	return { query, hits, deco: b.finish() };
}
const foundField = StateField.define<Found>({
	create: () => ({ query: "", hits: [], deco: Decoration.none }),
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setQuery)) return search(tr.state, e.value);
		return v.query && (tr.docChanged || tr.effects.some((e) => e.is(setAlone))) ? search(tr.state, v.query) : v;
	},
	provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

// --- keys ---

const nextText = (doc: Text, n: number, d: number, front: number): number => {
	for (n += d; n > front && n <= doc.lines; n += d) if (!isMark(doc, n)) return n;
	return 0;
};
function step(view: EditorView, right: boolean, extend: boolean, group: boolean): boolean {
	const { doc, selection } = view.state, sel = selection.main;
	const forward = right === (view.textDirectionAt(sel.head) === 0);
	let to: number;
	if (!sel.empty && !extend && !group) to = forward ? sel.to : sel.from;
	else {
		const line = doc.lineAt(sel.head), p = partOf(line.text), a = line.from + p.at, b = a + p.body.length;
		const from = forward ? skipRight(doc, sel.head) : sel.head;
		if (forward ? from >= b : from <= a) {
			const n = nextText(doc, line.number, forward ? 1 : -1, frontLines(doc));
			if (!n) to = sel.head;
			else {
				const l = doc.line(n), q = partOf(l.text);
				to = l.from + q.at + (forward ? 0 : q.body.length);
			}
		} else to = Math.max(a, Math.min(b, group ? view.moveByGroup(EditorSelection.cursor(from), right).head : line.from + findClusterBreak(line.text, from - line.from, forward)));
	}
	view.dispatch({ selection: extend ? EditorSelection.single(sel.anchor, to) : EditorSelection.single(to), scrollIntoView: true, userEvent: "select" });
	return true;
}

function remove(view: EditorView, forward: boolean, group: boolean): boolean {
	const { state } = view, { doc } = state, sel = state.selection.main;
	if (state.readOnly) return true;
	if (!sel.empty) {
		view.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: "delete.selection", scrollIntoView: true });
		return true;
	}
	const line = doc.lineAt(sel.head), p = partOf(line.text), a = line.from + p.at, b = a + p.body.length;
	const from = forward ? skipRight(doc, sel.head) : sel.head;
	if (forward ? from < b : from > a) {
		const to = Math.max(a, Math.min(b, group ? view.moveByGroup(EditorSelection.cursor(from), forward === (view.textDirectionAt(from) === 0)).head : line.from + findClusterBreak(line.text, from - line.from, forward)));
		view.dispatch({ changes: { from: Math.min(from, to), to: Math.max(from, to) }, userEvent: forward ? "delete.forward" : "delete.backward", scrollIntoView: true });
		return true;
	}
	// at the edge of a paragraph
	const story = state.field(storyField), n = line.number, at = noteAt(story, n - 1);
	const cut = (x: number, y: number) => (view.dispatch({ changes: { from: x, to: y }, userEvent: forward ? "delete.forward" : "delete.backward", scrollIntoView: true }), true);
	const cutLine = () => (view.dispatch({ changes: toChanges(doc, [{ at: n - 1, del: 1, ins: [] }]), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "delete", scrollIntoView: true }), true);
	if (forward) {
		if (n === doc.lines) return true;
		if (isMark(doc, n + 1)) {
			const next = noteAt(story, n);
			if (next && next[1] > 0) apply(view, joinNote(story, linesOf(doc), next), { was: sel.head });
			return true;
		}
		if (p.head || headingOf(doc.line(n + 1).text)) return true;
		return cut(line.to, line.to + 1);
	}
	if (n - 1 <= story.front) return true;
	if (p.head) return p.body.trim() || n - 1 === story.title || aloneIn(state) >= 0 ? true : cutLine(); // a scene with a name isn't undone by one key
	const note = at && at[1] >= 0 ? story.scenes[at[0]].notes[at[1]] : null;
	const above = doc.line(n - 1);
	if (isMark(doc, n - 1) || headingOf(above.text)) {
		if (at && at[1] > 0) {
			const back = nextText(doc, n, -1, story.front), end = back ? doc.line(back).to : 0;
			apply(view, joinNote(story, linesOf(doc), at), !line.length && back ? { was: end } : undefined);
		} else if (!line.length && note && note.to - note.from > 1) cutLine();
		return true;
	}
	return cut(above.to, line.from);
}

function enter(view: EditorView): boolean {
	const { state } = view, { doc } = state, sel = state.selection.main;
	const line = doc.lineAt(sel.head), p = partOf(line.text);
	if (!p.head || !sel.empty) {
		const f = state.field(pending) ?? flagsAt(doc, sel.from), end = sel.to >= doc.lineAt(sel.to).to;
		view.dispatch({ changes: { from: sel.from, to: sel.to, insert: "\n" }, userEvent: "input", scrollIntoView: true, effects: f && end ? setPending.of(f) : [] });
		return true;
	}
	// from a heading into the writing under it
	const cut = sel.head - line.from - p.at;
	if (cut <= 0 && p.body) return true;
	const story = state.field(storyField), tail = toRuns(p.body, cut), n = line.number;
	const s = story.scenes.find((x) => x.head === n - 1), first = s?.notes[0];
	const into = s ? (first ? first.from : s.to) : n;
	const there = first && first.to > first.from ? doc.line(first.from + 1) : !s && n < doc.lines ? doc.line(n + 1) : null;
	if (!lengthOf(tail) && there && !there.length) {
		view.dispatch({ selection: { anchor: there.from }, scrollIntoView: true });
		return true;
	}
	const text = toMarkdown(tail), name = toMarkdown(toRuns(p.body, 0, cut), false);
	const edits: LineEdit[] = [{ at: into, del: 0, ins: [text] }];
	if (lengthOf(tail)) edits.push({ at: n - 1, del: 1, ins: [line.text.slice(0, p.at) + name + line.text.slice(p.at + p.body.length)] });
	const changes = state.changes(toChanges(doc, edits)), after = changes.apply(doc);
	view.dispatch({ changes, selection: { anchor: after.line(into + 1).from }, annotations: whole.of(true), userEvent: "input", scrollIntoView: true });
	return true;
}

function toggle(view: EditorView, bit: number): boolean {
	const { state } = view, { doc } = state, sel = state.selection.main;
	if (sel.empty) {
		const f = state.field(pending) ?? flagsAt(doc, sel.head);
		view.dispatch({ effects: setPending.of(f ^ bit) });
		return true;
	}
	const spans: { line: { from: number; text: string }; p: Part; a: number; b: number }[] = [];
	let all = true;
	for (let n = doc.lineAt(sel.from).number; n <= doc.lineAt(sel.to).number; n++) {
		const line = doc.line(n), p = partOf(line.text);
		if (markOf(line.text) || p.head) continue;
		const a = shownAt(p.body, Math.max(0, sel.from - line.from)), b = shownAt(p.body, Math.min(p.body.length, sel.to - line.from));
		if (a >= b) continue;
		spans.push({ line, p, a, b });
		let i = 0;
		for (const r of toRuns(p.body)) for (const c of r.text) {
			if (i >= a && i < b && !/\s/.test(c) && !(r.f & bit)) all = false;
			i += c.length;
		}
	}
	if (!spans.length) return true;
	const changes = spans.map(({ line, p, a, b }) => {
		const out: Run[] = [];
		let i = 0;
		for (const r of toRuns(p.body)) {
			const cut = (x: number, y: number, f: number) => x < y && out.push({ text: r.text.slice(x - i, y - i), f });
			const end = i + r.text.length;
			cut(i, Math.min(end, a), r.f);
			cut(Math.max(i, a), Math.min(end, b), all ? r.f & ~bit : r.f | bit);
			cut(Math.max(i, b), end, r.f);
			i = end;
		}
		return { from: line.from, to: line.from + line.text.length, insert: toMarkdown(join(out)) };
	});
	const set = state.changes(changes), after = set.apply(doc);
	const place = (pos: number, right: boolean) => {
		const line = doc.lineAt(pos), p = partOf(line.text);
		if (p.head || markOf(line.text)) return set.mapPos(pos, right ? 1 : -1);
		const now = after.line(line.number), at = now.from + sourceAt(now.text, shownAt(p.body, pos - line.from));
		return right ? skipRight(after, at) : at;
	};
	const x = place(sel.from, true), y = place(sel.to, false);
	view.dispatch({ changes: set, selection: sel.anchor < sel.head ? EditorSelection.single(x, y) : EditorSelection.single(y, x), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "input.format" });
	return true;
}

/** Do a change of whole lines, as one step of undo. The cursor goes to the line of the move, or to a place given in the new text, or stays at one of the old. */
export function apply(view: EditorView, move: Move | null, cursor?: number | { was: number }, focus = true): boolean {
	if (!move || !move.edits.length) return false;
	const { doc } = view.state, changes = view.state.changes(toChanges(doc, move.edits));
	const after = changes.apply(doc), line = after.line(Math.min(after.lines, Math.max(1, move.line + 1)));
	const anchor = cursor === undefined ? line.from + partOf(line.text).at : Math.min(after.length, typeof cursor === "number" ? cursor : changes.mapPos(cursor.was, 1));
	view.dispatch({ changes, selection: { anchor: settle(after, anchor, true) }, annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom", effects: focus ? EditorView.scrollIntoView(anchor, { y: "nearest", yMargin: 60 }) : [] });
	return true;
}

export function split(view: EditorView): boolean {
	const { state } = view, got = splitAt(state.field(storyField), state.doc, state.selection.main.head, halves);
	if (!got) return true;
	view.dispatch({ changes: got.changes, selection: { anchor: got.pos }, annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom.split", scrollIntoView: true });
	return true;
}
const halves = (line: string, at: number): [string, string] => {
	const raw: [string, string] = [line.slice(0, at), line.slice(at)];
	const a = toRuns(line, 0, at), b = toRuns(line, at);
	const second = sameRuns(toRuns(raw[1]), b) ? raw[1] : toMarkdown(b, false);
	return [sameRuns(toRuns(raw[0]), a) ? raw[0] : toMarkdown(a, false), headingOf(second) || markOf(second) ? escapeStart(second.replace(/^%%/, "\\%%")) : second];
};

/** Make the heading with the cursor, or that of a scene, smaller (1) or bigger (-1). Only its signs change. Answers why not, if it can't be. */
export function size(view: EditorView, by: 1 | -1, scene = -1): string {
	const { doc, selection } = view.state, story = view.state.field(storyField), head = doc.lineAt(selection.main.head).number - 1;
	const { set, why } = resize(story, scene >= 0 ? scene : story.scenes.findIndex((s) => s.head === head), by);
	if (!set.length) return why;
	const changes = set.flatMap(({ scene: i, by: d }) => {
		const line = doc.line(story.scenes[i].head + 1);
		if (d > 0) return [{ from: line.from, insert: "#".repeat(d) }];
		// ("#" alone is not a heading yet)
		return [{ from: line.from, to: line.from - d }, ...(/^#+$/.test(line.text) ? [{ from: line.to, insert: " " }] : [])];
	});
	view.dispatch({ changes, annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom" });
	return "";
}

/** Make the line with the cursor a heading: what is under it is a scene of its own from there on. Answers why not, if it can't be. */
export function headLine(view: EditorView): string {
	const { state } = view, { doc } = state, sel = state.selection.main, line = doc.lineAt(sel.head), story = state.field(storyField);
	const at = noteAt(story, line.number - 1), n = at && at[1] >= 0 ? story.scenes[at[0]].notes[at[1]] : null;
	if (!at || !n || headingOf(line.text) || markOf(line.text) || isOrnament(plainText(line.text))) return "";
	if (story.scenes[at[0]].aside) return "What is set aside has no headings.";
	if (plainText(line.text).length > 120 || doc.lineAt(sel.anchor).number !== line.number) return "Only a short line can become a heading.";
	// (a line that is bold all through was a heading already, in its way)
	const runs = toRuns(line.text), bold = runs.every((r) => r.f & B || !r.text.trim());
	const name = bold ? toMarkdown(runs.map((r) => ({ ...r, f: r.f & ~B })), false) : line.text, signs = "#".repeat(levelAfter(story, at[0]) ?? 2) + " ";
	// the first line of a note takes the place of its mark, unless the mark has something to say
	const first = n.mark >= 0 && n.from === line.number - 1, mark = first && (n.title || n.color) ? [doc.line(n.mark + 1).text] : [];
	const edit: LineEdit = first ? { at: n.mark, del: line.number - n.mark, ins: [signs + name, ...mark] } : { at: line.number - 1, del: 1, ins: [signs + name] };
	const changes = state.changes(toChanges(doc, [edit])), now = changes.apply(doc).line(edit.at + 1);
	const anchor = Math.min(now.to, now.from + signs.length + sourceAt(name, shownAt(line.text, sel.head - line.from)));
	view.dispatch({ changes, selection: { anchor }, annotations: [whole.of(true), follow.of(true), isolateHistory.of("full")], userEvent: "loom", scrollIntoView: true });
	return "";
}

/** One place up or down: past a note, or over the edge of a scene. */
export function nudge(view: EditorView, d: number): boolean {
	const { state } = view, { doc } = state, story = state.field(storyField), pos = state.selection.main.head;
	const at = noteAt(story, doc.lineAt(pos).number - 1);
	if (!at || at[1] < 0) return true;
	const [s, n] = at, note = story.scenes[s].notes[n], into = pos - doc.line(note.from + 1).from;
	let to: At;
	if (d < 0) to = n > 0 ? [s, n - 1] : [s - 1, story.scenes[s - 1]?.notes.length ?? 0];
	else to = n < story.scenes[s].notes.length - 1 ? [s, n + 2] : [s + 1, 0];
	if (!story.scenes[to[0]] || (to[0] !== s && aloneIn(state) >= 0)) return true;
	const move = moveNote(story, linesOf(doc), at, to);
	if (!move) return true;
	const after = state.changes(toChanges(doc, move.edits)).apply(doc);
	return apply(view, move, after.line(move.line + 1).from + into);
}

const keys = Prec.high(
	keymap.of([
		{ key: "ArrowLeft", run: (v) => step(v, false, false, false), shift: (v) => step(v, false, true, false) },
		{ key: "ArrowRight", run: (v) => step(v, true, false, false), shift: (v) => step(v, true, true, false) },
		{ key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: (v) => step(v, false, false, true), shift: (v) => step(v, false, true, true) },
		{ key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: (v) => step(v, true, false, true), shift: (v) => step(v, true, true, true) },
		{ key: "Backspace", run: (v) => remove(v, false, false), shift: (v) => remove(v, false, false) },
		{ key: "Delete", run: (v) => remove(v, true, false) },
		{ key: "Mod-Backspace", mac: "Alt-Backspace", run: (v) => remove(v, false, true) },
		{ key: "Mod-Delete", mac: "Alt-Delete", run: (v) => remove(v, true, true) },
		{ key: "Enter", run: enter, shift: enter },
		{ key: "Mod-Enter", run: split },
		{ key: "Alt-ArrowUp", run: (v) => nudge(v, -1) },
		{ key: "Alt-ArrowDown", run: (v) => nudge(v, 1) },
		{ key: "Mod-b", run: (v) => toggle(v, B) },
		{ key: "Mod-i", run: (v) => toggle(v, I) },
		{ key: "Mod-u", run: (v) => toggle(v, U) },
		{ key: "Mod-Alt-m", run: comment },
		{
			key: "Mod-a",
			run: (v) => {
				const { doc } = v.state;
				v.dispatch({ selection: EditorSelection.single(settle(doc, 0, true), settle(doc, doc.length, false)), userEvent: "select" });
				return true;
			},
		},
	]),
);

// --- copying and pasting ---

const OWN = "text/x-yarn-loom";
function copyOut(state: EditorState): { plain: string; html: string; own: string } {
	const { from, to } = state.selection.main, { doc } = state, plain: string[] = [], html: string[] = [], own: string[] = [];
	const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
		const line = doc.line(n), p = partOf(line.text);
		if (markOf(line.text)) {
			own.push(line.text);
			continue;
		}
		const a = Math.max(0, from - line.from - p.at), b = Math.max(a, Math.min(p.body.length, to - line.from - p.at)), runs = toRuns(p.body, a, b);
		const full = p.head && b - a === p.body.length;
		plain.push(runs.map((r) => r.text).join(""));
		own.push((full ? line.text.slice(0, p.at) : "") + (a === 0 && b === p.body.length ? p.body : toMarkdown(runs, false)));
		const tag = full ? "h" + Math.min(6, p.at - 1) : "p";
		// (the signs of comments mean something only here)
		html.push(`<${tag}>${runs.map((r) => ((s) => ((s = r.f & U ? `<u>${s}</u>` : s), (s = r.f & I ? `<i>${s}</i>` : s), r.f & B ? `<b>${s}</b>` : s))(esc(r.text))).join("")}</${tag}>`);
	}
	// what the comments in it say goes along, for another Loom
	const ids = new Set(own.flatMap(numbersIn)), threads = state.field(saidField);
	const said = [...ids].flatMap((id) => (threads.has(id) ? threadLines(threads.get(id)!) : []));
	return { plain: plain.join("\n"), html: html.join(""), own: [...said, ...own].join("\n") };
}
function pasteIn(view: EditorView, data: DataTransfer): boolean {
	const own = data.getData(OWN), html = data.getData("text/html"), text = data.getData("text/plain");
	let lines: string[], threads = new Map<number, Thread>();
	const { doc, selection } = view.state, { from, to } = selection.main;
	const take = (s: Source, line: (p: Para) => string) => {
		threads = new Map(s.comments.map((t) => [t.id, t]));
		return s.paras.map(line);
	}, plainLine = (p: Para) => (p.runs.length ? toMarkdown(p.runs) : "");
	if (own) {
		const all = own.split("\n");
		let n = 0;
		while (n < all.length && readComment(all[n])) n++;
		threads = readThreads(all.slice(0, n));
		lines = all.slice(n);
	} else if (html) lines = take(readHtml(html), lineOf);
	else lines = take(readPlain(text.replace(/\n$/, "")), plainLine);
	if (!own && html && !lines.some((l) => l.trim())) lines = take(readPlain(text), plainLine);
	if (!lines.some((l) => l)) return !!(own || html || text);
	const { lines: put, said } = bringIn(view.state, lines, threads, !!own, from, to);
	lines = put;
	const a = doc.lineAt(from), pa = partOf(a.text), own1 = (l: string) => !!(headingOf(l) || markOf(l));
	// a heading or a mark needs a line of its own
	if (pa.head && lines.length === 1 && own1(lines[0])) lines = [partOf(lines[0]).body];
	else {
		if (own1(lines[0]) && (pa.head || from > a.from)) lines.unshift("");
		if (own1(lines[lines.length - 1])) lines.push("");
	}
	view.dispatch({ changes: { from, to, insert: lines.join("\n") }, effects: said.length ? bringSaid.of(said) : [], userEvent: "input.paste", scrollIntoView: true });
	return true;
}
/** Numbers for the comments that come with some lines. Those cut from this Loom find their own again; a copy of words that are still there comes without. */
function bringIn(state: EditorState, lines: string[], threads: Map<number, Thread>, own: boolean, from: number, to: number): { lines: string[]; said: string[] } {
	const { doc } = state, here = state.field(saidField), to1 = new Map<number, number | undefined>(), said: string[] = [];
	let next = lastNumber(state);
	const rest = doc.sliceString(0, from) + "\n" + doc.sliceString(to);
	for (const id of new Set(lines.flatMap(numbersIn))) {
		const t = threads.get(id), mine = here.get(id);
		if (own && mine && (!t || mine.said[0].text === t.said[0].text)) to1.set(id, rest.includes(`%%c${id}%%`) ? undefined : id);
		else if (t) {
			to1.set(id, ++next);
			said.push(...threadLines({ ...t, id: next }));
		}
	}
	return { lines: lines.map((l) => (l.includes("%%") ? renumber(l, (id) => to1.get(id)) : l)), said };
}
const lastNumber = (state: EditorState): number => {
	let n = Math.max(0, ...state.field(saidField).keys());
	for (const it = state.doc.iterLines(); !it.next().done; ) if (it.value.includes("%%c")) for (const m of it.value.matchAll(/%%c(\d{1,7})%%/g)) n = Math.max(n, +m[1]);
	return n;
};

// --- comments ---

/** The words to comment on: what is selected, or the word at the cursor. */
function wordsAt(state: EditorState, at?: number): { from: number; to: number } | null {
	const { doc } = state, sel = state.selection.main;
	if (!sel.empty && (at === undefined || (at >= sel.from && at <= sel.to))) {
		let { from, to } = sel;
		while (from < to && /\s/.test(doc.sliceString(from, from + 1))) from++;
		while (to > from && /\s/.test(doc.sliceString(to - 1, to))) to--;
		return from < to && lettersIn(doc, from, to) ? { from, to } : null;
	}
	const pos = at ?? sel.head, line = doc.lineAt(pos), p = partOf(line.text);
	if (markOf(line.text)) return null;
	const shown = plainText(p.body), i = shownAt(p.body, Math.max(0, Math.min(p.body.length, pos - line.from - p.at)));
	const letter = /[\p{L}\p{M}\p{N}'’\-]/u;
	let a = i, b = i;
	while (a > 0 && letter.test(shown[a - 1])) a--;
	while (b < shown.length && letter.test(shown[b])) b++;
	if (a === b) return null;
	return { from: skipRight(doc, line.from + p.at + sourceAt(p.body, a)), to: line.from + p.at + sourceAt(p.body, b) };
}
function lettersIn(doc: Text, from: number, to: number): boolean {
	for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
		const line = doc.line(n), p = partOf(line.text);
		if (!markOf(line.text) && toRuns(p.body, Math.max(0, Math.min(p.body.length, from - line.from - p.at)), Math.max(0, Math.min(p.body.length, to - line.from - p.at))).some((r) => r.text.trim())) return true;
	}
	return false;
}
/** Where the cursor is after signs have come or gone around it: at the same letter. */
function sameLetter(state: EditorState, spec: ChangeSpec): { changes: ChangeSpec; selection: EditorSelection } {
	const { doc, selection } = state, changes = state.changes(spec), after = changes.apply(doc);
	const at = (pos: number) => {
		// (the story's own lines stay as they are, so they are counted from its end)
		const line = doc.lineAt(pos), p = partOf(line.text), now = after.line(Math.max(1, after.lines - doc.lines + line.number)), q = partOf(now.text);
		return now.from + q.at + sourceAt(q.body, shownAt(p.body, Math.max(0, Math.min(p.body.length, pos - line.from - p.at))));
	};
	return { changes, selection: EditorSelection.single(at(selection.main.anchor), at(selection.main.head)) };
}
/** Say something about these words. Words that have a comment already, and no others, get an answer to it. */
export function addComment(state: EditorState, from: number, to: number, text: string, when = stamp()): TransactionSpec & { id: number } {
	const { doc } = state, changes: { from: number; to: number; insert: string }[] = [], front = frontLines(doc), id = lastNumber(state) + 1;
	let there = 0;
	for (let n = Math.max(front + 1, doc.lineAt(from).number); n <= doc.lineAt(to).number; n++) {
		const line = doc.line(n), p = partOf(line.text);
		if (markOf(line.text)) continue;
		const clip = (x: number) => shownAt(p.body, Math.max(0, Math.min(p.body.length, x - line.from - p.at)));
		const a = clip(from), b = clip(to), was = toRuns(p.body);
		if (a >= b) continue;
		const now = join(paint(was, a, b, id));
		if (!there) there = commentOf(runAt(was, a));
		if (!sameRuns(now, was)) changes.push({ from: line.from, to: line.to, insert: line.text.slice(0, p.at) + toMarkdown(now, !p.head) + line.text.slice(p.at + p.body.length) });
	}
	const said = { who: "", when, text };
	if (!changes.length && there) return { ...saidEdit(state, there, (t) => ({ ...t, done: false, said: [...t.said, said] })), id: there };
	const at = front >= doc.lines ? doc.length : doc.line(front + 1).from;
	return { ...sameLetter(state, [{ from: at, insert: threadLines({ id, done: false, said: [said] })[0] + "\n" }, ...changes]), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom.comment", id };
}
function runAt(runs: Run[], at: number): number {
	let i = 0;
	for (const r of runs) if (at < (i += r.text.length)) return r.f;
	return 0;
}
/** Change what a comment says, or whether it is settled. With nothing left to say, it goes, and its signs with it. */
export function saidEdit(state: EditorState, id: number, to: (t: Thread) => Thread | null): TransactionSpec {
	const { doc } = state, front = frontLines(doc), t = state.field(saidField).get(id), edits: LineEdit[] = [];
	if (!t) return {};
	const now = to(t), lines = now && now.said.length ? threadLines(now) : [];
	let at = -1;
	for (let n = 1; n <= front; n++) if (readComment(doc.line(n).text)?.id === id) {
		edits.push({ at: n - 1, del: 1, ins: [] });
		if (at < 0) at = n - 1;
	}
	if (lines.length) edits[0].ins = lines;
	else for (let n = front + 1; n <= doc.lines; n++) {
		const l = doc.line(n).text;
		if (l.includes(`c${id}%%`)) edits.push({ at: n - 1, del: 1, ins: [renumber(l, (x) => (x === id ? undefined : x))] });
	}
	return { ...sameLetter(state, toChanges(doc, edits)), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom.comment" };
}
function comment(view: EditorView): boolean {
	const w = wordsAt(view.state);
	if (w) view.dispatch({ effects: setDraft.of(w) });
	return true;
}

/** The comments that Word wrote into the text as "[AS1]", as comments: how many, and the change that makes them so. */
export function marksInText(state: EditorState): { count: number; spec: TransactionSpec } | null {
	const { doc } = state, story = state.field(storyField);
	if (!doc.toString().includes("[")) return null;
	const at: number[] = [], rows: { runs: Run[]; own: boolean }[] = [], lines: Part[] = [];
	for (let n = story.front + 1; n <= doc.lines; n++) {
		const text = doc.line(n).text;
		if (markOf(text)) continue;
		const p = partOf(text);
		at.push(n - 1);
		lines.push(p);
		rows.push({ runs: toRuns(p.body), own: !p.head });
	}
	const got = takeMarks(rows, lastNumber(state));
	if (!got) return null;
	const edits: LineEdit[] = [{ at: story.front, del: 0, ins: got.threads.flatMap(threadLines) }], gone = new Set<number>();
	got.changed.forEach((runs, i) => {
		const text = doc.line(at[i] + 1).text, p = lines[i];
		if (!runs) gone.add(at[i]);
		edits.push({ at: at[i], del: 1, ins: runs ? [text.slice(0, p.at) + toMarkdown(runs, !p.head) + text.slice(p.at + p.body.length)] : [] });
	});
	// a note that held nothing else goes with them
	for (const s of story.scenes) for (const n of s.notes) {
		if (n.mark < 0 || n.title || n.color || n.from === n.to) continue;
		let all = false;
		for (let i = n.from; i < n.to; i++) {
			if (gone.has(i)) all = true;
			else if (doc.line(i + 1).length) { all = false; break; }
		}
		if (all) edits.push({ at: n.mark, del: 1, ins: [] });
	}
	return { count: got.threads.length, spec: { changes: toChanges(doc, edits), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom.comment" } };
}
const clipboard = Prec.high(
	EditorView.domEventHandlers({
		copy: (e, v) => {
			if (!e.clipboardData) return false;
			e.preventDefault();
			if (v.state.selection.main.empty) return true;
			const { plain, html, own } = copyOut(v.state);
			e.clipboardData.setData("text/plain", plain);
			e.clipboardData.setData("text/html", html);
			e.clipboardData.setData(OWN, own);
			return true;
		},
		cut: (e, v) => {
			if (!e.clipboardData) return false;
			e.preventDefault();
			if (v.state.selection.main.empty) return true;
			const { plain, html, own } = copyOut(v.state);
			e.clipboardData.setData("text/plain", plain);
			e.clipboardData.setData("text/html", html);
			e.clipboardData.setData(OWN, own);
			const { from, to } = v.state.selection.main;
			v.dispatch({ changes: { from, to }, userEvent: "delete.cut", scrollIntoView: true });
			return true;
		},
		paste: (e, v) => {
			if (!e.clipboardData) return false;
			e.preventDefault();
			return pasteIn(v, e.clipboardData);
		},
		// dragging a selection about by accident is how sentences get lost
		dragstart: (e) => {
			e.preventDefault();
			return true;
		},
		drop: (e, v) => {
			e.preventDefault();
			const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
			if (pos === null || !e.dataTransfer) return true;
			v.dispatch({ selection: { anchor: pos } });
			pasteIn(v, e.dataTransfer);
			return true;
		},
	}),
);

// --- the paper, and what stands in its margins ---

const words = (s: string) => plainText(s).trim().split(/\s+/).slice(0, 7).join(" ") + (plainText(s).trim().split(/\s+/).length > 7 ? "…" : "");
/** What a note goes by: its title, or how it begins. */
export function nameOf(doc: Text, n: { title: string; from: number; to: number }): { text: string; own: boolean } {
	if (n.title) return { text: n.title, own: true };
	for (let i = n.from; i < n.to; i++) {
		const t = doc.line(i + 1).text;
		if (/\S/.test(t)) return { text: words(t), own: false };
	}
	return { text: "Nothing written yet", own: false };
}

interface Box { key: string; cls: string; top: number; left: number; width?: number; height?: number }
interface Tab { key: string; at: At; pos: number; top: number; max: number; title: string; color: string; inside: boolean }
/** A comment as it stands beside the page; the one being written is number 0. */
interface Say { id: number; top: number; want: number; thread: Thread | null; lit: boolean }
interface Shot {
	boxes: Box[];
	tabs: Tab[];
	/** The seam under the mouse. */
	pill: { top: number; at: At; join: boolean } | null;
	slot: number | null;
	split: number | null;
	grip: { top: number; at: At } | null;
	says: Say[];
	/** Whether there is room for the comments beside the page, and how far it steps aside to make some. */
	beside: boolean;
	shift: number;
	/** Where the words end that could be commented on. */
	sel: number | null;
	/** Beside the heading under the mouse: the way to work on that scene alone. */
	knife: { top: number; left: number; scene: number } | null;
	smears: { key: string; at: Laid }[];
	left: number;
	width: number;
	narrow: boolean;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayOf = (when: string): string => {
	const [y, m, d] = when.slice(0, 10).split("-").map(Number);
	return `${d} ${MONTHS[m - 1] ?? ""}${y === new Date().getFullYear() ? "" : " " + y}`;
};
const PAD = 90;
class Margins implements PluginValue {
	private paint: HTMLElement;
	/** Which piece of paint lies where: once it has been put somewhere, it stays with the words beside it. */
	private laid = new Map<string, { pos: number; dy: number; smear: Smear; right: boolean; lean: number; el: HTMLElement | null }>();
	private under: HTMLElement;
	private over: HTMLElement;
	private hover: { y: number } | null = null;
	private drag: { at: At; y: number; to: At | null; ghost: HTMLElement } | null = null;
	private editing: { el: HTMLElement; pos: number; tab: Tab } | null = null;
	private tabs = new Map<string, HTMLElement>();
	private pill: HTMLElement;
	private splitter: HTMLElement;
	private grip: HTMLElement;
	private knife: HTMLElement;
	private knifeOn = 0;
	private slot: HTMLElement;
	private last = "";
	private says = new Map<number, HTMLElement>();
	private sayer: HTMLElement;
	/** What is being written in a comment, and the comment that is open where there is no room for all. */
	private writing: { id: number; el: HTMLElement; end(keep: boolean, back: boolean): void } | null = null;
	private opened = 0;
	/** What the notes shown in comments are kept up to date with, by comment. */
	private shows = new Map<number, (() => void)[]>();
	/** A note grows once it has been read, and the comments under it make room. */
	private grows = new ResizeObserver(() => this.measure());
	private unshow(id: number): void {
		this.shows.get(id)?.forEach((stop) => stop());
		this.shows.delete(id);
	}
	private stop = new AbortController();
	private scrolling = 0;

	constructor(private view: EditorView, private host: PageHost) {
		const s = view.scrollDOM;
		this.under = document.createElement("div");
		this.under.className = "lm-under";
		this.over = document.createElement("div");
		this.over.className = "lm-over";
		s.prepend(this.under);
		this.paint = document.createElement("div");
		this.paint.className = "lm-paint";
		s.prepend(this.paint);
		s.append(this.over);
		// what stands in the margins doesn't take the cursor out of the text
		this.over.addEventListener("mousedown", (e) => (e.target as HTMLElement).isContentEditable || e.preventDefault());
		this.pill = this.over.createDiv({ cls: "lm-pill" });
		this.splitter = this.button(this.over, "lm-split", "separator-horizontal", "Split here", () => split(this.view));
		this.sayer = this.button(this.over, "lm-split is-comment", "message-square-plus", "Comment", () => comment(this.view));
		this.grip = this.over.createDiv({ cls: "lm-grip", attr: { "aria-label": "Drag to move this note" } });
		host.icon(this.grip, "grip-vertical");
		this.slot = this.over.createDiv({ cls: "lm-slot" });
		this.knife = this.button(this.over, "lm-knife", SCALPEL, "Surgery", () => this.host.surgery(this.knifeOn));
		const sig = { signal: this.stop.signal };
		s.addEventListener("mousemove", (e) => {
			// (over a comment nobody is between two notes)
			if ((e.target as HTMLElement).closest(".lm-say:not(.is-dot)")) return this.hover && ((this.hover = null), this.measure());
			const y = e.clientY - s.getBoundingClientRect().top + s.scrollTop;
			this.hover = { y };
			this.measure();
		}, sig);
		s.addEventListener("mouseleave", () => ((this.hover = null), this.measure()), sig);
		s.addEventListener("scroll", () => this.hover && ((this.hover = null), this.measure()), sig);
		view.contentDOM.addEventListener("keydown", () => this.hover && ((this.hover = null), this.measure()), sig);
		this.grip.addEventListener("pointerdown", (e) => this.lift(e), sig);
		s.addEventListener("pointerdown", (e) => {
			if (this.opened && !(e.target as HTMLElement).closest(".lm-say")) (this.opened = 0), this.measure();
		}, sig);
		this.measure();
	}
	private button(into: HTMLElement, cls: string, icon: string, text: string, run: () => void): HTMLElement {
		const b = into.createEl("button", { cls: "lm-tool " + cls, attr: { "aria-label": text } });
		this.host.icon(b.createSpan({ cls: "lm-ic" }), icon);
		b.createSpan({ cls: "lm-t", text });
		b.addEventListener("mousedown", (e) => e.preventDefault());
		b.addEventListener("click", run);
		return b;
	}
	/** Keep what is being written in the margins. */
	finish(): void {
		this.writing?.end(true, false);
		if (this.editing) this.editing.el.blur();
	}
	destroy(): void {
		this.grows.disconnect();
		[...this.shows.keys()].forEach((id) => this.unshow(id));
		this.stop.abort();
		this.drag?.ghost.remove();
		cancelAnimationFrame(this.scrolling);
		this.under.remove();
		this.paint.remove();
		this.over.remove();
	}
	update(u: ViewUpdate): void {
		if (u.docChanged) this.laid.forEach((m) => (m.pos = u.changes.mapPos(m.pos, -1)));
		if (this.editing && u.docChanged) this.editing.pos = u.changes.mapPos(this.editing.pos, 1);
		if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.viewportChanged || u.transactions.some((t) => t.effects.length)) this.measure();
	}
	measure(): void {
		this.view.requestMeasure({ key: this, read: (v) => this.read(v), write: (shot) => this.write(shot) });
	}

	private read(view: EditorView): Shot {
		const { state } = view, { doc } = state, story = state.field(storyField), sc = view.scrollDOM, lone = aloneIn(state);
		const box = sc.getBoundingClientRect(), paper = view.contentDOM.getBoundingClientRect();
		const left = paper.left - box.left + sc.scrollLeft, width = paper.width, base = view.documentTop - box.top + sc.scrollTop;
		const narrow = left < 150;
		const block = (line: number) => view.lineBlockAt(doc.line(line + 1).from);
		const top = (line: number) => base + block(line).top, bottom = (line: number) => base + block(line).bottom;
		const pad = parseFloat(getComputedStyle(view.contentDOM).getPropertyValue("--lm-pad")) || PAD;
		const shot: Shot = { boxes: [], tabs: [], pill: null, slot: null, split: null, grip: null, says: [], beside: false, shift: 0, sel: null, knife: null, smears: [], left, width, narrow };
		const a = doc.lineAt(view.viewport.from).number - 1, z = doc.lineAt(view.viewport.to).number - 1;
		const sel = state.selection.main, cur = view.hasFocus && !this.drag ? noteAt(story, doc.lineAt(sel.head).number - 1) : null;
		const y = this.drag ? null : this.hover?.y ?? null;
		const add = (key: string, cls: string, t: number, b: number, l = left, w = width) => shot.boxes.push({ key, cls, top: t, left: l, width: w, height: b - t });
		const drops: { y: number; to: At }[] = [];
		if (!story.scenes.length) add("s0", "lm-sheet is-top", base, base + view.contentHeight - view.documentPadding.top - view.documentPadding.bottom);
		story.scenes.forEach((s, si) => {
			if (s.to - 1 < a || s.from > z || (lone >= 0 && si !== lone)) return;
			const end = bottom(Math.max(s.from, s.to - 1)), start = si && lone < 0 ? top(s.from) + 34 : base;
			if (y !== null && lone < 0 && s.head >= a && !s.aside && y > top(s.head) + (si ? 34 : 0) && y < bottom(s.head)) {
				const c = view.coordsAtPos(doc.line(s.head + 1).to, -1);
				if (c) shot.knife = { top: (c.top + c.bottom) / 2 - box.top + sc.scrollTop, left: c.right - box.left + 18, scene: si };
			}
			add("s" + si, "lm-sheet" + (si ? "" : " is-top") + (s.aside ? " is-aside" : ""), start, end);
			s.notes.forEach((n, ni) => {
				const head = n.mark < 0 ? n.from : n.mark;
				if (n.to - 1 < a - 1 || head > z + 1) return;
				const hollow = n.from === n.to, active = !!cur && cur[0] === si && cur[1] === ni;
				const seam = ni ? top(n.mark) + 15 : 0; // the middle of the room between this note and the one above
				const first = hollow ? top(n.mark) + (ni ? 31 : 0) : top(n.from), foot = bottom(hollow ? n.mark : n.to - 1);
				const lastOne = ni === s.notes.length - 1;
				if (ni && !active && !(cur && cur[0] === si && cur[1] === ni - 1)) add(`l${si}.${ni}`, "lm-line", seam, seam + 1, left + pad, width - 2 * pad);
				if (active) {
					const up = first - 12, down = lastOne ? end : foot + 13;
					add("cut-a", "lm-cut", up - 5, up);
					if (!lastOne) add("cut-b", "lm-cut", down, down + 5);
					add("act", "lm-act" + (lastOne ? " is-last" : ""), up, down);
					shot.grip = { top: first + 6, at: [si, ni] };
					if (sel.empty && view.hasFocus) {
						const c = view.coordsAtPos(sel.head);
						const line = doc.lineAt(sel.head);
						const begins = line.number - 1 === n.from && sel.head <= line.from, over = !line.length && n.to - n.from === 1;
						if (c && !begins && !over) shot.split = (c.top + c.bottom) / 2 - box.top + sc.scrollTop;
					}
				}
				const hovered = y !== null && y >= first - 15 && y < foot + (lastOne ? 0 : 15);
				if (n.title || n.color || hovered || active) {
					const inside = narrow;
					if (!inside || n.mark >= 0) shot.tabs.push({ key: `${si}.${ni}`, at: [si, ni], pos: doc.line(head + 1).from, top: inside ? (ni ? seam - 15 : first - 31) : first, max: Math.max(1, Math.floor((foot - first) / 25)), title: n.title, color: n.color, inside });
				}
				if (y !== null && ni && Math.abs(y - seam) < (this.pill.hasClass("is-on") ? 21 : 15)) shot.pill = { top: seam, at: [si, ni], join: true };
				if (y !== null && lastOne && y > foot - 34 && y < foot + 4 && !shot.pill) shot.pill = { top: foot - 17, at: [si, ni + 1], join: false };
				if (this.drag) {
					drops.push({ y: ni ? seam : first - 8, to: [si, ni] });
					if (lastOne) drops.push({ y: foot - 22, to: [si, ni + 1] });
				}
			});
			if (this.drag && !s.notes.length) drops.push({ y: end - 20, to: [si, 0] });
		});
		const one = story.scenes[lone];
		this.readSays(view, shot, one ? Math.max(a, one.from) : a, one ? Math.min(z, one.to - 1) : z, box);
		this.readSmears(view, shot, base, a, z, lone);
		if (this.drag) {
			const at = this.drag.y - box.top + sc.scrollTop;
			drops.sort((p, q) => Math.abs(p.y - at) - Math.abs(q.y - at));
			this.drag.to = drops[0]?.to ?? null;
			shot.slot = drops[0]?.y ?? null;
		}
		return shot;
	}

	/** The paint that lies beside the part of the page in sight: one or two pieces to a screen. */
	private readSmears(view: EditorView, shot: Shot, base: number, a: number, z: number, lone: number): void {
		const all = this.host.smears, sc = view.scrollDOM, { doc } = view.state, story = view.state.field(storyField), STEP = 800;
		const width = sc.clientWidth, right = shot.left + shot.width, rooms = [lone < 0 ? shot.left : 0, width - right];
		if (!all.length || shot.narrow) return;
		const at = (pos: number) => base + view.lineBlockAt(Math.min(pos, doc.length)).top;
		// the names and comments that are drawn just now
		const names: Area[] = shot.tabs.filter((t) => t.title || t.color).map((t) => {
			const el = this.tabs.get(t.key), w = el?.offsetWidth || Math.min(300, 40 + 10 * t.title.length);
			return { left: shot.left - w, right: shot.left, top: t.top, bottom: t.top + (el?.offsetHeight || 34) };
		});
		const says: Area[] = shot.says.map((s) => ({ left: right, right: width, top: s.top, bottom: s.top + (this.highOf(s.id) ?? 90) }));
		// where the others lie (with one scene alone, only its own count: the rest has no height)
		const lain = new Map<string, { smear: Smear; y: number }>();
		this.laid.forEach((m, k) => (lone < 0 || k.startsWith(lone + ":")) && lain.set(k, { smear: m.smear, y: at(m.pos) + m.dy }));
		const drawn = [at(view.viewport.from), at(view.viewport.to)], free = lone < 0 ? this.host.pictureEnd : 0;
		story.scenes.forEach((s, si) => {
			if (s.to - 1 < a || s.from > z || (lone >= 0 && si !== lone)) return;
			const first = doc.line(s.from + 1).from, last = doc.line(Math.max(s.from + 1, s.to)), from = at(first), to = base + view.lineBlockAt(last.from).bottom;
			for (let j = Math.max(0, Math.floor((drawn[0] - from) / STEP) - 1); from + j * STEP < Math.min(to, drawn[1]); j++) {
				const key = si + ":" + j;
				let m = this.laid.get(key);
				const own = lain.get(key);
				// its scene has moved, or it turned out to lie near the same piece (heights out of sight are a guess): another one, if it isn't being looked at
				if (m && (m.pos < first || m.pos > last.to || (!m.el && own && [...lain.values()].some((o) => o !== own && o.smear === own.smear && Math.abs(o.y - own.y) < AGAIN * 0.8)))) m.el?.remove(), this.laid.delete(key), lain.delete(key), (m = undefined);
				if (!m) {
					let y = from + (j + 0.1 + 0.35 * chance(si, j, 2)) * STEP;
					// (not yet: what stands there isn't known)
					const unknown = () => y < drawn[0] || (y > drawn[1] - 500 && drawn[1] < base + view.contentHeight - 600);
					if (unknown() || y < free) continue;
					let near = tooNear([...lain.values()], y);
					for (let k = 0; !near && k < 3; k++) near = tooNear([...lain.values()], (y += 180)); // a little further down, then
					const one = chance(si, j, 1) < 0.56;
					if (!near || unknown()) continue;
					for (const side of [one, !one]) {
						const got = lay(all, side, rooms[+side], width, y, to - 10, side ? says : names, near, si, j);
						if (!got) continue;
						const block = view.lineBlockAtHeight(Math.max(0, got.top - base));
						this.laid.set(key, (m = { pos: block.from, dy: got.top - base - block.top, smear: got.smear, right: side, lean: chance(si, j, 2), el: null }));
						lain.set(key, { smear: got.smear, y: got.top });
						break;
					}
					if (!m) continue;
				}
				const x = across(m.smear, m.right, rooms[+m.right], width, m.lean);
				if (!x) continue;
				const lies: Laid = { smear: m.smear, left: Math.round(x.x - m.smear.paint[0] * x.scale), top: Math.round(at(m.pos) + m.dy), scale: x.scale };
				// a title written there since then goes first
				if (!m.right && names.some((n) => touches(paintOf(lies), n, 4))) continue;
				shot.smears.push({ key, at: lies });
			}
		});
	}
	private writeSmears(shot: Shot): void {
		const seen = new Set<string>();
		for (const { key, at } of shot.smears) {
			const m = this.laid.get(key);
			if (!m) continue;
			seen.add(key);
			m.el = hang(this.paint, at, m.el);
		}
		this.laid.forEach((m, k) => seen.has(k) || (m.el?.remove(), (m.el = null)));
	}
	/** Another theme, or none: its paint is laid anew. */
	wipe(): void {
		this.laid.clear();
		this.paint.empty();
		this.measure();
	}

	private readSays(view: EditorView, shot: Shot, a: number, z: number, box: DOMRect): void {
		const { state } = view, { doc } = state, sc = view.scrollDOM, said = state.field(saidField), show = this.host.comments(), sel = state.selection.main;
		const place = (pos: number) => {
			const c = view.coordsAtPos(pos, 1);
			return c && c.top - box.top + sc.scrollTop;
		};
		const half = (sc.clientWidth - shot.width) / 2, room = sc.clientWidth - shot.left - shot.width;
		if (!this.host.mini && show !== "off" && (state.field(draftField) || [...said.values()].some((t) => !t.done || show === "all"))) shot.shift = Math.max(0, Math.min(262 - half, half - 150));
		shot.beside = room >= 210;
		if (!sel.empty && view.hasFocus && !this.drag) {
			const c = view.coordsAtPos(sel.head, sel.head > sel.anchor ? -1 : 1);
			if (c && lettersIn(doc, sel.from, sel.to)) shot.sel = (c.top + c.bottom) / 2 - box.top + sc.scrollTop;
		}
		const lit = litIn(state), draft = state.field(draftField), seen = new Set<number>();
		if (said.size && show !== "off") {
			for (let n = a + 1; n <= z + 1; n++) {
				const line = doc.line(n);
				if (!line.text.includes("%%c")) continue;
				const p = partOf(line.text), { flags, hidden } = inlineOf(p);
				for (let i = 0; i < p.body.length; i++) {
					const id = hidden[i] ? 0 : commentOf(flags[i]);
					if (!id || seen.has(id)) continue;
					seen.add(id);
					const t = said.get(id), top = t && (!t.done || show === "all" || this.writing?.id === id) ? place(line.from + p.at + i) : null;
					if (t && top !== null) shot.says.push({ id, top, want: top, thread: t, lit: lit === id || this.opened === id || this.writing?.id === id });
				}
			}
		}
		if (draft) {
			const top = place(draft.from);
			if (top !== null) shot.says.push({ id: 0, top, want: top, thread: null, lit: true });
		}
		// each beside its words, and where they are close together, the one looked at first and the others around it
		const list = shot.says.sort((x, y) => x.want - y.want), high = (s: Say) => (this.highOf(s.id) ?? 64) + 8;
		// (pointing at one doesn't move it away from under the pointer)
		if (![...this.says.values()].some((el) => el.matches(":hover"))) this.first = list.find((s) => s.lit)?.id ?? -1;
		const from = Math.max(0, list.findIndex((s) => s.id === this.first));
		for (let i = from + 1; i < list.length; i++) list[i].top = Math.max(list[i].want, list[i - 1].top + high(list[i - 1]));
		for (let i = from - 1; i >= 0; i--) list[i].top = Math.min(list[i].want, list[i + 1].top - high(list[i]));
	}

	private write(shot: Shot): void {
		const px = (n: number) => Math.round(n * 2) / 2 + "px";
		const root = this.view.dom, shift = px(shot.shift);
		if ((root.style.getPropertyValue("--lm-shift") || "0px") !== shift) {
			root.style.setProperty("--lm-shift", shift);
			this.view.requestMeasure();
			window.requestAnimationFrame(() => this.measure());
		}
		if (root.hasClass("is-narrow") !== shot.narrow) {
			root.toggleClass("is-narrow", shot.narrow);
			this.view.requestMeasure(); // the titles take other room now
		}
		const sig = JSON.stringify(shot.boxes);
		if (sig !== this.last) {
			this.last = sig;
			const have = new Map(Array.from(this.under.children).map((c) => [(c as HTMLElement).dataset.k!, c as HTMLElement]));
			for (const b of shot.boxes) {
				let el = have.get(b.key);
				if (!el) {
					el = this.under.createDiv();
					el.dataset.k = b.key;
				}
				have.delete(b.key);
				el.className = b.cls;
				el.style.cssText = `top:${px(b.top)};left:${px(b.left)};width:${px(b.width!)};height:${px(b.height!)}`;
			}
			have.forEach((el) => el.remove());
		}
		const right = shot.left + shot.width;
		const seen = new Set<string>();
		for (const t of shot.tabs) {
			seen.add(t.key);
			let el = this.tabs.get(t.key);
			if (el && this.editing?.el === el) continue;
			if (!el) {
				el = this.over.createDiv({ cls: "lm-tab" });
				el.dataset.tab = t.key;
				this.tabs.set(t.key, el);
				const me = el;
				el.addEventListener("click", () => this.edit(me));
				el.addEventListener("contextmenu", (e) => {
					const tab = (me as unknown as { tab: Tab }).tab;
					e.preventDefault();
					this.host.menu(e, tab.at, "title");
				});
			}
			(el as unknown as { tab: Tab }).tab = t;
			el.toggleClass("is-none", !t.title);
			el.toggleClass("is-inside", t.inside);
			el.toggleClass("on-picture", t.top < this.host.pictureTo);
			if (t.color) el.dataset.color = t.color;
			else delete el.dataset.color;
			const text = t.title || (t.color ? "" : "Add title");
			if (el.textContent !== text) el.textContent = text;
			el.style.top = px(t.top);
			el.style.setProperty("--lines", String(t.max));
			if (t.inside) {
				el.style.right = "";
				el.style.left = `calc(${px(shot.left)} + var(--lm-pad))`;
				el.style.maxWidth = `calc(${px(shot.width)} - 2 * var(--lm-pad))`;
			} else {
				el.style.left = "";
				el.style.right = `calc(100% - ${px(shot.left)})`;
				el.style.maxWidth = px(Math.min(300, shot.left - 14));
			}
		}
		this.tabs.forEach((el, k) => {
			if (seen.has(k) || this.editing?.el === el) return;
			el.remove();
			this.tabs.delete(k);
		});
		// a title over two lines is as wide as its lines, not as the margin
		const fresh: [HTMLElement, string][] = [];
		for (const t of shot.tabs) {
			const el = this.tabs.get(t.key)!, fit = [el.textContent, el.style.maxWidth, t.inside, this.view.defaultLineHeight].join();
			if (this.editing?.el === el || el.dataset.fit === fit) continue;
			el.dataset.fit = fit;
			el.style.width = "";
			if (!t.inside && t.title) fresh.push([el, ""]);
		}
		for (const f of fresh) {
			const r = document.createRange();
			r.selectNodeContents(f[0]);
			const box = r.getBoundingClientRect(), cs = getComputedStyle(f[0]);
			if (box.height > 1.5 * parseFloat(cs.lineHeight)) f[1] = Math.ceil(box.width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) + 1 + "px";
		}
		for (const [el, w] of fresh) el.style.width = w;
		const p = shot.pill;
		this.pill.toggleClass("is-on", !!p);
		this.slot.toggleClass("is-on", shot.slot !== null || !!(p && p.join));
		const slotAt = shot.slot ?? p?.top;
		if (slotAt !== undefined && slotAt !== null) this.slot.style.cssText = `top:${px(slotAt - 1)};left:${px(shot.left)};width:${px(shot.width)}`;
		if (p) {
			const key = p.at.join() + p.join;
			if (this.pill.dataset.k !== key) {
				this.pill.dataset.k = key;
				this.pill.empty();
				this.button(this.pill, "", "plus", "Add note", () => {
					const { state } = this.view;
					this.hover = null;
					apply(this.view, addNote(state.field(storyField), linesOf(state.doc), p.at));
					this.view.focus();
				});
				if (p.join)
					this.button(this.pill, "", "fold-vertical", "Join", () => {
						const { state } = this.view;
						this.hover = null;
						apply(this.view, joinNote(state.field(storyField), linesOf(state.doc), p.at));
						this.view.focus();
					});
			}
			this.pill.style.top = px(p.top);
			this.pill.style.left = shot.narrow ? "" : px(right + 14);
			this.pill.style.right = shot.narrow ? `calc(100% - ${px(right - 10)})` : "";
		}
		for (const [el, y] of [[this.splitter, shot.split], [this.sayer, shot.sel]] as const) {
			// (on a line that has a comment's own sign there, Ctrl+Enter still splits)
			const crowded = el === this.splitter && y !== null && !shot.beside && shot.says.some((s) => Math.abs(s.want + 14 - y) < 24);
			el.toggleClass("is-on", y !== null && !p && !crowded);
			if (y === null) continue;
			// beside a comment there is only room on the paper
			const taken = shot.beside && shot.says.some((s) => y > s.top - 22 && y < s.top + (this.highOf(s.id) ?? 64) + 22), inside = shot.narrow || taken;
			el.toggleClass("is-in", inside);
			el.style.top = px(y);
			el.style.left = px(inside ? right - 46 : right + 22);
		}
		this.knife.toggleClass("is-on", !!shot.knife);
		if (shot.knife) {
			this.knifeOn = shot.knife.scene;
			this.knife.style.top = px(shot.knife.top);
			this.knife.style.left = px(shot.knife.left);
		}
		this.writeSmears(shot);
		this.writeSays(shot, px, right);
		this.grip.toggleClass("is-on", !!shot.grip);
		if (shot.grip) {
			this.grip.style.top = px(shot.grip.top);
			this.grip.style.left = px(shot.left + (shot.narrow ? 6 : 30));
			(this.grip as unknown as { at: At }).at = shot.grip.at;
		}
	}

	private writeSays(shot: Shot, px: (n: number) => string, right: number): void {
		const seen = new Set<number>(), width = Math.min(284, this.view.scrollDOM.clientWidth - right - 40);
		let fresh = false;
		for (const s of shot.says) {
			seen.add(s.id);
			let el = this.says.get(s.id);
			const sig = JSON.stringify([s.thread, width]);
			if (!el) {
				el = this.over.createDiv({ cls: "lm-say" });
				this.says.set(s.id, el);
				const point = (id: number) => this.view.state.field(litField) !== id && this.view.dispatch({ effects: setLit.of(id) });
				if (s.id) {
					el.addEventListener("pointerenter", () => point(s.id));
					el.addEventListener("pointerleave", () => point(0));
				}
			}
			if (el.dataset.sig !== sig && this.writing?.id !== s.id) {
				el.dataset.sig = sig;
				this.fill(el, s);
				fresh = true;
			}
			const dot = !shot.beside && !(this.opened === s.id || this.writing?.id === s.id);
			if (el.hasClass("is-dot") !== dot) fresh = true;
			el.toggleClass("is-dot", dot);
			el.toggleClass("is-over", !shot.beside && !dot);
			el.toggleClass("is-lit", s.lit);
			el.toggleClass("is-done", !!s.thread?.done);
			el.style.width = shot.beside ? px(width) : "";
			el.style.top = px(shot.beside ? s.top : dot ? s.want : s.want + 32);
			el.style.left = shot.beside ? px(right + 22) : "";
			el.style.right = shot.beside ? "" : `calc(100% - ${px(right - (dot ? 8 : -6))})`;
		}
		this.says.forEach((el, id) => {
			if (seen.has(id) || this.writing?.id === id) return;
			this.unshow(id);
			el.remove();
			this.says.delete(id);
		});
		// their heights are only known now
		if (fresh) window.requestAnimationFrame(() => this.measure());
	}
	private fill(el: HTMLElement, s: Say): void {
		this.unshow(s.id);
		el.empty();
		this.host.icon(el.createSpan({ cls: "lm-ic lm-say-dot" }), "message-square");
		const { id } = s;
		if (!s.thread) {
			const p = el.createDiv({ cls: "lm-said" });
			return this.say(p, 0, "", (text, at) => {
				const v = this.view, w = v.state.field(draftField);
				if (text && w) {
					this.still(() => v.dispatch(addComment(v.state, w.from, w.to, text)));
				}
				v.dispatch({ effects: setDraft.of(null), ...(at ? { selection: { anchor: settle(v.state.doc, v.state.selection.main.to, false) } } : {}) });
			});
		}
		const tools = el.createDiv({ cls: "lm-say-tools" });
		const tool = (icon: string, label: string, run: () => void) => {
			const b = tools.createEl("button", { attr: { "aria-label": label } });
			this.host.icon(b, icon);
			b.addEventListener("click", () => (this.writing?.end(true, false), (this.opened = 0), run()));
		};
		const change = (to: (t: Thread) => Thread | null, say = "") => {
			this.still(() => this.view.dispatch(saidEdit(this.view.state, id, to)));
			if (say) this.host.say(say, true);
		};
		if (s.thread.done) tool("rotate-ccw", "Open again", () => change((t) => ({ ...t, done: false })));
		else tool("check", "Resolve", () => change((t) => ({ ...t, done: true }), "Comment resolved."));
		tool("trash-2", "Delete comment", () => change(() => null, "Comment deleted."));
		s.thread.said.forEach((one, i) => {
			const meta = [one.who, one.when && dayOf(one.when)].filter(Boolean).join(", ");
			if (meta || i) el.createEl("small", { text: meta });
			const p = el.createDiv({ cls: "lm-said" }), link = noteOf(one.text);
			if (link) {
				// the comment is that note
				p.className = "lm-note";
				this.shows.set(id, [...(this.shows.get(id) ?? []), this.host.showNote(p, link), () => this.grows.unobserve(p)]);
				this.grows.observe(p);
			} else for (const b of bitsOf(one.text)) {
				if (!b.link) p.appendText(b.text);
				else p.createEl("a", { cls: "lm-link", text: b.text }).addEventListener("click", (e) => (e.stopPropagation(), this.host.openLink(b.link, e)));
			}
			const write = () => {
				if (el.hasClass("is-dot")) return;
				if (this.writing?.el === p) return;
				this.writing?.end(true, false);
				if (link) this.unshow(id), p.empty(), (p.className = "lm-said");
				this.say(p, id, one.text, (text) => {
					if (text !== one.text) change((t) => ({ ...t, said: t.said.flatMap((x, k) => (k !== i ? [x] : text ? [{ ...x, text }] : [])) }), text ? "" : "Comment deleted.");
				});
			};
			if (link) tool("pencil", "Change the link", write);
			else p.addEventListener("click", write);
		});
		el.onclick = (e) => {
			if (el.hasClass("is-dot")) {
				this.opened = id;
				this.measure();
			} else if (!(e.target as HTMLElement).closest("button, .lm-said, .lm-note")) this.view.dispatch({ effects: EditorView.scrollIntoView(this.placeOf(id), { y: "nearest", yMargin: 140 }) });
		};
	}
	/** Lines that don't show come and go at the top of the note: the page stays where it is. */
	private still(run: () => void): void {
		const s = this.view.scrollDOM, top = s.scrollTop, back = () => Math.abs(s.scrollTop - top) > 1 && (s.scrollTop = top);
		run();
		this.view.requestMeasure({ read: () => undefined, write: back });
		window.requestAnimationFrame(() => window.requestAnimationFrame(back));
	}
	private first = -1;
	/** How high a comment stands. A note that opens up under the pointer lies over what is below it, so that nothing runs away from the pointer. */
	private highOf(id: number): number | undefined {
		const el = this.says.get(id);
		if (!el) return undefined;
		if (el.querySelector(".lm-note") && el.matches(":hover") && el.dataset.rest) return +el.dataset.rest;
		el.dataset.rest = String(el.offsetHeight);
		return el.offsetHeight;
	}
	private placeOf(id: number): number {
		const { doc } = this.view.state, i = doc.toString().indexOf(`%%c${id}%%`);
		return i < 0 ? this.view.state.selection.main.head : i;
	}
	/** Write what a comment says, where it stands. */
	private say(p: HTMLElement, id: number, text: string, done: (text: string, back: boolean) => void): void {
		p.setText(text);
		p.dataset.hint = "What do you want to remember here? Type [[ to show a note.";
		p.contentEditable = "plaintext-only";
		p.addClass("is-editing");
		const ac = new AbortController();
		let picking = false;
		const end = (keep: boolean, back: boolean) => {
			if (this.writing?.el !== p) return;
			this.writing = null;
			ac.abort();
			p.contentEditable = "false";
			p.removeClass("is-editing");
			const now = (p.textContent ?? "").replace(/\u00a0/g, " ").trim();
			if (!keep || !now) p.setText(text);
			const el = this.says.get(id);
			if (el) delete el.dataset.sig;
			done(keep ? now : text, back);
			if (back) this.view.focus();
			this.measure();
		};
		this.writing = { id, el: p, end };
		p.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey && !e.isComposing)) {
				e.preventDefault();
				end(e.key === "Enter", true);
			}
		}, ac);
		const caret = (at: number) => {
			p.focus({ preventScroll: true });
			const node = p.firstChild;
			if (node) window.getSelection()?.collapse(node, Math.min(at, node.textContent?.length ?? 0));
		};
		p.addEventListener("input", (e) => {
			this.measure();
			const sel = window.getSelection();
			if ((e as InputEvent).data !== "[" || !sel?.rangeCount || picking) return;
			const before = sel.getRangeAt(0).cloneRange();
			before.selectNodeContents(p);
			before.setEnd(sel.focusNode!, sel.focusOffset);
			const at = before.toString().length, all = p.textContent ?? "";
			if (all.slice(at - 2, at) !== "[[") return;
			picking = true;
			void this.host.pickNote().then((link) => {
				picking = false;
				if (this.writing?.el !== p) return;
				if (!link) return caret(at);
				p.setText(all.slice(0, at - 2) + `[[${link}]]` + all.slice(at).replace(/^\]\]/, ""));
				// a note and nothing else: that is all there is to say
				if (noteOf(p.textContent ?? "")) end(true, true);
				else caret(at + link.length + 2);
			});
		}, ac);
		// (another window in front is no reason to stop)
		p.addEventListener("blur", () => !picking && p.ownerDocument.hasFocus() && end(true, false), ac);
		window.setTimeout(() => {
			if (this.writing?.el !== p) return;
			p.focus({ preventScroll: true });
			const range = document.createRange(), sel = window.getSelection();
			range.selectNodeContents(p);
			range.collapse(false);
			sel?.removeAllRanges();
			sel?.addRange(range);
		});
	}

	/** Write a note's title where it stands. */
	private edit(el: HTMLElement): void {
		if (this.editing) return;
		const tab = (el as unknown as { tab: Tab }).tab;
		this.editing = { el, pos: tab.pos, tab };
		el.textContent = tab.title;
		el.style.width = el.dataset.fit = "";
		el.removeClass("is-none");
		el.addClass("is-editing");
		el.contentEditable = "plaintext-only";
		el.focus();
		const range = document.createRange();
		range.selectNodeContents(el);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(range);
		const end = (keep: boolean, back: boolean) => {
			const e = this.editing;
			if (e?.el !== el) return;
			this.editing = null;
			ac.abort();
			const text = el.textContent ?? "";
			el.contentEditable = "false";
			el.removeClass("is-editing");
			if (keep) {
				const { doc } = this.view.state, story = this.view.state.field(storyField);
				const at = noteAt(story, doc.lineAt(Math.min(e.pos, doc.length)).number - 1);
				if (at && at[1] >= 0) change(this.view, setTitle(story, at, text));
			}
			if (back) this.view.focus();
			this.measure();
		};
		const ac = new AbortController();
		el.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter" || e.key === "Escape") {
				e.preventDefault();
				end(e.key === "Enter", true);
			}
		}, ac);
		el.addEventListener("blur", () => end(true, false), ac);
	}
	/** Begin writing the title of a note that may not show one yet. */
	editTitle(at: At): void {
		const key = at.join("."), go = () => {
			const el = this.tabs.get(key);
			if (el) this.edit(el);
		};
		if (this.tabs.has(key)) return go();
		window.setTimeout(go, 140);
	}

	private lift(e: PointerEvent): void {
		if (e.button) return;
		e.preventDefault();
		const at = (this.grip as unknown as { at: At }).at, { state } = this.view, start = { x: e.clientX, y: e.clientY };
		const n = state.field(storyField).scenes[at[0]]?.notes[at[1]];
		if (!n) return;
		const ac = new AbortController();
		const move = (m: PointerEvent) => {
			if (!this.drag) {
				if (Math.hypot(m.clientX - start.x, m.clientY - start.y) < 5) return;
				const name = nameOf(state.doc, n), root = this.view.dom.closest<HTMLElement>(".lm-root") ?? document.body;
				const ghost = root.createDiv({ cls: "lm-card is-lifted" + (name.own ? "" : " is-untitled") });
				ghost.createEl("b", { text: name.text });
				if (n.color) ghost.dataset.color = n.color;
				this.drag = { at, y: m.clientY, to: null, ghost };
				root.addClass("is-dragging");
				this.roll();
			}
			this.drag.y = m.clientY;
			const r = this.drag.ghost.offsetParent?.getBoundingClientRect();
			this.drag.ghost.style.left = m.clientX - (r?.left ?? 0) + 8 + "px";
			this.drag.ghost.style.top = m.clientY - (r?.top ?? 0) - 24 + "px";
			this.measure();
		};
		const end = (drop: boolean) => {
			ac.abort();
			const d = this.drag;
			this.drag = null;
			cancelAnimationFrame(this.scrolling);
			this.view.dom.closest(".lm-root")?.removeClass("is-dragging");
			d?.ghost.remove();
			// anything that came in meanwhile has put the notes in other places
			if (d && drop && d.to && this.view.state.doc.eq(state.doc)) {
				apply(this.view, moveNote(this.view.state.field(storyField), linesOf(this.view.state.doc), d.at, d.to));
				this.view.focus();
			}
			this.measure();
		};
		window.addEventListener("pointermove", move, ac);
		window.addEventListener("pointerup", () => end(true), ac);
		window.addEventListener("pointercancel", () => end(false), ac);
		window.addEventListener("keydown", (k) => k.key === "Escape" && (k.preventDefault(), k.stopPropagation(), end(false)), { signal: ac.signal, capture: true });
	}
	/** The page rolls on while a note is held near its edge. */
	private roll(): void {
		const s = this.view.scrollDOM, step = () => {
			if (!this.drag) return;
			const r = s.getBoundingClientRect(), up = r.top + 130 - this.drag.y, down = this.drag.y - (r.bottom - 150);
			const by = up > 0 ? -Math.min(26, up / 5) : down > 0 ? Math.min(26, down / 5) : 0;
			if (by) {
				s.scrollTop += by;
				this.measure();
			}
			this.scrolling = requestAnimationFrame(step);
		};
		this.scrolling = requestAnimationFrame(step);
	}
}

/** Edits that don't move the cursor. */
export function change(view: EditorView, edits: LineEdit[]): boolean {
	if (!edits.length) return false;
	view.dispatch({ changes: toChanges(view.state.doc, edits), annotations: [whole.of(true), isolateHistory.of("full")], userEvent: "loom" });
	return true;
}

/** The smallest stretch in which two texts differ. */
function difference(a: string, b: string): { from: number; to: number; insert: string } | null {
	if (a === b) return null;
	let i = 0, x = a.length, y = b.length;
	while (i < x && i < y && a.charCodeAt(i) === b.charCodeAt(i)) i++;
	while (x > i && y > i && a.charCodeAt(x - 1) === b.charCodeAt(y - 1)) x--, y--;
	return { from: i, to: x, insert: b.slice(i, y) };
}

export class LoomPage {
	readonly view: EditorView;
	private margins;
	/** How the file ends its lines, so that saving doesn't change them all. */
	private eol = "\n";
	/** The file as it was read: as long as nobody writes, that is what it stays, to the last sign. */
	private read = { doc: Text.empty, raw: "" };
	/** What stands over the page at its top and foot, where the cursor shouldn't go. */
	room = { top: 96, bottom: 140 };

	constructor(parent: HTMLElement, private host: PageHost, private spell: boolean) {
		this.margins = ViewPlugin.define((v) => new Margins(v, host));
		this.view = new EditorView({ parent, state: this.fresh("", "") });
	}
	private fresh(text: string, name: string): EditorState {
		const { host } = this;
		const extensions: Extension[] = [
			keeper, pending, storyField, aloneField, saidField, litField, draftField, nameField.init(() => name), dressField, foundField, letters, keys, clipboard,
			Prec.high(keymap.of([{ key: "Tab", run: (v) => this.sized(size(v, 1)), shift: (v) => this.sized(partOf(v.state.doc.lineAt(v.state.selection.main.head).text).head ? size(v, -1) : headLine(v)) }])),
			history({ newGroupDelay: 400 }),
			keymap.of([...historyKeymap, ...standardKeymap]),
			this.margins,
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({ spellcheck: String(this.spell), autocorrect: "on", autocapitalize: "on" }),
			EditorView.scrollMargins.of(() => this.room),
			EditorView.updateListener.of((u) => {
				const lone = u.state.field(aloneField);
				if (lone >= 0 && (u.docChanged || u.selectionSet)) {
					// (what is undone or comes from outside isn't seen by the keeper)
					const sel = u.state.selection.main, story = u.state.field(storyField), head = within(u.state.doc, story, lone, sel.head, true), anchor = sel.empty ? head : within(u.state.doc, story, lone, sel.anchor, true);
					const s = story.scenes[aloneIn(u.state)], { doc } = u.state, a = doc.line(s.from + 1).from, b = doc.line(s.to).to;
					if (Math.min(sel.from, sel.to) < a || sel.to > b) u.view.dispatch({ selection: EditorSelection.single(anchor, head), scrollIntoView: true });
				}
				if (u.docChanged && !u.transactions.every((t) => !t.docChanged || t.annotation(outside))) host.edited();
				if (u.docChanged || u.selectionSet || u.focusChanged) host.moved();
			}),
			EditorView.inputHandler.of((v, from, to, text) => {
				const f = v.state.field(pending);
				if (f === null || v.composing) return false;
				v.dispatch({ changes: { from, to, insert: text }, userEvent: "input.type", scrollIntoView: true });
				return true;
			}),
			EditorView.domEventHandlers({
				contextmenu: (e, v) => {
					const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
					const at = pos === null ? null : noteAt(v.state.field(storyField), v.state.doc.lineAt(pos).number - 1);
					host.menu(e, at, "text");
					return false; // not prevented: only then does Electron tell of the misspelt word
				},
				mousedown: (e, v) => {
					const seam = (e.target as HTMLElement).closest?.(".lm-seam.is-hollow");
					if (!seam) return false;
					// a mark with nothing after it: give it a line to write on
					const line = v.state.doc.lineAt(v.posAtDOM(seam));
					e.preventDefault();
					v.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 }, annotations: whole.of(true), userEvent: "loom" });
					v.focus();
					return true;
				},
			}),
		];
		return EditorState.create({ doc: text, extensions });
	}
	/** Show another note, forgetting the undo of the last one. */
	open(text: string, name: string): void {
		this.eol = /\r\n/.test(text) && !/[^\r]\n/.test(text) ? "\r\n" : "\n";
		this.view.setState(this.fresh(text, name));
		this.read = { doc: this.doc, raw: text };
	}
	/** The file has changed under us: change only what is different, and keep the cursor and the undo. */
	merge(text: string): void {
		const d = difference(this.view.state.doc.toString(), text.replace(/\r\n?/g, "\n"));
		if (d) this.view.dispatch({ changes: d, annotations: [outside.of(true), Transaction.addToHistory.of(false), Transaction.remote.of(true)] });
		this.read = { doc: this.doc, raw: text };
	}
	text(): string {
		if (this.doc === this.read.doc || this.doc.eq(this.read.doc)) return this.read.raw;
		const s = this.view.state.doc.toString();
		return this.eol === "\n" ? s : s.replace(/\n/g, this.eol);
	}
	/** What the note says about its look. It isn't part of the writing, so Undo passes it by. */
	setTheme(id: string): void {
		const edits = themeEdit(this.doc, id);
		if (edits.length) this.view.dispatch({ changes: toChanges(this.doc, edits), annotations: [whole.of(true), Transaction.addToHistory.of(false)], userEvent: "loom" });
	}
	/** The theme has changed: other paint lies beside the paper. */
	repaint(): void {
		this.view.plugin(this.margins)?.wipe();
	}
	rename(name: string): void {
		this.view.dispatch({ effects: setName.of(name) });
	}
	get doc(): Text {
		return this.view.state.doc;
	}
	get story(): Story {
		return this.view.state.field(storyField);
	}
	/** The note the cursor is in. */
	get at(): At | null {
		return noteAt(this.story, this.doc.lineAt(this.view.state.selection.main.head).number - 1);
	}
	get canUndo(): boolean {
		return undoDepth(this.view.state) > 0;
	}
	get canRedo(): boolean {
		return redoDepth(this.view.state) > 0;
	}
	undo(): boolean {
		return undo(this.view);
	}
	redo(): boolean {
		return redo(this.view);
	}
	do(move: Move | null, focus = true, cursor?: { was: number }): boolean {
		return apply(this.view, move, cursor, focus);
	}
	change(edits: LineEdit[]): boolean {
		return change(this.view, edits);
	}
	editTitle(at: At): void {
		this.view.plugin(this.margins)?.editTitle(at);
	}
	/** Put the cursor at a line and bring it into view, near the top. */
	goTo(line: number, focus = true, down = 120): void {
		const l = this.doc.line(Math.min(this.doc.lines, line + 1)), pos = settle(this.doc, l.from + partOf(l.text).at, true);
		this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: down }) });
		if (focus) this.view.focus();
	}
	/** Bring a note to a height on the screen. The cursor goes there too, unless it is in it already. */
	show(at: At, down: number): void {
		const n = this.story.scenes[at[0]]?.notes[at[1]], { view, doc } = this;
		if (!n) return;
		const here = this.at;
		if (!here || here[0] !== at[0] || here[1] !== at[1]) return this.goTo(n.from === n.to ? Math.max(0, n.mark) : n.from, true, down);
		const top = doc.line(Math.min(doc.lines, n.from + 1)).from, { head } = view.state.selection.main;
		const far = view.lineBlockAt(head).bottom - view.lineBlockAt(top).top > view.scrollDOM.clientHeight * 0.55;
		view.dispatch({ effects: EditorView.scrollIntoView(far ? head : top, { y: "start", yMargin: down }) });
		view.focus();
	}
	/** The scene shown alone, or -1. */
	get alone(): number {
		return aloneIn(this.view.state);
	}
	/** Show a scene alone, or with -1 the whole story, with a place in it at a height on the screen. */
	only(scene: number, pos: number, down: number): void {
		const { doc, story, view } = this, s = story.scenes[scene], { head } = view.state.selection.main, line = doc.lineAt(head).number - 1;
		const n = s?.notes[0], away = !!s && (line < s.from || line >= s.to);
		const effects: StateEffect<unknown>[] = [setAlone.of(s ? doc.line(s.from + 1).from : -1), EditorView.scrollIntoView(pos, { y: "start", yMargin: down })];
		view.dispatch({ effects, ...(away ? { selection: { anchor: doc.line((n && n.from < n.to ? n.from : s.from) + 1).from } } : {}) });
	}
	/** A place in sight, and how far down it is: the cursor's, or else one near the middle. */
	sight(): { pos: number; down: number } {
		const { view } = this, box = view.scrollDOM.getBoundingClientRect(), paper = view.contentDOM.getBoundingClientRect(), { head } = view.state.selection.main;
		const c = view.coordsAtPos(head);
		if (c && c.top > box.top + this.room.top && c.bottom < box.bottom - this.room.bottom) return { pos: head, down: c.top - box.top };
		const pos = view.posAtCoords({ x: paper.left + paper.width / 2, y: box.top + box.height * 0.45 }, false), d = view.coordsAtPos(pos);
		return { pos, down: d ? d.top - box.top : 200 };
	}
	/** Whether the heading of a scene has gone from sight over the top. */
	headOut(scene: number, top: number): boolean {
		const s = this.story.scenes[scene], { view } = this;
		if (!s || s.head < 0) return true;
		return view.documentTop + view.lineBlockAt(this.doc.line(s.head + 1).from).bottom - view.scrollDOM.getBoundingClientRect().top < top + 12;
	}
	/** Put the cursor at the start of a note, and roll the page there. */
	glide(line: number, down: number, calm: boolean): void {
		const { view, doc } = this, sc = view.scrollDOM, l = doc.line(Math.min(doc.lines, line + 1)), pos = settle(doc, l.from, true);
		const top = view.lineBlockAt(pos).top + view.documentTop - sc.getBoundingClientRect().top + sc.scrollTop - down;
		if (calm || Math.abs(top - sc.scrollTop) > 2.5 * sc.clientHeight) return this.goTo(line, true, down);
		view.dispatch({ selection: { anchor: pos } });
		view.contentDOM.focus({ preventScroll: true });
		sc.scrollTo({ top, behavior: "smooth" });
	}
	/** Show the top of the page while the cursor waits at a line further down. */
	front(line: number): void {
		const { doc, view } = this, l = doc.line(Math.min(doc.lines, line + 1)), first = doc.line(Math.min(doc.lines, this.story.front + 1)).from;
		view.dispatch({ selection: { anchor: settle(doc, l.from + partOf(l.text).at, true) }, effects: EditorView.scrollIntoView(first, { y: "start", yMargin: 9999 }) });
	}
	/** Whether a line can be seen when the page is at its top. */
	nearTop(line: number): boolean {
		const { view, doc } = this, sc = view.scrollDOM;
		return view.lineBlockAt(doc.line(Math.min(doc.lines, line + 1)).from).bottom + view.documentTop - sc.getBoundingClientRect().top + sc.scrollTop < sc.clientHeight - this.room.bottom - 40;
	}
	/**
	 * Roll down to a line, however far it is: the page sets off, and comes to rest at the line. What lies between is left out
	 * at full speed, where it can't be seen anyway and would have to be drawn. Any touch ends it there and then.
	 */
	roll(line: number, down: number, calm: boolean, done: () => void): () => void {
		const { view, doc } = this, sc = view.scrollDOM, l = doc.line(Math.min(doc.lines, line + 1)), high = sc.clientHeight, from = sc.scrollTop, hands = new AbortController();
		view.dispatch({ selection: { anchor: settle(doc, l.from + partOf(l.text).at, true) } });
		const end = () => {
			const y = view.lineBlockAt(view.state.selection.main.head).top + view.documentTop - sc.getBoundingClientRect().top + sc.scrollTop - down;
			return Math.max(0, Math.min(sc.scrollHeight - high, y));
		};
		let frame = 0, over = false;
		const stop = (rest = true) => {
			if (over) return;
			over = true;
			cancelAnimationFrame(frame);
			hands.abort();
			if (!rest) return;
			view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "start", yMargin: down - this.room.top }) }); // (it keeps clear of the bar by itself)
			view.contentDOM.focus({ preventScroll: true });
			done();
		};
		if (calm) return stop(), stop;
		const near = Math.abs(end() - from) < 3 * high, OFF = near ? 0 : 430, ON = near ? 850 : 750, t0 = performance.now();
		for (const type of ["wheel", "pointerdown", "keydown"]) window.addEventListener(type, () => stop(), { signal: hands.signal, capture: true, passive: true });
		const step = () => {
			const t = performance.now() - t0;
			if (t >= OFF + ON) return stop();
			if (t < OFF) sc.scrollTop = from + 1.3 * high * (t / OFF) ** 3;
			else {
				const k = (t - OFF) / ON, to = end();
				sc.scrollTop = near ? from + (to - from) * (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2) : to - 1.5 * high * (1 - k) ** 3;
			}
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return stop;
	}
	/** How far into its note the cursor is, from 0 to 1. */
	get into(): number {
		const { at, doc } = this, n = at && this.story.scenes[at[0]].notes[at[1]];
		if (!n || n.from >= n.to) return 0;
		const a = doc.line(n.from + 1).from, b = doc.line(n.to).to;
		return b > a ? Math.max(0, Math.min(1, (this.view.state.selection.main.head - a) / (b - a))) : 0;
	}
	find(query: string): number {
		this.view.dispatch({ effects: setQuery.of(query) });
		return this.view.state.field(foundField).hits.length;
	}
	get hits(): { from: number; to: number }[] {
		return this.view.state.field(foundField).hits;
	}
	/** Go to the next place found, or the one before. Returns which it is, from 1. */
	next(d: 1 | -1, from?: number): number {
		const { hits } = this, sel = this.view.state.selection.main, at = from ?? (d > 0 ? sel.to : sel.from);
		if (!hits.length) return 0;
		let i = d > 0 ? hits.findIndex((h) => h.from >= at) : hits.length - 1 - [...hits].reverse().findIndex((h) => h.to <= at);
		if (i < 0 || i >= hits.length) i = d > 0 ? 0 : hits.length - 1;
		this.view.dispatch({ selection: EditorSelection.single(hits[i].from, hits[i].to), effects: EditorView.scrollIntoView(hits[i].from, { y: "center" }) });
		return i + 1;
	}
	/** Begin a comment on what is selected, or on the word at the cursor. */
	comment(): boolean {
		return !!wordsAt(this.view.state) && comment(this.view);
	}
	get canComment(): boolean {
		return !!wordsAt(this.view.state);
	}
	get said(): Map<number, Thread> {
		return this.view.state.field(saidField);
	}
	/** How many comments in some lines are still open. */
	openIn(from: number, to: number): number {
		const { said, doc } = this, ids = new Set<number>();
		if (said.size) for (let i = from; i < to; i++) for (const id of numbersIn(doc.line(i + 1).text)) if (said.get(id)?.done === false) ids.add(id);
		return ids.size;
	}
	redraw(): void {
		this.view.plugin(this.margins)?.measure();
	}
	/** Keep what is being written in the margins. */
	finish(): void {
		this.view.plugin(this.margins)?.finish();
	}
	get wordMarks(): number {
		return marksInText(this.view.state)?.count ?? 0;
	}
	takeWordMarks(): number {
		const got = marksInText(this.view.state);
		if (got) this.view.dispatch(got.spec);
		return got?.count ?? 0;
	}
	/** Where the notes in sight are on the screen. */
	places(): Map<string, Spot> {
		const { view, story, doc } = this, out = new Map<string, Spot>(), paper = view.contentDOM.getBoundingClientRect(), base = view.documentTop;
		const a = doc.lineAt(view.viewport.from).number - 1, z = doc.lineAt(view.viewport.to).number - 1;
		story.scenes.forEach((s, si) => {
			if (s.to - 1 < a || s.from > z) return;
			s.notes.forEach((n, ni) => {
				if (n.to - 1 < a || n.from > z || n.from === n.to) return;
				const top = base + view.lineBlockAt(doc.line(n.from + 1).from).top, foot = base + view.lineBlockAt(doc.line(n.to).from).bottom;
				out.set(si + "." + ni, { x: paper.left, y: top, w: paper.width, h: foot - top });
			});
		});
		return out;
	}
	replaceSelection(text: string): void {
		this.view.dispatch(this.view.state.replaceSelection(text), { userEvent: "input.paste" });
	}
	private sized(why: string): boolean {
		if (why) this.host.say(why);
		return true;
	}
	/** Make a scene's heading one size smaller or bigger. */
	size(scene: number, by: 1 | -1): string {
		return size(this.view, by, scene);
	}
	/** The scene somebody looking at the page is in: the one with the cursor if that is in sight, or else the one in the middle. */
	seeing(): number {
		const { view, doc, story } = this, r = view.scrollDOM.getBoundingClientRect(), base = view.documentTop;
		const b = view.lineBlockAt(view.state.selection.main.head), own = base + b.bottom > r.top + 90 && base + b.top < r.bottom - 130;
		if (own) return this.at?.[0] ?? -1;
		const mid = r.top + r.height * 0.45 - base;
		return mid < 0 ? -1 : noteAt(story, doc.lineAt(view.lineBlockAtHeight(mid).from).number - 1)?.[0] ?? -1;
	}
	/** A scene begins where the cursor is. */
	sceneHere(): void {
		const { state } = this.view, sel = state.selection.main, line = state.doc.lineAt(sel.head);
		if (headingOf(line.text)) return;
		const [a, b] = halves(line.text, sel.head - line.from);
		const note = noteAt(this.story, line.number - 1), n = note && note[1] >= 0 ? this.story.scenes[note[0]].notes[note[1]] : null;
		const edits: LineEdit[] = [], signs = "#".repeat((note && levelAfter(this.story, note[0])) ?? 2) + " ";
		// at the start of a note its mark goes under the new heading with it
		if (!a && n && n.from === line.number - 1 && n.mark >= 0) edits.push({ at: n.mark, del: 0, ins: [signs] });
		else edits.push({ at: line.number - 1, del: 1, ins: a ? [a, signs, b] : [signs, b] });
		const changes = state.changes(toChanges(state.doc, edits)), at = edits[0].at + (a ? 1 : 0);
		this.view.dispatch({ changes, selection: { anchor: changes.apply(state.doc).line(at + 1).to }, annotations: [whole.of(true), follow.of(true), isolateHistory.of("full")], userEvent: "loom", scrollIntoView: true });
		this.view.focus();
	}
	destroy(): void {
		this.view.destroy();
	}
}

/** For the tests: what can be tried without a window. */
export const parts = { setAlone, aloneIn, size, headLine, setup: [keeper, pending, storyField, aloneField, saidField, litField, draftField], pending, bringIn, partOf, settle, skipRight, remove, enter, toggle, step, copyOut, difference };

// How a Loom is kept in its note, and how its notes are split, joined and moved.
//
// The note's text IS the story: nothing is kept anywhere else. A paragraph is a line, a heading starts a scene, and a
// note begins at a small mark on a line of its own, which Obsidian doesn't show when reading:
//
//     %% comment 1: What is said about the words between %%c1%% and %%/c1%% (see loomcomments.ts) %%
//     # The story's title
//     ## A scene
//     %% note: Its title {sand} %%
//     A paragraph.
//     Another paragraph.
//     %% note %%
//     A note with no title.
//     ## Set aside %%aside%%
//     %% note: A passage that is not in the story %%
//     ...
//
// Everything that isn't one of these is somebody's text and is never touched. Every change below is a list of edits of
// whole lines, so what it leaves alone stays exactly as it was, letter for letter.
import type { ChangeSpec, Text } from "@codemirror/state";
import { readComment, numbersIn } from "./loomcomments";
import { levelAfter, nestOf } from "./loomnest";

export interface LoomNote {
	/** The line of its mark, or -1: the first note of a scene needs none. Lines count from 0 here. */
	mark: number;
	/** Its text: the lines from `from` up to but not including `to`. */
	from: number;
	to: number;
	title: string;
	color: string;
}
export interface LoomScene {
	/** The line of its heading, or -1 for what stands before the first one. */
	head: number;
	level: number;
	name: string;
	/** The place for passages cut from the story. */
	aside: boolean;
	notes: LoomNote[];
	/** All its lines, heading included. */
	from: number;
	to: number;
}
export interface Story {
	/** Lines before the story: the note's properties, and its comments. */
	front: number;
	/** The line of the story's title ("# Title" before anything else), or -1. */
	title: number;
	name: string;
	scenes: LoomScene[];
	lines: number;
}

export const LOOM_COLORS = ["coral", "peach", "sand", "mint", "sage", "fog", "storm", "dusk", "blossom", "clay", "chalk"];
/** A heading; "##" alone is one whose name is empty, and "#" alone is somebody about to type a tag. */
const HEAD = /^(#{1,6})[ \t](.*)$|^(#{2,6})$/;
export const ASIDE = /[ \t]?%%[ \t]*aside[ \t]*%%[ \t]*$/;
const MARK = new RegExp(`^%%[ \\t]*note[ \\t]*(?::[ \\t]*(.*?)[ \\t]*)?(?:\\{(${LOOM_COLORS.join("|")}|none)\\}[ \\t]*)?%%[ \\t]*$`);

export interface Heading { level: number; name: string; aside: boolean; /** Where the name starts. */ at: number }
export function headingOf(line: string): Heading | null {
	if (line.charCodeAt(0) !== 35) return null;
	const m = HEAD.exec(line);
	if (!m) return null;
	if (m[3]) return { level: m[3].length, name: "", aside: false, at: line.length };
	const aside = ASIDE.exec(m[2]);
	const name = aside ? m[2].slice(0, aside.index) : m[2];
	return { level: m[1].length, name: name.trim(), aside: !!aside, at: line.length - m[2].length };
}
export function markOf(line: string): { title: string; color: string } | null {
	if (line.charCodeAt(0) !== 37) return null;
	const m = MARK.exec(line);
	return m && { title: m[1] ?? "", color: m[2] && m[2] !== "none" ? m[2] : "" };
}
/** A title is one line and can't hold the sign that ends the mark. */
export function cleanTitle(title: string): string {
	return title.replace(/\s+/g, " ").replace(/%{2,}/g, "%").replace(/%$/, "％").trim();
}
export function writeMark(title: string, color: string): string {
	const t = cleanTitle(title);
	// a title that itself ends in "{sand}" is followed by "{none}", so it isn't read as a colour
	const c = color || (/\{[a-z]+\}$/.test(t) ? "none" : "");
	return `%% note${t ? ": " + t : ""}${c ? ` {${c}}` : ""} %%`;
}

type Lines = { length: number; at(i: number): string };
export const linesOf = (doc: Text): Lines => ({ length: doc.lines, at: (i) => doc.line(i + 1).text });

const blank = (s: string) => !/\S/.test(s);

export function readStory(doc: Text): Story {
	const all: string[] = [];
	for (const it = doc.iterLines(); !it.next().done; ) all.push(it.value);
	return readLines(all);
}

export function readLines(all: string[]): Story {
	let front = 0;
	if (/^---[ \t]*$/.test(all[0] ?? "")) {
		for (let i = 1; i < all.length; i++) if (/^---[ \t]*$/.test(all[i])) { front = i + 1; break; }
	}
	while (front < all.length && readComment(all[front])) front++;
	const story: Story = { front, title: -1, name: "", scenes: [], lines: all.length };
	let i = front;
	while (i < all.length && blank(all[i])) i++;
	const first = i < all.length ? headingOf(all[i]) : null;
	if (first && first.level === 1 && !first.aside) {
		story.title = i;
		story.name = first.name;
		i++;
	} else i = front;

	let scene: LoomScene = { head: -1, level: 0, name: "", aside: false, notes: [], from: i, to: i };
	let note: LoomNote | null = null;
	const endNote = (at: number) => {
		if (note) note.to = at;
		note = null;
	};
	const endScene = (at: number) => {
		endNote(at);
		scene.to = at;
		// lines before the first mark that hold nothing are only space under the heading
		const n = scene.notes[0];
		if (n && n.mark < 0 && scene.notes.length > 1 && all.slice(n.from, n.to).every(blank)) scene.notes.shift();
		if (scene.head < 0 && scene.notes.every((x) => x.mark < 0 && all.slice(x.from, x.to).every(blank)) && at < all.length) return;
		story.scenes.push(scene);
	};
	for (; i < all.length; i++) {
		const line = all[i], h = headingOf(line);
		if (h) {
			endScene(i);
			scene = { head: i, level: h.level, name: h.name, aside: h.aside, notes: [], from: i, to: i + 1 };
			continue;
		}
		const m = markOf(line);
		if (m) {
			endNote(i);
			scene.notes.push((note = { mark: i, from: i + 1, to: i + 1, ...m }));
		} else if (!note) scene.notes.push((note = { mark: -1, from: i, to: i + 1, title: "", color: "" }));
	}
	endScene(all.length);
	return story;
}

/** The note a line belongs to, as [scene, note]; a heading or the space under it has no note (-1). */
export function noteAt(story: Story, line: number): [number, number] | null {
	for (let s = 0; s < story.scenes.length; s++) {
		const sc = story.scenes[s];
		if (line < sc.from || line >= sc.to) continue;
		for (let n = 0; n < sc.notes.length; n++) {
			const it = sc.notes[n];
			if (line < it.to && line >= (it.mark < 0 ? it.from : it.mark)) return [s, n];
		}
		return [s, -1];
	}
	return null;
}

// --- edits of whole lines ---

/** Take `del` lines away at line `at`, and put these in their place. */
export interface LineEdit { at: number; del: number; ins: string[] }

/** Edits of whole lines, in any order and never overlapping, as changes of the document. */
export function toChanges(doc: Text, edits: LineEdit[]): ChangeSpec[] {
	const sorted = edits.filter((e) => e.del || e.ins.length).map((e) => ({ ...e })).sort((a, b) => a.at - b.at || a.del - b.del);
	const merged: LineEdit[] = [];
	for (const e of sorted) {
		const last = merged[merged.length - 1];
		if (last && last.at + last.del > e.at) throw new Error("Loom: edits overlap");
		if (last && last.at + last.del === e.at) {
			last.del += e.del;
			last.ins = last.ins.concat(e.ins);
		} else merged.push(e);
	}
	const n = doc.lines;
	return merged.map(({ at, del, ins }) => {
		if (at + del < n) return { from: doc.line(at + 1).from, to: doc.line(at + del + 1).from, insert: ins.map((l) => l + "\n").join("") };
		if (at === 0) return { from: 0, to: doc.length, insert: ins.join("\n") };
		return { from: doc.line(at).to, to: doc.length, insert: ins.map((l) => "\n" + l).join("") };
	});
}

/** One document change per edit, and the line (in the new document) worth looking at after it. */
export interface Move { edits: LineEdit[]; line: number }

const top = (n: LoomNote) => (n.mark < 0 ? n.from : n.mark);
const slice = (all: Lines, from: number, to: number) => {
	const out: string[] = [];
	for (let i = from; i < to; i++) out.push(all.at(i));
	return out;
};
/** A note's lines with its mark, as they have to be written when it stands somewhere else. */
const whole = (all: Lines, n: LoomNote) => [n.mark < 0 ? writeMark("", "") : all.at(n.mark), ...(n.from === n.to ? [""] : slice(all, n.from, n.to))];
/** Where a line of the old document is after the edits. */
const shifted = (edits: LineEdit[], line: number) => line + edits.reduce((d, e) => (e.at < line || (e.at === line && !e.del) ? d + e.ins.length - e.del : d), 0);

/** The edits that put lines in as note `at` of a scene, between two notes or at either end; the lines come first. */
function insertion(scene: LoomScene, all: Lines, at: number, lines: string[]): LineEdit[] {
	const next = scene.notes[at], first = scene.notes[0];
	// an empty first note without a mark would be taken for space under the heading, once another follows it
	if (!next) return [{ at: scene.to, del: 0, ins: lines }, ...(first && first.mark < 0 && slice(all, first.from, first.to).every(blank) ? [{ at: first.from, del: 0, ins: [writeMark("", "")] }] : [])];
	// what was the first note had its heading to begin it, and now needs a mark
	return [{ at: top(next), del: 0, ins: next.mark < 0 ? [...lines, writeMark("", "")] : lines }];
}
/** A scene's one empty line, there only to be written on. */
const unwritten = (s: LoomScene, all: Lines) => s.notes.length === 1 && s.notes[0].mark < 0 && s.notes[0].to - s.notes[0].from === 1 && !all.at(s.notes[0].from);

/** Move a note to stand before note `to` of another scene, or of its own (counted as they stand now; the end is notes.length). */
export function moveNote(story: Story, all: Lines, from: [number, number], to: [number, number]): Move | null {
	const src = story.scenes[from[0]], n = src?.notes[from[1]], dst = story.scenes[to[0]];
	if (!n || !dst || to[1] > dst.notes.length) return null;
	if (src === dst && (to[1] === from[1] || to[1] === from[1] + 1)) return null;
	const lines = whole(all, n);
	const cut: LineEdit = { at: top(n), del: n.to - top(n), ins: [] };
	const puts = src !== dst && unwritten(dst, all) ? [{ at: dst.notes[0].from, del: 1, ins: lines }] : insertion(dst, all, to[1], lines);
	const edits = [cut, ...puts], put = puts[0];
	return { edits, line: put.at + edits.reduce((d, e) => (e !== put && e.at < put.at ? d + e.ins.length - e.del : d), 0) + 1 };
}

/** Out of the story, but kept: to the end of "Set aside", which is made if there is none. */
export function setAside(story: Story, all: Lines, from: [number, number]): Move | null {
	const s = story.scenes.findIndex((x) => x.aside);
	if (s === from[0]) return null;
	if (s >= 0) return moveNote(story, all, from, [s, story.scenes[s].notes.length]);
	const n = story.scenes[from[0]]?.notes[from[1]];
	if (!n) return null;
	const cut: LineEdit = { at: top(n), del: n.to - top(n), ins: [] };
	return { edits: [cut, { at: story.lines, del: 0, ins: ["## Set aside %%aside%%", ...whole(all, n)] }], line: story.lines - cut.del + 2 };
}

/** Move a scene, with its heading and the sections inside it, to stand before scene `to` (counted as they stand now). */
export function moveScene(story: Story, all: Lines, from: number, to: number): Move | null {
	const src = story.scenes[from], end = nestOf(story).end[from], foot = story.scenes[end - 1]?.to;
	if (!src || src.head < 0 || (to >= from && to <= end) || to < 0 || to > story.scenes.length) return null;
	const next = story.scenes[to];
	// writing without a heading would run on from the scene put before it
	if (next && next.head < 0) return null;
	const at = next ? next.from : story.lines;
	const cut: LineEdit = { at: src.from, del: foot - src.from, ins: [] };
	const edits = [cut, { at, del: 0, ins: slice(all, src.from, foot) }];
	// with no title above it, a "#" that comes to stand first would be read as the story's title
	const second = story.scenes[end];
	if (story.title < 0 && to === 0 && src.level === 1) for (const s of story.scenes.slice(from, end)) s.level < 6 && (edits[1].ins[s.head - src.from] = "#" + edits[1].ins[s.head - src.from]);
	else if (story.title < 0 && from === 0 && second?.level === 1) edits.push({ at: second.head, del: 1, ins: ["#" + all.at(second.head)] });
	return { edits, line: at - (src.from < at ? cut.del : 0) };
}

/** A new empty note, before note `at` of a scene (or at its end). */
export function addNote(story: Story, all: Lines, at: [number, number]): Move | null {
	const scene = story.scenes[at[0]];
	if (!scene) return null;
	if (!scene.notes.length) return { edits: [{ at: scene.to, del: 0, ins: [""] }], line: scene.to };
	const edits = insertion(scene, all, at[1], [writeMark("", ""), ""]);
	return { edits, line: edits[0].at + edits.slice(1).reduce((d, e) => d + e.ins.length, 0) + 1 };
}

/** A new empty scene, before scene `at` (or at the end). */
export function addScene(story: Story, at: number, name: string): Move | null {
	const next = story.scenes[at];
	if (next && next.head < 0) return null;
	const line = next ? next.from : story.lines;
	// where sections stand in each other it goes beside the one it is put at
	const beside = nestOf(story).nested ? (next && !next.aside ? next : story.scenes[at - 1])?.level : 0;
	const level = beside || story.scenes.find((s) => s.head >= 0 && !s.aside && s.level > 1)?.level || 2;
	return { edits: [{ at: line, del: 0, ins: ["#".repeat(level) + " " + cleanTitle(name), ""] }], line };
}

/** Join a note to the one before it in its scene. Two titles become one: a title is somebody's writing too. */
export function joinNote(story: Story, all: Lines, at: [number, number]): Move | null {
	const scene = story.scenes[at[0]], b = scene?.notes[at[1]], a = scene?.notes[at[1] - 1];
	if (!a || !b) return null;
	const edits: LineEdit[] = [];
	const title = a.title && b.title ? `${a.title} / ${b.title}` : a.title || b.title;
	const color = a.color || b.color;
	if (title !== a.title || color !== a.color) edits.push({ at: top(a), del: a.mark < 0 ? 0 : 1, ins: [writeMark(title, color)] });
	// an empty note is a single empty line, only there to be written on
	const empty = (n: LoomNote) => n.to - n.from === 1 && !all.at(n.from);
	let del = 1, from = b.mark;
	if (empty(b) && a.to > a.from) del = 2;
	else if (empty(a)) { from = a.from; del = 1 + b.mark - a.from; }
	if (b.mark < 0) return null;
	edits.push({ at: from, del, ins: [] });
	return { edits, line: shifted(edits, empty(b) && a.to > a.from ? a.to - 1 : b.from) };
}

export function setTitle(story: Story, at: [number, number], title: string, color?: string): LineEdit[] {
	const n = story.scenes[at[0]]?.notes[at[1]];
	if (!n) return [];
	const t = cleanTitle(title), c = color ?? n.color;
	if (t === n.title && c === n.color) return [];
	if (n.mark < 0) return [{ at: n.from, del: 0, ins: [writeMark(t, c)] }];
	return [{ at: n.mark, del: 1, ins: [writeMark(t, c)] }];
}

export function renameScene(story: Story, all: Lines, at: number, name: string): LineEdit[] {
	const s = story.scenes[at], c = s ? numbersIn(s.name)[0] : 0;
	// a comment on the name is about the new one now
	const bare = cleanTitle(name), t = c && bare ? `%%c${c}%%${bare}%%/c${c}%%` : bare;
	if (!s || t === s.name) return [];
	if (s.head < 0) return [{ at: s.from, del: 0, ins: ["## " + t] }];
	const line = all.at(s.head), mark = s.aside ? ASIDE.exec(line)?.[0] ?? "" : "";
	return [{ at: s.head, del: 1, ins: ["#".repeat(s.level) + " " + t + mark] }];
}

/** Give the text a part begins with, before its first section, a heading of its own. */
export function nameOpening(story: Story, at: number, name: string): LineEdit[] {
	const s = story.scenes[at], t = cleanTitle(name);
	return s && s.head >= 0 && t ? [{ at: s.head + 1, del: 0, ins: ["#".repeat(levelAfter(story, at) ?? s.level + 1) + " " + t] }] : [];
}

/** Begin a note at every paragraph that doesn't begin one yet. */
export function cutAtParagraphs(story: Story, all: Lines): LineEdit[] {
	const out: LineEdit[] = [];
	for (const s of story.scenes) {
		if (s.aside) continue;
		for (const n of s.notes) {
			let begun = false;
			for (let i = n.from; i < n.to; i++) {
				if (blank(all.at(i))) continue;
				if (begun) out.push({ at: i, del: 0, ins: [writeMark("", "")] });
				begun = true;
			}
		}
	}
	return out;
}

/** Take away the marks that say nothing: a note with a title or a colour keeps its place. */
export function cutAtHeadings(story: Story): LineEdit[] {
	const out: LineEdit[] = [];
	for (const s of story.scenes) if (!s.aside) s.notes.forEach((n, i) => i && n.mark >= 0 && !n.title && !n.color && out.push({ at: n.mark, del: 1, ins: [] }));
	return out;
}

export const countWords = (s: string): number => s.match(/[\p{L}\p{N}]+(?:['’\-‐‑][\p{L}\p{N}]+)*/gu)?.length ?? 0;
/** "* * *", "***", "---", "#", "~": a line that only parts two passages. */
export const isOrnament = (s: string): boolean => /^\s*\\?(?:(?:\\?[*•·~⁂❦※◆]\s*){1,}|[-–—_](?:\s*[-–—_]){2,}\s*|#(?:\s*#){0,2}\s*)$/.test(s);

/** Begin a new note at a place in the text. Inside a paragraph, that is also where a new paragraph begins. */
export function splitAt(story: Story, doc: Text, pos: number, halves: (line: string, at: number) => [string, string]): { changes: ChangeSpec[]; pos: number } | null {
	let line = doc.lineAt(pos);
	const at = noteAt(story, line.number - 1);
	if (!at || at[1] < 0) return null;
	const n = story.scenes[at[0]].notes[at[1]], mark = writeMark("", "");
	let col = pos - line.from;
	// the space between two sentences stays with the first
	while (col > 0 && col < line.length && /\s/.test(line.text[col])) col++;
	if (col === line.length && line.length && line.number < n.to) {
		line = doc.line(line.number + 1);
		col = 0;
	}
	if (col === 0 && (line.length || line.number < n.to)) {
		if (line.number - 1 === n.from) return null;
		return { changes: [{ from: line.from, insert: mark + "\n" }], pos: line.from + mark.length + 1 };
	}
	if (col === line.length) return { changes: [{ from: line.to, insert: "\n" + mark + "\n" }], pos: line.to + mark.length + 2 };
	const [a, b] = halves(line.text, col);
	const insert = `${a}\n${mark}\n${b}`;
	return { changes: [{ from: line.from, to: line.to, insert }], pos: line.from + insert.length - b.length };
}

/** Take a note out for good. What it held can only come back by undo. */
export function removeNote(story: Story, at: [number, number]): Move | null {
	const n = story.scenes[at[0]]?.notes[at[1]];
	if (!n) return null;
	return { edits: [{ at: top(n), del: n.to - top(n), ins: [] }], line: Math.max(0, top(n) - 1) };
}
/** Take a scene's heading away, so that its notes follow the ones above. */
export function joinScene(story: Story, at: number): LineEdit[] {
	const s = story.scenes[at], first = s?.notes[0];
	if (!s || s.head < 0 || s.aside || at === 0) return [];
	// the first of its notes began at the heading, and needs a mark now
	return [{ at: s.head, del: 1, ins: first && first.mark < 0 ? [writeMark("", "")] : [] }];
}

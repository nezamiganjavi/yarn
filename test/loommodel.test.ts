import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import * as M from "../src/loommodel";
import { nestOf } from "../src/loomnest";

// a small random generator that can be told where to start, so a failure can be played again
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = <T>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];

let count = 0;
/** Made-up lines, each one different, with everything that might look like a mark but isn't. */
const LINE = (r: () => number) => {
	const n = ++count;
	return pick(r, [`Line ${n}.`, `Line ${n}.`, `Line ${n}.`, "", " ", `  %% note %% ${n}`, `%% note to self ${n} %%`, `%%comment ${n}%%`, `#tag${n}`, `* * * ${n}`, "* * *", `- ${n}`, `“${n}?” # no`, `%% ${n}`, `\t${n} `]);
};
function storyText(r: () => number): string {
	const out: string[] = [];
	if (r() < 0.3) out.push("---", "tags: x", `n: ${++count}`, "---");
	if (r() < 0.2) out.push("");
	if (r() < 0.6) out.push(`# Title ${++count}`);
	for (let i = 0, n = Math.floor(r() * 14); i < n; i++) {
		const k = r();
		if (k < 0.2) out.push(`${pick(r, ["##", "##", "###", "#"])} Scene ${++count}`);
		else if (k < 0.25) out.push("## ");
		else if (k < 0.45) out.push(M.writeMark(r() < 0.5 ? `T${++count}` : "", pick(r, ["", "", "sand"])));
		else out.push(LINE(r));
	}
	if (r() < 0.3) out.push("## Set aside %%aside%%", "%% note %%", LINE(r));
	return out.join("\n");
}
const apply = (doc: Text, edits: M.LineEdit[]) => ChangeSet.of(M.toChanges(doc, edits), doc.length).apply(doc);
const isMark = (l: string) => !!M.markOf(l);
/** Every line that is somebody's writing, in order. */
const writing = (doc: Text) => doc.toString().split("\n").filter((l) => !isMark(l));
const sorted = (a: string[]) => [...a].sort();
const noteText = (all: string[], n: M.LoomNote) => all.slice(n.from, n.to).join("\n");
const notesOf = (doc: Text) => {
	const all = doc.toString().split("\n");
	return M.readStory(doc).scenes.map((s) => s.notes.map((n) => ({ text: noteText(all, n), title: n.title, color: n.color })));
};

test("marks are read back as they were written", () => {
	for (const t of ["", "The gate", "A {sand}", "{coral}", "100%", "a %% b", "%%", " x ", "It’s: a colon", "{none}", "note", "50% {fog}"]) {
		for (const c of ["", "sand", "fog"]) {
			const m = M.markOf(M.writeMark(t, c));
			assert.deepEqual(m, { title: M.cleanTitle(t), color: c }, `${t}|${c}`);
		}
	}
	assert.equal(M.markOf("%% note to self: fix this %%"), null);
	assert.equal(M.markOf("%% notes %%"), null);
	assert.equal(M.markOf(" %% note %%"), null);
	assert.equal(M.markOf("%% note %% and text"), null);
	assert.equal(M.headingOf("#tag"), null);
	assert.equal(M.headingOf("#"), null);
	assert.equal(M.headingOf("##")!.level, 2);
	assert.deepEqual(M.headingOf("## Set aside %%aside%%"), { level: 2, name: "Set aside", aside: true, at: 3 });
});

test("a story is read as it is written", () => {
	const s = M.readLines(["---", "a: 1", "---", "# Half", "## One", "a", "%% note: B {sand} %%", "b", "b2", "## Two", "", "%% note %%", "c", "## Set aside %%aside%%", "%% note %%", "x"]);
	assert.equal(s.front, 3);
	assert.equal(s.name, "Half");
	assert.deepEqual(s.scenes.map((x) => [x.name, x.notes.length, x.aside]), [["One", 2, false], ["Two", 1, false], ["Set aside", 1, true]]);
	assert.deepEqual(M.noteAt(s, 8), [0, 1]);
	assert.deepEqual(M.noteAt(s, 6), [0, 1]);
	assert.deepEqual(M.noteAt(s, 9), [1, -1]);
	assert.deepEqual(M.noteAt(s, 10), [1, -1]);
	assert.equal(M.noteAt(s, 3), null);
	assert.equal(M.readLines([""]).scenes.length, 1);
	assert.equal(M.readLines(["# T", "", "## S", "x"]).scenes.length, 1);
	assert.equal(M.readLines(["---", "never closed"]).front, 0);
});

test("every line belongs to one place, in any text", () => {
	const r = rng(7);
	for (let k = 0; k < 4000; k++) {
		const all = storyText(r).split("\n"), s = M.readLines(all);
		let at = s.title >= 0 ? s.title + 1 : s.front;
		for (const sc of s.scenes) {
			for (let i = at; i < sc.from; i++) assert.ok(!all[i].trim(), "only empty lines lie outside scenes");
			at = sc.head >= 0 ? sc.head + 1 : sc.from;
			sc.notes.forEach((n, i) => {
				const top = n.mark < 0 ? n.from : n.mark;
				if (i) assert.equal(top, at);
				else for (let x = at; x < top; x++) assert.ok(!all[x].trim());
				if (n.mark >= 0) assert.equal(n.from, n.mark + 1);
				at = n.to;
			});
			assert.equal(at, sc.to);
		}
		if (s.scenes.length) assert.equal(at, all.length);
	}
});

test("moving, joining, splitting off and setting aside never lose or change a line", () => {
	const r = rng(42);
	let done = 0;
	for (let k = 0; k < 6000; k++) {
		let doc = Text.of(storyText(r).split("\n"));
		for (let step = 0; step < 5; step++) {
			const story = M.readStory(doc), all = M.linesOf(doc), was = notesOf(doc);
			const si = Math.floor(r() * story.scenes.length), sc = story.scenes[si];
			const ni = Math.floor(r() * (sc.notes.length || 1));
			const before = writing(doc);
			const kind = pick(r, ["note", "note", "scene", "aside", "join", "add", "scene+", "title", "para", "head"]);
			const why = `${kind} seed step ${k}/${step}\n${doc.toString()}`;
			let next: Text;
			if (kind === "note" || kind === "aside") {
				const di = Math.floor(r() * story.scenes.length), to = Math.floor(r() * (story.scenes[di].notes.length + 1));
				const m = kind === "aside" ? M.setAside(story, all, [si, ni]) : M.moveNote(story, all, [si, ni], [di, to]);
				if (!m) continue;
				next = apply(doc, m.edits);
				const extra = kind === "aside" && !story.scenes.some((x) => x.aside) ? ["## Set aside %%aside%%"] : [];
				const hollow = sc.notes[ni].from === sc.notes[ni].to ? [""] : [];
				// (the one empty line of a scene nobody has written in yet makes room for it)
				const dst = kind === "note" ? story.scenes[di] : story.scenes.find((x) => x.aside), d0 = dst?.notes[0];
				const room = dst !== sc && dst?.notes.length === 1 && d0!.mark < 0 && noteText(doc.toString().split("\n"), d0!) === "" && d0!.to - d0!.from === 1;
				assert.deepEqual(sorted([...writing(next), ...(room ? [""] : [])]), sorted([...before, ...extra, ...hollow]), why);
				// the note is where it was put, whole, and every other note is in its old order
				const want = was.map((a) => a.slice()), [it] = want[si].splice(ni, 1);
				if (kind === "note") want[di].splice(di === si && to > ni ? to - 1 : to, 0, it);
				else if (story.scenes.some((x) => x.aside)) want[story.scenes.findIndex((x) => x.aside)].push(it);
				else want.push([it]);
				if (room) want[story.scenes.indexOf(dst!)] = [it];
				// (empty lines right under a heading count as a note only while nothing else is there)
				const flat = (a: typeof want) => a.flat().filter((n) => n.text.trim() || n.title || n.color).map((n) => n.text + "|" + n.title + "|" + n.color);
				assert.deepEqual(flat(notesOf(next)), flat(want), why);
				// the line it says to look at is the note's own first
				const now = M.readStory(next), at = M.noteAt(now, m.line)!;
				assert.equal(noteText(next.toString().split("\n"), now.scenes[at[0]].notes[at[1]]), it.text, why);
				assert.equal(now.scenes[at[0]].notes[at[1]].from, m.line, why);
			} else if (kind === "scene") {
				const to = Math.floor(r() * (story.scenes.length + 1));
				const m = M.moveScene(story, all, si, to);
				if (!m) continue;
				next = apply(doc, m.edits);
				// (a "#" may become a "##", so as not to be taken for the title)
				const level = (a: string[]) => sorted(a.map((l) => l.replace(/^#{1,6} Scene/, "Scene")));
				assert.deepEqual(level(writing(next)), level(before), why);
				const names = story.scenes.map((x) => x.name);
				// (what stands inside it goes along)
				const size = nestOf(story).end[si] - si, block = names.splice(si, size), [it] = block;
				names.splice(to > si ? to - size : to, 0, ...block);
				assert.deepEqual(M.readStory(next).scenes.map((x) => x.name).filter(Boolean), names.filter(Boolean), why);
				assert.equal(M.headingOf(next.line(m.line + 1).text)!.name, it, why);
			} else if (kind === "join") {
				const m = M.joinNote(story, all, [si, ni]);
				if (!m) continue;
				next = apply(doc, m.edits);
				const a = writing(next).filter(Boolean), b = before.filter(Boolean);
				assert.deepEqual(a, b, why);
				const j = notesOf(next).flat().map((n) => n.title).join("/"), w = was.flat().map((n) => n.title).filter(Boolean);
				for (const t of w) assert.ok(j.includes(t), "a title was lost: " + why);
				assert.equal(notesOf(next).flat().length, was.flat().length - 1, why);
			} else if (kind === "add") {
				const at = Math.floor(r() * (sc.notes.length + 1));
				const m = M.addNote(story, all, [si, at])!;
				next = apply(doc, m.edits);
				assert.deepEqual(sorted(writing(next)), sorted([...before, ""]), why);
				assert.equal(next.line(m.line + 1).text, "", why);
				const now = M.readStory(next), p = M.noteAt(now, m.line)!;
				if (sc.notes.length) {
					assert.equal(now.scenes[p[0]].notes[p[1]].from, m.line, why);
					// and joining it again puts everything back
					const back = p[1] ? M.joinNote(now, M.linesOf(next), p) : null;
					const hollow = at > 0 && sc.notes[at - 1].from === sc.notes[at - 1].to;
					if (back && !hollow) assert.deepEqual(writing(apply(next, back.edits)), before, why);
				}
			} else if (kind === "scene+") {
				const m = M.addScene(story, Math.floor(r() * (story.scenes.length + 1)), "New");
				if (!m) continue;
				next = apply(doc, m.edits);
				assert.equal(M.headingOf(next.line(m.line + 1).text)!.name, "New", why);
				assert.equal(writing(next).length, before.length + 2, why);
			} else if (kind === "title") {
				if (!sc.notes[ni]) continue;
				next = apply(doc, M.setTitle(story, [si, ni], `Named ${k}/${step}`, "fog"));
				assert.deepEqual(writing(next), before, why);
				const n = notesOf(next).flat().find((x) => x.title === `Named ${k}/${step}`)!;
				assert.equal(n.text, was[si][ni].text, why);
			} else {
				next = apply(doc, kind === "para" ? M.cutAtParagraphs(story, all) : M.cutAtHeadings(story));
				assert.deepEqual(writing(next), before, why);
			}
			doc = next;
			done++;
		}
	}
	assert.ok(done > 12000, String(done));
});

test("deleting a note takes that note alone, and taking a heading away keeps its text", () => {
	const r = rng(77);
	let done = 0;
	for (let k = 0; k < 4000; k++) {
		const doc = Text.of(storyText(r).split("\n")), all = doc.toString().split("\n"), story = M.readStory(doc), was = notesOf(doc);
		const si = Math.floor(r() * story.scenes.length), sc = story.scenes[si], ni = Math.floor(r() * (sc?.notes.length ?? 0));
		if (sc?.notes[ni]) {
			const n = sc.notes[ni], next = apply(doc, M.removeNote(story, [si, ni])?.edits ?? []);
			const gone = all.slice(n.from, n.to).filter((l) => !isMark(l));
			const left = writing(next), want = [...all.slice(0, n.from), ...all.slice(n.to)].filter((l) => !isMark(l));
			assert.deepEqual(left.filter(Boolean), want.filter(Boolean), JSON.stringify([k, all, si, ni]));
			assert.ok(left.length + gone.length >= all.filter((l) => !isMark(l)).length);
			done++;
		}
		if (sc && sc.head >= 0 && si && !sc.aside) {
			const next = apply(doc, M.joinScene(story, si));
			assert.deepEqual(writing(next).filter(Boolean), all.filter((l, i) => i !== sc.head && !isMark(l)).filter(Boolean), JSON.stringify([k, all, si]));
			assert.equal(notesOf(next).flat().map((x) => x.title).filter(Boolean).length, was.flat().map((x) => x.title).filter(Boolean).length);
		}
	}
	assert.ok(done > 1500, String(done));
});

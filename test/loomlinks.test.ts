import assert from "node:assert/strict";
import { test } from "node:test";
import * as L from "../src/loomlinks";
import { readComment } from "../src/loomcomments";

test("a comment that is only a link is the note, and any other has links in it", () => {
	assert.equal(L.noteOf(" [[Ropes]] "), "Ropes");
	assert.equal(L.noteOf("[[Sea/Ropes#Knots|knots]]"), "Sea/Ropes#Knots");
	for (const t of ["see [[Ropes]]", "[[A]] [[B]]", "Ropes", "", "[[]]", "[[a\nb]]"]) assert.equal(L.noteOf(t), "", t);
	assert.deepEqual(L.bitsOf("see [[Sea/Ropes]] and [[B|the other]]."), [{ text: "see ", link: "" }, { text: "Ropes", link: "Sea/Ropes" }, { text: " and ", link: "" }, { text: "the other", link: "B" }, { text: ".", link: "" }]);
	assert.equal(L.nameIn("Sea/Ropes.md#Knots"), "Ropes, Knots");
	assert.equal(L.nameIn("Ropes#^a1"), "Ropes");
});

test("a note reads as plain words", () => {
	assert.equal(L.readable("---\ntags: [x]\n---\n\n# Knots\n\nA **rope**, see [[Sea/Cleat]] or [[B|this]].\n\n\n- [ ] one\n- two %%hidden%%\n> said\n![[p.png]]\n[site](https://x.y)"), "Knots\n\nA rope, see Cleat or this.\n\n• one\n• two\nsaid\n\nsite");
	assert.equal(L.bodyOf("---\n---\nx"), "x");
	assert.equal(L.bodyOf("no --- here\n---\nx"), "no --- here\n---\nx");
	assert.equal(L.startOf("one two three", 9), "one two");
});

test("for Word, the comments say what their notes say, and nothing else changes", () => {
	const story = "---\nloom: true\n---\n%% comment 1 done (A, 2026-12-31 14:05): [[Ropes]] %%\n%% reply 1 (B): see [[Sea/Cleat]] %%\n%% comment 2: 100\\% plain %%\n%% comment 3: [[Gone]] %%\n# T\nA %%c1%%rope%%/c1%% and [[Ropes]].";
	assert.deepEqual(L.notesIn(story), ["Ropes", "Gone"]);
	const out = L.spellOut(story, new Map([["Ropes", "50% *hemp*\n\ntwo"]])).split("\n"), was = story.split("\n");
	assert.equal(readComment(out[3])!.text, "Ropes\n50% hemp\n\ntwo");
	assert.deepEqual([readComment(out[3])!.done, readComment(out[3])!.who], [true, "A"]);
	assert.equal(readComment(out[4])!.text, "see Cleat");
	assert.equal(readComment(out[6])!.text, "Gone");
	for (const i of [0, 1, 2, 5, 7, 8]) assert.equal(out[i], was[i]);
	assert.match(readComment(L.spellOut(story, new Map([["Ropes", "word ".repeat(2000)]])).split("\n")[3])!.text, /word …$/);
});

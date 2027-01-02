import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import * as M from "../src/loommodel";
import * as N from "../src/loomnest";
import { parts } from "../src/loompage";

const at = (...lines: string[]) => M.readLines(lines);
const STORY = ["# Tea", "## Morning", "Steam.", "### Kettle", "a", "#### Lid", "b", "### Cup", "c", "## Evening", "### Lamp", "d", "## Set aside %%aside%%", "%% note %%", "e"];

test("what stands in what is read from the size of the headings", () => {
	const n = N.nestOf(at(...STORY));
	assert.deepEqual(n.up, [-1, 0, 1, 0, -1, 4, -1]);
	assert.deepEqual(n.depth, [0, 1, 2, 1, 0, 1, 0]);
	assert.deepEqual(n.end, [4, 3, 3, 4, 6, 6, 7]);
	assert.deepEqual(N.inside(n, -1), [0, 4, 6]);
	assert.deepEqual(N.inside(n, 0), [1, 3]);
	// a part shows what is in it, a section without sections what is beside it
	assert.deepEqual([0, 1, 2, 3, 4, 5, 6, -1].map((s) => N.rowFor(n, s)), [0, 1, 1, 0, 4, 4, -1, -1]);
});

test("headings of one size, text before the first one and Set aside hold nothing", () => {
	for (const s of [at("## A", "a", "## B", "b"), at("before", "### A", "a", "### B"), at("## A", "## Set aside %%aside%%", "%% note %%", "### B", "b"), at("### A", "## B")])
		assert.ok(!N.nestOf(s).nested);
});

const press = (doc: string, line: number, by: 1 | -1): string => {
	let state = EditorState.create({ doc, extensions: parts.setup });
	state = state.update({ selection: { anchor: state.doc.line(line).to } }).state;
	const view = { get state() { return state; }, dispatch: (t: object) => (state = state.update(t).state) } as unknown as EditorView;
	const did = parts.size(view, by);
	assert.equal(did, state.doc.toString() !== doc);
	if (did) assert.equal(state.doc.lineAt(state.selection.main.head).number, line);
	return state.doc.toString();
};
test("a heading gets smaller or bigger by one sign, and only where that means something", () => {
	const flat = "# Tea\n## One\na\n## Two\nb\n## Three\nc";
	assert.equal(press(flat, 4, 1), flat.replace("## Two", "### Two"));
	assert.equal(press(flat, 2, -1), flat.replace("## One", "# One"));
	// nothing above the first to stand in, and no two steps at once
	assert.equal(press(flat, 2, 1), flat);
	const deep = flat.replace("## Two", "### Two");
	assert.equal(press(deep, 4, 1), deep);
	assert.equal(press(deep, 4, -1), flat);
	// neither the title nor plain text nor Set aside has a size
	assert.equal(press(flat, 1, 1), flat);
	assert.equal(press(flat, 3, -1), flat);
	const aside = flat + "\n## Set aside %%aside%%";
	assert.equal(press(aside, 8, 1), aside);
	// a heading without a name stays a heading
	assert.equal(press("# Tea\n## One\n##\nb", 3, -1), "# Tea\n## One\n# \nb");
});

test("in a story without a title the first heading never becomes one", () => {
	const flat = "## One\na\n## Two\nb\n## Three\nc", once = press(flat, 1, -1);
	assert.equal(once, "## One\na\n### Two\nb\n### Three\nc");
	assert.equal(press(once, 1, -1), once);
	assert.equal(press(once, 5, -1), "## One\na\n### Two\nb\n## Three\nc");
});

test("a part moves with its sections, and nothing takes in what isn't its own", () => {
	const doc = Text.of(STORY), story = M.readStory(doc), all = M.linesOf(doc);
	assert.equal(M.moveScene(story, all, 0, 2), null);
	const m = M.moveScene(story, all, 4, 0)!, moved = EditorState.create({ doc }).update({ changes: M.toChanges(doc, m.edits) }).state.doc;
	assert.deepEqual(M.readStory(moved).scenes.map((s) => s.name), ["Evening", "Lamp", "Morning", "Kettle", "Lid", "Cup", "Set aside"]);
	assert.equal(moved.line(m.line + 1).text, "## Evening");
	// "Evening" can go before "Morning", or to the end, but not among its sections
	assert.deepEqual([0, 1, 2, 3, 6].map((t) => N.fits(story, 4, t)), [true, false, false, false, true]);
	assert.deepEqual([1, 2, 3, 4, 5, 6].map((t) => N.fits(story, 3, t)), [true, false, true, true, true, true]);
	// a flat story is as free as it was
	const flat = at("## A", "### B", "## C"), even = at("### A", "## B");
	assert.ok(N.nestOf(flat).nested && N.fits(even, 1, 0));
});

test("a new scene goes beside the one it is put at", () => {
	const story = M.readStory(Text.of(STORY)), ins = (i: number) => M.addScene(story, i, "New")!.edits[0].ins[0];
	assert.deepEqual([1, 2, 4, 6].map(ins), ["### New", "#### New", "## New", "### New"]);
	assert.deepEqual([0, 1, 2, 3].map((s) => N.levelAfter(story, s)), [3, 4, 4, 3]);
	assert.equal(N.levelAfter(at("## A", "## B"), 0), null);
	assert.equal(M.addScene(at("## A", "a", "### B"), 0, "New")!.edits[0].ins[0], "## New");
});

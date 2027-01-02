// Sections inside sections: a heading smaller than the one above it stands inside it.
//
// Nothing is kept for this anywhere. The story stays a plain list of scenes, and what lies in what is read from the
// size of their headings. A story whose headings are all of one size has no inside, and nothing here touches it.
import type { Story } from "./loommodel";

export interface Nest {
	/** Whether any scene stands inside another. */
	nested: boolean;
	/** The scene each one stands in, or -1. */
	up: number[];
	/** How many it stands in. */
	depth: number[];
	/** The first scene after it that isn't inside it. */
	end: number[];
}

const read = new WeakMap<Story, Nest>();
export function nestOf(story: Story): Nest {
	const had = read.get(story);
	if (had) return had;
	const { scenes } = story, n = scenes.length;
	const nest: Nest = { nested: false, up: [], depth: [], end: new Array<number>(n).fill(n) };
	const open: number[] = [];
	scenes.forEach((s, i) => {
		// what stands before the first heading holds nothing, and neither does "Set aside"
		const plain = s.head < 0 || s.aside;
		while (open.length && (plain || scenes[open[open.length - 1]].level >= s.level)) nest.end[open.pop()!] = i;
		const up = open.length ? open[open.length - 1] : -1;
		nest.up.push(up);
		nest.depth.push(open.length);
		if (up >= 0) nest.nested = true;
		if (plain) nest.end[i] = i + 1;
		else open.push(i);
	});
	read.set(story, nest);
	return nest;
}
export const holds = (nest: Nest, s: number): boolean => nest.end[s] > s + 1;
/** What stands side by side inside a scene, or in the story itself (-1). */
export const inside = (nest: Nest, s: number): number[] => nest.up.flatMap((u, i) => (u === s ? [i] : []));
/** What to show side by side for somebody reading this scene: what is in it, or else what is beside it. */
export const rowFor = (nest: Nest, s: number): number => (s < 0 ? -1 : holds(nest, s) ? s : nest.up[s] ?? -1);

/** Whether a scene (with all that is in it) can go before scene `to` without taking in what comes after it there. */
export function fits(story: Story, from: number, to: number): boolean {
	const nest = nestOf(story), next = story.scenes[to];
	if (!nest.nested || !next || next.aside) return !(nest.nested && to > from && to < nest.end[from]);
	return !(to > from && to < nest.end[from]) && next.level <= story.scenes[from].level;
}

/** The size for a new heading after scene `s`: beside it, or inside it if that is where its text goes on to. Null where nothing stands in anything. */
export function levelAfter(story: Story, s: number): number | null {
	const nest = nestOf(story), it = story.scenes[s];
	if (!nest.nested || !it || it.head < 0 || it.aside) return null;
	return holds(nest, s) ? story.scenes[s + 1].level : it.level;
}

/** A heading's new size: which scenes change, and by how many signs. When it can't be, `why` tells the writer. */
export interface Resized { set: { scene: number; by: number }[]; why: string }
/** Make a heading smaller (1), so that it goes inside the one before it, or bigger (-1), so that it stands beside the one it is in. Each step is one that can be seen, however many signs that takes. */
export function resize(story: Story, at: number, by: 1 | -1): Resized {
	const { scenes } = story, s = scenes[at], nest = nestOf(story), no = (why: string): Resized => ({ set: [], why });
	if (!s || s.head < 0 || s.aside) return no("");
	const to = (level: number): Resized => ({ set: [{ scene: at, by: level - s.level }], why: "" });
	const up = nest.up[at], within = inside(nest, at);
	if (by > 0) {
		const beside = inside(nest, up).filter((i) => i < at && scenes[i].head >= 0 && !scenes[i].aside).pop();
		if (beside !== undefined) {
			const last = inside(nest, beside).pop(), level = last === undefined ? scenes[beside].level + 1 : scenes[last].level;
			return level > 6 ? no("Six heading sizes is the limit.") : to(level);
		}
		// the first of all lets go of what is in it
		if (up < 0 && within.length) return to(Math.min(...within.map((i) => scenes[i].level)));
		return no(up < 0 ? "There is no heading above this one for it to go inside." : "This is already inside the heading above it.");
	}
	if (up >= 0) return to(scenes[up].level);
	const top = "This is already one of the biggest headings.";
	// one that holds sections is a part, and another step would only take in the parts after it
	const next = scenes[at + 1];
	if (within.length || (nest.nested && (!next || next.aside))) return no(top);
	const level = Math.min(s.level, next && next.head >= 0 && !next.aside ? next.level : 7) - 1;
	// (the first "#" of a story that has no title would be taken for its title)
	if (level >= (story.title >= 0 ? 1 : 2)) return to(level);
	// as big as can be: where all are of one size, the others get smaller instead
	const set = nest.nested ? [] : scenes.flatMap((x, i) => (i !== at && x.head >= 0 && !x.aside && x.level < 6 ? [{ scene: i, by: 1 }] : []));
	return { set, why: set.length ? "" : top };
}

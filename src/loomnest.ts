// Sections inside sections: a heading smaller than the one above it stands inside it.
//
// Nothing is kept for this anywhere. The story stays a plain list of scenes, and what lies in what is read from the
// size of their headings. A story whose headings are all of one size has no inside, and nothing here touches it.
import type { LoomScene, Story } from "./loommodel";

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

/** Make a heading one size smaller (1) or bigger (-1): which scenes change, and by how much. Empty when it can't be. */
export function resize(story: Story, at: number, by: 1 | -1): { scene: number; by: 1 | -1 }[] {
	const { scenes } = story, s = scenes[at];
	if (!s || s.head < 0 || s.aside) return [];
	if (by > 0) {
		// it goes inside the one above, and there has to be one; two steps inside it would look like one
		const above: LoomScene | undefined = scenes[at - 1];
		return above && above.head >= 0 && !above.aside && s.level <= above.level && s.level < 6 ? [{ scene: at, by }] : [];
	}
	// (the first "#" of a story that has no title would be taken for its title)
	if (s.level > (story.title >= 0 ? 1 : 2)) return [{ scene: at, by }];
	// as big as can be: where all are of one size, the others get smaller instead
	if (nestOf(story).nested) return [];
	return scenes.flatMap((x, i) => (i !== at && x.head >= 0 && !x.aside && x.level < 6 ? [{ scene: i, by: 1 as const }] : []));
}

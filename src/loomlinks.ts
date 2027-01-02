// Notes of the vault inside a comment. A comment that is nothing but a link, "[[Some note]]", is that note: the card
// beside the page shows it, and the words stay in the note, where they are. In any other comment a link is a link.
import { readComment, writeComment } from "./loomcomments";
import { plainText } from "./loominline";

export interface Bit { text: string; link: string }
const LINK = /\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g;

/** What a comment says, in pieces: plain words (no `link`), and links with the name they show. */
export function bitsOf(text: string): Bit[] {
	const out: Bit[] = [];
	let at = 0;
	for (const m of text.matchAll(LINK)) {
		if (m.index > at) out.push({ text: text.slice(at, m.index), link: "" });
		out.push({ text: m[2]?.trim() || nameIn(m[1]), link: m[1].trim() });
		at = m.index + m[0].length;
	}
	if (at < text.length) out.push({ text: text.slice(at), link: "" });
	return out;
}
/** The note a comment is, if it is one. */
export function noteOf(text: string): string {
	const bits = bitsOf(text.trim());
	return bits.length === 1 ? bits[0].link : "";
}
/** "Folder/Note#A heading" is called "Note, A heading". */
export const nameIn = (link: string): string => {
	const [path, ...rest] = link.trim().split("#"), name = path.split("/").pop()!.replace(/\.md$/i, ""), part = rest[rest.length - 1] ?? "";
	return [name, part.startsWith("^") ? "" : part].filter(Boolean).join(", ");
};

/** A note's text without its properties. */
export const bodyOf = (md: string): string => md.replace(/^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, "").trim();
/** The first part of a long text, cut where a line ends if it can be. */
export function startOf(text: string, most: number): string {
	if (text.length <= most) return text;
	const cut = text.slice(0, most), line = cut.lastIndexOf("\n");
	return (line > most / 2 ? cut.slice(0, line) : cut.replace(/\s+\S*$/, "")).replace(/\s+$/, "");
}

/** A note as plain words, for a place that knows nothing of Markdown. */
export function readable(md: string): string {
	const out: string[] = [];
	for (const raw of bodyOf(md).replace(/%%[\s\S]*?%%/g, "").split(/\r?\n/)) {
		const line = raw
			.replace(/^\s*(?:#{1,6}\s+|>\s?)+/, "")
			.replace(/^(\s*)[-*+]\s+(?:\[.\]\s+)?/, "$1• ")
			.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
			.replace(/\[([^\][]+)\]\([^)]*\)/g, "$1")
			.replace(LINK, (_, link: string, name?: string) => name?.trim() || nameIn(link));
		const text = plainText(line).replace(/\s+$/, "");
		if (text.trim() || (out.length && out[out.length - 1])) out.push(text);
	}
	return out.join("\n").trim();
}

/** The links in the comments of a story that are whole notes. */
export function notesIn(story: string): string[] {
	const out = new Set<string>();
	for (const l of story.split(/\r?\n/)) {
		const link = noteOf(readComment(l)?.text ?? "");
		if (link) out.add(link);
	}
	return [...out];
}
/** A story for somebody without the vault: the comments say what the notes in them say. */
export function spellOut(story: string, notes: Map<string, string>, most = 3000): string {
	return story.replace(/^%%.*\[\[.*$/gm, (line) => {
		const end = line.endsWith("\r") ? "\r" : "", c = readComment(line.replace(/\s+$/, ""));
		if (!c) return line;
		const link = noteOf(c.text), md = link ? notes.get(link) : undefined;
		const said = md === undefined ? "" : readable(md), text = startOf(said, most);
		return writeComment({ ...c, text: link ? [nameIn(link), text + (text.length < said.length ? " …" : "")].filter(Boolean).join("\n") : bitsOf(c.text).map((b) => b.text).join("") }) + end;
	});
}

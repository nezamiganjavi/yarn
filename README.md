# Yarn

A roomy, card-based home screen for Obsidian, built for phones:

- **Card grid.** Notes appear as cards in a two-column masonry layout (more columns on tablets), newest edited first. Cards load in batches as you scroll, so large vaults stay fast. A button in the search bar switches to a single-column list.
- **Search bar.** Searches note titles and text as you type. Separate words must all match. Yarn reads your notes for searching in the background shortly after Obsidian starts, so results are immediate. If you search before that has finished, matches from titles and labels show at once and the rest follow. If search ever feels slow, run the command **Yarn: Copy search timing report**, which measures where the time goes on that device. The report contains no note text and no search words.
- **Big + button.** Creates a note in Obsidian's *Default location for new notes* and opens it ready to type.
- **Colours and wallpapers.** Long-press a card (or right-click it on desktop) to open the sheet. It offers 11 colours, each with light and dark versions, 9 built-in wallpapers, and the option to use any image from your vault as a wallpaper.
- **Pin notes.** Long-press a card and tap **Pin**. Pinned notes stay at the top under "Pinned", and everything else goes under "Others".
- **Hide Obsidian's toolbars.** The ⤢ button in the search bar hides Obsidian's top header and bottom bar while the board is open. Tap it again to bring them back.
- **Tags.** A note's tags (from properties or inline `#tags`) show as one row of chips at the bottom of its card. Tap a chip, or type `#Stories` in the search bar, to see only notes with that tag. Nested tags such as `#Stories/Lalka` count too. Lines that contain only tags are left out of the preview, since the chips already show them.
- **Label picker and search tricks.** Tapping the empty search bar lists all your labels with note counts, plus **Unlabelled**. In the search box, `#unlabelled` finds notes with no tags, and a leading `-` excludes matches (for example `-#Stories` or `-draft`). You can combine terms: `#Stories -#Stories/Lalka`.
- **Date scrubber.** While you scroll, a handle appears on the right edge. Drag it to move through your notes by month, the way Google Photos does: a bubble shows the month, the track shows the years, and the first card of each month gets a month label. These labels only appear while you hold the handle, so they take no space the rest of the time. Let go and the board jumps there. Scroll up or down from that point and newer or older notes load, without the screen jumping. It follows the current sort (edited or created) and any search or label filter. When sorted by name it moves by letter. You can turn it off under Settings → Date scrubber.
- **Label names.** Under Settings → Label names, give a short tag a display name, one per line: `Stories/lalkaomilad = A Portrait of Lalka by Milād`. Cards and the label list show the name, cut off with "…" if it's too long. Searching still uses the tag, and sub-tags keep the name (`A Portrait of Lalka by Milād/Dates`).
- **Google Keep imports.** The Keep importer stores labels as `Keep/Label/Traits`, and Yarn shows those as just `Traits` (`Traits/sub` for sub-labels). Its `Keep/Pinned` and `Keep/Color/…` tags become real Yarn pins and colours, and their chips are hidden. Your notes aren't changed. If you unpin or recolour one of these notes, Yarn saves your choice in the note's properties, and that overrides the Keep tag.
- **Hidden placeholder titles.** Titles like "Untitled 3", or timestamp names that importers give title-less notes (e.g. `2026-11-09T07_08_55.452-05_00`), are hidden on cards. Plain dates like `2026-11-13` still show.
- **Checklists and images in previews.** `- [ ]` tasks show as checkboxes, and the first image embedded in a note appears at the top of its card.
- **Resonance theme.** Under Settings → Global theme, choose **Resonance** instead of **Basic**. Notes rest pressed into one white surface and rise out of it on soft coloured light when you hover them, or when you press and hold one on a phone. In a weave, each scene is a basin pressed into the surface and the notes on its thread are fused into one raised piece, bound by a thread that stitches across the seams between them. Pick its colour of light under **Resonance palette** (Aura, Tide, Ember or Meadow).
- **Replaces the landing page.** The board opens when Obsidian starts (you can turn this off in settings). Notes open in the same tab, so Back returns you to the board, and the board tries to restore your scroll position and search.

### On desktop (Windows, macOS, Linux)

The same plugin works on desktop, and the phone layout is unchanged:

- Cards get a fixed, roomier width and the grid is centred, like Keep on the web.
- Hover a card to see **colour** and **pin** buttons in its top-right corner. The title wraps around them, so they never cover text. Right-click a card to open the full menu, which appears as a centred dialog.
- **Ctrl/Cmd-click** or **middle-click** a card to open the note in a new tab.
- At startup, Yarn never replaces a note you have open. It reuses an empty tab or opens its own.
- The ⤢ button hides the board's header and collapses both sidebars. Press it again to bring back the sidebars that were open.

![Yarn on desktop](docs/desktop.png)

Everything is generated locally, and the plugin never loads anything from the internet (remote image links in notes are not shown on cards).

## Where colours are stored

Colours and wallpapers are saved as properties in the note's frontmatter, so they sync with the note:

```yaml
---
card-color: mint            # coral, peach, sand, mint, sage, fog, storm, dusk, blossom, clay, chalk, or a hex value like "#ffcc00"
card-wallpaper: hills       # waves, hills, peaks, night, dots, grid, leaves, confetti, aurora, or "[[some image.jpg]]"
card-pinned: true
---
```

Changing a colour keeps the note's "last modified" time, so the note doesn't jump to the top of the board.

## Pull thread

When one note has ended up holding several beats, select one of them and choose **Pull thread** (the needle) in the right-click menu, or run **Yarn: Pull thread** from the command palette. The selected text is cut out of the note and put into a new note of its own. By default nothing is left behind, no link either, and you stay where you are. Undo puts the text back; the new note stays.

- **On a phone**, add the command to the mobile toolbar (Settings → Toolbar) and tap the needle with text selected.
- **Settings.** Under **Pull thread** in Yarn's settings you can choose to open the new note instead of staying, to have the new note remember its source (a `pulled-from` property, or a "Pulled from" link under the text), to leave a link to the new note where the text was, to carry the old note's tags over, and to keep chosen properties of the old note, such as its `created` date, on the new note.
- **Templater.** If Templater is installed, the new note starts from the template named under **Pull thread → Template** in Yarn's settings, or else from the folder template set in Templater, and the pulled text goes at the end.

## Weaves

A weave arranges the notes that one note links to. It is meant for a workspace note, such as a story note that links to all of its scene notes.

- **Open one.** Run **Yarn: Weave this note** from the command palette, or choose **Open as weave** in a note's file menu. On a phone the weave replaces the note and Back returns to it; on desktop it opens in a new tab.
- **Scenes and the thread.** Each scene has a middle lane, the thread, that holds its beats in order. Drag a note to move it. On a touch screen, drag by the dotted grip on a card's left edge, or press and hold the card.
- **Side lanes.** Drop a note left or right of a beat to tie it to that beat. It travels with the beat. Lanes can be added, removed and renamed under **Options**. The eye button at the top right hides the side lanes to save room on a phone, without removing their notes; a thread note with hidden side notes shows a small coloured tab on that edge. Each weave remembers whether its side lanes are hidden.
- **Loose strip and basket.** Each scene has a strip for notes that belong to no particular beat. The basket at the top holds notes that are not placed yet. Tap the basket's or a strip's name to close or open it; closing hides its notes. Under **Options** or in settings, **Open basket and loose strips show** picks all their notes or one row that scrolls sideways, and **Pin the basket** keeps it as a full-width bar at the top or bottom of the view while the scenes scroll; its edges fade while there is more to scroll.
- **Find a note.** The magnifying glass next to the weave's name (or Ctrl/Cmd+F, or **Yarn: Find a note in this weave**) searches the weave's notes by title and by what they say, and shows where each one sits. Pick one and the weave opens whatever hides it (a collapsed scene, a closed loose strip or basket, hidden side lanes), scrolls it to the middle of the view and lights it up, ready to drag.
- **Snip a note (desktop).** Right-click a note and choose **Snip** to take it out of the weave: its `[[links]]` are removed from the weave's note, every one that points to it (with or without an alias). The note itself is not deleted. A line left with nothing but the link, such as `- [[Note]]`, goes too. **Undo** puts the links and the note's place back.
- **Hide a note (desktop).** Right-click a note and choose **Hide** to take it off the board while keeping its place and its link in the weave's note (the weave block marks it `(hidden)`). Hiding a thread note hides its row, side notes included. **Undo** brings it back. To get a hidden note back, choose **Show hidden notes** in the right-click menu or under **Options** (this also works on a phone): hidden notes then show faded, each with an **Unhide** button, until you hide them again or reopen the weave. **Find a note** also finds hidden notes and shows them.
- **Scenes.** Use the arrow in a scene's header to collapse it; the weave remembers collapsed scenes in the note. Drag the grip in a scene's header to move the scene; every scene folds while one is carried and opens again on drop.
- **Reading.** Cards show the start of each note, and in the Snap look a note stretched to its row's height shows more of its text. Tap a card to read more, and use **Open note** on an opened card to go to the note.
- **Width (desktop).** Under **Options** or in settings, **Width** sets how wide the scenes may grow on a wide window: **Narrow** (the original, about 900px), **Medium** (about 1240px) or **Wide** (the whole view). On a phone the weave always fills the screen.
- **Keep the thread centred (desktop).** A checkbox under **Options** or in settings. When a weave has lanes on one side only, the scenes move sideways into the free margin so the thread sits in the middle of the window. No lane gets narrower; where there is no margin to spare, nothing moves.
- **Sorted count.** Beside "Weave · open note" above the name, **Sorted 34/52** says how many of the weave's notes are on a thread or in a side lane. Notes in the basket or a loose strip are not sorted yet; hidden notes count as sorted.
- **New note.** The big **+** in the bottom right makes a new note where Obsidian puts new notes (folder templates apply as usual), places it in the loose strip of the scene you are looking at (the basket when no scene is in view), links it at the end of the weave's note, and opens it. Set **Heading for new notes** in settings (e.g. "Weave Seams") to gather those links under that heading instead; it is added at the end of the note if missing. The + takes the board's **+ button colour**.
- **Numbers.** Beats on the thread are numbered. Untick **Number the notes on the thread** under **Options** or in settings to hide the numbers.
- **Looks.** Snap and Margin, under **Options** or in settings. (Yarn, Indigo and Quiet are archived; a weave that used one of them is shown in Snap.)
- **Carrying a note.** Nothing rearranges while a note is in the air: the place it left stays open, a line of light marks where it would land, and the notes part once when you let go.

### How a weave follows its note

The weave always holds exactly the notes its note links to:

- Add a `[[link]]` to the note and that note appears in the weave's basket.
- Remove a link from the note and that note leaves the weave.
- Rename or move a linked note and it keeps its place in the weave.
- Links inside code blocks, embeds (`![[...]]`) and links to files that are not notes are ignored.

The first time you weave a note, Yarn follows the shape the note already has. Links under a heading, or on a line like `Scene 2: [[A]], [[B]]`, become that scene's thread in the same order. Other links go to the basket.

### Where a weave is stored

The arrangement is saved inside the note itself, in a `weave` code block at the end, so it syncs with the note:

````
```weave
left: Keep in mind
thread: Thread
right: Texture
~ [[A note still in the basket]]

## The second date
- [[He arrives early]]
    - (Keep in mind) [[He is still lying to himself]]
- [[Lalka's eyes]]
~ [[Rule - no interior monologue]]
```
````

Lines starting with `-` are beats, indented lines are side notes with their lane in brackets, and lines starting with `~` are loose notes. In reading view and live preview the block shows as an **Open weave** card. You can also type an empty `weave` block into a note yourself to give it a weave.

## Install with auto-updates (BRAT)

1. In Obsidian, install **BRAT** from Community plugins and enable it.
2. Open BRAT's settings, tap **Add beta plugin**, and enter `nezamiganjavi/yarn`. If the repository is private, first add a GitHub token in BRAT's settings: a fine-grained token for this repository with read-only "Contents" access.
3. BRAT installs the latest release and checks for updates when Obsidian starts.

## Releasing a new version

1. Bump `version` in `manifest.json` and `package.json`, and add the version to `versions.json`.
2. Push to `main`. The Release workflow builds the plugin and publishes a GitHub release with `main.js`, `manifest.json` and `styles.css`, tagged with that version.
3. BRAT on your phone picks up the new version the next time Obsidian starts.

To release by hand, run the Release workflow from the repository's Actions tab.

## Install on Android (manual)

1. Download `yarn.zip` (or the three files `main.js`, `manifest.json` and `styles.css` from this repo).
2. On your phone, open your vault folder with a file manager and go to `.obsidian/plugins/`. Hidden folders must be visible to see `.obsidian`. Create a folder called `yarn` there. If you installed the earlier "Jotboard" version, delete `.obsidian/plugins/jotboard/`.
3. Put `main.js`, `manifest.json` and `styles.css` inside `.obsidian/plugins/yarn/`.
4. In Obsidian, go to **Settings → Community plugins**. Turn off Restricted mode if it's on, tap the refresh icon, and enable **Yarn**.
5. Restart Obsidian, and the board will be your home screen.

If your vault syncs from a computer (Syncthing, Obsidian Sync with plugin syncing on, etc.), you can do steps 2–3 on the computer instead.

## Settings

- **Open on startup**: show the board instead of the usual landing page.
- **Folder**: only show notes in one folder. Leave empty to show the whole vault.
- **Excluded folders**: hide folders such as Templates.
- **Sort by**: last edited, created, or name.
- **Hide Obsidian toolbars**: the same as the button in the search bar.
- **Card font**: your phone's system font (the default) or Obsidian's interface font.
- **Preview lines**: how much of each note appears on its card.
- **Long note indicator**: end long previews with "…" (the default), a fade, or nothing. Previews always stop at a whole line.
- **Long label chips**: a label too long for its card fades out at the edge (the default) or ends in "…".
- **+ button colour**: nine presets plus the theme accent, or any colour from the picker. The + sign switches between white and dark automatically so it stays readable.
- **Global theme**: Basic (follows your Obsidian theme) or Resonance, with its palette, whether its soft shadows take the palette's colour or stay grey, and whether the search bar and + button fade after a few idle seconds.
- **Weaves**: the look, the default lanes for new weaves, where each scene keeps its loose strip, whether open baskets and loose strips show all their notes or one row, how wide the weave may grow on a wide window, whether thread notes are numbered, and the heading the + button links new notes under.

## Development

```bash
npm install
npm run build      # type-check + bundle main.js
npm run harness    # build the browser test harness, then open harness/index.html
```

`harness/weave.html` mounts the weave board against a mock note (`?theme=dark`, `?skin=margin`). `harness/index.html` mounts the real board against a mock vault. Use query parameters to change what it shows: `?theme=dark`, `?sheet=1`, `?q=milk`, `?layout=list`, `?count=0`.

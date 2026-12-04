# Document frame: one layout for the Reader and the Zen editor

Status: the Reader is built on this frame (see the Reader frame section of
[WEB.md](../../WEB.md)); the Zen editor and the removal of the Edit save dialog
are still proposals. The built Reader differs from the mockups where WEB.md
says so: edit is a toolbar button, tool tabs are text only, and the panel uses
full-width rows with no dividers.

The mockups in this folder were generated with Stitch from a written brief and
are reference images, not a spec to copy pixel for pixel. Their source HTML uses
Tailwind and hosted fonts, which the design system forbids, so it is not kept
here. Icons and the JetBrains Mono face are stand-ins for the app's own icon set
and bundled font.

## What is wrong today

Read from `ReaderView` in `web/src/App.tsx` and `ZenWorkspace.tsx`:

- **Actions live in five places.** The Reader's sticky toolbar holds favorite,
  edit, open original, and archive. A capture line under the title holds
  **Recapture** and **Use as excerpt**. The assistant block holds its three
  actions and a disclosure line. The empty state holds two more links. The
  library row menu repeats a different subset.
- **The page starts late.** Between the title and the first line of the article
  sit the tags, the capture line, the assistant block, the note, and the
  backlinks.
- **A destructive action sits beside routine ones.** Archive is one tap, in the
  same row and size as favorite.
- **There are two editors for a save.** The Reader edits in place; the list and
  palette open a dialog with no excerpt field.
- **Saves and documents use different chrome.** The Reader has an icon toolbar;
  Zen has a breadcrumb, an edit/view switch, and an **Insert link** button in
  the body. Assistant actions appear as an inline block in one and a menu in
  the other.
- **Nothing is placed for a thumb.** On a phone every control is at the top of
  a long page.

## The proposal: one frame, four homes

Every open thing, a save or a Zen document, uses the same frame. Each kind of
action has exactly one home.

| Home | Holds | Phone | Desktop |
| --- | --- | --- | --- |
| Top bar | where you are, and the state of this thing | back, favorite, `⋯` | back, **Read / Edit**, favorite, `⋯` |
| Content | title, one meta line, tags, then the body | full width | centred column at the reader measure |
| Tools | everything that is not reading | bottom bar of three tools that open over the article | right panel with the same three as tabs |
| Edit mode | the reading page with a caret in it, not a form | **Cancel / Save** replace the top bar; the tools bar hides | **Read / Edit** switch; **Save** in the top bar |

The tools are the same three everywhere:

- **Note** — the private note. On the phone it opens as a sheet over the
  article and is typed into directly, with **Done**; there is no separate edit
  step. While reading, a one-line strip under the header shows that a note
  exists and opens the same sheet.
- **Assist** — the assistant's actions as rows, one disclosure line, and the
  proposal with **Accept** and **Dismiss**. Nothing changes until accepted.
- **Details** — page capture (status, **Capture / Recapture**, **Use as
  excerpt**), source and **Open original**, **Linked from**, then **Edit
  details**, **Copy link**, and **Archive** last and set apart.

For a Zen document the tabs are **Outline**, **Assist**, and **Details**, and
**Insert link** moves from the body into the editor's top bar.

`⋯` holds only shortcuts to things that already have a home (edit, open
original, archive). It never holds an action found nowhere else.

## Phone specifics

- **Reading is the page, not a tab.** The bottom bar has three tools, none
  selected while reading. The top bar carries only back, the source host,
  favorite, and `⋯`.
- **Type is dense.** Body text is 14px at 1.6 line height in the softer reader
  colour; the first round of mockups set it too large and loose.
- **Editing has no boxes.** The title and body are edited in place. Tags are
  an inline row. An **Excerpt / Note** switch picks which body is being edited,
  so two text areas never stack. A markdown accessory row sits above the
  keyboard.

`mobile-assist.png` and `mobile-details.png` are from the first round and still
draw a fourth **Read** tab. Their content stands; the bar is the three-tool one
shown in `mobile-read.png`.

## Mockups

| Screen | File |
| --- | --- |
| Phone, reading | `mobile-read.png` |
| Phone, note sheet | `mobile-note.png` |
| Phone, assistant with a proposal | `mobile-assist.png` |
| Phone, details | `mobile-details.png` |
| Phone, editing | `mobile-edit.png` |
| Desktop, reading with the tools panel | `desktop-read.png` |
| Desktop, Zen document editing | `desktop-document-edit.png` |

## What changes in the code

1. A `DocumentFrame` component owns the top bar, the content column, and the
   tools region, and switches the tools between bottom tabs and a side panel at
   the existing 48rem breakpoint.
2. `ReaderView` moves out of `App.tsx` and renders into the frame. The capture
   line, the assistant block, the note aside, and the backlinks become the
   three tool panes.
3. The Edit save dialog is removed. **Edit details** from the list and the
   palette opens the Reader in edit mode.
4. `ZenWorkspace`'s editor renders into the same frame; `ZenAssistant` becomes
   its Assist pane.
5. Styles for the frame replace the Reader toolbar, capture line, and assistant
   block rules. New controls join the press-feedback selector list.

No protocol, storage, or assistant-contract change: every action calls the
handler it calls today.

## Open decisions

- **Do Assist and Details open as sheets or full panes on the phone?** The
  note is a sheet because it is used while reading. Details is long enough
  that a full pane may suit it better.
- **Where the note shows while reading on desktop.** The mockup keeps it in the
  panel, so reading a page and its note side by side works without scrolling.
- **Whether the app's rail and masthead also adopt the frame.** This proposal
  covers open saves and documents only; the library list, Today, Sync, and
  Settings are untouched.

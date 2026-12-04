import {
  Fragment,
  type SubmitEvent,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
  MarkdownDocument,
  type MarkdownImage,
} from "./components/MarkdownDocument.tsx";
import { AppIcon } from "./components/AppIcon.tsx";
import { AssistantSettings } from "./components/AssistantSettings.tsx";
import { ReaderAssistant } from "./components/ReaderAssistant.tsx";
import { noteWithSummary } from "./assistant/prompts.ts";
import { assistantSession } from "./assistant/session.ts";
import { scrapeMarkdown } from "./capture/firecrawl.ts";
import { captureSession } from "./capture/session.ts";
import { ZenBacklinks } from "./components/ZenBacklinks.tsx";
import { LibraryGraph } from "./components/LibraryGraph.tsx";
import { TodayView } from "./components/TodayView.tsx";
import {
  ZenWorkspace,
  type ZenMentionTarget,
} from "./components/ZenWorkspace.tsx";
import type { PersistedZenDocument } from "./data/db";
import type { GraphMentionSource } from "./data/graph.ts";
import {
  type LibraryState,
  type CapturedDocumentReference,
  type PendingSyncChange,
  type UndoableChange,
  type ZenDocumentView,
  libraryRepository,
} from "./data/library.ts";
import {
  browserSync,
  type BrowserSyncState,
} from "./data/sync.ts";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  renameProfile,
  type LibraryProfile,
} from "./data/profiles.ts";

/** Sentinel value for the create action inside the library switcher. */
const NEW_LIBRARY_OPTION = "__new-library__";

/** Tags shown in the rail before the rest move behind the manage action. */
const RAIL_TAG_LIMIT = 8;

type AddInput = Parameters<typeof libraryRepository.add>[0];
type EditInput = Parameters<typeof libraryRepository.edit>[1];

interface LibraryItemView {
  id: string;
  url: string;
  title?: string | null;
  excerpt?: string | null;
  note?: string | null;
  tags: string[];
  favorite: boolean;
  deleted: boolean;
  savedAt: string;
  capturedDocument?: CapturedDocumentReference | null;
}

type LifecycleFilter = "active" | "deleted" | "all";
type SearchScope = "all" | "title" | "url" | "context" | "tags";
type SortMode = "recent" | "oldest" | "title";
type TagMatchMode = "any" | "all";
type WorkspaceView = "library" | "settings" | "sync" | "today" | "zen";
/**
 * Graph is a projection of the library, not a fourth view: the same search,
 * tags, favourites and lifecycle filter drive both, so switching modes never
 * changes the result set.
 */
type LibraryMode = "list" | "graph";
type Density = "comfortable" | "compact";

interface ThemeColors {
  text: string;
  background: string;
  primary: string;
  secondary: string;
  accent: string;
}

interface ThemePreset {
  id: string;
  label: string;
  colors: ThemeColors;
}

interface UndoNotice {
  change: UndoableChange;
  message: string;
}

const DENSITY_STORAGE_KEY = "researchpocket.ui.density";
const LIBRARY_MODE_STORAGE_KEY = "researchpocket.ui.library-mode";
const RAIL_COLLAPSED_STORAGE_KEY = "researchpocket.ui.rail-collapsed";
const THEME_STORAGE_KEY = "researchpocket.ui.theme";
const IMAGE_BACKGROUND_STORAGE_KEY = "researchpocket.ui.image-background";
const READER_MEASURE_STORAGE_KEY = "researchpocket.ui.reader-measure";
const FONT_STORAGE_KEY = "researchpocket.ui.font";
const FONT_NAME_LIMIT = 80;
const FONT_SUGGESTIONS = ["system-ui", "ui-serif", "ui-monospace", "Georgia", "Charter", "Helvetica Neue"];
const GENERIC_FONT_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
]);
const DEFAULT_IMAGE_BACKGROUND = "#ffffff";

/**
 * How wide the reader lets a line of text run. The values are the text column
 * only — the stylesheet adds the gutters back — so they read as a measure and
 * not as a pane width. `100%` is the one that opts out: it always resolves
 * wider than the column, so the cap never binds.
 */
const READER_MEASURES = [
  { id: "narrow", label: "Narrow", measure: "34rem" },
  { id: "medium", label: "Medium", measure: "42rem" },
  { id: "wide", label: "Wide", measure: "52rem" },
  { id: "full", label: "Full width", measure: "100%" },
] as const;

type ReaderMeasure = (typeof READER_MEASURES)[number]["id"];

const DEFAULT_READER_MEASURE: ReaderMeasure = "medium";

const DEFAULT_THEME: ThemeColors = {
  text: "#f5f1e9",
  background: "#1a150c",
  primary: "#d5c8a4",
  secondary: "#33656f",
  accent: "#5156ae",
};

const THEME_PRESETS: ThemePreset[] = [
  { id: "researchpocket", label: "ResearchPocket", colors: DEFAULT_THEME },
  {
    id: "kanagawa",
    label: "Kanagawa Wave",
    colors: {
      text: "#dcd7ba",
      background: "#1f1f28",
      primary: "#7e9cd8",
      secondary: "#7fb4ca",
      accent: "#957fb8",
    },
  },
  {
    id: "dracula",
    label: "Dracula",
    colors: {
      text: "#f8f8f2",
      background: "#282a36",
      primary: "#bd93f9",
      secondary: "#8be9fd",
      accent: "#ff79c6",
    },
  },
  {
    id: "nord",
    label: "Nord",
    colors: {
      text: "#eceff4",
      background: "#2e3440",
      primary: "#88c0d0",
      secondary: "#81a1c1",
      accent: "#b48ead",
    },
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    colors: {
      text: "#eee8d5",
      background: "#002b36",
      primary: "#b58900",
      secondary: "#2aa198",
      accent: "#268bd2",
    },
  },
  {
    id: "gruvbox-dark",
    label: "Gruvbox Dark",
    colors: {
      text: "#ebdbb2",
      background: "#282828",
      primary: "#fabd2f",
      secondary: "#8ec07c",
      accent: "#d3869b",
    },
  },
  {
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    colors: {
      text: "#cdd6f4",
      background: "#1e1e2e",
      primary: "#cba6f7",
      secondary: "#89b4fa",
      accent: "#f5c2e7",
    },
  },
];

const THEME_FIELDS: { key: keyof ThemeColors; label: string }[] = [
  { key: "text", label: "Text" },
  { key: "background", label: "Background" },
  { key: "primary", label: "Primary" },
  { key: "secondary", label: "Secondary" },
  { key: "accent", label: "Accent" },
];

const LIST_BATCH_SIZE = 100;

const EMPTY_LIBRARY_STATE: LibraryState = {
  error: null,
  initialized: false,
  items: [],
  loading: true,
  pendingChanges: [],
  pendingCount: 0,
  status: "opening",
};

const EMPTY_SYNC_STATE: BrowserSyncState = {
  configuration: null,
  credentialAvailable: false,
  credentialRemembered: false,
  credentialWarning: null,
  syncing: false,
  status: "Private sync is not connected",
  error: null,
  lastCycle: null,
};


export function App() {
  const [libraryState, setLibraryState] =
    useState<LibraryState>(EMPTY_LIBRARY_STATE);
  const [syncState, setSyncState] = useState<BrowserSyncState>(EMPTY_SYNC_STATE);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LifecycleFilter>("active");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagSearch, setTagSearch] = useState("");
  const [tagMatchMode, setTagMatchMode] = useState<TagMatchMode>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [density, setDensity] = useState<Density>(() => readDensityPreference());
  const [theme, setTheme] = useState<ThemeColors>(() => readThemePreference());
  const [imageBackground, setImageBackground] = useState(
    () => readImageBackgroundPreference(),
  );
  const [font, setFont] = useState(() => readFontPreference());
  const [readerMeasure, setReaderMeasure] = useState<ReaderMeasure>(() =>
    readReaderMeasurePreference(),
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(LIST_BATCH_SIZE);
  const [view, setView] = useState<WorkspaceView>(() => readWorkspaceView());
  const [libraryMode, setLibraryMode] = useState<LibraryMode>(() =>
    readInitialLibraryMode(),
  );
  const [railCollapsed, setRailCollapsed] = useState(() =>
    readRailCollapsedPreference(),
  );
  const [zenMentions, setZenMentions] = useState<GraphMentionSource[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutHintsVisible, setShortcutHintsVisible] = useState(false);
  const [readerItem, setReaderItem] = useState<LibraryItemView | null>(null);
  const [editingItem, setEditingItem] = useState<LibraryItemView | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [capturingIds, setCapturingIds] = useState<ReadonlySet<string>>(() => new Set());
  // A recapture waits here, in this tab only, until the owner keeps or discards it.
  const [pendingCaptures, setPendingCaptures] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [autoBootstrapAttempted, setAutoBootstrapAttempted] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [undoNotice, setUndoNotice] = useState<UndoNotice | null>(null);
  const [zenDocuments, setZenDocuments] = useState<PersistedZenDocument[]>([]);
  const [openZen, setOpenZen] = useState<{
    documentId: string;
    view: ZenDocumentView;
  } | null>(null);
  const [profiles, setProfiles] = useState<LibraryProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  // Read only by the history listener, which needs the current document
  // without re-subscribing every time one is opened.
  const openZenId = useRef<string | null>(null);
  openZenId.current = openZen?.documentId ?? null;
  const captureOpenerRef = useRef<HTMLButtonElement | null>(null);
  const editOpenerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = libraryRepository.subscribe((nextState) => {
      if (active) {
        setLibraryState(nextState);
      }
    });
    const unsubscribeSync = browserSync.subscribe((nextState) => {
      if (active) setSyncState(nextState);
    });
    const unsubscribeProfile = libraryRepository.subscribeProfile((profile) => {
      if (!active) return;
      setActiveProfileId(profile.id);
      void listProfiles().then((next) => {
        if (active) setProfiles(next);
      });
    });

    return () => {
      active = false;
      unsubscribe();
      unsubscribeSync();
      unsubscribeProfile();
    };
  }, []);

  // Loaded for every view, not just Zen: the command palette and the mobile
  // navigation both surface documents from anywhere. The index is metadata
  // only, so this stays cheap no matter how large the documents are.
  useEffect(() => {
    if (!libraryState.initialized) return;
    let active = true;
    void libraryRepository
      .listZenDocuments()
      .then((next) => {
        if (active) setZenDocuments((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
        );
      })
      .catch(() => { if (active) setZenDocuments([]); });
    return () => { active = false; };
  }, [view, libraryState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, density);
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
  }, [density]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        RAIL_COLLAPSED_STORAGE_KEY,
        String(railCollapsed),
      );
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
  }, [railCollapsed]);

  // The remembered mode is written into the URL once, on open. After that the
  // parameter is the only thing that decides, so going back out of the graph
  // returns to the list instead of being overruled by the preference.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if ((params.get("mode") === "graph" ? "graph" : "list") === libraryMode) return;
    if (libraryMode === "graph") params.set("mode", "graph");
    else params.delete("mode");
    window.history.replaceState(
      window.history.state,
      "",
      formatUrl(params, window.location.hash),
    );
    // Runs for the opening preference only; every later change writes its own
    // history entry through changeLibraryMode.
  }, []);

  // Mentions are the one input the graph and Today need that is not already in
  // memory, so the bodies are read only when one of them is actually on screen.
  useEffect(() => {
    if (!libraryState.initialized) return;
    if (view !== "today" && (view !== "library" || libraryMode !== "graph")) return;
    let active = true;
    void libraryRepository
      .listZenMentions()
      .then((next) => {
        if (active) setZenMentions(next);
      })
      .catch(() => {
        if (active) setZenMentions([]);
      });
    return () => {
      active = false;
    };
  }, [libraryMode, libraryState.initialized, view, zenDocuments]);

  useEffect(() => {
    applyThemePreference(theme);
    try {
      if (themesEqual(theme, DEFAULT_THEME)) {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          THEME_STORAGE_KEY,
          JSON.stringify({ colors: theme, version: 1 }),
        );
      }
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--reader-image-background",
      imageBackground,
    );
    try {
      if (imageBackground === DEFAULT_IMAGE_BACKGROUND) {
        window.localStorage.removeItem(IMAGE_BACKGROUND_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          IMAGE_BACKGROUND_STORAGE_KEY,
          imageBackground,
        );
      }
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
  }, [imageBackground]);

  useEffect(() => {
    const choice = READER_MEASURES.find(({ id }) => id === readerMeasure);
    const root = document.documentElement;
    // The default lives in tokens.css, so choosing it clears the override
    // rather than restating the value in two places.
    if (choice && readerMeasure !== DEFAULT_READER_MEASURE) {
      root.style.setProperty("--reader-measure", choice.measure);
    } else {
      root.style.removeProperty("--reader-measure");
    }
    try {
      if (readerMeasure === DEFAULT_READER_MEASURE) {
        window.localStorage.removeItem(READER_MEASURE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(READER_MEASURE_STORAGE_KEY, readerMeasure);
      }
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
  }, [readerMeasure]);

  useEffect(() => {
    const family = normalizeFontName(font);
    const root = document.documentElement;
    // The shipped typeface lives in tokens.css and stays the fallback, so a
    // name this device does not have still renders in TX-02.
    if (family) {
      root.style.fontFamily = `${fontFamilyValue(family)}, "TX-02", ui-monospace, monospace`;
    } else {
      root.style.removeProperty("font-family");
    }
    try {
      if (family) window.localStorage.setItem(FONT_STORAGE_KEY, family);
      else window.localStorage.removeItem(FONT_STORAGE_KEY);
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
  }, [font]);

  useEffect(() => {
    let shortcutModifierHeld = false;

    function shortcutModifierActive(event: KeyboardEvent) {
      return isMacPlatform()
        ? event.ctrlKey && !event.altKey && !event.metaKey
        : event.ctrlKey && event.altKey && !event.metaKey;
    }

    function targetAcceptsText(target: EventTarget | null) {
      const element = target as HTMLElement | null;
      return Boolean(
        element?.matches("input, textarea, select") || element?.isContentEditable,
      );
    }

    function handleShortcut(event: KeyboardEvent) {
      const isTyping = targetAcceptsText(event.target);
      shortcutModifierHeld = shortcutModifierActive(event);
      setShortcutHintsVisible(shortcutModifierHeld && !isTyping);

      if (
        (event.key === "?" || (event.code === "Slash" && event.shiftKey)) &&
        !isTyping &&
        !shortcutsOpen &&
        !commandOpen &&
        !capturing &&
        !editingItem &&
        !readerItem
      ) {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (
        shortcutModifierHeld &&
        !event.shiftKey &&
        !isTyping &&
        !commandOpen &&
        !capturing &&
        !editingItem &&
        !readerItem
      ) {
        switch (event.key.toLowerCase()) {
          case "a":
            event.preventDefault();
            navigateToView("library");
            setFilter("active");
            setFavoriteOnly(false);
            setSelectedTags([]);
            return;
          case "f":
            event.preventDefault();
            navigateToView("library");
            setFilter("active");
            setFavoriteOnly(true);
            setSelectedTags([]);
            return;
          case "v":
            event.preventDefault();
            navigateToView("library");
            setFilter("deleted");
            setFavoriteOnly(false);
            setSelectedTags([]);
            return;
          case "g":
            event.preventDefault();
            navigateToView("library");
            changeLibraryMode(libraryMode === "graph" ? "list" : "graph");
            return;
          case "d":
            event.preventDefault();
            setOpenZen(null);
            navigateToView("zen");
            return;
          case "t":
            event.preventDefault();
            navigateToView("today");
            return;
        }
      }

      // Firefox on macOS reserves Cmd+Shift+P, so Ctrl+Shift+P keeps working there.
      const commandPaletteModifier = isMacPlatform()
        ? event.metaKey !== event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (
        commandPaletteModifier &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "p"
      ) {
        event.preventDefault();
        setCommandOpen(true);
        return;
      }

      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        setCommandOpen(false);
        if (isTyping) {
          // The focused field is the topmost layer: leave it first, so a second
          // Escape reaches the view behind it instead of skipping straight out.
          (event.target as HTMLElement | null)?.blur();
          return;
        }
        if (filtersOpen) {
          setFiltersOpen(false);
        } else {
          closeReader();
        }
        return;
      }

      if (
        !isTyping &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z" &&
        undoNotice &&
        busyAction === null
      ) {
        event.preventDefault();
        void undoLastChange();
        return;
      }

      if (!isTyping && event.key === "/") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>("#library-search")?.focus();
      }
    }

    function handleModifierRelease(event: KeyboardEvent) {
      shortcutModifierHeld = shortcutModifierActive(event);
      setShortcutHintsVisible(
        shortcutModifierHeld && !targetAcceptsText(event.target),
      );
    }

    function handleFocusChange(event: FocusEvent) {
      // Focus can move while the modifier is already held, so the hints have to
      // re-evaluate against the newly focused element as well.
      setShortcutHintsVisible(
        shortcutModifierHeld && !targetAcceptsText(event.target),
      );
    }

    function hideShortcutHints() {
      shortcutModifierHeld = false;
      setShortcutHintsVisible(false);
    }

    window.addEventListener("keydown", handleShortcut);
    window.addEventListener("keyup", handleModifierRelease);
    window.addEventListener("focusin", handleFocusChange);
    window.addEventListener("blur", hideShortcutHints);
    return () => {
      window.removeEventListener("keydown", handleShortcut);
      window.removeEventListener("keyup", handleModifierRelease);
      window.removeEventListener("focusin", handleFocusChange);
      window.removeEventListener("blur", hideShortcutHints);
    };
  }, [busyAction, capturing, commandOpen, editingItem, filtersOpen, libraryMode, readerItem, shortcutsOpen, undoNotice, view]);

  // Pasting a URL with nothing focused stages it in the omnibar and puts the
  // caret there. It stops short of saving: writing an item straight from the
  // clipboard is not a thing to do without the owner seeing what it was.
  useEffect(() => {
    function handlePaste(event: ClipboardEvent) {
      if (view !== "library") return;
      if (readerItem || capturing || editingItem || commandOpen) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select") || target?.isContentEditable) {
        return;
      }
      const pasted = event.clipboardData?.getData("text")?.trim() ?? "";
      if (!readOmnibarUrl(pasted)) return;
      event.preventDefault();
      setQuery(pasted);
      document.querySelector<HTMLInputElement>("#library-search")?.focus();
    }

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [capturing, commandOpen, editingItem, readerItem, view]);

  const items = libraryState.items as unknown as LibraryItemView[];
  const activeCount = items.filter((item) => !item.deleted).length;
  const deletedCount = items.length - activeCount;
  const knownTags = useMemo(
    () =>
      Array.from(new Set(items.flatMap((item) => item.tags))).sort((left, right) =>
        left.localeCompare(right),
      ),
    [items],
  );
  const tagCounts = useMemo(
    () =>
      knownTags.map((tag) => ({
        count: items.filter((item) => !item.deleted && item.tags.includes(tag)).length,
        tag,
      })),
    [items, knownTags],
  );

  // Busiest first, so a bounded vocabulary keeps the tags the owner relies on.
  const tagVocabulary = useMemo(
    () =>
      [...tagCounts]
        .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag))
        .map(({ tag }) => tag),
    [tagCounts],
  );
  const activeNamespace = profiles.find((profile) => profile.id === activeProfileId)?.namespace ?? null;

  useEffect(() => {
    if (!activeNamespace) return;
    void assistantSession.open(activeNamespace);
    void captureSession.open(activeNamespace);
  }, [activeNamespace]);

  // The rail shows the busiest tags plus anything already filtered on; the
  // rest stay behind the manage action so the rail cannot grow unbounded.
  const railTags = useMemo(() => {
    const ranked = [...tagCounts].sort(
      (left, right) => right.count - left.count || left.tag.localeCompare(right.tag),
    );
    const shown = ranked.slice(0, RAIL_TAG_LIMIT);
    const shownTags = new Set(shown.map(({ tag }) => tag));
    const pinned = ranked.filter(
      ({ tag }) => selectedTags.includes(tag) && !shownTags.has(tag),
    );
    return [...shown, ...pinned];
  }, [selectedTags, tagCounts]);
  const hiddenTagCount = tagCounts.length - railTags.length;

  useEffect(() => {
    function restoreNavigationFromHistory() {
      // The projection rides the URL, so back out of the graph lands on the
      // list whichever surface the entry above it was.
      setLibraryMode(readLibraryModeFromUrl());

      const item = window.location.hash.match(/^#item=(.+)$/);
      if (item) {
        const itemId = decodeURIComponent(item[1]!);
        setReaderItem(items.find((entry) => entry.id === itemId) ?? null);
        return;
      }
      setReaderItem(null);
      setView(readWorkspaceView());

      const document = window.location.hash.match(/^#document=(.+)$/);
      if (!document) {
        setOpenZen(null);
        return;
      }
      const documentId = decodeURIComponent(document[1]!);
      // Already loaded when this runs for an entry we pushed ourselves; only a
      // real back, forward, or deep link has to fetch the document.
      if (documentId === openZenId.current) return;
      if (libraryState.initialized) void loadZenDocument(documentId);
    }

    window.addEventListener("popstate", restoreNavigationFromHistory);
    restoreNavigationFromHistory();
    return () =>
      window.removeEventListener("popstate", restoreNavigationFromHistory);
  }, [items, libraryState.initialized]);
  const deferredQuery = useDeferredValue(query);
  const visibleItems = useMemo(
    () =>
      filterAndSortItems(
        items,
        deferredQuery,
        filter,
        searchScope,
        favoriteOnly,
        selectedTags,
        tagMatchMode,
        sortMode,
      ),
    [
      deferredQuery,
      favoriteOnly,
      filter,
      items,
      searchScope,
      selectedTags,
      sortMode,
      tagMatchMode,
    ],
  );
  const searchPending = query !== deferredQuery;
  const renderedItems = visibleItems.slice(0, visibleLimit);
  const tagFilterMatches = useMemo(() => {
    const normalizedSearch = tagSearch.trim().toLocaleLowerCase();
    return knownTags
      .filter((tag) => !selectedTags.includes(tag))
      .filter(
        (tag) =>
          !normalizedSearch || tag.toLocaleLowerCase().includes(normalizedSearch),
      )
      .slice(0, normalizedSearch ? 20 : 8);
  }, [knownTags, selectedTags, tagSearch]);
  const appliedFilterCount =
    Number(filter !== "active") +
    Number(searchScope !== "all") +
    Number(favoriteOnly) +
    Number(selectedTags.length > 0) +
    Number(sortMode !== "recent");

  useEffect(() => {
    setVisibleLimit(LIST_BATCH_SIZE);
  }, [deferredQuery, favoriteOnly, filter, searchScope, selectedTags, sortMode, tagMatchMode]);

  async function runAction(
    action: string,
    successMessage: string,
    operation: () => Promise<unknown>,
  ) {
    setBusyAction(action);
    setLocalError(null);
    try {
      await operation();
      setAnnouncement(successMessage);
      return true;
    } catch (error: unknown) {
      setLocalError(readError(error));
      setAnnouncement(`${action} failed.`);
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  async function initializeLibrary(targetView: WorkspaceView) {
    const initialized = await runAction(
      "Initialize library",
      "Your private local library is ready.",
      () => libraryRepository.initialize(),
    );
    if (initialized) {
      navigateToView(targetView);
    }
  }

  function navigateToView(nextView: WorkspaceView) {
    const nextUrl = `${window.location.pathname}${window.location.search}${hashForView(nextView)}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      // The new entry is a view, not an open document, so it must not carry
      // the marker that lets closing a document unwind history.
      const { researchPocketZen: _document, ...state } = window.history.state ?? {};
      window.history.pushState(state, "", nextUrl);
    }
    // Every destination (the brand, the sync chip, the command palette) leaves
    // an open document; otherwise the workspace keeps Zen's rail-less shell.
    setOpenZen(null);
    setReaderItem(null);
    setView(nextView);
  }

  /**
   * Switching projection is a navigation the way opening a document is: the
   * phone's only back gesture has to return to the list rather than leave the
   * application, so the change earns its own history entry.
   */
  function changeLibraryMode(nextMode: LibraryMode) {
    if (nextMode === libraryMode) return;
    setLibraryMode(nextMode);
    try {
      window.localStorage.setItem(LIBRARY_MODE_STORAGE_KEY, nextMode);
    } catch {
      // The preference remains active for this tab when storage is unavailable.
    }
    const params = new URLSearchParams(window.location.search);
    if (nextMode === "graph") params.set("mode", "graph");
    else params.delete("mode");
    const nextUrl = formatUrl(params, window.location.hash);
    if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.pushState(window.history.state, "", nextUrl);
    }
  }

  async function refreshZenDocuments() {
    setZenDocuments(await libraryRepository.listZenDocuments());
  }

  /** Loads a document into the workspace without touching history. */
  async function loadZenDocument(documentId: string) {
    try {
      setOpenZen({
        documentId,
        view: await libraryRepository.zenDocument(documentId),
      });
      return true;
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "That document could not be opened.");
      return false;
    }
  }

  /**
   * Opening a document is a navigation, so it earns a history entry. Without
   * one the browser's back gesture leaves the application entirely instead of
   * returning to the index, which is the only back a phone has.
   */
  async function openZenDocument(documentId: string) {
    if (!(await loadZenDocument(documentId))) return;
    const nextUrl = `${window.location.pathname}${window.location.search}#document=${encodeURIComponent(documentId)}`;
    if (nextUrl === `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      return;
    }
    window.history.pushState(
      { ...window.history.state, researchPocketZen: true },
      "",
      nextUrl,
    );
  }

  function closeZenDocument() {
    setOpenZen(null);
    if (!window.location.hash.startsWith("#document=")) return;
    // Unwinding our own entry keeps forward working and stops the stack from
    // growing every time a document is opened and closed.
    if (window.history.state?.researchPocketZen) {
      window.history.back();
      return;
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}${hashForView("zen")}`,
    );
  }

  async function createZenDocument(title: string) {
    await runZen(async () => {
      const documentId = await libraryRepository.createZenDocument({
        title: title.trim() || null,
        body: "",
        tags: [],
      });
      await refreshZenDocuments();
      await openZenDocument(documentId);
    });
  }

  async function saveZenBody(documentId: string, body: string) {
    await runZen(async () => {
      await libraryRepository.setZenBody(documentId, body);
      await refreshZenDocuments();
      if (openZenId.current === documentId) await loadZenDocument(documentId);
    });
  }

  async function saveZenTitle(documentId: string, title: string | null) {
    await runZen(async () => {
      await libraryRepository.setZenTitle(documentId, title);
      await refreshZenDocuments();
      if (openZenId.current === documentId) await loadZenDocument(documentId);
    });
  }

  async function removeZenDocument(documentId: string) {
    await runZen(async () => {
      await libraryRepository.deleteZenDocument(documentId);
      closeZenDocument();
      await refreshZenDocuments();
    });
  }

  /** Shared busy/error handling so every zen action reports the same way. */
  async function runZen(action: () => Promise<void>) {
    setBusyAction("zen");
    setLocalError(null);
    try {
      await action();
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : "That change was not saved.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  /** Mentions resolve against the loaded library, so deletes stay visible. */
  function resolveZenMention(itemId: string): ZenMentionTarget | null {
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) return null;
    return { title: item.title ?? null, url: item.url, deleted: item.deleted, excerpt: item.excerpt ?? null };
  }

  async function refreshProfiles() {
    setProfiles(await listProfiles());
  }

  async function switchLibrary(profileId: string) {
    if (profileId === activeProfileId) return;
    setLocalError(null);
    try {
      const profile = await libraryRepository.switchProfile(profileId);
      await refreshProfiles();
      setAutoBootstrapAttempted(false);
      navigateToView("library");
      setAnnouncement(`Opened ${profile.name}`);
    } catch (error) {
      setLocalError(readError(error));
    }
  }

  async function createLibrary() {
    const name = window.prompt("Name the new library");
    if (name === null) return;
    setLocalError(null);
    try {
      const created = await createProfile(name);
      await refreshProfiles();
      await switchLibrary(created.id);
    } catch (error) {
      setLocalError(readError(error));
    }
  }

  useEffect(() => {
    if (
      libraryState.loading ||
      libraryState.initialized ||
      autoBootstrapAttempted ||
      busyAction !== null
    ) {
      return;
    }

    const target = window.location.hash;
    if (target !== "#new" && target !== "#restore") return;
    setAutoBootstrapAttempted(true);
    void initializeLibrary(target === "#restore" ? "sync" : "library");
  }, [autoBootstrapAttempted, busyAction, libraryState.initialized, libraryState.loading]);

  async function addItem(input: AddInput) {
    let undo: UndoableChange | null = null;
    const saved = await runAction("Save link", "Saved to your local library.", () =>
      libraryRepository.add(input).then((change) => {
        undo = change;
      }),
    );
    if (saved) {
      offerUndo(undo, "Saved link.");
      navigateToView("library");
      closeCapture();
      const savedId = (undo as UndoableChange | null)?.itemId;
      if (savedId && captureSession.getSnapshot().captureOnSave) void capturePage(savedId, input.url);
    }
    return saved;
  }

  /**
   * Fetches the whole page with Firecrawl. A first capture is attached to the
   * save at once. With `review`, the fetched page replaces nothing: it is held
   * until the owner keeps it. Either way it runs beside other work, and a
   * failure leaves the save exactly as it was.
   */
  async function capturePage(itemId: string, url: string, review = false) {
    const apiKey = captureSession.key();
    if (!apiKey || capturingIds.has(itemId)) return;
    setCapturingIds((current) => new Set(current).add(itemId));
    setAnnouncement("Capturing the page…");
    try {
      const markdown = await scrapeMarkdown(apiKey, url);
      if (review) {
        setPendingCaptures((current) => new Map(current).set(itemId, markdown));
        setAnnouncement("New capture ready. Open the save to keep or discard it.");
      } else {
        await libraryRepository.captureItemPage(itemId, markdown, url);
        setAnnouncement("Page captured.");
      }
    } catch (error: unknown) {
      setLocalError(readError(error));
      setAnnouncement("Page capture failed.");
    } finally {
      setCapturingIds((current) => {
        const next = new Set(current);
        next.delete(itemId);
        return next;
      });
    }
  }

  /**
   * The one way any surface asks for a saved item's page. Without a key in
   * this tab it leads to where the key is entered rather than doing nothing.
   */
  function requestPageCapture(item: LibraryItemView) {
    if (captureSession.getSnapshot().status === "ready") {
      void capturePage(item.id, item.url, Boolean(item.capturedDocument));
    } else openAssistantSettings();
  }

  function discardPendingCapture(item: LibraryItemView) {
    setPendingCaptures((current) => {
      const next = new Map(current);
      next.delete(item.id);
      return next;
    });
  }

  async function keepPendingCapture(item: LibraryItemView) {
    const markdown = pendingCaptures.get(item.id);
    if (markdown === undefined) return;
    let undo: UndoableChange | null = null;
    const kept = await runAction("Replace captured page", "Captured page replaced.", () =>
      libraryRepository.captureItemPage(item.id, markdown, item.url).then((change) => {
        undo = change ?? null;
      }),
    );
    if (!kept) return;
    discardPendingCapture(item);
    offerUndo(undo, "Captured page replaced.");
  }

  async function deleteItem(item: LibraryItemView) {
    let undo: UndoableChange | null = null;
    const deleted = await runAction("Delete link", "Moved to deleted items.", () =>
      libraryRepository.remove(item.id).then((change) => {
        undo = change;
      }),
    );
    if (deleted) offerUndo(undo, "Moved link to deleted items.");
  }

  async function restoreItem(item: LibraryItemView) {
    let undo: UndoableChange | null = null;
    const restored = await runAction("Restore link", "Link restored.", () =>
      libraryRepository.restore(item.id).then((change) => {
        undo = change;
      }),
    );
    if (restored) {
      offerUndo(undo, "Restored link.");
      setFilter("active");
    }
  }

  async function toggleFavorite(item: LibraryItemView) {
    let undo: UndoableChange | null = null;
    const saved = await runAction(
      item.favorite ? "Remove favorite" : "Add favorite",
      item.favorite ? "Removed from favorites." : "Added to favorites.",
      () =>
        libraryRepository.edit(item.id, {
          favorite: !item.favorite,
          expectedNote: item.note ?? null,
        }).then((change) => {
          undo = change;
        }),
    );
    if (saved) {
      offerUndo(
        undo,
        item.favorite ? "Removed from favorites." : "Added to favorites.",
      );
    }
  }

  async function saveEdit(item: LibraryItemView, input: EditInput) {
    let undo: UndoableChange | null = null;
    const saved = await runAction("Update link", "Changes saved locally.", () =>
      libraryRepository.edit(item.id, {
        ...input,
        expectedNote: item.note ?? null,
      }).then((change) => {
        undo = change;
      }),
    );
    if (saved) {
      offerUndo(undo, "Changes saved.");
      closeEditor();
    }
    return saved;
  }

  /** Accepted suggestions are ordinary owner edits: one undoable mutation. */
  async function addSuggestedTags(item: LibraryItemView, tags: string[]) {
    let undo: UndoableChange | null = null;
    const message = `Added ${pluralize(tags.length, "tag")}.`;
    const saved = await runAction("Add suggested tags", message, () =>
      libraryRepository.edit(item.id, {
        tags: [...item.tags, ...tags.filter((tag) => !item.tags.includes(tag))],
        expectedNote: item.note ?? null,
      }).then((change) => {
        undo = change;
      }),
    );
    if (saved) offerUndo(undo, message);
    return saved;
  }

  async function appendToNote(item: LibraryItemView, text: string) {
    let undo: UndoableChange | null = null;
    const saved = await runAction("Add summary to note", "Summary added to your note.", () =>
      libraryRepository.edit(item.id, {
        note: noteWithSummary(item.note ?? null, text),
        expectedNote: item.note ?? null,
      }).then((change) => {
        undo = change;
      }),
    );
    if (saved) offerUndo(undo, "Summary added to your note.");
    return saved;
  }

  /** Edits made in the Reader are one undoable item edit, like the dialog's. */
  async function saveReaderEdit(item: LibraryItemView, input: EditInput) {
    let undo: UndoableChange | null = null;
    const saved = await runAction("Save changes", "Changes saved.", () =>
      libraryRepository.edit(item.id, {
        ...input,
        expectedNote: item.note ?? null,
      }).then((change) => {
        undo = change;
      }),
    );
    if (saved) offerUndo(undo, "Changes saved.");
    return saved;
  }

  async function setSuggestedTitle(item: LibraryItemView, title: string) {
    let undo: UndoableChange | null = null;
    const saved = await runAction("Use suggested title", "Title updated.", () =>
      libraryRepository.edit(item.id, {
        title,
        expectedNote: item.note ?? null,
      }).then((change) => {
        undo = change;
      }),
    );
    if (saved) offerUndo(undo, "Title updated.");
    return saved;
  }

  function openAssistantSettings() {
    setReaderItem(null);
    navigateToView("settings");
    window.requestAnimationFrame(() =>
      document.querySelector("#assistant-settings")?.scrollIntoView({ block: "start" }),
    );
  }

  function offerUndo(change: UndoableChange | null, message: string) {
    if (!change) return;
    setUndoNotice({ change, message });
    setAnnouncement(`${message} Undo is available.`);
  }

  async function undoLastChange() {
    const notice = undoNotice;
    if (!notice || busyAction !== null) return;
    const undone = await runAction("Undo change", "Last change undone.", () =>
      libraryRepository.undo(notice.change),
    );
    if (undone) {
      setUndoNotice(null);
      setAnnouncement("Last change undone.");
    }
  }

  function openEditor(item: LibraryItemView, opener: HTMLButtonElement) {
    setLocalError(null);
    editOpenerRef.current = opener;
    setEditingItem(item);
  }

  function openReader(item: LibraryItemView) {
    const nextUrl = `${window.location.pathname}${window.location.search}#item=${encodeURIComponent(item.id)}`;
    const nextState = { ...window.history.state, researchPocketReader: true };
    window.history.pushState(nextState, "", nextUrl);
    setView("library");
    setReaderItem(item);
  }

  function closeReader() {
    if (!window.location.hash.startsWith("#item=")) {
      setReaderItem(null);
      return;
    }
    if (window.history.state?.researchPocketReader) {
      window.history.back();
      return;
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}${hashForView(view)}`,
    );
    setReaderItem(null);
  }

  function toggleTagFilter(tag: string) {
    const selected = selectedTags.includes(tag);
    setSelectedTags((current) =>
      current.includes(tag)
        ? current.filter((value) => value !== tag)
        : [...current, tag],
    );
    setTagSearch("");
    setFiltersOpen(true);
    navigateToView("library");
    setAnnouncement(
      selected ? `Removed ${tag} tag filter.` : `Filtering by ${tag}.`,
    );
  }

  function openCapture(opener: HTMLButtonElement) {
    setLocalError(null);
    captureOpenerRef.current = opener;
    setCapturing(true);
  }

  function closeCapture() {
    setCapturing(false);
    setLocalError(null);
    window.requestAnimationFrame(() => {
      const opener = captureOpenerRef.current;
      if (opener?.isConnected) opener.focus();
      captureOpenerRef.current = null;
    });
  }

  function closeEditor() {
    setEditingItem(null);
    setLocalError(null);
    window.requestAnimationFrame(() => {
      const opener = editOpenerRef.current;
      if (opener?.isConnected) opener.focus();
      editOpenerRef.current = null;
    });
  }

  const repositoryError = readStateError(libraryState.error);
  const displayedError = localError ?? repositoryError;

  // A Zen document remains a focused writing surface. Saved items, Sync, and
  // Settings all use the normal workspace shell so navigation does not change
  // shape as the owner moves through the application.
  const pushedScreen = openZen
    ? { label: "Zen", onBack: closeZenDocument }
    : null;
  const railApplies = !openZen;

  if (libraryState.loading) {
    return <BootScreen />;
  }

  if (!libraryState.initialized) {
    return (
      <Welcome
        busy={busyAction !== null}
        error={displayedError}
        onInitialize={() => initializeLibrary("library")}
        onRestore={() => initializeLibrary("sync")}
        restoreFirst={window.location.hash === "#restore"}
      />
    );
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace">
        Skip to workspace
      </a>

      <div className="workspace-chrome">
        <header className={`masthead${pushedScreen ? " masthead-pushed" : ""}`}>
          <div className="masthead-lead">
            {pushedScreen ? (
              <button
                className="masthead-back"
                onClick={pushedScreen.onBack}
                type="button"
              >
                <span aria-hidden="true">←</span>
                <span>{pushedScreen.label}</span>
              </button>
            ) : null}
            {/* The sidebar control leads the brand as part of one compact
                header cluster; it is not positioned against the rail seam. */}
            {railApplies ? (
              <button
                aria-controls="workspace-sidebar"
                aria-expanded={!railCollapsed}
                aria-label={railCollapsed ? "Show sidebar" : "Hide sidebar"}
                className="workspace-rail-toggle"
                onClick={() => setRailCollapsed((collapsed) => !collapsed)}
                title={railCollapsed ? "Show sidebar" : "Hide sidebar"}
                type="button"
              >
                <svg aria-hidden="true" viewBox="0 0 20 20">
                  <path d="M3 5.5h14M3 10h14M3 14.5h14" />
                </svg>
              </button>
            ) : null}
            <button
              aria-label={view === "library" ? "ResearchPocket library" : "Back to library"}
              className="brand-lockup"
              onClick={() => navigateToView("library")}
              type="button"
            >
              <span aria-hidden="true" className="brand-mark">
                rp
              </span>
              <p className="brand-name">ResearchPocket</p>
              {/* A phone has no room for the product name and every reason to
                  say which screen it is on, so the two swap places there. */}
              <p className="brand-view">{formatViewLabel(view)}</p>
            </button>
          </div>

          <div className="masthead-actions">
            {profiles.length > 1 ? (
              <div className="library-switcher">
                <select
                  aria-label="Active library"
                  onChange={(event) => {
                    if (event.target.value === NEW_LIBRARY_OPTION) {
                      event.target.value = activeProfileId ?? "";
                      void createLibrary();
                      return;
                    }
                    void switchLibrary(event.target.value);
                  }}
                  value={activeProfileId ?? ""}
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                  <option value={NEW_LIBRARY_OPTION}>＋ New library…</option>
                </select>
              </div>
            ) : null}
            {/* The one route to Sync that is on screen from every view, so it
                carries a chip's outline and says what pressing it does. */}
            <button
              aria-label={`Open sync — ${formatHeaderStatus(libraryState.status, libraryState.pendingCount)}`}
              className="local-status"
              data-pending={libraryState.pendingCount > 0 ? "true" : undefined}
              onClick={() => navigateToView("sync")}
              title="Open sync"
              type="button"
            >
              {/* A settled library needs no words: the icon stays as the way
                  to Sync, and text appears only when something needs a look. */}
              {syncSettled(libraryState.status, libraryState.pendingCount) ? (
                <AppIcon name="sync" />
              ) : (
                <>
                  <span aria-hidden="true" className="status-dot" />
                  <span className="status-label">local</span>
                  <span aria-live="polite" className="status-copy" role="status">
                    {formatSyncCopy(libraryState.status, libraryState.pendingCount)}
                  </span>
                  {/* The full status sentence does not fit on a phone, so a
                      shorter reading of the same state stands in for it there. */}
                  <span aria-hidden="true" className="status-chip">
                    {formatSyncChip(libraryState.status, libraryState.pendingCount)}
                  </span>
                </>
              )}
            </button>
            <button
              className="command-trigger"
              onClick={() => setCommandOpen(true)}
              type="button"
            >
              search <kbd>{isMacPlatform() ? "⌘ Shift P" : "Ctrl Shift P"}</kbd>
            </button>
          </div>
        </header>
      </div>

      <div
        className={`workspace-layout${
          !railApplies
            ? " workspace-layout-rail-hidden"
            : railCollapsed
              ? " workspace-layout-rail-collapsed"
              : ""
        }`}
      >
        <aside
          className={`tag-rail${railApplies ? "" : " tag-rail-empty"}${
            railCollapsed ? " tag-rail-collapsed" : ""
          }`}
          id="workspace-sidebar"
        >
          {/* Collapsed, the sidebar keeps its destinations as a glyph rail
              instead of leaving the screen: the counts and the tag list are
              what there is no room for, not the navigation. CSS shows exactly
              one of these two, so only one reaches the accessibility tree. */}
          <nav aria-label="Workspace navigation" className="rail-glyphs">
            <button
              aria-current={view === "today" ? "page" : undefined}
              onClick={() => navigateToView("today")}
              title="Today"
              type="button"
            >
              <AppIcon name="today" />
              <span className="sr-only">Today</span>
            </button>
            <button
              aria-current={
                view === "library" && filter === "active" && !favoriteOnly ? "page" : undefined
              }
              onClick={() => {
                navigateToView("library");
                setFilter("active");
                setFavoriteOnly(false);
                setSelectedTags([]);
              }}
              title="All saves"
              type="button"
            >
              <AppIcon name="saves" />
              <span className="sr-only">All saves</span>
            </button>
            <button
              aria-current={view === "library" && favoriteOnly ? "page" : undefined}
              onClick={() => {
                navigateToView("library");
                setFilter("active");
                setFavoriteOnly(true);
                setSelectedTags([]);
              }}
              title="Favorites"
              type="button"
            >
              <AppIcon name="favorites" />
              <span className="sr-only">Favorites</span>
            </button>
            <button
              aria-current={view === "library" && filter === "deleted" ? "page" : undefined}
              onClick={() => {
                navigateToView("library");
                setFilter("deleted");
                setFavoriteOnly(false);
                setSelectedTags([]);
              }}
              title="Archive"
              type="button"
            >
              <AppIcon name="archive" />
              <span className="sr-only">Archive</span>
            </button>

            <span aria-hidden="true" className="rail-glyph-divider" />

            <button
              aria-current={view === "zen" ? "page" : undefined}
              onClick={() => {
                setOpenZen(null);
                navigateToView("zen");
              }}
              title="Zen documents"
              type="button"
            >
              <AppIcon name="zen" />
              <span className="sr-only">Zen documents</span>
            </button>
            {/* Tags are a list, and a list has nowhere to go in a 52px rail, so
                the tag glyph is the way back to the full sidebar. */}
            <button
              aria-controls="workspace-sidebar"
              aria-expanded={false}
              onClick={() => setRailCollapsed(false)}
              title="Tags"
              type="button"
            >
              <AppIcon name="tags" />
              <span className="sr-only">Tags — show sidebar</span>
            </button>

            <span aria-hidden="true" className="rail-glyph-spacer" />

            <button
              aria-current={view === "sync" ? "page" : undefined}
              className="rail-glyph-quiet"
              onClick={() => navigateToView("sync")}
              title="Sync"
              type="button"
            >
              <AppIcon name="sync" />
              <span className="sr-only">Sync</span>
            </button>
            <button
              aria-current={view === "settings" ? "page" : undefined}
              className="rail-glyph-quiet"
              onClick={() => navigateToView("settings")}
              title="Settings"
              type="button"
            >
              <AppIcon name="settings" />
              <span className="sr-only">Settings</span>
            </button>
          </nav>

          <div className="rail-full">
            <nav aria-label="Library views" className="rail-nav">
              <button
                aria-current={view === "today" ? "page" : undefined}
                onClick={() => navigateToView("today")}
                type="button"
              >
                <span className="rail-destination"><AppIcon name="today" />Today</span>
                <span className="rail-nav-trailing">
                  <kbd
                    aria-hidden="true"
                    className={`rail-shortcut-hint${shortcutHintsVisible ? " rail-shortcut-hint-visible" : ""}`}
                  >T</kbd>
                  <small aria-hidden="true" />
                </span>
              </button>
              <button
                aria-current={view === "library" && filter === "active" && !favoriteOnly ? "page" : undefined}
                onClick={() => {
                  navigateToView("library");
                  setFilter("active");
                  setFavoriteOnly(false);
                  setSelectedTags([]);
                }}
                type="button"
              >
                <span className="rail-destination"><AppIcon name="saves" />All saves</span>
                <span className="rail-nav-trailing">
                  <kbd
                    aria-hidden="true"
                    className={`rail-shortcut-hint${shortcutHintsVisible ? " rail-shortcut-hint-visible" : ""}`}
                  >A</kbd>
                  <small>{activeCount}</small>
                </span>
              </button>
              <button
                aria-current={view === "library" && favoriteOnly ? "page" : undefined}
                onClick={() => {
                  navigateToView("library");
                  setFilter("active");
                  setFavoriteOnly(true);
                  setSelectedTags([]);
                }}
                type="button"
              >
                <span className="rail-destination"><AppIcon name="favorites" />Favorites</span>
                <span className="rail-nav-trailing">
                  <kbd
                    aria-hidden="true"
                    className={`rail-shortcut-hint${shortcutHintsVisible ? " rail-shortcut-hint-visible" : ""}`}
                  >F</kbd>
                  <small>{items.filter((item) => !item.deleted && item.favorite).length}</small>
                </span>
              </button>
              <button
                aria-current={view === "library" && filter === "deleted" ? "page" : undefined}
                onClick={() => {
                  navigateToView("library");
                  setFilter("deleted");
                  setFavoriteOnly(false);
                  setSelectedTags([]);
                }}
                type="button"
              >
                <span className="rail-destination"><AppIcon name="archive" />Archive</span>
                <span className="rail-nav-trailing">
                  <kbd
                    aria-hidden="true"
                    className={`rail-shortcut-hint${shortcutHintsVisible ? " rail-shortcut-hint-visible" : ""}`}
                  >V</kbd>
                  <small>{deletedCount}</small>
                </span>
              </button>
              {/* The strip is the phone's whole navigation, and the heading row
                  that carries the desktop's List/Graph control is not on it. */}
              <button
                aria-current={
                  view === "library" && libraryMode === "graph" ? "page" : undefined
                }
                className="mobile-graph-toggle"
                onClick={() => {
                  navigateToView("library");
                  changeLibraryMode(libraryMode === "graph" ? "list" : "graph");
                }}
                type="button"
              >
                <span>Graph</span>
                <span className="rail-nav-trailing">
                  <kbd
                    aria-hidden="true"
                    className={`rail-shortcut-hint${shortcutHintsVisible ? " rail-shortcut-hint-visible" : ""}`}
                  >G</kbd>
                  <small aria-hidden="true" />
                </span>
              </button>
            </nav>

            <div className="rail-tags">
              <div className="rail-heading">
                <p>Zen</p>
              </div>
              <nav aria-label="Zen" className="rail-nav">
                <button
                  aria-current={view === "zen" ? "page" : undefined}
                  onClick={() => {
                    // Closes the open document too, or this reads as a dead
                    // control for anyone already inside one.
                    setOpenZen(null);
                    navigateToView("zen");
                  }}
                  type="button"
                >
                  {/* The rail heading says ZEN above it; the chip strip drops
                      headings, so the chip has to name itself. */}
                  <span className="rail-label-wide rail-destination"><AppIcon name="zen" />Documents</span>
                  <span className="rail-label-narrow">Zen</span>
                  <span className="rail-nav-trailing">
                    <kbd
                      aria-hidden="true"
                      className={`rail-shortcut-hint${shortcutHintsVisible ? " rail-shortcut-hint-visible" : ""}`}
                    >D</kbd>
                    <small>{zenDocuments.length}</small>
                  </span>
                </button>
              </nav>
            </div>

            {/* Tags belong to the library, but they stay reachable from Zen: on a
                phone this strip is the whole navigation, and a filter that
                disappears when a document opens is a filter nobody trusts. */}
            <div className="rail-tags">
              <div className="rail-heading">
                <p>Tags</p>
                {/* With the omnibar carrying search and saving, this is the way
                    into the filters the strip has no room for. */}
                <button
                  aria-controls="library-filters"
                  aria-expanded={filtersOpen}
                  onClick={() => {
                    const toggleInPlace = view === "library" && readerItem === null;
                    navigateToView("library");
                    setFiltersOpen(toggleInPlace ? !filtersOpen : true);
                  }}
                  type="button"
                >
                  {appliedFilterCount > 0
                    ? `filters · ${appliedFilterCount}`
                    : hiddenTagCount > 0
                      ? `+${hiddenTagCount} more`
                      : "manage"}
                </button>
              </div>
              <div className="rail-tag-list">
                {railTags.map(({ count, tag }) => (
                  <button
                    aria-current={selectedTags.includes(tag) ? "page" : undefined}
                    key={tag}
                    onClick={() => toggleTagFilter(tag)}
                    type="button"
                  >
                    <span>#{tag}</span><small>{count}</small>
                  </button>
                ))}
              </div>
            </div>

            <nav aria-label="Workspace utilities" className="rail-utilities">
              <button
                aria-current={view === "sync" ? "page" : undefined}
                onClick={() => navigateToView("sync")}
                type="button"
              >
                <span className="rail-destination"><AppIcon name="sync" />Sync</span><small>{libraryState.pendingCount} pending</small>
              </button>
              <button
                aria-current={view === "settings" ? "page" : undefined}
                onClick={() => navigateToView("settings")}
                type="button"
              >
                <span className="rail-destination"><AppIcon name="settings" />Settings</span>
              </button>
            </nav>
          </div>
        </aside>

        <main id="workspace" tabIndex={-1}>
          <h1 className="sr-only">ResearchPocket owner library</h1>

        {readerItem ? (
          <ReaderView
            busy={busyAction !== null}
            item={items.find((item) => item.id === readerItem.id) ?? readerItem}
            onBack={closeReader}
            onDelete={deleteItem}
            onFavorite={toggleFavorite}
            onAddSuggestedTags={addSuggestedTags}
            onAppendToNote={appendToNote}
            onSetSuggestedTitle={setSuggestedTitle}
            onOpenAssistantSettings={openAssistantSettings}
            capturing={capturingIds.has(readerItem.id)}
            onCapturePage={requestPageCapture}
            pendingCapture={pendingCaptures.get(readerItem.id) ?? null}
            onKeepCapture={keepPendingCapture}
            onDiscardCapture={discardPendingCapture}
            onSaveEdit={saveReaderEdit}
            tagVocabulary={tagVocabulary}
            documents={zenDocuments}
            onOpenDocument={(documentId) => {
              setReaderItem(null);
              navigateToView("zen");
              void openZenDocument(documentId);
            }}
          />
        ) : null}

        <SyncPanel
          activeItemIds={new Set(items.filter((item) => !item.deleted).map((item) => item.id))}
          busy={busyAction !== null}
          hidden={view !== "sync" || readerItem !== null}
          onDeletePendingItem={(itemId) => {
            const item = items.find((candidate) => candidate.id === itemId);
            if (item && !item.deleted) void deleteItem(item);
          }}
          pendingChanges={libraryState.pendingChanges}
          pendingCount={libraryState.pendingCount}
          state={syncState}
        />

        <SettingsPanel
          activeProfileId={activeProfileId}
          density={density}
          hidden={view !== "settings" || readerItem !== null}
          imageBackground={imageBackground}
          onDensityChange={setDensity}
          onImageBackgroundChange={setImageBackground}
          onProfilesChanged={refreshProfiles}
          onReaderMeasureChange={setReaderMeasure}
          font={font}
          onFontChange={setFont}
          onSwitchLibrary={switchLibrary}
          onThemeChange={setTheme}
          profiles={profiles}
          readerMeasure={readerMeasure}
          theme={theme}
        />

        <ZenWorkspace
          busy={busyAction !== null}
          documents={zenDocuments}
          hidden={view !== "zen" || readerItem !== null}
          onClose={closeZenDocument}
          onCreate={(title) => void createZenDocument(title)}
          onDelete={(documentId) => void removeZenDocument(documentId)}
          onLeave={() => navigateToView("library")}
          onOpen={(documentId) => void openZenDocument(documentId)}
          onSaveBody={(documentId, body) => void saveZenBody(documentId, body)}
          onSaveTitle={(documentId, title) => void saveZenTitle(documentId, title)}
          open={openZen}
          resolveMention={resolveZenMention}
          onOpenAssistantSettings={openAssistantSettings}
          linkTargets={[
            ...zenDocuments.filter((doc) => !doc.deleted).map((doc) => ({
              kind: "zen" as const, id: doc.documentId,
              title: doc.title?.trim() || "Untitled document", detail: "Zen",
            })),
            ...items.filter((item) => !item.deleted).map((item) => ({
              kind: "item" as const, id: item.id,
              title: item.title?.trim() || item.url, detail: item.url,
            })),
          ]}
          onOpenItem={(itemId) => {
            const item = items.find((entry) => entry.id === itemId && !entry.deleted);
            if (item) openReader(item);
          }}
        />

        <TodayView
          documents={zenDocuments}
          hidden={view !== "today" || readerItem !== null}
          items={items}
          mentions={zenMentions}
          onOpenDocument={(documentId) => {
            navigateToView("zen");
            void openZenDocument(documentId);
          }}
          onOpenItem={(itemId) => {
            const item = items.find((entry) => entry.id === itemId && !entry.deleted);
            if (item) openReader(item);
          }}
        />

          <section
          aria-busy={searchPending}
          aria-labelledby="library-heading"
          className="library-section"
          hidden={view !== "library" || readerItem !== null}
          id="library"
        >
          <div className="library-heading-row">
            <div className="library-title">
              <h2 id="library-heading">
                {favoriteOnly ? "Favorites" : filter === "deleted" ? "Archive" : selectedTags.length === 1 ? `#${selectedTags[0]}` : "All saves"}
              </h2>
              <p className="library-count">{pluralize(visibleItems.length, "item")}</p>
            </div>
            <div className="library-view-controls">
              {/* Order is a list idea, but its reserved space keeps the view
                  switch anchored when the graph is selected. */}
              <label
                aria-hidden={libraryMode !== "list"}
                className={`sort-control${libraryMode === "list" ? "" : " sort-control-hidden"}`}
              >
                <span className="sr-only">Sort order</span>
                <select
                  disabled={libraryMode !== "list"}
                  onChange={(event) => setSortMode(event.target.value as SortMode)}
                  value={sortMode}
                >
                  <option value="recent">newest ↓</option>
                  <option value="oldest">oldest ↑</option>
                  <option value="title">title A–Z</option>
                </select>
              </label>
              <div aria-label="Library projection" className="library-mode" role="group">
                <button
                  aria-pressed={libraryMode === "list"}
                  onClick={() => changeLibraryMode("list")}
                  type="button"
                >
                  List
                </button>
                <button
                  aria-pressed={libraryMode === "graph"}
                  onClick={() => changeLibraryMode("graph")}
                  type="button"
                >
                  Graph
                </button>
              </div>
            </div>
          </div>

          <div className="library-search-row">
            <Omnibar
              busy={busyAction !== null}
              onAdd={addItem}
              onQueryChange={setQuery}
              query={query}
            />
            <button
              aria-controls="library-filters"
              aria-expanded={filtersOpen}
              className="filter-trigger"
              onClick={() => setFiltersOpen((open) => !open)}
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20">
                <path d="M3 5h14M6 10h8M8.5 15h3" />
              </svg>
              <span>Filters</span>
              {appliedFilterCount > 0 ? (
                <span className="filter-trigger-count">{appliedFilterCount}</span>
              ) : null}
            </button>
          </div>

          <div
            aria-label="Library filters"
            className="library-filters"
            hidden={!filtersOpen}
            id="library-filters"
            role="region"
          >
            <div className="filter-controls">
              <label>
                <select
                  aria-label="Search fields"
                  id="search-scope"
                  name="search-scope"
                  onChange={(event) => setSearchScope(event.target.value as SearchScope)}
                  value={searchScope}
                >
                  <option value="all">All fields</option>
                  <option value="title">Title</option>
                  <option value="url">URL</option>
                  <option value="context">Context</option>
                  <option value="tags">Tags</option>
                </select>
              </label>
              <label>
                <select
                  aria-label="Item state"
                  id="lifecycle-filter"
                  name="lifecycle-filter"
                  onChange={(event) => setFilter(event.target.value as LifecycleFilter)}
                  value={filter}
                >
                  <option value="active">Active {activeCount}</option>
                  <option value="deleted">Deleted {deletedCount}</option>
                  <option value="all">All {items.length}</option>
                </select>
              </label>
              <label>
                <select
                  aria-label="Sort order"
                  id="sort-mode"
                  name="sort-mode"
                  onChange={(event) => setSortMode(event.target.value as SortMode)}
                  value={sortMode}
                >
                  <option value="recent">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="title">Title</option>
                </select>
              </label>
              <label className="filter-favorite">
                <input
                  checked={favoriteOnly}
                  id="favorite-filter"
                  name="favorite-filter"
                  onChange={(event) => setFavoriteOnly(event.target.checked)}
                  type="checkbox"
                />
                <span>Favorites</span>
              </label>
              <div className="filter-actions">
                {appliedFilterCount > 0 ? (
                  <button
                    className="filter-reset"
                    onClick={() => {
                      setFilter("active");
                      setSearchScope("all");
                      setFavoriteOnly(false);
                      setSelectedTags([]);
                      setTagSearch("");
                      setTagMatchMode("all");
                      setSortMode("recent");
                    }}
                    type="button"
                  >
                    Clear
                  </button>
                ) : null}
                <button
                  aria-label="Close filters"
                  className="filter-close"
                  onClick={() => setFiltersOpen(false)}
                  title="Close filters"
                  type="button"
                >
                  <AppIcon name="close" />
                </button>
              </div>
            </div>
            {knownTags.length > 0 ? (
              <fieldset aria-label="Tag filters" className="tag-filter-group">
                <legend className="sr-only">Tags</legend>
                <label className="tag-filter-search">
                  <input
                    aria-label="Find tags"
                    autoComplete="off"
                    id="tag-filter-search"
                    name="tag-filter-search"
                    onChange={(event) => setTagSearch(event.target.value)}
                    placeholder="Find a tag…"
                    type="search"
                    value={tagSearch}
                  />
                </label>
                <div aria-label="Tag filter selection" className="tag-filter-options">
                  {selectedTags.map((tag) => (
                    <button
                      aria-label={`${tag} ×, remove tag filter`}
                      aria-pressed="true"
                      key={tag}
                      onClick={() =>
                        setSelectedTags((current) =>
                          current.filter((value) => value !== tag),
                        )
                      }
                      type="button"
                    >
                      {tag} ×
                    </button>
                  ))}
                  {tagFilterMatches.map((tag) => (
                    <button
                      aria-label={`+ ${tag}, add tag filter`}
                      aria-pressed="false"
                      key={tag}
                      onClick={() => {
                        setSelectedTags((current) => [...current, tag]);
                        setTagSearch("");
                      }}
                      type="button"
                    >
                      + {tag}
                    </button>
                  ))}
                  {tagSearch.trim() && tagFilterMatches.length === 0 ? (
                    <span className="tag-filter-empty">No matching tags</span>
                  ) : null}
                </div>
                {selectedTags.length > 1 ? (
                  <label>
                    <select
                      aria-label="Tag matching"
                      id="tag-match-mode"
                      name="tag-match-mode"
                      onChange={(event) =>
                        setTagMatchMode(event.target.value as TagMatchMode)
                      }
                      value={tagMatchMode}
                    >
                      <option value="all">All selected tags</option>
                      <option value="any">Any selected tag</option>
                    </select>
                  </label>
                ) : null}
              </fieldset>
            ) : null}
          </div>

          <p className="result-count">
            {searchPending ? "Updating…" : pluralize(visibleItems.length, "result")}
          </p>

          {visibleItems.length === 0 ? (
            <EmptyLibrary filter={filter} hasQuery={query.trim().length > 0} />
          ) : libraryMode === "graph" ? (
            <LibraryGraph
              busy={busyAction !== null}
              hidden={view !== "library" || readerItem !== null}
              items={visibleItems}
              mentions={zenMentions}
              onDeleteItem={(itemId) => {
                const item = items.find((candidate) => candidate.id === itemId);
                if (item) void deleteItem(item);
              }}
              onEditItem={(itemId, opener) => {
                const item = items.find((candidate) => candidate.id === itemId);
                if (item) openEditor(item, opener);
              }}
              onFilterTag={toggleTagFilter}
              onFavoriteItem={(itemId) => {
                const item = items.find((candidate) => candidate.id === itemId);
                if (item) void toggleFavorite(item);
              }}
              onOpenItem={(itemId) => {
                const item = items.find((candidate) => candidate.id === itemId);
                if (item) openReader(item);
              }}
              onRestoreItem={(itemId) => {
                const item = items.find((candidate) => candidate.id === itemId);
                if (item) void restoreItem(item);
              }}
              selectedTags={selectedTags}
            />
          ) : (
            <ol className={`item-list item-list-${density}`}>
              {renderedItems.map((item) => (
                <LibraryItem
                  busy={busyAction !== null}
                  item={item}
                  key={item.id}
                  onCapturePage={requestPageCapture}
                  onDelete={deleteItem}
                  onEdit={openEditor}
                  onFavorite={toggleFavorite}
                  onRead={openReader}
                  onRestore={restoreItem}
                  onToggleTagFilter={toggleTagFilter}
                  selectedTags={selectedTags}
                />
              ))}
            </ol>
          )}
          {libraryMode === "list" && renderedItems.length < visibleItems.length ? (
            <button
              className="list-more"
              onClick={() => setVisibleLimit((current) => current + LIST_BATCH_SIZE)}
              type="button"
            >
              Show {Math.min(LIST_BATCH_SIZE, visibleItems.length - renderedItems.length)} more
            </button>
          ) : null}
          <div aria-atomic="true" aria-live="polite" className="sr-only">
            {searchPending
              ? "Updating library results."
              : libraryMode === "graph"
                ? `Graphing ${pluralize(visibleItems.length, "result")}`
                : `Showing ${renderedItems.length.toLocaleString()} of ${pluralize(visibleItems.length, "result")}`}
          </div>
          <footer className="keyboard-footer">
            <span><b>/</b> search</span>
            <span><b>⌘V</b> save a URL</span>
            <span><b>⏎</b> reader</span>
            {libraryMode === "graph" ? <span><b>0</b> fit all</span> : null}
            {libraryMode === "graph" ? <span><b>+/-</b> zoom</span> : null}
            {libraryMode === "graph" ? <span><b>C</b> focus</span> : null}
          </footer>
          </section>
        </main>
        {/* Zen moved into the chip strip, so this keeps only what the strip and
            the omnibar cannot carry: an authored capture, and Settings. It is
            gone entirely under a pushed screen, which has its own footer. */}
        {pushedScreen || readerItem ? null : (
          <nav aria-label="Mobile actions" className="mobile-actions">
            <button className="primary-button" onClick={(event) => openCapture(event.currentTarget)} type="button">＋ New save</button>
            <button className="secondary-button" onClick={() => navigateToView("settings")} type="button">Settings</button>
          </nav>
        )}
      </div>

      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {undoNotice ? (
        <div className="undo-notice" role="status">
          <span>{undoNotice.message}</span>
          <button
            disabled={busyAction !== null}
            onClick={() => void undoLastChange()}
            type="button"
          >
            Undo
          </button>
          <button
            aria-label="Dismiss undo"
            className="undo-dismiss"
            disabled={busyAction !== null}
            onClick={() => setUndoNotice(null)}
            type="button"
          >
            <AppIcon name="close" />
          </button>
        </div>
      ) : null}

      {displayedError && !editingItem && !capturing ? (
        <div className="error-banner" role="alert">
          <span>{displayedError}</span>
          {localError ? (
            <button onClick={() => setLocalError(null)} type="button">
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}

      {editingItem ? (
          <EditDialog
            busy={busyAction !== null}
            error={localError}
            item={editingItem}
            knownTags={knownTags}
          onClose={closeEditor}
          onSave={saveEdit}
        />
      ) : null}

      {capturing ? (
        <CaptureDialog
          busy={busyAction !== null}
          error={localError}
          knownTags={knownTags}
          onAdd={addItem}
          onClose={closeCapture}
        />
      ) : null}

      {commandOpen ? (
        <CommandPalette
          items={items.filter((item) => !item.deleted)}
          libraries={profiles.filter((profile) => profile.id !== activeProfileId)}
          onClose={() => setCommandOpen(false)}
          onFilterTag={(tag) => {
            navigateToView("library");
            setSelectedTags([tag]);
            setCommandOpen(false);
          }}
          onNewLibrary={() => {
            setCommandOpen(false);
            void createLibrary();
          }}
          onNewSave={() => {
            setCommandOpen(false);
            setCapturing(true);
          }}
          onNewZenDocument={() => {
            setCommandOpen(false);
            navigateToView("zen");
            void createZenDocument("");
          }}
          onOpenItem={(item) => {
            openReader(item);
            setCommandOpen(false);
          }}
          onOpenZenDocument={(documentId) => {
            setCommandOpen(false);
            navigateToView("zen");
            void openZenDocument(documentId);
          }}
          onOpenToday={() => {
            setCommandOpen(false);
            navigateToView("today");
          }}
          onOpenZenWorkspace={() => {
            setCommandOpen(false);
            setOpenZen(null);
            navigateToView("zen");
          }}
          onSwitchLibrary={(profileId) => {
            setCommandOpen(false);
            void switchLibrary(profileId);
          }}
          zenDocuments={zenDocuments}
          onSync={() => {
            navigateToView("sync");
            setCommandOpen(false);
          }}
          tags={tagCounts}
        />
      ) : null}

      {shortcutsOpen ? (
        <KeyboardShortcutsDialog onClose={() => setShortcutsOpen(false)} />
      ) : null}

    </div>
  );
}

function BootScreen() {
  return (
    <main aria-busy="true" aria-live="polite" className="boot-shell">
      <span aria-hidden="true" className="welcome-monogram">rp</span>
      <h1>Opening library…</h1>
    </main>
  );
}

function Welcome({
  busy,
  error,
  onInitialize,
  onRestore,
  restoreFirst,
}: {
  busy: boolean;
  error: string | null;
  onInitialize: () => Promise<void>;
  onRestore: () => Promise<void>;
  restoreFirst: boolean;
}) {
  useEffect(() => {
    if (busy) return;

    function handleShortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isInteractive =
        target?.matches("button, a, input, textarea, select") ||
        target?.isContentEditable;
      if (
        isInteractive ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        void onInitialize();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        void onRestore();
      }
    }

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [busy, onInitialize, onRestore]);

  return (
    <main className="welcome-shell">
      <section aria-labelledby="welcome-heading" className="welcome-card">
        <div aria-hidden="true" className="welcome-monogram">
          rp
        </div>
        <h1 id="welcome-heading">
          {restoreFirst
            ? "Bring your library into this browser."
            : "Set up this browser."}
        </h1>
        {error ? <p role="alert">{error}</p> : null}

        <div className="onboarding-options">
          <button className={!restoreFirst ? "onboarding-choice onboarding-choice-priority" : "onboarding-choice"} disabled={busy} onClick={() => void onInitialize()} type="button">
            <span aria-hidden="true">&gt;</span>
            <span><strong>Create a local library</strong><small>Starts empty. Sync later.</small></span>
            <kbd>↵</kbd>
          </button>
          <button className={restoreFirst ? "onboarding-choice onboarding-choice-priority" : "onboarding-choice"} disabled={busy} onClick={() => void onRestore()} type="button">
            <span aria-hidden="true">&gt;</span>
            <span><strong>Restore from sync</strong><small>Already syncing elsewhere? Restore before creating.</small></span>
            <kbd>R</kbd>
          </button>
        </div>

        <p className="welcome-footnote">
          <a href="../">Product overview</a>
        </p>
      </section>
    </main>
  );
}

function LibrarySettings({
  activeProfileId,
  onProfilesChanged,
  onSwitchLibrary,
  profiles,
}: {
  activeProfileId: string | null;
  onProfilesChanged: () => Promise<void>;
  onSwitchLibrary: (profileId: string) => Promise<void>;
  profiles: LibraryProfile[];
}) {
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await onProfilesChanged();
    } catch (caught) {
      setError(readError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-group">
      <div>
        <h3>Libraries</h3>
      </div>

      <div className="library-settings">
        <ul className="library-list">
          {profiles.map((profile) => {
            const current = profile.id === activeProfileId;
            return (
              <li className="library-row" key={profile.id}>
                <div className="library-row-copy">
                  <p>
                    {profile.name}
                    {current ? <span className="status-label"> open</span> : null}
                  </p>
                  <p>
                    {profile.lastOpenedAt
                      ? `Last opened ${formatDateTime(profile.lastOpenedAt)}`
                      : "Not opened yet"}
                  </p>
                </div>
                <div className="library-row-actions">
                  {current ? null : (
                    <button
                      disabled={busy}
                      onClick={() => void onSwitchLibrary(profile.id)}
                      type="button"
                    >
                      Open
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const name = window.prompt("Rename library", profile.name);
                        if (name === null) return;
                        await renameProfile(profile.id, name);
                      })
                    }
                    type="button"
                  >
                    Rename
                  </button>
                  <button
                    disabled={busy || profiles.length === 1}
                    onClick={() =>
                      void run(async () => {
                        const confirmed = window.confirm(
                          `Delete the local copy of "${profile.name}"? Its GitHub repository is not touched, so you can reconnect to restore it.`,
                        );
                        if (!confirmed) return;
                        const next = await deleteProfile(profile.id);
                        if (profile.id === activeProfileId) await onSwitchLibrary(next.id);
                      })
                    }
                    type="button"
                  >
                    Delete local copy
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <form
          className="library-create"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const created = await createProfile(newName);
              setNewName("");
              await onSwitchLibrary(created.id);
            });
          }}
        >
          <label className="field">
            <span>New library</span>
            <input
              autoCapitalize="none"
              autoComplete="off"
              name="library-name"
              onChange={(event) => setNewName(event.target.value)}
              placeholder="Team research"
              required
              value={newName}
            />
          </label>
          <button className="secondary-button" disabled={busy} type="submit">
            Create and open
          </button>
        </form>

        {error ? <p className="sync-error" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}

function SettingsPanel({
  activeProfileId,
  density,
  hidden,
  imageBackground,
  onDensityChange,
  onImageBackgroundChange,
  onProfilesChanged,
  onReaderMeasureChange,
  font,
  onFontChange,
  onSwitchLibrary,
  onThemeChange,
  profiles,
  readerMeasure,
  theme,
}: {
  activeProfileId: string | null;
  density: Density;
  hidden: boolean;
  imageBackground: string;
  onDensityChange: (density: Density) => void;
  onImageBackgroundChange: (color: string) => void;
  onProfilesChanged: () => Promise<void>;
  onReaderMeasureChange: (measure: ReaderMeasure) => void;
  font: string;
  onFontChange: (font: string) => void;
  onSwitchLibrary: (profileId: string) => Promise<void>;
  onThemeChange: (theme: ThemeColors) => void;
  profiles: LibraryProfile[];
  readerMeasure: ReaderMeasure;
  theme: ThemeColors;
}) {
  const selectedPreset =
    THEME_PRESETS.find(({ colors }) => themesEqual(theme, colors))?.id ?? "custom";

  return (
    <section
      aria-labelledby="settings-heading"
      className="settings-section"
      hidden={hidden}
      id="settings"
    >
      <header className="settings-heading">
        <h2 id="settings-heading">Settings</h2>
      </header>

      <LibrarySettings
        activeProfileId={activeProfileId}
        onProfilesChanged={onProfilesChanged}
        onSwitchLibrary={onSwitchLibrary}
        profiles={profiles}
      />

      <div className="settings-group">
        <div>
          <h3>Appearance</h3>
        </div>
        <div className="appearance-settings">
          <label className="setting-row" htmlFor="compact-mode">
            <span>
              <strong>Compact mode</strong>
            </span>
            <input
              checked={density === "compact"}
              id="compact-mode"
              onChange={(event) =>
                onDensityChange(event.target.checked ? "compact" : "comfortable")
              }
              type="checkbox"
            />
          </label>
          <label className="setting-row" htmlFor="reader-measure">
            <span>
              <strong>Reading width</strong>
            </span>
            <select
              id="reader-measure"
              onChange={(event) =>
                onReaderMeasureChange(event.target.value as ReaderMeasure)
              }
              value={readerMeasure}
            >
              {READER_MEASURES.map(({ id, label }) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>
          <div className="setting-row">
            <label htmlFor="font-family">
              <strong>Font</strong>
            </label>
            <span className="font-setting">
              <input
                autoCapitalize="none"
                autoComplete="off"
                id="font-family"
                list="font-suggestions"
                maxLength={FONT_NAME_LIMIT}
                onChange={(event) => onFontChange(event.target.value)}
                placeholder="TX-02 (default)"
                spellCheck={false}
                value={font}
              />
              <datalist id="font-suggestions">
                {FONT_SUGGESTIONS.map((name) => <option key={name} value={name} />)}
              </datalist>
              <button
                className="secondary-button"
                disabled={!font}
                onClick={() => onFontChange("")}
                type="button"
              >
                Reset
              </button>
            </span>
          </div>
          <fieldset className="theme-editor">
            <legend>Color theme</legend>
            <label className="theme-preset" htmlFor="theme-preset">
              <span>
                <strong>Theme preset</strong>
              </span>
              <select
                id="theme-preset"
                onChange={(event) => {
                  const preset = THEME_PRESETS.find(
                    ({ id }) => id === event.target.value,
                  );
                  if (preset) onThemeChange({ ...preset.colors });
                }}
                value={selectedPreset}
              >
                {selectedPreset === "custom" ? (
                  <option value="custom">Custom</option>
                ) : null}
                {THEME_PRESETS.map(({ id, label }) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </label>
            <div className="theme-color-grid">
              {THEME_FIELDS.map(({ key, label }) => (
                <label htmlFor={`theme-${key}`} key={key}>
                  <span>{label}</span>
                  <input
                    id={`theme-${key}`}
                    onChange={(event) =>
                      onThemeChange({ ...theme, [key]: event.target.value })
                    }
                    type="color"
                    value={theme[key]}
                  />
                  <code>{theme[key]}</code>
                </label>
              ))}
            </div>
            <button
              className="secondary-button theme-reset"
              disabled={themesEqual(theme, DEFAULT_THEME)}
              onClick={() => onThemeChange({ ...DEFAULT_THEME })}
              type="button"
            >
              Reset to default theme
            </button>
          </fieldset>
          <fieldset className="theme-editor image-background-editor">
            <legend>Transparent image background</legend>
            <label htmlFor="image-background">
              <span>Color</span>
              <input
                id="image-background"
                onChange={(event) =>
                  onImageBackgroundChange(event.target.value)
                }
                type="color"
                value={imageBackground}
              />
              <code>{imageBackground}</code>
            </label>
            <button
              className="secondary-button theme-reset"
              disabled={imageBackground === DEFAULT_IMAGE_BACKGROUND}
              onClick={() =>
                onImageBackgroundChange(DEFAULT_IMAGE_BACKGROUND)
              }
              type="button"
            >
              Reset image background
            </button>
          </fieldset>
        </div>
      </div>

      <AssistantSettings />

      <div className="settings-group settings-keyboard">
        <div>
          <h3>Keyboard</h3>
        </div>
        <dl className="shortcut-list">
          <div><dt>Command palette</dt><dd><kbd>{isMacPlatform() ? "⌘ Shift P" : "Ctrl Shift P"}</kbd></dd></div>
          <div><dt>Search library</dt><dd><kbd>/</kbd></dd></div>
          <div><dt>Close a focused view</dt><dd><kbd>Esc</kbd></dd></div>
        </dl>
      </div>

      <div className="settings-group">
        <div>
          <h3>Local data</h3>
        </div>
        <p className="settings-status"><span aria-hidden="true" className="status-dot" /> Browser storage enabled</p>
      </div>
    </section>
  );
}

function SyncPanel({
  activeItemIds,
  busy,
  hidden,
  onDeletePendingItem,
  pendingChanges,
  pendingCount,
  state,
}: {
  activeItemIds: ReadonlySet<string>;
  busy: boolean;
  hidden: boolean;
  onDeletePendingItem: (itemId: string) => void;
  pendingChanges: PendingSyncChange[];
  pendingCount: number;
  state: BrowserSyncState;
}) {
  const [repository, setRepository] = useState("");
  const [branch, setBranch] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    setFormError(null);
  }, [state.configuration]);

  async function connect(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const credential = readSyncCredential(form);
    setFormError(null);
    try {
      await browserSync.connect({ repository, branch, ...credential });
      form.reset();
    } catch (error) {
      setFormError(readError(error));
    } finally {
      clearCredentialInput(form);
    }
  }

  async function unlock(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const credential = readSyncCredential(form);
    setFormError(null);
    try {
      await browserSync.unlock(credential);
      form.reset();
    } catch (error) {
      setFormError(readError(error));
    } finally {
      clearCredentialInput(form);
    }
  }

  async function syncNow() {
    setFormError(null);
    try {
      await browserSync.syncNow();
    } catch (error) {
      setFormError(readError(error));
    }
  }

  async function changeRememberedToken(remember: boolean) {
    setFormError(null);
    try {
      if (remember) await browserSync.rememberActiveCredential();
      else await browserSync.stopRememberingCredential();
    } catch (error) {
      setFormError(readError(error));
    }
  }

  const error = formError ?? state.error;
  const remote = state.configuration;
  const canSync = Boolean(remote && state.credentialAvailable);
  const status = state.syncing
    ? state.status
    : !online
      ? "Offline · changes saved locally"
      : error
        ? "Sync needs attention"
        : !remote
          ? "Not connected"
          : !state.credentialAvailable
            ? "Token required"
            : pendingCount > 0
              ? `${pluralize(pendingCount, "change")} waiting`
              : remote.lastSuccessAt
                ? "Up to date"
                : "Ready to sync";

  return (
    <section aria-labelledby="sync-heading" className="sync-section" hidden={hidden}>
      <header className="sync-header">
        <h2 id="sync-heading">Sync</h2>
        {canSync ? (
          <button
            className="primary-button"
            disabled={state.syncing || !online}
            onClick={() => void syncNow()}
            type="button"
          >
            {state.syncing ? "Syncing…" : error ? "Retry sync" : "Sync now"}
          </button>
        ) : null}
      </header>

      <div className="sync-status-line">
        <span role="status">{status}</span>
        {remote?.lastSuccessAt ? (
          <span>Last synced {formatDateTime(remote.lastSuccessAt)}</span>
        ) : null}
      </div>
      {error ? <p className="sync-error" role="alert">{error}</p> : null}
      {state.credentialWarning ? <p className="sync-help" role="status">{state.credentialWarning}</p> : null}

      <details className="sync-settings" open={!remote || !state.credentialAvailable}>
        <summary>{remote ? `${remote.owner}/${remote.repository}` : "Connect GitHub"}</summary>
        {remote ? <p className="sync-branch-note">Branch: {remote.branch}</p> : null}
        {!remote || !state.credentialAvailable ? (
          <form className="sync-form" onSubmit={(event) => void (remote ? unlock(event) : connect(event))}>
            <fieldset className="sync-inputs" disabled={state.syncing}>
              {!remote ? (
                <>
                  <label className="field">
                    <span>Private repository</span>
                    <input
                      autoCapitalize="none"
                      autoComplete="off"
                      id="sync-repository"
                      name="repository"
                      onChange={(event) => setRepository(event.target.value)}
                      placeholder="owner/private-repository"
                      required
                      spellCheck={false}
                      value={repository}
                    />
                  </label>
                  <details className="sync-advanced">
                    <summary>Branch options</summary>
                    <label className="field">
                      <span>Branch <small>optional</small></span>
                      <input
                        autoCapitalize="none"
                        autoComplete="off"
                        id="sync-branch"
                        name="branch"
                        onChange={(event) => setBranch(event.target.value)}
                        placeholder="Use repository default"
                        spellCheck={false}
                        value={branch}
                      />
                    </label>
                  </details>
                </>
              ) : null}
              <TokenFields />
              <button className="primary-button" disabled={!online} type="submit">
                {state.syncing ? "Syncing…" : remote ? "Unlock and sync" : "Connect and sync"}
              </button>
            </fieldset>
          </form>
        ) : (
          <>
            <label className="check-field sync-session-choice">
              <input
                aria-describedby={state.credentialRemembered ? undefined : "saved-token-help"}
                checked={state.credentialRemembered}
                disabled={state.syncing || (!state.credentialRemembered && !online)}
                onChange={(event) => void changeRememberedToken(event.target.checked)}
                type="checkbox"
              />
              <span>Remember token in this browser</span>
            </label>
            {state.credentialRemembered ? null : (
              <p className="sync-help" id="saved-token-help">
                Only in a browser you trust: anyone using this browser profile can use the token.
              </p>
            )}
            <button
              className="secondary-button"
              disabled={state.syncing}
              onClick={() => { setFormError(null); void browserSync.forgetCredential(); }}
              type="button"
            >
              Forget token
            </button>
            <p className="sync-help">Local edits stay. The token is not revoked on GitHub.</p>
          </>
        )}
      </details>

      <PendingSyncChanges
        activeItemIds={activeItemIds}
        changes={pendingChanges}
        mutating={busy}
        onDeleteItem={onDeletePendingItem}
        pendingCount={pendingCount}
        syncing={state.syncing}
      />
    </section>
  );
}

function PendingSyncChanges({
  activeItemIds,
  changes,
  mutating,
  onDeleteItem,
  pendingCount,
  syncing,
}: {
  activeItemIds: ReadonlySet<string>;
  changes: PendingSyncChange[];
  mutating: boolean;
  onDeleteItem: (itemId: string) => void;
  pendingCount: number;
  syncing: boolean;
}) {
  const [visibleLimit, setVisibleLimit] = useState(10);
  const documentCount = Math.max(0, pendingCount - changes.length);

  return (
    <section aria-busy={syncing} aria-labelledby="sync-pending-heading" className="sync-pending">
      <div className="sync-pending-heading">
        <h3 id="sync-pending-heading">Pending changes</h3>
        <span>{pendingCount}</span>
      </div>
      {documentCount > 0 ? (
        <p className="sync-document-changes">{pluralize(documentCount, "document change")}</p>
      ) : null}
      {changes.length > 0 ? (
        <ol className="sync-change-list">
          {changes.slice(0, visibleLimit).map((change) => (
            <li key={change.path}>
              <details className="sync-change">
                <summary>
                  <span className="sync-change-kind">{pendingChangeAction(change.kind)}</span>
                  <span className="sync-change-label">{change.label}</span>
                  <time dateTime={change.enqueuedAt} title={formatDateTime(change.enqueuedAt)}>
                    {formatDate(change.enqueuedAt)}
                  </time>
                </summary>
                <div className="sync-change-details">
                  <p>{formatDateTime(change.enqueuedAt)} · {pendingChangeDetails(change)}</p>
                  {change.kind === "create" && change.itemId && activeItemIds.has(change.itemId) ? (
                    <button
                      aria-label={`Delete pending item ${change.label}`}
                      className="sync-change-delete"
                      disabled={syncing || mutating}
                      onClick={() => onDeleteItem(change.itemId!)}
                      type="button"
                    >
                      Delete item
                    </button>
                  ) : null}
                </div>
              </details>
            </li>
          ))}
        </ol>
      ) : pendingCount === 0 ? (
        <p className="sync-pending-empty">No pending changes.</p>
      ) : null}
      {changes.length > visibleLimit ? (
        <button
          className="secondary-button sync-show-more"
          onClick={() => setVisibleLimit((limit) => limit + 10)}
          type="button"
        >
          Show {Math.min(10, changes.length - visibleLimit)} more
        </button>
      ) : null}
    </section>
  );
}

function TokenFields() {
  return (
    <>
      <label className="field sync-token-field">
        <span>Fine-grained GitHub token</span>
        <input
          aria-describedby="sync-token-help"
          autoCapitalize="none"
          autoComplete="off"
          id="github-token"
          name="github-token"
          required
          spellCheck={false}
          type="password"
        />
      </label>
      <label className="check-field sync-session-choice">
        <input
          aria-describedby="remember-token-help"
          id="remember-in-browser"
          name="remember-in-browser"
          type="checkbox"
        />
        <span>Remember token in this browser</span>
      </label>
      <p className="sync-help" id="remember-token-help">
        Only in a browser you trust: anyone using this browser profile can use the token.
      </p>
      <p className="sync-help" id="sync-token-help">
        Expiring token · private data repository only · Contents read/write.
      </p>
    </>
  );
}

/**
 * One field for the two things a library is asked for: find something, or take
 * something in. Typing filters as you go; a pasted URL turns the same field
 * into a save, which is why it replaced a capture form, a search box and a
 * filter button standing in a row.
 *
 * A save needs the scheme. Without it "inkandswitch.com" is indistinguishable
 * from a search for that host, and guessing wrong writes an item.
 */
function Omnibar({
  busy,
  onAdd,
  onQueryChange,
  query,
}: {
  busy: boolean;
  onAdd: (input: AddInput) => Promise<boolean>;
  onQueryChange: (value: string) => void;
  query: string;
}) {
  const parsed = readOmnibarUrl(query);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed) return;
    if (await onAdd({ favorite: false, tags: parsed.tags, url: parsed.url } as AddInput)) {
      onQueryChange("");
    }
  }

  return (
    <form className="omnibar" onSubmit={(event) => void submit(event)} role="search">
      <label className="sr-only" htmlFor="library-search">
        Search your library, or paste a URL to save it
      </label>
      <svg aria-hidden="true" className="search-glyph" viewBox="0 0 24 24">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m15.5 15.5 4 4" />
      </svg>
      <input
        autoCapitalize="none"
        autoComplete="off"
        disabled={busy}
        enterKeyHint={parsed ? "go" : "search"}
        id="library-search"
        name="query"
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search or paste a URL"
        type="text"
        value={query}
      />
      {parsed ? (
        <button className="omnibar-hint" disabled={busy} type="submit">
          <kbd>↵</kbd> save{parsed.tags.length > 0 ? ` · ${parsed.tags.length} tag${parsed.tags.length === 1 ? "" : "s"}` : ""}
        </button>
      ) : query ? (
        <button
          aria-label="Clear search"
          className="search-clear"
          onClick={() => onQueryChange("")}
          title="Clear search"
          type="button"
        >
          <AppIcon name="close" />
        </button>
      ) : (
        <kbd className="omnibar-key">/</kbd>
      )}
    </form>
  );
}

/** Reads an omnibar value as a save: one absolute URL plus any `#tags`. */
function readOmnibarUrl(value: string): { tags: string[]; url: string } | null {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  const urls = parts.filter((part) => /^https?:\/\/\S+$/i.test(part));
  if (urls.length !== 1) return null;
  const tags = parts
    .filter((part) => part.startsWith("#") && part.length > 1)
    .map((part) => part.slice(1));
  // Anything that is neither the URL nor a tag means this is prose, not a save.
  if (parts.length !== urls.length + tags.length) return null;
  return { tags, url: urls[0]! };
}

interface CommandOption {
  key: string;
  group: string;
  primary: string;
  detail?: string;
  hint?: string;
  run(): void;
}

function CommandPalette({
  items,
  libraries,
  onClose,
  onFilterTag,
  onNewLibrary,
  onNewSave,
  onNewZenDocument,
  onOpenItem,
  onOpenZenDocument,
  onOpenToday,
  onOpenZenWorkspace,
  onSwitchLibrary,
  onSync,
  tags,
  zenDocuments,
}: {
  items: LibraryItemView[];
  libraries: LibraryProfile[];
  onClose: () => void;
  onFilterTag: (tag: string) => void;
  onNewSave: () => void;
  onNewLibrary: () => void;
  onNewZenDocument: () => void;
  onOpenItem: (item: LibraryItemView) => void;
  onOpenZenDocument: (documentId: string) => void;
  onOpenToday: () => void;
  onOpenZenWorkspace: () => void;
  onSwitchLibrary: (profileId: string) => void;
  onSync: () => void;
  tags: { count: number; tag: string }[];
  zenDocuments: PersistedZenDocument[];
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const normalized = query.trim().toLocaleLowerCase();

  // One flat list drives selection, keyboard movement, and rendering. Offsets
  // per section used to be recomputed in four places, so every new kind of
  // result was a chance to mis-index one of them.
  const options: CommandOption[] = [
    ...tags
      .filter(({ tag }) => !normalized || tag.toLocaleLowerCase().includes(normalized))
      .slice(0, 5)
      .map(({ count, tag }) => ({
        key: `tag-${tag}`,
        group: "Tags",
        primary: `#${tag}`,
        detail: pluralize(count, "save"),
        hint: "↵ filter library",
        run: () => onFilterTag(tag),
      })),
    ...items
      .filter((item) =>
        !normalized || [item.title, item.url, ...item.tags]
          .filter(Boolean)
          .some((value) => value!.toLocaleLowerCase().includes(normalized)),
      )
      .slice(0, 6)
      .map((item) => ({
        key: `item-${item.id}`,
        group: "Saves",
        primary: item.title?.trim() || item.url,
        detail: readHostname(item.url),
        hint: item.tags.map((tag) => `#${tag}`).join(" "),
        run: () => onOpenItem(item),
      })),
    ...zenDocuments
      .filter(
        (document) =>
          !normalized ||
          (document.title ?? "").toLocaleLowerCase().includes(normalized) ||
          document.tags.some((tag) => tag.toLocaleLowerCase().includes(normalized)),
      )
      .slice(0, 5)
      .map((document) => ({
        key: `zen-${document.documentId}`,
        group: "Documents",
        primary: document.title?.trim() || "Untitled document",
        detail:
          document.todoTotal > 0
            ? `${document.todoDone}/${document.todoTotal} todos`
            : "document",
        hint: "↵ open document",
        run: () => onOpenZenDocument(document.documentId),
      })),
    ...libraries
      .filter((profile) => !normalized || profile.name.toLocaleLowerCase().includes(normalized))
      .slice(0, 4)
      .map((profile) => ({
        key: `library-${profile.id}`,
        group: "Libraries",
        primary: profile.name,
        hint: "↵ open library",
        run: () => onSwitchLibrary(profile.id),
      })),
    {
      key: "action-sync",
      group: "Actions",
      primary: "Sync",
      hint: "open status",
      run: onSync,
    },
    {
      key: "action-save",
      group: "Actions",
      primary: "Save a URL",
      hint: "new save",
      run: onNewSave,
    },
    {
      key: "action-today",
      group: "Actions",
      primary: "Today",
      hint: "what to read and work on next",
      run: onOpenToday,
    },
    {
      key: "action-zen",
      group: "Actions",
      primary: "Zen",
      hint: "open documents",
      run: onOpenZenWorkspace,
    },
    {
      key: "action-zen-new",
      group: "Actions",
      primary: "New document",
      hint: "prose, lists, todos",
      run: onNewZenDocument,
    },
    {
      key: "action-library",
      group: "Actions",
      primary: "New library",
      hint: "create and open",
      run: onNewLibrary,
    },
  ];

  function moveSelection(offset: number) {
    setActiveIndex((current) => (current + offset + options.length) % options.length);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    document
      .getElementById(`command-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <dialog
      aria-label="Search or run a command"
      className="command-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialogRef}
    >
      <div className="command-input">
        <span aria-hidden="true">&gt;</span>
        <input
          aria-activedescendant={`command-option-${activeIndex}`}
          aria-controls="command-results"
          aria-expanded="true"
          aria-label="Search saves, documents, and commands"
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (
              (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
                event.key.toLocaleLowerCase() === "n") ||
              event.key === "ArrowDown"
            ) {
              event.preventDefault();
              moveSelection(1);
            } else if (
              (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
                event.key.toLocaleLowerCase() === "p") ||
              event.key === "ArrowUp"
            ) {
              event.preventDefault();
              moveSelection(-1);
            } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              options[activeIndex]?.run();
            }
          }}
          placeholder="Search saves, documents, and commands"
          role="combobox"
          value={query}
        />
      </div>
      <div className="command-results" id="command-results" role="listbox">
        {options.map((option, index) => (
          <Fragment key={option.key}>
            {index === 0 || options[index - 1]!.group !== option.group ? (
              <p role="presentation">{option.group}</p>
            ) : null}
            <button
              aria-selected={activeIndex === index}
              className={activeIndex === index ? "command-selected" : undefined}
              id={`command-option-${index}`}
              onClick={option.run}
              onPointerEnter={() => setActiveIndex(index)}
              role="option"
              type="button"
            >
              <span>{option.primary}</span>
              {option.detail ? <small>{option.detail}</small> : null}
              {option.hint ? <em>{option.hint}</em> : null}
            </button>
          </Fragment>
        ))}
      </div>
      <footer className="command-footer"><span><b>Ctrl P/N · ↑↓</b> navigate</span><span><b>↵</b> select</span><span><b>esc</b> close</span></footer>
    </dialog>
  );
}

function KeyboardShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mac = isMacPlatform();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      aria-labelledby="shortcuts-heading"
      className="shortcuts-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialogRef}
    >
      <div className="shortcuts-heading">
        <div>
          <h2 id="shortcuts-heading">Keyboard shortcuts</h2>
          <p>Shortcuts for this workspace</p>
        </div>
        <button aria-label="Close keyboard shortcuts" onClick={onClose} type="button"><AppIcon name="close" /></button>
      </div>
      <div className="shortcuts-body">
        <section>
          <h3>Navigation</h3>
          <dl className="shortcut-list">
            <div><dt>All saves</dt><dd><kbd>{mac ? "Ctrl A" : "Ctrl Alt A"}</kbd></dd></div>
            <div><dt>Favorites</dt><dd><kbd>{mac ? "Ctrl F" : "Ctrl Alt F"}</kbd></dd></div>
            <div><dt>Archive</dt><dd><kbd>{mac ? "Ctrl V" : "Ctrl Alt V"}</kbd></dd></div>
            <div><dt>Graph</dt><dd><kbd>{mac ? "Ctrl G" : "Ctrl Alt G"}</kbd></dd></div>
            <div><dt>Documents</dt><dd><kbd>{mac ? "Ctrl D" : "Ctrl Alt D"}</kbd></dd></div>
            <div><dt>Today</dt><dd><kbd>{mac ? "Ctrl T" : "Ctrl Alt T"}</kbd></dd></div>
            <div><dt>Search library</dt><dd><kbd>/</kbd></dd></div>
          </dl>
        </section>
        <section>
          <h3>Actions</h3>
          <dl className="shortcut-list">
            <div><dt>Command palette</dt><dd><kbd>{mac ? "⌘ Shift P" : "Ctrl Shift P"}</kbd></dd></div>
            <div><dt>Undo last change</dt><dd><kbd>{mac ? "⌘ Z" : "Ctrl Z"}</kbd></dd></div>
            <div><dt>Close reader or dialog</dt><dd><kbd>Esc</kbd></dd></div>
            <div><dt>Show these shortcuts</dt><dd><kbd>?</kbd></dd></div>
          </dl>
        </section>
        <section>
          <h3>Command palette</h3>
          <dl className="shortcut-list">
            <div><dt>Move through results</dt><dd><kbd>↑ ↓</kbd></dd></div>
            <div><dt>Move through results</dt><dd><kbd>{mac ? "Ctrl P / N" : "Ctrl P / N"}</kbd></dd></div>
            <div><dt>Open selected result</dt><dd><kbd>Enter</kbd></dd></div>
          </dl>
        </section>
        <section>
          <h3>Graph</h3>
          <dl className="shortcut-list">
            <div><dt>Fit all nodes</dt><dd><kbd>0</kbd></dd></div>
            <div><dt>Zoom</dt><dd><kbd>+ / −</kbd></dd></div>
            <div><dt>Focus selected save</dt><dd><kbd>C</kbd></dd></div>
          </dl>
        </section>
      </div>
    </dialog>
  );
}

type ReaderTool = "note" | "assist" | "details";

const READER_TOOL_STORAGE_KEY = "researchpocket.ui.reader-tool";

/**
 * The panel's last state on a wide window: a tool, or "closed". A phone never
 * reads it, because there an open tool covers the page it was opened to read.
 */
function readReaderToolPreference(): ReaderTool | null {
  if (!window.matchMedia("(min-width: 48.01rem)").matches) return null;
  try {
    const stored = window.localStorage.getItem(READER_TOOL_STORAGE_KEY);
    if (stored === "closed") return null;
    if (stored === "note" || stored === "assist" || stored === "details") return stored;
  } catch {
    // Storage can be unavailable; the default below still applies.
  }
  return window.matchMedia("(min-width: 64rem)").matches ? "details" : null;
}

function writeReaderToolPreference(tool: ReaderTool | null) {
  if (!window.matchMedia("(min-width: 48.01rem)").matches) return;
  try {
    window.localStorage.setItem(READER_TOOL_STORAGE_KEY, tool ?? "closed");
  } catch {
    // A preference that cannot be kept is not worth interrupting reading for.
  }
}

const READER_TOOLS: { id: ReaderTool; label: string }[] = [
  { id: "note", label: "Note" },
  { id: "assist", label: "Assist" },
  { id: "details", label: "Details" },
];

const MARKDOWN_KEYS = [
  { label: "H", title: "Heading", linePrefix: "## " },
  { label: "B", title: "Bold", wrap: ["**", "**"] },
  { label: "link", title: "Link", wrap: ["[", "](https://)"] },
  { label: "list", title: "List item", linePrefix: "- " },
  { label: "todo", title: "Todo", linePrefix: "- [ ] " },
  { label: "code", title: "Code", wrap: ["`", "`"] },
] as const;

/**
 * The Markdown a phone keyboard makes awkward to type, applied to whichever
 * text area is being edited. Pointer-down is cancelled so the field keeps its
 * focus and the keyboard stays up.
 */
function MarkdownKeys({
  onChange,
  target,
}: {
  onChange: (value: string) => void;
  target: { current: HTMLTextAreaElement | null };
}) {
  function apply(key: (typeof MARKDOWN_KEYS)[number]) {
    const field = target.current;
    if (!field) return;
    const { selectionEnd: end, selectionStart: start, value } = field;
    let next: string;
    let shift: number;
    if ("linePrefix" in key) {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      next = value.slice(0, lineStart) + key.linePrefix + value.slice(lineStart);
      shift = key.linePrefix.length;
    } else {
      const [open, close] = key.wrap;
      next = value.slice(0, start) + open + value.slice(start, end) + close + value.slice(end);
      shift = open.length;
    }
    onChange(next);
    window.requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + shift, end + shift);
    });
  }

  return (
    <div aria-label="Markdown" className="markdown-keys" role="toolbar">
      {MARKDOWN_KEYS.map((key) => (
        <button
          aria-label={key.title}
          key={key.label}
          onClick={() => apply(key)}
          onPointerDown={(event) => event.preventDefault()}
          title={key.title}
          type="button"
        >
          {key.label}
        </button>
      ))}
    </div>
  );
}

/** A note's first non-empty line, without the Markdown that would open it. */
function firstLine(text: string) {
  const line = text.split("\n").find((candidate) => candidate.trim()) ?? "";
  return line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|>\s+)/, "").trim();
}

interface ReaderDraft {
  title: string;
  tags: string[];
  tagDraft: string;
  excerpt: string;
  /** The excerpt the editor opened with, so an untouched one is not saved. */
  excerptStart: string;
  note: string;
}

function ReaderView({
  busy,
  capturing,
  item,
  onCapturePage,
  pendingCapture,
  onKeepCapture,
  onDiscardCapture,
  onSaveEdit,
  onAddSuggestedTags,
  onAppendToNote,
  onSetSuggestedTitle,
  onBack,
  onDelete,
  onFavorite,
  onOpenAssistantSettings,
  documents,
  onOpenDocument,
  tagVocabulary,
}: {
  busy: boolean;
  capturing: boolean;
  onCapturePage: (item: LibraryItemView) => void;
  /** A recaptured page that has not replaced the saved one yet. */
  pendingCapture: string | null;
  onKeepCapture: (item: LibraryItemView) => Promise<void>;
  onDiscardCapture: (item: LibraryItemView) => void;
  onSaveEdit: (item: LibraryItemView, input: EditInput) => Promise<boolean>;
  documents: PersistedZenDocument[];
  onOpenDocument(documentId: string): void;
  item: LibraryItemView;
  onAddSuggestedTags: (item: LibraryItemView, tags: string[]) => Promise<boolean>;
  onAppendToNote: (item: LibraryItemView, text: string) => Promise<boolean>;
  onSetSuggestedTitle: (item: LibraryItemView, title: string) => Promise<boolean>;
  onOpenAssistantSettings: () => void;
  tagVocabulary: string[];
  onBack: () => void;
  onDelete: (item: LibraryItemView) => Promise<void>;
  onFavorite: (item: LibraryItemView) => Promise<void>;
}) {
  const [itemsWithImages, setItemsWithImages] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedImage, setExpandedImage] = useState<{
    image: MarkdownImage;
    opener: HTMLButtonElement;
  } | null>(null);
  const [capturedContext, setCapturedContext] = useState<string | null>(null);
  const [capturedContextError, setCapturedContextError] = useState<string | null>(
    null,
  );
  const [capturedContextLoading, setCapturedContextLoading] = useState(false);
  const [draft, setDraft] = useState<ReaderDraft | null>(null);
  // Every action that is not reading lives in one of three tools. A wide
  // window keeps the panel as the owner last left it, open on a tool or
  // closed; a phone always starts with the page alone.
  const defaultTool: ReaderTool = item.note?.trim() ? "note" : "details";
  const [tool, setTool] = useState<ReaderTool | null>(() => readReaderToolPreference());
  /** The note while it is being typed; null while it is only being read. */
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [editBody, setEditBody] = useState<"excerpt" | "note">("excerpt");
  const [copied, setCopied] = useState(false);
  const bodyEditor = useRef<HTMLTextAreaElement | null>(null);
  const noteEditor = useRef<HTMLTextAreaElement | null>(null);
  const assistant = useSyncExternalStore(assistantSession.subscribe, assistantSession.getSnapshot);
  const assistantAvailable = assistant.status === "ready" || assistant.status === "locked";
  const pageCapture = useSyncExternalStore(captureSession.subscribe, captureSession.getSnapshot);
  // Offered on every save, set up or not: asking without a key opens settings.
  const captureAvailable = pageCapture.status !== "loading";
  const requestCapture = () => onCapturePage(item);
  const imageCloseRef = useRef<HTMLButtonElement | null>(null);
  const label = item.title?.trim() || item.url;
  // The excerpt is the save's one editable body and its source of truth. A
  // captured page is a read-only original: it stands in only while there is no
  // excerpt, and its text enters the excerpt only when the owner edits it or
  // chooses to use it, so unedited captures never cost merged text.
  const authoredContext = item.excerpt?.trim() ? item.excerpt : null;
  const capture = item.capturedDocument ?? null;
  const imagesAllowed = itemsWithImages.has(item.id);

  useEffect(() => {
    setExpandedImage(null);
    setDraft(null);
    setNoteDraft(null);
    setCopied(false);
  }, [item.id]);

  function startEditing() {
    // While a save has no excerpt, editing starts from the original page; the
    // copy becomes the excerpt only if the owner changes it.
    const excerpt = authoredContext ?? capturedContext ?? "";
    setEditBody("excerpt");
    setDraft({
      title: item.title ?? "",
      tags: item.tags,
      tagDraft: "",
      excerpt,
      excerptStart: excerpt,
      note: item.note ?? "",
    });
  }

  async function saveDraft() {
    if (!draft) return;
    const input: EditInput = {
      title: optionalText(draft.title),
      tags: withTagDraft(draft.tags, draft.tagDraft),
      note: optionalText(draft.note),
      ...(draft.excerpt !== draft.excerptStart ? { excerpt: draft.excerpt } : {}),
    };
    if (await onSaveEdit(item, input)) setDraft(null);
  }

  /** Saves a typed note as an ordinary edit; an unchanged one costs nothing. */
  async function finishNote() {
    if (noteDraft === null) return true;
    const saved = noteDraft === (item.note ?? "") || (await onSaveEdit(item, { note: optionalText(noteDraft) }));
    if (saved) setNoteDraft(null);
    return saved;
  }

  async function openTool(next: ReaderTool | null) {
    // Leaving the note keeps what was typed rather than asking about it.
    if (!(await finishNote())) return;
    const opened = next === tool ? null : next;
    setTool(opened);
    writeReaderToolPreference(opened);
    if (next === "note" && next !== tool && !item.note?.trim()) setNoteDraft("");
  }

  function copyLink() {
    void navigator.clipboard?.writeText(item.url).then(() => setCopied(true), () => undefined);
  }

  async function useCapturedPage() {
    if (!capture) return;
    try {
      const markdown = capturedContext ?? (await browserSync.loadCapturedDocument(capture));
      await onSaveEdit(item, { excerpt: markdown });
    } catch (error: unknown) {
      setCapturedContextError(
        error instanceof Error ? error.message : "Captured page content could not be loaded.",
      );
    }
  }

  useEffect(() => {
    let cancelled = false;
    setCapturedContext(null);
    setCapturedContextError(null);
    const reference = item.capturedDocument;
    // Fetched only when the page is the body: the bytes live outside the
    // projection so that neither the library nor an excerpted save pulls them.
    if (!reference || authoredContext) {
      setCapturedContextLoading(false);
      return () => {
        cancelled = true;
      };
    }
    setCapturedContextLoading(true);
    void browserSync.loadCapturedDocument(reference).then(
      (markdown) => {
        if (cancelled) return;
        setCapturedContext(markdown);
        setCapturedContextLoading(false);
      },
      (error: unknown) => {
        if (cancelled) return;
        setCapturedContextError(
          error instanceof Error
            ? error.message
            : "Captured page content could not be loaded.",
        );
        setCapturedContextLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [item.id, item.capturedDocument?.sha256, authoredContext === null]);

  useEffect(() => {
    if (expandedImage) imageCloseRef.current?.focus();
  }, [expandedImage]);

  // The page is the same section in Assist, where it decides what a model can
  // read, and in Details. A recapture is shown here as a choice and replaces
  // the saved page only when the owner keeps it.
  const pageSection = (
    <section className="tool-section">
      <h3 className="tool-label">Page</h3>
      <p className="tool-text">
        {capture
          ? `Captured ${formatDate(capture.provenance.captured_at)} · ${providerLabel(capture.provenance.provider)} · ${formatBytes(capture.byte_length)}`
          : "No page captured yet."}
      </p>
      {pendingCapture !== null && capture ? (
        <>
          <p className="tool-text">
            New capture ready · {formatBytes(new Blob([pendingCapture]).size)}. The saved page is unchanged.
          </p>
          <div className="tool-rows">
            <button className="tool-row tool-row-primary" disabled={busy} onClick={() => void onKeepCapture(item)} type="button">
              Replace saved page
              <small>undo is offered</small>
            </button>
            <button className="tool-row" disabled={busy} onClick={() => onDiscardCapture(item)} type="button">
              Discard new capture
            </button>
          </div>
        </>
      ) : (
        <div className="tool-rows">
          <button className="tool-row" disabled={capturing || !captureAvailable} onClick={requestCapture} type="button">
            {capturing ? "Capturing…" : capture ? "Recapture" : "Capture page"}
            {captureAvailable && pageCapture.status !== "ready" ? (
              <small>needs a key · opens Settings</small>
            ) : capture && !capturing ? (
              <small>you choose whether to keep it</small>
            ) : null}
          </button>
          {authoredContext && capture ? (
            <button className="tool-row" disabled={busy} onClick={() => void useCapturedPage()} type="button">
              Use as excerpt
              <small>replaces the excerpt</small>
            </button>
          ) : null}
        </div>
      )}
    </section>
  );

  function loadImagesForItem() {
    setItemsWithImages((current) => {
      const next = new Set(current);
      next.add(item.id);
      return next;
    });
  }

  function closeExpandedImage() {
    const opener = expandedImage?.opener;
    const imageSrc = expandedImage?.image.src;
    setExpandedImage(null);
    window.requestAnimationFrame(() => {
      if (opener?.isConnected) {
        opener.focus();
        return;
      }
      const matchingTrigger = [
        ...document.querySelectorAll<HTMLButtonElement>(
          ".reader-markdown-image-trigger",
        ),
      ].find((candidate) => candidate.dataset.imageSrc === imageSrc);
      matchingTrigger?.focus();
    });
  }

  return (
    <section
      aria-labelledby="reader-title"
      className="reader-view"
      data-editing={draft ? "true" : undefined}
    >
      <article className="reader-article">
        <header className="reader-toolbar">
          {draft ? (
            <>
              <button className="reader-back" onClick={() => setDraft(null)} type="button">
                Cancel
              </button>
              <span className="reader-toolbar-context">Editing</span>
              <div className="reader-toolbar-actions">
                <button className="primary-button" disabled={busy} onClick={() => void saveDraft()} type="button">
                  Save
                </button>
              </div>
            </>
          ) : (
            <>
              <button aria-label="Back to all saves" className="reader-back" onClick={onBack} type="button">
                <AppIcon name="back" />
                <span>All saves</span>
              </button>
              {/* The source is one click from the page, without opening a tool. */}
              <span className="reader-toolbar-context">
                <a href={item.url} rel="noreferrer" target="_blank" title={`Open ${item.url} in a new tab`}>
                  {readHostname(item.url)}
                  <AppIcon name="external" />
                </a>
              </span>
              <div className="reader-toolbar-actions">
                <button
                  aria-label={item.favorite ? "Remove favorite" : "Favorite"}
                  aria-pressed={item.favorite}
                  className="icon-button"
                  disabled={busy}
                  onClick={() => void onFavorite(item)}
                  type="button"
                >
                  <AppIcon name="favorites" />
                </button>
                <button
                  aria-label="Edit save"
                  className="icon-button"
                  disabled={busy || Boolean(capture && !authoredContext && capturedContextLoading)}
                  onClick={startEditing}
                  type="button"
                >
                  <AppIcon name="edit" />
                </button>
                {/* A wide window has no bar at its foot, so this is its way
                    back to a closed panel. */}
                <button
                  aria-controls="reader-tools"
                  aria-expanded={tool !== null}
                  aria-label={tool === null ? "Show tools" : "Hide tools"}
                  className="icon-button reader-tools-toggle"
                  onClick={() => void openTool(tool ?? defaultTool)}
                  type="button"
                >
                  <AppIcon name="panel" />
                </button>
              </div>
            </>
          )}
        </header>
        <div className="reader-content">
          {draft ? (
            <>
              <h1 className="sr-only" id="reader-title">Editing {label}</h1>
              <input
                aria-label="Title"
                className="reader-edit-title"
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder={item.url}
                type="text"
                value={draft.title}
              />
              <TagField
                id="reader-edit-tags"
                knownTags={tagVocabulary}
                onDraftChange={(tagDraft) => setDraft({ ...draft, tagDraft })}
                onChange={(tags) => setDraft({ ...draft, tags })}
                draft={draft.tagDraft}
                value={draft.tags}
              />
              {/* One body at a time, so two text areas never stack on a phone. */}
              <div aria-label="Text to edit" className="reader-body-switch" role="group">
                <button aria-pressed={editBody === "excerpt"} onClick={() => setEditBody("excerpt")} type="button">
                  Excerpt
                </button>
                <button aria-pressed={editBody === "note"} onClick={() => setEditBody("note")} type="button">
                  Note
                </button>
                {capture ? <span>original page kept</span> : null}
              </div>
              <MarkdownKeys
                onChange={(value) => setDraft({ ...draft, [editBody]: value })}
                target={bodyEditor}
              />
              <textarea
                aria-label={editBody === "excerpt" ? "Excerpt" : "Note"}
                className="reader-page-editor"
                onChange={(event) => setDraft({ ...draft, [editBody]: event.target.value })}
                placeholder={editBody === "excerpt" ? "Write an excerpt. Markdown works." : "Write a private note."}
                ref={bodyEditor}
                spellCheck={editBody === "note"}
                value={draft[editBody]}
              />
            </>
          ) : (
            <>
              <h1 id="reader-title">{label}</h1>
              <div className="reader-meta">
                <span>
                  Saved {formatDate(item.savedAt)} · {capture ? "page captured" : "no page captured"}
                </span>
              </div>
              {item.tags.length > 0 ? <p className="reader-tags">{item.tags.map((tag) => <span key={tag}>#{tag}</span>)}</p> : null}
              {/* The only thing between the header and the page: proof a note
                  exists, and the way to it. */}
              {item.note?.trim() ? (
                <button
                  className="reader-note-strip"
                  onClick={() => {
                    if (tool !== "note") void openTool("note");
                  }}
                  type="button"
                >
                  <strong>Note</strong>
                  <span>{firstLine(item.note)}</span>
                  <AppIcon name="chevron" />
                </button>
              ) : null}
              <div className="reader-body">
                {authoredContext ?? capturedContext ? (
                  <MarkdownDocument
                    imageBaseUrl={item.url}
                    imagesAllowed={imagesAllowed}
                    onLoadImages={loadImagesForItem}
                    onOpenImage={(image, opener) =>
                      setExpandedImage({ image, opener })
                    }
                    source={(authoredContext ?? capturedContext)!}
                  />
                ) : capture && capturedContextLoading ? (
                  <p role="status">Loading the original page…</p>
                ) : capture ? null : (
                  <p>
                    Nothing saved from this page yet.{" "}
                    <button className="assistant-link" onClick={startEditing} type="button">Write excerpt</button>
                    {" or "}
                    <button className="assistant-link" disabled={capturing} onClick={requestCapture} type="button">
                      {capturing ? "capturing the page…" : "capture the page"}
                    </button>
                    .
                  </p>
                )}
                {capturedContextError ? (
                  <p className="sync-error" role="alert">{capturedContextError}</p>
                ) : null}
              </div>
            </>
          )}
        </div>
      </article>
      {draft ? null : (
        <aside
          aria-label="Tools for this save"
          className="reader-tools"
          data-open={tool !== null}
          id="reader-tools"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || tool === null) return;
            // Closes the tool, not the Reader behind it.
            event.stopPropagation();
            void openTool(null);
          }}
        >
          <div className="reader-tool-bar">
            <div className="reader-tool-tabs" role="tablist">
              {READER_TOOLS.map(({ id, label: toolLabel }) => (
                <button
                  aria-controls="reader-tool-pane"
                  aria-selected={tool === id}
                  id={`reader-tool-${id}`}
                  key={id}
                  onClick={() => void openTool(id)}
                  role="tab"
                  type="button"
                >
                  {toolLabel}
                </button>
              ))}
            </div>
            {tool ? (
              <button aria-label="Close tools" className="reader-tool-close" onClick={() => void openTool(null)} type="button">
                <AppIcon name="close" />
              </button>
            ) : null}
          </div>
          {/* Every pane is built from the same three parts: a labelled
              section, plain text, and full-width action rows. */}
          {tool ? (
            <div
              aria-labelledby={`reader-tool-${tool}`}
              className="reader-tool-pane"
              id="reader-tool-pane"
              role="tabpanel"
            >
              {tool === "note" ? (
                noteDraft !== null ? (
                  <section className="tool-section tool-section-fill">
                    <h3 className="tool-label">Your note<span>private</span></h3>
                    <MarkdownKeys onChange={setNoteDraft} target={noteEditor} />
                    <textarea
                      aria-label="Note"
                      autoFocus
                      className="reader-tool-editor"
                      onChange={(event) => setNoteDraft(event.target.value)}
                      placeholder="Write a private note. Markdown, lists, and todos work."
                      ref={noteEditor}
                      value={noteDraft}
                    />
                    <div className="tool-rows">
                      <button className="tool-row tool-row-primary" disabled={busy} onClick={() => void finishNote()} type="button">
                        Done
                      </button>
                    </div>
                  </section>
                ) : (
                  <section className="tool-section">
                    <h3 className="tool-label">Your note<span>private</span></h3>
                    {item.note?.trim() ? (
                      <MarkdownDocument
                        className="reader-markdown reader-note-body"
                        imagesAllowed={false}
                        source={item.note}
                      />
                    ) : (
                      <p className="tool-text">No note on this save yet.</p>
                    )}
                    <div className="tool-rows">
                      <button className="tool-row" onClick={() => setNoteDraft(item.note ?? "")} type="button">
                        {item.note?.trim() ? "Edit note" : "Write a note"}
                      </button>
                    </div>
                  </section>
                )
              ) : tool === "assist" ? (
                assistantAvailable ? (
                  <>
                  <ReaderAssistant
                    busy={busy}
                    item={item}
                    loadCaptured={() =>
                      item.capturedDocument
                        ? browserSync.loadCapturedDocument(item.capturedDocument)
                        : Promise.resolve(null)}
                    onAddTags={(tags) => onAddSuggestedTags(item, tags)}
                    onAppendToNote={(text) => onAppendToNote(item, text)}
                    onOpenSettings={onOpenAssistantSettings}
                    onSetTitle={(title) => onSetSuggestedTitle(item, title)}
                    vocabulary={tagVocabulary}
                  />
                  {pageSection}
                  </>
                ) : (
                  <section className="tool-section">
                    <h3 className="tool-label">Assistant<span>not set up</span></h3>
                    <p className="tool-text">
                      Suggests tags, a title, or a summary for this save with your own model key.
                    </p>
                    <div className="tool-rows">
                      <button className="tool-row" onClick={onOpenAssistantSettings} type="button">
                        Set up assistant
                      </button>
                    </div>
                  </section>
                )
              ) : (
                <>
                  {pageSection}
                  <section className="tool-section">
                    <h3 className="tool-label">Source</h3>
                    <p className="tool-text">{item.url}</p>
                    <div className="tool-rows">
                      <a className="tool-row" href={item.url} rel="noreferrer" target="_blank">
                        Open original
                        <small>new tab</small>
                      </a>
                      <button className="tool-row" onClick={copyLink} type="button">
                        Copy link
                        {copied ? <small>copied</small> : null}
                      </button>
                    </div>
                  </section>
                  <ZenBacklinks target={`item:${item.id}`} documents={documents} onOpen={onOpenDocument} />
                  <section className="tool-section">
                    <h3 className="tool-label">Save</h3>
                    <div className="tool-rows">
                      <button className="tool-row" disabled={busy} onClick={startEditing} type="button">
                        Edit details
                      </button>
                      <button
                        className="tool-row tool-row-danger"
                        disabled={busy}
                        onClick={() => void onDelete(item).then(onBack)}
                        type="button"
                      >
                        Archive
                        <small>undo is offered</small>
                      </button>
                    </div>
                  </section>
                </>
              )}
            </div>
          ) : null}
        </aside>
      )}
      {expandedImage ? (
        <div
          aria-label={expandedImage.image.alt || "Expanded image"}
          aria-modal="true"
          className="reader-image-viewer"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeExpandedImage();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closeExpandedImage();
            } else if (event.key === "Tab") {
              event.preventDefault();
              imageCloseRef.current?.focus();
            }
          }}
          role="dialog"
        >
          <button
            aria-label="Close expanded image"
            className="reader-image-viewer-close"
            onClick={closeExpandedImage}
            ref={imageCloseRef}
            type="button"
          >
            <AppIcon name="close" />
          </button>
          <figure className="reader-image-viewer-stage">
            <img
              alt={expandedImage.image.alt}
              referrerPolicy="no-referrer"
              src={expandedImage.image.src}
            />
            {expandedImage.image.title ? (
              <figcaption>{expandedImage.image.title}</figcaption>
            ) : null}
          </figure>
        </div>
      ) : null}
    </section>
  );
}

function CaptureForm({
  busy,
  error,
  knownTags,
  onAdd,
}: {
  busy: boolean;
  error: string | null;
  knownTags: string[];
  onAdd: (input: AddInput) => Promise<boolean>;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [note, setNote] = useState("");
  const [favorite, setFavorite] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await onAdd({
      favorite,
      note: optionalText(note),
      tags: withTagDraft(tags, tagDraft),
      title: optionalText(title),
      url: url.trim(),
    } as AddInput);

    if (saved) {
      setUrl("");
      setTitle("");
      setTags([]);
      setTagDraft("");
      setNote("");
      setFavorite(false);
    }
  }

  return (
    <form className="capture-form" onSubmit={(event) => void submit(event)}>
      <label className="field field-url">
        <span>URL</span>
        <input
          autoCapitalize="none"
          autoComplete="url"
          id="capture-url"
          inputMode="url"
          name="url"
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://"
          required
          type="url"
          value={url}
        />
      </label>

      <label className="field">
        <span>Title</span>
        <input
          autoComplete="off"
          id="capture-title"
          name="title"
          onChange={(event) => setTitle(event.target.value)}
          type="text"
          value={title}
        />
      </label>

      <TagField
        id="capture-tags"
        knownTags={knownTags}
        onDraftChange={setTagDraft}
        onChange={setTags}
        draft={tagDraft}
        value={tags}
      />

      <label className="field field-note">
        <span>Note</span>
        <textarea
          id="capture-note"
          name="note"
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          value={note}
        />
      </label>

      <div className="capture-actions">
        <label className="check-field">
          <input
            checked={favorite}
            id="capture-favorite"
            name="favorite"
            onChange={(event) => setFavorite(event.target.checked)}
            type="checkbox"
          />
          <span>Mark as a favorite</span>
        </label>
        <button className="primary-button" disabled={busy} type="submit">
          {busy ? "Saving…" : "Save to library"}
        </button>
      </div>
      {error ? <p className="dialog-error" role="alert">{error}</p> : null}
    </form>
  );
}

function CaptureDialog({
  busy,
  error,
  knownTags,
  onAdd,
  onClose,
}: {
  busy: boolean;
  error: string | null;
  knownTags: string[];
  onAdd: (input: AddInput) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("#capture-url")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      aria-labelledby="capture-dialog-heading"
      className="capture-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialogRef}
    >
      <div className="dialog-surface">
        <div className="dialog-heading">
          <div>
            <h2 id="capture-dialog-heading">New save</h2>
          </div>
          <button
            aria-label="Close capture form"
            className="icon-button close-button"
            disabled={busy}
            onClick={onClose}
            title="Close"
            type="button"
          >
            <AppIcon name="close" />
          </button>
        </div>
        <CaptureForm
          busy={busy}
          error={error}
          knownTags={knownTags}
          onAdd={onAdd}
        />
      </div>
    </dialog>
  );
}

function TagField({
  draft,
  id,
  knownTags,
  onDraftChange,
  onChange,
  value,
}: {
  draft: string;
  id: string;
  knownTags: string[];
  onDraftChange: (value: string) => void;
  onChange: (value: string[]) => void;
  value: string[];
}) {
  const suggestions = findTagSuggestions(knownTags, value, draft);
  const suggestionsId = `${id}-suggestions`;

  function addTag(tag: string) {
    const trimmed = tag.trim();
    if (trimmed && !value.includes(trimmed)) onChange([...value, trimmed]);
    onDraftChange("");
  }

  return (
    <div className="field tag-field">
      <label className="field-caption" htmlFor={id}>
        Tags
      </label>
      <input
        aria-autocomplete="list"
        aria-controls={suggestions.length > 0 ? suggestionsId : undefined}
        aria-expanded={suggestions.length > 0}
        autoComplete="off"
        id={id}
        name="tag-input"
        onBlur={() => {
          if (draft.trim()) addTag(draft);
        }}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            addTag(draft);
          } else if (event.key === "Backspace" && draft === "" && value.length > 0) {
            onChange(value.slice(0, -1));
          }
        }}
        placeholder={value.length > 0 ? "Add another tag" : "Add tags"}
        type="text"
        value={draft}
      />
      {value.length > 0 ? (
        <div aria-label="Selected tags" className="selected-tags">
          {value.map((tag) => (
            <span key={tag}>
              {tag}
              <button
                aria-label={`Remove tag ${tag}`}
                onClick={() => onChange(value.filter((value) => value !== tag))}
                type="button"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {suggestions.length > 0 ? (
        <div aria-label="Tag suggestions" className="tag-suggestions" id={suggestionsId}>
          {suggestions.map((tag) => (
            <button
              key={tag}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => addTag(tag)}
              type="button"
            >
              + {tag}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function LibraryItem({
  busy,
  item,
  onCapturePage,
  onDelete,
  onEdit,
  onFavorite,
  onRead,
  onRestore,
  onToggleTagFilter,
  selectedTags,
}: {
  busy: boolean;
  item: LibraryItemView;
  onCapturePage: (item: LibraryItemView) => void;
  onDelete: (item: LibraryItemView) => Promise<void>;
  onEdit: (item: LibraryItemView, opener: HTMLButtonElement) => void;
  onFavorite: (item: LibraryItemView) => Promise<void>;
  onRead: (item: LibraryItemView) => void;
  onRestore: (item: LibraryItemView) => Promise<void>;
  onToggleTagFilter: (tag: string) => void;
  selectedTags: string[];
}) {
  const label = item.title?.trim() || item.url;

  return (
    <li>
      <article
        className={`item-card${
          item.deleted ? " item-card-deleted" : " item-card-editable"
        }${item.favorite ? " item-card-favorite" : ""}`}
      >
        {!item.deleted ? (
          <button
            aria-label={`Read ${label}${item.favorite ? ", favorite" : ""}`}
            className="item-card-edit-trigger"
            disabled={busy}
            onClick={() => onRead(item)}
            title="Open reader"
            type="button"
          />
        ) : null}
        <div className="item-row-copy">
          <h3>
            {/* The star reads as a mark on the title rather than a column of
                its own, which is what let the row lose a whole grid track. */}
            {item.favorite ? (
              <span aria-hidden="true" className="item-star">
                ★
              </span>
            ) : null}
            {item.deleted ? (
              <a href={item.url} rel="noreferrer" target="_blank">
                {label}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <span>
                {label}
                {item.favorite ? <span className="sr-only">, favorite</span> : null}
              </span>
            )}
          </h3>
          <p className="item-meta">
            <span>{readHostname(item.url)}</span>
            <span aria-hidden="true">·</span>
            <span>{item.deleted ? "Deleted" : "Saved"} {formatDate(item.savedAt)}</span>
            {item.tags.length > 0 ? (
              <span
                aria-label={`Tags for ${label}`}
                className="item-inline-tags"
                role="group"
              >
                {item.tags.map((tag) => {
                  const selected = selectedTags.includes(tag);
                  return (
                    <button
                      aria-label={`#${tag}, ${
                        selected ? "remove" : "add"
                      } tag filter`}
                      aria-pressed={selected}
                      className="item-inline-tag"
                      key={tag}
                      onClick={() => onToggleTagFilter(tag)}
                      type="button"
                    >
                      #{tag}
                    </button>
                  );
                })}
              </span>
            ) : null}
          </p>
        </div>

        {/* Two controls carry the row: the one thing that leaves the app, and
            everything else. Reader is the row itself, so it is not repeated
            here — it stays in the menu for the keyboard. */}
        <div aria-label={`Actions for ${label}`} className="item-row-actions" role="group">
          <a
            aria-label={`Open ${label} in a new tab`}
            className="icon-button"
            href={item.url}
            rel="noreferrer"
            target="_blank"
            title="Open in new tab"
          >
            <span aria-hidden="true">↗</span>
          </a>
          <ItemMenu
            busy={busy}
            item={item}
            label={label}
            onCapturePage={onCapturePage}
            onDelete={onDelete}
            onEdit={onEdit}
            onFavorite={onFavorite}
            onRead={onRead}
            onRestore={onRestore}
          />
        </div>
      </article>
    </li>
  );
}

/**
 * The row's second control. Everything that used to sit in a four-icon strip
 * lives here, which is what let the resting row show two.
 */
function ItemMenu({
  busy,
  item,
  label,
  onCapturePage,
  onDelete,
  onEdit,
  onFavorite,
  onRead,
  onRestore,
}: {
  busy: boolean;
  item: LibraryItemView;
  label: string;
  onCapturePage: (item: LibraryItemView) => void;
  onDelete: (item: LibraryItemView) => Promise<void>;
  onEdit: (item: LibraryItemView, opener: HTMLButtonElement) => void;
  onFavorite: (item: LibraryItemView) => Promise<void>;
  onRead: (item: LibraryItemView) => void;
  onRestore: (item: LibraryItemView) => Promise<void>;
}) {
  // Rows carry paint containment so a long list stays cheap to scroll, which
  // no absolutely positioned child can escape. The menu is placed against the
  // viewport instead, and closes on anything that would move it.
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(
    null,
  );
  const open = anchor !== null;
  const trigger = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function close() {
      setAnchor(null);
    }
    function handlePointer(event: MouseEvent) {
      const target = event.target as Node;
      if (wrapper.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.(".item-menu-list")) return;
      close();
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // Stopped here so the same key does not also close the reader behind it.
      event.stopPropagation();
      close();
      trigger.current?.focus();
    }
    window.addEventListener("pointerdown", handlePointer);
    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointer);
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  function run(action: () => void) {
    setAnchor(null);
    action();
  }

  function toggle() {
    if (open) {
      setAnchor(null);
      return;
    }
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    // Rows near the foot of the window have no room beneath them.
    const dropUp = rect.bottom > window.innerHeight - 12 * 16;
    setAnchor({
      right: Math.max(8, window.innerWidth - rect.right),
      top: dropUp ? rect.top - 4 : rect.bottom + 4,
    });
  }

  return (
    <div className="item-menu" ref={wrapper}>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`More actions for ${label}`}
        className="icon-button"
        disabled={busy}
        onClick={toggle}
        ref={trigger}
        title="More"
        type="button"
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {anchor ? createPortal(
        <div
          className="item-menu-list"
          role="menu"
          style={{
            insetInlineEnd: `${anchor.right}px`,
            top: `${anchor.top}px`,
            transform:
              anchor.top < window.innerHeight / 2 ? undefined : "translateY(-100%)",
          }}
        >
          {item.deleted ? (
            <button
              onClick={() => run(() => void onRestore(item))}
              role="menuitem"
              type="button"
            >
              <span aria-hidden="true">↶</span> Restore
            </button>
          ) : (
            <>
              <button
                onClick={() => run(() => onRead(item))}
                role="menuitem"
                type="button"
              >
                <span aria-hidden="true">¶</span> Reader
              </button>
              <button
                onClick={() => run(() => void onFavorite(item))}
                role="menuitem"
                type="button"
              >
                <span aria-hidden="true">★</span>{" "}
                {item.favorite ? "Remove favorite" : "Favorite"}
              </button>
              <button
                onClick={(event) => {
                  const opener = trigger.current ?? event.currentTarget;
                  run(() => onEdit(item, opener));
                }}
                role="menuitem"
                type="button"
              >
                <span aria-hidden="true">✎</span> Edit details
              </button>
              <button
                onClick={() => run(() => onCapturePage(item))}
                role="menuitem"
                type="button"
              >
                <span aria-hidden="true">⤓</span>{" "}
                {item.capturedDocument ? "Recapture page" : "Capture page"}
              </button>
              <button
                className="item-menu-danger"
                onClick={() => run(() => void onDelete(item))}
                role="menuitem"
                type="button"
              >
                <span aria-hidden="true">⌫</span> Delete
              </button>
            </>
          )}
        </div>,
        // Inside the shell, not the body: every control in this app takes its
        // press feel from `.app-shell`, and a menu that escapes containment
        // must not escape that too.
        document.querySelector(".app-shell") ?? document.body,
      ) : null}
    </div>
  );
}

function EditDialog({
  busy,
  error,
  item,
  knownTags,
  onClose,
  onSave,
}: {
  busy: boolean;
  error: string | null;
  item: LibraryItemView;
  knownTags: string[];
  onClose: () => void;
  onSave: (item: LibraryItemView, input: EditInput) => Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(item.url);
  const [title, setTitle] = useState(item.title ?? "");
  const [tags, setTags] = useState(item.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [note, setNote] = useState(item.note ?? "");
  const [favorite, setFavorite] = useState(item.favorite);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    dialog.showModal();
    titleRef.current?.focus();

    return () => {
      if (dialog.open) {
        dialog.close();
      }
    };
  }, []);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSave(item, {
      favorite,
      note: optionalText(note),
      tags: withTagDraft(tags, tagDraft),
      title: optionalText(title),
      url: url.trim(),
    } as EditInput);
  }

  return (
    <dialog
      aria-labelledby="edit-heading"
      className="edit-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialogRef}
    >
      <form className="edit-form" onSubmit={(event) => void submit(event)}>
        <div className="dialog-heading">
          <div>
            <h2 id="edit-heading">Edit save</h2>
            <p>{readHostname(item.url)}</p>
          </div>
          <button
            aria-label="Close edit form"
            className="icon-button close-button"
            disabled={busy}
            onClick={onClose}
            title="Close"
            type="button"
          >
            <AppIcon name="close" />
          </button>
        </div>

        <div className="dialog-fields">
          <label className="field">
            <span>URL</span>
            <input
              autoCapitalize="none"
              id="edit-url"
              name="url"
              onChange={(event) => setUrl(event.target.value)}
              required
              type="url"
              value={url}
            />
          </label>
          <label className="field">
            <span>Title</span>
            <input
              id="edit-title"
              name="title"
              onChange={(event) => setTitle(event.target.value)}
              ref={titleRef}
              type="text"
              value={title}
            />
          </label>
          <TagField
            id="edit-tags"
            knownTags={knownTags}
            onDraftChange={setTagDraft}
            onChange={setTags}
            draft={tagDraft}
            value={tags}
          />
          <label className="field">
            <span>Private note</span>
            <textarea
              id="edit-note"
              name="note"
              onChange={(event) => setNote(event.target.value)}
              rows={5}
              value={note}
            />
          </label>
          <label className="check-field">
            <input
              checked={favorite}
              id="edit-favorite"
              name="favorite"
              onChange={(event) => setFavorite(event.target.checked)}
              type="checkbox"
            />
            <span>Favorite</span>
          </label>
          {error ? <p className="dialog-error" role="alert">{error}</p> : null}
        </div>

        <div className="dialog-actions">
          <button
            className="secondary-button"
            disabled={busy}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button className="primary-button" disabled={busy} type="submit">
            {busy ? "Saving changes…" : "Save changes"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function EmptyLibrary({
  filter,
  hasQuery,
}: {
  filter: LifecycleFilter;
  hasQuery: boolean;
}) {
  const heading = hasQuery
    ? "No matches."
    : filter === "deleted"
      ? "Archive is empty."
      : "Paste a URL to save it.";

  return (
    <div className="empty-state">
      <p aria-hidden="true" className="empty-mark">
        {filter === "deleted" ? "↶" : "+"}
      </p>
      <h3>{heading}</h3>
    </div>
  );
}

function filterAndSortItems(
  items: LibraryItemView[],
  query: string,
  filter: LifecycleFilter,
  searchScope: SearchScope,
  favoriteOnly: boolean,
  selectedTags: string[],
  tagMatchMode: TagMatchMode,
  sortMode: SortMode,
) {
  const normalizedQuery = query.trim().toLocaleLowerCase();

  return items
    .filter(
      (item) =>
        filter === "all" || item.deleted === (filter === "deleted"),
    )
    .filter((item) => !favoriteOnly || item.favorite)
    .filter((item) => {
      if (selectedTags.length === 0) return true;
      return tagMatchMode === "all"
        ? selectedTags.every((tag) => item.tags.includes(tag))
        : selectedTags.some((tag) => item.tags.includes(tag));
    })
    .filter((item) => {
      if (!normalizedQuery) {
        return true;
      }

      const valuesByScope: Record<SearchScope, Array<string | null | undefined>> = {
        all: [item.url, item.title, item.excerpt, item.note, ...item.tags],
        context: [item.excerpt, item.note],
        tags: item.tags,
        title: [item.title],
        url: [item.url],
      };

      return valuesByScope[searchScope]
        .filter((value): value is string => typeof value === "string")
        .some((value) => value.toLocaleLowerCase().includes(normalizedQuery));
    })
    .map((item) => ({
      item,
      label: (item.title?.trim() || item.url).toLocaleLowerCase(),
      savedTime: Date.parse(item.savedAt) || 0,
    }))
    .sort((left, right) => {
      if (sortMode === "title") return left.label.localeCompare(right.label);
      if (sortMode === "oldest") return left.savedTime - right.savedTime;

      return right.savedTime - left.savedTime;
    })
    .map(({ item }) => item);
}

function findTagSuggestions(knownTags: string[], selectedTags: string[], draft: string) {
  const fragment = draft.trim().toLocaleLowerCase();
  if (!fragment) return [];
  const selected = new Set(selectedTags.map((tag) => tag.toLocaleLowerCase()));
  return knownTags
    .filter((tag) => !selected.has(tag.toLocaleLowerCase()))
    .filter((tag) => fragment === "" || tag.toLocaleLowerCase().includes(fragment))
    .slice(0, 5);
}

function withTagDraft(tags: string[], draft: string) {
  const trimmedDraft = draft.trim();
  return Array.from(new Set(trimmedDraft ? [...tags, trimmedDraft] : tags));
}

function readSyncCredential(form: HTMLFormElement) {
  const data = new FormData(form);
  const token = data.get("github-token");
  if (typeof token !== "string") {
    throw new Error("Enter a fine-grained GitHub token.");
  }
  return {
    token,
    rememberInBrowser: data.get("remember-in-browser") === "on",
  };
}

function clearCredentialInput(form: HTMLFormElement) {
  const input = form.elements.namedItem("github-token");
  if (input instanceof HTMLInputElement) input.value = "";
}

function optionalText(value: string) {
  return value.length > 0 ? value : null;
}

function readHostname(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "saved link";
  }
}

function pendingChangeAction(kind: PendingSyncChange["kind"]) {
  switch (kind) {
    case "create":
      return "Added";
    case "edit":
      return "Edited";
    case "delete":
      return "Deleted";
    case "restore":
      return "Restored";
    default:
      return "Queued";
  }
}

function pendingChangeDetails(change: PendingSyncChange) {
  if (change.kind === "queued") {
    return "Stored before detailed change labels were available.";
  }
  if (change.kind === "delete") {
    return "Will move this save to deleted items.";
  }
  if (change.kind === "restore") {
    return "Will return this save to active items.";
  }

  const details: string[] = [];
  if (change.fields.length > 0) {
    const fields = change.fields.map(pendingFieldLabel).join(", ");
    details.push(change.kind === "create" ? `Includes ${fields}` : `Changed ${fields}`);
  }
  if (change.favorite !== null) {
    details.push(
      change.favorite
        ? change.kind === "create"
          ? "Favorite"
          : "Added to favorites"
        : "Removed from favorites",
    );
  }
  if (change.addedTags.length > 0) {
    const tags = change.addedTags.map((tag) => `#${tag}`).join(", ");
    details.push(change.kind === "create" ? `Tags ${tags}` : `Added ${tags}`);
  }
  if (change.removedTags.length > 0) {
    details.push(`Removed ${change.removedTags.map((tag) => `#${tag}`).join(", ")}`);
  }
  return details.join(" · ") || "Local library edit.";
}

function pendingFieldLabel(field: PendingSyncChange["fields"][number]) {
  switch (field) {
    case "url":
      return "URL";
    case "note":
      return "private note";
    default:
      return field;
  }
}

function providerLabel(provider: string) {
  return provider === "firecrawl" ? "Firecrawl" : provider;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "recently";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
  }).format(date);
}

function formatBytes(value: number) {
  if (value < 1024) return `${value.toLocaleString()} B`;
  const kilobytes = value / 1024;
  if (kilobytes < 1024) return `${Math.round(kilobytes).toLocaleString()} KB`;
  return `${(kilobytes / 1024).toFixed(1)} MB`;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Recently";
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function pluralize(count: number, noun: string) {
  return `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;
}

function isMacPlatform() {
  return /Mac|iPhone|iPad|iPod/u.test(navigator.platform);
}

function readWorkspaceView(): WorkspaceView {
  const hash = window.location.hash;
  if (hash === "#sync" || hash === "#restore") return "sync";
  if (hash === "#settings") return "settings";
  if (hash === "#today") return "today";
  // The reader is a library surface, so a deep-linked item closes back into the
  // library rather than into the default workspace.
  if (hash === "#library" || hash.startsWith("#item=")) return "library";
  return "zen";
}

/**
 * Zen is the default workspace, so it is the one view that owns the bare URL.
 */
function hashForView(target: WorkspaceView) {
  return target === "zen" ? "" : `#${target}`;
}

/** Builds a same-document URL, keeping an empty query out of the address bar. */
function formatUrl(params: URLSearchParams, hash: string) {
  const search = params.toString();
  return `${window.location.pathname}${search ? `?${search}` : ""}${hash}`;
}

/** The URL decides, and it always carries the mode once the app has opened. */
function readLibraryModeFromUrl(): LibraryMode {
  return new URLSearchParams(window.location.search).get("mode") === "graph"
    ? "graph"
    : "list";
}

/** Opening reading only: a shared link wins over the remembered preference. */
function readInitialLibraryMode(): LibraryMode {
  const parameter = new URLSearchParams(window.location.search).get("mode");
  if (parameter === "graph") return "graph";
  if (parameter === "list") return "list";
  try {
    return window.localStorage.getItem(LIBRARY_MODE_STORAGE_KEY) === "graph"
      ? "graph"
      : "list";
  } catch {
    return "list";
  }
}

function readDensityPreference(): Density {
  try {
    return window.localStorage.getItem(DENSITY_STORAGE_KEY) === "compact"
      ? "compact"
      : "comfortable";
  } catch {
    return "comfortable";
  }
}

function readRailCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function readThemePreference(): ThemeColors {
  try {
    const stored = JSON.parse(window.localStorage.getItem(THEME_STORAGE_KEY) ?? "null");
    if (stored?.version === 1 && isThemeColors(stored.colors)) {
      return stored.colors;
    }
  } catch {
    // Invalid or unavailable storage falls back to the shipped theme.
  }
  return { ...DEFAULT_THEME };
}

function readImageBackgroundPreference() {
  try {
    const stored = window.localStorage.getItem(IMAGE_BACKGROUND_STORAGE_KEY);
    return stored && /^#[0-9a-f]{6}$/i.test(stored)
      ? stored
      : DEFAULT_IMAGE_BACKGROUND;
  } catch {
    return DEFAULT_IMAGE_BACKGROUND;
  }
}

/** A font name is a family the owner has installed; anything else is dropped. */
function normalizeFontName(value: string): string {
  const name = value.replace(/\s+/gu, " ").trim();
  return name.length <= FONT_NAME_LIMIT && !/[\p{Cc};{}<>"'\\]/u.test(name) ? name : "";
}

function fontFamilyValue(name: string): string {
  return GENERIC_FONT_FAMILIES.has(name.toLowerCase()) ? name.toLowerCase() : `"${name}"`;
}

function readFontPreference(): string {
  try {
    return normalizeFontName(window.localStorage.getItem(FONT_STORAGE_KEY) ?? "");
  } catch {
    return "";
  }
}

function readReaderMeasurePreference(): ReaderMeasure {
  try {
    const stored = window.localStorage.getItem(READER_MEASURE_STORAGE_KEY);
    const match = READER_MEASURES.find(({ id }) => id === stored);
    if (match) return match.id;
  } catch {
    // Invalid or unavailable storage falls back to the shipped measure.
  }
  return DEFAULT_READER_MEASURE;
}

function isThemeColors(value: unknown): value is ThemeColors {
  if (!value || typeof value !== "object") return false;
  const colors = value as Record<string, unknown>;
  return THEME_FIELDS.every(
    ({ key }) => typeof colors[key] === "string" && /^#[0-9a-f]{6}$/i.test(colors[key]),
  );
}

function themesEqual(left: ThemeColors, right: ThemeColors) {
  return THEME_FIELDS.every(({ key }) => left[key] === right[key]);
}

function applyThemePreference(theme: ThemeColors) {
  const root = document.documentElement;
  const derivedProperties = {
    "--color-surface": "color-mix(in srgb, var(--background) 92%, var(--text))",
    "--color-surface-raised": "color-mix(in srgb, var(--background) 89%, var(--text))",
    "--color-surface-muted": "color-mix(in srgb, var(--background) 86%, var(--text))",
    "--color-text-muted": "color-mix(in srgb, var(--text) 55%, var(--background))",
    "--color-text-soft": "color-mix(in srgb, var(--text) 72%, var(--background))",
    "--color-text-reader": "color-mix(in srgb, var(--text) 88%, var(--background))",
    "--color-favorite-muted": "color-mix(in srgb, var(--text) 34%, var(--background))",
    "--color-border": "color-mix(in srgb, var(--text) 20%, var(--background))",
    "--color-border-subtle": "color-mix(in srgb, var(--text) 9%, var(--background))",
    "--color-border-strong": "color-mix(in srgb, var(--text) 38%, var(--background))",
    "--color-accent-soft": "color-mix(in srgb, var(--secondary) 28%, var(--background))",
    "--color-reader-note": "color-mix(in srgb, var(--background) 94%, var(--text))",
  };
  const custom = !themesEqual(theme, DEFAULT_THEME);

  for (const { key } of THEME_FIELDS) {
    if (custom) root.style.setProperty(`--${key}`, theme[key]);
    else root.style.removeProperty(`--${key}`);
  }
  for (const [property, value] of Object.entries(derivedProperties)) {
    if (custom) root.style.setProperty(property, value);
    else root.style.removeProperty(property);
  }

  if (custom) root.style.colorScheme = prefersLightControls(theme.background) ? "light" : "dark";
  else root.style.removeProperty("color-scheme");

  // The browser chrome and the installed app's status bar take this color.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme.background);
}

function prefersLightControls(color: string) {
  const red = Number.parseInt(color.slice(1, 3), 16);
  const green = Number.parseInt(color.slice(3, 5), 16);
  const blue = Number.parseInt(color.slice(5, 7), 16);
  return red * 0.299 + green * 0.587 + blue * 0.114 > 160;
}

function readError(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "The local library could not finish that action.";
}

function readStateError(error: unknown) {
  if (error === null || error === undefined || error === "") {
    return null;
  }
  return readError(error);
}

function formatViewLabel(view: WorkspaceView) {
  if (view === "library") return "Library";
  if (view === "zen") return "Zen";
  if (view === "today") return "Today";
  if (view === "sync") return "Sync";
  return "Settings";
}

/**
 * What the chip shows. The arrow already says the count is waiting to leave
 * this device, so the word "pending" beside it is saying it twice — it stays
 * only in the accessible name, where there is no arrow to read.
 */
/** Nothing pending, saving, opening, or failing: the header has nothing to say. */
function syncSettled(status: unknown, pendingCount: number) {
  return formatHeaderStatus(status, pendingCount) === "ready";
}

function formatSyncChip(status: unknown, pendingCount: number) {
  if (pendingCount > 0) return `↑ ${pendingCount.toLocaleString()}`;
  if (status === "error") return "! attention";
  if (status === "saving") return "· saving";
  if (status === "loading" || status === "opening" || status === "initializing") {
    return "· opening";
  }
  return "✓ synced";
}

/** The wide-window reading, which has room for a word but not a repeated one. */
function formatSyncCopy(status: unknown, pendingCount: number) {
  if (pendingCount > 0) return `↑ ${pendingCount.toLocaleString()}`;
  return formatHeaderStatus(status, pendingCount);
}

function formatHeaderStatus(status: unknown, pendingCount: number) {
  if (pendingCount > 0) return `${pendingCount.toLocaleString()} pending`;
  if (status === "error") return "needs attention";
  if (status === "saving") return "saving";
  if (status === "loading" || status === "opening" || status === "initializing") {
    return "opening";
  }
  return "ready";
}

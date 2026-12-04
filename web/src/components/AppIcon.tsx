export function AppIcon({ name }: {
  name: "saves" | "today" | "favorites" | "archive" | "zen" | "tags" | "sync" | "settings" | "back" | "edit" | "external" | "assistant" | "link" | "close" | "chevron" | "panel";
}) {
  const paths = {
    saves: <><path d="M5 3h14v18l-7-4-7 4z" /><path d="M9 7h6" /></>,
    today: <><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" /></>,
    favorites: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z" />,
    archive: <><path d="M3 4h18v5H3zM5 9v12h14V9M9 13h6" /></>,
    zen: <><path d="M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h4" /></>,
    tags: <><path d="M3 3h8l10 10-8 8L3 11z" /><circle cx="7.5" cy="7.5" r="1" /></>,
    sync: <><path d="M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6" /></>,
    back: <path d="m10 5-7 7 7 7M3 12h18" />,
    edit: <><path d="m16 3 5 5-12 12-6 1 1-6zM13 6l5 5" /></>,
    assistant: <><path d="m11 3 1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z" /><path d="m18.5 14 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></>,
    link: <><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" /></>,
    external: <path d="M14 3h7v7M21 3 10 14M10 3H3v18h18v-7" />,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    panel: <><path d="M3 4h18v16H3z" /><path d="M15 4v16" /></>,
    chevron: <path d="m9 6 6 6-6 6" />,
    settings: <><path d="m9.7 4.5.6-2.4h3.4l.6 2.4 1.4.6 2-1.3 2.5 2.5-1.3 2 .6 1.4 2.4.6v3.4l-2.4.6-.6 1.4 1.3 2-2.5 2.5-2-1.3-1.4.6-.6 2.4h-3.4l-.6-2.4-1.4-.6-2 1.3-2.5-2.5 1.3-2-.6-1.4-2.4-.6v-3.4l2.4-.6.6-1.4-1.3-2 2.5-2.5 2 1.3z" /><circle cx="12" cy="12" r="3" /></>,
  };
  return <svg aria-hidden="true" className="app-icon" viewBox="0 0 24 24">{paths[name]}</svg>;
}

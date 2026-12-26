const PATHS = {
    bolt: "M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z",
    check: "M3 8.5l3.2 3L13 4.5",
    close: "M4 4l8 8M12 4l-8 8",
    down: "M4 6l4 4 4-4",
    plus: "M8 3v10M3 8h10",
    open: "M7 3.500H3v9.500h9.500V9M9.500 2.500h4v4M13.500 2.500L7.500 8.500",
    play: "M5 3l8 5-8 5z",
    left: "M10 4L6 8l4 4",
    right: "M6 4l4 4-4 4",
    undo: "M5.500 3L2.500 6l3 3M2.500 6h7a4 4 0 0 1 0 8H6",
    trash: "M3 4.500h10M6 4.500v-2h4v2M4.500 4.500l.500 9h6l.500-9",
    warning: "M8 2.5L14 13H2zM8 6.500v3M8 11.300v.1",
    save: "M3 3h8l2 2v8H3zM5.500 3v3h4.500V3M5.500 13V9.500h5V13",
    refresh: "M13 8a5 5 0 1 1-1.500-3.600M13 2.500V5h-2.500",
    search: "M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9M10.5 10.5L14 14",
    code: "M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5",
    folder: "M2 4h4.500l1.500 1.500H14V13H2z",
    clock: "M8 2a6 6 0 1 1 0 12a6 6 0 0 1 0-12M8 4.500V8l2.500 1.500",
    chat: "M2.500 3h11v8H7l-3 2.500V11H2.500z",
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 15 }: { name: IconName; size?: number }) => (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d={PATHS[name]} />
    </svg>
);

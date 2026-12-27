const PATHS = {
    check: "M3 8.5l3.2 3L13 4.5",
    close: "M4 4l8 8M12 4l-8 8",
    plus: "M8 3v10M3 8h10",
    play: "M5 3l8 5-8 5z",
    left: "M10 4L6 8l4 4",
    right: "M6 4l4 4-4 4",
    down: "M4 6l4 4 4-4",
    edit: "M3 13l.500-3L10.500 3l2.500 2.500-7 7zM9 4.500L11.500 7",
    history: "M8 2.500a5.500 5.500 0 1 1-5 3.200M3 2.500v3.200h3.200M8 5v3.200l2 1.300",
    undo: "M5.500 3L2.500 6l3 3M2.500 6h7a4 4 0 0 1 0 8H6",
    trash: "M3 4.500h10M6 4.500v-2h4v2M4.500 4.500l.500 9h6l.500-9",
    warning: "M8 2.5L14 13H2zM8 6.500v3M8 11.300v.1",
    save: "M3 3h8l2 2v8H3zM5.500 3v3h4.500V3M5.500 13V9.500h5V13",
    search: "M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9M10.5 10.5L14 14",
    code: "M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5",
    folder: "M2 4h4.500l1.500 1.500H14V13H2z",
    info: "M8 2a6 6 0 1 1 0 12a6 6 0 0 1 0-12M8 7.5v3.5M8 5v.1",
    pause: "M5.500 3.500v9M10.500 3.500v9",
    stop: "M4 4h8v8H4z",
    over: "M2.500 9a5.500 5.500 0 0 1 11 0M13.500 9l-3-1M13.500 9l1-3M8 13v.1",
    into: "M8 2v8M5 7l3 3 3-3M8 13.500v.1",
    out: "M8 10V2M5 5l3-3 3 3M8 13.500v.1",
    bot: "M3 6h10v7.500H3zM8 6V3M8 2.500v.1M6 9v1M10 9v1M1.500 8.500v2.500M14.500 8.500v2.500",
    open: "M9 2.500h4.500V7M13.500 2.500L7.500 8.500M11.500 9.500v4h-9v-9h4",
    copy: "M5.500 5.500h8v8h-8zM3 10.500h-.5v-8h8V3",
    chat: "M2.500 3h11v8H7l-3 2.500V11H2.500z",
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 15 }: { name: IconName; size?: number }) => (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d={PATHS[name]} />
    </svg>
);

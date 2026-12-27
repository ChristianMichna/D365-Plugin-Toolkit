/** The changed lines of a text with some of the lines around them. */
import type { ChangedLine } from "../core/matching";

export interface DiffRow {
    kind: "same" | "gone" | "new";
    /** In the text the line is from. */
    line: number;
    text: string;
}

const LINES_AROUND = 2;

/** @returns null where lines are left out. */
export function diffRows(changes: ChangedLine[], after: string[]): Array<DiffRow | null> {
    const added = new Set(changes.map((change) => change.after));
    /** By the later line they stand before, or are. */
    const places = new Map<number, DiffRow[]>();
    let shift = 0;
    for (const change of changes) {
        const isNew = change.after !== null;
        const line = change.after ?? change.before ?? 0;
        const place = isNew ? line : line + shift;
        places.set(place, [...(places.get(place) ?? []), { kind: isNew ? "new" : "gone", line, text: change.text }]);
        shift += isNew ? 1 : -1;
    }
    const isNear = (line: number) => [...places.keys()].some((place) => Math.abs(place - line) <= LINES_AROUND);
    const rows: Array<DiffRow | null> = [];
    let last = 0;
    for (let line = 1; line <= after.length + 1; line++) {
        const changed = places.get(line) ?? [];
        const text = after[line - 1];
        const isShown = text !== undefined && !added.has(line) && isNear(line);
        if (!changed.length && !isShown) continue;
        if (line > last + 1) rows.push(null);
        rows.push(...changed);
        if (isShown) rows.push({ kind: "same", line, text });
        last = line;
    }
    if (last < after.length) rows.push(null);
    return rows;
}

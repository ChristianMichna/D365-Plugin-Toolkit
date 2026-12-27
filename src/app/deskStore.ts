/** What the user looks at and has entered. Every way to another class or run goes through `show`, so that nothing of the one before goes along. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Target } from "../core/run";
import { draftKey, type Draft } from "./draft";

interface View {
    /** The saved inputs the user has opened last. */
    openedCase: string | null;
    /** The run on the computer of the user. They can look at something else while the code waits. */
    isDebugInView: boolean;
    /** The class whose data the user wants to change for good, for one run. See `draftKey`. */
    confirmed: string | null;
}

export interface DeskState extends View {
    /** The class as it stood in the list when the user has chosen it. */
    selected: Target | null;
    /** By `draftKey`. */
    drafts: Record<string, Draft>;
    /** Where the user has tried to start, so that problems show from now on. See `draftKey`. */
    checked: string | null;
    show: (target: Target, view?: Partial<Pick<View, "openedCase" | "isDebugInView">> & { draft?: Draft }) => void;
    /** Takes in what the user enters for the class in view. */
    enter: (target: Target, draft: Draft) => void;
    confirm: (target: Target, isConfirmed: boolean) => void;
    check: (target: Target) => void;
    /** A run begins. A confirmation counts for that one only. */
    begin: (isDebugInView: boolean) => void;
}

const NEW_VIEW: View = { openedCase: null, isDebugInView: false, confirmed: null };

export const createDeskStore = (): StoreApi<DeskState> =>
    createStore((set, get) => ({
        ...NEW_VIEW,
        selected: null,
        drafts: {},
        checked: null,
        show(target, { draft, ...view } = {}) {
            const { drafts } = get();
            set({ ...NEW_VIEW, ...view, selected: target, drafts: draft ? { ...drafts, [draftKey(target)]: draft } : drafts });
        },
        enter(target, draft) {
            const { drafts, confirmed } = get();
            set({ drafts: { ...drafts, [draftKey(target)]: draft }, confirmed: draft.keep ? confirmed : null });
        },
        confirm: (target, isConfirmed) => set({ confirmed: isConfirmed ? draftKey(target) : null }),
        check: (target) => set({ checked: draftKey(target) }),
        begin: (isDebugInView) => set({ confirmed: null, ...(isDebugInView && { isDebugInView }) }),
    }));

import { createDisk as createReader } from "../../src/adapters/node/disk";
import type { ProjectFiles } from "../../src/core/ports";

/** All files of this computer. */
export const createDisk = (): ProjectFiles => ({ ...createReader("/"), chooseFolder: () => Promise.resolve(null) });

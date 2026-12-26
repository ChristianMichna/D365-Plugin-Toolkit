/** How the tool and its helper in the environment talk: JSON, zipped, as one text. See helper/Helper/Contract.cs. */
import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";

export const toBase64 = (bytes: Uint8Array): string => btoa(strFromU8(bytes, true));

export const pack = (value: unknown): string => toBase64(gzipSync(strToU8(JSON.stringify(value))));

/** Answers use the letters of an address (- and _), so that no log on the way takes them for readable text. */
export const unpack = (text: string): unknown => JSON.parse(strFromU8(gunzipSync(strToU8(atob(text.replaceAll("-", "+").replaceAll("_", "/")), true))));

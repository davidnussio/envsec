/**
 * EXPERIMENTAL: where credential files live. Kept free of heavy imports: the
 * completion fast path reads the names of the files from here.
 */
import { resolveDbPath } from "../db-path.js";

export const FILE_EXTENSION = ".enc";

/**
 * A folder next to the database and not inside it, so trying this out (or
 * dropping it) changes nothing for the released envsec.
 */
export const filesRoot = (): string => `${resolveDbPath()}.files`;

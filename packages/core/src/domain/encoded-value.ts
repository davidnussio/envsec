/** Prefix to identify base64-encoded values stored by envsec.
 *  Allows backward compatibility with legacy plaintext secrets. */
const B64_PREFIX = "envsec:b64:";

/** Encode secret values to base64 before storing in OS credential stores.
 *  This avoids platform-specific encoding issues (e.g. macOS security CLI
 *  returns hex for non-ASCII values, Windows cmdkey has escaping quirks). */
export const encodeValue = (value: string): string =>
  `${B64_PREFIX}${Buffer.from(value, "utf-8").toString("base64")}`;

export const decodeValue = (raw: string): string => {
  if (raw.startsWith(B64_PREFIX)) {
    return Buffer.from(raw.slice(B64_PREFIX.length), "base64").toString(
      "utf-8"
    );
  }
  // Legacy: return plaintext values as-is for backward compatibility
  return raw;
};

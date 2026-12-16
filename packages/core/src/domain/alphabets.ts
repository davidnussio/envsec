export const DIGITS = "0123456789";
export const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const BASE62 = `${DIGITS}${UPPER}${UPPER.toLowerCase()}`;
export const BASE32 = `${UPPER}234567`;

const GITHUB_CHECKSUM_LENGTH = 6;

const toBase62 = (value: number): string => {
  let rest = value;
  let text = "";
  while (rest > 0) {
    text = `${BASE62[rest % BASE62.length]}${text}`;
    rest = Math.floor(rest / BASE62.length);
  }
  return text;
};

/** GitHub tokens end with a CRC32 of their random part, in base 62. */
export const githubChecksum = (crc: number): string =>
  toBase62(crc).padStart(GITHUB_CHECKSUM_LENGTH, "0");

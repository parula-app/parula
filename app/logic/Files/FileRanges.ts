import { uint8ArrayToBase64 } from "../util/blob";

/** A part of a file */
export interface ByteRange {
  /** Where the range starts, in bytes from the start of the file */
  offset: number;
  /** in bytes */
  length: number;
}

/** New contents for a part of a file */
export interface ChangedRange {
  offset: number;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Cuts a file into ranges of the same length, to find out which of them changed.
 * Each range costs one call to the server for its digest, and one changed byte costs its whole range.
 * So at least 256 KB: A 10 MB file then needs 40 digests in 3 requests (16 calls per request in Stalwart),
 * and a small change costs 256 KB, as base64 340 KB, instead of 10 MB.
 * At most 256 ranges, so that a 1 GB file needs no more requests: Its ranges are 4 MB. */
export function splitIntoRanges(size: number): ByteRange[] {
  const kMinLength = 256 * 1024;
  const kMaxRanges = 256;
  let length = kMinLength;
  while (size > length * kMaxRanges) {
    length *= 2;
  }
  let ranges: ByteRange[] = [];
  for (let offset = 0; offset < size; offset += length) {
    ranges.push({ offset, length: Math.min(length, size - offset) });
  }
  return ranges;
}

/** Joins neighboring ranges that are both changed or both unchanged
 * @param ranges in order, without gaps, e.g. from `splitIntoRanges()`
 * @param changed for each range
 * @returns in order, with the same start and end as `ranges` */
export function joinRanges(ranges: ByteRange[], changed: boolean[]): (ByteRange & { changed: boolean })[] {
  let joined: (ByteRange & { changed: boolean })[] = [];
  for (let i = 0; i < ranges.length; i++) {
    let last = joined[joined.length - 1];
    if (last?.changed == changed[i]) {
      last.length += ranges[i].length;
    } else {
      joined.push({ offset: ranges[i].offset, length: ranges[i].length, changed: changed[i] });
    }
  }
  return joined;
}

/** SHA-256 as base64, like `digest:sha-256` in JMAP */
export async function digestSHA256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return uint8ArrayToBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

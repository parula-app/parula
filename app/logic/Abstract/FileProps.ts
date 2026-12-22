import type { Attachment } from "./Attachment";
import { Observable, notifyChangedProperty } from "../util/Observable";
import { AbstractFunction, type URLString } from "../util/util";
import { sanitize } from "../../../lib/util/sanitizeDatatypes";

/** Properties of an attachment that only its type of file has.
 * They are null, if unknown. */
export class FileProps extends Observable {
  /** @param json from the sender or our DB, not checked yet */
  fromJSON(json: any) {
    throw new AbstractFunction();
  }
  /** Leaves out what's unknown */
  toJSON(): any {
    throw new AbstractFunction();
  }
  /** Reads from the file what the sender didn't tell us */
  async fromFile(attachment: Attachment): Promise<void> {
  }
}

export class ImageProps extends FileProps {
  /** in px */
  @notifyChangedProperty
  width: number | null = null;
  @notifyChangedProperty
  height: number | null = null;
  /** Small preview from the sender, as JPEG, base64-encoded */
  @notifyChangedProperty
  thumbnail: string | null = null;

  fromJSON(json: any) {
    const kMaxSize = 100000;
    this.width = inRange(sanitize.integer(json.width, null), 1, kMaxSize);
    this.height = inRange(sanitize.integer(json.height, null), 1, kMaxSize);
    this.thumbnail = sanitizeThumbnail(json.thumbnail);
  }
  toJSON(): any {
    return {
      width: this.width ?? undefined,
      height: this.height ?? undefined,
      thumbnail: this.thumbnail ?? undefined,
    };
  }

  async fromFile(attachment: Attachment) {
    if (!this.width || !this.height) {
      await this.measureImage(attachment.blobURL);
    }
  }

  protected async measureImage(url: URLString): Promise<void> {
    try {
      let image = new Image(); // Not `createImageBitmap()`, which decodes the image. A small file can need GBs of memory.
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = url;
      });
      this.width = image.naturalWidth;
      this.height = image.naturalHeight;
    } catch (ex) {
      // The file is corrupt, or the browser doesn't know the format, e.g. HEIC
    }
  }
}

export class VideoProps extends ImageProps {
  /** in seconds */
  @notifyChangedProperty
  duration: number | null = null;
  /** Short video to be shown like an animated GIF: in a loop, without sound */
  @notifyChangedProperty
  isGIF: boolean | null = null;

  fromJSON(json: any) {
    super.fromJSON(json);
    this.duration = sanitizeDuration(json.duration);
    this.isGIF = json.isGIF != null ? sanitize.boolean(json.isGIF, null) : null;
  }
  toJSON(): any {
    return {
      ...super.toJSON(),
      duration: this.duration ?? undefined,
      isGIF: this.isGIF ?? undefined,
    };
  }
  async fromFile(attachment: Attachment) {
    // `Image` can't open videos
  }
}

export class AudioProps extends FileProps {
  /** in seconds */
  @notifyChangedProperty
  duration: number | null = null;
  /** Recorded in the chat, as opposed to e.g. a song */
  @notifyChangedProperty
  isVoiceMessage: boolean | null = null;

  fromJSON(json: any) {
    this.duration = sanitizeDuration(json.duration);
    this.isVoiceMessage = json.isVoiceMessage != null ? sanitize.boolean(json.isVoiceMessage, null) : null;
  }
  toJSON(): any {
    return {
      duration: this.duration ?? undefined,
      isVoiceMessage: this.isVoiceMessage ?? undefined,
    };
  }
}

export class DocumentProps extends FileProps {
  @notifyChangedProperty
  pageCount: number | null = null;
  /** Small preview of the first page from the sender, as JPEG, base64-encoded */
  @notifyChangedProperty
  thumbnail: string | null = null;

  fromJSON(json: any) {
    this.pageCount = inRange(sanitize.integer(json.pageCount, null), 1, 1000000);
    this.thumbnail = sanitizeThumbnail(json.thumbnail);
  }
  toJSON(): any {
    return {
      pageCount: this.pageCount ?? undefined,
      thumbnail: this.thumbnail ?? undefined,
    };
  }
}

function sanitizeDuration(unchecked: any): number | null {
  const kMaxDuration = 7 * 24 * 60 * 60;
  return inRange(sanitize.float(unchecked, null), 0.001, kMaxDuration);
}

function sanitizeThumbnail(unchecked: any): string | null {
  const kMaxLength = 100 * 1024;
  let thumbnail = sanitize.nonemptystring(unchecked, null);
  return thumbnail?.length <= kMaxLength ? thumbnail : null;
}

/** Not `sanitize.integerRange()`, because that returns NaN as is */
function inRange(number: number | null, min: number, max: number): number | null {
  return number >= min && number <= max ? number : null;
}

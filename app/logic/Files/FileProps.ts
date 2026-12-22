import type { Attachment } from "../Abstract/Attachment";
import { Observable, notifyChangedProperty } from "../util/Observable";
import { AbstractFunction, type URLString } from "../util/util";
import { sanitize } from "../../../lib/util/sanitizeDatatypes";

// Limits for values from the sender
export const kMaxImageSize = 100000; // in px
export const kMaxDuration = 7 * 24 * 60 * 60; // in seconds
export const kMaxPageCount = 1000000;
export const kMaxThumbnailSize = 75 * 1024; // in bytes

/** Properties of an attachment that only its type of file has.
 * They are null, if unknown. */
export class FileProps extends Observable {
  /** @param json from our DB */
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
    this.width = sanitize.integer(json.width, null);
    this.height = sanitize.integer(json.height, null);
    this.thumbnail = sanitize.nonemptystring(json.thumbnail, null);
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
  /** in seconds, rounded up */
  @notifyChangedProperty
  duration: number | null = null;
  /** Short video to be shown like an animated GIF: in a loop, without sound */
  @notifyChangedProperty
  isGIF: boolean | null = null;

  fromJSON(json: any) {
    super.fromJSON(json);
    this.duration = sanitize.integer(json.duration, null);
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
  /** in seconds, rounded up */
  @notifyChangedProperty
  duration: number | null = null;
  /** Recorded in the chat, as opposed to e.g. a song */
  @notifyChangedProperty
  isVoiceMessage: boolean | null = null;

  fromJSON(json: any) {
    this.duration = sanitize.integer(json.duration, null);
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
    this.pageCount = sanitize.integer(json.pageCount, null);
    this.thumbnail = sanitize.nonemptystring(json.thumbnail, null);
  }
  toJSON(): any {
    return {
      pageCount: this.pageCount ?? undefined,
      thumbnail: this.thumbnail ?? undefined,
    };
  }
}

import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

export class FileType {
  id: string;
  name: string;
  mimeTypes: string[];
}

export const kImageMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/svg+xml",
  "image/avif",
  "image/webp",
  "image/tiff",
];

export const genericFileTypes = [
  {
    id: "text",
    name: "Text document",
    mimeTypes: [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.oasis.opendocument.text",
      "text/html",
      "text/md",
      "text/plain",
      "text/",
    ],
  },
  {
    id: "picture",
    name: "Picture",
    mimeTypes: [
      ...kImageMimeTypes,
      "image/",
    ],
  },
  {
    id: "video",
    name: "Video",
    mimeTypes: [
      "video/mpeg",
      "video/mp4",
      "video/ogg",
      "video/",
    ],
  },
  {
    id: "audio",
    name: "Audio",
    mimeTypes: [
      "audio/mpeg",
      "audio/mp3",
      "audio/mp4",
      "audio/wav",
      "audio/x-wav",
      "audio/ogg",
      "audio/",
    ],
  },
  {
    id: "presentation",
    name: "Presentation",
    mimeTypes: [
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
      "application/vnd.openxmlformats-officedocument.presentationml.slide",
      "application/vnd.oasis.opendocument.presentation",
    ],
  },
  {
    id: "spreadsheet",
    name: "Spreadsheet",
    mimeTypes: [
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.oasis.opendocument.spreadsheet",
    ],
  },
];

export const fileExtensions = {
  "jpeg": "image/jpeg",
  "jpg": "image/jpeg",
  "png": "image/png",
  "gif": "image/gif",
  "svg": "image/svg+xml",
  "avif": "image/avif",
  "webp": "image/webp",
  "bmp": "image/bmp",
  "tiff": "image/tiff",
  "jpe": "image/jpeg",
  "heic": "image/heic",
  "ico": "image/vnd.microsoft.icon",
  "mp3": "audio/mpeg",
  "m4a": "audio/mpeg",
  "aac": "audio/aac",
  "wav": "audio/x-wav",
  "mpga": "audio/mpeg",
  "mp2": "audio/mpeg",
  "mp2a": "audio/mpeg",
  "m2a": "audio/mpeg",
  "m3a": "audio/mpeg",
  "ogg": "audio/ogg",
  "oga": "audio/ogg",
  "opus": "audio/ogg",
  "flac": "audio/flac",
  "mpg": "video/mpeg",
  "mpeg": "video/mpeg",
  "mp4": "video/mp4",
  "mpe": "video/mpeg",
  "m1v": "video/mpeg",
  "m2v": "video/mpeg",
  "mp4v": "video/mp4",
  "mpg4": "video/mp4",
  "ogv": "video/ogg",
  "webm": "video/webm",
  "mov": "video/quicktime",
  "txt": "text/plain",
  "md": "text/markdown",
  "html": "text/html",
  "htm": "text/html",
  "shtml": "text/html",
  "csv": "text/csv",
  "ics": "text/calendar",
  "vcf": "text/vcard",
  "xml": "application/xml",
  "json": "application/json",
  "rtf": "application/rtf",
  "doc": "application/msword",
  "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "odt": "application/vnd.oasis.opendocument.text",
  "pdf": "application/pdf",
  "ppt": "application/vnd.ms-powerpoint",
  "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "odp": "application/vnd.oasis.opendocument.presentation",
  "xls": "application/vnd.ms-excel",
  "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "ods": "application/vnd.oasis.opendocument.spreadsheet",
  "ppsx": "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
  "odg": "application/vnd.oasis.opendocument.graphics",
  "epub": "application/epub+zip",
  "eml": "message/rfc822",
  "msg": "application/vnd.ms-outlook",
  "asc": "application/pgp-keys",
  "pem": "application/x-pem-file",
  "key": "application/pkcs8",
  "csr": "application/pkcs10",
  "p12": "application/x-pkcs12",
  "zip": "application/zip",
  "gz": "application/gzip",
  "tar": "application/x-tar",
  "7z": "application/x-7z-compressed",
  "rar": "application/vnd.rar",
};

export function fileExtensionForMIMEType(mimetype: string | undefined): string | null {
  mimetype = mimetype?.split(";")[0].trim().toLowerCase(); // without parameters, e.g. "audio/ogg; codecs=opus"
  for (let ext in fileExtensions) {
    if (fileExtensions[ext] == mimetype) {
      return ext;
    }
  }

  let type = mimetype?.split("/")[1]; // Hack
  if (type && type != "octet-stream") {
    return sanitize.alphanumdash(type, ".ext");
  }

  return ".ext";
}

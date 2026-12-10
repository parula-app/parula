import { sanitize } from '../../../../lib/util/sanitizeDatatypes';
import { expect, test } from 'vitest';

test("Check Latin email addresses", () => {
  sanitize.emailAddress("dh@example.com");
  sanitize.emailAddress("dh@example.im");
  sanitize.emailAddress("dh@example.mobile");
  sanitize.emailAddress("dh@example.im");
  sanitize.emailAddress("dh@ex-ample.im");
  sanitize.emailAddress("dh+g@example.im");
  sanitize.emailAddress("dh.g@example.im");
  sanitize.emailAddress("dh-g@example.im");
  // DMARC rewriting on mailing lists, SRS, VERP
  sanitize.emailAddress("foo=40example.com@dmarc.ietf.org");
  sanitize.emailAddress("srs0=hhh=t4=example.com=foo@forwarder.example.net");
  sanitize.emailAddress("o'brien@example.com");
  expect(sanitize.emailAddress(" dh@example.com ")).toBe("dh@example.com");
  expect(() => {
    sanitize.emailAddress("d@com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d@example.c-om");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d@example.-com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d@example.com-");
  }).toThrow();
  // RFC 5322 atext specials, deliberately rejected as defense in depth
  expect(() => {
    sanitize.emailAddress("d#h@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d&h@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d h@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d%20h@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d\\h@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d\nh@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d\rh@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d\th@example.com");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d`h@example.com");
  }).toThrow();
});

test("Check EAI email addresses", () => {
  sanitize.emailAddress("ндрис@уайлддк.орг");
  sanitize.emailAddress("ндрис@уайлддк.xn--4dn5");
  sanitize.emailAddress("ндрис@уайлддк.XN--4DN5");
  sanitize.emailAddress("нд1²³рис@уай1²³лддк.орг");
  sanitize.emailAddress("äüößéáúàèù@äüößéáúàèù.com");
  // Chinese
  sanitize.emailAddress("用户@例子.广告");
  // Hindi
  // sanitize.emailAddress("अजय@डाटा.भारत"); TODO
  sanitize.emailAddress("अजय@अजय.रत");
  // Kannada
  // sanitize.emailAddress("ಬೆಂಬಲ@ಡೇಟಾಮೇಲ್.ಭಾರತ"); TODO
  // Greek
  sanitize.emailAddress("χρήστης@παράδειγμα.ελ");
  // German
  sanitize.emailAddress("Dörte@Sörensen.example.com");
  sanitize.emailAddress("Dörte@xn--srensen-90a.example.com");
  // Russian
  sanitize.emailAddress("коля@пример.рф");
  // Ukrainian
  sanitize.emailAddress("квіточка@пошта.укр");
  expect(() => {
    sanitize.emailAddress("d@d.xn-4dn5");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d@d.xn--");
  }).toThrow();
  expect(() => {
    sanitize.emailAddress("d@d.xn-");
  }).toThrow();
});

test("Strip path separators from filenames", () => {
  expect(sanitize.filename("invoice.pdf")).toBe("invoice.pdf");
  expect(sanitize.filename("../../../home/u/.bashrc")).toBe("......homeu.bashrc");
  expect(sanitize.filename("a/b/c.txt")).toBe("abc.txt");
  expect(sanitize.filename("Ünïcödé Ñame.pdf")).toBe("Ünïcödé Ñame.pdf");
});

test("Filenames keep the characters that are safe on all file systems and in URLs", () => {
  for (let name of ["Ben's notes.txt", "Report (final).pdf", "Invoice 12, copy.pdf", "Tom & Jerry.mp4", "Done!.txt"]) {
    expect(sanitize.filename(name)).toBe(name);
  }
});

test("Filenames lose the characters that are not safe everywhere", () => {
  for (let char of ["~", "$", "`", "#", "%", "[", "]", "{", "}", "^", ";", "=", "+", "@", "<", ">", ":", "\"", "/", "\\", "|", "?", "*", "\0", "\n", "\u202E"]) {
    let filename = sanitize.filename(`a${char}b.txt`);
    expect(filename, char).not.toContain(char);
    expect(filename, char).toContain("b.txt");
  }
});

test("Filenames keep combining marks, e.g. of Hindi, Thai or decomposed accents", () => {
  // "New Folder" in bn, fa, hi, ta, th and tlh
  for (let name of ["নতুন ফোল্ডার", "پوشهٔ جدید", "नया फ़ोल्डर", "புதிய கோப்புறை", "โฟลเดอร์ใหม่", "ngaSwI' chu'", "Cafe\u0301.txt"]) {
    expect(sanitize.filename(name)).toBe(name);
  }
});

test("An empty filename gives the fallback", () => {
  expect(sanitize.filename("", null)).toBeNull();
  expect(sanitize.filename(null, "file")).toBe("file");
  expect(() => sanitize.filename("")).toThrow();
});

test(". and .. are no file names, also not after removing other characters", () => {
  for (let name of [".", "..", "...", "./", "../", "..\\", "/../", " .. ", ". .", ".$.", "..‮"]) {
    expect(() => sanitize.filename(name), name).toThrow();
    expect(sanitize.filename(name, "file"), name).toBe("file");
  }
});

test("Windows device names are no file names, in any case, with extension, dots or spaces", () => {
  let devices = ["CON", "PRN", "AUX", "NUL", "COM0", "COM1", "COM3", "COM9", "COM¹", "COM³", "LPT1", "LPT4", "LPT9", "LPT²"];
  for (let device of devices) {
    for (let name of [device, device.toLowerCase(), device + ".txt", device + ".tar.gz", device + ".", device + " ", device + " .log", device + ":"]) {
      expect(() => sanitize.filename(name), name).toThrow();
      expect(sanitize.filename(name, "file"), name).toBe("file");
    }
  }
  for (let name of ["Contract.pdf", "Nullable.txt", "COM10.txt", "Auxiliary", "Console.log"]) {
    expect(sanitize.filename(name)).toBe(name);
  }
});

test("Filenames lose the dots and spaces at the end, which Windows drops, so that the name on disk is the same", () => {
  for (let name of ["invoice.exe.", "invoice.exe . .", "invoice.exe ", "invoice.exe...", "invoice.exe.​"]) {
    let filename = sanitize.filename(name);
    expect(filename, name).toContain("invoice.exe");
    expect(filename.endsWith(".") || filename.endsWith(" "), name).toBe(false);
  }
});

test("Long filenames fit all file systems, and keep their extension", () => {
  let bytes = (name: string) => new TextEncoder().encode(name).length;
  for (let name of ["a".repeat(300) + ".pdf", "文".repeat(300) + ".pdf", "𠀀".repeat(300) + ".pdf", "a".repeat(1000000) + ".exe"]) {
    let filename = sanitize.filename(name);
    expect(bytes(filename)).toBeLessThanOrEqual(255);
    expect(filename.length).toBeGreaterThan(50);
    expect(filename.endsWith(name.substring(name.lastIndexOf(".")))).toBe(true);
    expect(filename.isWellFormed()).toBe(true); // no half of a character
  }
  let withoutExtension = sanitize.filename("b".repeat(300) + "." + "c".repeat(300));
  expect(bytes(withoutExtension)).toBeLessThanOrEqual(255);
  expect(sanitize.filename("Short name.pdf")).toBe("Short name.pdf");
});

test("Folder paths lose .., absolute starts and names that filename() refuses, but keep their folders", () => {
  for (let path of ["../../etc", "a/../../b", "/etc", "///etc", "..\\..\\x", "a/./b", "a/NUL/b", "a/.../b", "a/ .. /b", "a/b./c"]) {
    let dirname = sanitize.dirname(path, false, "");
    let names = dirname.split("/");
    expect(dirname.startsWith("/"), path).toBe(false);
    for (let name of names) {
      expect(sanitize.filename(name, null), path).toBe(name);
    }
  }
  let long = Array(20).fill("Folder with a long name " + "x".repeat(20)).join("/");
  expect(sanitize.dirname(long)).toBe(long);
  expect(sanitize.dirname("Documents/Reports/2026/")).toBe("Documents/Reports/2026");
});

test("Folder paths keep their folders without Unicode regexp support", () => {
  let unicodeRegexp = sanitize.regexpFilename;
  sanitize.regexpFilename = {
    [Symbol.replace]() {
      throw new SyntaxError("Invalid regular expression: Invalid property name");
    },
  } as any;
  try {
    expect(sanitize.dirname("Documents/Reports/")).toBe("Documents/Reports");
    expect(sanitize.dirname("a/../../b").split("/")).not.toContain("..");
  } finally {
    sanitize.regexpFilename = unicodeRegexp;
  }
});

test("Strip path separators from filenames, without Unicode regexp support", () => {
  // node.js mobile has no `\p{Letter}` and throws
  let unicodeRegexp = sanitize.regexpFilename;
  sanitize.regexpFilename = {
    [Symbol.replace]() {
      throw new SyntaxError("Invalid regular expression: Invalid property name");
    },
  } as any;
  try {
    expect(sanitize.filename("invoice.pdf")).toBe("invoice.pdf");
    expect(sanitize.filename("../../../home/u/.bashrc")).toBe("......homeu.bashrc");
    expect(sanitize.filename("a/b/c.txt")).toBe("abc.txt");
    expect(sanitize.filename("Ben's notes (1).txt")).toBe("Ben's notes (1).txt");
  } finally {
    sanitize.regexpFilename = unicodeRegexp;
  }
});

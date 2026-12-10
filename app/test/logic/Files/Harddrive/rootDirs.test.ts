/**
 * Tests for the root folders of "My computer" on Linux, macOS and Windows,
 * with a fake backend that has the folders of that OS.
 *
 * Note: modules are dynamically imported inside beforeAll(), like in Harddrive.test.ts,
 * because of circular imports in the module graph.
 */
import { beforeAll, expect, test } from "vitest";

let appGlobal: any;
let HarddriveAccount: any;

beforeAll(async () => {
  appGlobal = (await import("../../../../logic/app")).appGlobal;
  HarddriveAccount = (await import("../../../../logic/Files/Harddrive/HarddriveAccount")).HarddriveAccount;
});

/**
 * Lets the backend functions act like on a computer with this OS.
 * @param specialDirs What the backend's `directory()` returns, e.g. "home" -> "/home/fred"
 * @param folders The folders that exist on this computer, with the names of their files
 */
function fakeComputer(platform: string, specialDirs: Record<string, string>, folders: Record<string, string[]>) {
  function filesIn(path: string): string[] {
    let names = folders[path] ?? folders[path + "/"];
    if (!names) {
      let ex = new Error(`ENOENT: no such file or directory, scandir '${path}'`) as any;
      ex.code = "ENOENT";
      throw ex;
    }
    return names;
  }
  appGlobal.remoteApp = {
    platform: async () => platform,
    async directory(type: string) {
      if (!specialDirs[type]) {
        throw new Error(`Failed to get '${type}' path`);
      }
      return specialDirs[type];
    },
    listDirectoryContents: async (path: string) => filesIn(path).map(name => ({ name, path: path + "/" + name, isDirectory: false })),
    fs: {
      async access(path: string) {
        filesIn(path);
      },
    },
  };
}

async function rootPaths(): Promise<string[]> {
  let account = new HarddriveAccount();
  await account.sync();
  return account.rootDirs.contents.map(dir => dir.path);
}

test("Linux: Root, home, the special folders with files, and the mounted drives", async () => {
  fakeComputer("linux", {
    home: "/home/fred",
    documents: "/home/fred/Documents",
    downloads: "/home/fred/Downloads",
    pictures: "/home/fred", // same as home: shown once
  }, {
    "/": ["vmlinuz"],
    "/home/fred": ["notes.txt"],
    "/home/fred/Documents": ["letter.odt"],
    "/home/fred/Downloads": [],
    "/media/fred/": [],
  });
  let paths = await rootPaths();
  expect(paths).toContain("/");
  expect(paths).toContain("/home/fred/");
  expect(paths).toContain("/home/fred/Documents/");
  expect(paths).toContain("/media/fred/");
  expect(paths).not.toContain("/home/fred/Downloads/"); // empty
  expect(new Set(paths).size).toBe(paths.length);
});

test("Linux in German: The special folders of the XDG user dirs, e.g. Dokumente and Bilder", async () => {
  // What Electron's `app.getPath()` returns with `XDG_DOCUMENTS_DIR="$HOME/Dokumente"` etc. in `~/.config/user-dirs.dirs`
  fakeComputer("linux", {
    home: "/home/fred",
    documents: "/home/fred/Dokumente",
    downloads: "/home/fred/Downloads",
    pictures: "/home/fred/Bilder",
  }, {
    "/home/fred": ["notes.txt"],
    "/home/fred/Dokumente": ["brief.odt"],
    "/home/fred/Downloads": ["setup.zip"],
    "/home/fred/Bilder": ["urlaub.jpg"],
  });
  let paths = await rootPaths();
  expect(paths).toContain("/home/fred/Dokumente/");
  expect(paths).toContain("/home/fred/Downloads/");
  expect(paths).toContain("/home/fred/Bilder/");
});

test("Linux without XDG user dirs: Only Root and Home, because Documents and Downloads are the home folder", async () => {
  // What Electron's `app.getPath()` returns without `~/.config/user-dirs.dirs`
  fakeComputer("linux", {
    home: "/home/fred",
    documents: "/home/fred",
    downloads: "/home/fred",
    pictures: "/home/fred/Pictures",
  }, {
    "/home/fred": ["Documents", "notes.txt"],
  });
  expect(await rootPaths()).toEqual(["/", "/home/fred/"]);
});

test("Linux: The mounted drives in /run/media/", async () => {
  fakeComputer("linux", {
    home: "/home/fred",
  }, {
    "/home/fred": ["notes.txt"],
    "/run/media/fred/": ["USB stick"],
  });
  let paths = await rootPaths();
  expect(paths).toContain("/");
  expect(paths).toContain("/home/fred/");
  expect(paths).toContain("/run/media/fred/");
});

test("Linux: No drives folder, if nothing was ever mounted", async () => {
  fakeComputer("linux", {
    home: "/home/fred",
  }, {
    "/home/fred": ["notes.txt"],
  });
  let paths = await rootPaths();
  expect(paths).toContain("/home/fred/");
  expect(paths.some(path => path.includes("media"))).toBe(false);
});

test("macOS: Root, home, the special folders and /Volumes", async () => {
  fakeComputer("darwin", {
    home: "/Users/fred",
    documents: "/Users/fred/Documents",
    downloads: "/Users/fred/Downloads",
    pictures: "/Users/fred/Pictures",
  }, {
    "/Users/fred": ["notes.txt"],
    "/Users/fred/Documents": ["letter.pages"],
    "/Users/fred/Downloads": ["setup.dmg"],
    "/Users/fred/Pictures": ["holiday.jpg"],
    "/Volumes/": ["Macintosh HD"],
  });
  let paths = await rootPaths();
  expect(paths).toContain("/");
  expect(paths).toContain("/Users/fred/");
  expect(paths).toContain("/Users/fred/Documents/");
  expect(paths).toContain("/Users/fred/Downloads/");
  expect(paths).toContain("/Users/fred/Pictures/");
  expect(paths).toContain("/Volumes/");
});

test("Windows: Home, the special folders and the drive letters, but no Unix root", async () => {
  fakeComputer("win32", {
    home: "C:\\Users\\fred",
    documents: "C:\\Users\\fred\\Documents",
    downloads: "C:\\Users\\fred\\Downloads",
    pictures: "C:\\Users\\fred\\Pictures",
    recent: "C:\\Users\\fred\\AppData\\Roaming\\Microsoft\\Windows\\Recent",
  }, {
    "C:/": ["Users"],
    "D:/": ["Backup"],
    "C:\\Users\\fred": ["notes.txt"],
    "C:\\Users\\fred\\Documents": ["letter.docx"],
    "C:\\Users\\fred\\AppData\\Roaming\\Microsoft\\Windows\\Recent": ["letter.docx.lnk"],
  });
  let paths = await rootPaths();
  expect(paths).toContain("C:/");
  expect(paths).toContain("D:/");
  expect(paths).not.toContain("E:/");
  expect(paths).not.toContain("/");
  expect(paths.some(path => path.startsWith("C:\\Users\\fred") && !path.includes("Documents") && !path.includes("Recent"))).toBe(true);
  expect(paths.some(path => path.startsWith("C:\\Users\\fred\\Documents"))).toBe(true);
  expect(paths.some(path => path.startsWith("C:\\Users\\fred\\AppData"))).toBe(true);
});

test("Android: No folders", async () => {
  fakeComputer("android", {
    home: "/data/user/0/app",
  }, {
    "/data/user/0/app": ["files"],
  });
  expect(await rootPaths()).toEqual([]);
});

test("Opening the folders twice at the same time adds each folder once", async () => {
  fakeComputer("linux", {
    home: "/home/fred",
    documents: "/home/fred/Documents",
  }, {
    "/home/fred": ["notes.txt"],
    "/home/fred/Documents": ["letter.odt"],
  });
  let account = new HarddriveAccount();
  await Promise.all([account.sync(), account.sync()]);
  let paths = account.rootDirs.contents.map(dir => dir.path);
  expect(paths).toContain("/home/fred/");
  expect(new Set(paths).size).toBe(paths.length);
});

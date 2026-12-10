// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../logic/app";
import { appGlobal } from "../../../logic/app";
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import { WebDAVDirectory } from "../../../logic/Files/WebDAV/WebDAVDirectory";
import { DummyFileStorage } from "../../../logic/Files/Store/DummyFileStorage";
import FileLine from "../../../frontend/Files/FilesList/FileLine.svelte";
import FileThinRightPane from "../../../frontend/Files/RightSidePane/FileThinRightPane.svelte";
import FileRightPane from "../../../frontend/Files/RightSidePane/FileRightPane.svelte";
import RecentListItem from "../../../frontend/Files/LeftPane/RecentListItem.svelte";
import Thumbnail from "../../../frontend/Files/Thumbnail/Thumbnail.svelte";
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeAll, expect, test } from "vitest";

/** The paths that the backend got to make icons and thumbnails of files on this computer */
let localPaths: string[] = [];
let component: Record<string, any> | null = null;

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  appGlobal.remoteApp = {
    async getIconForLocalFile(path: string) {
      localPaths.push(path);
      return "";
    },
    async getThumbnailForLocalFile(path: string) {
      localPaths.push(path);
      return "";
    },
    async getIconForFileType(ext: string) {
      return "";
    },
  };
});

afterEach(() => {
  unmount(component);
  component = null;
  document.body.innerHTML = "";
  localPaths = [];
});

/** The path on the server, which Windows would take as the share `\\attacker.example\share` and log in there */
const kServerPath = "/\\\\attacker.example\\share\\x.exe";

function newWebDAVFile() {
  let account = new WebDAVAccount();
  account.storage = new DummyFileStorage();
  account.url = "https://dav.example.com/";
  let dir = new WebDAVDirectory();
  dir.account = account;
  dir.path = "/";
  let file = dir.newFile("x.exe");
  file.path = kServerPath;
  file.size = 3;
  file.lastMod = new Date();
  return file;
}

test("Icons of files on a server: The backend gets only the path of the local copy, never the path on the server", async () => {
  for (let [Component, props] of [
    [FileLine, {}],
    [FileThinRightPane, {}],
    [FileRightPane, {}],
    [RecentListItem, {}],
    [Thumbnail, { size: 16, preview: false }],
  ] as [any, any][]) {
    let file = newWebDAVFile();
    component = mount(Component, { target: document.body, props: { file, ...props } });
    flushSync();
    await tick();
    file.filepathLocal = "/home/fred/.parula/files/cloud/1/x.exe";
    flushSync();
    await tick();
    expect(localPaths, Component.name).not.toContain(kServerPath);
    expect(localPaths, Component.name).toContain(file.filepathLocal);
    unmount(component);
    component = null;
    localPaths = [];
  }
});

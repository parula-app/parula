// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { WebDAVFile } from "../../../logic/Files/WebDAV/WebDAVFile";
import FileLine from "../../../frontend/Files/FilesList/FileLine.svelte";
import Thumbnail from "../../../frontend/Files/Thumbnail/Thumbnail.svelte";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test, vi } from "vitest";

let component: Record<string, any> | null = null;

afterEach(() => {
  if (component) {
    unmount(component);
    component = null;
  }
  document.body.innerHTML = "";
});

/** The local paths that the icons were read from */
async function iconPathsFor(Component: any, file: WebDAVFile): Promise<string[]> {
  let getIconForLocalFile = vi.fn(async (path: string) => "data:,");
  appGlobal.remoteApp = {
    getIconForLocalFile,
    getIconForFileType: async (ext: string) => "data:,",
  } as any;
  component = mount(Component, { target: document.body, props: { file, size: 16, preview: false } });
  await new Promise(resolve => setTimeout(resolve, 0));
  flushSync();
  return getIconForLocalFile.mock.calls.map(call => call[0]);
}

test("The icon of a server file never reads the path of the server on the local disk", async () => {
  for (let serverPath of ["/\\attacker\\share\\x.exe", "/etc/passwd", "/../../x.exe"]) {
    for (let Component of [FileLine, Thumbnail]) {
      let file = new WebDAVFile();
      file.path = serverPath;
      file.setFileName("x.exe");
      file.size = 1;
      expect(await iconPathsFor(Component, file), serverPath).not.toContain(serverPath);
      unmount(component);

      file.filepathLocal = "/home/u/files/cloud/1/x.exe";
      expect(await iconPathsFor(Component, file), serverPath).toEqual(["/home/u/files/cloud/1/x.exe"]);
      unmount(component);
      component = null;
    }
  }
});

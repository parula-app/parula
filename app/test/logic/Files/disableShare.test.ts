/**
 * Tests for `disableShareURL` and `disableShare` of files and folders,
 * which tell the UI whether Copy Link and Share are possible, and if not, why.
 *
 * Note: modules are dynamically imported inside beforeAll(), like in Harddrive.test.ts,
 * because of circular imports in the module graph.
 */
import { beforeAll, expect, test } from "vitest";

let Directory: any;
let HarddriveAccount: any;
let NextcloudFile: any;
let OpenCloudFile: any;

beforeAll(async () => {
  Directory = (await import("../../../logic/Files/Directory")).Directory;
  HarddriveAccount = (await import("../../../logic/Files/Harddrive/HarddriveAccount")).HarddriveAccount;
  NextcloudFile = (await import("../../../logic/Files/Nextcloud/NextcloudFile")).NextcloudFile;
  OpenCloudFile = (await import("../../../logic/Files/OpenCloud/OpenCloudFile")).OpenCloudFile;
});

function expectReason(reason: false | string) {
  expect(typeof reason).toBe("string");
  expect((reason as string).length).toBeGreaterThan(0);
}

function newDirWithFile() {
  let dir = new Directory();
  dir.name = "Plans";
  dir.path = "/Plans/";
  return { dir, file: dir.newFile("offer.pdf") };
}

test("Files and folders: Neither Copy Link nor Share is possible, unless the account offers it", () => {
  let { dir, file } = newDirWithFile();
  for (let item of [dir, file]) {
    expectReason(item.disableShareURL);
    expectReason(item.disableShare);
  }
});

test("Nextcloud and openCloud files: Copy Link and Share are possible", () => {
  for (let file of [new NextcloudFile(), new OpenCloudFile()]) {
    expect(file.disableShareURL).toBe(false);
    expect(file.disableShare).toBe(false);
  }
});

test("Files and folders on the computer: Neither Copy Link nor Share is possible, and Copy Link says why", () => {
  let dir = new HarddriveAccount().newDirectory("Documents");
  dir.path = dir.filepathLocal = "/home/fred/Documents/";
  let file = dir.newFile("offer.pdf");
  let subDir = dir.newDirectory("Plans");
  let other = newDirWithFile().file;
  for (let item of [dir, file, subDir]) {
    expectReason(item.disableShareURL);
    expect(item.disableShareURL).not.toBe(other.disableShareURL); // its own reason
    expectReason(item.disableShare);
  }
});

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

beforeAll(async () => {
  Directory = (await import("../../../logic/Files/Directory")).Directory;
  HarddriveAccount = (await import("../../../logic/Files/Harddrive/HarddriveAccount")).HarddriveAccount;
});

function expectReason(reason: false | string) {
  expect(typeof reason).toBe("string");
  expect((reason as string).length).toBeGreaterThan(0);
}

test("Files and folders: Copy Link is possible, Share is not yet", () => {
  let dir = new Directory();
  dir.name = "Plans";
  dir.path = "/Plans/";
  let file = dir.newFile("offer.pdf");
  for (let item of [dir, file]) {
    expect(item.disableShareURL).toBe(false);
    expectReason(item.disableShare);
  }
});

test("Files and folders on the computer: Neither Copy Link nor Share is possible", () => {
  let dir = new HarddriveAccount().newDirectory("Documents");
  dir.path = dir.filepathLocal = "/home/fred/Documents/";
  let file = dir.newFile("offer.pdf");
  let subDir = dir.newDirectory("Plans");
  for (let item of [dir, file, subDir]) {
    expectReason(item.disableShareURL);
    expectReason(item.disableShare);
  }
});

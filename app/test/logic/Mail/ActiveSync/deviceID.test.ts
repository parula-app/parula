// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../../logic/app";
import { ActiveSyncAccount } from "../../../../logic/Mail/ActiveSync/ActiveSyncAccount";
import { beforeEach, expect, test } from "vitest";

beforeEach(() => localStorage.clear());

test("Each account has its own device ID, so that the servers can't tell that both accounts belong to the same user", () => {
  let first = new ActiveSyncAccount();
  let second = new ActiveSyncAccount();

  let firstID = first.getDeviceID();

  expect(firstID).toBeTruthy();
  expect(second.getDeviceID()).not.toBe(firstID);
  expect(first.getDeviceID()).toBe(firstID);
});

test("An account that synced before keeps the device ID of the installation, so that the server does not sync everything again", () => {
  localStorage.setItem("active_sync.device_id", "0123456789abcdef0123456789abcdef");
  let synced = new ActiveSyncAccount();
  synced.setStorageItem("sync_key", "5");
  let added = new ActiveSyncAccount();

  expect(synced.getDeviceID()).toBe("0123456789abcdef0123456789abcdef");
  expect(added.getDeviceID()).not.toBe("0123456789abcdef0123456789abcdef");
});

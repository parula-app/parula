// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../logic/app";
import { appGlobal } from "../../../logic/app";
import UpdateInBackground from "../../../frontend/Settings/About/UpdateInBackground.svelte";
import { sleep } from "../../../logic/util/util";
import { mount, unmount } from "svelte";
import { afterEach, expect, test, vi } from "vitest";

let component: Record<string, any> | null = null;
/** The OS popups that the app showed */
let popups: { handlers: Record<string, () => void> }[];
/** The URLs that the app opened in the browser */
let openedURLs: string[];

afterEach(() => {
  unmount(component);
  component = null;
});

function startApp(canInstallUpdate: boolean) {
  popups = [];
  openedURLs = [];
  appGlobal.remoteApp = {
    canInstallUpdate: async () => canInstallUpdate,
    checkForUpdate: async () => true,
    isOSNotificationSupported: async () => true,
    newOSNotification: async () => {
      let popup = { handlers: {}, on: (event: string, handler: () => void) => { popup.handlers[event] = handler; }, show: () => popups.push(popup) };
      return popup;
    },
    openExternalURL: async (url: string) => { openedURLs.push(url); },
  };
  component = mount(UpdateInBackground, { target: document.body });
}

test("An installation from the MSI notifies about a new version, and a click opens the download page", async () => {
  startApp(false);
  await vi.waitFor(() => expect(popups).toHaveLength(1));
  popups[0].handlers.click();
  await vi.waitFor(() => expect(openedURLs).toHaveLength(1));
  expect(openedURLs[0]).toContain("/download");
});

test("An installation from the setup.exe gets no notification from us", async () => {
  startApp(true);
  await sleep(0.1);
  expect(popups).toHaveLength(0);
});

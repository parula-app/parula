import { isNSISInstallation } from "../../../desktop/backend/update";
import { expect, test } from "vitest";

/** The files of the app on Windows, like in `desktop/dist/win-unpacked/`, which both the setup.exe and the MSI install */
const appFiles = ["mustang.exe", "resources", "locales", "resources.pak", "icudtl.dat", "ffmpeg.dll", "libEGL.dll", "LICENSE.electron.txt", "LICENSES.chromium.html"];

test("The setup.exe can update an installation from the setup.exe", () => {
  expect(isNSISInstallation([...appFiles, "Uninstall Mustang.exe"])).toBe(true);
});

test("The setup.exe can't update an installation from the MSI", () => {
  expect(isNSISInstallation(appFiles)).toBe(false);
});

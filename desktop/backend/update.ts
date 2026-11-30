/** Whether the NSIS installer `...-setup.exe` installed the app.
 *
 * On Windows, electron-updater updates the app by running the setup.exe of the new version,
 * which updates only an installation that it made itself.
 * Beside an installation from the MSI, it installs a second copy for this user,
 * and the shortcuts continue to start the old version. #2014
 *
 * The setup.exe puts its uninstaller `Uninstall <productName>.exe` next to the app's .exe.
 * The MSI and the ZIP contain only the app files, which don't include the uninstaller.
 *
 * @param appDirFiles The names of the files in the directory of the app's .exe
 */
export function isNSISInstallation(appDirFiles: string[]): boolean {
  return appDirFiles.some(file => file.startsWith("Uninstall ") && file.endsWith(".exe"));
}

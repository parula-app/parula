import type { File } from "./File";
import { appGlobal } from "../app";
import { Debounce } from "../util/flow/Debounce";

/** Watches our copies on disk of the files on a server, for when the user edits one in another app.
 * Then the file updates itself and uploads the changes, see `File.changedOnDisk()`.
 * One watch per directory on disk that has copies, and only while it has some. */
export class LocalCopyWatcher {
  /** Directory on disk -> its watch, and our files in it */
  protected readonly directories = new Map<string, WatchedDirectory>();

  /** Call after setting `file.filepathLocal` */
  async watch(file: File) {
    let watchDirectory = appGlobal.remoteApp.watchDirectory;
    if (!watchDirectory || !file.filepathLocal) {
      return; // Mobile can't watch files
    }
    const kQuietSeconds = 2;
    let watched = { file, debounce: new Debounce(kQuietSeconds) };
    let { dirPath, filename } = LocalCopyWatcher.split(file.filepathLocal);
    let dir = this.directories.get(dirPath);
    if (dir) {
      dir.files.set(filename, watched);
      return;
    }
    dir = { stop: null, files: new Map([[filename, watched]]) };
    this.directories.set(dirPath, dir);
    try {
      dir.stop = await watchDirectory(dirPath, (name: string | null) => this.changed(dirPath, name));
    } catch (ex) {
      this.directories.delete(dirPath);
      if (ex.code != "ENOENT") { // Else, the next sync finds that the file is gone
        file.account.errorCallback(ex);
      }
      return;
    }
    if (this.directories.get(dirPath) != dir) {
      await dir.stop(); // `unwatch()` came in the meantime
    }
  }

  /** Call before clearing or changing `file.filepathLocal` */
  async unwatch(file: File) {
    if (!file.filepathLocal) {
      return;
    }
    let { dirPath, filename } = LocalCopyWatcher.split(file.filepathLocal);
    let dir = this.directories.get(dirPath);
    if (dir?.files.get(filename)?.file != file) {
      return;
    }
    dir.files.delete(filename);
    if (dir.files.size) {
      return;
    }
    this.directories.delete(dirPath);
    await dir.stop?.(); // null: `watch()` is still starting it, and then stops it
  }

  async unwatchAll() {
    let dirs = [...this.directories.values()];
    this.directories.clear();
    for (let dir of dirs) {
      await dir.stop?.();
    }
  }

  /** From the backend: Another app wrote, renamed or deleted the file `filename` in `dirPath`.
   * null = any of our files there.
   * Returns at once, because the backend drops the events of the file while this call runs. */
  protected changed(dirPath: string, filename: string | null) {
    let files = this.directories.get(dirPath)?.files;
    let changed = filename != null ? [files?.get(filename)] : [...files?.values() ?? []];
    for (let watched of changed) {
      if (!watched) {
        continue; // Not our file, e.g. the temp file of an editor
      }
      // Waits until the app is done writing
      watched.debounce.debounce(() => watched.file.changedOnDisk())
        .catch(watched.file.account.errorCallback);
    }
  }

  /** E.g. `/home/fred/.mustang/files/cloud/1/Docs/a.txt` -> `/home/fred/.mustang/files/cloud/1/Docs` and `a.txt`.
   * `File.getLocalFilePath()` puts a `/` before the file name, also on Windows. */
  protected static split(filepath: string): { dirPath: string, filename: string } {
    let slash = filepath.lastIndexOf("/");
    return { dirPath: filepath.substring(0, slash), filename: filepath.substring(slash + 1) };
  }
}

interface WatchedDirectory {
  /** Stops the watch in the backend. null = still starting */
  stop: (() => Promise<void>) | null;
  /** File name in this directory -> our file */
  files: Map<string, WatchedFile>;
}

interface WatchedFile {
  file: File;
  debounce: Debounce;
}

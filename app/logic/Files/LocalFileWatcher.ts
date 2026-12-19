import { appGlobal } from "../app";
import { Debounce } from "../util/flow/Debounce";

/** Tells when another app wrote, renamed or deleted a file on disk.
 * One watch per directory that has watched files, and only while it has some. */
export class LocalFileWatcher {
  /** Directory on disk -> its watch, and the watched files in it */
  protected readonly directories = new Map<string, WatchedDirectory>();

  /** @param errorCallback Gets the errors of the watches and of the `onChange` calls */
  constructor(protected readonly errorCallback: (ex: Error) => void) {
  }

  /** @param onChange Called when another app wrote, renamed or deleted the file, once it is done writing. Give the same function to `unwatch()`. */
  async watch(filepath: string, onChange: () => Promise<void>) {
    let watchDirectory = appGlobal.remoteApp.watchDirectory;
    if (!watchDirectory) {
      return; // Mobile can't watch files
    }
    const kQuietSeconds = 2;
    let watched = { onChange, debounce: new Debounce(kQuietSeconds) };
    let { dirPath, filename } = LocalFileWatcher.split(filepath);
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
      if (ex.code != "ENOENT") { // Else, the file is gone with its directory
        this.errorCallback(ex);
      }
      return;
    }
    if (this.directories.get(dirPath) != dir) {
      await dir.stop(); // `unwatch()` came in the meantime
    }
  }

  /** @param onChange As given to `watch()`. Another watch of the same file stays. */
  async unwatch(filepath: string, onChange: () => Promise<void>) {
    let { dirPath, filename } = LocalFileWatcher.split(filepath);
    let dir = this.directories.get(dirPath);
    if (dir?.files.get(filename)?.onChange != onChange) {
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
   * null = any of the watched files there.
   * Returns at once, because the backend drops the events of the file while this call runs. */
  protected changed(dirPath: string, filename: string | null) {
    let files = this.directories.get(dirPath)?.files;
    let changed = filename != null ? [files?.get(filename)] : [...files?.values() ?? []];
    for (let watched of changed) {
      if (!watched) {
        continue; // Not watched, e.g. the temp file of an editor
      }
      // Waits until the app is done writing
      watched.debounce.debounce(watched.onChange)
        .catch(this.errorCallback);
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
  /** File name in this directory -> what to call when it changes */
  files: Map<string, WatchedFile>;
}

interface WatchedFile {
  onChange: () => Promise<void>;
  debounce: Debounce;
}

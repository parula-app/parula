import type { Directory } from "./Directory";
import type { Tag, TaggableObject } from "../Abstract/Tag";
import { appGlobal } from "../app";
import { Observable, notifyChangedProperty } from "../util/Observable";
import { AbstractFunction, NotImplemented, assert } from "../util/util";
import { gt } from "../../l10n/l10n";
import { SetColl } from "svelte-collections";

export class FileOrDirectory extends Observable implements TaggableObject {
  /** Primary key in the local SQL cache. null = not yet saved. */
  dbID: number | null = null;
  /** Full file path and name.
   * For directories, this must end with `/`.
   * On this computer, the local path. On a server, the server's path, verbatim: only for requests to the server and as lookup key, never for a local path. */
  @notifyChangedProperty
  path: string;
  /** Full path to the local file on user's disk. May be null */
  @notifyChangedProperty
  filepathLocal: string | null = null;
  /** Excluding directory path. For files, including file ext. */
  @notifyChangedProperty
  name: string;
  @notifyChangedProperty
  parent: Directory;
  @notifyChangedProperty
  lastMod = new Date();
  readonly tags = new SetColl<Tag>();
  syncState: string | number | null = null;

  get id() {
    return this.path;
  }
  set id(id: string) {
    this.path = id;
  }

  async save() {
    await this.saveLocally();
    await this.saveOnServer();
  }
  async saveLocally() {
    throw new AbstractFunction();
  }
  async saveOnServer() {
  }

  async rename(newName: string) {
    if (newName == this.name) {
      return;
    }
    await this.renameOnServer(newName);
    this.setName(newName);
    await this.saveLocally();
  }
  async renameOnServer(newName: string) {
  }
  protected setName(name: string) {
    this.name = name;
  }

  canDelete: boolean;
  async deleteIt() {
    await this.deleteLocally();
    await this.deleteOnServer();
  }
  async deleteLocally() {
    throw new AbstractFunction();
  }
  async deleteOnServer() {
  }

  async addTag(tag: Tag) {
  }

  async removeTag(tag: Tag) {
  }

  /** Creates a read-only URL that allows anybody to read the document */
  async shareLink(): Promise<string> {
    throw new NotImplemented();
  }

  /** @return false, if `shareLink()` is possible. If not, a string with the reason why it's not possible. */
  get disableShareURL(): false | string {
    return gt`Not possible for this type of file`;
  }

  /** @return false, if sharing with other people is possible. If not, a string with the reason why it's not possible. */
  get disableShare(): false | string {
    return gt`Not possible for this type of file`;
  }

  /** Throws, if the local `filePath` is not inside `folder`, also after resolving `..`.
   * For paths with names from a server, in case a sanitizer missed something. */
  static async assertInFolder(filePath: string, folder: string) {
    let path = await appGlobal.remoteApp.path.join(filePath);
    let folderPath = await appGlobal.remoteApp.path.join(folder, "/"); // ends with `/`, or `\` on Windows
    assert(path.startsWith(folderPath) && path.length > folderPath.length, `${filePath} is not inside ${folder}`);
  }
}

import { Topic } from "../Topic";
import { Paragraph } from "../PageContent";
import { topicLinksFromJSONLD } from "../Link/TopicLinks";
import { textFromJSONLD } from "../Link/TopicLink";
import type { TopicAccount, TopicAccountStorage } from "../TopicAccount";
import { Directory } from "../../Files/Directory";
import type { File } from "../../Files/File";
import { convertHTMLToMarkdown, convertMarkdownToHTML, sanitizeHTMLForEditor } from "../../util/convertHTML";
import { Lock } from "../../util/flow/Lock";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";
import { ArrayColl } from "svelte-collections";

/**
 * Stores the topics as files, which the user may edit, rename and move with other apps.
 * Each topic has 2 files with the same name:
 * - `Marketing.md`: The text of the page, as Markdown
 * - `Marketing.jsonld`: The ID of the topic, other data about it, and its links to emails,
 *   contacts etc., as JSON-LD with schema.org. @see `TopicLink`
 *
 * A topic with sub-topics is a folder, so that the user can share it with all its sub-topics:
 * - `Marketing/main.md` and `Marketing/main.jsonld`: The files of the topic
 * - `Marketing/Social media.md` etc.: The sub-topics
 *
 * The files are in a folder of a file sharing account, e.g. on this computer with `HarddriveAccount`, or on a WebDAV server.
 * All file operations go through its `Directory` and `File` objects.
 * The folder is the root topic, without files.
 * The files may come from other apps, or from other users through a file server, so all that we read from them is untrusted.
 * `sync()` compares the files with the database. The more recent one wins:
 * First by the time of the files, so that we read only the files that changed, then by `dateModified` in the .jsonld file.
 */
export class FileTopicStorage implements TopicAccountStorage {
  /** With the files of all topics of the account */
  readonly folder: Directory;
  /** Topic -> Path of its files, relative to the folder of the account, without extension, as they are now,
   * e.g. `Marketing` or `Marketing/main` */
  protected readonly paths = new Map<Topic, string>();
  /** Topic -> `position` in its .jsonld file, which is its index among its siblings */
  protected readonly positions = new Map<Topic, number>();
  /** A rename changes the paths of the sub-topics */
  protected readonly lock = new Lock();

  constructor(folder: Directory) {
    this.folder = folder;
  }

  async saveAccount(account: TopicAccount): Promise<void> {
  }

  /** Keeps the files, because they are the documents of the user */
  async deleteAccount(account: TopicAccount): Promise<void> {
  }

  async saveTopic(topic: Topic): Promise<void> {
    await this.writeFiles(topic);
  }

  /** Also deletes the files of the sub-topics */
  async deleteTopic(topic: Topic): Promise<void> {
    await this.deleteFiles(topic);
  }

  /** Reads the topics that changed in the files into the database, and writes the files of the topics
   * that changed in the app. Also when the user turns on these files. */
  async sync(account: TopicAccount): Promise<void> {
    let outdated = new Set<Topic>();
    await this.folder.listContents();
    await this.syncFolder(account.topics.find(topic => !topic.parent), "", outdated, this.folder);
    for (let topic of account.topics) {
      // e.g. a sub-topic made in another app, or `Marketing.md` next to the folder `Marketing/`
      if (this.paths.has(topic) && isInFolder(this.paths.get(topic)) == topic.children.isEmpty) {
        outdated.add(topic);
      }
    }
    // After we know the paths of all files, so that a new file doesn't replace another
    for (let topic of outdated) {
      await this.writeFiles(topic);
    }
  }

  /** Reads the sub-topics of `parent` that changed in the files in its folder, and then their sub-topics.
   * A `.md` file, `.jsonld` file or folder alone is a topic as well, e.g. when made by another app.
   * @param outdated Adds the topics whose files we need to write
   * @param dir The folder at `path`, already listed. null, if it doesn't exist. */
  protected async syncFolder(parent: Topic, path: string, outdated: Set<Topic>, dir: Directory | null): Promise<void> {
    let account = parent.account;
    let files = new Map((dir?.files.contents ?? []).filter(file => isSafeFileName(file.name)).map(file => [file.name, file]));
    let folders = new Map((dir?.subDirs.contents ?? []).filter(folder => isSafeFileName(folder.name)).map(folder => [folder.name, folder]));
    let names = new Set(folders.keys());
    for (let file of files.keys()) {
      for (let extension of [".md", ".jsonld"]) {
        if (file.endsWith(extension)) {
          names.add(file.slice(0, -extension.length));
        }
      }
    }
    names.delete(mainFile); // The files of `parent`
    let newTopics: { topic: Topic, position: number }[] = [];
    for (let name of names) {
      try {
        let filesPath = path + name;
        let md = files.get(name + ".md");
        let jsonld = files.get(name + ".jsonld");
        let folder = folders.get(name);
        await folder?.listContents();
        let mainMD = folder?.files.find(file => file.name == mainFile + ".md");
        let mainJSONLD = folder?.files.find(file => file.name == mainFile + ".jsonld");
        if (mainMD || mainJSONLD) {
          filesPath += "/" + mainFile;
          md = mainMD;
          jsonld = mainJSONLD;
        }
        let mdTime = md ? lastModOf(md) : 0;
        let jsonTime = jsonld ? lastModOf(jsonld) : 0;
        let topic = parent.children.find(child => !this.paths.has(child) && fileName(child.name) == name);
        if (topic && Math.max(mdTime, jsonTime) <= topic.lastMod?.getTime()) {
          this.paths.set(topic, filesPath);
          this.positions.set(topic, parent.children.indexOf(topic));
          if (Math.min(mdTime, jsonTime) < topic.lastMod.getTime()) {
            outdated.add(topic);
          }
          continue;
        }

        let json = jsonld ? sanitize.object(sanitize.json(await readText(jsonld), {}), {}) as any : {};
        let id = idFromJSONLD(json);
        if (id) {
          topic = account.topics.find(other => other.id == id);
        }
        // A copy of the files, or the ID of the parent, which would make a loop: a new topic
        if (topic && (this.paths.has(topic) || isSameOrAbove(topic, parent))) {
          topic = null;
        }
        // We write both files with the same time, so a newer .md was edited by another app.
        // `dateModified` can't be after the file was written.
        let fileTime = mdTime > jsonTime ? mdTime : Math.min(sanitize.date(json.dateModified, null)?.getTime() ?? jsonTime, jsonTime);
        if (topic && fileTime <= topic.lastMod?.getTime()) {
          this.paths.set(topic, filesPath);
          this.positions.set(topic, sanitize.integer(json.position, -1));
          if (fileTime < topic.lastMod.getTime() || topic.parent != parent) {
            outdated.add(topic);
          }
          continue;
        }

        // Changed in the files, or new
        let isNew = !topic;
        topic ??= new Topic();
        topic.account = account;
        if (jsonld || isNew) {
          this.fromJSONLD(topic, json, name);
        }
        topic.content.clear();
        if (md) {
          let markdown = await readText(md);
          if (markdown.trim()) {
            let paragraph = new Paragraph(topic);
            paragraph.rawHTMLDangerous = sanitizeHTMLForEditor(convertMarkdownToHTML(markdown));
          }
        }
        topic.lastMod = new Date(fileTime || Date.now());
        if (mdTime > jsonTime) {
          topic.lastModBy = null; // another app
        }
        this.paths.set(topic, filesPath);
        this.positions.set(topic, sanitize.integer(json.position, -1));
        if (!isNew) {
          if (topic.parent != parent) { // moved
            topic.parent.children.remove(topic);
            topic.parent = parent;
            parent.children.add(topic);
          }
          await account.storage.saveTopic(topic);
        } else {
          topic.parent = parent;
          newTopics.push({ topic, position: this.positions.get(topic) });
        }
      } catch (ex) {
        account.errorCallback(ex);
      }
    }
    // After the topics that we already have, in the order of the files
    newTopics.sort((a, b) => a.position - b.position);
    for (let { topic } of newTopics) {
      parent.children.add(topic);
      account.topics.add(topic);
      await account.storage.saveTopic(topic);
    }
    for (let child of parent.children.contents) {
      if (!this.paths.has(child)) {
        outdated.add(child);
      }
      let folder = folderOf(this.paths.get(child) ?? this.newPath(child));
      await this.syncFolder(child, folder + "/", outdated, folders.get(folder.substring(path.length)) ?? null);
    }
  }

  protected async writeFiles(topic: Topic): Promise<void> {
    if (!topic.parent) {
      return; // The root topic is the folder
    }
    let lock = await this.lock.lock();
    try {
      let oldPath = this.paths.get(topic);
      await this.move(topic);
      let path = this.newPath(topic);
      this.paths.set(topic, path);
      this.positions.set(topic, topic.parent.children.indexOf(topic));
      // The files get the time of the topic, so that `sync()` sees that they are the same
      let time = topic.lastMod ?? new Date();
      await this.writeFile(path + ".md", this.toMarkdown(topic), time);
      await this.writeFile(path + ".jsonld", JSON.stringify(this.toJSONLD(topic), null, 2) + "\n", time);
      // The parent may have got its first sub-topic, and after a move, the old parent may have lost its last one
      await this.move(topic.parent);
      if (oldPath) {
        let oldFolder = folderOf(oldPath);
        let oldParentFolder = oldFolder.substring(0, oldFolder.lastIndexOf("/"));
        let oldParent = [...this.paths.keys()].find(other => folderOf(this.paths.get(other)) == oldParentFolder);
        if (oldParent) {
          await this.move(oldParent);
        }
      }
    } finally {
      lock.release();
    }
  }

  protected async deleteFiles(topic: Topic): Promise<void> {
    let lock = await this.lock.lock();
    try {
      let path = this.paths.get(topic);
      if (!path) {
        return; // no files
      }
      let folder = folderOf(path);
      for (let file of [path + ".md", path + ".jsonld", folder]) {
        await this.remove(file);
      }
      for (let [other, otherPath] of this.paths) {
        if (otherPath == folder || otherPath.startsWith(folder + "/")) {
          this.paths.delete(other);
          this.positions.delete(other);
        }
      }
      // The parent may have lost its last sub-topic
      await this.move(topic.parent);
    } finally {
      lock.release();
    }
    // The siblings after it moved up
    for (let sibling of topic.parent.children.contents) {
      if (this.positions.get(sibling) != topic.parent.children.indexOf(sibling)) {
        await sibling.save();
      }
    }
  }

  /** @param path of a folder, relative to the folder of the account, like all paths here
   * @param create Creates the missing folders
   * @returns null, if it doesn't exist */
  protected async directory(path: string, create = false): Promise<Directory | null> {
    let dir = this.folder;
    for (let name of path.split("/").filter(name => name)) {
      let subDir = await this.item(dir, name);
      if (!subDir && create) {
        subDir = await dir.createSubDirectory(name);
      }
      if (!(subDir instanceof Directory)) {
        return null;
      }
      dir = subDir;
    }
    return dir;
  }

  /** @returns the file or folder `name` in `dir`, also if another app just made it, or null */
  protected async item(dir: Directory | null, name: string): Promise<File | Directory | null> {
    let find = () => dir?.files.find(file => file.name == name) ?? dir?.subDirs.find(subDir => subDir.name == name);
    if (!find()) {
      await dir?.listContents();
    }
    return find() ?? null;
  }

  /** Replaces the file, and gives it `time` as its last modification. Also creates the folders. */
  protected async writeFile(path: string, content: string, time: Date): Promise<void> {
    let dir = await this.directory(folderPathOf(path), true);
    let name = nameOf(path);
    await (await this.item(dir, name))?.deleteIt(); // `addFile()` never overwrites
    let file = dir.newFile(name);
    file.contents = new Blob([content]);
    file.lastMod = time;
    await dir.addFile(file);
  }

  /** Renames or moves a file or folder. Nothing, if it doesn't exist. Also creates the folders of `to`. */
  protected async rename(from: string, to: string): Promise<void> {
    let source = await this.directory(folderPathOf(from));
    let item = await this.item(source, nameOf(from));
    if (!item) {
      return;
    }
    let target = await this.directory(folderPathOf(to), true);
    if (item instanceof Directory) {
      if (target == source) {
        await item.rename(nameOf(to));
      } else {
        await this.moveFolder(item, target, nameOf(to));
      }
      return;
    }
    if (target != source) {
      await target.moveFileHere(item);
      item = await this.item(target, item.name); // The listing of the target has its own object
    }
    await item.rename(nameOf(to));
  }

  /** Moves the folder with its contents into `target`, file by file, because `Directory` can't move folders */
  protected async moveFolder(dir: Directory, target: Directory, name: string): Promise<void> {
    let newDir = await target.createSubDirectory(name);
    await dir.listContents();
    if (!dir.files.isEmpty) {
      await newDir.moveFilesHere(new ArrayColl(dir.files.contents));
    }
    for (let subDir of dir.subDirs.contents) {
      await this.moveFolder(subDir, newDir, subDir.name);
    }
    await dir.deleteIt();
  }

  /** A file, or a folder with its contents. Nothing, if it doesn't exist. */
  protected async remove(path: string): Promise<void> {
    let item = await this.item(await this.directory(folderPathOf(path)), nameOf(path));
    await item?.deleteIt();
  }

  protected toMarkdown(topic: Topic): string {
    let html = topic.content.contents
      .map(content => content instanceof Paragraph ? content.rawHTMLDangerous : "")
      .join("");
    let markdown = convertHTMLToMarkdown(html);
    return markdown ? markdown + "\n" : "";
  }

  protected toJSONLD(topic: Topic): any {
    return {
      "@context": "https://schema.org/",
      "@type": "CreativeWork",
      "@id": "urn:uuid:" + topic.id,
      name: topic.name,
      position: this.positions.get(topic),
      dateModified: topic.lastMod?.toISOString(),
      editor: topic.lastModBy ? { "@type": "Person", name: topic.lastModBy } : undefined,
      dateCreated: topic.created?.toISOString(),
      creator: topic.createdBy ? { "@type": "Person", name: topic.createdBy } : undefined,
      additionalProperty: topic.properties.contents.map(property => ({
        "@type": "PropertyValue",
        name: property.name,
        value: property.value,
      })),
      mentions: topic.links.contents.map(link => link.toJSONLD()),
    };
  }

  /** @param fileName for a topic without a name, e.g. a `.md` file made by another app */
  protected fromJSONLD(topic: Topic, json: any, fileName: string) {
    let id = idFromJSONLD(json);
    if (id && !topic.account.topics.find(other => other.id == id)) {
      topic.id = id;
    }
    topic.name = textFromJSONLD(json.name, fileName);
    topic.lastModBy = textFromJSONLD(json.editor?.name, null);
    topic.created = sanitize.date(json.dateCreated, null);
    topic.createdBy = textFromJSONLD(json.creator?.name, null);
    topic.properties.clear();
    for (let property of Array.isArray(json.additionalProperty) ? json.additionalProperty : []) {
      let name = textFromJSONLD(property?.name, null);
      let value = typeof property?.value == "string" ? textFromJSONLD(property.value, null) : property?.value;
      if (name && ["string", "number", "boolean"].includes(typeof value)) {
        topic.properties.add({ name, value });
      }
    }
    topic.links.replaceAll(topicLinksFromJSONLD(topic, json.mentions));
  }

  /** @returns where the files of `topic` must be, after a rename or move, or when it got its first sub-topic or lost its last one */
  protected newPath(topic: Topic): string {
    let parent = topic.parent;
    let parentFolder = parent.parent ? folderOf(this.paths.get(parent) ?? this.newPath(parent)) + "/" : "";
    let basePath = parentFolder + fileName(topic.name);
    let path = basePath;
    // Also on file systems that ignore the case. `main` are the files of the parent.
    for (let i = 2; path.toLowerCase() == (parentFolder + mainFile).toLowerCase() ||
        parent.children.find(sibling => sibling != topic && this.paths.has(sibling) && folderOf(this.paths.get(sibling)).toLowerCase() == path.toLowerCase()); i++) {
      path = `${basePath} ${i}`;
    }
    return topic.children.isEmpty ? path : path + "/" + mainFile;
  }

  /** Renames or moves the files of the topic and the folder with its sub-topics to `newPath()`.
   * Also into the folder or out of it. */
  protected async move(topic: Topic): Promise<void> {
    let oldPath = this.paths.get(topic);
    if (!oldPath) {
      return; // no files yet, or the root topic
    }
    let newPath = this.newPath(topic);
    if (oldPath == newPath) {
      return;
    }
    let oldFolder = folderOf(oldPath);
    let newFolder = folderOf(newPath);
    if (oldFolder != newFolder) {
      await this.rename(oldFolder, newFolder);
      for (let [other, path] of this.paths) {
        if (path.startsWith(oldFolder + "/")) {
          this.paths.set(other, newFolder + path.substring(oldFolder.length));
        }
      }
    }
    let path = isInFolder(oldPath) ? newFolder + "/" + mainFile : oldPath;
    if (path != newPath) {
      for (let extension of [".md", ".jsonld"]) {
        await this.rename(path + extension, newPath + extension);
      }
    }
    if (isInFolder(oldPath) && !isInFolder(newPath)) {
      let folder = await this.directory(newFolder);
      await folder?.listContents();
      if (folder?.files.isEmpty && folder.subDirs.isEmpty) {
        await folder.deleteIt();
      }
    }
    this.paths.set(topic, newPath);
  }
}

/** The files of a topic with sub-topics, in its folder, without extension */
const mainFile = "main";

/** Whether the files of the topic are in its folder, i.e. `main` */
function isInFolder(path: string): boolean {
  return path.endsWith("/" + mainFile);
}

/** @param path of the files of a topic
 * @returns the folder of its sub-topics */
function folderOf(path: string): string {
  return isInFolder(path) ? path.slice(0, -mainFile.length - 1) : path;
}

/** @param path of a file or folder
 * @returns the path of the folder that it's in */
function folderPathOf(path: string): string {
  return path.substring(0, path.lastIndexOf("/") + 1);
}

function nameOf(path: string): string {
  return path.substring(path.lastIndexOf("/") + 1);
}

/** @returns Last modified, in ms. Without a time, the file may have changed now. */
function lastModOf(file: File): number {
  return sanitize.date(file.lastMod, null)?.getTime() ?? Date.now();
}

async function readText(file: File): Promise<string> {
  await file.download();
  return await file.contents?.text() ?? "";
}

/** Whether a file or folder name can be part of a path: not hidden, not `..`, no `/` */
function isSafeFileName(name: string): boolean {
  return typeof name == "string" && !!name && name.length <= 255 && !name.startsWith(".") &&
    !Array.from(name).some(char => char < " " || char == "\x7F" || char == "/" || char == "\\");
}

/** @returns the UUID in `@id`, or null */
function idFromJSONLD(json: any): string | null {
  let id = typeof json["@id"] == "string" && json["@id"].startsWith("urn:uuid:") ? json["@id"].substring("urn:uuid:".length) : null;
  return id?.length == 36 ? sanitize.alphanumdash(id, null) : null;
}

/** Whether `topic` is `other` or above it */
function isSameOrAbove(topic: Topic, other: Topic): boolean {
  for (let above = other; above; above = above.parent) {
    if (above == topic) {
      return true;
    }
  }
  return false;
}

/** Only with what `sanitize.filename()` keeps, because the Files classes refuse other names, e.g. `HarddriveDirectory.checkChildName()`.
 * Without dots at the start or end, which would hide the file or go to the parent folder. */
function fileName(topicName: string): string {
  // Most file systems allow 255 bytes: 60 characters of up to 4 bytes, plus ` 2` and the extension
  let name = Array.from(sanitize.filename(topicName, "")).slice(0, 60).join("").trim();
  while (name.startsWith(".") || name.endsWith(".")) {
    name = (name.startsWith(".") ? name.substring(1) : name.slice(0, -1)).trim();
  }
  return (name && sanitize.filename(name, null)) || sanitize.filename(gt`Topic`, "Topic");
}

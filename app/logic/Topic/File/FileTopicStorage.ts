import { Topic } from "../Topic";
import { Paragraph } from "../PageContent";
import { topicLinksFromJSONLD } from "../Link/TopicLinks";
import { textFromJSONLD } from "../Link/TopicLink";
import type { TopicAccount, TopicAccountStorage } from "../TopicAccount";
import { convertHTMLToMarkdown, convertMarkdownToHTML, sanitizeHTMLForEditor } from "../../util/convertHTML";
import { Lock } from "../../util/flow/Lock";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";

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
 * The folder of the account is the root topic, without files.
 * The files may come from other apps, or from other users through a file server, so all that we read from them is untrusted.
 * `sync()` compares the files with the database. The more recent one wins:
 * First by the time of the files, so that we read only the files that changed, then by `dateModified` in the .jsonld file.
 *
 * Subclasses store the files, e.g. on this computer @see `LocalFileTopicStorage`
 */
export abstract class FileTopicStorage implements TopicAccountStorage {
  /** Topic -> Path of its files, relative to the folder of the account, without extension, as they are now,
   * e.g. `Marketing` or `Marketing/main` */
  protected readonly paths = new Map<Topic, string>();
  /** Topic -> `position` in its .jsonld file, which is its index among its siblings */
  protected readonly positions = new Map<Topic, number>();
  /** A rename changes the paths of the sub-topics */
  protected readonly lock = new Lock();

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
    await this.syncFolder(account.topics.find(topic => !topic.parent), "", outdated);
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
   * @param entries The files and folders in `path`, if already listed */
  protected async syncFolder(parent: Topic, path: string, outdated: Set<Topic>, entries?: FileEntry[]): Promise<void> {
    let account = parent.account;
    entries = (entries ?? await this.listFolder(path)).filter(entry => isSafeFileName(entry.name));
    let fileTimes = fileTimesOf(entries);
    let folders = new Set(entries.filter(entry => entry.isDirectory).map(entry => entry.name));
    let names = new Set(folders);
    for (let file of fileTimes.keys()) {
      for (let extension of [".md", ".jsonld"]) {
        if (file.endsWith(extension)) {
          names.add(file.slice(0, -extension.length));
        }
      }
    }
    names.delete(mainFile); // The files of `parent`
    /** Folder path -> The files and folders in it, so that we list each folder once */
    let folderEntries = new Map<string, FileEntry[]>();
    let newTopics: { topic: Topic, position: number }[] = [];
    for (let name of names) {
      try {
        let filesPath = path + name;
        let mdTime = fileTimes.get(name + ".md") ?? 0;
        let jsonTime = fileTimes.get(name + ".jsonld") ?? 0;
        if (folders.has(name)) {
          folderEntries.set(filesPath, await this.listFolder(filesPath + "/"));
          let times = fileTimesOf(folderEntries.get(filesPath));
          if (times.has(mainFile + ".md") || times.has(mainFile + ".jsonld")) {
            filesPath += "/" + mainFile;
            mdTime = times.get(mainFile + ".md") ?? 0;
            jsonTime = times.get(mainFile + ".jsonld") ?? 0;
          }
        }
        let topic = parent.children.find(child => !this.paths.has(child) && fileName(child.name) == name);
        if (topic && Math.max(mdTime, jsonTime) <= topic.lastMod?.getTime()) {
          this.paths.set(topic, filesPath);
          this.positions.set(topic, parent.children.indexOf(topic));
          if (Math.min(mdTime, jsonTime) < topic.lastMod.getTime()) {
            outdated.add(topic);
          }
          continue;
        }

        let json = jsonTime ? sanitize.object(sanitize.json(await this.readFile(filesPath + ".jsonld"), {}), {}) as any : {};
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
        if (jsonTime || isNew) {
          this.fromJSONLD(topic, json, name);
        }
        topic.content.clear();
        if (mdTime) {
          let markdown = await this.readFile(filesPath + ".md");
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
      await this.syncFolder(child, folder + "/", outdated, folderEntries.get(folder));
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

  /** @param path relative to the folder of the account, like all paths here
   * @returns the files and folders, or none, if the folder doesn't exist yet */
  protected abstract listFolder(path: string): Promise<FileEntry[]>;
  protected abstract readFile(path: string): Promise<string>;
  /** Also creates the folders. The file gets `time` as its last modification. */
  protected abstract writeFile(path: string, content: string, time: Date): Promise<void>;
  /** A file or a folder. Nothing, if it doesn't exist. Also creates the folders of `to`. */
  protected abstract rename(from: string, to: string): Promise<void>;
  /** A file, or a folder with its contents. Nothing, if it doesn't exist. */
  protected abstract remove(path: string): Promise<void>;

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
      path = `${basePath} (${i})`;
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
    if (isInFolder(oldPath) && !isInFolder(newPath) && !(await this.listFolder(newFolder)).length) {
      await this.remove(newFolder);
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

/** @returns File name -> Last modified, in ms. Without a time, the file may have changed now. */
function fileTimesOf(entries: FileEntry[]): Map<string, number> {
  return new Map(entries.filter(entry => !entry.isDirectory).map(entry => [entry.name, sanitize.date(entry.lastMod, null)?.getTime() ?? Date.now()]));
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

type FileEntry = { name: string, isDirectory: boolean, lastMod: Date };

/** Without the characters that file systems or other apps don't allow.
 * Without dots at the start, which would hide the file or go to the parent folder. */
function fileName(topicName: string): string {
  // Most file systems allow 255 bytes: 60 characters of up to 4 bytes, plus ` (2)` and the extension
  let name = Array.from(sanitize.filename(topicName, "")).slice(0, 60).join("").trim();
  while (name.startsWith(".") || name.endsWith(".")) {
    name = name.startsWith(".") ? name.substring(1) : name.slice(0, -1);
  }
  return name || gt`Topic`;
}

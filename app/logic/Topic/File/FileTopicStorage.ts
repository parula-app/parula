import { Topic } from "../Topic";
import { Paragraph } from "../PageContent";
import { topicLinksFromJSONLD } from "../Link/TopicLinks";
import { textFromJSONLD } from "../Link/TopicLink";
import type { TopicAccount, TopicAccountStorage } from "../TopicAccount";
import { TopicPart, kAllTopicParts, topicPartOfLink, topicPartsFromJSON } from "../Share/TopicShare";
import { TopicImport } from "../Import/TopicImport";
import type { TopicLink } from "../Link/TopicLink";
import { Directory } from "../../Files/Directory";
import type { File } from "../../Files/File";
import { convertHTMLToMarkdown, convertMarkdownToHTML, sanitizeHTMLForEditor } from "../../util/convertHTML";
import { appGlobal } from "../../app";
import { Lock } from "../../util/flow/Lock";
import { Cancelled } from "../../util/flow/Abortable";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";
import { ArrayColl, type Collection } from "svelte-collections";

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
 * The folder is the root topic, without files. Or, with `branch`, the folder is that topic, with its files `main.md` and `main.jsonld`,
 * e.g. a topic that the user shares with other people, or one that another user shared.
 * The files may come from other apps, or from other users through a file server, so all that we read from them is untrusted.
 * `sync()` compares the files with the database. The more recent one wins:
 * First by the time of the files, so that we read only the files that changed, then by `dateModified` in the .jsonld file.
 */
export class FileTopicStorage implements TopicAccountStorage {
  /** With the files of all topics of the account, or of `branch` */
  readonly folder: Directory;
  /** The topic of the folder, which has only this topic and its sub-topics. null = the root topic of the account. */
  branch: Topic | null;
  /** What it writes and reads of the topics. Links and notes of other parts stay as they are in the app. */
  parts: TopicPart[];
  /** Never writes, renames, moves or deletes files or folders, only reads them, e.g. a folder that another user shared with us */
  readonly: boolean = false;
  /** The topics whose folder the user shares with other people: the `branch`, or a topic in `Topics/` of the Files account.
   * Each keeps its folder, also without sub-topics, and the folder gets the content of the links of the topic and its sub-topics,
   * in `.links/`. @see `PublishedBranch` */
  readonly published = new Set<Topic>();
  /** `.links/` path and `TopicLink.contentName()` of the link contents that we wrote or tried in this session */
  protected readonly linkContents = new Set<string>();
  /** Topic -> Path of its files, relative to the folder of the account, without extension, as they are now,
   * e.g. `Marketing` or `Marketing/main` */
  protected readonly paths = new Map<Topic, string>();
  /** Topic -> `position` in its .jsonld file, which is its index among its siblings */
  protected readonly positions = new Map<Topic, number>();
  /** A rename changes the paths of the sub-topics */
  protected readonly lock = new Lock();
  /** One sync at a time for the changes of the files @see `changed()` */
  protected readonly changeLock = new Lock();
  /** A change of the files waits for its sync */
  protected changeWaits = false;
  /** We change the files now, so their changes are ours */
  protected writing = false;
  /** Stop observing the folders and files @see `observe()` */
  protected unobserve: (() => void)[] = [];

  constructor(folder: Directory, branch: Topic | null = null, parts = kAllTopicParts) {
    this.folder = folder;
    this.branch = branch;
    this.parts = parts;
  }

  /** Whether the folder has the files of a topic, e.g. a folder that another user shared @see `readBranch()`
   * @param dir with its contents listed */
  static isTopicFolder(dir: Directory): boolean {
    return !!dir.files.find(file => file.name == kMainFile + ".jsonld");
  }

  /** Reads the topic of the folder and its sub-topics, as a new sub-topic of `parent`, and makes it the `branch`.
   * E.g. for a folder that another user shared, with `readonly`.
   * The topic and its sub-topics get the IDs in the files, unless we already have topics with them. Our other topics stay as they are.
   * `parts` become those that the files say they have.
   * @returns the topic of the folder */
  async readBranch(parent: Topic): Promise<Topic> {
    let account = parent.account;
    await this.folder.listContentsIfNeeded();
    let jsonld = this.folder.files.find(file => file.name == kMainFile + ".jsonld");
    let json = jsonld ? sanitize.object(sanitize.json(await readText(jsonld), {}), {}) as any : {};
    let id = idFromJSONLD(json);
    let topic = new Topic();
    if (id && !account.topics.find(other => other.id == id)) {
      topic.id = id;
    }
    topic.account = account;
    topic.name = textFromJSONLD(json.name, this.folder.name);
    topic.lastMod = null; // The files are newer
    topic.parent = parent;
    parent.children.add(topic);
    account.topics.add(topic);
    this.branch = topic;
    if (Array.isArray(json.sharedParts)) {
      this.parts = topicPartsFromJSON(json.sharedParts);
    }
    await this.sync(account);
    return topic;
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

  /** Reads the topics that changed in the files into the database, and then observes the files
   * @returns the topics whose files we need to write */
  protected async readChangedFiles(account: TopicAccount): Promise<Set<Topic>> {
    let outdated = new Set<Topic>();
    let lock = await this.lock.lock();
    try {
      // Where the files are now. A second run would else take the files of the known topics for copies.
      this.paths.clear();
      this.positions.clear();
      await this.folder.listContentsIfNeeded();
      if (this.branch) {
        let file = (extension: string) => this.folder.files.find(file => file.name == kMainFile + extension);
        await this.syncTopic(this.branch.parent, kMainFile, file(".md"), file(".jsonld"), outdated, []);
      }
      if (!this.branch || this.parts.includes(TopicPart.Subtopics)) {
        await this.syncFolder(this.branch ?? account.topics.find(topic => !topic.parent), "", outdated, this.folder);
      }
      for (let topic of account.topics) {
        // e.g. a sub-topic made in another app, or `Marketing.md` next to the folder `Marketing/`
        if (this.paths.has(topic) && topic != this.branch && isMainFilePath(this.paths.get(topic)) != this.hasFolder(topic)) {
          outdated.add(topic);
        }
      }
    } finally {
      this.observe(account);
      lock.release();
    }
    return outdated;
  }

  /** Reads the topics that changed in the files into the database, and writes the files of the topics
   * that changed in the app. Also when the user turns on these files, and again later, e.g. for the changes of other devices.
   * Then it observes the files, and reads their changes right away. @see `observe()`
   * @param onProgress While writing the files: `done` of `total` topics
   * @param abort Stops writing the files, with `Cancelled`
   * @throws after writing all others, if some topics could not be written */
  async sync(account: TopicAccount, onProgress?: (done: number, total: number) => void, abort?: AbortController): Promise<void> {
    let outdated = await this.readChangedFiles(account);
    // After we know the paths of all files, so that a new file doesn't replace another
    let failed: Topic[] = [];
    let error: Error | null = null;
    let done = 0;
    for (let topic of outdated) {
      if (abort?.signal.aborted) {
        throw new Cancelled("Cancelled");
      }
      try {
        await this.writeFiles(topic);
      } catch (ex) {
        failed.push(topic);
        error ??= ex;
      }
      onProgress?.(++done, outdated.size);
    }
    if (error) {
      throw new Error(gt`Could not save the topics ${failed.map(topic => topic.name).join(", ")} in ${this.folder.name}` + ": " + error.message, { cause: error });
    }
  }

  /** Follows the changes of the folder, its sub-folders and their files, e.g. by the push of the server, and reads them into the topics right away.
   * Other changes, e.g. by other apps, arrive when the Files account lists the folder again. */
  protected observe(account: TopicAccount) {
    for (let unobserve of this.unobserve) {
      unobserve();
    }
    this.unobserve = [];
    let changed = () => this.changed(account);
    let observer = { added: changed, removed: changed }; // `unobserve` keeps it, because `registerObserver()` holds it only weakly
    let observe = (dir: Directory) => {
      for (let items of [dir.files, dir.subDirs] as Collection<File | Directory>[]) {
        items.registerObserver(observer);
        this.unobserve.push(() => items.unregisterObserver(observer));
      }
      for (let file of dir.files) {
        this.unobserve.push(file.subscribe((file, property, oldValue) => property == "lastMod" && oldValue?.getTime() != file.lastMod?.getTime() && changed()));
      }
      for (let subDir of dir.subDirs.contents.filter(subDir => subDir.name != kLinksFolder)) { // The link contents are read when needed @see `linkContent()`
        observe(subDir);
      }
    };
    observe(this.folder);
  }

  /** The files changed: Reads the changes into the topics, after the sync that runs now.
   * It doesn't write the files of the topics that changed in the app. `saveTopic()` does that, and they may be in the middle of it. */
  protected changed(account: TopicAccount) {
    if (this.changeWaits || this.writing || !account.contentStorage.contains(this) || !appGlobal.topicAccounts.contains(account)) {
      return; // Its sync didn't start yet, so it sees this change. Or our own change. Or no longer in use.
    }
    this.changeWaits = true;
    this.syncChanges(account)
      .catch(account.errorCallback);
  }

  protected async syncChanges(account: TopicAccount): Promise<void> {
    let lock = await this.changeLock.lock();
    try {
      this.changeWaits = false; // A change from now on needs another sync
      await this.readChangedFiles(account);
    } finally {
      lock.release();
    }
  }

  /** Reads the sub-topics of `parent` that changed in the files in its folder, and then their sub-topics.
   * A `.md` file, `.jsonld` file or folder alone is a topic as well, e.g. when made by another app.
   * @param outdated Adds the topics whose files we need to write
   * @param dir The folder at `path`, already listed. null, if it doesn't exist. */
  protected async syncFolder(parent: Topic, path: string, outdated: Set<Topic>, dir: Directory | null): Promise<void> {
    let account = parent.account;
    let files = new Map((dir?.files.contents ?? []).filter(file => isSafeFilename(file.name)).map(file => [file.name, file]));
    let folders = new Map((dir?.subDirs.contents ?? []).filter(folder => isSafeFilename(folder.name)).map(folder => [folder.name, folder]));
    // The folders, and the `.md` and `.jsonld` files without extension
    let topicNames = new Set(folders.keys());
    for (let file of files.keys()) {
      for (let extension of [".md", ".jsonld"]) {
        if (file.endsWith(extension)) {
          topicNames.add(file.slice(0, -extension.length));
        }
      }
    }
    topicNames.delete(kMainFile); // The files of `parent`
    let newTopics: Topic[] = [];
    /** With files next to the folder of another topic with `main.md` */
    let nextToFolder: Topic[] = [];
    for (let name of topicNames) {
      try {
        let folder = folders.get(name);
        await folder?.listContentsIfNeeded();
        let mainMD = folder?.files.find(file => file.name == kMainFile + ".md");
        let mainJSONLD = folder?.files.find(file => file.name == kMainFile + ".jsonld");
        let md = files.get(name + ".md");
        let jsonld = files.get(name + ".jsonld");
        if (!mainMD && !mainJSONLD) {
          // Also `Marketing.md` next to the folder `Marketing/`, e.g. of an older version. `sync()` moves it into the folder.
          await this.syncTopic(parent, path + name, md, jsonld, outdated, newTopics);
          continue;
        }
        await this.syncTopic(parent, path + name + "/" + kMainFile, mainMD, mainJSONLD, outdated, newTopics);
        if (md || jsonld) {
          nextToFolder.push(await this.syncTopic(parent, path + name, md, jsonld, outdated, newTopics));
        }
      } catch (ex) {
        account.errorCallback(ex);
      }
    }
    // After the topics that we already have, in the order of the files
    newTopics.sort((a, b) => this.positions.get(a) - this.positions.get(b));
    for (let topic of newTopics) {
      parent.children.add(topic);
      account.topics.add(topic);
      await account.storage.saveTopic(topic);
    }
    // Another topic, e.g. a copy. It gets its own name now, so that it doesn't take the folder.
    for (let topic of nextToFolder) {
      await this.move(topic);
      outdated.add(topic);
    }
    for (let child of parent.children.contents) {
      if (!this.paths.has(child)) {
        outdated.add(child);
      }
      let folder = subTopicsFolderPath(this.paths.get(child) ?? this.newPath(child));
      await this.syncFolder(child, folder + "/", outdated, folders.get(folder.substring(path.length)) ?? null);
    }
  }

  /** Reads the topic from its files, if they changed or are new. Else, only notes where they are.
   * @param filesPath without extension, e.g. `Marketing` or `Marketing/main`
   * @param outdated Adds the topic, if we need to write its files
   * @param newTopics Adds the topic, if it's new
   * @returns the topic of the files */
  protected async syncTopic(parent: Topic, filesPath: string, md: File | undefined, jsonld: File | undefined, outdated: Set<Topic>, newTopics: Topic[]): Promise<Topic> {
    let account = parent.account;
    let isBranch = filesPath == kMainFile;
    let name = isBranch ? this.folder.name : lastPathPart(subTopicsFolderPath(filesPath));
    let hasNotes = this.parts.includes(TopicPart.Notes);
    let mdTime = md && hasNotes ? lastModOf(md) : 0;
    let jsonTime = jsonld ? lastModOf(jsonld) : 0;
    let topic = isBranch ? this.branch : parent.children.find(child => !this.paths.has(child) && this.isInBranch(child) && filenameForTopic(child.name) == name);
    if (topic && Math.max(mdTime, jsonTime) <= topic.lastMod?.getTime()) {
      this.paths.set(topic, filesPath);
      this.positions.set(topic, parent.children.indexOf(topic));
      if (Math.min(hasNotes ? mdTime : jsonTime, jsonTime) < topic.lastMod.getTime() && !this.hasSameFiles(topic, md, jsonld)) {
        outdated.add(topic);
      }
      return topic;
    }

    let json = jsonld ? sanitize.object(sanitize.json(await readText(jsonld), {}), {}) as any : {};
    let id = idFromJSONLD(json);
    let byID = id ? account.topics.find(other => other.id == id) : null;
    // The folder of the branch is always its topic. In a branch, the files never take our topics from elsewhere.
    if (id && !this.branch) {
      topic = byID;
    } else if (byID && !isBranch && isSameOrAbove(this.branch, byID)) {
      topic = byID;
    }
    // A copy of the files, or the ID of the parent, which would make a loop: a new topic
    if (topic && (this.paths.has(topic) || isSameOrAbove(topic, parent) || !this.isInBranch(topic))) {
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
      return topic;
    }

    // Changed in the files, or new
    let isNew = !topic;
    topic ??= new Topic();
    topic.account = account;
    if (jsonld || isNew) {
      this.fromJSONLD(topic, json, name);
    }
    if (hasNotes) {
      topic.content.clear();
    }
    if (md && hasNotes) {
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
      newTopics.push(topic);
    }
    return topic;
  }

  protected async writeFiles(topic: Topic): Promise<void> {
    if (this.paths.has(topic) && !this.isInBranch(topic)) {
      await this.deleteFiles(topic); // It moved out of the branch
    }
    if (!topic.parent || this.readonly || !this.isInBranch(topic)) {
      return; // The root topic is the folder, or the topic is not in this storage
    }
    let lock = await this.lock.lock();
    this.writing = true;
    try {
      let oldPath = this.paths.get(topic);
      await this.move(topic);
      let path = this.newPath(topic);
      this.paths.set(topic, path);
      this.positions.set(topic, topic.parent.children.indexOf(topic));
      // The files get the time of the topic, so that `sync()` sees that they are the same
      let time = topic.lastMod ?? new Date();
      if (this.parts.includes(TopicPart.Notes)) {
        await this.writeFile(path + ".md", this.toMarkdown(topic), time);
      }
      await this.writeFile(path + ".jsonld", this.toJSONLDText(topic), time);
      // The parent may have got its first sub-topic, and after a move, the old parent may have lost its last one
      await this.move(topic.parent);
      if (oldPath) {
        let oldFolder = subTopicsFolderPath(oldPath);
        let oldParentFolder = oldFolder.substring(0, oldFolder.lastIndexOf("/"));
        let oldParent = [...this.paths.keys()].find(other => subTopicsFolderPath(this.paths.get(other)) == oldParentFolder);
        if (oldParent) {
          await this.move(oldParent);
        }
      }
    } finally {
      this.writing = false;
      lock.release();
    }
    // Not while others wait for the lock, because it may download emails etc.
    await this.writeLinkContents(topic);
  }

  protected async deleteFiles(topic: Topic): Promise<void> {
    if (this.readonly) {
      return;
    }
    let lock = await this.lock.lock();
    this.writing = true;
    try {
      let path = this.paths.get(topic);
      if (!path) {
        return; // no files
      }
      let folder = subTopicsFolderPath(path);
      // A folder next to the files of a topic without sub-topics isn't its folder, e.g. of a topic with the same name.
      // The folder of the branch stays.
      let hasFolder = (isMainFilePath(path) || this.hasFolder(topic)) && topic != this.branch;
      await this.remove(path + ".md");
      await this.remove(path + ".jsonld");
      if (hasFolder) {
        await this.remove(folder);
      }
      for (let [other, otherPath] of this.paths) {
        if (other == topic || hasFolder && otherPath.startsWith(folder + "/")) {
          this.paths.delete(other);
          this.positions.delete(other);
        }
      }
      // The parent may have lost its last sub-topic
      await this.move(topic.parent);
    } finally {
      this.writing = false;
      lock.release();
    }
    // The siblings after it moved up
    for (let sibling of topic.parent.children.contents) {
      if (this.positions.has(sibling) && this.positions.get(sibling) != topic.parent.children.indexOf(sibling)) {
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
    let dir = await this.directory(parentFolderPath(path), true);
    let name = lastPathPart(path);
    await (await this.item(dir, name))?.deleteIt(); // `addFile()` never overwrites
    let file = dir.newFile(name);
    file.contents = new Blob([content]);
    file.lastMod = time;
    await dir.addFile(file);
  }

  /** Renames or moves a file or folder. Nothing, if it doesn't exist. Also creates the folders of `to`. */
  protected async rename(from: string, to: string): Promise<void> {
    let source = await this.directory(parentFolderPath(from));
    let item = await this.item(source, lastPathPart(from));
    if (!item) {
      return;
    }
    let target = await this.directory(parentFolderPath(to), true);
    if (item instanceof Directory) {
      if (target == source) {
        await item.rename(lastPathPart(to));
      } else {
        await this.moveFolder(item, target, lastPathPart(to));
      }
      return;
    }
    if (target != source) {
      // Moving keeps the name, which may be taken in the target, e.g. by `main.md` of the parent, when a topic moves out of its folder.
      // Then the new name first, unless it's taken in the source, e.g. by `main.md` of the parent,
      // when a topic moves into its folder, with a sub-topic of the same name. Never overwrites a file.
      if (await this.item(target, item.name)) {
        await item.rename(await this.item(source, lastPathPart(to)) ? crypto.randomUUID() + ".tmp" : lastPathPart(to));
      }
      await target.moveFileHere(item);
      item = await this.item(target, item.name); // The listing of the target has its own object
    }
    await item.rename(lastPathPart(to));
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
    let item = await this.item(await this.directory(parentFolderPath(path)), lastPathPart(path));
    await item?.deleteIt();
  }

  protected toMarkdown(topic: Topic): string {
    let html = topic.content.contents
      .map(content => content instanceof Paragraph ? content.rawHTMLDangerous : "")
      .join("");
    let markdown = convertHTMLToMarkdown(html);
    return markdown ? markdown + "\n" : "";
  }

  /** Whether the listing has the files as we would write them, by size and time in seconds (as on WebDAV), e.g. uploaded before */
  protected hasSameFiles(topic: Topic, md: File | undefined, jsonld: File | undefined): boolean {
    let seconds = (time: number) => Math.floor(time / 1000);
    let isSame = (file: File | undefined, content: string) => !!file && file.size == new Blob([content]).size &&
      seconds(lastModOf(file)) == seconds(topic.lastMod.getTime());
    return (!this.parts.includes(TopicPart.Notes) || isSame(md, this.toMarkdown(topic))) && isSame(jsonld, this.toJSONLDText(topic));
  }

  protected toJSONLDText(topic: Topic): string {
    return JSON.stringify(this.toJSONLD(topic), null, 2) + "\n";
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
      mentions: topic.links.contents.filter(link => this.hasPart(link)).map(link => link.toJSONLD()),
      sharedParts: topic == this.branch ? this.parts : undefined,
    };
  }

  /** @param filename for a topic without a name, e.g. a `.md` file made by another app */
  protected fromJSONLD(topic: Topic, json: any, filename: string) {
    let id = idFromJSONLD(json);
    if (id && topic != this.branch && !topic.account.topics.find(other => other.id == id)) {
      topic.id = id;
    }
    topic.name = textFromJSONLD(json.name, filename);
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
    topic.links.replaceAll([
      ...topic.links.contents.filter(link => !this.hasPart(link)),
      ...topicLinksFromJSONLD(topic, json.mentions).filter(link => this.hasPart(link)),
    ]);
  }

  /** Writes the content of the links of the topic that are not yet in `.links/` of its published folder, e.g. an email as `.eml` file,
   * so that the people with whom the user shares the topic can read them. @see `published` */
  async writeLinkContents(topic: Topic): Promise<void> {
    let published = [...this.published].find(other => isSameOrAbove(other, topic));
    if (!published || this.readonly) {
      return;
    }
    let linksPath = subTopicsFolderPath(this.paths.get(published) ?? this.newPath(published)) + "/" + kLinksFolder;
    let dir: Directory | null = null;
    for (let link of topic.links.contents.filter(link => this.hasPart(link))) {
      try {
        let name = await link.contentName();
        if (this.linkContents.has(linksPath + "/" + name)) {
          continue;
        }
        this.linkContents.add(linksPath + "/" + name);
        if (!dir) {
          dir = await this.directory(linksPath, true);
          await dir.listContents();
        }
        if (!findLinkContent(dir, name)) {
          await link.saveContent(dir, name);
        }
      } catch (ex) {
        topic.account.errorCallback(ex);
      }
    }
  }

  /** The content of the link in `.links/` of the folder, e.g. an email as `.eml` file, in a topic that another user shared.
   * Untrusted: Open files only with `File.openOSApp()`, and parse them with the parsers for their format.
   * @returns null, if it's not there */
  async linkContent(link: TopicLink): Promise<File | Directory | null> {
    let dir = await this.item(this.folder, kLinksFolder);
    if (!(dir instanceof Directory)) {
      return null;
    }
    let name = await link.contentName();
    if (!findLinkContent(dir, name)) {
      await dir.listContents();
    }
    return findLinkContent(dir, name);
  }

  /** The folder of the topic, from the listings that we have. null, if it has no folder, or is not in this storage. */
  topicFolder(topic: Topic): Directory | null {
    let path = this.paths.get(topic);
    if (!path || !isMainFilePath(path)) {
      return null;
    }
    let dir = this.folder;
    for (let name of subTopicsFolderPath(path).split("/").filter(name => name)) {
      dir = dir?.subDirs.find(subDir => subDir.name == name);
    }
    return dir ?? null;
  }

  /** Whether the topic has its own folder, with `main.md` and `main.jsonld`: if it has sub-topics, or is `published` */
  protected hasFolder(topic: Topic): boolean {
    return !topic.children.isEmpty || this.published.has(topic);
  }

  /** Whether the link is in one of the `parts` that this storage has */
  protected hasPart(link: TopicLink): boolean {
    return this.parts.includes(topicPartOfLink(link));
  }

  /** Whether the files of the topic are in this storage: all but the root topic and those that other users shared with us,
   * or with `branch`, it and its sub-topics, if they are in the `parts` */
  protected isInBranch(topic: Topic): boolean {
    return !this.branch ? !TopicImport.of(topic) : topic == this.branch || isSameOrAbove(this.branch, topic) && this.parts.includes(TopicPart.Subtopics);
  }

  /** @returns where the files of `topic` must be, after a rename or move, or when it got its first sub-topic or lost its last one */
  protected newPath(topic: Topic): string {
    if (topic == this.branch) {
      return kMainFile;
    }
    let parent = topic.parent;
    let parentFolder = parent.parent && parent != this.branch ? subTopicsFolderPath(this.paths.get(parent) ?? this.newPath(parent)) + "/" : "";
    let basePath = parentFolder + filenameForTopic(topic.name);
    let path = basePath;
    // Also on file systems that ignore the case. `main` are the files of the parent.
    for (let i = 2; path.toLowerCase() == (parentFolder + kMainFile).toLowerCase() ||
        parent.children.find(sibling => sibling != topic && this.paths.has(sibling) && subTopicsFolderPath(this.paths.get(sibling)).toLowerCase() == path.toLowerCase()); i++) {
      path = `${basePath} ${i}`;
    }
    return this.hasFolder(topic) ? path + "/" + kMainFile : path;
  }

  /** Renames or moves the files of the topic and the folder with its sub-topics to `newPath()`.
   * Also into the folder or out of it. */
  protected async move(topic: Topic): Promise<void> {
    let oldPath = this.paths.get(topic);
    if (!oldPath || this.readonly) {
      return; // no files yet, or the root topic
    }
    let newPath = this.newPath(topic);
    if (oldPath == newPath) {
      return;
    }
    let oldFolder = subTopicsFolderPath(oldPath);
    let newFolder = subTopicsFolderPath(newPath);
    // A folder next to the files of a topic without sub-topics isn't its folder, e.g. of a topic with the same name
    if (oldFolder != newFolder && (isMainFilePath(oldPath) || this.hasFolder(topic))) {
      await this.rename(oldFolder, newFolder);
      for (let [other, path] of this.paths) {
        if (path.startsWith(oldFolder + "/")) {
          this.paths.set(other, newFolder + path.substring(oldFolder.length));
        }
      }
    }
    let path = isMainFilePath(oldPath) ? newFolder + "/" + kMainFile : oldPath;
    if (path != newPath) {
      for (let extension of [".md", ".jsonld"]) {
        await this.rename(path + extension, newPath + extension);
      }
    }
    if (isMainFilePath(oldPath) && !isMainFilePath(newPath)) {
      let folder = await this.directory(newFolder);
      await folder?.listContents();
      if (folder?.files.isEmpty && folder.subDirs.isEmpty) {
        await folder.deleteIt();
      }
    }
    this.paths.set(topic, newPath);
  }
}

/** The files of a topic with sub-topics, and of the `branch`, in its folder, without extension */
export const kMainFile = "main";

/** The hidden folder with the content of the links, in the folder of a shared topic @see `writeLinkContents()` */
const kLinksFolder = ".links";

/** @returns the file `<name>.<extension>` or the folder `<name>` in the listing of `dir`, or null */
function findLinkContent(dir: Directory, name: string): File | Directory | null {
  return dir.files.find(file => file.name.startsWith(name + ".")) ?? dir.subDirs.find(subDir => subDir.name == name) ?? null;
}

/** @param filesPath of a topic, without extension
 * @returns whether they are `main.md` and `main.jsonld` in its folder, i.e. the topic has sub-topics, or is the `branch` */
function isMainFilePath(filesPath: string): boolean {
  return filesPath == kMainFile || filesPath.endsWith("/" + kMainFile);
}

/** @param filesPath of a topic, without extension
 * @returns the path of the folder with its sub-topics, e.g. `Marketing` for `Marketing/main` and for `Marketing` */
function subTopicsFolderPath(filesPath: string): string {
  return isMainFilePath(filesPath) ? filesPath.slice(0, -kMainFile.length - 1) : filesPath;
}

/** @returns the path of the folder that the file or folder at `path` is in, with `/` at the end, e.g. `Marketing/` for `Marketing/Plan.md` */
function parentFolderPath(path: string): string {
  return path.substring(0, path.lastIndexOf("/") + 1);
}

/** @returns the name of the file or folder at `path`, e.g. `Plan.md` for `Marketing/Plan.md` */
function lastPathPart(path: string): string {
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
function isSafeFilename(name: string): boolean {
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
export function filenameForTopic(topicName: string): string {
  // Most file systems allow 255 bytes: 60 characters of up to 4 bytes, plus ` 2` and the extension
  let name = Array.from(sanitize.filename(topicName, "")).slice(0, 60).join("").trim();
  while (name.startsWith(".") || name.endsWith(".")) {
    name = (name.startsWith(".") ? name.substring(1) : name.slice(0, -1)).trim();
  }
  return sanitize.filename(name, null) || sanitize.filename(gt`Topic`, "Topic");
}

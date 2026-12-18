import { TopicAccount } from './TopicAccount';
import { SQLTopicStorage } from './SQL/SQLTopicStorage';
import { FileTopicStorage } from './File/FileTopicStorage';
import type { Directory } from '../Files/Directory';
import type { FileSharingAccount } from '../Files/FileSharingAccount';
import { myHarddrive } from '../Files/Harddrive/HarddriveAccount';
import { getFilesDir } from '../util/backend-wrapper';
import { DummyTopicStorage } from './SQL/DummyTopicStorage';
import { sharedTopics } from './Import/SharedTopics';
import { appGlobal } from '../app';
import { NotReached, assert } from '../util/util';
import { Cancelled } from '../util/flow/Abortable';
import { gt } from '../../l10n/l10n';
import type { Collection } from 'svelte-collections';
import { Topic } from './Topic';

export function newTopicAccountForProtocol(protocol: string): TopicAccount {
  let Topic = _newTopicAccountForProtocol(protocol);
  // #if [!WEBMAIL]
  Topic.storage = new SQLTopicStorage();
  // #else
  Topic.storage = new DummyTopicStorage();
  // #endif
  return Topic;
}

function _newTopicAccountForProtocol(protocol: string): TopicAccount {
  if (protocol == "topic-local") {
    return new TopicAccount();
  }
  throw new NotReached(`Unknown topic account type ${protocol}`);
}

// #if [!WEBMAIL]
export async function readTopicAccounts(): Promise<Collection<TopicAccount>> {
  let topicAccounts = await SQLTopicStorage.readTopicAccounts();
  if (topicAccounts.isEmpty) {
    topicAccounts.add(await createLocalTopicAccount());
  }
  // First, because our own files skip the topics that others shared with us
  sharedTopics.findTopics(topicAccounts);
  for (let account of topicAccounts) {
    try {
      await setLocalStorage(account);
    } catch (ex) {
      account.errorCallback(ex);
    }
    // The server may be slow or not reachable, so the start doesn't wait for it
    setContentStorage(account)
      .catch(account.errorCallback);
  }
  return topicAccounts;
}
// #endif

/** Adds or removes the files on this computer and on the Files account, as `account.saveAsLocalFiles`
 * and `account.filesAccountID` say, and syncs them with the database. Also the folders of the topics that the user shares.
 * Another Files account gets all topics, so this copies those that it doesn't have yet. The old one keeps its files.
 * @param onProgress While writing the topics on the Files account: `done` of `total` topics
 * @param abort Stops copying the topics to another Files account, with `Cancelled`. The old one stays in use then.
 * @throws if the Files account can't be reached, or if some topics could not be written there */
export async function setContentStorage(account: TopicAccount, onProgress?: (done: number, total: number) => void, abort?: AbortController) {
  await setLocalStorage(account);
  await setServerStorage(account, onProgress, abort);
  await setPublishedStorage(account);
}

/** Keeps the folders of the topics that the user shares in sync with them, after the start.
 * Forgets those whose topic was deleted. */
async function setPublishedStorage(account: TopicAccount) {
  for (let published of account.publishedBranches.contents.filter(published => !published.folder)) {
    if (!account.topics.find(topic => topic.id == published.topicID)) {
      account.publishedBranches.remove(published);
      await account.save();
      continue;
    }
    try {
      await published.start();
    } catch (ex) {
      account.errorCallback(ex);
    }
  }
}

/** Adds or removes the files on this computer, as `account.saveAsLocalFiles` says, and syncs them with the database */
async function setLocalStorage(account: TopicAccount) {
  let local = account.contentStorage.find(storage => storage.folder.account == myHarddrive && !storage.branch);
  if (account.saveAsLocalFiles && !local) {
    local = new FileTopicStorage(await localTopicsFolder(account));
    account.contentStorage.add(local);
    await local.sync(account);
  } else if (!account.saveAsLocalFiles && local) {
    account.contentStorage.remove(local);
  }
}

/** Adds, removes or replaces the files on the Files account, as `account.filesAccountID` says, and syncs them with the database.
 * While copying the topics to another Files account, the old one stays in use, so that a cancel loses nothing. */
async function setServerStorage(account: TopicAccount, onProgress?: (done: number, total: number) => void, abort?: AbortController) {
  let filesAccount = account.filesAccount;
  let old = account.contentStorage.find(storage => storage.folder.account != myHarddrive && !storage.branch);
  if (old?.folder.account == filesAccount) {
    return;
  }
  if (!filesAccount) {
    account.contentStorage.remove(old);
    return;
  }
  let server: FileTopicStorage | null = null;
  try {
    server = new FileTopicStorage(await serverTopicsFolder(filesAccount));
    account.contentStorage.add(server);
    await server.sync(account, onProgress, abort);
  } catch (ex) {
    // After an error, the new one stays, and the next sync writes what's missing
    account.contentStorage.remove(ex instanceof Cancelled ? server : old);
    throw ex;
  }
  account.contentStorage.remove(old);
  // The topics that the server had newer, e.g. from another device
  for (let other of account.contentStorage.contents) {
    if (other != server) {
      await other.sync(account);
    }
  }
}

/** Reads the changes in the files of all storages, e.g. by other devices, other apps, or other people, and writes ours */
export async function syncContentStorage(account: TopicAccount) {
  for (let storage of account.contentStorage.contents) {
    await storage.sync(account);
  }
}

/** The Files accounts that can store the topics, i.e. all except this computer, which `saveAsLocalFiles` is for */
export function topicFilesAccounts(): Collection<FileSharingAccount> {
  return appGlobal.fileSharingAccounts.filter(account => account != myHarddrive);
}

/** `Topics/` at the top of the Files account. Creates it, if needed.
 * The same on all devices, so that they find the topics of each other. */
async function serverTopicsFolder(filesAccount: FileSharingAccount): Promise<Directory> {
  assert(filesAccount != myHarddrive, "This computer is `saveAsLocalFiles`");
  let top = await filesAccount.topFolder();
  return top.subDirs.find(dir => dir.name == kServerTopicsFolder) ?? await top.createSubDirectory(kServerTopicsFolder);
}

/** The folder with the topics at the top of the Files account @see `serverTopicsFolder()` */
export const kServerTopicsFolder = "Topics";

/** `topics/<account ID>/` in the files folder of the app, e.g. `~/.parula/`, in My computer */
async function localTopicsFolder(account: TopicAccount): Promise<Directory> {
  let path = `${await getFilesDir()}/topics/${account.id}/`;
  return await myHarddrive.getFileOrDirectory(path, true) as Directory;
}

export async function createLocalTopicAccount(): Promise<TopicAccount> {
  console.log("Creating local topic storage");
  let personal = newTopicAccountForProtocol("topic-local");
  personal.name = gt`Personal topics`;
  await personal.save();
  let root = createRootTopic(appGlobal.me.name);
  root.account = personal;
  personal.topics.add(root);
  await root.save();
  return personal;
}

export let rootTopic: Topic;

export function createRootTopic(name: string): Topic {
  if (rootTopic) {
    return rootTopic;
  }
  rootTopic = new Topic();
  rootTopic.id = "root";
  rootTopic.name = name?.split(" ")[0] ?? "You";
  rootTopic.parent = null;
  return rootTopic;
}

export function setRootTopic(topic: Topic) {
  assert(!topic.parent, "Need root topic");
  rootTopic ??= topic;
}

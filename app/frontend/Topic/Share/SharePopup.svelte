<!-- The keys typed in the fields must not reach the shortcuts of the app -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<vbox class="share-popup" on:keydown|stopPropagation>
  <hbox class="header">
    <hbox class="icon"><ShareIcon size="20px" /></hbox>
    <hbox flex class="title">{$t`Share ${topic.name}`}</hbox>
    <Button plain iconOnly
      label={$t`Close`}
      icon={CloseIcon}
      onClick={onClose}
      />
  </hbox>
  {#if $filesAccounts.isEmpty}
    <vbox class="empty">
      <CloudIcon size="36px" strokeWidth={1.5} />
      <hbox>
        {appGlobal.fileSharingAccounts.some(account => account != myHarddrive)
          ? $t`None of your Files accounts can share with other people. Sharing needs an account on Nextcloud or openCloud. The people you share with need an account on the same server.`
          : $t`To share a topic, you need a Files account on a server, for example Nextcloud or openCloud. The people you share with need an account on the same server.`}
      </hbox>
      <Button label={$t`Add Files account…`} icon={PlusIcon} onClick={onAddFilesAccount} />
    </vbox>
  {:else if loading}
    <hbox class="loading">
      <Spinner size="16px" />
      {$t`Checking ${filesAccount.name}…`}
    </hbox>
  {:else}
    <vbox class="body" class:sharing>
      {#if message}
        <StatusMessage status="success" {message}>
          <CheckIcon slot="icon" />
        </StatusMessage>
      {/if}

      <hbox class="section-label font-small">
        <hbox class="line short" />
        <span>{$t`Where`}</span>
        {#if !whereOpen}
          <hbox class="line between" />
          <span class="where-account">{filesAccount.name}</span>
        {/if}
        <Button plain iconOnly
          label={whereOpen ? $t`Hide` : $t`Change`}
          icon={whereOpen ? CollapseIcon : ExpandIcon}
          disabled={sharing}
          onClick={() => whereOpen = !whereOpen}
          />
        <hbox class="line" />
      </hbox>
      {#if whereOpen}
        {#if storedOn?.disableShare && !published}
          <StatusMessage status="info" message={$t`Your topics are stored on ${storedOn.name}, which cannot share with other people. ${topic.name} goes to the server that you choose here, and stays in sync.`}>
            <InfoIcon slot="icon" />
          </StatusMessage>
        {/if}
        <grid class="where">
          <label for="server">{$t`Server`}</label>
          {#if published}
            <hbox name="server">{filesAccount.name}</hbox>
          {:else}
            <hbox class="server" name="server">
              <AccountDropDown
                bind:selectedAccount={filesAccount}
                accounts={filesAccounts}
                filterByWorkspace={false}
                icon={CloudIcon}
                disabled={sharing}
                on:select={() => directory = null}
                />
            </hbox>
          {/if}
          <label for="folder">{$t`Folder`}</label>
          <hbox class="folder" name="folder">
            <FolderIcon size="15px" />
            <hbox class="path">{path}</hbox>
            {#if !published}
              <Button plain
                label={$t`Change…`}
                disabled={sharing}
                onClick={() => folderOpen = !folderOpen}
                />
            {/if}
          </hbox>
        </grid>
        {#if folderOpen}
          <FolderPicker {filesAccount} bind:folder={directory} />
        {/if}
        {#if !published}
          <hbox class="hint font-small">{$t`From now on, ${topic.name} is stored in this folder and stays in sync with it.`}</hbox>
        {/if}
      {/if}

      {#if shares.length}
        <hbox class="section-label font-small"><hbox class="line short" /><span>{$t`Shared with`}</span><hbox class="line" /></hbox>
        {#each shares as share (share.id)}
          <hbox class="share">
            <ShareeAvatar sharee={share.sharee} size="32px" />
            <vbox flex class="who">
              <hbox class="name">{share.sharee.name}</hbox>
              <hbox class="detail font-small">{share.sharee.detail || (share.sharee.isGroup ? $t`Group` : "")}</hbox>
            </vbox>
            {#if published.topic == topic}
              <select value={share.canEdit} on:change={event => catchErrors(() => onAccess(share, event.currentTarget.value == "true"))}>
                <option value={true}>{$t`Can edit`}</option>
                <option value={false}>{$t`Can view`}</option>
              </select>
              <RoundButton
                label={$t`Stop sharing with ${share.sharee.name}`}
                icon={TrashIcon}
                iconSize="16px"
                border={false}
                classes="plain"
                onClick={() => onRemove(share)}
                />
            {:else}
              <hbox class="through font-small">
                {$t`Through`}
                <Button plain
                  label={published.topic.name}
                  onClick={() => openTopic(published.topic)}
                  />
              </hbox>
            {/if}
          </hbox>
        {/each}
      {/if}

      <hbox class="section-label font-small"><hbox class="line short" /><span>{shares.length ? $t`Add people` : $t`Share with`}</span><hbox class="line" /></hbox>
      <hbox class="add">
        <ShareeAutocomplete {filesAccount} {sharees} {failed}
          skip={shares.map(share => share.sharee)}
          disabled={sharing}
          placeholder={shares.length
            ? $t`Add more people or groups`
            : $t`Name or group on ${filesAccount.name}`} />
        <select bind:value={canEdit} disabled={sharing}>
          <option value={true}>{$t`Can edit`}</option>
          <option value={false}>{$t`Can view`}</option>
        </select>
      </hbox>

      {#if published?.topic == topic}
        <hbox class="section-label font-small"><hbox class="line short" /><span>{$t`What is shared`}</span><hbox class="line" /></hbox>
        <vbox class="parts">
          {#each partRows.filter(row => published.parts.includes(row.part)) as row (row.part)}
            <hbox class="part">
              <AppIcon icon={row.icon} size="14px" />
              {row.label}
              <span class="count font-small">{row.count ?? ""}</span>
            </hbox>
          {/each}
        </vbox>
        <hbox class="hint font-small">{$t`Copies of the emails, files, contacts, events and chat messages are in the shared folder.`}</hbox>
      {:else}
        <hbox class="section-label font-small"><hbox class="line short" /><span>{$t`What to share`}</span><hbox class="line" /></hbox>
        <vbox class="parts">
          {#each partRows as row (row.part)}
            <hbox class="part">
              <Checkbox
                checked={parts.includes(row.part)}
                label={row.label}
                allowIndetermined={false}
                disabled={sharing}
                on:change={event => onPart(row.part, event.detail)}>
                <AppIcon slot="icon" icon={row.icon} size="14px" />
              </Checkbox>
              <span class="count font-small">{row.count ?? ""}</span>
            </hbox>
          {/each}
        </vbox>
        <hbox class="hint font-small">{$t`The shared folder gets a copy of every item, so that the people you share with can open them, also without access to your mail and chat accounts.`}</hbox>
      {/if}
    </vbox>
    {#if progress}
      <hbox class="progress">
        <ProgressBar value={progress.done} max={progress.total}
          label={progress.total
            ? $t`Copying ${topic.name} to ${filesAccount.name}… ${progress.done} of ${progress.total} items`
            : $t`Copying ${topic.name} to ${filesAccount.name}…`} />
      </hbox>
    {/if}
    {#if error}
      <StatusMessage status="error" message={error}>
        <ErrorIcon slot="icon" />
      </StatusMessage>
    {/if}
    <hbox class="footer">
      {#if published?.topic != topic}
        <Button label={$t`Cancel`} disabled={sharing} onClick={onClose} />
      {/if}
      <Button classes="filled"
        label={sharing ? $t`Sharing…` : $t`Share`}
        icon={ShareIcon}
        disabled={!$sharees.hasItems || !parts.length}
        onClick={onShare}
        errorCallback={onShareError}
        />
    </hbox>
  {/if}
</vbox>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import type { FileSharingAccount } from "../../../logic/Files/FileSharingAccount";
  import type { Directory } from "../../../logic/Files/Directory";
  import type { Share, Sharee } from "../../../logic/Files/Share";
  import { TopicPart, kAllTopicParts, topicPartOfLink, shareableFilesAccounts, topicFolderOnServer, shareTopic, publishedBranch } from "../../../logic/Topic/Share/TopicShare";
  import { myHarddrive } from "../../../logic/Files/Harddrive/HarddriveAccount";
  import { appGlobal } from "../../../logic/app";
  import { kSections } from "../Page/TopicSections.svelte";
  import { openTopic } from "../open";
  import { getSettingsCategoryForApp } from "../../Settings/Window/CategoriesUtils";
  import { filesMustangApp } from "../../Files/FilesMustangApp";
  import { goTo } from "../../AppsBar/selectedApp";
  import ShareeAutocomplete from "./ShareeAutocomplete.svelte";
  import ShareeAvatar from "./ShareeAvatar.svelte";
  import FolderPicker from "../../Files/FolderPicker.svelte";
  import AccountDropDown from "../../Shared/AccountDropDown.svelte";
  import Checkbox from "../../Shared/Checkbox.svelte";
  import Button from "../../Shared/Button.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import ProgressBar from "../../Shared/ProgressBar.svelte";
  import Spinner from "../../Shared/Spinner.svelte";
  import StatusMessage from "../../Setup/Shared/StatusMessage.svelte";
  import AppIcon from "../../AppsBar/AppIcon.svelte";
  import ShareIcon from "../../Shared/ShareIcon.svelte";
  import CloseIcon from "lucide-svelte/icons/x";
  import CloudIcon from "lucide-svelte/icons/cloud";
  import FolderIcon from "lucide-svelte/icons/folder";
  import PlusIcon from "lucide-svelte/icons/plus";
  import TrashIcon from "lucide-svelte/icons/trash-2";
  import CheckIcon from "lucide-svelte/icons/circle-check";
  import ErrorIcon from "lucide-svelte/icons/triangle-alert";
  import InfoIcon from "lucide-svelte/icons/info";
  import ExpandIcon from "lucide-svelte/icons/chevron-down";
  import CollapseIcon from "lucide-svelte/icons/chevron-up";
  import NotesIcon from "lucide-svelte/icons/notebook-text";
  import SubtopicsIcon from "lucide-svelte/icons/list-tree";
  import { ArrayColl } from "svelte-collections";
  import { createEventDispatcher, onDestroy } from "svelte";
  import { catchErrors, showError } from "../../Util/error";
  import { getUILocale, gt, t } from "../../../l10n/l10n";
  const dispatch = createEventDispatcher<{ close: void }>();

  export let topic: Topic;

  const filesAccounts = shareableFilesAccounts();
  /** Where all topics are stored. null = on this computer only. */
  const storedOn = topic.account.filesAccount;
  /** The published branch of the topic, or of the parent through which it's shared */
  let published = publishedBranch(topic);
  /** The server to share on */
  let filesAccount: FileSharingAccount = published?.filesAccount ?? (storedOn && !storedOn.disableShare ? storedOn : filesAccounts.first);
  /** Where on `filesAccount` to put the topic. null = the default: its folder there, or the top folder. */
  let directory: Directory | null = null;
  /** Collapsed, if the topics are already on a server that can share */
  let whereOpen = !(storedOn && !storedOn.disableShare);
  let folderOpen = false;
  let sharees = new ArrayColl<Sharee>();
  let canEdit = true;
  let parts = [...kAllTopicParts];
  /** With whom `published` is shared */
  let shares: Share[] = [];
  let loading = false;
  let sharing = false;
  let progress: { done: number, total: number } | null = null;
  let message: string | null = null;
  let error: string | null = null;
  /** The sharees with whom the sharing failed, for another try */
  let failed: Sharee[] = [];
  /** Errors after the popup closed go to the app */
  let isOpen = true;
  onDestroy(() => isOpen = false);

  $: path = published
    ? [...folderNames(published.folder), ...topicNamesBelow(published.topic)].join(" › ")
    : directory
      ? [...folderNames(directory), topic.name].join(" › ")
      : filesAccount && folderNames(topicFolderOnServer(topic, filesAccount)).join(" › ") || topic.name;

  $: branchLinks = [topic, ...topic.descendants].flatMap(each => each.links.contents);
  /** One checkbox for each part that the topic or its sub-topics have */
  $: partRows = [
    { part: TopicPart.Notes, label: $t`Notes`, icon: NotesIcon, count: null },
    ...topic.descendants.length ? [{ part: TopicPart.Subtopics, label: $t`Subtopics`, icon: SubtopicsIcon, count: topic.descendants.length }] : [],
    ...kSections
      .map(section => ({ section, links: branchLinks.filter(link => link.isInSection(section.type)) }))
      .filter(({ links }) => links.length)
      .map(({ section, links }) => ({ part: topicPartOfLink(links[0]), label: section.app.name, icon: section.app.icon, count: links.length })),
  ];

  loadShares()
    .catch(showError);
  async function loadShares() {
    if (!published) {
      return;
    }
    loading = true;
    try {
      shares = await filesAccount.listShares(published.folder);
    } finally {
      loading = false;
    }
  }

  /** The names of the folders, from below the top folder of the account down to `folder` */
  function folderNames(folder: Directory | null): string[] {
    let names: string[] = [];
    for (let dir = folder; dir?.parent; dir = dir.parent) {
      names.unshift(dir.name);
    }
    return names;
  }

  /** The names of the topics, from below `top` down to `topic` */
  function topicNamesBelow(top: Topic): string[] {
    let names: string[] = [];
    for (let each = topic; each != top; each = each.parent) {
      names.unshift(each.name);
    }
    return names;
  }

  function onPart(part: TopicPart, checked: boolean) {
    parts = checked ? [...parts, part] : parts.filter(each => each != part);
  }

  async function onShare() {
    sharing = true;
    message = error = null;
    progress = published?.topic == topic ? null : { done: 0, total: 0 };
    try {
      await shareTopic(topic, sharees.contents, canEdit, {
        filesAccount,
        directory,
        parts,
        onProgress: (done, total) => progress = { done, total },
      });
    } catch (ex) {
      if (!isOpen || publishedBranch(topic)?.topic != topic) {
        throw ex; // Nothing shared
      }
      console.error(ex);
      error = ex.message; // Some of the people
    } finally {
      sharing = false;
      progress = null;
    }
    published = publishedBranch(topic);
    shares = await filesAccount.listShares(published.folder);
    whereOpen = false;
    // Those that failed stay in the field, for another try
    let added = sharees.contents.filter(sharee => shares.some(share => share.sharee.id == sharee.id));
    failed = sharees.contents.filter(sharee => !added.includes(sharee));
    sharees.removeAll(added);
    if (added.length) {
      message = gt`Shared with ${new Intl.ListFormat(getUILocale(), { type: "conjunction" }).format(added.map(sharee => sharee.name))}.`;
    }
  }

  function onShareError(ex: Error) {
    if (!isOpen) {
      showError(ex);
      return;
    }
    console.error(ex);
    error = gt`Could not copy ${topic.name} to ${filesAccount.name}: ${ex.message}`;
  }

  async function onAccess(share: Share, canEdit: boolean) {
    let updated = await filesAccount.updateShare(share, canEdit);
    shares = shares.map(each => each == share ? updated : each);
  }

  async function onRemove(share: Share) {
    await filesAccount.removeShare(share);
    shares = shares.filter(each => each != share);
  }

  function onAddFilesAccount() {
    goTo(getSettingsCategoryForApp(filesMustangApp).newAccountURL, {});
    onClose();
  }

  function onClose() {
    dispatch("close");
  }
</script>

<style>
  .share-popup {
    width: min(400px, 90vw);
    max-height: 80vh;
    background-color: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: 0px 12px 40px rgba(var(--shadow-color), 20%);
  }
  .header {
    align-items: center;
    gap: 10px;
    padding: 10px 12px 10px 16px;
    border-block-end: 1px solid var(--border);
  }
  .header .icon {
    padding: 6px;
    border-radius: 8px;
    background-color: var(--offset-bg);
    color: var(--offset-fg);
  }
  .title {
    font-size: 18px;
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    overflow-y: auto;
    padding: 0px 16px 12px;
    gap: 6px;
  }
  .body.sharing {
    opacity: 45%;
  }
  .progress {
    padding: 8px 16px;
  }
  .section-label {
    align-items: center;
    gap: 8px;
    margin-block-start: 10px;
  }
  .section-label span {
    opacity: 60%;
  }
  .section-label .where-account {
    opacity: 100%;
  }
  .section-label .line {
    flex: 1;
    height: 1px;
    background-color: var(--border);
  }
  .section-label .line.short {
    flex: 0 0 12px;
  }
  .section-label .line.between {
    flex: 0 0 8px;
  }
  grid.where {
    grid-template-columns: max-content 1fr;
    align-items: center;
    gap: 6px 16px;
  }
  .server :global(.account-selector),
  .server :global(select) {
    flex: 1;
    max-width: none;
  }
  .folder {
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hint {
    opacity: 70%;
  }
  .share {
    align-items: center;
    gap: 10px;
  }
  .who {
    min-width: 0;
  }
  .detail {
    opacity: 60%;
  }
  .through {
    align-items: center;
    gap: 4px;
  }
  /* A link to the topic */
  .through :global(button) {
    color: var(--link-fg);
    text-decoration: underline;
  }
  .add {
    align-items: end;
    gap: 8px;
  }
  .parts {
    gap: 2px;
  }
  .part {
    align-items: center;
    gap: 6px;
  }
  .count {
    opacity: 60%;
  }
  .empty {
    align-items: center;
    gap: 12px;
    padding: 24px;
    text-align: center;
    opacity: 85%;
  }
  .loading {
    align-items: center;
    gap: 8px;
    padding: 24px 16px;
  }
  .footer {
    justify-content: end;
    gap: 8px;
    padding: 10px 16px;
    border-block-start: 1px solid var(--border);
  }
</style>

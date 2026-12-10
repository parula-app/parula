<HeaderGroupBox>
  <hbox slot="header">{$t`Files`}</hbox>
  <grid class="storage">
    <label for="store">{$t`Store the topics`}</label>
    <hbox class="store" name="store">
      <AccountDropDown
        bind:selectedAccount={filesAccount}
        accounts={filesAccounts}
        showAllOption={$t`On my computer only`}
        filterByWorkspace={false}
        icon={filesAccount ? CloudIcon : MonitorIcon}
        disabled={!!progress || $filesAccounts.isEmpty}
        on:select={() => catchErrors(onStore)}
        />
    </hbox>
    {#if filesAccount}
      <label for="folder">{$t`Folder`}</label>
      <hbox class="folder" name="folder"><FolderIcon size="15px" />{kServerTopicsFolder}</hbox>
    {:else if $filesAccounts.isEmpty}
      <hbox />
      <hbox class="hint font-small">{$t`To have your topics on all your devices, add a Files account, for example Nextcloud or openCloud.`}</hbox>
      <hbox />
      <hbox>
        <Button label={$t`Add Files account…`} icon={PlusIcon} onClick={onAddFilesAccount} />
      </hbox>
    {:else if !message}
      <hbox />
      <hbox class="hint font-small">{$t`Only this computer has your topics. To have them on all your devices, choose one of your Files accounts.`}</hbox>
    {/if}
  </grid>
  {#if progress}
    <ProgressBar value={progress.done} max={progress.total}
      label={progress.total
        ? $t`Copying the topics to ${filesAccount.name}… ${progress.done} of ${progress.total} topics`
        : $t`Copying the topics to ${filesAccount.name}…`} />
  {:else if error}
    <StatusMessage status="error"
      message={$t`Could not copy the topics to ${filesAccount?.name}: ${error.message}. Your topics are safe on this computer.`}>
      <ErrorIcon slot="icon" />
      <hbox flex />
      <hbox class="try-again">
        <Button label={$t`Try again`} icon={TryAgainIcon} onClick={() => copy(null)} />
      </hbox>
    </StatusMessage>
  {:else if message}
    <StatusMessage status="success" {message}>
      <CheckIcon slot="icon" />
    </StatusMessage>
  {/if}
  <Checkbox
    checked={$account.saveAsLocalFiles}
    label={$t`Also save the topics as Markdown files on this computer, for other apps`}
    allowIndetermined={false}
    disabled={!!progress}
    on:change={event => catchErrors(() => onSaveAsLocalFiles(event.detail))}
    />
</HeaderGroupBox>

<script lang="ts">
  import type { TopicAccount } from "../../../logic/Topic/TopicAccount";
  import type { FileSharingAccount } from "../../../logic/Files/FileSharingAccount";
  import { setContentStorage, topicFilesAccounts, kServerTopicsFolder } from "../../../logic/Topic/TopicAccounts";
  import { getSettingsCategoryForApp } from "../Window/CategoriesUtils";
  import { filesMustangApp } from "../../Files/FilesMustangApp";
  import { goTo } from "../../AppsBar/selectedApp";
  import HeaderGroupBox from "../../Shared/HeaderGroupBox.svelte";
  import AccountDropDown from "../../Shared/AccountDropDown.svelte";
  import Checkbox from "../../Shared/Checkbox.svelte";
  import Button from "../../Shared/Button.svelte";
  import ProgressBar from "../../Shared/ProgressBar.svelte";
  import StatusMessage from "../../Setup/Shared/StatusMessage.svelte";
  import MonitorIcon from "lucide-svelte/icons/monitor";
  import CloudIcon from "lucide-svelte/icons/cloud";
  import FolderIcon from "lucide-svelte/icons/folder";
  import PlusIcon from "lucide-svelte/icons/plus";
  import TryAgainIcon from "lucide-svelte/icons/undo-2";
  import ErrorIcon from "lucide-svelte/icons/triangle-alert";
  import CheckIcon from "lucide-svelte/icons/circle-check";
  import { catchErrors } from "../../Util/error";
  import { gt, t } from "../../../l10n/l10n";

  export let account: TopicAccount;

  const filesAccounts = topicFilesAccounts();
  /** null = on this computer only */
  let filesAccount: FileSharingAccount | null;
  /** While copying the topics to `filesAccount` */
  let progress: { done: number, total: number } | null = null;
  let error: Error | null = null;
  /** What happened, after the change */
  let message: string | null = null;

  $: filesAccount = $account.filesAccount;

  async function onStore() {
    let oldAccount = account.filesAccount;
    account.filesAccountID = filesAccount?.id ?? null;
    await account.save();
    await copy(oldAccount);
  }

  /** Copies the topics to `filesAccount`, or removes them from the old Files account
   * @param oldAccount Where the topics were until now. Its files stay there. */
  async function copy(oldAccount: FileSharingAccount | null) {
    progress = filesAccount ? { done: 0, total: 0 } : null;
    error = message = null;
    let before = account.topics.length;
    try {
      await setContentStorage(account, (done, total) => progress = { done, total });
    } catch (ex) {
      console.error(ex);
      error = ex;
      return;
    } finally {
      progress = null;
    }
    let added = account.topics.length - before;
    let old = oldAccount ? " " + gt`The files in ${oldAccount.name}, folder ${kServerTopicsFolder}, stay there, but are no longer updated.` : "";
    message = !filesAccount
      ? gt`The topics are now stored on this computer only.` + old
      : added > 0
        ? gt`${filesAccount.name} already had ${added} topics from your other devices. They are now here too.` + old
        : gt`The topics are now stored on ${filesAccount.name}. On your other devices, choose ${filesAccount.name} here too, and they get the same topics.` + old;
  }

  async function onSaveAsLocalFiles(saveAsLocalFiles: boolean) {
    account.saveAsLocalFiles = saveAsLocalFiles;
    await account.save();
    await setContentStorage(account);
  }

  function onAddFilesAccount() {
    goTo(getSettingsCategoryForApp(filesMustangApp).newAccountURL, {});
  }
</script>

<style>
  grid.storage {
    grid-template-columns: max-content auto;
    align-items: center;
    gap: 8px 24px;
    margin-block-end: 12px;
  }
  /* Like the other selects in the settings, not the compact one of `AccountDropDown` */
  .store {
    max-width: 22em;
  }
  .store :global(.account-selector),
  .store :global(select) {
    flex: 1;
    max-width: none;
  }
  .store :global(select) {
    background-color: var(--leftbar-bg);
    color: var(--leftbar-fg);
    border-bottom: 1px solid var(--input-line);
    padding-block: 3px;
  }
  .try-again {
    flex: none;
    align-items: center;
    white-space: nowrap;
    margin-inline-start: 12px;
  }
  .folder {
    align-items: center;
    gap: 6px;
  }
  .hint {
    opacity: 70%;
  }
</style>

<vbox class="folder-picker">
  <vbox class="folders">
    <FolderList folders={filesAccount.rootDirs} bind:selectedFolder={folder} selectedFolders={new ArrayColl()}>
      <hbox slot="header" />
    </FolderList>
  </vbox>
  <hbox class="new-folder">
    {#if newFolderName != null}
      <!-- svelte-ignore a11y_autofocus -->
      <input type="text" bind:value={newFolderName} autofocus
        placeholder={$t`New folder in ${folder.name}`}
        on:keydown={event => catchErrors(() => onKeyEnter(event, onCreateFolder))} />
    {:else}
      <Button plain
        label={$t`New folder`}
        icon={NewFolderIcon}
        disabled={!folder}
        onClick={() => newFolderName = ""}
        />
    {/if}
  </hbox>
</vbox>

<script lang="ts">
  import type { FileSharingAccount } from "../../logic/Files/FileSharingAccount";
  import type { Directory } from "../../logic/Files/Directory";
  import FolderList from "./FolderLeftPane/FolderList.svelte";
  import Button from "../Shared/Button.svelte";
  import NewFolderIcon from "lucide-svelte/icons/folder-plus";
  import { ArrayColl } from "svelte-collections";
  import { onMount } from "svelte";
  import { onKeyEnter } from "../Util/util";
  import { catchErrors } from "../Util/error";
  import { sanitize } from "../../../lib/util/sanitizeDatatypes";
  import { t } from "../../l10n/l10n";

  export let filesAccount: FileSharingAccount;
  /** The chosen folder
   * in/out */
  export let folder: Directory | null;

  /** null = no new folder */
  let newFolderName: string | null = null;

  onMount(() => catchErrors(load));
  async function load() {
    if (filesAccount.rootDirs.isEmpty) {
      await filesAccount.sync();
    }
  }

  // Show its sub-folders
  $: folder?.listContents()
    .catch(console.error);

  async function onCreateFolder() {
    folder = await folder.createSubDirectory(sanitize.filename(newFolderName));
    newFolderName = null;
  }
</script>

<style>
  .folders {
    height: 160px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .new-folder {
    align-items: center;
    min-height: 32px;
  }
  .new-folder input {
    flex: 1;
    min-width: 0;
  }
</style>

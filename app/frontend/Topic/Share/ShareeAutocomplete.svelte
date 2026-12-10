<hbox flex class="sharee-autocomplete" class:disabled bind:this={topEl}>
  {#each $sharees.each as sharee (sharee.id)}
    <hbox class="pill" class:failed={failed.includes(sharee)}>
      <ShareeAvatar {sharee} size="22px" />
      <hbox class="name">{sharee.name}</hbox>
      {#if !disabled}
        <Button plain iconOnly
          label={$t`Remove ${sharee.name}`}
          icon={RemoveIcon}
          iconSize="12px"
          onClick={() => sharees.remove(sharee)}
          />
      {/if}
    </hbox>
  {/each}
  {#if !disabled}
    <hbox flex class="input">
      <Autocomplete
        onChange={sharee => catchErrors(() => onAdd(sharee))}
        searchFunction={search}
        delay={200}
        minCharactersToSearch={2}
        localFiltering={false}
        localSorting={false}
        closeOnBlur={false}
        hideArrow={true}
        labelFieldName="name"
        noResultsText={$t`No person or group found`}
        bind:text={typedText}
        {placeholder}
        >
        <hbox slot="loading">{$t`Searching…`}</hbox>
        <hbox slot="item" class="result" let:item={sharee}>
          <ShareeAvatar {sharee} size="32px" />
          <vbox flex class="right">
            <hbox class="name font-normal">{sharee.name}</hbox>
            <hbox class="detail font-small">{sharee.detail || (sharee.isGroup ? $t`Group` : "")}</hbox>
          </vbox>
        </hbox>
      </Autocomplete>
    </hbox>
  {/if}
</hbox>

<script lang="ts">
  import type { Sharee } from "../../../logic/Files/Share";
  import type { FileSharingAccount } from "../../../logic/Files/FileSharingAccount";
  import ShareeAvatar from "./ShareeAvatar.svelte";
  import Button from "../../Shared/Button.svelte";
  import RemoveIcon from "lucide-svelte/icons/x";
  // <https://github.com/pstanoev/simple-svelte-autocomplete>
  import Autocomplete from 'simple-svelte-autocomplete';
  import { ArrayColl } from "svelte-collections";
  import { tick } from "svelte";
  import { catchErrors, showError } from "../../Util/error";
  import { t } from "../../../l10n/l10n";

  /** Where to search the users and groups */
  export let filesAccount: FileSharingAccount;
  /** The users and groups that the user chose
   * in/out */
  export let sharees: ArrayColl<Sharee>;
  /** Those of `sharees` whose sharing failed. Shown in red. */
  export let failed: Sharee[] = [];
  /** Not offered, e.g. those who already have it */
  export let skip: Sharee[] = [];
  export let placeholder: string = null;
  export let disabled = false;

  let topEl: HTMLElement;
  let typedText = "";

  async function search(text: string): Promise<Sharee[]> {
    try {
      let found = await filesAccount.searchSharees(text);
      return found.filter(sharee => ![...sharees.contents, ...skip].some(chosen => chosen.id == sharee.id));
    } catch (ex) {
      showError(ex);
      return [];
    }
  }

  async function onAdd(sharee: Sharee) {
    if (!sharee) {
      return;
    }
    sharees.add(sharee);
    typedText = "";
    // The component offers no API to clear the field
    await tick();
    let inputEl = topEl.querySelector("input");
    if (inputEl) {
      inputEl.value = "";
    }
  }
</script>

<style>
  .sharee-autocomplete {
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 3px 4px;
    border-bottom: 1px solid var(--input-focus);
  }
  .sharee-autocomplete.disabled {
    border-bottom-color: var(--border);
  }
  .pill {
    align-items: center;
    gap: 6px;
    padding: 2px 2px 2px 3px;
    border-radius: 100px;
    background-color: var(--hover-bg);
  }
  .pill.failed {
    color: #DD0000;
    box-shadow: 0px 0px 0px 1px #DD0000;
  }
  .pill .name {
    white-space: nowrap;
  }
  .input {
    min-width: 10em;
  }
  .input :global(.autocomplete) {
    width: 100%;
  }
  .input :global(input) {
    border: none !important;
    background-color: transparent;
    padding: 4px !important;
  }
  .input :global(.hidden) {
    display: none;
  }
  .result {
    align-items: center;
    gap: 8px;
  }
  .detail {
    opacity: 60%;
  }
</style>

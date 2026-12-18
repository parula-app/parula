<vbox>
  <hbox class="row">
    <Clickable onClick={onSelect}>
      <hbox class="topic" class:selected={topic == selectedTopic} class:highlighted={topic == highlightTopic} bind:this={topicE}>
        <hbox class="name">{$topic.name}</hbox>
        {#if $imp?.topic == topic}
          <hbox class="shared" title={!$imp.isShared ? $t`No longer shared` : imp.share.canEdit ? $t`Shared by ${imp.share.ownerName} · Can edit` : $t`Shared by ${imp.share.ownerName} · Can view`}>
            <svelte:component this={$imp.isShared ? UsersIcon : UnlinkIcon} size="14px" />
          </hbox>
        {/if}
        {#if isShared}
          <hbox class="shared" title={$t`Shared with other people`}>
            <UsersIcon size="14px" />
          </hbox>
        {/if}
        <hbox flex />
        {#if !$imp?.readonly}
          <hbox class="buttons">
            <RoundButton
              label={$t`Add sub-topic`}
              icon={PlusIcon}
              onClick={() => isAdding = true}
              iconSize="16px"
              padding="2px"
              border={false}
              classes="plain"
              />
          </hbox>
        {/if}
      </hbox>
    </Clickable>
    {#if $imp?.topic == topic && !$imp.isShared}
      <hbox class="gone font-small">{$t`No longer shared`}</hbox>
    {/if}
  </hbox>

  <vbox class="children">
    {#each $children.each as child}
      <svelte:self topic={child} bind:selectedTopic {highlightTopic} />
    {/each}
  </vbox>

  <hbox class="new-child">
    {#if isAdding}
      <!-- svelte-ignore a11y_autofocus -->
      <input type="text" bind:value={newName}
        autofocus on:keydown={event => catchErrors(() => onKeyEnter(event, onAddChild))} />
      <RoundButton
        label={$t`Add sub-topic`}
        icon={PlusIcon}
        onClick={onAddChild}
        iconSize="16px"
        padding="4px"
        disabled={!newName}
        />
    {/if}
  </hbox>
</vbox>

<script lang="ts">
  import { Topic } from "../../../logic/Topic/Topic";
  import { rootTopic } from "../../../logic/Topic/TopicAccounts";
  import Clickable from "../../Shared/Clickable.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import PlusIcon from "lucide-svelte/icons/plus";
  import UsersIcon from "lucide-svelte/icons/users";
  import UnlinkIcon from "lucide-svelte/icons/unlink";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import { publishedBranch } from "../../../logic/Topic/Share/TopicShare";
  import { onKeyEnter } from "../../Util/util";
  import { catchErrors } from "../../Util/error";
  import { assert } from "../../../logic/util/util";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
  /** in/out */
  export let selectedTopic: Topic;
  /** The subtopic that the page is scrolled to */
  export let highlightTopic: Topic | null = null;

  let topicE: HTMLElement;
  $: if (topic == highlightTopic) {
    topicE?.scrollIntoView({ block: "nearest" });
  }

  $: children = topic.children;
  $: imports = topic.account?.imports;
  /** Someone shared this topic, or a topic above it, with the user */
  $: imp = $imports && TopicImport.of(topic);
  $: publishedBranches = topic.account?.publishedBranches;
  /** The user shares this topic with other people */
  $: isShared = $publishedBranches && publishedBranch(topic)?.topic == topic;

  function onSelect() {
    selectedTopic = topic == rootTopic ? null : topic;
  }

  let isAdding = false;
  let newName: string;
  async function onAddChild() {
    assert(newName, "Need name");
    await topic.newChild(newName);
    newName = "";
    isAdding = false;
  }
</script>

<style>
  .topic {
    margin-block: 6px;
    padding-inline: 8px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background-color: var(--bg);
    color: var(--fg);
    max-width: 10em;
  }
  .topic.selected {
    background-color: var(--selected-bg);
    color: var(--selected-fg);
  }
  .topic.highlighted {
    background-color: var(--hover-bg);
    border-color: var(--selected-bg);
  }
  .topic .buttons :global(button) {
    opacity: 60%;
  }
  .children,
  .new-child {
    margin-inline-start: 32px;
  }
  .new-child {
    max-width: 15em;
  }
  .new-child input {
    margin-inline-end: 6px;
  }
  .buttons,
  .shared {
    align-items: center;
  }
  .shared {
    margin-inline-start: 6px;
    opacity: 70%;
  }
  .row {
    align-items: center;
  }
  .gone {
    margin-inline-start: 8px;
    opacity: 60%;
  }
  :global(.lookout-window) .topic.highlighted {
    border-color: var(--lo-accent);
  }
</style>

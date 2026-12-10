<!-- svelte-ignore a11y_no_static_element_interactions -->
<hbox class="row" class:selected style="padding-inline-start: {depth * 20}px"
  on:contextmenu|preventDefault={event => contextMenu.onContextMenu(event)}>
  <!-- The same width with and without the button, so that the names line up -->
  <hbox class="chevron">
    {#if expanded != null}
      <Button plain
        label={expanded ? $t`Hide the subtopics` : $t`Show the subtopics`}
        icon={expanded ? ExpandedIcon : CollapsedIcon}
        iconOnly
        onClick={onToggle}
        />
    {/if}
  </hbox>
  {#if isRenaming}
    <!-- svelte-ignore a11y_autofocus -->
    <input type="text" bind:value={newName} autofocus
      on:keydown={event => catchErrors(() => onRenameKey(event))}
      on:blur={() => catchErrors(onRename)} />
  {:else}
    <Clickable onClick={onSelect} onDoubleClick={onStartRename} tooltip={$t`Double-click to rename`}>
      <hbox class="name">
        <span>{#if path}<span class="path">{path}</span>{/if}{topic.name}</span>
        {#if linked || linkedInside}
          <hbox class="dot" class:inside={!linked}
            title={linked ? $t`Already in this topic` : $t`In a topic inside`} />
        {/if}
      </hbox>
    </Clickable>
    <hbox class="buttons">
      {#if readonly}
        <hbox class="readonly font-small">{$t`Can view`}</hbox>
      {:else if linked}
        <Button label={$t`Remove`} onClick={onRemove} classes="quick" />
      {:else}
        <Button label={addLabel ?? $t`Add`} onClick={onAdd} classes="quick" />
      {/if}
      <Button plain
        label={pinned ? $t`Unpin` : $t`Pin to the top`}
        icon={PinIcon}
        iconOnly
        selected={pinned}
        classes="pin"
        onClick={onPin}
        />
    </hbox>
  {/if}
</hbox>
<ContextMenu bind:this={contextMenu}>
  <MenuItem label={$t`New subtopic`} icon={NewSubtopicIcon} onClick={onNewSubtopic} />
  {#if onNewBelow}
    <MenuItem label={$t`New topic below`} icon={NewTopicIcon} onClick={onNewBelow} />
  {/if}
  <MenuItem label={$t`Rename`} icon={RenameIcon} onClick={onStartRename} />
</ContextMenu>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import ContextMenu from "../../Shared/Menu/ContextMenu.svelte";
  import MenuItem from "../../Shared/Menu/MenuItem.svelte";
  import Clickable from "../../Shared/Clickable.svelte";
  import Button from "../../Shared/Button.svelte";
  import CollapsedIcon from "lucide-svelte/icons/chevron-right";
  import ExpandedIcon from "lucide-svelte/icons/chevron-down";
  import PinIcon from "lucide-svelte/icons/pin";
  import NewSubtopicIcon from "lucide-svelte/icons/corner-down-right";
  import NewTopicIcon from "lucide-svelte/icons/between-horizontal-end";
  import RenameIcon from "lucide-svelte/icons/pencil";
  import { catchErrors } from "../../Util/error";
  import { onKeyEnter } from "../../Util/util";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
  /** Indentation in the tree */
  export let depth = 0;
  /** In the search results: the parent topics, e.g. "Work › Project › " */
  export let path = "";
  /** null, if the topic has no subtopics, or the row doesn't show them */
  export let expanded: boolean | null = null;
  export let selected = false;
  /** The email etc. is in this topic */
  export let linked = false;
  /** Others shared this topic with the user, and he may only view it */
  export let readonly = false;
  /** For the quick button. Default: Add */
  export let addLabel: string | null = null;
  /** The email etc. is in a subtopic, which is not shown */
  export let linkedInside = false;
  export let pinned = false;
  export let onSelect: () => void;
  export let onToggle: () => void = null;
  export let onAdd: () => Promise<void>;
  export let onRemove: () => Promise<void>;
  export let onPin: () => void;
  export let onNewSubtopic: () => void;
  /** null, if there may be no new topic next to this one */
  export let onNewBelow: () => void = null;

  let contextMenu: ContextMenu;
  let isRenaming = false;
  let newName = "";

  function onStartRename() {
    if (!topic.parent) {
      return;
    }
    newName = topic.name;
    isRenaming = true;
  }

  async function onRenameKey(event: KeyboardEvent) {
    if (event.key == "Escape") {
      event.stopPropagation();
      isRenaming = false;
    }
    await onKeyEnter(event, onRename);
  }

  async function onRename() {
    if (!isRenaming) {
      return;
    }
    isRenaming = false;
    if (newName.trim() && newName.trim() != topic.name) {
      topic.name = newName.trim();
      await topic.save();
    }
  }
</script>

<style>
  .row {
    align-items: center;
    min-height: 32px;
    border-radius: 6px;
  }
  .row:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .row.selected {
    background-color: var(--selected-bg);
    color: var(--selected-fg);
  }
  .chevron {
    width: 32px;
    flex: none;
    justify-content: center;
  }
  .name {
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 6px;
    padding-inline: 4px;
    cursor: pointer;
  }
  .name > span {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .path {
    opacity: 60%;
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-color: var(--selected-bg);
    border: 1.5px solid var(--selected-bg);
  }
  .dot.inside {
    background-color: transparent;
  }
  .row.selected .dot {
    border-color: var(--selected-fg);
    background-color: var(--selected-fg);
  }
  .row.selected .dot.inside {
    background-color: transparent;
  }
  input {
    flex: 1;
    min-width: 0;
    margin-inline: 4px;
  }
  .buttons {
    align-items: center;
    gap: 2px;
    margin-inline-end: 4px;
  }
  .buttons :global(.quick) {
    font-size: 12px;
    padding: 1px 10px;
  }
  .readonly {
    padding: 1px 10px;
    opacity: 60%;
  }
  @media (hover: hover) {
    .row:not(:hover):not(:focus-within) .buttons :global(.quick),
    .row:not(:hover):not(:focus-within) .buttons :global(.pin:not(.selected)) {
      visibility: hidden;
    }
  }
</style>

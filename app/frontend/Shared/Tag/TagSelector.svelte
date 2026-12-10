<vbox>
  <hbox class="tag-list" class:compact>
    {#each (expanded ? $tags : $selectedTags).each as tag}
      <TagBubble {tag} {compact}
        circle={compact && $tags.length > 2}
        selected={$partialTags?.contains(tag) ? null : $selectedTags?.contains(tag)}
        on:click={expanded ? () => catchErrors(() => onSelectToggle(tag)) : null}
        >
        <svelte:fragment slot="tag-button">
          {#if expanded}
            <slot name="tag-button" {tag} />
          {:else} <!-- Only the (x) removes the tag, like in the mail header -->
            <RoundButton
              label={$t`Remove`}
              onClick={() => onSelectToggle(tag)}
              icon={RemoveIcon}
              classes="small remove"
              iconSize="12px"
              padding="0px"
              border={false}
              />
          {/if}
        </svelte:fragment>
      </TagBubble>
    {/each}

    {#if canAdd && !isAdding && expanded}
      <vbox class="buttons">
        <RoundButton
          label={$t`Add`}
          onClick={onAddNew}
          icon={AddIcon}
          classes="small plain"
          iconSize="12px"
          padding="2px"
          />
      </vbox>
    {/if}
    {#if collapsible}
      <vbox class="buttons">
        <RoundButton
          label={expanded ? $t`Collapse` : $t`Expand`}
          onClick={() => expanded = !expanded }
          icon={expanded ? CollapseIcon : ExpandIcon}
          classes="small plain"
          iconSize="12px"
          padding="2px"
          border={false}
          />
      </vbox>
    {/if}
  </hbox>
  {#if isAdding}
    <TagAdd
      on:add={(event) => catchErrors(() => onAdd(event.detail))}
      on:cancel={onAddCancel}
      />
  {/if}
</vbox>

<script lang="ts">
  import { saveTagsList, type Tag, type TaggableObject } from "../../../logic/Abstract/Tag";
  import TagBubble from "./TagBubble.svelte";
  import TagAdd from "./TagAdd.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import AddIcon from "lucide-svelte/icons/plus";
  import ExpandIcon from "lucide-svelte/icons/chevron-down";
  import CollapseIcon from "lucide-svelte/icons/chevron-up";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { catchErrors } from "../../Util/error";
  import type { SetColl } from "svelte-collections";
  import { t } from "../../../l10n/l10n";
  import { createEventDispatcher } from "svelte";
  const dispatch = createEventDispatcher<{ select: Tag, unselect: Tag }>();

  export let tags: SetColl<Tag>;
  export let selectedTags: SetColl<Tag> = undefined;
  /** The tags that only some of the objects have, when several objects are being tagged */
  export let partialTags: SetColl<Tag> = undefined;
  export let object: TaggableObject | undefined = undefined;
  export let canAdd = true;
  /** For message lists: In one line, with short names, and only colored circles when there are many tags */
  export let compact = false;
  /** Show only the selected tags, each with an (x) that removes it, and a chevron that shows all tags until the user picks one */
  export let collapsible = false;

  /** Whether all tags are shown, or only the selected tags */
  let expanded = !collapsible || selectedTags.isEmpty;

  async function onSelectToggle(tag: Tag) {
    if (!selectedTags) {
      return;
    }
    if (collapsible) {
      expanded = false;
    }
    if (selectedTags.contains(tag)) {
      if (object) {
        await object.removeTag(tag);
      } else {
        selectedTags.remove(tag);
      }
      dispatch("unselect", tag);
    } else {
      if (object) {
        await object.addTag(tag);
      } else {
        selectedTags.add(tag);
      }
      dispatch("select", tag);
    }
  }

  let isAdding = false;
  function onAddNew() {
    isAdding = true;
  }
  function onAddCancel() {
    isAdding = false;
  }
  async function onAdd(tag: Tag) {
    tags.add(tag);
    await saveTagsList();
    await onSelectToggle(tag);
    isAdding = false;
  }
</script>

<style>
  .tag-list {
    flex-wrap: wrap;
  }
  .tag-list:not(.compact) {
    max-height: calc(5 * 24px); /* 5 lines of tags */
    overflow-y: auto;
  }
  .tag-list.compact {
    flex-wrap: nowrap;
  }
  .buttons {
    margin-inline-start: 6px;
    justify-content: center;
  }
</style>

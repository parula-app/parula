<!-- The topics of an email, contact etc. -->
{#if $links.hasItems}
  <hbox class="linked-topics">
    {#each $links.each as link}
      <!-- Like the tags in `TagBubble` -->
      <hbox class="topic">
        <Button plain
          icon={TopicIcon}
          label={link.topic.name}
          tooltip={$t`Open topic ${link.topic.name}`}
          onClick={() => openTopic(link.topic)}
          />
        <RoundButton
          label={$t`Remove from topic ${link.topic.name}`}
          onClick={() => link.topic.removeLink(link)}
          icon={RemoveIcon}
          classes="small remove"
          iconSize="12px"
          padding="0px"
          border={false}
          />
      </hbox>
    {/each}
  </hbox>
{/if}

<script lang="ts">
  import type { LinkTarget } from "../../../logic/Topic/Topic";
  import { topicLinksTo } from "../../../logic/Topic/Link/TopicLinks";
  import { openTopic } from "../open";
  import Button from "../../Shared/Button.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import TopicIcon from "lucide-svelte/icons/notebook-tabs";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { t } from "../../../l10n/l10n";

  export let target: LinkTarget;

  $: links = topicLinksTo(target);
</script>

<style>
  .linked-topics {
    flex-wrap: wrap;
    gap: 4px;
  }
  /* The hover fills the whole bubble, also behind the x, like for the tags */
  .topic {
    align-items: center;
    border: 1px solid var(--border);
    border-radius: 12px;
    padding-inline-end: 4px;
  }
  .topic:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .topic :global(.button.plain) {
    padding: 0px 2px 0px 8px;
  }
  .topic :global(.button.plain:hover) {
    background-color: transparent;
    color: inherit;
  }
  .topic:not(:hover) :global(.remove) {
    visibility: hidden;
  }
  .topic :global(.remove) {
    margin-inline-start: 4px;
  }
  .topic :global(.remove:hover:not(.disabled)) {
    background-color: var(--selected-bg);
    color: var(--selected-fg);
  }
</style>

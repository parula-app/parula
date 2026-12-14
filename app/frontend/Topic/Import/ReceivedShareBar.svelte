<!-- On the page of a topic that someone shared with the user -->
{#if !$imp.isShared}
  <hbox class="received-share-bar gone">
    <UnlinkIcon size="16px" />
    <hbox class="text">{$t`${imp.share.ownerName} no longer shares ${$imp.name} with you. You see the last state.`}</hbox>
    <Button label={$t`Keep as my topic`} onClick={() => sharedTopics.keep(imp)} />
    <Button plain label={$t`Remove from my topics`} onClick={onRemove} />
  </hbox>
{:else if $imp.showBanner}
  <hbox class="received-share-bar">
    <UsersIcon size="16px" />
    <hbox class="text">{$t`${imp.share.ownerName} shared this topic with you.`}</hbox>
    <Button label={$t`Move…`} onClick={onMove} />
    <Button plain
      label={$t`Close`}
      icon={CloseIcon}
      iconOnly
      onClick={() => imp.closeBanner()}
      />
  </hbox>
{/if}

<script lang="ts">
  import type { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import type { Topic } from "../../../logic/Topic/Topic";
  import { sharedTopics } from "../../../logic/Topic/Import/SharedTopics";
  import Button from "../../Shared/Button.svelte";
  import UsersIcon from "lucide-svelte/icons/users";
  import UnlinkIcon from "lucide-svelte/icons/unlink";
  import CloseIcon from "lucide-svelte/icons/x";
  import { t } from "../../../l10n/l10n";

  export let imp: TopicImport;
  /** out: After removing it */
  export let selectedTopic: Topic;
  /** Opens the topic picker, to choose where the topic goes */
  export let onMove: () => void;

  async function onRemove() {
    let parent = imp.topic.parent;
    await sharedTopics.remove(imp);
    selectedTopic = parent;
  }
</script>

<style>
  .received-share-bar {
    align-items: center;
    gap: 12px;
    margin-block-end: 12px;
    padding: 8px 12px 8px 16px;
    border-radius: 8px;
    background-color: var(--offset-bg);
    color: var(--offset-fg);
  }
  .received-share-bar.gone {
    background-color: #FFF4E0;
    color: #5C3B00;
  }
  .text {
    flex: 1;
  }
</style>

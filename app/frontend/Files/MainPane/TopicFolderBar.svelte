<!-- Above the files of a folder that is a topic, e.g. one that someone gave the user, on a server that doesn't list the shares.
  On this computer only for the files of our own topics @see `TopicAccount.saveAsLocalFiles` -->
{#if $files && FileTopicStorage.isTopicFolder(dir) && (topic || dir.account != myHarddrive)}
  <hbox class="topic-folder-bar" bind:this={barE}>
    <TopicIcon size="16px" />
    <hbox class="text">
      {#if !topic}
        {$t`This folder is the topic ${dir.name}.`}
      {:else if TopicImport.of(topic)}
        {$t`This folder is the topic ${topic.name}, in your topics.`}
      {:else}
        {$t`This folder is your topic ${topic.name}.`}
      {/if}
    </hbox>
    {#if topic}
      <Button label={$t`Show`} onClick={() => topicMustangApp.showTopic(topic)} />
    {:else}
      <Button label={$t`Add to my topics…`} classes="filled" onClick={() => isPickerOpen = !isPickerOpen} />
    {/if}
  </hbox>
  <Popup bind:popupOpen={isPickerOpen} popupAnchor={barE} placement="bottom-end" boundaryElSel="body" topLayer>
    <TopicPicker name={dir.name} onChoose={onAdd} on:close={() => isPickerOpen = false} />
  </Popup>
{/if}

<script lang="ts">
  import type { Directory } from "../../../logic/Files/Directory";
  import type { Topic } from "../../../logic/Topic/Topic";
  import { FileTopicStorage } from "../../../logic/Topic/File/FileTopicStorage";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import { sharedTopics } from "../../../logic/Topic/Import/SharedTopics";
  import { myHarddrive } from "../../../logic/Files/Harddrive/HarddriveAccount";
  import { appGlobal } from "../../../logic/app";
  import { topicMustangApp } from "../../Topic/TopicMustangApp";
  import TopicPicker from "../../Topic/Picker/TopicPicker.svelte";
  import TopicIcon from "../../Topic/TopicIcon.svelte";
  import Popup from "../../Shared/Popup.svelte";
  import Button from "../../Shared/Button.svelte";
  import { t } from "../../../l10n/l10n";

  export let dir: Directory;

  $: files = dir.files;
  /** E.g. after the user removed it from the topics */
  let topics = appGlobal.topics;
  $: topic = $files && $topics && sharedTopics.topicOfFolder(dir);
  let isPickerOpen = false;
  let barE: HTMLElement;

  async function onAdd(parent: Topic) {
    topic = await sharedTopics.importFolder(dir, parent);
  }
</script>

<style>
  .topic-folder-bar {
    align-items: center;
    gap: 12px;
    margin: 8px 12px;
    padding: 6px 8px 6px 12px;
    border-radius: 8px;
    background-color: var(--offset-bg);
    color: var(--offset-fg);
  }
  .text {
    flex: 1;
  }
</style>

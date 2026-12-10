<!-- Above the files of a folder that is a topic, e.g. one that someone shared, on a server that doesn't list the shares -->
{#if $files && $topics && FileTopicStorage.isTopicFolder(dir)}
  {@const topic = sharedTopics.topicOfFolder(dir)}
  <hbox class="topic-folder-bar">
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
      <AddToMyTopicsButton name={dir.name} onChoose={parent => sharedTopics.importFolder(dir, parent)} />
    {/if}
  </hbox>
{/if}

<script lang="ts">
  import type { Directory } from "../../../logic/Files/Directory";
  import { appGlobal } from "../../../logic/app";
  import { FileTopicStorage } from "../../../logic/Topic/File/FileTopicStorage";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import { sharedTopics } from "../../../logic/Topic/Import/SharedTopics";
  import { topicMustangApp } from "../../Topic/TopicMustangApp";
  import AddToMyTopicsButton from "../../Topic/Import/AddToMyTopicsButton.svelte";
  import TopicIcon from "../../Topic/TopicIcon.svelte";
  import Button from "../../Shared/Button.svelte";
  import { t } from "../../../l10n/l10n";

  export let dir: Directory;

  $: files = dir.files;
  /** After adding the topic, the bar says so */
  let topics = appGlobal.topics;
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

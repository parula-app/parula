<!-- Chooses one topic, e.g. for the topic view of Contacts -->
<select class="topic-dropdown" bind:value={selectedTopic}>
  {#each topics as topic (topic.id)}
    <option value={topic}>{"  ".repeat(topic.depth - 1)}{topic.name}</option>
  {/each}
</select>

<script lang="ts">
  import type { Topic } from "../../logic/Topic/Topic";
  import { rootTopic } from "../../logic/Topic/TopicAccounts";
  import { appGlobal } from "../../logic/app";

  /** in/out */
  export let selectedTopic: Topic;

  let allTopics = appGlobal.topics;
  /** In the order of the table of contents. Without the root, which is the user. */
  $: topics = $allTopics.hasItems ? rootTopic.descendants : [];
</script>

<style>
  select {
    border: none;
    color: inherit;
    background-color: transparent;
    overflow-x: hidden;
    text-overflow: ellipsis;
    max-width: 10em;
  }
</style>

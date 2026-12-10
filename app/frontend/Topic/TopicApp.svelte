<vbox class="topic-app" flex>
  <Splitter initialRightRatio={2} leftMinWidth={100} rightMinWidth={500} hasRight={!!$selectedTopic}>
    <TopicGraph bind:selectedTopic={$selectedTopic} highlightTopic={scrolledTopic} slot="left" />
    <TopicPage bind:topic={$selectedTopic} bind:scrolledTopic slot="right" />
  </Splitter>
</vbox>

<script lang="ts">
  import type { Topic } from "../../logic/Topic/Topic";
  import { selectedTopic } from "./selected";
  import TopicGraph from "./Graph/TopicGraphPane.svelte";
  import TopicPage from "./Page/TopicPage.svelte";
  import Splitter from "../Shared/Splitter.svelte";

  /** The subtopic that the page is scrolled to */
  let scrolledTopic: Topic | null = null;
</script>

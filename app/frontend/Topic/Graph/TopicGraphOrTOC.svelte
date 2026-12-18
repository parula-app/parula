<!-- The topic graph or the table of contents, as the user chose in the Topic app -->
<vbox class="topic-graph-or-toc" flex>
  {#if view == "graph"}
    <TopicGraph bind:selectedTopic {highlightTopic} />
  {:else}
    <Scroll>
      <vbox class="tree-branch">
        <TopicTreeBranch topic={rootTopic} bind:selectedTopic {highlightTopic} />
      </vbox>
    </Scroll>
  {/if}
</vbox>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { rootTopic } from "../../../logic/Topic/TopicAccounts";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import Scroll from "../../Shared/Scroll.svelte";
  import TopicGraph from "./TopicGraph.svelte";
  import TopicTreeBranch from "./TopicTreeBranch.svelte";

  /** in/out */
  export let selectedTopic = rootTopic;
  /** The subtopic that the page is scrolled to */
  export let highlightTopic: Topic | null = null;

  let viewSetting = getLocalStorage("topic.graphPane.view", "toc");
  $: view = $viewSetting.value;
</script>

<style>
  .tree-branch {
    padding: 6px 24px 6px 12px;
  }
</style>

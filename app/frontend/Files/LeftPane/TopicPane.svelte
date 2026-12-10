<vbox flex class="topic-file-pane">
  <TopicGraphOrTOC bind:selectedTopic={$selectedTopic} />
</vbox>

<script lang="ts">
  import { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import { selectedTopic, showSubtopics } from "../../Topic/selected";
  import TopicGraphOrTOC from "../../Topic/Graph/TopicGraphOrTOC.svelte";
  import { catchErrors } from "../../Util/error";
  import type { Collection } from "svelte-collections";

  /** The list of files and folders to show on the right pane
   * in/out only */
  export let listFiles: Collection<File>;
  export let listDirs: Collection<Directory>;

  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, catchErrors(() => showTopic($selectedTopic, !!$showSubtopics[TopicLinkType.File]));
  let lastTopic: Topic;
  /** @param withSubtopics Also the files and folders of the subtopics, like the topic page */
  async function showTopic(topic: Topic | null, withSubtopics: boolean) {
    lastTopic = topic;
    if (!topic) {
      return;
    }
    let items = await topic.linkTargets(TopicLinkType.File, withSubtopics);
    if (lastTopic != topic) { // User already clicked elsewhere.
      return;
    }
    listFiles = items.filterOnce(item => item instanceof File) as Collection<File>;
    listDirs = items.filterOnce(item => item instanceof Directory) as Collection<Directory>;
  }
</script>

<style>
  .topic-file-pane {
    margin-block-start: 8px;
  }
</style>

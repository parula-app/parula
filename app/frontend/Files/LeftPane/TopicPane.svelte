<vbox flex class="topic-file-pane">
  <TopicGraphOrTOC bind:selectedTopic={$selectedTopic} />
</vbox>

<script lang="ts">
  import { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import { TopicLinkTargets } from "../../../logic/Topic/TopicLinkTargets";
  import { selectedTopic } from "../../Topic/selected";
  import TopicGraphOrTOC from "../../Topic/Graph/TopicGraphOrTOC.svelte";
  import { catchErrors } from "../../Util/error";
  import { ArrayColl, type Collection } from "svelte-collections";

  /** The list of files and folders to show on the right pane
   * in/out only */
  export let listFiles: Collection<File>;
  export let listDirs: Collection<Directory>;

  /** Updated step by step, so that the previews of the files that stay don't load again */
  let files = new ArrayColl<File>();
  listFiles = files;
  let items = new TopicLinkTargets<File | Directory>(TopicLinkType.File);
  $: files.replaceAll($items.contents.filter(item => item instanceof File) as File[]);
  $: listDirs = $items.filterOnce(item => item instanceof Directory) as Collection<Directory>;
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, catchErrors(() => items.load($selectedTopic));
</script>

<style>
  .topic-file-pane {
    margin-block-start: 8px;
  }
</style>

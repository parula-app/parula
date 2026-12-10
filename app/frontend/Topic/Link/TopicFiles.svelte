<!-- The files and folders of the topic, in the view that the user chose in the Files app.
  `Scroll` in the list needs a height. -->
<TopicSection {topic} type={TopicLinkType.File} {app} bind:expanded {hasItems} let:links>
  {@const files = filesOf(links)}
  {@const dirs = dirsOf(links)}
  {#if links.length}
    <vbox class="files" style="height: {filesView == "gallery" ? 250 : Math.min(links.length, 8) * 24 + 40}px">
      {#if filesView == "gallery"}
        <Gallery {files} {dirs} onSelected={file => app.showTopic(topic, file)} />
      {:else}
        <FilesList {files} {dirs} onSelected={file => app.showTopic(topic, file)} />
      {/if}
    </vbox>
  {/if}
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType, type TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import TopicSection from "./TopicSection.svelte";
  import FilesList from "../../Files/FilesList/FilesList.svelte";
  import Gallery from "../../Files/Gallery/Gallery.svelte";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { ArrayColl } from "svelte-collections";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;

  const filesViewSetting = getLocalStorage("files.view", "table");
  $: filesView = $filesViewSetting.value;

  function filesOf(links: TopicLink[]): ArrayColl<File> {
    return new ArrayColl<File>(links.map(link => link.target).filter(target => target instanceof File));
  }

  function dirsOf(links: TopicLink[]): ArrayColl<Directory> {
    return new ArrayColl<Directory>(links.map(link => link.target).filter(target => target instanceof Directory));
  }
</script>

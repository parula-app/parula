<!-- In the view that the user chose in the Files app.
  `Scroll` in the list needs a height. -->
{#if links.length}
  <vbox class="files" style="height: {filesView == "gallery" ? 250 : Math.min(links.length, 8) * 24 + 40}px">
    {#if filesView == "gallery"}
      <Gallery {files} {dirs} />
    {:else}
      <FilesList {files} {dirs} />
    {/if}
  </vbox>
{/if}

<script lang="ts">
  import type { TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import FilesList from "../../Files/FilesList/FilesList.svelte";
  import Gallery from "../../Files/Gallery/Gallery.svelte";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { ArrayColl } from "svelte-collections";

  /** Links to files and folders that we found */
  export let links: TopicLink[];

  const filesViewSetting = getLocalStorage("files.view", "table");
  $: filesView = $filesViewSetting.value;

  $: files = new ArrayColl<File>(links.map(link => link.target).filter(target => target instanceof File));
  $: dirs = new ArrayColl<Directory>(links.map(link => link.target).filter(target => target instanceof Directory));
</script>

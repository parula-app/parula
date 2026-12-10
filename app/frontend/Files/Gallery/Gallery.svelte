<Scroll>
  <grid class="gallery">
    <FileOrDirTiles {files} {dirs} {onSelected} />
  </grid>
</Scroll>

<script lang="ts">
  import { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import FileOrDirTiles from "./FileOrDirTiles.svelte";
  import Scroll from "../../Shared/Scroll.svelte";
  import type { Collection } from "svelte-collections";

  export let files: Collection<File>;
  export let dirs: Collection<Directory>;
  /** After the user selected a file, e.g. to show it in the Files app */
  export let onSelected: (file: File) => void = null;
</script>

<style>
  .gallery {
    display: flex;
    flex-wrap: wrap;
    margin-inline-start: 12px;
  }
</style>

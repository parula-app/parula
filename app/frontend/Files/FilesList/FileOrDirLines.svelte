{#each $dirs?.each as dir (dir)}
  <DirectoryLine {dir} {indent} {onSelected} />
{/each}
<hbox class="separator" />
<hbox class="separator" />
<hbox class="separator" />
<hbox class="separator" />
{#each $files?.each as file (file)}
  <FileLine {file} {indent} {onSelected} />
{/each}

<script lang="ts">
  import { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import DirectoryLine from "./DirectoryLine.svelte";
  import FileLine from "./FileLine.svelte";
  import type { Collection } from "svelte-collections";

  export let files: Collection<File>;
  export let dirs: Collection<Directory>;
  export let indent = 0;
  export let onSelected: (file: File) => void = null;
</script>

<style>
  .separator {
    min-height: 8px;
  }
</style>

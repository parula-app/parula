<!-- Below the list of files, like the number of emails below the message list -->
<hbox class="footer font-smallest">
  <hbox class="count">
    {$t`${$subDirs.length + $files.length} files`}
  </hbox>
</hbox>

<script lang="ts">
  import type { Directory } from "../../../logic/Files/Directory";
  import { t } from "../../../l10n/l10n";

  export let dir: Directory;

  $: subDirs = dir.subDirs;
  $: files = dir.files;
</script>

<style>
  .footer {
    justify-content: end;
    padding: 6px 4px;
  }
  .count {
    padding-inline: 4px 8px;
    opacity: 70%;
  }
</style>

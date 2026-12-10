<!-- Who changed and created the topic, and when -->
<hbox class="footer font-smallest value">
  {#if $topic.lastMod}
    <hbox>{$topic.lastModBy ? $t`Changed ${getDateTimeString($topic.lastMod)} by ${$topic.lastModBy}` : $t`Changed ${getDateTimeString($topic.lastMod)}`}</hbox>
  {/if}
  {#if $topic.created}
    <hbox>{$topic.createdBy ? $t`Created ${getDateTimeString($topic.created)} by ${$topic.createdBy}` : $t`Created ${getDateTimeString($topic.created)}`}</hbox>
  {/if}
</hbox>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { getDateTimeString } from "../../../logic/util/date";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
</script>

<style>
  .footer {
    gap: 16px;
    margin-block: 40px 12px;
    padding-block-start: 12px;
    border-block-start: 1px solid var(--border);
  }
  /* The texts only, so that the line is the same as above the sections */
  .footer > hbox {
    opacity: 70%;
  }
</style>

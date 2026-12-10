<input type="url" bind:value={event.location} placeholder={$t`Location`} />

<script lang="ts">
  import type { CalEvent } from "../../../logic/Calendar/Event";
  import { t } from "../../../l10n/l10n";

  export let event: CalEvent;
</script>

<style>
  input {
    max-width: 40em;
  }
</style>

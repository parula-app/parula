<Clickable onClick={onOpen}>
  <vbox class="event" flex>
    <div class="title">
      {event.title}
    </div>
  </vbox>
</Clickable>

<script lang="ts">
  import type { CalEvent } from "../../../logic/Calendar/Event";
  import { openEvent } from "../../Calendar/open";
  import Clickable from "../../Shared/Clickable.svelte";

  export let event: CalEvent;

  function onOpen() {
    openEvent(event, false);
  }
</script>

<style>
  .title {
    font-weight: bold;
  }
</style>

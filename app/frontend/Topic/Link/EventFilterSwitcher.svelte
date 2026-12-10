<hbox class="event-filter-switcher">
  <IslandSwitcher>
    <Button label={$t`All`} onClick={() => { filter = EventFilter.All; }} selected={filter == EventFilter.All} />
    <Button label={$t`Upcoming`} onClick={() => { filter = EventFilter.Upcoming; }} selected={filter == EventFilter.Upcoming} />
    <Button label={$t`Past`} onClick={() => { filter = EventFilter.Past; }} selected={filter == EventFilter.Past} />
  </IslandSwitcher>
</hbox>

<script lang="ts" context="module">
  export enum EventFilter {
    All,
    /** Also the ongoing events */
    Upcoming,
    Past,
  }
</script>

<script lang="ts">
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import { t } from "../../../l10n/l10n";

  /** in/out */
  export let filter: EventFilter;
</script>

<style>
  .event-filter-switcher :global(button) {
    font-size: 12px;
    padding: 2px 10px;
  }
</style>

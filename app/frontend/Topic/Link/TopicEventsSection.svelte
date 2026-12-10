<!-- The events of the topic -->
<TopicSection {topic} type={TopicLinkType.Event} {app} bind:expanded {hasItems}
  addLabel={$t`New event`} onAdd={onNewEvent} let:links>
  <hbox class="event-filter" slot="header">
    <IslandSwitcher>
      <Button label={$t`All`} onClick={() => { eventFilter = "all"; }} selected={eventFilter == "all"} />
      <Button label={$t`Upcoming`} onClick={() => { eventFilter = "upcoming"; }} selected={eventFilter == "upcoming"} />
      <Button label={$t`Past`} onClick={() => { eventFilter = "past"; }} selected={eventFilter == "past"} />
    </IslandSwitcher>
  </hbox>
  <TopicEvents links={links as EventLink[]} filter={eventFilter} />
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { EventLink } from "../../../logic/Topic/Link/EventLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { createNewEvent } from "../../Calendar/event";
  import { appGlobal } from "../../../logic/app";
  import TopicSection from "../Page/TopicSection.svelte";
  import TopicEvents from "./TopicEvents.svelte";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import { showError } from "../../Util/error";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;

  let eventFilter: "all" | "upcoming" | "past" = "all";

  /** In the calendar of the same main account as the topics, if there is one */
  function onNewEvent() {
    let addTo = topic;
    let event = createNewEvent(appGlobal.calendars.find(calendar => calendar.mainAccount == topic.account.mainAccount), new Date(), false);
    // When the editor closes. Only then the event has its final UID, e.g. from an ActiveSync server.
    let unsubscribe = event.subscribe((edited, property) => {
      if (property != "unedited" || edited.unedited) {
        return;
      }
      unsubscribe();
      if (edited.calendar.events.contains(edited)) { // saved, not cancelled
        addTo.addLink(edited)
          .catch(showError);
      }
    });
  }
</script>

<style>
  .event-filter {
    margin-inline-start: 8px;
  }
  .event-filter :global(button) {
    font-size: 12px;
    padding: 2px 10px;
  }
</style>

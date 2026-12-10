<vbox class="topic-pane">
  <hbox class="header">
    <EventFilterSwitcher bind:filter />
    <hbox flex />
    <RoundButton
      label={$t`Topic`}
      icon={TopicIcon}
      iconSize="18px"
      padding="6px"
      selected={true}
      onClick={() => $selectedCalendarView = CalendarView.Calendars}
      />
  </hbox>
  <TopicGraphOrTOC bind:selectedTopic={$selectedTopic} />
</vbox>

<script lang="ts">
  import type { CalEvent } from "../../logic/Calendar/Event";
  import type { Topic } from "../../logic/Topic/Topic";
  import { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
  import { CalendarView, selectedCalendarView } from "./selected";
  import { selectedTopic } from "../Topic/selected";
  import { appGlobal } from "../../logic/app";
  import TopicGraphOrTOC from "../Topic/Graph/TopicGraphOrTOC.svelte";
  import TopicIcon from "../Topic/TopicIcon.svelte";
  import EventFilterSwitcher, { EventFilter } from "../Topic/Link/EventFilterSwitcher.svelte";
  import RoundButton from "../Shared/RoundButton.svelte";
  import { catchErrors } from "../Util/error";
  import { t } from "../../l10n/l10n";
  import { ArrayColl, type Collection } from "svelte-collections";

  /** out: The occurrences of the events of the selected topic and its subtopics */
  export let events: Collection<CalEvent>;

  let filter = EventFilter.All;
  let topicEvents = new ArrayColl<CalEvent>();
  $: events = occurrences(topicEvents, filter);
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, catchErrors(() => showTopic($selectedTopic));
  /** The events of the topic and its subtopics */
  async function showTopic(topic: Topic | null) {
    let found = topic ? await topic.linkTargets(TopicLinkType.Event, true) : new ArrayColl();
    if (topic != $selectedTopic) { // User already chose another topic
      return;
    }
    topicEvents = found as ArrayColl<CalEvent>;
  }

  /** Also in the calendars that the user switched off */
  function occurrences(topicEvents: ArrayColl<CalEvent>, filter: EventFilter): Collection<CalEvent> {
    let all = appGlobal.calendarEvents.filterObservable(event => topicEvents.contains(event.parentEvent ?? event));
    if (filter == EventFilter.Upcoming) {
      return all.filterObservable(event => event.isUpcoming());
    } else if (filter == EventFilter.Past) {
      return all.filterObservable(event => !event.isUpcoming()).sortBy(event => -event.startTime.getTime()); // The last one first
    }
    return all;
  }
</script>

<style>
  .topic-pane {
    width: 15em;
    border-inline-end: 1px solid var(--border);
  }
  .header {
    /* As high as the header of the calendar list */
    min-height: 60px;
    align-items: center;
    gap: 8px;
    padding-inline: 12px 8px;
  }
</style>

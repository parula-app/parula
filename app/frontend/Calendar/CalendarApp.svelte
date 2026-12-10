<vbox flex class="calendar-app">
  <hbox flex>
    {#if $selectedCalendarView == CalendarView.Topic}
      <vbox class="topic-pane">
        <hbox class="header">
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
    {:else if $isCalendarListOpen}
      <CalendarList {range} />
    {/if}
    <Splitter
      initialRightRatio={0.25}
      rightMinWidth={250}
      hasRight={!appGlobal.isMobile}
      >
      <vbox flex class="main" slot="left" class:mobile={$appGlobal.isMobile}>
        {#if $selectedCalendarView == CalendarView.Topic}
          <ListViewWithSearch events={topicOccurrences(topicEvents, eventFilter)}>
            <TitleBarLeft slot="top-left" />
            <hbox class="event-filter" slot="top-right">
              <EventFilterSwitcher bind:filter={eventFilter} />
            </hbox>
          </ListViewWithSearch>
        {:else}
          <MainView events={shownCalendarEvents} bind:start={$startDate} dateInterval={$dateIntervalSetting.value} {range}>
            <hbox slot="top-left">
              {#if !$appGlobal.isMobile}
                <TitleBarLeft />
              {/if}
            </hbox>
            <TitleBarRight bind:dateInterval={dateIntervalSetting.value} slot="top-right" />
          </MainView>
        {/if}
        {#if $noTitleBar && !$isCalendarListOpen}
          <hbox class="global-search">
            <SearchButton />
          </hbox>
        {/if}
      </vbox>
      <vbox flex class="sidebar" slot="right">
        {#if $selectedEvent && !appGlobal.isMobile}
          <ShowEvent event={$selectedEvent} />
        {:else}
          <!--<TaskList />-->
        {/if}
      </vbox>
    </Splitter>
  </hbox>
  {#if $appGlobal.isMobile}
    <CalendarViewBarM />
  {/if}
</vbox>

<script lang="ts">
  import { CalendarView, isCalendarListOpen, kDateIntervalViews, selectedCalendar, selectedCalendarView, selectedDate, selectedEvent, shownCalendarEvents, startDate, type DateInterval } from "./selected";
  import type { CalEvent } from "../../logic/Calendar/Event";
  import type { Topic } from "../../logic/Topic/Topic";
  import { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
  import { selectedTopic } from "../Topic/selected";
  import { hasTopicApp } from "../Topic/TopicMustangApp";
  import { CalendarRange } from "./CalendarRange";
  import { appGlobal } from "../../logic/app";
  import { noTitleBar } from "../MainWindow/Selected";
  import SearchButton from "../MainWindow/SearchButton.svelte";
  import CalendarList from "./CalendarList.svelte";
  import MainView from "./MainView.svelte";
  import ListViewWithSearch from "./ListView/ListViewWithSearch.svelte";
  import CalendarViewBarM from "./MonthView/CalenderViewBarM.svelte";
  import TitleBarLeft from "./TitleBarLeft.svelte";
  import TitleBarRight from "./TitleBarRight.svelte";
  import ShowEvent from "./DisplayEvent/ShowEvent.svelte";
  import TopicGraphOrTOC from "../Topic/Graph/TopicGraphOrTOC.svelte";
  import TopicIcon from "../Topic/TopicIcon.svelte";
  import EventFilterSwitcher, { EventFilter } from "../Topic/Link/EventFilterSwitcher.svelte";
  import RoundButton from "../Shared/RoundButton.svelte";
  import Splitter from "../Shared/Splitter.svelte";
  import { getLocalStorage } from "../Util/LocalStorage";
  import { catchErrors } from "../Util/error";
  import { t } from "../../l10n/l10n";
  import { ArrayColl, type Collection } from "svelte-collections";

  $: if (!$selectedCalendar) { $selectedCalendar = appGlobal.calendars.first; }

  let dateIntervalSetting = getLocalStorage("calendar.view", 2 as DateInterval);
  $: view = kDateIntervalViews[$dateIntervalSetting.value];
  $: range = new CalendarRange(view, view == "dual" ? $selectedDate : $startDate);

  /** Topic view */
  $: if (!$hasTopicApp && $selectedCalendarView == CalendarView.Topic) { $selectedCalendarView = CalendarView.Calendars; }
  let eventFilter = EventFilter.All;
  let topicEvents = new ArrayColl<CalEvent>();
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, $selectedCalendarView == CalendarView.Topic && catchErrors(() => showTopic($selectedTopic));
  /** The events of the topic and its subtopics */
  async function showTopic(topic: Topic | null) {
    let found = topic ? await topic.linkTargets(TopicLinkType.Event) : new ArrayColl();
    if (topic != $selectedTopic) { // User already chose another topic
      return;
    }
    topicEvents = found as ArrayColl<CalEvent>;
  }
  /** The occurrences of the topic's events, also in the calendars that the user switched off */
  function topicOccurrences(topicEvents: ArrayColl<CalEvent>, filter: EventFilter): Collection<CalEvent> {
    let occurrences = appGlobal.calendarEvents.filterObservable(event => topicEvents.contains(event.parentEvent ?? event));
    if (filter == EventFilter.Upcoming) {
      return occurrences.filterObservable(event => event.isUpcoming());
    } else if (filter == EventFilter.Past) {
      return occurrences.filterObservable(event => !event.isUpcoming()).sortBy(event => -event.startTime.getTime()); // The last one first
    }
    return occurrences;
  }
</script>

<style>
  .topic-pane {
    width: 15em;
    border-inline-end: 1px solid var(--border);
  }
  .topic-pane .header {
    /* As high as the header of the calendar list */
    min-height: 60px;
    align-items: center;
    justify-content: end;
    padding-inline-end: 8px;
  }
  .main {
    margin: 0px 16px 16px 16px;
  }
  .event-filter {
    margin: 12px;
  }
  .global-search {
    /* Below the calendar view, partly in the margin.
     * Over the view, it would cover events in the month view. */
    margin-block-end: -10px;
  }
  .main :global(.range-header) {
    height: 58px;
    align-items: center;
  }
  .main.mobile {
    margin-inline-end: 0px;
  }
  .main.mobile :global(.range-header) {
    height: 36px;
  }
</style>

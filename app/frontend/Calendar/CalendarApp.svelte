<vbox flex class="calendar-app">
  <hbox flex>
    {#if $selectedCalendarView == CalendarView.Topic}
      <vbox class="topic-pane">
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
        <MainView {events} bind:start={$startDate} dateInterval={$selectedCalendarView == CalendarView.Topic ? 0 : $dateIntervalSetting.value} {range}>
          <hbox slot="top-left">
            {#if !$appGlobal.isMobile}
              <TitleBarLeft />
            {/if}
          </hbox>
          <TitleBarRight bind:dateInterval={dateIntervalSetting.value} slot="top-right" />
        </MainView>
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
  import { selectedTopic, showSubtopics } from "../Topic/selected";
  import { CalendarRange } from "./CalendarRange";
  import { appGlobal } from "../../logic/app";
  import { noTitleBar } from "../MainWindow/Selected";
  import SearchButton from "../MainWindow/SearchButton.svelte";
  import CalendarList from "./CalendarList.svelte";
  import MainView from "./MainView.svelte";
  import CalendarViewBarM from "./MonthView/CalenderViewBarM.svelte";
  import TitleBarLeft from "./TitleBarLeft.svelte";
  import TitleBarRight from "./TitleBarRight.svelte";
  import ShowEvent from "./DisplayEvent/ShowEvent.svelte";
  import TopicGraphOrTOC from "../Topic/Graph/TopicGraphOrTOC.svelte";
  import Splitter from "../Shared/Splitter.svelte";
  import { getLocalStorage } from "../Util/LocalStorage";
  import { catchErrors } from "../Util/error";
  import { ArrayColl } from "svelte-collections";

  $: if (!$selectedCalendar) { $selectedCalendar = appGlobal.calendars.first; }

  let dateIntervalSetting = getLocalStorage("calendar.view", 2 as DateInterval);
  $: view = kDateIntervalViews[$dateIntervalSetting.value];
  $: range = new CalendarRange(view, view == "dual" ? $selectedDate : $startDate);

  /** Topic view: The occurrences of the events of the topic, in the List view */
  $: events = $selectedCalendarView == CalendarView.Topic
    ? shownCalendarEvents.filterObservable(event => topicEvents.contains(event.parentEvent ?? event))
    : shownCalendarEvents;
  let topicEvents = new ArrayColl<CalEvent>();
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, $selectedCalendarView == CalendarView.Topic && catchErrors(() => showTopic($selectedTopic, !!$showSubtopics[TopicLinkType.Event]));
  /** @param withSubtopics Also the events of the subtopics, like the topic page */
  async function showTopic(topic: Topic | null, withSubtopics: boolean) {
    let found = topic ? await topic.linkTargets(TopicLinkType.Event, withSubtopics) : new ArrayColl();
    if (topic != $selectedTopic) { // User already chose another topic
      return;
    }
    topicEvents = found as ArrayColl<CalEvent>;
  }
</script>

<style>
  .topic-pane {
    width: 15em;
    border-inline-end: 1px solid var(--border);
  }
  .main {
    margin: 0px 16px 16px 16px;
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

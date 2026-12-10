<vbox flex class="calendar-app">
  <hbox flex>
    {#if $selectedCalendarView == CalendarView.Topic}
      <TopicPane bind:events={topicEvents} />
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
          <ListViewWithSearch events={topicEvents}>
            <TitleBarLeft slot="top-left" />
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
  import { CalendarRange } from "./CalendarRange";
  import { appGlobal } from "../../logic/app";
  import { noTitleBar } from "../MainWindow/Selected";
  import SearchButton from "../MainWindow/SearchButton.svelte";
  import CalendarList from "./CalendarList.svelte";
  import MainView from "./MainView.svelte";
  import ListViewWithSearch from "./ListView/ListViewWithSearch.svelte";
  import TopicPane from "./TopicPane.svelte";
  import { hasTopicApp } from "../Topic/TopicMustangApp";
  import CalendarViewBarM from "./MonthView/CalenderViewBarM.svelte";
  import TitleBarLeft from "./TitleBarLeft.svelte";
  import TitleBarRight from "./TitleBarRight.svelte";
  import ShowEvent from "./DisplayEvent/ShowEvent.svelte";
  import Splitter from "../Shared/Splitter.svelte";
  import { getLocalStorage } from "../Util/LocalStorage";
  import type { Collection } from "svelte-collections";

  $: if (!$selectedCalendar) { $selectedCalendar = appGlobal.calendars.first; }

  let dateIntervalSetting = getLocalStorage("calendar.view", 2 as DateInterval);
  $: view = kDateIntervalViews[$dateIntervalSetting.value];
  $: range = new CalendarRange(view, view == "dual" ? $selectedDate : $startDate);
  $: if (!$hasTopicApp && $selectedCalendarView == CalendarView.Topic) { $selectedCalendarView = CalendarView.Calendars; }
  let topicEvents: Collection<CalEvent>;
</script>

<style>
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

<hbox class="title-bar">
  {#if $calendars.length > 1 && !$isCalendarListOpen && $selectedCalendarView != CalendarView.Topic}
    <ShowCalendarsButton />
  {/if}
  <RoundButton
    label={$t`Topic view`}
    icon={TopicIcon}
    iconSize="18px"
    padding="6px"
    selected={$selectedCalendarView == CalendarView.Topic}
    onClick={() => $selectedCalendarView = $selectedCalendarView != CalendarView.Topic ? CalendarView.Topic : CalendarView.Calendars}
    />
  {#if !$isCalendarListOpen || $selectedCalendarView == CalendarView.Topic}
    <NewEventButton />
  {/if}
</hbox>

<script lang="ts">
  import { CalendarView, isCalendarListOpen, selectedCalendarView } from "./selected";
  import { appGlobal } from "../../logic/app";
  import ShowCalendarsButton from "./ShowCalendarsButton.svelte";
  import NewEventButton from "./NewEventButton.svelte";
  import RoundButton from "../Shared/RoundButton.svelte";
  import TopicIcon from "../Topic/TopicIcon.svelte";
  import { t } from "../../l10n/l10n";

  let calendars = appGlobal.calendars;
</script>

<style>
  .title-bar {
    align-items: center;
    justify-content: center;
    margin: 4px;
  }
</style>

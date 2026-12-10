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
  {#each eventGroups(links as EventLink[], eventFilter) as group}
    {#if group.links.length}
      <hbox class="label font-smallest">{group.isPast ? $t`Past` : $t`Upcoming`}</hbox>
      <vbox class="events" class:past={group.isPast}>
        {#each group.links as link (link)}
          {@const event = link.target}
          <hbox class="event">
            <Clickable onClick={() => openEvent(event, false)}>
              <hbox class="row">
                <vbox class="day" style="--event-color: {event.color ?? event.calendar?.color}">
                  <hbox class="date">{dateString(event.startTime, group.isPast)}</hbox>
                  <hbox class="font-smallest">{event.startTime.toLocaleDateString(getDateTimeLocale(), { weekday: "short" })}</hbox>
                  {#if event.startTime.getFullYear() != new Date().getFullYear()}
                    <hbox class="font-smallest">{event.startTime.getFullYear()}</hbox>
                  {/if}
                </vbox>
                <span class="time">{event.allDay ? $t`All day` : getTimeString(event.startTime)}</span>
                <span class="title">{event.title}</span>
                <span class="participants font-small">{participantsSummary(event)}</span>
              </hbox>
            </Clickable>
            <Button plain
              label={$t`Remove from topic`}
              icon={RemoveIcon}
              iconOnly
              iconSize="12px"
              classes="remove"
              onClick={() => link.topic.removeLink(link)}
              />
          </hbox>
        {/each}
      </vbox>
    {/if}
  {/each}
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { EventLink } from "../../../logic/Topic/Link/EventLink";
  import type { CalEvent } from "../../../logic/Calendar/Event";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { createNewEvent } from "../../Calendar/event";
  import { openEvent } from "../../Calendar/open";
  import { appGlobal } from "../../../logic/app";
  import TopicSection from "./TopicSection.svelte";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Clickable from "../../Shared/Clickable.svelte";
  import Button from "../../Shared/Button.svelte";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { getTimeString } from "../../../logic/util/date";
  import { showError } from "../../Util/error";
  import { getDateTimeLocale, gt, t } from "../../../l10n/l10n";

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

  function eventGroups(links: EventLink[], filter: typeof eventFilter) {
    // Ongoing events count as upcoming. The next one first.
    let upcoming = links
      .filter(link => link.target.endTime.getTime() >= Date.now())
      .sort((a, b) => a.target.startTime.getTime() - b.target.startTime.getTime());
    // The last one first
    let past = links
      .filter(link => !upcoming.includes(link))
      .sort((a, b) => b.target.startTime.getTime() - a.target.startTime.getTime());
    return [
      { links: filter == "past" ? [] : upcoming, isPast: false },
      { links: filter == "upcoming" ? [] : past, isPast: true },
    ];
  }

  /** Upcoming events this month without the month */
  function dateString(date: Date, isPast: boolean): string {
    let now = new Date();
    let thisMonth = date.getMonth() == now.getMonth() && date.getFullYear() == now.getFullYear();
    return date.toLocaleDateString(getDateTimeLocale(), { day: "numeric", month: thisMonth && !isPast ? undefined : "short" });
  }

  function participantsSummary(event: CalEvent): string {
    let participants = event.participants.contents;
    return participants.length > 2
      ? gt`${participants.length} people`
      : participants.map(participant => participant.name || participant.emailAddress).join(", ");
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
  .label {
    text-transform: uppercase;
    font-weight: bold;
    opacity: 60%;
    margin-block: 4px;
  }
  .events {
    gap: 4px;
    margin-block-end: 8px;
  }
  .events.past {
    opacity: 70%;
  }
  .event {
    align-items: center;
    border-radius: 6px;
    background-color: var(--leftbar-bg);
  }
  .event:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .row {
    flex: 1;
    min-width: 0;
    align-items: baseline;
    gap: 12px;
  }
  .day {
    width: 56px;
    flex: none;
    align-self: stretch;
    align-items: center;
    /* For dates that wrap, e.g. "19. / Sept." */
    text-align: center;
    padding-block: 6px;
    border-radius: 6px 0px 0px 6px;
    background-color: var(--event-color, var(--selected-bg));
    color: lch(from var(--event-color, var(--selected-bg)) calc((49.44 - l) * infinity) 0 0);
  }
  .date, .time {
    font-weight: bold;
  }
  .time {
    flex: none;
  }
  /* The same as the date in `.day`, so that the time is on the line of the date */
  .time, .title, .participants {
    padding-block: 6px;
  }
  .title, .participants {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .title {
    flex: 1;
  }
  .participants {
    opacity: 70%;
  }
  .event:not(:hover) :global(.remove) {
    visibility: hidden;
  }
</style>

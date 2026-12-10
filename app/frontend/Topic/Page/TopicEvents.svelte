{#each groups as group}
  {#if group.links.length}
    <hbox class="label font-smallest">{group.label}</hbox>
    <vbox class="events" class:past={group.isPast}>
      {#each group.links as link (link)}
        {@const event = link.target as CalEvent}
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

<script lang="ts">
  import type { TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { CalEvent } from "../../../logic/Calendar/Event";
  import { openEvent } from "../../Calendar/open";
  import Clickable from "../../Shared/Clickable.svelte";
  import Button from "../../Shared/Button.svelte";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { getTimeString } from "../../../logic/util/date";
  import { getDateTimeLocale, gt, t } from "../../../l10n/l10n";

  /** Links to events that we found */
  export let links: TopicLink[];
  export let filter: "all" | "upcoming" | "past";

  /** Ongoing events count as upcoming. The next one first. */
  $: upcoming = links
    .filter(link => (link.target as CalEvent).endTime.getTime() >= Date.now())
    .sort((a, b) => (a.target as CalEvent).startTime.getTime() - (b.target as CalEvent).startTime.getTime());
  /** The last one first */
  $: past = links
    .filter(link => !upcoming.includes(link))
    .sort((a, b) => (b.target as CalEvent).startTime.getTime() - (a.target as CalEvent).startTime.getTime());
  $: groups = [
    { label: $t`Upcoming`, links: filter == "past" ? [] : upcoming, isPast: false },
    { label: $t`Past`, links: filter == "upcoming" ? [] : past, isPast: true },
  ];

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

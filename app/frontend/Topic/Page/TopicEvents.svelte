{#each groups as group}
  {#if group.links.length}
    <hbox class="label font-smallest">{group.label}</hbox>
    <vbox class="events" class:past={group.isPast}>
      {#each group.links as link (link)}
        {@const event = link.target as Event}
        <hbox class="event" style="--calendar-color: {event.calendar?.color}">
          <Clickable onClick={() => openEvent(event, false)}>
            <hbox class="row">
              <vbox class="day">
                <hbox class="font-smallest">{event.startTime.toLocaleDateString(getDateTimeLocale(), { weekday: "short" })}</hbox>
                <hbox class="date">{event.startTime.toLocaleDateString(getDateTimeLocale(), { day: "numeric", month: "short" })}</hbox>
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
  import type { Event } from "../../../logic/Calendar/Event";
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
    .filter(link => (link.target as Event).endTime.getTime() >= Date.now())
    .sort((a, b) => (a.target as Event).startTime.getTime() - (b.target as Event).startTime.getTime());
  /** The last one first */
  $: past = links
    .filter(link => !upcoming.includes(link))
    .sort((a, b) => (b.target as Event).startTime.getTime() - (a.target as Event).startTime.getTime());
  $: groups = [
    { label: $t`Upcoming`, links: filter == "past" ? [] : upcoming, isPast: false },
    { label: $t`Past`, links: filter == "upcoming" ? [] : past, isPast: true },
  ];

  function participantsSummary(event: Event): string {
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
    border-inline-start: 4px solid var(--calendar-color, var(--selected-bg));
    background-color: var(--leftbar-bg);
  }
  .event:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .row {
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 12px;
    padding: 6px 10px;
  }
  .day {
    width: 56px;
    flex: none;
  }
  .date, .time {
    font-weight: bold;
  }
  .time {
    flex: none;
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

<!-- A contact as a small business card -->
<hbox class="card">
  <Clickable onClick={() => openPersonFromOtherApp(person)}>
    <vbox class="details">
      <hbox class="name">{person.name}</hbox>
      {#if person.company}
        <hbox class="company">{person.company}</hbox>
      {/if}
      {#if person.emailAddresses.hasItems}
        <hbox class="entry"><MailIcon size="12px" /><span>{person.emailAddresses.first.value}</span></hbox>
      {/if}
      {#if person.phoneNumbers.hasItems}
        <hbox class="entry"><PhoneIcon size="12px" /><span>{person.phoneNumbers.first.value}</span></hbox>
      {/if}
    </vbox>
  </Clickable>
  <hbox class="top-right">
    <slot name="top-right" />
  </hbox>
</hbox>

<script lang="ts">
  import type { Person } from "../../../logic/Abstract/Person";
  import { openPersonFromOtherApp } from "../open";
  import Clickable from "../../Shared/Clickable.svelte";
  import MailIcon from "lucide-svelte/icons/mail";
  import PhoneIcon from "lucide-svelte/icons/phone";

  export let person: Person;
</script>

<style>
  .card {
    position: relative;
    border-radius: 8px;
    box-shadow: 0px 1px 4px rgba(var(--shadow-color), 15%);
  }
  .card:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .details {
    flex: 1;
    min-width: 0;
    padding: 8px 12px;
  }
  .name {
    font-weight: bold;
  }
  .company, .entry {
    font-size: 13px;
    opacity: 80%;
  }
  .entry {
    align-items: center;
    gap: 6px;
    margin-block-start: 2px;
  }
  .entry span {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .top-right {
    position: absolute;
    top: 2px;
    inset-inline-end: 2px;
  }
  /* Also while its menu is open */
  .card:not(:hover) .top-right:not(:has(:global(.popup))) {
    visibility: hidden;
  }
</style>

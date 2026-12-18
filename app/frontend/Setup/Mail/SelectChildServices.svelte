{#if page}
  <svelte:component this={page} bind:showPage={page} config={service}
    onCancel={() => page = null} />
{/if}

<script lang="ts">
  import type { MailAccount } from "../../../logic/Mail/MailAccount";
  import type { Account } from "../../../logic/Abstract/Account";
  import CalDAVSelectCalendar from "../Calendar/CalDAVSelectCalendar.svelte";
  import CardDAVSelectAddressbook from "../Contacts/CardDAVSelectAddressbook.svelte";

  /** in */
  export let config: MailAccount;
  export let onDone: () => void;

  let pages = [
    { service: config.setup?.calendar, page: CalDAVSelectCalendar },
    { service: config.setup?.addressbook, page: CardDAVSelectAddressbook },
  ].filter(next => next.service);
  let service: Account;
  let page: ConstructorOfATypedSvelteComponent | null = null;

  $: page, showNextPage();
  function showNextPage() {
    if (page) {
      return;
    }
    let next = pages.shift();
    if (!next) {
      onDone();
      return;
    }
    service = next.service;
    page = next.page;
  }
</script>

<!-- In the message list that the user chose in the Mail app.
  The message list needs a height.
  Without its keyboard shortcuts, because they work on the emails selected in the Mail app. -->
{#if links.length}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <vbox class="emails" style="height: {Math.min(links.length, 8) * (mailView == "vertical" ? 56 : 24) + 24}px"
    on:click={event => catchErrors(() => onOpenEMail(event))}
    on:keydown|capture|stopPropagation>
    {#if mailView == "widetable" || mailView == "3pane"}
      <TableMessageList messages={emails} bind:selectedMessage bind:selectedMessages />
    {:else}
      <VerticalMessageList messages={emails} bind:selectedMessage bind:selectedMessages />
    {/if}
  </vbox>
{/if}

<script lang="ts">
  import type { TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { EMail } from "../../../logic/Mail/EMail";
  import { openEMailMessage } from "../../Mail/open";
  import VerticalMessageList from "../../Mail/Vertical/VerticalMessageList.svelte";
  import TableMessageList from "../../Mail/3pane/TableMessageList.svelte";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { catchErrors } from "../../Util/error";
  import { ArrayColl } from "svelte-collections";
  import { tick } from "svelte";

  /** Links to emails that we found */
  export let links: TopicLink[];

  const mailViewSetting = getLocalStorage("mail.view", "vertical");
  $: mailView = $mailViewSetting.value;

  $: emails = new ArrayColl<EMail>(links.map(link => link.target as EMail));
  let selectedMessage: EMail;
  let selectedMessages = new ArrayColl<EMail>();

  async function onOpenEMail(event: MouseEvent) {
    if ((event.target as Element).closest("button")) {
      return; // e.g. the star of the email
    }
    await tick(); // the list selects the email first
    if (selectedMessage) {
      openEMailMessage(selectedMessage);
    }
  }
</script>

<style>
  .emails {
    border: 1px solid var(--border);
  }
</style>

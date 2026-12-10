<!-- The emails of the topic, in the message list that the user chose in the Mail app.
  The message list needs a height.
  Without its keyboard shortcuts, because they work on the emails selected in the Mail app. -->
<TopicSection {topic} type={TopicLinkType.EMail} {app} bind:expanded {hasItems} let:links>
  {@const emails = emailsOf(links as EMailLink[])}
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
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { EMailLink } from "../../../logic/Topic/Link/EMailLink";
  import type { EMail } from "../../../logic/Mail/EMail";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { openEMailMessage } from "../../Mail/open";
  import TopicSection from "./TopicSection.svelte";
  import VerticalMessageList from "../../Mail/Vertical/VerticalMessageList.svelte";
  import TableMessageList from "../../Mail/3pane/TableMessageList.svelte";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { catchErrors } from "../../Util/error";
  import { ArrayColl } from "svelte-collections";
  import { tick } from "svelte";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;

  const mailViewSetting = getLocalStorage("mail.view", "vertical");
  $: mailView = $mailViewSetting.value;

  function emailsOf(links: EMailLink[]): ArrayColl<EMail> {
    return new ArrayColl<EMail>(links.map(link => link.target));
  }

  /** With subtopics grouped, all lists share the selection */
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

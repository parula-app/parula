<!-- The contacts, events, files, emails and chat messages of the topic, a section per app -->
<vbox class="sections">
  <!-- Contacts also without items, for the button to add the first -->
  {#each kSections.filter(section => sections.includes(section) || section.type == TopicLinkType.Person) as section (section.type)}
    <vbox class="section" bind:this={sectionEs[section.type]}>
      <svelte:component this={section.section} {topic} app={section.app} hasItems={sections.includes(section)}
        bind:expanded={expanded[section.type]} />
    </vbox>
  {/each}
</vbox>

<script lang="ts" context="module">
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import { contactsMustangApp } from "../../Contacts/ContactsMustangApp";
  import { calendarMustangApp } from "../../Calendar/CalendarMustangApp";
  import { filesMustangApp } from "../../Files/FilesMustangApp";
  import { mailMustangApp } from "../../Mail/MailMustangApp";
  import { chatMustangApp } from "../../Chat/ChatMustangApp";
  import TopicPersons from "../Link/TopicPersons.svelte";
  import TopicEvents from "../Link/TopicEvents.svelte";
  import TopicFiles from "../Link/TopicFiles.svelte";
  import TopicEMails from "../Link/TopicEMails.svelte";
  import TopicChatMessages from "../Link/TopicChatMessages.svelte";

  /** In the order of the page */
  export const kSections = [
    { type: TopicLinkType.Person, app: contactsMustangApp, section: TopicPersons },
    { type: TopicLinkType.CalEvent, app: calendarMustangApp, section: TopicEvents },
    { type: TopicLinkType.File, app: filesMustangApp, section: TopicFiles },
    { type: TopicLinkType.EMail, app: mailMustangApp, section: TopicEMails },
    { type: TopicLinkType.ChatMessage, app: chatMustangApp, section: TopicChatMessages },
  ];
</script>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";

  export let topic: Topic;
  /** Those that this topic or its subtopics have items for */
  export let sections: typeof kSections;
  export let expanded: Record<string, boolean>;
  /** By `TopicLinkType`, for the scroll position */
  export let sectionEs: Record<string, HTMLElement>;
</script>

<style>
  /* The same line as above the `TopicFooter` */
  .sections {
    gap: 24px;
    margin-block-start: 40px;
    /* As much as between the section headers: the `gap` + the `margin-block-end` of the header */
    padding-block-start: 28px;
    border-block-start: 1px solid var(--border);
  }
  .section {
    scroll-margin-block-start: 40px;
  }
</style>

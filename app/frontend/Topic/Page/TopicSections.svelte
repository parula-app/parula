<!-- The contacts, events, files, emails and chat messages of the topic, a section per app -->
<vbox class="sections">
  <!-- Contacts also without items, for the button to add the first -->
  {#each kSections.filter(section => sections.includes(section) || section.type == TopicLinkType.Person) as section (section.type)}
    <vbox class="section" bind:this={sectionEs[section.type]}>
      <svelte:component this={section.component} {topic} app={section.app} hasItems={sections.includes(section)}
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
  import TopicPersonsSection from "../Link/TopicPersonsSection.svelte";
  import TopicEventsSection from "../Link/TopicEventsSection.svelte";
  import TopicFilesSection from "../Link/TopicFilesSection.svelte";
  import TopicEMailsSection from "../Link/TopicEMailsSection.svelte";
  import TopicChatMessagesSection from "../Link/TopicChatMessagesSection.svelte";

  /** In the order of the page */
  export const kSections = [
    { type: TopicLinkType.Person, app: contactsMustangApp, component: TopicPersonsSection },
    { type: TopicLinkType.Event, app: calendarMustangApp, component: TopicEventsSection },
    { type: TopicLinkType.File, app: filesMustangApp, component: TopicFilesSection },
    { type: TopicLinkType.EMail, app: mailMustangApp, component: TopicEMailsSection },
    { type: TopicLinkType.ChatMessage, app: chatMustangApp, component: TopicChatMessagesSection },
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
  /* The same line as above the footer of the `TopicPage` */
  .sections {
    gap: 24px;
    margin-block-start: 40px;
    padding-block-start: 12px;
    border-block-start: 1px solid var(--border);
  }
  .section {
    scroll-margin-block-start: 40px;
  }
</style>

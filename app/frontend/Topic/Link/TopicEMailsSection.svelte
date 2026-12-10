<!-- The emails of the topic -->
<TopicSection {topic} type={TopicLinkType.EMail} {app} bind:expanded {hasItems} let:links>
  <TopicEMails links={links as EMailLink[]} />
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { EMailLink } from "../../../logic/Topic/Link/EMailLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import TopicSection from "../Page/TopicSection.svelte";
  import TopicEMails from "./TopicEMails.svelte";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;
</script>

<!-- The contacts, events, files, emails or chat messages of the topic -->
<vbox class="topic-section">
  {#if hasItems}
    <hbox class="header">
      <Button plain
        label={app.name}
        icon={expanded ? CollapseIcon : ExpandIcon}
        classes="section-title"
        onClick={() => { expanded = !expanded; }}
        />
      {#if type == TopicLinkType.Event}
        <hbox class="event-filter">
          <IslandSwitcher>
            <Button label={$t`All`} onClick={() => { eventFilter = "all"; }} selected={eventFilter == "all"} />
            <Button label={$t`Upcoming`} onClick={() => { eventFilter = "upcoming"; }} selected={eventFilter == "upcoming"} />
            <Button label={$t`Past`} onClick={() => { eventFilter = "past"; }} selected={eventFilter == "past"} />
          </IslandSwitcher>
        </hbox>
      {/if}
      <hbox class="actions">
        {#if type == TopicLinkType.ChatMessage}
          <IslandSwitcher>
            <Button
              label={$t`Compact list`}
              icon={ListIcon}
              iconOnly
              onClick={() => { chatViewSetting.value = "list"; }}
              selected={$chatViewSetting.value == "list"}
              />
            <Button
              label={$t`Conversation`}
              icon={ConversationIcon}
              iconOnly
              onClick={() => { chatViewSetting.value = "conversation"; }}
              selected={$chatViewSetting.value == "conversation"}
              />
          </IslandSwitcher>
        {/if}
        {#if subtopics}
          <IslandSwitcher>
            <Button
              label={$t`By subtopic`}
              icon={GroupedIcon}
              iconOnly
              onClick={() => { subtopics = "grouped"; }}
              selected={subtopics == "grouped"}
              />
            <Button
              label={$t`One list`}
              icon={ListIcon}
              iconOnly
              onClick={() => { subtopics = "combined"; }}
              selected={subtopics == "combined"}
              />
          </IslandSwitcher>
        {/if}
        <Button plain
          label={$t`Also show the subtopics`}
          icon={SubtopicsIcon}
          iconOnly
          selected={!!subtopics}
          onClick={() => { subtopics = subtopics ? "" : "grouped"; }}
          />
        {#if type == TopicLinkType.Person || type == TopicLinkType.Event}
          <RoundButton
            icon={AddIcon}
            iconSize="10px"
            padding="3px"
            classes="small"
            label={type == TopicLinkType.Person ? $t`New contact` : $t`New event`}
            onClick={type == TopicLinkType.Person ? onNewPerson : onNewEvent}
            />
        {/if}
      </hbox>
    </hbox>
  {/if}
  {#if hasItems && expanded}
    {#each groups as group (group.topic)}
      {@const found = group.links.filter(link => link.target)}
      {#if group.topic != topic}
        <h4 class="subtopic">{group.topic.name}</h4>
      {/if}
      {#if type == TopicLinkType.Person}
        <TopicPersons links={found as PersonLink[]} />
      {:else if type == TopicLinkType.Event}
        <TopicEvents links={found as EventLink[]} filter={eventFilter} />
      {:else if type == TopicLinkType.File}
        <TopicFiles links={found as FileLink[]} />
      {:else if type == TopicLinkType.EMail}
        <TopicEMails links={found as EMailLink[]} />
      {:else}
        <TopicChatMessages links={found as ChatMessageLink[]} view={$chatViewSetting.value} />
      {/if}
      {#each group.links.filter(link => !link.target) as link (link)}
        <TopicLinkRow {link} />
      {/each}
    {/each}
  {/if}
  {#each newPersons as person (person)}
    <SmallNewPersonCard {person} {topic} onClose={() => { newPersons = newPersons.filter(other => other != person); }} />
  {/each}
  {#if !hasItems}
    <!-- Only for contacts, for the first one. Below the new contacts. -->
    <ExpanderButtons>
      {#key newPersons.length} <!-- The button comes back, for more contacts -->
        <ExpanderButton label={app.name} icon={app.icon} on:expand={onNewPerson} />
      {/key}
    </ExpanderButtons>
  {/if}
</vbox>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType, type TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { PersonLink } from "../../../logic/Topic/Link/PersonLink";
  import type { EventLink } from "../../../logic/Topic/Link/EventLink";
  import type { FileLink } from "../../../logic/Topic/Link/FileLink";
  import type { EMailLink } from "../../../logic/Topic/Link/EMailLink";
  import type { ChatMessageLink } from "../../../logic/Topic/Link/ChatMessageLink";
  import type { Person } from "../../../logic/Abstract/Person";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { createNewEvent } from "../../Calendar/event";
  import { appGlobal } from "../../../logic/app";
  import TopicPersons from "../Link/TopicPersons.svelte";
  import TopicEvents from "../Link/TopicEvents.svelte";
  import TopicFiles from "../Link/TopicFiles.svelte";
  import TopicEMails from "../Link/TopicEMails.svelte";
  import TopicChatMessages from "../Link/TopicChatMessages.svelte";
  import TopicLinkRow from "../Link/TopicLinkRow.svelte";
  import SmallNewPersonCard from "../../Contacts/Person/SmallNewPersonCard.svelte";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import ExpanderButtons from "../../Shared/ExpanderButtons.svelte";
  import ExpanderButton from "../../Shared/ExpanderButton.svelte";
  import Button from "../../Shared/Button.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import ExpandIcon from "lucide-svelte/icons/chevron-right";
  import CollapseIcon from "lucide-svelte/icons/chevron-down";
  import SubtopicsIcon from "lucide-svelte/icons/list-tree";
  import GroupedIcon from "lucide-svelte/icons/group";
  import ListIcon from "lucide-svelte/icons/list";
  import ConversationIcon from "lucide-svelte/icons/messages-square";
  import AddIcon from "lucide-svelte/icons/plus";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { showError } from "../../Util/error";
  import { assert } from "../../../logic/util/util";
  import { gt, t } from "../../../l10n/l10n";

  export let topic: Topic;
  export let type: TopicLinkType;
  /** Its name is the title of the section */
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  /** false: Without header, only the button to add a contact */
  export let hasItems = true;

  const chatViewSetting = getLocalStorage("topic.chat.view", "list");
  /** Also the links of the subtopics: with a header per subtopic, or all in one list */
  let subtopics: "" | "grouped" | "combined" = "";
  let eventFilter: "all" | "upcoming" | "past" = "all";
  /** Not saved yet. The user may fill in several at once. For `newPersonsTopic` only. */
  let newPersons: Person[] = [];
  let newPersonsTopic = topic;
  $: if (topic != newPersonsTopic) {
    newPersons = [];
    newPersonsTopic = topic;
  }
  let groups: { topic: Topic, links: TopicLink[] }[] = [];

  $: links = topic.links;
  $: $links && load(topic, subtopics)
    .catch(showError);
  async function load(loadingTopic: Topic, subtopics: string) {
    let topics = subtopics ? [loadingTopic, ...loadingTopic.descendants] : [loadingTopic];
    await Promise.all(topics.map(each => each.findLinkTargets(type)));
    if (loadingTopic != topic) {
      return;
    }
    let linksOf = (each: Topic) => each.links.contents.filter(link => link.isInSection(type));
    groups = (subtopics == "combined"
      ? [{ topic: loadingTopic, links: topics.flatMap(linksOf).filter((link, i, all) => all.findIndex(other => other.targetID == link.targetID) == i) }]
      : topics.map(each => ({ topic: each, links: linksOf(each) }))
    ).filter(group => group.links.length);
  }

  /** In the address book of the same main account as the topics, if there is one */
  function onNewPerson() {
    let addressbook = appGlobal.addressbooks.find(addressbook => addressbook.mainAccount == topic.account.mainAccount) ?? appGlobal.personalAddressbook;
    assert(addressbook, gt`Please add an address book first`);
    newPersons = [...newPersons, addressbook.newPerson()];
  }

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
</script>

<style>
  .header {
    align-items: center;
    gap: 4px;
    margin-block-end: 4px;
  }
  .header :global(.section-title) {
    font-size: 18px;
    font-weight: bold;
  }
  .actions {
    margin-inline-start: auto;
    align-items: center;
    gap: 4px;
  }
  /* Not higher than the header, so that the content does not move when the subtopics switch appears */
  .actions :global(.island button) {
    padding: 2px 6px;
  }
  @media (hover: hover) {
    .topic-section:not(:hover):not(:focus-within) .actions > :global(:not(.selected)) {
      visibility: hidden;
    }
  }
  .event-filter {
    margin-inline-start: 8px;
  }
  .event-filter :global(button) {
    font-size: 12px;
    padding: 2px 10px;
  }
  .subtopic {
    margin-block: 16px 4px;
    font-size: 14px;
    opacity: 70%;
  }
</style>

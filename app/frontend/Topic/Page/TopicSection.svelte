<!-- A section of the topic page: the header and the subtopics. A section per link type fills it, e.g. `TopicPersonsSection`. -->
<vbox class="topic-section">
  {#if hasItems}
    <hbox class="header">
      <Button plain
        label={app.name}
        icon={expanded ? CollapseIcon : ExpandIcon}
        classes="section-title"
        onClick={() => { expanded = !expanded; }}
        />
      <Button plain
        label={$t`Show in ${app.name}`}
        iconOnly
        onClick={onGoToApp}
        >
        <GoToApp slot="icon" {app} />
      </Button>
      <slot name="header" />
      <hbox class="actions">
        <slot name="actions" />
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
        {#if onAdd}
          <RoundButton
            icon={AddIcon}
            iconSize="10px"
            padding="3px"
            classes="small"
            label={addLabel}
            onClick={onAdd}
            />
        {/if}
      </hbox>
    </hbox>
  {/if}
  {#if hasItems && expanded}
    {#each groups as group (group.topic)}
      {#if group.topic != topic}
        <h4 class="subtopic" data-topic-id={group.topic.id}>{group.topic.name}</h4>
      {/if}
      <slot links={group.links.filter(link => link.target)} />
      {#each group.links.filter(link => !link.target) as link (link)}
        <TopicLinkRow {link} />
      {/each}
    {/each}
  {/if}
  <slot name="bottom" />
</vbox>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import type { TopicLink, TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { openApp } from "../../AppsBar/selectedApp";
  import TopicLinkRow from "../Link/TopicLinkRow.svelte";
  import GoToApp from "../../AppsBar/GoToApp.svelte";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import ExpandIcon from "lucide-svelte/icons/chevron-right";
  import CollapseIcon from "lucide-svelte/icons/chevron-down";
  import SubtopicsIcon from "lucide-svelte/icons/list-tree";
  import GroupedIcon from "lucide-svelte/icons/group";
  import ListIcon from "lucide-svelte/icons/list";
  import AddIcon from "lucide-svelte/icons/plus";
  import { showError } from "../../Util/error";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
  export let type: TopicLinkType;
  /** Its name is the title of the section */
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  /** false: Only the slot "bottom", e.g. the button to add a contact */
  export let hasItems = true;
  /** For the + in the header, e.g. "New contact" */
  export let addLabel: string = null;
  export let onAdd: () => void = null;

  /** Also the links of the subtopics: with a header per subtopic, or all in one list */
  let subtopics: "" | "grouped" | "combined" = "";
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

  /** The app shows only the items of this topic, and of the subtopics, if shown here */
  function onGoToApp() {
    openApp(app, { onlyTopic: topic, items: topic.linkTargets(type, !!subtopics) });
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
  .subtopic {
    margin-block: 16px 4px;
    font-size: 14px;
    opacity: 70%;
  }
</style>

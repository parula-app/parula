<!-- The keys typed in the search field must not reach the shortcuts of the app, e.g. Backspace would delete the email -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<vbox class="topic-picker" on:keydown|stopPropagation={event => catchErrors(() => onKey(event))}>
  <hbox class="header">
    <hbox class="icon"><TopicIcon size="20px" /></hbox>
    <hbox class="title">{!onChoose ? $t`Add to topic` : moving ? $t`Move to another topic` : $t`Add to my topics`}</hbox>
    <hbox class="search">
      <SearchField bind:searchTerm placeholder={$t`Find a topic`} autofocus={!appGlobal.isMobile} />
    </hbox>
    <Button plain
      label={$t`Close`}
      icon={CloseIcon}
      iconOnly
      onClick={onClose}
      />
  </hbox>
  <hbox class="main">
    <Splitter name="topic-picker" initialRightRatio={1.1} leftMinWidth={220} rightMinWidth={150}>
      <vbox class="list" slot="left" bind:this={listE}>
        <Scroll>
          {#if search}
            {#each found as topic (topic.id)}
              <TopicPickerRow {topic} path={breadcrumbs(topic.parent)} {...rowProps(topic, linkedTopics, selected, pinnedTopics)} />
            {:else}
              <hbox class="none">{$t`No topic called ${search}`}</hbox>
            {/each}
          {:else}
            {#if recentTopics.length}
              <hbox class="section-label font-small"><hbox class="line short" /><span>{$t`Recent`}</span><hbox class="line" /></hbox>
              {#each recentTopics as topic (topic.id)}
                <TopicPickerRow {topic} {...rowProps(topic, linkedTopics, selected, pinnedTopics)} />
              {/each}
            {/if}
            {#if pinnedTopics.length}
              <hbox class="section-label font-small"><hbox class="line short" /><span>{$t`Pinned`}</span><hbox class="line" /></hbox>
              {#each pinnedTopics as topic (topic.id)}
                <TopicPickerRow {topic} {...rowProps(topic, linkedTopics, selected, pinnedTopics)} />
              {/each}
            {/if}
            <!-- Like the rows of the topics -->
            <hbox class="all-topics" class:selected={selected == rootTopic}>
              <hbox class="chevron">
                <Button plain
                  label={allOpen ? $t`Hide all topics` : $t`Show all topics`}
                  icon={allOpen ? ExpandedIcon : CollapsedIcon}
                  iconOnly
                  onClick={() => { allOpen = !allOpen; }}
                  />
              </hbox>
              <!-- When moving, the root topic is a target, too -->
              <Clickable onClick={() => moving ? onSelect(rootTopic) : allOpen = !allOpen}>
                <hbox class="name">{$t`All topics`}</hbox>
              </Clickable>
            </hbox>
            {#if allOpen}
              {#each rows as row (row.topic?.id ?? "new")}
                {#if row.topic}
                  <TopicPickerRow topic={row.topic} depth={row.depth}
                    expanded={row.topic.children.hasItems ? expanded.has(row.topic) : null}
                    onToggle={() => onToggle(row.topic)}
                    {...rowProps(row.topic, linkedTopics, selected, pinnedTopics)}
                    linkedInside={!expanded.has(row.topic) && row.topic.descendants.some(topic => linkedTopics.includes(topic))}
                    />
                {:else}
                  <hbox class="new-topic" style="padding-inline-start: {row.depth * 20 + 32}px">
                    <!-- svelte-ignore a11y_autofocus -->
                    <input type="text" bind:value={newTopicName} autofocus
                      placeholder={$t`New topic in ${newTopic.parent.name}`}
                      on:keydown={event => catchErrors(() => onNewTopicKey(event))}
                      on:blur={() => catchErrors(onCreateTopic)} />
                  </hbox>
                {/if}
              {/each}
            {/if}
          {/if}
        </Scroll>
      </vbox>
      <vbox class="graph" slot="right">
        <!-- No new topics at the top, only sub-topics -->
        <TopicGraph bind:selectedTopic={selected} scale={0.8}
          onAdd={selected?.parent ? async parent => onNewTopic(parent, parent.children.length) : null} />
      </vbox>
    </Splitter>
  </hbox>
  <hbox class="footer">
    {#if onChoose && selected?.children.some(child => child.name == (moving?.name ?? name) && child != moving)}
      <hbox class="same-name font-small">
        <InfoIcon size="16px" />
        {$t`${selectedName} already has a topic called ${moving?.name ?? name}.`}
        {#if !moving || TopicImport.of(moving)}
          {$t`The shared one shows next to it.`}
        {/if}
      </hbox>
    {/if}
    {#if undo}
      <hbox class="undo">
        <hbox class="value">{undo.message}</hbox>
        <Button label={$t`Undo`} onClick={onUndo} />
      </hbox>
    {/if}
    <hbox flex />
    <Button
      label={$t`Cancel`}
      onClick={onClose}
      />
    {#if onChoose}
      <Button
        label={isChoosing ? (moving ? $t`Moving…` : $t`Adding…`) : !selected ? $t`Choose a topic` : moving ? $t`Move under ${selectedName}` : $t`Add under ${selected.name}`}
        classes="filled"
        disabled={!selected || !isOffered(selected) || isChoosing}
        onClick={() => onAdd(selected)}
        />
    {:else}
      <Button
        label={!selected ? $t`Choose a topic` : linkedTopics.includes(selected) ? $t`Already in ${selected.name}` : $t`Add to ${selected.name}`}
        classes="filled"
        disabled={!selected || linkedTopics.includes(selected) || !isOffered(selected)}
        onClick={() => onAdd(selected)}
        />
    {/if}
  </hbox>
</vbox>

<script lang="ts">
  import type { Topic, LinkTarget } from "../../../logic/Topic/Topic";
  import { topicLinksTo } from "../../../logic/Topic/Link/TopicLinks";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import { rootTopic } from "../../../logic/Topic/TopicAccounts";
  import { appGlobal } from "../../../logic/app";
  import TopicPickerRow from "./TopicPickerRow.svelte";
  import TopicGraph from "../Graph/TopicGraph.svelte";
  import TopicIcon from "../TopicIcon.svelte";
  import Splitter from "../../Shared/Splitter.svelte";
  import Scroll from "../../Shared/Scroll.svelte";
  import SearchField from "../../Shared/SearchField.svelte";
  import Button from "../../Shared/Button.svelte";
  import Clickable from "../../Shared/Clickable.svelte";
  import CollapsedIcon from "lucide-svelte/icons/chevron-right";
  import ExpandedIcon from "lucide-svelte/icons/chevron-down";
  import CloseIcon from "lucide-svelte/icons/x";
  import InfoIcon from "lucide-svelte/icons/info";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { onKeyEnter } from "../../Util/util";
  import { catchErrors, showError } from "../../Util/error";
  import { gt, t } from "../../../l10n/l10n";
  import { createEventDispatcher, tick } from "svelte";
  const dispatch = createEventDispatcher<{ close: void }>();

  /** The email, contact etc. that the user adds to topics, or removes from them. null with `onChoose`. */
  export let target: LinkTarget = null;
  /** Instead of adding `target`: The user chooses the parent topic for a topic, e.g. one that someone shared with him */
  export let onChoose: ((parent: Topic) => Promise<void>) | null = null;
  /** With `onChoose`: The topic that the user moves */
  export let moving: Topic | null = null;
  /** With `onChoose`, without `moving`: The name of the topic that the user adds */
  export let name = "";

  let searchTerm = "";
  let selected: Topic | null = null;
  /** The topics in the tree that show their sub-topics */
  let expanded = new Set<Topic>();
  /** Where the user types the name of a new topic */
  let newTopic: { parent: Topic, position: number } | null = null;
  let newTopicName = "";
  /** E.g. after a click on Remove */
  let undo: { message: string, action: () => Promise<void> } | null = null;
  let listE: HTMLElement;

  $: links = target && topicLinksTo(target);
  $: linkedTopics = $links?.contents.map(link => link.topic) ?? [];
  /** Lower case */
  $: search = searchTerm?.trim();
  let topics = appGlobal.topics;
  $: found = $topics && search ? rootTopic.descendants.filter(topic => topic.name.toLowerCase().includes(search) && isShown(topic)) : [];

  /** IDs of the topics that the user added something to last */
  const recentSetting = getLocalStorage<string[]>("topic.picker.recent", []);
  /** IDs of the topics that the user pinned at the top */
  const pinnedSetting = getLocalStorage<string[]>("topic.picker.pinned", []);
  $: pinnedTopics = $topics && $pinnedSetting.value.map(id => $topics.find(topic => topic.id == id)).filter(topic => topic && isShown(topic));
  $: recentTopics = $topics && $recentSetting.value.map(id => $topics.find(topic => topic.id == id)).filter(topic => topic && isShown(topic) && !pinnedTopics.includes(topic));
  /** Without recent and pinned topics, the tree is open */
  let allOpen = !recentSetting.value.length && !pinnedSetting.value.length;
  /** With `onChoose`: The topic used last */
  if (onChoose) {
    selected = $topics.find(topic => topic.id == recentSetting.value[0] && isShown(topic)) ?? null;
  }
  let isChoosing = false;
  /** "All topics" for the root topic */
  $: selectedName = selected == rootTopic ? gt`All topics` : selected?.name;

  /** Whether the user can add to this topic: Not to topics that others shared read-only.
   * With `onChoose`: not into topics that others shared, and not into the moved topic itself. */
  function isOffered(topic: Topic): boolean {
    let imp = TopicImport.of(topic);
    return onChoose
      ? !imp && topic != moving && !moving?.descendants.includes(topic)
      : !imp?.readonly;
  }

  /** With `onChoose`, only those where the topic can go */
  function isShown(topic: Topic): boolean {
    return !onChoose || isOffered(topic);
  }

  /** The topic tree, with the sub-topics of the expanded topics, and the field for a new topic */
  $: rows = $topics && allOpen && treeRows(rootTopic, 0, expanded, newTopic);
  function treeRows(parent: Topic, depth: number, expanded: Set<Topic>, newTopic: { parent: Topic, position: number } | null): { topic?: Topic, depth: number }[] {
    let rows: { topic?: Topic, depth: number }[] = [];
    let children = parent.children.contents;
    for (let i = 0; i <= children.length; i++) {
      if (newTopic?.parent == parent && newTopic.position == i) {
        rows.push({ depth });
      }
      if (children[i] && isShown(children[i])) {
        rows.push({ topic: children[i], depth });
        if (expanded.has(children[i]) || newTopic?.parent == children[i]) {
          rows.push(...treeRows(children[i], depth + 1, expanded, newTopic));
        }
      }
    }
    return rows;
  }

  /** What all rows have, apart from the tree */
  function rowProps(topic: Topic, linkedTopics: Topic[], selected: Topic, pinnedTopics: Topic[]) {
    return {
      selected: topic == selected,
      linked: linkedTopics.includes(topic),
      readonly: !isOffered(topic),
      addLabel: moving ? gt`Move` : null,
      pinned: pinnedTopics.includes(topic),
      onSelect: () => onSelect(topic),
      onAdd: () => onAdd(topic),
      onRemove: () => onRemove(topic),
      onPin: () => onPin(topic),
      onNewSubtopic: () => onNewTopic(topic, topic.children.length),
      // No new topics at the top, only sub-topics
      onNewBelow: topic.parent == rootTopic ? null : () => onNewTopic(topic.parent, topic.parent.children.indexOf(topic) + 1),
    };
  }

  /** E.g. "Work › Project › " */
  function breadcrumbs(parent: Topic): string {
    let names: string[] = [];
    for (let topic = parent; topic?.parent; topic = topic.parent) {
      names.unshift(topic.name + " › ");
    }
    return names.join("");
  }

  /** Also from the graph: The tree shows the topic and its sub-topics */
  $: selected && showInTree(selected)
    .catch(showError);
  async function showInTree(topic: Topic) {
    expanded = new Set([topic]);
    for (let parent = topic.parent; parent?.parent; parent = parent.parent) {
      expanded.add(parent);
    }
    allOpen = true;
    await tick();
    listE.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }

  function onSelect(topic: Topic) {
    selected = topic;
    searchTerm = "";
  }

  function onToggle(topic: Topic) {
    if (expanded.has(topic)) {
      expanded.delete(topic);
    } else {
      expanded.add(topic);
    }
    expanded = expanded;
  }

  async function onAdd(topic: Topic) {
    if (onChoose) {
      isChoosing = true;
      try {
        await onChoose(topic);
      } finally {
        isChoosing = false;
      }
      onClose();
    } else {
      onClose();
      await topic.addLink(target);
    }
    if (topic != rootTopic) { // It has no row
      recentSetting.value = [topic.id, ...recentSetting.value.filter(id => id != topic.id)].slice(0, 3);
    }
  }

  async function onRemove(topic: Topic) {
    await topic.removeLink($links.find(link => link.topic == topic));
    showUndo(gt`Removed from ${topic.name}`, () => topic.addLink(target));
  }

  function onPin(topic: Topic) {
    let pinned = pinnedSetting.value;
    if (!pinned.includes(topic.id)) {
      pinnedSetting.value = [...pinned, topic.id];
      return;
    }
    pinnedSetting.value = pinned.filter(id => id != topic.id);
    showUndo(gt`Unpinned ${topic.name}`, async () => {
      pinnedSetting.value = pinned;
    });
  }

  function showUndo(message: string, action: () => Promise<void>) {
    let shown = { message, action };
    undo = shown;
    setTimeout(() => {
      if (undo == shown) {
        undo = null;
      }
    }, 6000);
  }

  async function onUndo() {
    let action = undo.action;
    undo = null;
    await action();
  }

  function onNewTopic(parent: Topic, position: number) {
    newTopic = { parent, position };
    newTopicName = "";
    searchTerm = "";
    allOpen = true;
  }

  async function onNewTopicKey(event: KeyboardEvent) {
    if (event.key == "Escape") {
      event.stopPropagation();
      newTopic = null;
      return;
    }
    await onKeyEnter(event, onCreateTopic);
  }

  /** Also when the field loses the focus */
  async function onCreateTopic() {
    let name = newTopicName.trim();
    let creating = newTopic;
    newTopic = null;
    if (name && creating) {
      selected = await creating.parent.newChild(name, creating.position);
    }
  }

  async function onKey(event: KeyboardEvent) {
    if (event.key == "Escape") {
      onClose();
      return;
    }
    if (found.length && (event.target as HTMLInputElement).type == "search") {
      await onKeyEnter(event, () => onSelect(found[0]));
    }
  }

  function onClose() {
    dispatch("close");
  }
</script>

<style>
  .topic-picker {
    width: min(980px, 90vw);
    height: min(620px, 80vh);
    background-color: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: 0px 12px 40px rgba(var(--shadow-color), 20%);
  }
  .header {
    align-items: center;
    gap: 10px;
    padding: 10px 12px 10px 16px;
  }
  .icon {
    padding: 6px;
    border-radius: 8px;
    background-color: var(--offset-bg);
    color: var(--offset-fg);
  }
  .title {
    font-size: 18px;
    font-weight: bold;
    white-space: nowrap;
  }
  .search {
    flex: 1;
    justify-content: center;
  }
  .search :global(.search) {
    width: min(100%, 480px);
  }
  .main {
    flex: 1;
    min-height: 0;
    border-block: 1px solid var(--border);
  }
  .list {
    flex: 1;
    min-width: 0;
    padding: 4px 4px 4px 12px;
  }
  .section-label {
    align-items: center;
    gap: 8px;
    margin: 12px 8px 2px 0px;
  }
  .section-label span {
    opacity: 60%;
  }
  .section-label .line {
    flex: 1;
    height: 1px;
    background-color: var(--border);
  }
  /* Up to the chevrons of the rows. The text starts where the names of the topics start. */
  .section-label .line.short {
    flex: 0 0 28px;
  }
  .all-topics {
    align-items: center;
    margin-block-start: 8px;
    padding-block-start: 4px;
    border-block-start: 1px solid var(--border);
  }
  .all-topics.selected {
    background-color: var(--selected-bg);
    color: var(--selected-fg);
  }
  .all-topics .chevron {
    width: 32px;
    flex: none;
    justify-content: center;
  }
  .all-topics .name {
    flex: 1;
    padding-inline: 4px;
    cursor: pointer;
  }
  .new-topic {
    min-height: 32px;
    align-items: center;
  }
  .new-topic input {
    flex: 1;
    margin-inline-end: 8px;
  }
  .none {
    padding: 12px;
    opacity: 70%;
  }
  .graph {
    flex: 1;
    min-width: 0;
    background-color: var(--leftbar-bg);
    color: var(--leftbar-fg);
  }
  .footer {
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
  }
  .undo,
  .same-name {
    align-items: center;
    gap: 8px;
  }
</style>

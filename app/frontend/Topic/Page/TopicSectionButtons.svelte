<!-- A button per section of the topic page, which scrolls to it -->
<hbox class="section-buttons" bind:this={sectionButtonsE}>
  <Button
    label={$t`Notes`}
    icon={NotesIcon}
    iconSize="14px"
    selected={currentSection == "notes"}
    onClick={() => onSectionButton("notes")}
    />
  {#each sections as section (section.type)}
    <Button
      label={section.app.name}
      icon={section.app.icon}
      iconSize="14px"
      selected={currentSection == section.type}
      onClick={() => onSectionButton(section.type)}
      />
  {/each}
  <Button
    label={allExpanded ? $t`Collapse all` : $t`Expand all`}
    icon={allExpanded ? CollapseAllIcon : ExpandAllIcon}
    iconSize="14px"
    iconOnly
    classes="expand-all"
    onClick={onExpandAll}
    />
</hbox>

<script lang="ts">
  import { kSections } from "./TopicSections.svelte";
  import Button from "../../Shared/Button.svelte";
  import NotesIcon from "lucide-svelte/icons/notebook-text";
  import ExpandAllIcon from "lucide-svelte/icons/chevron-down";
  import CollapseAllIcon from "lucide-svelte/icons/chevron-up";
  import { t } from "../../../l10n/l10n";

  /** Those that the topic or its subtopics have items for */
  export let sections: typeof kSections;
  export let expanded: Record<string, boolean>;
  /** "notes" or the `TopicLinkType` of the section */
  export let currentSection: string;
  export let onSectionButton: (section: string) => Promise<void>;
  export let sectionButtonsE: HTMLElement;

  $: allExpanded = sections.every(section => expanded[section.type]);

  function onExpandAll() {
    expanded = Object.fromEntries(kSections.map(section => [section.type, !allExpanded]));
  }
</script>

<style>
  .section-buttons {
    position: sticky;
    top: 0;
    z-index: 1;
    gap: 6px;
    padding: 8px 4px;
    overflow-x: auto;
    scrollbar-width: none;
    background-color: var(--main-bg);
    border-block-end: 1px solid var(--border);
  }
  .section-buttons :global(button) {
    flex: none;
    font-size: 12px;
    padding: 2px 10px;
    border: none;
    box-shadow: 0px 1px 3px rgba(var(--shadow-color), 20%);
  }
  .section-buttons :global(.expand-all) {
    padding: 3px;
  }

  /* As high as in Parula, not the 32px of the Lookout buttons */
  :global(.lookout-window) .section-buttons :global(button) {
    min-height: auto;
  }
</style>

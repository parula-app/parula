<IslandSwitcher faint={active == SearchView.Folder}>
  <Button
    label={$t`Folders`}
    icon={FolderIcon}
    iconOnly
    iconSize="16px"
    onClick={() => active = SearchView.Folder}
    selected={active == SearchView.Folder}
    />
  <Button
    label={$t`Persons`}
    icon={PersonIcon}
    classes="vertical"
    iconSize="16px"
    iconOnly={active != SearchView.Person}
    onClick={() => active = SearchView.Person}
    selected={active == SearchView.Person}
    />
  {#if $hasTopicApp}
    <Button
      label={$t`Topic`}
      icon={TopicIcon}
      iconSize="16px"
      iconOnly={active != SearchView.Topic}
      onClick={() => active = SearchView.Topic}
      selected={active == SearchView.Topic}
      />
  {/if}
  <Button
    label={$t`Search`}
    icon={SearchIcon}
    iconSize="16px"
    iconOnly={active != SearchView.Search}
    onClick={() => active = SearchView.Search}
    selected={active == SearchView.Search}
    />
</IslandSwitcher>

<script lang="ts" context="module">
  export enum SearchView {
    Folder,
    Person,
    Topic,
    Search,
  }
</script>

<script lang="ts">
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import FolderIcon from "lucide-svelte/icons/folder";
  import PersonIcon from "lucide-svelte/icons/user";
  import SearchIcon from "lucide-svelte/icons/search";
  import TopicIcon from "../../Topic/TopicIcon.svelte";
  import { hasTopicApp } from "../../Topic/TopicMustangApp";
  import { t } from "../../../l10n/l10n";

  /** in/out */
  export let active: SearchView;
</script>

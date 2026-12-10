<!-- Contacts as business cards -->
<grid class="cards">
  {#each sortedLinks as link (link)}
    <SmallPersonCard person={link.target as Person}>
      <ButtonMenu buttonIcon={DeleteIcon} label={$t`Remove`} slot="top-right">
        <MenuItem
          label={$t`Remove from topic`}
          icon={RemoveIcon}
          onClick={() => link.topic.removeLink(link)}
          />
        <MenuItem
          label={$t`Delete contact from addressbook`}
          icon={DeleteIcon}
          classes="danger"
          onClick={() => onDelete(link)}
          />
      </ButtonMenu>
    </SmallPersonCard>
  {/each}
</grid>

<script lang="ts">
  import type { TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { Person } from "../../../logic/Abstract/Person";
  import SmallPersonCard from "../../Contacts/Person/SmallPersonCard.svelte";
  import ButtonMenu from "../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../Shared/Menu/MenuItem.svelte";
  import RemoveIcon from "lucide-svelte/icons/x";
  import DeleteIcon from "lucide-svelte/icons/trash-2";
  import { t } from "../../../l10n/l10n";

  /** Links to contacts that we found */
  export let links: TopicLink[];

  $: sortedLinks = links.toSorted((a, b) => (a.target as Person).name.localeCompare((b.target as Person).name));

  async function onDelete(link: TopicLink) {
    await (link.target as Person).deleteIt();
    // Do not leave it as "not found"
    await link.topic.removeLink(link);
  }
</script>

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 8px;
  }
</style>

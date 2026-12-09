<!-- Contacts as business cards -->
<grid class="cards">
  {#each sortedLinks as link (link)}
    {@const person = link.target as Person}
    <hbox class="card">
      <Clickable onClick={() => openPersonFromOtherApp(person)}>
        <vbox class="details">
          <hbox class="name">{person.name}</hbox>
          {#if person.company}
            <hbox class="company">{person.company}</hbox>
          {/if}
          {#if person.emailAddresses.hasItems}
            <hbox class="entry"><MailIcon size="12px" /><span>{person.emailAddresses.first.value}</span></hbox>
          {/if}
          {#if person.phoneNumbers.hasItems}
            <hbox class="entry"><PhoneIcon size="12px" /><span>{person.phoneNumbers.first.value}</span></hbox>
          {/if}
        </vbox>
      </Clickable>
      <hbox class="remove">
        <ButtonMenu buttonIcon={DeleteIcon} label={$t`Remove`}>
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
      </hbox>
    </hbox>
  {/each}
</grid>

<script lang="ts">
  import type { TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { Person } from "../../../logic/Abstract/Person";
  import { openPersonFromOtherApp } from "../../Contacts/open";
  import Clickable from "../../Shared/Clickable.svelte";
  import ButtonMenu from "../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../Shared/Menu/MenuItem.svelte";
  import MailIcon from "lucide-svelte/icons/mail";
  import PhoneIcon from "lucide-svelte/icons/phone";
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
  .card {
    position: relative;
    border-radius: 8px;
    box-shadow: 0px 1px 4px rgba(var(--shadow-color), 15%);
  }
  .card:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .details {
    flex: 1;
    min-width: 0;
    padding: 8px 12px;
  }
  .name {
    font-weight: bold;
  }
  .company, .entry {
    font-size: 13px;
    opacity: 80%;
  }
  .entry {
    align-items: center;
    gap: 6px;
    margin-block-start: 2px;
  }
  .entry span {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .remove {
    position: absolute;
    top: 2px;
    inset-inline-end: 2px;
  }
  /* Also while its menu is open */
  .card:not(:hover) .remove:not(:has(:global(.popup))) {
    visibility: hidden;
  }
</style>

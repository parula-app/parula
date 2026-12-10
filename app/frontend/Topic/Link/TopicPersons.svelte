<!-- The contacts of the topic as business cards, and new ones that the user fills in -->
<TopicSection {topic} type={TopicLinkType.Person} {app} bind:expanded {hasItems}
  addLabel={$t`New contact`} onAdd={onOpenNewPerson} let:links>
  <grid class="cards">
    {#each sortByName(links as PersonLink[]) as link (link)}
      <SmallPersonCard person={link.target} onClick={() => app.showTopic(topic, link.target)}>
        <ButtonMenu buttonIcon={DeleteIcon} label={$t`Remove`} slot="top-right">
          {#if !TopicImport.of(link.topic)?.readonly}
            <MenuItem
              label={$t`Remove from topic`}
              icon={RemoveIcon}
              onClick={() => link.topic.removeLink(link)}
              />
          {/if}
          {#if link.target.addressbook} <!-- Not a contact from a shared topic -->
            <MenuItem
              label={$t`Delete contact from addressbook`}
              icon={DeleteIcon}
              classes="danger"
              onClick={() => onDelete(link)}
              />
          {/if}
        </ButtonMenu>
      </SmallPersonCard>
    {/each}
  </grid>
  <svelte:fragment slot="bottom">
    {#each newPersons as person (person)}
      <SmallNewPersonCard {person} on:save={event => catchErrors(() => onSaveNewPerson(event.detail))}
        onClose={() => onCloseNewPerson(person)} />
    {/each}
    {#if !hasItems}
      <!-- For the first contact. Below the new contacts. -->
      <ExpanderButtons>
        {#key newPersons.length} <!-- The button comes back, for more contacts -->
          <ExpanderButton label={app.name} icon={app.icon} on:expand={onOpenNewPerson} />
        {/key}
      </ExpanderButtons>
    {/if}
  </svelte:fragment>
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { PersonLink } from "../../../logic/Topic/Link/PersonLink";
  import type { Person } from "../../../logic/Abstract/Person";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { appGlobal } from "../../../logic/app";
  import TopicSection from "./TopicSection.svelte";
  import SmallPersonCard from "../../Contacts/SmallCard/Person.svelte";
  import SmallNewPersonCard from "../../Contacts/SmallCard/NewPerson.svelte";
  import ButtonMenu from "../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../Shared/Menu/MenuItem.svelte";
  import ExpanderButtons from "../../Shared/ExpanderButtons.svelte";
  import ExpanderButton from "../../Shared/ExpanderButton.svelte";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import DeleteIcon from "lucide-svelte/icons/trash-2";
  import { assert } from "../../../logic/util/util";
  import { catchErrors } from "../../Util/error";
  import { gt, t } from "../../../l10n/l10n";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  /** false: Without header, only the button to add a contact */
  export let hasItems = true;

  /** Not saved yet. The user may fill in several at once. For `newPersonsTopic` only. */
  let newPersons: Person[] = [];
  let newPersonsTopic = topic;
  $: if (topic != newPersonsTopic) {
    newPersons = [];
    newPersonsTopic = topic;
  }

  function sortByName(links: PersonLink[]): PersonLink[] {
    return links.toSorted((a, b) => a.target.name.localeCompare(b.target.name));
  }

  /** In the address book of the same main account as the topics, if there is one */
  function onOpenNewPerson() {
    let addressbook = appGlobal.addressbooks.find(addressbook => addressbook.mainAccount == topic.account.mainAccount) ?? appGlobal.personalAddressbook;
    assert(addressbook, gt`Please add an address book first`);
    newPersons = [...newPersons, addressbook.newPerson()];
  }

  async function onSaveNewPerson(person: Person) {
    await topic.addLink(person);
  }

  function onCloseNewPerson(person: Person) {
    newPersons = newPersons.filter(other => other != person);
  }

  async function onDelete(link: PersonLink) {
    await link.target.deleteIt();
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

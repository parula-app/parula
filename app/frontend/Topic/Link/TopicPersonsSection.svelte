<!-- The contacts of the topic, and new ones that the user fills in -->
<TopicSection {topic} type={TopicLinkType.Person} {app} bind:expanded {hasItems}
  addLabel={$t`New contact`} onAdd={onNewPerson} let:links>
  <TopicPersons links={links as PersonLink[]} />
  <svelte:fragment slot="bottom">
    {#each newPersons as person (person)}
      <SmallNewPersonCard {person} on:save={event => catchErrors(() => topic.addLink(event.detail))}
        onClose={() => { newPersons = newPersons.filter(other => other != person); }} />
    {/each}
    {#if !hasItems}
      <!-- For the first contact. Below the new contacts. -->
      <ExpanderButtons>
        {#key newPersons.length} <!-- The button comes back, for more contacts -->
          <ExpanderButton label={app.name} icon={app.icon} on:expand={onNewPerson} />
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
  import TopicPersons from "./TopicPersons.svelte";
  import SmallNewPersonCard from "../../Contacts/Person/SmallNewPersonCard.svelte";
  import ExpanderButtons from "../../Shared/ExpanderButtons.svelte";
  import ExpanderButton from "../../Shared/ExpanderButton.svelte";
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

  /** In the address book of the same main account as the topics, if there is one */
  function onNewPerson() {
    let addressbook = appGlobal.addressbooks.find(addressbook => addressbook.mainAccount == topic.account.mainAccount) ?? appGlobal.personalAddressbook;
    assert(addressbook, gt`Please add an address book first`);
    newPersons = [...newPersons, addressbook.newPerson()];
  }
</script>

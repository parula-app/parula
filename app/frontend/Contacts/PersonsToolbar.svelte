<hbox class="persons-toolbar window-drag">
  {#if $hasTopicApp && !appGlobal.isMobile} <!-- `PersonsM` has no topic view -->
    <IslandSwitcher faint={$selectedContactsView == ContactsView.Addressbooks}>
      <Button
        label={$t`Address books`}
        icon={AddressbookIcon}
        iconOnly
        onClick={() => $selectedContactsView = ContactsView.Addressbooks}
        selected={$selectedContactsView == ContactsView.Addressbooks}
        />
      <Button
        label={$t`Topic`}
        icon={TopicIcon}
        iconOnly={$selectedContactsView != ContactsView.Topic}
        onClick={() => $selectedContactsView = ContactsView.Topic}
        selected={$selectedContactsView == ContactsView.Topic}
        />
    </IslandSwitcher>
  {/if}
  <vbox class="dropdown">
    {#if $selectedContactsView == ContactsView.Topic}
      <TopicDropDown bind:selectedTopic={$selectedTopic} />
    {:else}
      <AccountDropDown
        bind:selectedAccount={selectedAddressbook}
        accounts={appGlobal.addressbooks}
        showAllOption={true}
        filterByWorkspace={true}
        icon={AddressbookIcon}
        iconSize="20px"
        />
    {/if}
  </vbox>
  <hbox flex />
  <hbox class="buttons">
    {#if $selectedContactsView != ContactsView.Topic} <!-- It syncs the address book of the dropdown -->
      <RoundButton
        label={$t`Sync from server`}
        icon={SyncIcon}
        iconSize="12px" padding="4px" classes="sync small" border={false}
        onClick={sync}
        disabled={!$selectedAddressbook?.canSync}
        />
    {/if}
    <RoundButton
      label={$t`New contact`}
      icon={NewContactIcon}
      iconSize="22px" padding="9px" classes="large create"
      onClick={addPerson}
      />
  </hbox>
</hbox>
{#if $newPerson}
  <hbox class="new-person" class:selected={$selectedPerson == $newPerson}>
    <PersonLine person={$newPerson} {pictureSize} placeholder={$t`New contact`}
      on:click={() => $selectedPerson = $newPerson}>
      <SparklesIcon size={pictureSize} slot="icon" />
    </PersonLine>
    <Button
      label={$t`Cancel`}
      icon={CancelIcon}
      iconOnly plain
      onClick={discardNewPerson}
      />
  </hbox>
{/if}

<script lang="ts">
  import type { Person } from "../../logic/Abstract/Person";
  import { ContactsView, newPerson, selectedContactsView, selectedPerson } from "./Person/Selected";
  import type { Topic } from "../../logic/Topic/Topic";
  import { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
  import { selectedTopic } from "../Topic/selected";
  import { discardNewPerson } from "./open";
  import type { Addressbook } from "../../logic/Contacts/Addressbook";
  import { appGlobal } from "../../logic/app";
  import PersonLine from "./Person/PersonLine.svelte";
  import AccountDropDown from "../Shared/AccountDropDown.svelte";
  import TopicDropDown from "../Topic/TopicDropDown.svelte";
  import TopicIcon from "../Topic/TopicIcon.svelte";
  import { hasTopicApp } from "../Topic/TopicMustangApp";
  import IslandSwitcher from "../Shared/IslandSwitcher.svelte";
  import RoundButton from "../Shared/RoundButton.svelte";
  import Button from "../Shared/Button.svelte";
  import NewContactIcon from "lucide-svelte/icons/plus";
  import CancelIcon from "lucide-svelte/icons/x";
  import SyncIcon from "lucide-svelte/icons/refresh-cw";
  import AddressbookIcon from "lucide-svelte/icons/book-user";
  import SparklesIcon from "lucide-svelte/icons/sparkles";
  import { assert } from "../../logic/util/util";
  import { catchErrors } from "../Util/error";
  import { ArrayColl, type Collection } from "svelte-collections";
  import { t } from "../../l10n/l10n";

  /** in */
  export let persons: Collection<Person>;
  /** in/out */
  export let selectedAddressbook: Addressbook;
  /** out: The contacts of the selected topic and its subtopics */
  export let topicPersons = new ArrayColl<Person>();

  let pictureSize = appGlobal.isMobile ? 32 : 20;

  $: if (!$hasTopicApp && $selectedContactsView == ContactsView.Topic) { $selectedContactsView = ContactsView.Addressbooks; }
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, $selectedContactsView == ContactsView.Topic && catchErrors(() => showTopic($selectedTopic));
  async function showTopic(topic: Topic | null) {
    let found = topic ? await topic.linkTargets(TopicLinkType.Person, true) : new ArrayColl();
    if (topic != $selectedTopic) { // User already chose another topic
      return;
    }
    topicPersons = found as ArrayColl<Person>;
  }

  function addPerson() {
    let addressbook = selectedAddressbook ?? appGlobal.addressbooks.first;
    assert(addressbook, $t`Please add an addressbook first`);
    //assert(persons instanceof ArrayColl, "Please exit the search before adding a person");
    if (!$newPerson) {
      $newPerson = addressbook.newPerson();
      $newPerson.name = "";
      $newPerson.addressbook = addressbook;
    }
    $selectedPerson = $newPerson;
  }

  async function sync() {
    let ab = $selectedAddressbook;
    assert(ab?.canSync, "Cannot sync " + ab.protocol);
    if (!ab.isLoggedIn) {
      await ab.login(true);
    }
    await ab.listContacts();
  }
</script>

<style>
  .persons-toolbar {
    margin: 10px 12px 10px 16px;
    align-items: center;
  }
  .dropdown {
    margin-block: auto; /* v-center */
    margin-inline-start: 4px;
    min-width: 0; /* A long name gets cut, not the buttons at the right */
  }
  .dropdown :global(select) {
    min-width: 0;
  }
  .dropdown :global(.icon) {
    margin-inline-end: 4px;
  }
  .buttons {
    align-items: center;
  }
  .buttons :global(.button) {
    margin-left: 6px;
  }
  .buttons :global(.button.disabled) {
    opacity: 10%;
  }
  .new-person {
    margin-block-end: 10px;
  }
  .new-person.selected {
    background-color: var(--selected-bg);
  }
</style>

<!-- A new contact, which the user fills in here. Saving adds it to the address book and to the topic. -->
<vbox class="new-person">
  <input type="text" bind:value={person.name} placeholder={$t`First name Last name`} class="name" />
  <input type="email" bind:value={emailAddress} placeholder={$t`Email address`} />
  {#if showPhone}
    <input type="tel" bind:value={phoneNumber} placeholder={$t`Phone number`} />
  {/if}
  {#if showCompany}
    <input type="text" bind:value={person.company} placeholder={$t`Company`} />
  {/if}
  {#if showPosition}
    <input type="text" bind:value={person.position} placeholder={$t`Position`} />
  {/if}
  {#if showURL}
    <input type="url" bind:value={url} placeholder={$t`Website`} />
  {/if}
  {#if showNotes}
    <textarea bind:value={person.notes} placeholder={$t`Notes`} />
  {/if}
  <ExpanderButtons>
    <ExpanderButton bind:expanded={showPhone} label={$t`Phone`} icon={PhoneIcon} />
    <ExpanderButton bind:expanded={showCompany} label={$t`Company`} icon={CompanyIcon} />
    <ExpanderButton bind:expanded={showPosition} label={$t`Position`} icon={PositionIcon} />
    <ExpanderButton bind:expanded={showURL} label={$t`Website`} icon={WebsiteIcon} />
    <ExpanderButton bind:expanded={showNotes} label={$t`Notes`} icon={NotesIcon} />
  </ExpanderButtons>
  <hbox class="buttons">
    <Button
      label={$t`Save`}
      disabled={person.name && (emailAddress || phoneNumber) ? false : $t`Please enter the name, and the email address or the phone number`}
      onClick={onSave}
      />
    <Button
      label={$t`Cancel`}
      onClick={onClose}
      />
  </hbox>
</vbox>

<script lang="ts">
  import { ContactEntry, type Person } from "../../../logic/Abstract/Person";
  import type { Topic } from "../../../logic/Topic/Topic";
  import Button from "../../Shared/Button.svelte";
  import ExpanderButtons from "../../Shared/ExpanderButtons.svelte";
  import ExpanderButton from "../../Shared/ExpanderButton.svelte";
  import PhoneIcon from "lucide-svelte/icons/phone";
  import CompanyIcon from "lucide-svelte/icons/building-2";
  import PositionIcon from "lucide-svelte/icons/briefcase";
  import WebsiteIcon from "lucide-svelte/icons/globe";
  import NotesIcon from "lucide-svelte/icons/sticky-note";
  import { t } from "../../../l10n/l10n";

  /** New, not saved yet */
  export let person: Person;
  export let topic: Topic;
  export let onClose: () => void;

  let emailAddress = "";
  let phoneNumber = "";
  let url = "";
  let showPhone = false;
  let showCompany = false;
  let showPosition = false;
  let showURL = false;
  let showNotes = false;

  async function onSave() {
    if (emailAddress) {
      person.emailAddresses.add(new ContactEntry(emailAddress, "work"));
    }
    if (phoneNumber) {
      person.phoneNumbers.add(new ContactEntry(phoneNumber, "work"));
    }
    if (url) {
      person.urls.add(new ContactEntry(url, "work"));
    }
    await person.save();
    await topic.addLink(person);
    onClose();
  }
</script>

<style>
  .new-person {
    width: 320px;
    gap: 4px;
    margin-block-start: 8px;
    padding: 8px 12px;
    border-radius: 8px;
    box-shadow: 0px 1px 4px rgba(var(--shadow-color), 15%);
  }
  .name {
    font-weight: bold;
  }
  .buttons {
    justify-content: end;
    gap: 8px;
    margin-block-start: 4px;
  }
</style>

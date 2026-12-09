<!-- A new contact, which the user fills in here. Saving adds it to the address book and to the topic. -->
<vbox class="new-person">
  <input type="text" bind:value={person.name} placeholder={$t`First name Last name`} class="name" bind:this={nameE} />
  <hbox class="two-fields">
    <input type="text" bind:value={person.company} placeholder={$t`Company`} />
    <input type="text" bind:value={person.position} placeholder={$t`Position`} />
  </hbox>
  <input type="email" bind:value={emailAddress} placeholder={$t`Email address`} />
  <input type="tel" bind:value={phoneNumber} placeholder={$t`Phone number`} />
  <textarea bind:value={person.notes} placeholder={$t`Personal notes`} rows="1" />
  {#if showDepartment}
    <input type="text" bind:value={person.department} placeholder={$t`Department`} />
  {/if}
  {#if showStreetAddress}
    <StreetAddressEdit bind:value={streetAddress} />
  {/if}
  {#if showURL}
    <input type="url" bind:value={url} placeholder={$t`Website`} />
  {/if}
  <ExpanderButtons>
    <ExpanderButton bind:expanded={showDepartment} label={$t`Department`} icon={DepartmentIcon} />
    <ExpanderButton bind:expanded={showStreetAddress} label={$t`Street address`} icon={StreetIcon} />
    <ExpanderButton bind:expanded={showURL} label={$t`Website`} icon={WebsiteIcon} />
  </ExpanderButtons>
  <hbox class="buttons">
    <Button
      label={$t`Cancel`}
      onClick={onClose}
      />
    <Button
      label={$t`Save`}
      disabled={person.name && (emailAddress || phoneNumber) ? false : $t`Please enter the name, and the email address or the phone number`}
      onClick={onSave}
      />
  </hbox>
</vbox>

<script lang="ts">
  import { ContactEntry, type Person } from "../../../logic/Abstract/Person";
  import type { Topic } from "../../../logic/Topic/Topic";
  import Button from "../../Shared/Button.svelte";
  import ExpanderButtons from "../../Shared/ExpanderButtons.svelte";
  import ExpanderButton from "../../Shared/ExpanderButton.svelte";
  import StreetAddressEdit from "../../Contacts/PersonPage/StreetAddressEdit.svelte";
  import DepartmentIcon from "lucide-svelte/icons/building-2";
  import StreetIcon from "lucide-svelte/icons/house";
  import WebsiteIcon from "lucide-svelte/icons/globe";
  import { t } from "../../../l10n/l10n";
  import { onMount } from "svelte";

  /** New, not saved yet */
  export let person: Person;
  export let topic: Topic;
  export let onClose: () => void;

  let emailAddress = "";
  let phoneNumber = "";
  let url = "";
  let nameE: HTMLInputElement;
  let streetAddress = "";
  let showDepartment = false;
  let showStreetAddress = false;
  let showURL = false;

  // Also on mobile. `autofocus` lost against the button that the user clicked to add the contact.
  onMount(() => nameE.focus());

  async function onSave() {
    if (emailAddress) {
      person.emailAddresses.add(new ContactEntry(emailAddress, "work"));
    }
    if (phoneNumber) {
      person.phoneNumbers.add(new ContactEntry(phoneNumber, "work"));
    }
    if (streetAddress) {
      person.streetAddresses.add(new ContactEntry(streetAddress, "work"));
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
  .two-fields {
    gap: 12px;
  }
  .two-fields input {
    flex: 1;
    min-width: 0;
  }
  /* Like the text fields. One line, which grows with the text. */
  textarea {
    resize: none;
    field-sizing: content;
    font-family: inherit;
    font-size: 14px;
    background-color: var(--input-bg);
    color: var(--input-fg);
    border: none;
    border-bottom: 1px solid var(--input-line);
  }
  textarea:focus {
    outline: none;
    border-bottom: 1px solid var(--input-focus);
  }
  textarea::placeholder {
    color: var(--input-placeholder);
  }
  .buttons {
    justify-content: end;
    gap: 8px;
    margin-block-start: 4px;
  }
</style>

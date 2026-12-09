<!-- A new contact, which the user fills in here. Saving adds it to the address book and to the topic. -->
<vbox class="new-person">
  <input type="text" bind:value={person.name} placeholder={$t`First name Last name`} class="name" />
  <input type="text" bind:value={person.company} placeholder={$t`Company`} />
  <input type="email" bind:value={emailAddress} placeholder={$t`Email address`} />
  <input type="tel" bind:value={phoneNumber} placeholder={$t`Phone number`} />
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
  import { t } from "../../../l10n/l10n";

  /** New, not saved yet */
  export let person: Person;
  export let topic: Topic;
  export let onClose: () => void;

  let emailAddress = "";
  let phoneNumber = "";

  async function onSave() {
    if (emailAddress) {
      person.emailAddresses.add(new ContactEntry(emailAddress, "work"));
    }
    if (phoneNumber) {
      person.phoneNumbers.add(new ContactEntry(phoneNumber, "work"));
    }
    await person.save();
    await topic.addLink(person);
    onClose();
  }
</script>

<style>
  .new-person {
    width: 240px;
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

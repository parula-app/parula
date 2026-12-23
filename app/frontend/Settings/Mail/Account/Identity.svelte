<vbox flex class="page">
  <PageHeader title={$t`Identity`} subtitle={$t`This is how you appear to others when you send mail`}>
    <RoundButton
      label={$t`Add`}
      onClick={onAdd}
      icon={AddIcon}
      slot="buttons-top-right"
      />
  </PageHeader>

  {#each $identities.each as identity}
    <IdentityBlock {identity}
      canRemove={$identities.length > 1 && identity.canDelete}
      on:delete={event => catchErrors(() => onDelete(event.detail))}
      />
  {/each}

  <hbox class="buttons">
    <RoundButton
      label={$t`Add`}
      onClick={onAdd}
      icon={AddIcon}
      />
    <Button label={$t`Save`}
      classes="save"
      icon={SaveIcon}
      onClick={onSave}
      />
  </hbox>
</vbox>

<script lang="ts">
  import type { MailAccount } from "../../../../logic/Mail/MailAccount";
  import { MailBody } from "../../../../logic/Mail/MailBody";
  import IdentityBlock from "./IdentityBlock.svelte";
  import PageHeader from "../../Shared/PageHeader.svelte";
  import RoundButton from "../../../Shared/RoundButton.svelte";
  import Button from "../../../Shared/Button.svelte";
  import AddIcon from "lucide-svelte/icons/plus";
  import SaveIcon from "lucide-svelte/icons/save";
  import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
  import { catchErrors } from "../../../Util/error";
  import { assert } from "../../../../logic/util/util";
  import { onDestroy } from "svelte";
  import { t } from "../../../../l10n/l10n";

  export let account: MailAccount;

  $: identities = (account as MailAccount).identities;
  /** The identities as last saved. The fields change the identities directly. */
  let savedStr = identitiesStr();

  onDestroy(() => catchErrors(onClose));

  function identitiesStr(): string {
    return JSON.stringify(account.identities.contents.map(identity => identity.toConfigJSON()));
  }

  function onAdd() {
    let id = account.newIdentity();
    id.realname = account.realname;
    identities.add(id);
  }
  async function onDelete(identity) {
    assert(identities.length > 1, $t`Cannot remove the last identity`);
    identities.remove(identity);
    await identity.deleteIt();
  }
  async function onSave() {
    assert(identities.hasItems, $t`Need at least 1 identity`);
    for (let identity of identities) {
      sanitize.emailAddress(identity.emailAddress?.replace("*", "any"));
      // E.g. an HTML source that the user cleared
      if (identity.signatureHTML && new MailBody(identity.signatureHTML).isEmpty) {
        identity.signatureHTML = null;
      }
      // Alternative signatures that the user added, but left empty
      identity.altSignatures.removeAll(identity.altSignatures.contents.filter(signatureHTML => new MailBody(signatureHTML).isEmpty));
    }
    account.emailAddress = identities.first.emailAddress;
    account.realname = identities.first.realname;
    for (let identity of identities) {
      await identity.saveToServer();
    }
    await account.save();
    savedStr = identitiesStr();
  }
  async function onClose() {
    if (identitiesStr() != savedStr) {
      await onSave();
    }
  }
</script>

<style>
  .page {
    max-width: 40em;
  }
  .buttons {
    justify-content: end;
    margin-block-start: 64px;
    gap: 12px;
  }
  .buttons :global(button) {
    margin-inline-start: 8px;
  }
</style>

<Dialog title={$t`Get a Digital ID`} okLabel={type == "openpgp" ? $t`Create *=> Create the Digital ID` : null}
  cancelLabel={type == "smime" ? $t`Close` : null}
  onOK={onOK} width="560px" on:close>
  <vbox class="get-digital-id">
    <span>{$t`A Digital ID lets you add a digital signature to your messages, and lets others send you encrypted messages`}</span>
    <FormGrid columns="150px minmax(0, 1fr)">
      <span>{$t`E-mail address`}</span>
      <ComboBox options={identityOptions} bind:value={identity} on:change={event => onIdentityChanged(event.detail)} label={$t`E-mail address`}
        disabled={!!key} />
    </FormGrid>
    <GroupBox label={$t`Type *=> Kind of Digital ID: OpenPGP key or S/MIME certificate`}>
      <vbox class="types">
        <Radio label={$t`OpenPGP key, created on this computer`} bind:group={type} value="openpgp" disabled={!!key} />
        <Radio label={$t`S/MIME certificate from a certificate authority`} bind:group={type} value="smime" disabled={!!key} />
      </vbox>
    </GroupBox>
    {#if type == "smime"}
      <EncryptionStep number={1} {current}
        title={$t`Secret key`}
        explanation={$t`The secret key of your Digital ID stays on this computer. With it, you sign your messages, and you read encrypted messages.`}>
        {#if !key}
          <hbox>
            <DialogButton label={$t`Create Secret Key`} onClick={onCreateKey} />
          </hbox>
        {/if}
      </EncryptionStep>
      <EncryptionStep number={2} {current}
        title={$t`Certificate request`}
        explanation={$t`A certificate confirms that this e-mail address is yours. Certificate authorities issue certificates, e.g. your organization. Save this request, and send it to a certificate authority. The request contains your name, your e-mail address and the public part of your key, but not your secret key.`}>
        <CertificateRequestFields {request} />
        <hbox>
          <DialogButton label={$t`Save Request…`} onClick={onSaveRequest} />
        </hbox>
      </EncryptionStep>
      <EncryptionStep number={3} {current}
        title={$t`Certificate`}
        explanation={$t`The certificate authority checks that the e-mail address is yours, and then gives you the certificate file. Add it here.`}>
        <hbox>
          <DialogButton label={$t`Add Certificate…`} onClick={onAddCertificate} />
        </hbox>
      </EncryptionStep>
    {:else}
      <Checkbox label={$t`Post-quantum signatures`} bind:checked={postQuantumSignatures} />
      {#if postQuantumSignatures}
        <span class="hint">{$t`Thunderbird and many other apps can't read this key yet`}</span>
      {/if}
    {/if}
  </vbox>
</Dialog>

<FileSelector bind:this={fileSelector} {acceptFileTypes} />

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import type { SMIMEPrivateKey } from "../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import { identityLabel, createOpenPGPKey, createSMIMEKey, addCertificateFile } from "./DigitalIDs";
  import { CertificateRequest } from "./CertificateRequest";
  import CertificateRequestFields from "./CertificateRequestFields.svelte";
  import EncryptionStep from "../../../frontend/Settings/Mail/Account/EncryptionStep.svelte";
  import Dialog from "../../Shared/Dialog/Dialog.svelte";
  import DialogButton from "../../Shared/Dialog/DialogButton.svelte";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import GroupBox from "../../Shared/Form/GroupBox.svelte";
  import ComboBox from "../../Shared/Form/ComboBox.svelte";
  import Radio from "../../Shared/Form/Radio.svelte";
  import Checkbox from "../../Shared/Form/Checkbox.svelte";
  import FileSelector from "../../../frontend/Mail/Composer/Attachments/FileSelector.svelte";
  import { createEventDispatcher } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  /** An S/MIME key that waits for its certificate, or null for a new Digital ID */
  export let key: SMIMEPrivateKey = null;
  const dispatch = createEventDispatcher<{ change: MailIdentity, close: void }>();

  let type: "openpgp" | "smime" = key ? "smime" : "openpgp";
  let postQuantumSignatures = false;
  let request = CertificateRequest.forIdentity(identity);
  /** A key from before probably waits for its certificate */
  let requestSaved = !!key;
  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));
  $: current = !key ? 1 : requestSaved ? 3 : 2;

  function onIdentityChanged(chosen: MailIdentity) {
    let name = request.name;
    request = CertificateRequest.forIdentity(chosen);
    request.name = name || request.name;
  }

  async function onOK() {
    await createOpenPGPKey(identity, postQuantumSignatures);
    dispatch("change", identity);
  }

  async function onCreateKey() {
    key = await createSMIMEKey(identity);
    dispatch("change", identity);
  }

  async function onSaveRequest() {
    await request.save(key);
    requestSaved = true;
  }

  let fileSelector: FileSelector;
  // <copied from="../../../frontend/Settings/Mail/Account/EncryptionSMIMESteps.svelte">
  const acceptFileTypes = [ "application/x-x509-email-cert", "application/x-x509-ca-cert", "application/pkix-cert", ".crt", "application/x-pem-file", ".pem", ".p7b", ".p7c" ];
  // </copied>
  async function onAddCertificate() {
    let file = await fileSelector.selectFile();
    if (!file) {
      return;
    }
    await addCertificateFile(identity, key, file);
    dispatch("change", identity);
    dispatch("close");
  }
</script>

<style>
  .get-digital-id {
    gap: 12px;
  }
  .types {
    gap: 8px;
  }
  .hint {
    color: var(--lo-fg-secondary);
    font-size: var(--lo-font-size-small);
  }
</style>

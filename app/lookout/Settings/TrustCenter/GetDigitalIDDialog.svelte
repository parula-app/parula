<Dialog title={$t`Get a Digital ID`} okLabel={type == "openpgp" ? $t`Create *=> Create the Digital ID` : null}
  cancelLabel={type == "smime" ? $t`Close` : null}
  onOK={onOK} errorCallback={showError} width="560px" on:close>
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
        <Radio label={$t`Post-quantum S/MIME certificate for encryption, from a certificate authority`} bind:group={type} value="smime-kem" disabled={!!key} />
      </vbox>
    </GroupBox>
    {#if type != "openpgp"}
      <MultiStep number={1} {current}
        title={$t`Secret key`}
        explanation={$t`The secret key of your Digital ID stays on this computer. With it, you sign your messages, and you read encrypted messages.`}>
        {#if !key}
          {#if type == "smime-kem"}
            <Checkbox label={$t`Only ML-KEM, which public certificate authorities require for now`} bind:checked={onlyMLKEM} />
          {/if}
          <hbox>
            <DialogButton label={$t`Create Secret Key`} onClick={onCreateKey} errorCallback={showError} />
          </hbox>
        {/if}
      </MultiStep>
      <MultiStep number={2} {current}
        title={$t`Certificate request`}
        explanation={$t`A certificate confirms that this e-mail address is yours. Certificate authorities issue certificates, e.g. your organization. Save this request, and send it to a certificate authority. The request contains your name, your e-mail address and the public part of your key, but not your secret key.`}>
        {#if type == "smime"}
          <CertificateRequestFields {request} />
        {:else}
          <span class="hint">{$t`Your S/MIME certificate for signing signs the request, and the request has its name and e-mail address.`}</span>
        {/if}
        <hbox>
          <DialogButton label={$t`Save Request…`} onClick={onSaveRequest} errorCallback={showError} />
        </hbox>
      </MultiStep>
      <MultiStep number={3} {current}
        title={$t`Certificate`}
        explanation={$t`The certificate authority checks that the e-mail address is yours, and then gives you the certificate file.`}>
        <hbox>
          <DialogButton label={$t`Add Certificate…`} onClick={onAddCertificate} errorCallback={showError} />
        </hbox>
      </MultiStep>
    {:else}
      <Checkbox label={$t`Post-quantum signatures`} bind:checked={postQuantumSignatures} />
      {#if postQuantumSignatures}
        <span class="hint">{$t`Thunderbird and many other apps can't read this key yet`}</span>
      {/if}
    {/if}
    <vbox bind:this={errorBox}>
      <ErrorMessageInline ex={error} />
    </vbox>
  </vbox>
</Dialog>

<FileSelector bind:this={fileSelector} {acceptFileTypes} />

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import { SMIMEPrivateKey } from "../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import { identityLabel, createOpenPGPKey, createSMIMEKey, addCertificateFile } from "./DigitalIDs";
  import { CertificateRequest } from "./CertificateRequest";
  import CertificateRequestFields from "./CertificateRequestFields.svelte";
  import MultiStep from "../../../frontend/Shared/MultiStep.svelte";
  import Dialog from "../../Shared/Dialog/Dialog.svelte";
  import DialogButton from "../../Shared/Dialog/DialogButton.svelte";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import GroupBox from "../../Shared/Form/GroupBox.svelte";
  import ComboBox from "../../Shared/Form/ComboBox.svelte";
  import Radio from "../../Shared/Form/Radio.svelte";
  import Checkbox from "../../Shared/Form/Checkbox.svelte";
  import FileSelector from "../../../frontend/Mail/Composer/Attachments/FileSelector.svelte";
  import ErrorMessageInline from "../../../frontend/Shared/ErrorMessageInline.svelte";
  import { saveBlobAsFile } from "../../../frontend/Util/util";
  import { createEventDispatcher, tick } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  /** An S/MIME key that waits for its certificate, or null for a new Digital ID */
  export let key: SMIMEPrivateKey = null;
  const dispatch = createEventDispatcher<{ change: MailIdentity, close: void }>();

  let type: "openpgp" | "smime" | "smime-kem" = key ? (key.isKEM ? "smime-kem" : "smime") : "openpgp";
  let postQuantumSignatures = false;
  let onlyMLKEM = false;
  let request = CertificateRequest.forIdentity(identity);
  /** A key from before probably waits for its certificate */
  let requestSaved = !!key;
  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));
  $: current = !key ? 1 : requestSaved ? 3 : 2;

  let error: Error | null = null;
  let errorBox: HTMLElement;
  /** Here in the dialog, because the notification bar of the window is behind the dialog.
   * Scrolled into view, because the S/MIME steps are often higher than the dialog. */
  async function showError(ex: Error) {
    error = ex;
    await tick();
    errorBox.scrollIntoView({ block: "nearest" });
  }

  function onIdentityChanged(chosen: MailIdentity) {
    let name = request.name;
    request = CertificateRequest.forIdentity(chosen);
    request.name = name || request.name;
  }

  async function onOK() {
    error = null;
    await createOpenPGPKey(identity, postQuantumSignatures);
    dispatch("change", identity);
  }

  async function onCreateKey() {
    error = null;
    key = await createSMIMEKey(identity, type == "smime-kem" ? (onlyMLKEM ? "mlKem768" : "MLKEM768-ECDH-P256-SHA3-256") : undefined);
    dispatch("change", identity);
  }

  async function onSaveRequest() {
    error = null;
    if (type == "smime-kem") {
      await saveBlobAsFile(await key.generateKEMCSRFile(SMIMEPrivateKey.requestSigningKey(identity)));
    } else {
      await request.save(key);
    }
    requestSaved = true;
  }

  let fileSelector: FileSelector;
  // <copied from="../../../frontend/Settings/Mail/Account/EncryptionSMIMESteps.svelte">
  const acceptFileTypes = [ "application/x-x509-email-cert", "application/x-x509-ca-cert", "application/pkix-cert", ".crt", "application/x-pem-file", ".pem", ".p7b", ".p7c" ];
  // </copied>
  async function onAddCertificate() {
    error = null;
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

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
      </vbox>
    </GroupBox>
    {#if type == "smime"}
      <MultiStep number={1} {current}
        title={$t`Secret key`}
        explanation={postQuantumSignatures
          ? $t`The secret keys of your Digital ID stay on this computer. A post-quantum key can only sign or only decrypt, so your Digital ID gets 2 keys: one with which you sign your messages, and one with which you read encrypted messages.`
          : $t`The secret key of your Digital ID stays on this computer. With it, you sign your messages, and you read encrypted messages.`}>
        {#if !key}
          <Checkbox label={$t`Post-quantum signatures and encryption`} bind:checked={postQuantumSignatures} />
          {#if postQuantumSignatures}
            <vbox class="types post-quantum">
              <Radio label={$t`ML-DSA and ECDSA combined: valid as long as one of the two is unbroken (recommended)`} bind:group={useDualMLDSA} value={true} />
              <Radio label={$t`Only ML-DSA: what public certificate authorities issue for now`} bind:group={useDualMLDSA} value={false} />
            </vbox>
            <vbox class="types post-quantum">
              <Radio label={$t`ML-KEM and ECDH combined: secret as long as one of the two is unbroken (recommended)`} bind:group={useDualMLKEM} value={true} />
              <Radio label={$t`Only ML-KEM: what public certificate authorities issue for now`} bind:group={useDualMLKEM} value={false} />
            </vbox>
            <span class="hint">{$t`Thunderbird and many other apps can't read this key yet`}</span>
          {/if}
          <hbox>
            <DialogButton label={postQuantumSignatures ? $t`Create Post-Quantum Key` : $t`Create Secret Key`} onClick={onCreateKey} errorCallback={showError} />
          </hbox>
        {/if}
      </MultiStep>
      <MultiStep number={2} {current}
        title={postQuantumSignatures ? $t`Certificate request for signing` : $t`Certificate request`}
        explanation={$t`A certificate confirms that this e-mail address is yours. Certificate authorities issue certificates, e.g. your organization. Save this request, and send it to a certificate authority. The request contains your name, your e-mail address and the public part of your key, but not your secret key.`}>
        {#if key?.isKEM}
          <span class="hint">{$t`Your S/MIME certificate for signing signs the request, and the request has its name and e-mail address.`}</span>
        {:else}
          <CertificateRequestFields {request} />
        {/if}
        <hbox>
          <DialogButton label={$t`Save Request…`} onClick={onSaveRequest} errorCallback={showError} />
        </hbox>
      </MultiStep>
      <MultiStep number={3} {current}
        title={postQuantumSignatures ? $t`Certificate for signing` : $t`Certificate`}
        explanation={$t`The certificate authority checks that the e-mail address is yours, and then gives you the certificate file.`}>
        <hbox>
          <DialogButton label={$t`Add Certificate…`} onClick={() => onAddCertificate(key)} errorCallback={showError} />
        </hbox>
      </MultiStep>
      {#if postQuantumSignatures}
        <MultiStep number={4} {current}
          title={$t`Certificate request for encryption`}
          explanation={$t`Your key for encryption needs its own certificate. Save this request too, and send it to the same certificate authority.`}>
          <span class="hint">{$t`Your S/MIME certificate for signing signs the request, and the request has its name and e-mail address.`}</span>
          <hbox>
            <DialogButton label={$t`Save Request…`} onClick={onSaveKEMRequest} errorCallback={showError} />
          </hbox>
        </MultiStep>
        <MultiStep number={5} {current}
          title={$t`Certificate for encryption`}
          explanation={$t`The certificate authority gives you a second certificate file, for encryption.`}>
          <hbox>
            <DialogButton label={$t`Add Certificate…`} onClick={() => onAddCertificate(kemKey)} errorCallback={showError} />
          </hbox>
        </MultiStep>
      {/if}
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
  import type { SMIMEPrivateKey } from "../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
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
  import { createEventDispatcher, tick } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  /** An S/MIME key that waits for its certificate, or null for a new Digital ID */
  export let key: SMIMEPrivateKey = null;
  const dispatch = createEventDispatcher<{ change: MailIdentity, close: void }>();

  let type: "openpgp" | "smime" = key ? "smime" : "openpgp";
  let postQuantumSignatures = false;
  /** S/MIME post-quantum: `key` signs its request, once `key` has its certificate. RFC 9883 */
  let kemKey: SMIMEPrivateKey = null;
  let useDualMLDSA = true;
  let useDualMLKEM = true;
  let request = CertificateRequest.forIdentity(identity);
  /** A key from before probably waits for its certificate */
  let requestSaved = !!key;
  let certificateAdded = false;
  let kemRequestSaved = false;
  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));
  $: current = !key ? 1 : !requestSaved ? 2 : !certificateAdded ? 3 : !kemRequestSaved ? 4 : 5;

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
    if (postQuantumSignatures) {
      key = await createSMIMEKey(identity, useDualMLDSA ? "MLDSA65-ECDSA-P256-SHA512" : "mlDsa65");
      // The partner of ML-KEM must also exchange keys: ECDH or RSA-OAEP. P-256: on the short list of the composite draft (section 10.3) and in CA/B Forum ballot SMC019; X25519 isn't.
      kemKey = await createSMIMEKey(identity, useDualMLKEM ? "MLKEM768-ECDH-P256-SHA3-256" : "mlKem768");
    } else {
      key = await createSMIMEKey(identity);
    }
    dispatch("change", identity);
  }

  async function onSaveRequest() {
    error = null;
    await request.save(key);
    requestSaved = true;
  }

  async function onSaveKEMRequest() {
    error = null;
    await request.save(kemKey);
    kemRequestSaved = true;
  }

  let fileSelector: FileSelector;
  // <copied from="../../../frontend/Settings/Mail/Account/EncryptionSMIMESteps.svelte">
  const acceptFileTypes = [ "application/x-x509-email-cert", "application/x-x509-ca-cert", "application/pkix-cert", ".crt", "application/x-pem-file", ".pem", ".p7b", ".p7c" ];
  // </copied>
  async function onAddCertificate(waitingKey: SMIMEPrivateKey) {
    error = null;
    let file = await fileSelector.selectFile();
    if (!file) {
      return;
    }
    await addCertificateFile(identity, waitingKey, file);
    dispatch("change", identity);
    if (kemKey && waitingKey == key) {
      certificateAdded = true;
      return;
    }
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
  .post-quantum {
    padding-inline-start: 24px;
  }
  .hint {
    color: var(--lo-fg-secondary);
    font-size: var(--lo-font-size-small);
  }
</style>

<hbox class="verification-code" class:obsolete={$key.obsolete}>
  <hbox class="label">{$t`Verification code`}</hbox>
  <hbox class="value" style="max-width: {$key.fingerprintDisplay.length * 0.55}ch;">{$key.fingerprintDisplay}</hbox>
</hbox>
<hbox>
  <hbox class="label">{$t`Created`}</hbox>
  <hbox class="value">{getDateString($key.created)}</hbox>
  <hbox class="label-2-column">{$t`Expires *=> No longer valid after this date`}</hbox>
  <hbox class="value" title={$key.expires ? getDateTimeString(key.expires) : null}>{$key.expires ? getDateString(key.expires) : "-"}</hbox>
</hbox>
<hbox>
  <hbox class="label">{$t`ID`}</hbox>
  <hbox class="value">{key.id}</hbox>
</hbox>
{#if $key.cipher}
  <hbox>
    <hbox class="label">{$t`Cipher`}</hbox>
    <hbox class="value">{$key.cipher}</hbox>
    {#if key.keyLengthInBits}
      <hbox class="label-2-column">{$t`Length`}</hbox>
      <hbox class="value">{key.keyLengthInBits} {$t`bits`}</hbox>
    {/if}
  </hbox>
{/if}
{#await postQuantumAsync then hasPostQuantum}
  {#if hasPostQuantum === false && !$key.obsolete}
    <hbox>
      <hbox class="label" />
      <vbox>
        <hbox>
          <Button
            label={$t`Add post-quantum encryption`}
            onClick={onAddPostQuantum}
            />
        </hbox>
        <div class="note">{$t`Apps that know ML-KEM will then use it to encrypt mails to you. Apps without ML-KEM can't read those mails.`}</div>
      </vbox>
    </hbox>
  {/if}
{/await}
<hbox class="valid-for">
  <hbox class="label">{$t`User IDs`}</hbox>
  <vbox>
    {#each key.userIDs.each as userID}
      <hbox class="userid value">{userID}</hbox>
    {/each}
  </vbox>
</hbox>
{#if chain}
  <vbox>
    {#await keyStatusAsync then keyStatus}
      {#if keyStatus == KeyStatus.NoCertificate}
        <EncryptionSMIMESteps key={key as SMIMEPrivateKey} {identity}
          onDone={() => { keyStatusAsync = (key as SMIMEPrivateKey).keyStatus(); }} />
      {:else if keyStatus == KeyStatus.ChainInvalid}
        <hbox>{$t`The certificate chain could not be verified.`}</hbox>
      {:else if keyStatus == KeyStatus.ChainIncomplete}
        <hbox>
          <Button
            label={$t`Please add the intermediate certificate(s).`}
            onClick={onAddCertificateSMIME}
            />
        </hbox>
      {:else if keyStatus == KeyStatus.SelfSignedRoot}
        <hbox>{$t`Warning: This private key uses a self-signed root certificate.`}</hbox>
      {:else if keyStatus == KeyStatus.Valid}
        <hbox>{$t`This private key has a valid certificate.`}</hbox>
      {:else if keyStatus == KeyStatus.Expired}
        <hbox>{$t`The certificate has expired or is not yet valid`}</hbox>
      {:else}
        <hbox>{$t`Unexpected private key status`}</hbox>
      {/if}
    {:catch error}
      <ErrorMessageInline ex={error} />
    {/await}
    <hbox class="label">{$t`Certificate chain *=> Any additional certificates that might be required to authenticate this key`}</hbox>
    {#each $chain.each as certificate}
      <hbox>
        <hbox class="label">{$t`Common Name`}</hbox>
        <hbox class="value" flex>{certificate.commonName}</hbox>
        <RoundButton
          label={$t`Delete`}
          icon={DeleteIcon}
          onClick={() => onRemoveFromChain(certificate)}
          />
      </hbox>
      <hbox class="fingerprint" class:obsolete={certificate.obsolete}>
        <hbox class="label">{$t`Fingerprint`}</hbox>
        <hbox class="value" style="max-width: {certificate.fingerprintDisplay.length * 0.55}ch;">{certificate.fingerprintDisplay}</hbox>
      </hbox>
    {/each}
  </vbox>
{/if}

<FileSelector {acceptFileTypes} bind:this={fileSelector} />

<script lang="ts">
  import type { PublicKey } from "../../../../logic/Mail/Encryption/PublicKey";
  import type { PrivateKey } from "../../../../logic/Mail/Encryption/PrivateKey";
  import type { SMIMEPrivateKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import { SMIMEPublicKey, KeyStatus } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
  import { PGPPrivateKey } from "../../../../logic/Mail/Encryption/PGP/PGPPrivateKey";
  import { MailIdentity } from "../../../../logic/Mail/MailIdentity";
  import { readPublicKeyFile } from "../../../../logic/Mail/Encryption/KeyUtils";
  import FileSelector from "../../../Mail/Composer/Attachments/FileSelector.svelte";
  import RoundButton from "../../../Shared/RoundButton.svelte";
  import Button from "../../../Shared/Button.svelte";
  import ErrorMessageInline from "../../../Shared/ErrorMessageInline.svelte";
  import EncryptionSMIMESteps from "./EncryptionSMIMESteps.svelte";
  import DeleteIcon from "lucide-svelte/icons/trash-2";
  import { getDateString, getDateTimeString } from "../../../../logic/util/date";
  import { t } from "../../../../l10n/l10n";

  /** One key of an `EncryptionKey`, e.g. its separate key for encryption */
  export let key: PublicKey & PrivateKey;
  export let identity: MailIdentity;

  $: chain = key instanceof SMIMEPublicKey ? key.chain : null;
  $: keyStatusAsync = key instanceof SMIMEPublicKey ? key.keyStatus() : null;
  $: postQuantumAsync = key instanceof PGPPrivateKey ? key.hasPostQuantumSubkey() : null;

  async function onAddPostQuantum() {
    await (key as PGPPrivateKey).addPostQuantumSubkey();
    postQuantumAsync = (key as PGPPrivateKey).hasPostQuantumSubkey();
    await identity.account.save();
  }
  let fileSelector: FileSelector;
  const acceptFileTypes = [ "application/x-x509-email-cert", "application/x-x509-ca-cert", "application/pkix-cert", ".crt", "application/x-pem-file", ".pem", ".p7b", ".p7c" ];
  async function onAddCertificateSMIME() {
    let file = await fileSelector.selectFile();
    if (!file) {
      return;
    }
    let fileContent = await readPublicKeyFile(file);
    await (key as SMIMEPrivateKey).addCertificateFile(fileContent);
    keyStatusAsync = (key as SMIMEPrivateKey).keyStatus();
    await identity.account.save();
  }
  async function onRemoveFromChain(certificate: SMIMEPublicKey) {
    (key as SMIMEPrivateKey).chain.remove(certificate);
    keyStatusAsync = (key as SMIMEPrivateKey).keyStatus();
    await identity.account.save();
  }
</script>

<style>
  .label {
    min-width: 8em;
    margin-inline-end: 8px;
    flex-wrap: wrap;
    opacity: 65%;
  }
  .label-2-column {
    margin-inline-start: 32px;
    margin-inline-end: 8px;
    opacity: 65%;
  }
  .verification-code:not(.obsolete) {
    margin-block: 24px;
  }
  .fingerprint .label,
  .verification-code .label {
    padding-block: 7px;
  }
  .fingerprint .value,
  .verification-code .value {
    padding-block: 8px;
    letter-spacing: 0.1ch;
    font-family: 'Courier New', Courier, monospace;
    font-size: 15px;
  }
  .fingerprint:not(.obsolete) .value,
  .verification-code:not(.obsolete) .value {
    background-color: var(--bg);
    color: var(--fg);

    padding-inline: 12px;
    font-weight: 500;
  }
  .note {
    padding: 6px 12px;
  }
</style>

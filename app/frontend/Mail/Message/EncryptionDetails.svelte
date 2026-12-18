{#if isExpanded}
  <vbox class="font-small">
    {#if signed || encrypted}
      <vbox class="signed key-{trustLevel} plain">
        <Clickable onClick={() => isExpanded = false}>
          <hbox>
            <RoundButton
              label={title}
              icon={encrypted && signed ? EncryptedIcon : signed ? SignedIcon : EncryptedUnsignedIcon}
              iconSize="16px"
              padding="3px"
              border={false}
              />
            <div class="title">{title}</div>
          </hbox>
        </Clickable>
        <div class="msg">{msg}</div>
        {#if expired}
          <div class="msg value">{validityMsg}</div>
        {/if}
      </vbox>
    {/if}

    {#if signingKey && !mySigningKey}
      <EncryptionKey short showIcon={false}
        key={signingKey}
        personUID={signer}
        bind:isExpanded={isExpanded} />
    {/if}
  </vbox>
{/if}

<script lang="ts">
  import type { EMail } from "../../../logic/Mail/EMail";
  import type { PublicKey } from "../../../logic/Mail/Encryption/PublicKey";
  import { TrustLevel } from "../../../logic/Mail/Encryption/enums";
  import { getPublicKeyByFingerprint } from "../../../logic/Mail/Encryption/KeyUtils";
  import { SMIMEPublicKey } from "../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
  import { findIdentityForEMailAddress } from "../../../logic/Mail/MailIdentity";
  import EncryptionKey from "../../Contacts/PersonPage/EncryptionKey.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import Clickable from "../../Shared/Clickable.svelte";
  import SignedIcon from "lucide-svelte/icons/signature";
  import EncryptedIcon from "lucide-svelte/icons/lock";
  import EncryptedUnsignedIcon from "lucide-svelte/icons/shield-question-mark";
  import { showError } from "../../Util/error";
  import { getDateString } from "../../../logic/util/date";
  import { t } from "../../../l10n/l10n";

  export let message: EMail;
  /** out */
  export let isExpanded = false;

  let signingKey: PublicKey;
  $: fingerprint = $message.signedPublicKeyFingerprint ?? $message.signedOnBehalfPublicKeyFingerprint;
  $: getPublicKeyByFingerprint(fingerprint, message)
    .then(key => signingKey = key)
    .catch(showError);
  $: signed = fingerprint && signingKey && $signingKey.trustLevel != TrustLevel.Distrusted;
  $: received = $message.received ?? new Date();
  $: expired = signed && signingKey instanceof SMIMEPublicKey && !signingKey.isValidAt(received);
  $: encrypted = $message.wasEncrypted;
  $: trustLevel = $signingKey?.trustLevel == TrustLevel.Distrusted ? "none" : expired ? TrustLevel.Sender : $signingKey?.trustLevel ?? "none";
  $: identity = $message.outgoing ? findIdentityForEMailAddress($message.from?.emailAddress) : null;
  $: mySigningKey = identity?.encryptionPrivateKeys.find(key => key.fingerprint == message.signedPublicKeyFingerprint);
  $: title = signed && encrypted
      ? $t`End-to-end encrypted and signed`
      : signed
        ? $t`Signed`
        : $t`End-to-end-encrypted, but not signed`;
  $: signer = signingKey && $message.signedBy(signingKey);
  $: signerName = signer?.findPerson()?.name ?? signer?.nameOrEMail;
  $: msg = mySigningKey
      ? $t`You sent this email`
      : signed && encrypted
        ? $t`If - and only if - you have confidence in the certificate below, you can be sure that this email was indeed written by ${signerName}. Only the recipients can read it, but the email provider cannot.`
        : signed
          ? $t`If - and only if - you have confidence in the certificate below, you can be sure that this email was indeed written by ${signerName}. It was not encrypted, meaning that it was not protected from surveillance.`
          : $t`Only the recipients can read this email, but there is no assurance about who wrote it.`;
  $: validityMsg = received < signingKey?.created
      ? $t`The certificate is not valid before ${getDateString(signingKey.created)}`
      : $t`The certificate expired on ${getDateString(signingKey?.expires)}`;
</script>

<style>
  .signed {
    align-items: start;
    margin-inline-start: 8px;
    margin-block-start: 3px;

    background-color: var(--offset-bg);
    color: var(--offset-fg);
    border-radius: 2px;
    box-shadow: 1px 1px 1px 0px rgba(0, 0, 0, 15%);
    margin: 4px 0px;
    padding: 10px 8px;
  }
  .signed :global(.button) {
    border-radius: var(--border-radius);
  }
  .signed.key-none :global(.button) {
    display: none;
    /*background-color: red;
    color: white;*/
  }
  .signed.key-sender :global(.button) {
    background-color: yellow;
    color: black;
  }
  .signed.key-third-party :global(.button) {
    background-color: blue;
    color: white;
  }
  .signed.key-personal :global(.button) {
    background-color: green;
    color: white;
  }
  .signed.key-third-party :global(.button) {
    background-color: blue;
    color: white;
  }
  .signed .title {
    margin-inline-start: 16px;
    margin-block-start: 1px;
    font-weight: bold;
    justify-self: baseline;
  }
  .signed .msg {
    margin-block-start: 8px;
    margin-inline-start: 4px;
  }
</style>

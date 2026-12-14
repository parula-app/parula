<Header
  title={$t`Set up your existing CardDAV addressbook`}
  subtitle=""
/>
<vbox flex class="account">
  <grid>
    <label for="name">{$t`Name of the addressbook`}</label>
    <input type="text" bind:value={config.name} name="name"
      placeholder={$t`Private`} autofocus />
    <label for="name">{$t`Server URL`}</label>
    <input type="text" bind:value={config.url} name="url"
      placeholder="https://dav.yourcompany.com/contacts/" />
    <label for="name">{$t`Username`}</label>
    <input type="text" bind:value={config.username} name="username"
      placeholder={$t`fred`} />
    <label for="authMethod">{$t`Authentication method`}</label>
    <select bind:value={config.authMethod} name="authMethod">
      <option value={AuthMethod.Password}>{$t`Password`}</option>
      <option value={AuthMethod.OAuth2}>OAuth2 / {$t`MFA *=> Multi-factor authentication`}</option>
    </select>
    {#if config.authMethod == AuthMethod.Password}
      <label for="name">{$t`Password`}</label>
      <Password bind:password={config.password} />
    {/if}
  </grid>
</vbox>

<ErrorMessageInline bind:this={errorUI} />

<ButtonsBottom
  onContinue={() => catchErrors(onContinue, errorUI.showError)}
  canContinue={!!config.name && !!config.url && !!config.username}
  canCancel={true}
  onCancel={onCancel}
  />

<script lang="ts">
  import type { Addressbook } from "../../../logic/Contacts/Addressbook";
  import { AuthMethod } from "../../../logic/Abstract/Account";
  import { getOAuth2BuiltIn } from "../../../logic/Auth/OAuth2Util";
  import CardDavSelectAddressbook from "./CardDAVSelectAddressbook.svelte";
  import CardDAVSetup from "./CardDAVSetup.svelte";
  import Password from "../Shared/Password.svelte";
  import OAuth2LoginPage from "../Shared/OAuth2LoginPage.svelte";
  import ButtonsBottom from "../Shared/ButtonsBottom.svelte";
  import Header from "../Shared/Header.svelte";
  import ErrorMessageInline from "../../Shared/ErrorMessageInline.svelte";
  import { catchErrors } from "../../Util/error";
  import { assert } from "../../../logic/util/util";
  import { gt, t } from "../../../l10n/l10n";

  /** in/out */
  export let config: Addressbook;
  /** out */
  export let showPage: ConstructorOfATypedSvelteComponent;
  /** out, for `OAuth2LoginPage` */
  export let previousPage: ConstructorOfATypedSvelteComponent = null;
  export let nextPage: ConstructorOfATypedSvelteComponent = null;
  export let onCancel = (event: Event) => undefined;

  let errorUI: ErrorMessageInline;
  config.authMethod ||= AuthMethod.Password;

  async function onContinue() {
    errorUI.clearError();
    if (config.authMethod == AuthMethod.OAuth2) {
      config.oAuth2 ??= getOAuth2BuiltIn(config);
      assert(config.oAuth2, gt`Could not find OAuth2 config for ${config.url}`);
      previousPage = CardDAVSetup;
      nextPage = CardDavSelectAddressbook;
      showPage = OAuth2LoginPage;
      return;
    }
    await config.verifyLogin();
    showPage = CardDavSelectAddressbook;
  }
</script>

<style>
  grid {
    grid-template-columns: max-content auto;
    align-items: center;
    margin: 32px;
    gap: 8px 24px;
  }
</style>

<!--
  @component
  Setup step for all account types, except mail: OAuth2 login, then verifies the login.
  The page before sets `config.oAuth2`, `previousPage` and `nextPage`.
-->
<Header title={$config.name} subtitle="" />

<OAuth2Login account={config}
  onContinue={() => catchErrors(onLoggedIn, errorUI.showError)}
  onCancel={onBack}
  onError={ex => errorUI.showError(ex)}
  />

<ErrorMessageInline bind:this={errorUI} />

<ButtonsBottom
  canContinue={false}
  showContinue={false}
  canCancel={true}
  onCancel={onCancel}
  >
  <Button label={$t`Back`} classes="secondary"
    onClick={onBack}
    />
</ButtonsBottom>

<script lang="ts">
  import type { Account } from "../../../logic/Abstract/Account";
  import OAuth2Login from "./OAuth2Login.svelte";
  import Header from "./Header.svelte";
  import ButtonsBottom from "./ButtonsBottom.svelte";
  import Button from "../../Shared/Button.svelte";
  import ErrorMessageInline from "../../Shared/ErrorMessageInline.svelte";
  import { catchErrors } from "../../Util/error";
  import { t } from "../../../l10n/l10n";

  /** in */
  export let config: Account;
  /** out */
  export let showPage: ConstructorOfATypedSvelteComponent;
  /** in */
  export let previousPage: ConstructorOfATypedSvelteComponent;
  /** in. After the login worked */
  export let nextPage: ConstructorOfATypedSvelteComponent;
  export let onCancel = (event: Event) => undefined;

  let errorUI: ErrorMessageInline;

  async function onLoggedIn() {
    errorUI.clearError();
    await config.verifyLogin();
    showPage = nextPage;
  }

  function onBack() {
    showPage = previousPage;
  }
</script>

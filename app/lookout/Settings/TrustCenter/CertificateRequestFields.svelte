<FormGrid columns="150px minmax(0, 1fr)">
  <span>{$t`Name`}</span>
  <TextField bind:value={request.name} label={$t`Name`} />
  <span>{$t`E-mail address`}</span>
  <TextField value={request.emailAddress} readonly label={$t`E-mail address`} />
  <span>{$t`Organization`}</span>
  <TextField bind:value={request.organization} label={$t`Organization`} />
  <span>{$t`Department`}</span>
  <TextField bind:value={request.department} label={$t`Department`} />
  <span>{$t`City`}</span>
  <TextField bind:value={request.city} label={$t`City`} />
  <span>{$t`State/Province *=> State or province of the person or company`}</span>
  <TextField bind:value={request.state} label={$t`State/Province *=> State or province of the person or company`} />
  <span>{$t`Country/Region *=> Country or region of the person or company`}</span>
  <CountryDropDown bind:country={request.country} defaultCountry={request.emailAddress.split(".").pop()} classes="lo-text-field" />
</FormGrid>

<script lang="ts">
  import type { CertificateRequest } from "./CertificateRequest";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import TextField from "../../Shared/Form/TextField.svelte";
  import CountryDropDown from "../../../frontend/Shared/CountryDropDown.svelte";
  import { t } from "../../../l10n/l10n";

  export let request: CertificateRequest;
</script>

<select bind:value={country} on:change class={classes}>
  <option value=""></option>
  {#each countries as { code, name }}
    <option value={code}>{name}</option>
  {/each}
</select>

<script lang="ts">
  import { countryNames, defaultCountry } from "../../l10n/countries";

  /** 2-letter ISO code, or "" for none. in/out */
  export let country: string;
  /** The default country is the one of its top-level domain, otherwise of the app language */
  export let emailAddress: string;
  export let classes = "";

  const countries = countryNames();

  $: setDefault(emailAddress);
  function setDefault(emailAddress: string) {
    country ||= defaultCountry(emailAddress);
  }
</script>

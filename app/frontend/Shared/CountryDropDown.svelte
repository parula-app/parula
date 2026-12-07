<select bind:value={country} on:change class={classes}>
  <option value=""></option>
  {#each countries as { code, name }}
    <option value={code}>{name}</option>
  {/each}
</select>

<script lang="ts">
  import { countryNames, countryCode } from "../../l10n/countries";

  /** 2-letter ISO code, or "" for none. in/out */
  export let country: string;
  /** For an empty `country`, e.g. "de" from the domain of an email address */
  export let defaultCountry: string = null;
  export let classes = "";

  const countries = countryNames();

  $: setDefault(defaultCountry);
  function setDefault(defaultCountry: string) {
    country ||= countryCode(defaultCountry);
  }
</script>

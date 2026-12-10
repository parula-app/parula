<PersonsCommaList persons={participants}>
  <ParticipantDisplay participant={person} let:person slot="person" />
</PersonsCommaList>

<script lang="ts">
  import type { CalEvent } from "../../../logic/Calendar/Event";
  import PersonsCommaList from "../../Contacts/Person/PersonsCommaList.svelte";
  import ParticipantDisplay from "./ParticipantDisplay.svelte";

  export let event: CalEvent;

  $: participants = event.participants;
</script>

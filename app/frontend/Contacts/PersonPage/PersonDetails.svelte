<vbox flex class="person-page font-small">
  <vbox class="top window-drag">
    <NameBox {person} bind:isEditing />
  </vbox>

  <Splitter initialRightRatio={1} name="contact-history">
    <Scroll hideHorizontalScrollbar={true} slot="left">
      <ContactBoxes {person} bind:isEditing showExpanders={true} />
    </Scroll>
    <ContactHistory {person} slot="right" />
  </Splitter>
</vbox>

<script lang="ts">
  import type { Person } from "../../../logic/Abstract/Person";
  import { newPerson } from "../Person/Selected";
  import NameBox from "./NameBox.svelte";
  import ContactBoxes from "./ContactBoxes.svelte";
  import ContactHistory from "../History/ContactHistory.svelte";
  import Splitter from "../../Shared/Splitter.svelte";
  import Scroll from "../../Shared/Scroll.svelte";

  export let person: Person;

  let isEditing = false;
  // The user is still entering the new contact, also when coming back to it
  $: if (person == $newPerson) {
    isEditing = true;
  }
</script>

<style>
  .person-page {
    padding: 8px;
    box-shadow: 2px 0px 6px 0px rgba(0, 0, 0, 10%) inset;

    /** for media query */
    container-type: inline-size;
    container-name: right-page;
  }
  .top {
    /* Without title bar, also the page padding around the name moves the window */
    margin: -8px -8px 0px -8px;
    padding: 8px 8px 0px 8px;
  }
</style>

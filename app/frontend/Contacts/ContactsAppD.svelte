<Splitter name="persons-list" initialRightRatio={4}>
  <vbox flex class="left-pane" slot="left">
    <PersonsToolbar {persons} bind:selectedAddressbook />
    <PersonsActionToolbar bind:selectedAddressbook {selectedPersons} />
    <PersonsList {persons} bind:selected={$selectedPerson} searchTerm={$globalSearchTerm} bind:selectedPersons />
    <GlobalSearchBar />
  </vbox>
  <vbox flex class="right-pane" slot="right">
    {#if $selectedPerson && $selectedPerson instanceof Person}
      <Scroll>
        <PersonDetails person={$selectedPerson} />
      </Scroll>
    {/if}
  </vbox>
</Splitter>

<script lang="ts">
  import GlobalSearchBar from "../MainWindow/GlobalSearchBar.svelte";
  import { Person } from "../../logic/Abstract/Person";
  import type { PersonOrGroup } from "./Person/PersonOrGroup";
  import type { Addressbook } from "../../logic/Contacts/Addressbook";
  import { newPerson, selectedPerson, isTopicView } from "./Person/Selected";
  import type { Topic } from "../../logic/Topic/Topic";
  import { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
  import { selectedTopic, showSubtopics } from "../Topic/selected";
  import { discardNewPerson } from "./open";
  import { selectedWorkspace } from "../MainWindow/Selected";
  import { globalSearchTerm } from "../AppsBar/selectedApp";
  import { appGlobal } from "../../logic/app";
  import PersonsList from "./Person/PersonsList.svelte";
  import PersonDetails from "./PersonPage/PersonDetails.svelte";
  import PersonsToolbar from "./PersonsToolbar.svelte";
  import PersonsActionToolbar from "./PersonsActionToolbar.svelte";
  import Scroll from "../Shared/Scroll.svelte";
  import Splitter from "../Shared/Splitter.svelte";
  import { catchErrors } from "../Util/error";
  import { ArrayColl, type Collection } from "svelte-collections";
  import { onDestroy } from "svelte";

  let selectedAddressbook: Addressbook | null = null; /** null = show all */

  $: $globalSearchTerm && showAll()
  function showAll() {
    selectedAddressbook = null;
    // This must be above the `$: persons` statement, so that `persons` will be adapted and then the search happens
  }

  $: persons = ($isTopicView ? topicPersons : selectedAddressbook?.persons ?? ($selectedWorkspace
    ? appGlobal.persons.filterObservable(p => p.addressbook.workspace == $selectedWorkspace)
    : appGlobal.persons)) as Collection<Person>;
  let selectedPersons: ArrayColl<PersonOrGroup>;

  let topicPersons = new ArrayColl<Person>();
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, $isTopicView && catchErrors(() => showTopic($selectedTopic, !!$showSubtopics[TopicLinkType.Person]));
  /** @param withSubtopics Also the contacts of the subtopics, like the topic page */
  async function showTopic(topic: Topic | null, withSubtopics: boolean) {
    let persons = topic ? await topic.linkTargets(TopicLinkType.Person, withSubtopics) : new ArrayColl();
    if (topic != $selectedTopic) { // User already chose another topic
      return;
    }
    topicPersons = persons as ArrayColl<Person>;
  }

  // The user goes to another app
  onDestroy(() => {
    if ($newPerson?.isEmpty) {
      discardNewPerson();
    }
  });
</script>

<style>
  .left-pane {
    min-width: 0; /* A long name must not widen the pane beyond the splitter and hide the buttons at the right */
    border-right: 1px dotted var(--border);
    box-shadow: 2px 0px 6px 0px rgba(0, 0, 0, 10%); /* Also on PersonDetails */
    background-color: var(--leftbar-bg);
    color: var(--leftbar-fg);
  }
</style>

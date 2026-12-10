import type { Topic, LinkTarget } from "./Topic";
import type { TopicLinkType } from "./Link/TopicLink";
import { ArrayColl } from "svelte-collections";

/** The emails, contacts etc. of one type of a topic and its subtopics, for the topic view of an app */
export class TopicLinkTargets<T extends LinkTarget> extends ArrayColl<T> {
  readonly type: TopicLinkType;
  protected topic: Topic | null = null;

  constructor(type: TopicLinkType) {
    super();
    this.type = type;
  }

  /** Replaces the items with those of `topic`, step by step. Without a topic, none. */
  async load(topic: Topic | null) {
    this.topic = topic;
    let found = topic ? await topic.linkTargets(this.type, true) : new ArrayColl<LinkTarget>();
    if (topic != this.topic) { // The user already chose another topic
      return;
    }
    this.replaceAll(found.contents as T[]);
  }
}

import { TopicLinkType, type TopicLink } from "../Link/TopicLink";

/** What of a topic and its sub-topics the user shares, and what a `FileTopicStorage` writes and reads */
export enum TopicPart {
  /** The text of the page */
  Notes = "notes",
  Subtopics = "subtopics",
  EMails = "emails",
  Contacts = "contacts",
  Events = "events",
  Chats = "chats",
  /** Files and folders */
  Files = "files",
}

export const kAllTopicParts: TopicPart[] = Object.values(TopicPart);

/** @returns the part that the link belongs to, e.g. `EMails` for a link to an email */
export function topicPartOfLink(link: TopicLink): TopicPart {
  const kParts: Record<TopicLinkType, TopicPart> = {
    [TopicLinkType.EMail]: TopicPart.EMails,
    [TopicLinkType.Person]: TopicPart.Contacts,
    [TopicLinkType.Event]: TopicPart.Events,
    [TopicLinkType.ChatMessage]: TopicPart.Chats,
    [TopicLinkType.File]: TopicPart.Files,
    [TopicLinkType.Folder]: TopicPart.Files,
  };
  return kParts[link.type];
}

/** @param json untrusted, e.g. from the files of a topic that another user shared
 * @returns the known parts in it, each once, in our order */
export function topicPartsFromJSON(json: any): TopicPart[] {
  return kAllTopicParts.filter(part => Array.isArray(json) && json.includes(part));
}

import { FiChevronRight } from "react-icons/fi";
import { maxMembers } from "../mls/roster";

const SUPPORT_EMAIL = "support@example.com"; // Replace with your real support email.

const guides = [
  ["Getting started", [
    ["How do I start a chat?", [
      "Tap + → New direct chat.",
      "Find the username and send a request.",
      "Once they accept, you can start chatting."]],
    ["How do I create or join a group?", [
      "Tap + → Create group or Join group with ID.",
      "To join, enter the group ID and password.",
      "Private groups support up to " + maxMembers + " people, including the owner."]],
    ["How do I reopen a deleted chat?", [
      "Search Home for the contact or group.",
      "If you’re still connected, you don’t need a new request. Cleared messages stay deleted."]],
  ]],
  ["Messages and chats", [
    ["My message is stuck on pending", [
      "Check that your internet works, then keep Whisper open for a minute.",
      "Close Whisper fully and open it again.",
      "For an encrypted chat, ask the other person to open Whisper while online.",
      "Don’t clear app data or reinstall. You could lose pending messages and encryption keys."]],
    ["A chat says “Reconnect” or won’t open", [
      "Switch between Wi-Fi and mobile data.",
      "Close and reopen Whisper.",
      "If this is a new or reinstalled phone, check whether it is waiting for approval.",
      "For a group, ask the owner to open Whisper while online."]],
    ["I can’t find a person or a chat", [
      "Search from Home using the exact username.",
      "Check the other filters, such as Unread and Groups.",
      "Ask the person to confirm their username."]],
    ["I can’t join a group", [
      "Check the group ID and password for extra spaces.",
      "The group may be full. Private groups allow up to " + maxMembers + " people.",
      "Ask the owner to confirm the details."]],
  ]],
  ["New phone and security", [
    ["My old messages are missing", [
      "A password reset can’t restore lost encryption keys.",
      "If you still have your old phone, keep Whisper and its data on it.",
      "If you saved a recovery code, keep it private. Don’t send it to anyone."]],
    ["A security code changed", [
      "This can happen after a new phone or reinstall.",
      "Before sharing anything sensitive, confirm with the person by a call or in person.",
      "Open the chat name → Encryption to compare codes."]],
  ]],
  ["Notifications and media", [
    ["I’m not getting notifications", [
      "Allow notifications for Whisper in your phone settings.",
      "Check that the chat isn’t muted.",
      "Set Whisper’s battery use to unrestricted."]],
    ["A photo, file or voice message won’t load or send", [
      "Check your internet connection and try again.",
      "Check that your phone has free storage.",
      "Allow microphone or file access if your phone asks."]],
  ]],
  ["Privacy", [
    ["Which messages are encrypted?", [
      "Tap the chat name → Encryption to check.",
      "Once active, new messages and attachments are end-to-end encrypted.",
      "Older messages may still be readable by the server."]],
    ["What does GIPHY see?", [
      "GIPHY receives your IP address when a GIF loads.",
      "It receives your search words when you search for GIFs."]],
    ["How do I unblock someone?", [
      "Open Settings → Privacy → Blocked users.",
      "Tap Unblock next to the person."]],
  ]],
];

export default function HelpCenter({ card, muted }) {
  return <div className="space-y-5">
    {guides.map(([title, entries]) => <section key={title} className="space-y-2">
      <h2 className="px-1 text-sm font-medium text-iris-600 dark:text-iris-300">{title}</h2>
      <div className={card + " divide-y divide-fog-200 dark:divide-white/10"}>
        {entries.map(([question, steps]) => <details key={question} className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            {question}
            <FiChevronRight aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-90" />
          </summary>
          <ol className={muted + " list-decimal space-y-1 pb-3 pl-5"}>
            {steps.map(step => <li key={step}>{step}</li>)}
          </ol>
        </details>)}
      </div>
    </section>)}

    <div className={card + " text-center"}>
      <p className="text-sm font-semibold">Still need help?</p>
      <p className={muted}>Tell us what happened. Never send passwords or recovery codes.</p>
      <a href={"mailto:" + SUPPORT_EMAIL + "?subject=Whisper%20support"}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-iris-600 dark:text-iris-300">Contact support</a>
    </div>
  </div>;
}
import { Profiler, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import useViewportHeight from "../src/lib/useViewportHeight";
import InputBox from "../src/utility/InputBox";
import Messages from "../src/utility/Messages";
import MlsRoom from "../src/utility/MlsRoom";
import { navigateScreen } from "../src/lib/screenMotion";
import { attachmentLease, cacheAttachment, setAttachmentAccount } from "../src/lib/attachmentCache";
import { ConfirmationContext } from "../src/lib/confirmation";
import "../src/index.css";

function message(index) {
  return {
    _id: `m${index}`, room: "fixture", userId: index % 3 ? "peer" : "me",
    user: index % 3 ? "peer" : "me",
    timestamp: new Date(2026, 0, 1, 0, index * 3).toISOString(),
    text: index % 7 ? `Message ${index}` : `Message ${index}. ${"Text with several lines at mobile widths. ".repeat(5)}`,
    ...(index % 111 === 0 && { system: true }),
    ...(index % 80 === 4 && { replyTo: { id: `m${index - 3}`, user: "peer", text: "Earlier message" } }),
  };
}

function ComposerFixture() {
  const [editing, setEditing] = useState(null);
  const [replying, setReplying] = useState(null);
  useEffect(() => {
    const preview = ({ detail }) => {
      if (detail.edit) setEditing({ text: detail.edit });
      if (detail.reply) setReplying({ text: detail.reply });
    };
    window.addEventListener("composer-preview", preview);
    return () => window.removeEventListener("composer-preview", preview);
  }, []);
  return <ConfirmationContext.Provider value={async () => true}>
    <InputBox currentRoom="fixture" account="fixture" clipboard={{}} onSendMessage={() => true} onSendMedia={async (_, [{ file, command }]) => {
      window.lastPickerFile = { mime: file.type, kind: command.kind, header: [...new Uint8Array(await file.slice(0, 6).arrayBuffer())] };
      return !window.failPickerSend;
    }}
      editing={editing} onSubmitEdit={() => true} onCancelEdit={() => setEditing(null)}
      replying={replying} onCancelReply={() => setReplying(null)} />
  </ConfirmationContext.Provider>;
}

function OpeningFixture() {
  const [room, setRoom] = useState(null);
  const back = () => navigateScreen("chat-back", () => setRoom(null));
  function enter(group, waiting = false) {
    const name = group ? "family" : "direct";
    const entry = {name,protocol:"mls",displayName:name,peer:"peer",canSend:true,isDirect:!group,
      group:group ? {} : null,roster:{device:"me",names:{me:"Me",peer:"Alex"}}};
    let snapshot = {state:"opening",rows:[],older:-1};
    const listeners = new Set();
    const runtime = {
      snapshot:()=>snapshot,
      draft:()=>{},
      subscribe:listener=>{ listeners.add(listener); return ()=>listeners.delete(listener); },
      open() {
        let active = true;
        const ready=()=>{
          if (!active) return;
          snapshot = {state:"ready",rows:Array.from({length:40},(_,i)=>message(i+1)),older:40,
            online:true,draft:"",members:["me","peer"],pins:{me:"first",peer:"second"},
            verifiedSession:{room:name,device:"me",epoch:1,encryptedOnly:true}};
          listeners.forEach(listener=>listener());
        };
        if (waiting) {
          snapshot = {state:"setup",online:true,draft:"",rows:[],older:-1};
          window.finishSetup=ready;
          listeners.forEach(listener=>listener());
        } else requestAnimationFrame(ready);
        return ()=>{ active=false; delete window.finishSetup; };
      },
    };
    navigateScreen("chat",()=>setRoom({entry,directory:{owner:"me",runtime:{room:()=>runtime}}}));
  }
  return <ConfirmationContext.Provider value={async()=>true}>
    {room ? <MlsRoom {...room} onBack={back}/> : <main className="h-app">
      <button onClick={()=>enter(false)}>Direct</button>
      <button onClick={()=>enter(true)}>Group</button>
      <button onClick={()=>enter(true,true)}>Pending group</button>
      <button onClick={()=>enter(false,true)}>Pending direct</button>
    </main>}
  </ConfirmationContext.Provider>;
}

function NoticeFixture() {
  const [state,setState] = useState({});
  useEffect(() => {
    window.showTimeline = setState;
    return () => { delete window.showTimeline; };
  },[]);
  const entry = {name:"fixture",displayName:"Alex",isDirect:true,protocol:"mls",roster:{device:"me",names:{me:"Me",peer:"Alex"}}};
  const view = {state:"ready",members:["me","peer"],pins:{me:"first",peer:"second"},
    verifiedSession:{room:"fixture",device:"me",epoch:1,encryptedOnly:true}};
  const runtime = {subscribe:()=>()=>{},snapshot:()=>view,inspectIdentity:async()=>true};
  return <main className="h-app flex flex-col">
    <Messages user="me" userId="me" currentRoom="fixture" privateTextOnly={!!state.legacy}
      encryptedChat={state.legacy ? null : {entry,runtime}} search={state.search}
      messages={Array.from({length:state.count || 0},(_,i)=>message(i+1))}/>
  </main>;
}

function Fixture() {
  useViewportHeight();
  const arrivalHandler = useRef(null);
  const [rows, setRows] = useState(() => Array.from({ length: 6000 }, (_, index) => message(index + 100)));
  const [target, setTarget] = useState(null);
  const [older, setOlder] = useState(true);
  useEffect(() => {
    const update = ({ detail }) => {
      if (detail === "append") setRows((previous) => [...previous, message(6100)]);
      else if (detail === "live") {
        arrivalHandler.current?.("fixture", "m6101");
        setRows((previous) => [...previous, message(6101)]);
      } else if (Number.isInteger(detail?.burst)) {
        const item = message(detail.burst);
        arrivalHandler.current?.("fixture", item._id);
        setRows((previous) => [...previous, item]);
      } else if (detail === "receipt") {
        setRows((previous) => previous.map((row) => row._id === "m6101" ? { ...row, readBy: ["peer"] } : row));
      } else if (detail?.tick) {
        setRows(previous => previous.map(row => row._id === "m6207"
          ? {...row, pendingState: detail.tick === "Sending" ? "sending" : undefined,
            deliveredTo: ["Delivered","Read"].includes(detail.tick) ? ["peer"] : [],
            readBy: detail.tick === "Read" ? ["peer"] : []}
          : row));
      } else setTarget(detail);
    };
    window.addEventListener("timeline-fixture", update);
    return () => window.removeEventListener("timeline-fixture", update);
  }, []);
  return (
    <main className="h-app flex flex-col">
      <Messages arrivalHandler={arrivalHandler} messages={rows} user="me" userId="me" currentRoom="fixture"
        targetMessageId={target} onTargetReached={() => setTarget(null)}
        hasOlder={older} onLoadOlder={() => {
          setRows((previous) => [...Array.from({ length: 100 }, (_, index) => message(index)), ...previous]);
          setOlder(false);
        }}
      />
      {new URLSearchParams(location.search).has("composer") && <ComposerFixture />}
    </main>
  );
}

async function renderLayoutFixture() {
  const image = async (key, width, height) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#52668b");
    gradient.addColorStop(1, "#84ac9d");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    await cacheAttachment("me", key, blob, attachmentLease("me"));
  };
  setAttachmentAccount("me");
  await Promise.all([
    image("portrait", 240, 420),
    image("portrait:preview", 240, 420),
    image("landscape:preview", 400, 220),
    image("fixture-video:preview", 320, 180),
    image("fixture-pdf:preview", 320, 160),
  ]);
  const make = (id, index, text, more = {}) => ({
    _id: id, user: "Ada", userId: "ada", room: "layout", text,
    timestamp: new Date(2026, 0, 1, 10, index).toISOString(), ...more,
  });
  const abc = "Description with several different words and a final line";
  const rows = [
    make("one", 0, "K"),
    make("short", 1, "Looks good", { user: "me", userId: "me", readBy: ["ada"] }),
    make("long", 2, abc, { user: "me", userId: "me" }),
    make("break", 3, "A deliberately long first line with several normal words\nEnd", { edited: true }),
    make("reaction", 4, "OK", { reactions: [{ emoji: "👍", userIds: ["me", "ada"] }, { emoji: "❤️", userIds: ["taylor"] }] }),
    make("emoji-one", 5, "👨‍👩‍👧‍👦"),
    make("emoji-many", 6, "🇮🇳 ❤️"),
    make("portrait", 7, "", { attachment: { id: "portrait", mimeType: "image/png", name: "Portrait.png" } }),
    make("landscape", 8, "A short caption", { attachment: { id: "landscape", mimeType: "image/png", name: "Landscape.png" } }),
    make("photo-reply", 9, "Nice", { replyTo: { id: "portrait", user: "Ada", text: "Photo" } }),
    make("file", 10, "", { attachment: { id: "fixture-pdf", mimeType: "application/pdf", name: "Very long document name for a file.pdf", size: 320000, pageCount: 2 }, forwarded: true }),
    make("file-reply", 11, "Thanks", { replyTo: { id: "file", user: "Ada", text: "A file" } }),
    make("voice", 12, "", { voice: { id: "voice-demo", duration: 12 } }),
    make("voice-reply", 13, "Agreed", { replyTo: { id: "voice", user: "Ada", text: "Voice message" } }),
    make("video", 14, "", { attachment: { id: "fixture-video", mimeType: "video/mp4", name: "Walk.mp4", duration: 6 } }),
    make("link", 15, "Contact demo@example.com or https://example.com/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ01234567890 for @taylor."),
    make("deleted", 16, "", { deleted: true }),
  ];
  const fixture = {
    onOpenProfile: () => {},
    mentionMembers: [{ id: "taylor", username: "taylor" }],
    onForwardMessage: () => {},
  };
  createRoot(document.querySelector("#root")).render(
    <ConfirmationContext.Provider value={async () => true}>
      <main style={{ height: "100dvh", display: "flex", flexDirection: "column" }}>
        <Messages {...fixture} messages={rows} user="me" userId="me" currentRoom="layout" />
      </main>
    </ConfirmationContext.Provider>,
  );
}

if (location.search === "?opening") createRoot(document.querySelector("#root")).render(<OpeningFixture/>);
else if (location.search === "?notice") createRoot(document.querySelector("#root")).render(<NoticeFixture/>);
else if (location.search === "?gestures") void import("./gestures.browser").then(({ default: Gestures }) =>
  createRoot(document.querySelector("#root")).render(<Gestures />));
else if (new URLSearchParams(location.search).has("layout")) void renderLayoutFixture();
else {
  const profiling = new URLSearchParams(location.search).has("profile");
  createRoot(document.querySelector("#root")).render(profiling
    ? <Profiler id="timeline" onRender={(_, phase, duration) => window.dispatchEvent(new CustomEvent("timeline-profile", { detail: { phase, duration } }))}><Fixture /></Profiler>
    : <Fixture />);
}

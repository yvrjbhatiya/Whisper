import { useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import HomeFilterPager from "../src/utility/HomeFilterPager";
import HomeSearchPage from "../src/utility/HomeSearchPage";
import SwipeToReply from "../src/utility/SwipeToReply";
import SettingsPage from "../src/utility/SettingsPage";
import ProfilePage from "../src/utility/ProfilePage";
import NotificationsPopover from "../src/utility/NotificationsPopover";
import Modal from "../src/utility/Modal";
import { navigateScreen } from "../src/lib/screenMotion";

const filters = ["all", "unread", "groups"];

const searchRooms = [
  {name:"dm",isDirect:true,displayName:"Sam Lee",peerUsername:"sunrise",peerId:"sam",historyCleared:true},
  {name:"group",isPrivate:true,displayName:"Family",historyCleared:true},
  {name:"new",isDirect:true,displayName:"Alex",peerUsername:"alex",requestStatus:"accepted"},
  {name:"joined",isPrivate:true,displayName:"Tennis"},
  {name:"request",isDirect:true,displayName:"Request",requestStatus:"pending"},
  {name:"removed",isPrivate:true,displayName:"Family old",kicked:true},
  {name:"hidden",isPrivate:true,displayName:"Family hidden"},
  {name:"deleted",isDirect:true,displayName:"Sam Lee old",peerDeleted:true},
];

export default function Gestures() {
  const pager = useRef(null);
  const positions = useRef(new Map());
  const [active, setActive] = useState("all");
  const [replies, setReplies] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [route, setRoute] = useState("home");
  const [disabled, setDisabled] = useState(false);
  const [theme, setTheme] = useState("light");
  const [tab, setTab] = useState("activity");
  const user = {id:"a",username:"fixture"};
  if (route === "search") return <HomeSearchPage viewer={user} rooms={searchRooms}
    hiddenRooms={new Set(["hidden"])} onClose={() => setRoute("home")}
    onChat={room => setRoute("opened " + room.name)}/>;
  if (route === "appearance" || route === "profile" || route === "notifications") {
    const back = () => navigateScreen("back", () => setRoute("home"));
    return <main className="screen-content flex flex-col" style={{height:"100dvh"}}>
      <button onClick={back}>close route</button>
      {route === "appearance" && <SettingsPage user={user} rooms={[]} section="appearance"
        themeMode={theme} setThemeMode={mode => {
          document.documentElement.classList.toggle("dark", mode === "dark");
          setTheme(mode);
        }} />}
      {route === "profile" && <ProfilePage user={user} onBack={back}/>}
      {route === "notifications" && <NotificationsPopover tab={tab} setTab={setTab}
        rooms={[]} activity={[]} requests={[]} pending={new Map()}/>}
    </main>;
  }
  return <main className="screen-content flex flex-col" style={{height:"100dvh"}}>
    <div className="relative flex gap-2">
      {filters.map(id => <button key={id} data-filter-id={id} aria-selected={active === id}
        className="relative px-3 py-2 aria-selected:bg-iris-500/10" onClick={() => pager.current.goTo(id)}>
        {id}
      </button>)}
    </div>
    <div>{["appearance","profile","notifications","search"].map(name =>
      <button key={name} onClick={() => navigateScreen("forward", () => setRoute(name))}>{name}</button>)}</div>
    <button onClick={() => setSheet(true)}>sheet</button>
    <button onClick={() => setDisabled(value => !value)}>disable</button>
    <button onClick={() => {
      navigateScreen("forward", () => setRoute("chat"));
      navigateScreen("back", () => setRoute("returned"));
    }}>{route}</button>
    <SwipeToReply onReply={() => setReplies(c => c + 1)}>
      <div data-bubble className="h-12 select-none">reply {replies}</div>
    </SwipeToReply>
    <HomeFilterPager filters={filters} ref={pager} active={active} disabled={disabled}
      onChange={setActive} scrollPositions={positions.current}
      renderPage={id => id === "groups" ? "empty" : <div style={{height:3000}}>{id}</div>} />
    <AnimatePresence>{sheet && <Modal title="Drag" onClose={() => setSheet(false)}><p>content</p></Modal>}</AnimatePresence>
  </main>;
}

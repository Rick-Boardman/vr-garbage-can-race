// Only game chrome lives here: solo entry, status, countdown and the dresser.
// Tables, names, invitations and lobby chat are rendered by the pinned Magna module.
import { mountPlayLobby } from "./vendor/magna-play/12b2dc14c74f/play-lobby.js";
import { createDresser } from "./dresser.js";
import { cleanName, recallName, rememberName } from "./looks.js";

export function createGameUi({ onLook, onAlone }) {
  const dresser = createDresser({ onLook });
  let activeName = "";
  const entry = document.createElement("main");
  entry.id = "play-entry";
  const solo = document.createElement("button");
  solo.id = "ride-alone";
  solo.textContent = "Ride alone · no sign-in needed";
  solo.onclick = onAlone;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const host = document.createElement("div");
  const feedback = document.createElement("button");
  feedback.type = "button";
  feedback.dataset.feedback = "";
  feedback.textContent = "Feedback";
  const daily = document.createElement("section");
  daily.id = "daily-board";
  daily.hidden = true;
  daily.setAttribute("aria-label", "Today's fastest 1000 metres");
  entry.append(solo, feedback, status, daily, host);
  const countdown = document.createElement("p");
  countdown.id = "start-countdown";
  countdown.hidden = true;
  document.body.append(entry, countdown);
  return {
    mount(options) {
      return mountPlayLobby(host, {
        ...options, displayName: recallName(localStorage),
        preview: container => dresser.mount(container),
      });
    },
    show() { dresser.close(); activeName = ""; entry.hidden = false; },
    hide() { dresser.close(); entry.hidden = true; },
    setDaily({ board, scores, mine }) {
      const heading = document.createElement("h2");
      heading.textContent = "Today's fastest 1000 metres";
      const list = document.createElement("ol");
      const line = row => {
        const item = document.createElement("li");
        item.value = row.rank;
        item.textContent = `${row.displayName} · ${row.score.toFixed(board.decimals)} ${board.unit}${row.mine ? " · you" : ""}`;
        return item;
      };
      list.append(...scores.map(line));
      if (mine && !scores.some(row => row.mine)) list.append(line(mine));
      const note = document.createElement("p");
      note.textContent = "Ride alone on today's hill to set a time. Everyone gets the same hill until midnight UTC.";
      daily.replaceChildren(heading, ...(scores.length ? [list] : []), note);
      daily.hidden = false;
    },
    getStatus: () => status.textContent,
    setStatus(text) { status.textContent = text; },
    setHillChrome(which) { if (which === "none") dresser.close(); },
    setCountdown(text) { countdown.textContent = text; countdown.hidden = !text; },
    setName(name) { activeName = cleanName(name); rememberName(localStorage, activeName); },
    name: () => activeName || host.querySelector('input[autocomplete="nickname"]')?.value || recallName(localStorage),
    look: dresser.look,
    styleOpen: dresser.styleOpen,
    stylingOpen: dresser.stylingOpen,
    toggleStyle: dresser.toggleStyle,
  };
}

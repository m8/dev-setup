// Pomofocus-style Pomodoro timer & task list panel inside Herdr's essentials mod.
// Timer state lives in shared("essentials.pomo") and is ticked by Host (always mounted)
// so countdowns, notifications, and chimes keep working even when the panel is hidden.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import {
  appHome, readTextFile, writeTextFile, exec, run, layout, theme, settings,
  notify, shared, setShared, checking,
} from "herdr";

const STORE_KEY = "essentials.pomo";
const STATE_FILE = () => `${appHome()}/pomo.json`;

const MODES = {
  focus: { label: "Pomodoro", short: "Focus" },
  short: { label: "Short Break", short: "Short" },
  long:  { label: "Long Break", short: "Long" },
};

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function defaultState() {
  return {
    day: todayKey(),
    mode: "focus",
    running: false,
    remainingMs: 25 * 60 * 1000,
    endAt: null,
    cycleCount: 0,       // completed focus sessions in current 4-pomo cycle
    completedToday: 0,
    activeTaskId: null,
    tasks: [],           // { id, title, est, done, finished }
    sound: true,
    autoBreak: false,
    durations: { focus: 25, short: 5, long: 15, longEvery: 4 },
  };
}

function durationMs(st, mode = st.mode) {
  const mins = Number(st.durations?.[mode]) || (mode === "focus" ? 25 : mode === "short" ? 5 : 15);
  return Math.max(1, mins) * 60 * 1000;
}

function getState() {
  let st = shared(STORE_KEY);
  if (!st) {
    st = defaultState();
    setShared(STORE_KEY, st);
  }
  return st;
}

function saveState(st, persist = true) {
  setShared(STORE_KEY, { ...st });
  if (persist && !checking()) {
    const clean = { ...st, running: false, endAt: null };
    clean.remainingMs = currentRemainingMs(st);
    writeTextFile(STATE_FILE(), JSON.stringify(clean, null, 2) + "\n").catch(() => {});
  }
}

export function currentRemainingMs(st) {
  if (!st.running || !st.endAt) return Math.max(0, st.remainingMs ?? durationMs(st));
  return Math.max(0, st.endAt - Date.now());
}

function rolloverDay(st) {
  const today = todayKey();
  if (st.day === today) return st;
  const tasks = (st.tasks ?? []).filter((t) => !t.finished);
  const activeTaskId = tasks.some((t) => t.id === st.activeTaskId)
    ? st.activeTaskId
    : (tasks[0]?.id ?? null);
  const next = {
    ...st,
    day: today,
    completedToday: 0,
    cycleCount: 0,
    tasks,
    activeTaskId,
  };
  if (!st.running) {
    next.mode = "focus";
    next.remainingMs = durationMs(next, "focus");
    next.endAt = null;
  }
  return next;
}

export async function loadPomoState() {
  if (checking()) return;
  try {
    const raw = await readTextFile(STATE_FILE());
    if (!raw) return;
    const saved = JSON.parse(raw);
    const base = defaultState();
    let merged = {
      ...base,
      ...saved,
      running: false,
      endAt: null,
      durations: { ...base.durations, ...(saved.durations ?? {}) },
      tasks: Array.isArray(saved.tasks) ? saved.tasks : [],
    };
    merged = rolloverDay(merged);
    if (!merged.remainingMs || merged.remainingMs <= 0) {
      merged.remainingMs = durationMs(merged);
    }
    setShared(STORE_KEY, merged);
  } catch {}
}

function alertFinished(prevMode, nextMode, taskTitle, sound) {
  const title = prevMode === "focus" ? "Pomodoro complete" : "Break over";
  const body = prevMode === "focus"
    ? (taskTitle ? `${taskTitle} — time for a ${MODES[nextMode].label.toLowerCase()}.` : `Time for a ${MODES[nextMode].label.toLowerCase()}.`)
    : "Ready for the next Pomodoro.";
  notify(`${title}: ${body}`);
  exec("sh", ["-c", 'command -v notify-send >/dev/null && notify-send -a Herdr "$1" "$2" >/dev/null 2>&1 || true', "pomo-notify", title, body], { timeout: 3000 }).catch(() => {});
  if (sound) {
    const play =
      's=/usr/share/sounds/freedesktop/stereo/complete.oga; ' +
      '[ -f "$s" ] || s=/usr/share/sounds/freedesktop/stereo/bell.oga; ' +
      'if command -v paplay >/dev/null; then paplay "$s"; ' +
      'elif command -v pw-play >/dev/null; then pw-play "$s"; fi >/dev/null 2>&1 || true';
    exec("sh", ["-c", play], { timeout: 5000 }).catch(() => {});
  }
}

function advancePhase(st, completed) {
  const prevMode = st.mode;
  let nextMode = "focus";
  let cycleCount = st.cycleCount ?? 0;
  let completedToday = st.completedToday ?? 0;
  let tasks = st.tasks;
  let activeTitle = null;

  if (prevMode === "focus") {
    if (completed) {
      completedToday += 1;
      cycleCount += 1;
      if (st.activeTaskId) {
        tasks = st.tasks.map((task) => {
          if (task.id !== st.activeTaskId) return task;
          activeTitle = task.title;
          return { ...task, done: (task.done ?? 0) + 1 };
        });
      }
    }
    const every = Math.max(1, Number(st.durations?.longEvery) || 4);
    nextMode = (completed && cycleCount % every === 0) ? "long" : "short";
  } else {
    nextMode = "focus";
  }

  const nextMs = durationMs(st, nextMode);
  const autoStart = completed && prevMode === "focus" && Boolean(st.autoBreak);
  const next = {
    ...st,
    day: todayKey(),
    mode: nextMode,
    running: autoStart,
    remainingMs: nextMs,
    endAt: autoStart ? Date.now() + nextMs : null,
    cycleCount,
    completedToday,
    tasks,
  };
  saveState(next, true);
  if (completed) alertFinished(prevMode, nextMode, activeTitle, st.sound);
  return next;
}

// Called every second by Host (even when the Pomo panel is hidden).
export function tickPomo() {
  let st = getState();
  if (st.day !== todayKey()) {
    st = rolloverDay(st);
    saveState(st, true);
  }
  if (!st.running || !st.endAt) return false;
  const rem = st.endAt - Date.now();
  if (rem <= 0) {
    advancePhase(st, true);
    return true;
  }
  setShared(STORE_KEY, { ...st, remainingMs: rem });
  return true;
}

function fmtClock(ms) {
  const totalSec = Math.ceil(Math.max(0, ms) / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function finishTimeText(st) {
  const openTasks = st.tasks.filter((t) => !t.finished);
  const remainingPomos = openTasks.reduce((sum, t) => sum + Math.max(0, (t.est ?? 1) - (t.done ?? 0)), 0);
  const focusMs = durationMs(st, "focus");
  const shortMs = durationMs(st, "short");
  const longMs = durationMs(st, "long");
  const every = Math.max(1, Number(st.durations?.longEvery) || 4);

  let totalMs = currentRemainingMs(st);
  const extraPomos = st.mode === "focus" ? Math.max(0, remainingPomos - 1) : remainingPomos;
  let cycle = st.cycleCount ?? 0;
  for (let i = 0; i < extraPomos; i++) {
    cycle += 1;
    totalMs += focusMs + (cycle % every === 0 ? longMs : shortMs);
  }

  const end = new Date(Date.now() + totalMs);
  const hh = String(end.getHours()).padStart(2, "0");
  const mm = String(end.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export class Pomo {
  init(p, cx) {
    this.bare = Boolean(p?.bare);
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.adding = false;
    this.editingSettings = false;
    this.newEst = 1;
    this.taskInput = InputState.new({ placeholder: "What are you working on?" });
    this.taskInput.on("submit", (_e, cx) => this.saveNewTask(cx));
    // Ensure initial state is loaded if Host hasn't loaded yet.
    if (!checking()) {
      getState();
    }
  }

  close() {}

  toggleRun() {
    const st = getState();
    if (st.running) {
      saveState({ ...st, running: false, remainingMs: currentRemainingMs(st), endAt: null }, true);
    } else {
      const rem = currentRemainingMs(st) || durationMs(st);
      saveState({ ...st, running: true, remainingMs: rem, endAt: Date.now() + rem }, true);
    }
  }

  resetTimer() {
    const st = getState();
    saveState({ ...st, running: false, remainingMs: durationMs(st), endAt: null }, true);
  }

  skipPhase() {
    const st = getState();
    advancePhase(st, false);
  }

  setMode(mode) {
    const st = getState();
    if (st.mode === mode && !st.running) return;
    saveState({ ...st, mode, running: false, remainingMs: durationMs(st, mode), endAt: null }, true);
  }

  adjustDuration(key, delta) {
    const st = getState();
    const cur = Number(st.durations?.[key]) || 1;
    const min = key === "longEvery" ? 2 : 1;
    const max = key === "longEvery" ? 8 : 120;
    const nextVal = Math.max(min, Math.min(max, cur + delta));
    const durations = { ...st.durations, [key]: nextVal };
    const next = { ...st, durations };
    if (!st.running && st.mode === key) {
      next.remainingMs = nextVal * 60 * 1000;
    }
    saveState(next, true);
  }

  openAddTask(cx) {
    this.adding = true;
    this.newEst = 1;
    this.taskInput.set_value("");
    this.taskInput.focus();
    cx.notify();
  }

  cancelAddTask(cx) {
    this.adding = false;
    this.handle.focus();
    cx.notify();
  }

  saveNewTask(cx) {
    const title = this.taskInput.value().trim();
    if (!title) { this.cancelAddTask(cx); return; }
    const st = getState();
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const task = { id, title, est: Math.max(1, this.newEst), done: 0, finished: false };
    const activeTaskId = st.activeTaskId && st.tasks.some((t) => t.id === st.activeTaskId && !t.finished)
      ? st.activeTaskId
      : id;
    saveState({ ...st, activeTaskId, tasks: [...st.tasks, task] }, true);
    this.adding = false;
    this.handle.focus();
    cx.notify();
  }

  selectTask(id) {
    const st = getState();
    saveState({ ...st, activeTaskId: st.activeTaskId === id ? null : id }, true);
  }

  toggleTaskDone(id) {
    const st = getState();
    const tasks = st.tasks.map((t) => (t.id === id ? { ...t, finished: !t.finished } : t));
    let activeTaskId = st.activeTaskId;
    const toggled = tasks.find((t) => t.id === id);
    if (toggled?.finished && activeTaskId === id) {
      activeTaskId = tasks.find((t) => !t.finished)?.id ?? null;
    }
    saveState({ ...st, activeTaskId, tasks }, true);
  }

  bumpEst(id, delta) {
    const st = getState();
    const tasks = st.tasks.map((t) => (t.id === id ? { ...t, est: Math.max(1, Math.min(20, (t.est ?? 1) + delta)) } : t));
    saveState({ ...st, tasks }, true);
  }

  deleteTask(id) {
    const st = getState();
    const tasks = st.tasks.filter((t) => t.id !== id);
    const activeTaskId = st.activeTaskId === id ? (tasks.find((t) => !t.finished)?.id ?? null) : st.activeTaskId;
    saveState({ ...st, activeTaskId, tasks }, true);
  }

  clearFinished() {
    const st = getState();
    saveState({ ...st, tasks: st.tasks.filter((t) => !t.finished) }, true);
  }

  modeAccent(t, mode) {
    if (mode === "short") return t.ansi6;
    if (mode === "long") return t.accent;
    return t.ansi1;
  }

  renderSettings(t, st) {
    const row = (id, label, key, unit) => h_flex().id(`pomo-cfg-${id}`).h(26).items_center().gap(6)
      .child(div().flex_1().text_size(11.5).text_color(t.muted).child(label))
      .child(div().id(`pomo-dec-${id}`).w(22).h(22).rounded(4).bg(t.background).cursor_pointer()
        .flex().items_center().justify_center().text_color(t.foreground)
        .hover((s) => s.bg(t.hover))
        .on_click(() => this.adjustDuration(key, -1)).child("−"))
      .child(div().w(44).text_center().text_size(11.5).font_semibold()
        .child(`${st.durations[key]}${unit}`))
      .child(div().id(`pomo-inc-${id}`).w(22).h(22).rounded(4).bg(t.background).cursor_pointer()
        .flex().items_center().justify_center().text_color(t.foreground)
        .hover((s) => s.bg(t.hover))
        .on_click(() => this.adjustDuration(key, 1)).child("+"));

    return v_flex().mx(10).mt(8).p(10).gap(4).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .child(row("focus", "Pomodoro", "focus", "m"))
      .child(row("short", "Short break", "short", "m"))
      .child(row("long", "Long break", "long", "m"))
      .child(row("every", "Long break every", "longEvery", "×"))
      .child(h_flex().h(26).items_center().gap(6).pt(2)
        .child(div().flex_1().text_size(11.5).text_color(t.muted).child("Auto-start breaks"))
        .child(div().id("pomo-auto-break").px(8).py(2).rounded(4).cursor_pointer().text_size(11)
          .bg(st.autoBreak ? t.selected : t.background)
          .text_color(st.autoBreak ? t.foreground : t.dim)
          .hover((s) => s.bg(t.hover))
          .on_click(() => saveState({ ...st, autoBreak: !st.autoBreak }, true))
          .child(st.autoBreak ? "On" : "Off")));
  }

  renderAddForm(t) {
    return v_flex().mx(10).mb(8).p(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.accent)
      .child(Input.new(this.taskInput).small())
      .child(h_flex().items_center().gap(6)
        .child(div().text_size(11).text_color(t.dim).child("Est pomodoros:"))
        .child(div().id("pomo-new-dec").w(22).h(22).rounded(4).bg(t.background).cursor_pointer()
          .flex().items_center().justify_center().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.newEst = Math.max(1, this.newEst - 1); cx.notify(); }).child("−"))
        .child(div().w(20).text_center().font_semibold().child(String(this.newEst)))
        .child(div().id("pomo-new-inc").w(22).h(22).rounded(4).bg(t.background).cursor_pointer()
          .flex().items_center().justify_center().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.newEst = Math.min(20, this.newEst + 1); cx.notify(); }).child("+"))
        .child(div().flex_1())
        .child(div().id("pomo-new-cancel").px(8).py(4).rounded(5).cursor_pointer().text_size(11.5)
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.cancelAddTask(cx)).child("Cancel"))
        .child(div().id("pomo-new-save").px(10).py(4).rounded(5).cursor_pointer().text_size(11.5)
          .bg(t.accent).text_color(t.background).font_semibold()
          .on_click((_e, cx) => this.saveNewTask(cx)).child("Save")));
  }

  render() {
    const t = theme(), font = settings();
    const st = getState();
    const accent = this.modeAccent(t, st.mode);
    const remMs = currentRemainingMs(st);
    const totalMs = durationMs(st);
    const pct = Math.max(0, Math.min(1, 1 - remMs / totalMs));
    const activeTask = st.tasks.find((x) => x.id === st.activeTaskId && !x.finished) ?? null;

    const totalDone = st.tasks.reduce((s, x) => s + (x.done ?? 0), 0);
    const totalEst = st.tasks.reduce((s, x) => s + (x.est ?? 1), 0);
    const hasFinished = st.tasks.some((x) => x.finished);

    return v_flex().id("pomo-panel").track_focus(this.handle).size_full().min_h(0)
      .bg(t.background).when(!this.bare, (el) => el.rounded(10).overflow_hidden().border_1().border_color(t.border))
      .text_size(12).text_color(t.foreground)
      .on_mouse_down("left", () => { if (!this.adding) this.handle.focus(); })
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") {
          if (this.adding) { this.cancelAddTask(cx); cx.stop_propagation(); }
          else if (this.editingSettings) { this.editingSettings = false; cx.notify(); cx.stop_propagation(); }
          return;
        }
        if (this.adding || e.modifiers.control || e.modifiers.alt || e.modifiers.platform) return;
        if (k === "space") this.toggleRun();
        else if (k === "r") this.resetTimer();
        else if (k === "s") this.skipPhase();
        else if (k === "a" || k === "n") this.openAddTask(cx);
        else if (k === "1") this.setMode("focus");
        else if (k === "2") this.setMode("short");
        else if (k === "3") this.setMode("long");
        else return;
        cx.stop_propagation();
      })
      // Header
      .child(h_flex().h(38).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().text_size(13).child("Pomofocus"))
        .child(div().px(6).py(1).rounded(4).bg(t.surface).text_size(10.5).text_color(accent)
          .child(`#${(st.completedToday ?? 0) + 1}`))
        .child(div().flex_1())
        .child(div().id("pomo-sound").px(6).py(2).rounded(4).cursor_pointer().text_size(11.5)
          .tooltip(st.sound ? "Sound on (click to mute)" : "Sound muted (click to unmute)")
          .text_color(st.sound ? t.foreground : t.dim)
          .hover((s) => s.bg(t.hover))
          .on_click(() => saveState({ ...st, sound: !st.sound }, true))
          .child(st.sound ? "Sound" : "Muted"))
        .child(div().id("pomo-settings").px(6).py(2).rounded(4).cursor_pointer().text_size(12)
          .tooltip("Timer durations")
          .when(this.editingSettings, (el) => el.bg(t.selected))
          .text_color(this.editingSettings ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.editingSettings = !this.editingSettings; cx.notify(); })
          .child("⚙")))
      // Collapsible duration settings
      .when(this.editingSettings, (el) => el.child(this.renderSettings(t, st)))
      // Pomofocus timer card
      .child(v_flex().m(10).p(12).gap(10).rounded(10).bg(t.surface).border_1().border_color(st.running ? accent : t.border)
        // Mode switcher pills
        .child(h_flex().gap(4).justify_center()
          .children(["focus", "short", "long"].map((m) => {
            const active = st.mode === m;
            return div().id(`pomo-mode-${m}`).px(8).py(4).rounded(6).cursor_pointer().text_size(11.5)
              .when(active, (el) => el.bg(t.selected).font_semibold())
              .text_color(active ? this.modeAccent(t, m) : t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => this.setMode(m))
              .child(MODES[m].label);
          })))
        // Big countdown display
        .child(div().py(4).text_center().font_family(font.font_family).text_size(40).font_semibold()
          .text_color(st.running ? accent : t.foreground)
          .child(fmtClock(remMs)))
        // Progress bar
        .child(div().h(4).w_full().rounded(2).bg(t.background).overflow_hidden()
          .child(div().h_full().bg(accent).w(Math.round(pct * 260))))
        // Controls: START/PAUSE + Reset + Skip
        .child(h_flex().gap(6).justify_center().items_center().pt(2)
          .child(div().id("pomo-reset").px(8).py(6).rounded(6).cursor_pointer().text_size(11.5)
            .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Reset timer (r)")
            .on_click(() => this.resetTimer()).child("Reset"))
          .child(div().id("pomo-toggle").px(20).py(6).rounded(6).cursor_pointer().text_size(12.5).font_semibold()
            .bg(accent).text_color(t.background)
            .tooltip("Start / Pause (Space)")
            .on_click(() => this.toggleRun())
            .child(st.running ? "PAUSE" : "START"))
          .child(div().id("pomo-skip").px(8).py(6).rounded(6).cursor_pointer().text_size(11.5)
            .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Skip to next phase (s)")
            .on_click(() => this.skipPhase()).child("Skip ⏭")))
        // Active task subtitle
        .child(div().text_center().truncate().text_size(11.5)
          .text_color(activeTask ? t.foreground : t.dim)
          .child(activeTask
            ? `${activeTask.title} (${activeTask.done ?? 0}/${activeTask.est ?? 1})`
            : (st.mode === "focus" ? "Time to focus!" : "Time for a break!"))))
      // Tasks header
      .child(h_flex().px(12).pt(2).pb(6).items_center().gap(6)
        .child(div().font_semibold().text_size(12).text_color(t.muted).child("Tasks"))
        .child(div().flex_1())
        .when(hasFinished, (el) => el.child(div().id("pomo-clear").px(6).py(2).rounded(4).cursor_pointer()
          .text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.clearFinished()).child("Clear done")))
        .child(div().id("pomo-add-btn").px(7).py(2).rounded(5).cursor_pointer().text_size(11.5)
          .bg(t.surface).text_color(t.foreground).hover((s) => s.bg(t.hover))
          .tooltip("Add task (a)")
          .on_click((_e, cx) => this.openAddTask(cx)).child("+ Add")))
      // Inline add form
      .when(this.adding, (el) => el.child(this.renderAddForm(t)))
      // Task list
      .child(v_flex().id("pomo-tasks").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(10).pb(8).gap(4)
        .children(st.tasks.map((task) => {
          const isActive = task.id === st.activeTaskId && !task.finished;
          return h_flex().id(`pomo-t-${task.id}`).px(8).py(6).gap(8).rounded(6).items_center().cursor_pointer()
            .bg(isActive ? t.selected : t.surface)
            .border_l(3).border_color(isActive ? accent : t.border)
            .hover((s) => s.bg(t.hover))
            .on_click(() => this.selectTask(task.id))
            .child(div().id(`pomo-chk-${task.id}`).w(16).h(16).rounded(8).cursor_pointer().flex_none()
              .flex().items_center().justify_center().text_size(11)
              .bg(task.finished ? t.ansi2 : t.background)
              .text_color(task.finished ? t.background : t.dim)
              .on_click((_e, cx) => { cx.stop_propagation(); this.toggleTaskDone(task.id); })
              .child(task.finished ? "✓" : ""))
            .child(div().flex_1().min_w(0).truncate().text_size(12)
              .text_color(task.finished ? t.dim : t.foreground)
              .child(task.title))
            .child(div().id(`pomo-est-dec-${task.id}`).px(3).rounded(3).cursor_pointer().text_size(11).text_color(t.dim)
              .hover((s) => s.bg(t.surface).text_color(t.foreground))
              .on_click((_e, cx) => { cx.stop_propagation(); this.bumpEst(task.id, -1); }).child("−"))
            .child(div().flex_none().font_family(font.font_family).text_size(11).text_color(t.muted)
              .child(`${task.done ?? 0}/${task.est ?? 1}`))
            .child(div().id(`pomo-est-inc-${task.id}`).px(3).rounded(3).cursor_pointer().text_size(11).text_color(t.dim)
              .hover((s) => s.bg(t.surface).text_color(t.foreground))
              .on_click((_e, cx) => { cx.stop_propagation(); this.bumpEst(task.id, 1); }).child("+"))
            .child(div().id(`pomo-del-${task.id}`).px(4).rounded(3).cursor_pointer().text_size(11).text_color(t.dim)
              .hover((s) => s.bg(t.surface).text_color(t.ansi1))
              .on_click((_e, cx) => { cx.stop_propagation(); this.deleteTask(task.id); }).child("×"));
        }))
        .when(st.tasks.length === 0 && !this.adding, (el) => el.child(div().id("pomo-empty")
          .p(14).rounded(8).border_1().border_color(t.border).text_center().cursor_pointer()
          .text_size(11.5).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.openAddTask(cx))
          .child("+ Add your first task"))))
      // Bottom Pomofocus summary bar
      .child(h_flex().h(34).flex_none().px(12).gap(12).items_center().justify_center()
        .border_t(1).border_color(t.border).bg(t.surface).text_size(11.5).text_color(t.muted)
        .child(h_flex().gap(4)
          .child(div().text_color(t.dim).child("Pomos:"))
          .child(div().font_semibold().text_color(t.foreground)
            .child(st.tasks.length ? `${totalDone}/${totalEst}` : String(st.completedToday ?? 0))))
        .child(div().text_color(t.dim).child("•"))
        .child(h_flex().gap(4)
          .child(div().text_color(t.dim).child("Finish at"))
          .child(div().font_semibold().text_color(t.foreground).child(finishTimeText(st)))));
  }
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// Compact top-bar Pomodoro button: shows "Pomo" when idle, live countdown when running.
export class PomoChip {
  init() {
    if (!checking()) getState();
  }

  close() {}

  togglePanel() {
    const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    if (panel && !panel.hidden && body?.active === "pomo") {
      run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child: "pomo" });
      run("layout.show", { id: "panel" });
    }
  }

  render() {
    const t = theme(), font = settings();
    const st = getState();
    const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    const open = Boolean(panel && !panel.hidden && body?.active === "pomo");
    const accent = st.mode === "short" ? t.ansi6 : st.mode === "long" ? t.accent : t.ansi1;
    const clock = fmtClock(currentRemainingMs(st));
    const label = st.running ? clock : "Pomo";

    return h_flex().id("pomo-chip-wrap").size_full().items_end().justify_center().pl(8)
      .child(h_flex().h(35).items_center()
        .child(h_flex().id("pomo-chip").h(28).px(9).gap(6).flex_none().items_center().rounded(7).cursor_pointer()
          .text_size(12.5)
          .when(open, (el) => el.bg(t.selected))
          .text_color(st.running ? accent : open ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover).text_color(st.running ? accent : t.foreground))
          .tooltip(st.running ? `Pomofocus running (${clock}) — Ctrl+Shift+M` : "Pomofocus timer (Ctrl+Shift+M)")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => this.togglePanel())
          .child(svg("mods/essentials/pomo.svg").size(14).flex_none())
          .child(div().w(42).flex_none().when(st.running, (el) => el.font_family(font.font_family).font_semibold()).child(label))));
  }
}

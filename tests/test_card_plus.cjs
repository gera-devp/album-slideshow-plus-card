// Album Slideshow Plus card features: spotlight badge, story caption,
// Ken Burns motion, progress bar, sleep screen and the new options.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const filename = path.join(__dirname, "../custom_components/album_slideshow_plus/www/album-slideshow-plus-card.js");
const source = fs.readFileSync(filename, "utf8");
const context = vm.createContext({
  console, setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
  requestAnimationFrame: (fn) => fn(), getComputedStyle: () => ({ width: "40px" }), Intl, Date,
  CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
});
vm.runInContext(source.slice(0, source.indexOf("\ndefineAlbumSlideshowCards();")), context);
const Card = vm.runInContext("createAlbumSlideshowCardClass(class {})", context);
const Editor = vm.runInContext("createAlbumSlideshowCardEditorClass(class {})", context);

function card(config = {}) {
  const instance = Object.create(Card.prototype);
  instance.setConfig({ entity: "camera.test", ...config });
  instance._hass = { locale: { language: "en" }, config: { time_zone: "UTC" } };
  return instance;
}

function fakeElement() {
  const props = new Map();
  const classes = new Set();
  return {
    style: {
      setProperty: (key, value) => props.set(key, value),
      removeProperty: (key) => props.delete(key),
      get: (key) => props.get(key),
    },
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name),
    },
    offsetWidth: 1,
    hidden: true,
    textContent: "",
    props,
  };
}

test("new card options are parsed with safe defaults", () => {
  const c = card()._config;
  assert.equal(c.motion, "none");
  assert.equal(c.progress_bar, "none");
  assert.equal(c.sleep_screen, "black");
  assert.equal(c.sleep_clock, true);
  assert.equal(c.burn_in_shift, 0);
  const custom = card({ motion: "Ken_Burns", motion_zoom: 9, progress_bar: "bottom", sleep_screen: "dim", burn_in_shift: 100 })._config;
  assert.equal(custom.motion, "ken_burns");
  assert.equal(custom.motion_zoom, 1.5);
  assert.equal(custom.progress_bar, "bottom");
  assert.equal(custom.sleep_screen, "dim");
  assert.equal(custom.burn_in_shift, 40);
  assert.equal(card({ motion: "spin", progress_bar: "left" })._config.motion, "none");
});

test("spotlight and story are accepted caption fields", () => {
  const c = card({ captions: [{ show: ["spotlight", "story", "date"] }] })._config;
  assert.deepEqual([...c.captions[0].show], ["spotlight", "story", "date"]);
  assert.equal(c.captions[0].spotlight_new_text, "New photo");
});

test("spotlight badge text for new photos and memories", () => {
  const instance = card({ captions: [{ show: ["spotlight"] }] });
  const cap = instance._config.captions[0];
  instance._captionData = { spotlight: "new", added_at: null };
  assert.equal(instance._spotlightText(cap), "New photo");
  instance._captionData = { spotlight: "memory", memory_years_ago: 3 };
  assert.equal(instance._spotlightText(cap), "On this day · 3 years ago");
  instance._captionData = { spotlight: "memory", memory_years_ago: null };
  assert.equal(instance._spotlightText(cap), "On this day");
  instance._captionData = { spotlight: null };
  assert.equal(instance._spotlightText(cap), "");
  const customized = card({ captions: [{ show: ["spotlight"], spotlight_new_text: "Just added ({count} today)" }] });
  customized._captionData = { spotlight: "new", new_photo_count: 4 };
  assert.equal(customized._spotlightText(customized._config.captions[0]), "Just added (4 today)");
});

test("slide-wide fields appear once on a paired slide", () => {
  const instance = card({ captions: [{ show: ["spotlight", "date"] }] });
  instance._captionData = { spotlight: "new" };
  const cap = instance._config.captions[0];
  const first = instance._captionLines({ captured_at: null }, cap, new Date(), 0);
  const second = instance._captionLines({ captured_at: null }, cap, new Date(), 1);
  assert.deepEqual([...first], ["New photo"]);
  assert.deepEqual([...second], []);
});

test("story caption shows the position", () => {
  const instance = card({ captions: [{ show: ["story"] }] });
  instance._captionData = { story_position: "2/4" };
  assert.equal(instance._storyText(), "2 / 4");
  instance._captionData = { story_position: null };
  assert.equal(instance._storyText(), "");
});

test("Ken Burns animates only the visible layer, and continues on a same-photo re-render", () => {
  const instance = card({ motion: "ken_burns", motion_zoom: 1.2, duration: 600 });
  const a = fakeElement();
  const b = fakeElement();
  instance.shadowRoot = { getElementById: (id) => ({ a, b }[id]) };
  instance._showing = "a";
  instance._applyMotion({ holdSeconds: 30 }, false);
  assert.ok(a.classList.contains("kb"));
  assert.ok(!b.classList.contains("kb"));
  assert.equal(a.props.get("--kb-dur"), "30600ms");
  assert.equal(a.props.get("--kb-delay"), "0ms");
  const motion = instance._motion;
  for (const end of [motion.from, motion.to]) {
    // Pans stay inside the zoomed image's overhang.
    assert.ok(Math.abs(end.x) <= 10 && Math.abs(end.y) <= 10);
  }
  motion.startedAt -= 5000;
  instance._showing = "b";
  instance._applyMotion({ holdSeconds: 30 }, true);
  assert.equal(instance._motion, motion);
  assert.ok(b.classList.contains("kb"));
  assert.match(b.props.get("--kb-delay"), /^-50\d\dms$/);
  const still = card({ motion: "none" });
  still.shadowRoot = instance.shadowRoot;
  still._showing = "b";
  still._applyMotion({ holdSeconds: 30 }, false);
  assert.ok(!b.classList.contains("kb"));
});

test("progress bar runs to the slide's end and freezes while held", () => {
  const instance = card({ progress_bar: "bottom" });
  const fill = fakeElement();
  instance.shadowRoot = { getElementById: (id) => (id === "progress-fill" ? fill : null) };
  instance._displayedFrameId = 7;
  const now = Date.now();
  instance._syncProgress({ slide_ends_at: (now + 30000) / 1000, slide_hold_seconds: 60 }, true);
  assert.match(fill.style.transition, /^width (29|30)\d{3}ms linear$/);
  assert.equal(fill.style.width, "100%");
  instance._syncProgress({ slide_ends_at: null, slide_hold_seconds: 60, paused: true });
  assert.equal(fill.style.transition, "none");
  assert.equal(fill.style.width, "40px");
});

test("sleep overlay follows the camera's sleeping attribute", () => {
  const instance = card({ sleep_screen: "black", sleep_clock: true });
  const overlay = fakeElement();
  const clock = fakeElement();
  instance.shadowRoot = { getElementById: (id) => ({ sleep: overlay, "sleep-clock": clock }[id]) };
  instance._formatCurrentTime = () => "23:15";
  instance._syncSleep({ sleeping: true });
  assert.equal(overlay.hidden, false);
  assert.ok(overlay.classList.contains("show"));
  assert.equal(clock.textContent, "23:15");
  instance._syncSleep({ sleeping: false });
  assert.ok(!overlay.classList.contains("show"));
  const off = card({ sleep_screen: "none" });
  const overlay2 = fakeElement();
  off.shadowRoot = { getElementById: () => overlay2 };
  off._syncSleep({ sleeping: true });
  assert.ok(!overlay2.classList.contains("show"));
});

test("editor writes only non-default Plus options", () => {
  const editor = Object.create(Editor.prototype);
  editor._config = { type: "custom:album-slideshow-plus-card", entity: "camera.test" };
  editor._siblings = null;
  let written = null;
  editor.dispatchEvent = (event) => { written = event.detail.config; };
  editor._valueChanged({
    stopPropagation() {},
    detail: { value: { entity: "camera.test", motion: "ken_burns", motion_zoom: 1.15, progress_bar: "top",
      progress_color: "", sleep_screen: "black", sleep_clock: true, burn_in_shift: 6 } },
  });
  assert.equal(written.motion, "ken_burns");
  assert.equal(written.motion_zoom, undefined);
  assert.equal(written.progress_bar, "top");
  assert.equal(written.sleep_screen, undefined);
  assert.equal(written.burn_in_shift, 6);
});

// --- Transitions (1.3.0) ---------------------------------------------------

const ANIMATED = vm.runInContext("ANIMATED_TRANSITIONS", context);

test("the card and the device offer the same transitions", () => {
  const constPy = fs.readFileSync(path.join(__dirname, "../custom_components/album_slideshow_plus/const.py"), "utf8");
  const block = constPy.slice(constPy.indexOf("SLIDE_TRANSITION_OPTIONS = ["), constPy.indexOf("]", constPy.indexOf("SLIDE_TRANSITION_OPTIONS = [")));
  const device = [...block.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(device, ["random", "none", ...ANIMATED]);
  const editorEffects = [...vm.runInContext("EFFECT_OPTIONS", context).map((o) => o.value)];
  assert.deepEqual(editorEffects, [...ANIMATED]);
});

test("every effect has enter, show and exit poses", () => {
  const styles = card()._transitionStyles();
  for (const effect of ANIMATED) {
    for (const pose of ["enter", "show", "exit"]) {
      assert.ok(styles.includes(`.layer.t-${effect}.${pose}`), `${effect} ${pose}`);
    }
  }
});

test("Device setting follows the camera's transition and time", () => {
  const instance = card();
  assert.equal(instance._config.transition, "auto");
  assert.equal(instance._config.duration, null);
  const attrs = { transition: "circle", transition_duration_ms: 1200 };
  assert.equal(instance._pickTransition(attrs), "circle");
  assert.equal(instance._durationMs(attrs), 1200);
  // Missing or unknown values fall back to Random and 600 ms.
  assert.ok(ANIMATED.includes(instance._pickTransition({ transition: "spin" })));
  assert.equal(instance._durationMs({}), 600);
  // The card's own choice wins over the device's.
  const own = card({ transition: "Wipe-Up", duration: 900 });
  assert.equal(own._pickTransition(attrs), "wipe-up");
  assert.equal(own._durationMs(attrs), 900);
  assert.throws(() => card({ transition: "spin" }), /unknown transition/);
});

test("Random picks only the chosen effects and never the same twice running", () => {
  const instance = card({ transition: "random", transitions: ["fade", "Flip", "bogus"] });
  assert.deepEqual([...instance._config.transitions], ["fade", "flip"]);
  let last = null;
  for (let i = 0; i < 40; i += 1) {
    const pick = instance._pickTransition({});
    assert.ok(pick === "fade" || pick === "flip");
    assert.notEqual(pick, last);
    last = pick;
  }
  // A device set to Random uses the card's chosen effects too.
  const auto = card({ transitions: ["split"] });
  assert.equal(auto._pickTransition({ transition: "random" }), "split");
  // None chosen: all effects.
  const all = new Set();
  const any = card({ transition: "random" });
  for (let i = 0; i < 400; i += 1) all.add(any._pickTransition({}));
  assert.equal(all.size, ANIMATED.length);
});

test("a swap plays the transition at the resolved duration", () => {
  const instance = card();
  const els = { a: fakeElement(), b: fakeElement(), "blur-a": fakeElement(), "blur-b": fakeElement(), stage: fakeElement() };
  instance.shadowRoot = { getElementById: (id) => els[id] || null };
  instance._renderCaptions = () => {};
  instance._hass.states = { "camera.test": { attributes: { transition: "flip", transition_duration_ms: 1500 } } };
  instance._showing = "a";
  instance._performSwap("one.jpg", "cover", false, null);
  instance._performSwap("two.jpg", "cover", false, null);
  assert.equal(els.stage.props.get("--t-dur"), "1500ms");
  assert.ok(els.b.classList.contains("t-flip") && els.b.classList.contains("show"));
  assert.ok(els.a.classList.contains("t-flip") && els.a.classList.contains("exit"));
});

test("new cards follow the device, and the editor keeps only real choices", () => {
  assert.deepEqual(Object.keys(Card.getStubConfig({ states: { "camera.album_slideshow_plus_x": {} }, entities: {} })).sort(), ["entity", "type"]);
  const editor = Object.create(Editor.prototype);
  editor._config = { type: "custom:album-slideshow-plus-card", entity: "camera.test" };
  editor._siblings = null;
  let written = null;
  editor.dispatchEvent = (event) => { written = event.detail.config; };
  const save = (value) => editor._valueChanged({ stopPropagation() {}, detail: { value: { entity: "camera.test", ...value } } });
  save({ transition: "auto", transitions: ["flip", "fade"], duration: undefined });
  assert.equal(written.transition, undefined);
  assert.deepEqual([...written.transitions], ["fade", "flip"]);
  assert.equal(written.duration, undefined);
  save({ transition: "random", transitions: [...ANIMATED], duration: 800 });
  assert.equal(written.transition, "random");
  assert.equal(written.transitions, undefined);
  assert.equal(written.duration, 800);
});

test("the editor shows and sets the device's transition", () => {
  const editor = Object.create(Editor.prototype);
  const calls = [];
  editor._hass = {
    states: {
      "select.x_transition": { state: "circle", attributes: { options: ["random", "none", "circle"] } },
      "number.x_transition_time": { state: "900", attributes: { min: 100, max: 5000, step: 1 } },
    },
    callService: (...args) => calls.push(args),
  };
  editor._siblings = { slide_transition: "select.x_transition", slide_transition_ms: "number.x_transition_time" };
  const names = editor._liveSchema().map((item) => item.name);
  assert.ok(names.includes("live_slide_transition") && names.includes("live_slide_transition_ms"));
  const select = editor._liveSchema().find((item) => item.name === "live_slide_transition");
  assert.equal(select.selector.select.options.find((o) => o.value === "circle").label, "Circle (opens from the centre)");
  const data = editor._liveDataFromStates();
  assert.equal(data.live_slide_transition, "circle");
  assert.equal(data.live_slide_transition_ms, 900);
  editor._applyLive("slide_transition", "flip");
  editor._applyLive("slide_transition_ms", "1200");
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["select", "select_option", { entity_id: "select.x_transition", option: "flip" }],
    ["number", "set_value", { entity_id: "number.x_transition_time", value: 1200 }],
  ]);
});

// --- Full screen (1.4.0) ---------------------------------------------------

function fakeCard({ popover = true } = {}) {
  const el = fakeElement();
  const attrs = new Map();
  const listeners = {};
  el.open = false;
  el.setAttribute = (key, value) => attrs.set(key, value);
  el.removeAttribute = (key) => { attrs.delete(key); if (key === "popover") el.open = false; };
  el.hasAttribute = (key) => attrs.has(key);
  if (popover) {
    el.showPopover = () => { if (!attrs.has("popover")) throw new Error("not a popover"); el.open = true; };
    el.hidePopover = () => { el.open = false; };
  }
  el.matches = (selector) => (selector === ":popover-open" ? el.open : false);
  el.addEventListener = (type, fn) => { (listeners[type] ||= new Set()).add(fn); };
  el.removeEventListener = (type, fn) => listeners[type]?.delete(fn);
  el.fire = (type, init) => {
    const result = { stopped: false, prevented: false };
    const event = { type, ...init, stopPropagation: () => { result.stopped = true; }, preventDefault: () => { result.prevented = true; } };
    for (const fn of [...(listeners[type] || [])]) fn(event);
    return result;
  };
  return el;
}

function fullScreenCard(config, haCard) {
  const instance = card({ full_screen: true, ...config });
  instance.shadowRoot = { querySelector: (selector) => (selector === "ha-card" ? haCard : null) };
  Object.defineProperty(instance, "isConnected", { value: true, configurable: true, writable: true });
  return instance;
}

test("full screen is off unless asked for, with a sane idle time", () => {
  assert.equal(card()._config.full_screen, false);
  assert.equal(card()._config.full_screen_idle_seconds, 10);
  assert.equal(card({ full_screen: "yes" })._config.full_screen, false);
  assert.equal(card({ full_screen: true, full_screen_idle_seconds: 1 })._config.full_screen_idle_seconds, 2);
  assert.equal(card({ full_screen: true, full_screen_idle_seconds: 9999 })._config.full_screen_idle_seconds, 600);
});

test("full screen covers the dashboard, steps aside for the top edge and comes back", () => {
  const timers = [];
  const saved = { setTimeout: context.setTimeout, innerHeight: context.innerHeight };
  context.setTimeout = (fn) => { timers.push(fn); return timers.length; };
  context.innerHeight = 1000;
  try {
    const haCard = fakeCard();
    const instance = fullScreenCard({ full_screen_idle_seconds: 30 }, haCard);
    instance._syncFullScreen();
    assert.ok(haCard.open && haCard.classList.contains("fs"));
    assert.equal(haCard.classList.contains("fs-fixed"), false);
    // Editing the dashboard or the card puts it back in its place.
    instance.editMode = true;
    assert.equal(haCard.open, false);
    instance.editMode = false;
    instance.preview = true;
    assert.equal(haCard.open, false);
    instance.preview = false;
    assert.ok(haCard.open);
    // Below the top edge a click is an ordinary click; so is a finger
    // sliding along the top.
    assert.deepEqual({ ...haCard.fire("click", { clientY: 400 }) }, { stopped: false, prevented: false });
    haCard.fire("pointermove", { clientY: 10, pointerType: "touch" });
    assert.ok(haCard.open);
    // A tap on the top edge shows the header and does nothing else.
    assert.deepEqual({ ...haCard.fire("click", { clientY: 100 }) }, { stopped: true, prevented: true });
    assert.equal(haCard.open, false);
    assert.equal(haCard.classList.contains("fs"), false);
    assert.equal(timers.length, 1);
    // Left alone, it covers the header again.
    timers.shift()();
    assert.ok(haCard.open);
    // A mouse pointing at the top edge shows it too.
    haCard.fire("pointermove", { clientY: 20, pointerType: "mouse" });
    assert.equal(haCard.open, false);
    // Leaving the view resets it: full screen again next time.
    instance.isConnected = false;
    instance._fsRevealed = false;
    instance._syncFullScreen();
    assert.equal(haCard.open, false);
    instance.isConnected = true;
    instance._syncFullScreen();
    assert.ok(haCard.open);
  } finally {
    context.setTimeout = saved.setTimeout;
    context.innerHeight = saved.innerHeight;
  }
});

test("browsers without popovers get a fixed overlay", () => {
  const haCard = fakeCard({ popover: false });
  const instance = fullScreenCard({}, haCard);
  instance._syncFullScreen();
  assert.ok(haCard.classList.contains("fs") && haCard.classList.contains("fs-fixed"));
  instance.preview = true;
  assert.equal(haCard.classList.contains("fs"), false);
});

test("the editor offers full screen and saves only real choices", () => {
  const editor = Object.create(Editor.prototype);
  editor._config = { type: "custom:album-slideshow-plus-card", entity: "camera.test" };
  editor._siblings = null;
  const names = () => JSON.stringify(editor._schema());
  assert.ok(names().includes('"full_screen"'));
  assert.equal(names().includes("full_screen_idle_seconds"), false);
  editor._config = { ...editor._config, full_screen: true };
  assert.ok(names().includes("full_screen_idle_seconds"));
  let written = null;
  editor.dispatchEvent = (event) => { written = event.detail.config; };
  const save = (value) => editor._valueChanged({ stopPropagation() {}, detail: { value: { entity: "camera.test", ...value } } });
  save({ full_screen: true, full_screen_idle_seconds: 10 });
  assert.equal(written.full_screen, true);
  assert.equal(written.full_screen_idle_seconds, undefined);
  save({ full_screen: true, full_screen_idle_seconds: 45 });
  assert.equal(written.full_screen_idle_seconds, 45);
  save({ full_screen: false, full_screen_idle_seconds: 45 });
  assert.equal(written.full_screen, undefined);
  assert.equal(written.full_screen_idle_seconds, undefined);
});

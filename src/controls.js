import { COUNT, TRACK_LENGTH, limit } from './data.js';

export function seekAngle(x, y) {
  return (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
}
const timeLabel = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const trackTime = id => id * TRACK_LENGTH / COUNT;
const secondStep = Math.round(COUNT / TRACK_LENGTH);

export function bindControls(actions) {
  const byId = id => document.getElementById(id);
  const play = byId('play'), live = byId('live'), sound = byId('sound');
  const slider = byId('seek'), progress = byId('progress'), note = byId('note');
  const zoomButton = byId('zoom'), cloud = byId('cloud');
  const dial = slider.parentNode, panes = document.querySelector('.panes');
  let playing = false, muted = false, frame = 0, zoom = 1;
  const pan = [0, 0];
  let reactive = live.getAttribute('aria-pressed') === 'true';
  let hideTimer, noteTimer, scrubbing = false, resume = false;
  const show = () => {
    clearTimeout(hideTimer);
    document.body.classList.remove('idle');
    if (playing && !scrubbing) hideTimer = setTimeout(() => document.body.classList.add('idle'), 1800);
  };
  function message(label) {
    clearTimeout(noteTimer);
    note.textContent = label;
    noteTimer = setTimeout(() => note.textContent = '', 1100);
    show();
  }
  const togglePlayback = () => {
    if (!play.disabled && !actions.recording()) actions.play(!playing);
  };
  function toggleSound() {
    muted = !muted;
    sound.classList.toggle('muted', muted);
    sound.setAttribute('aria-label', muted ? 'Включить звук' : 'Выключить звук');
    actions.mute(muted);
  }
  function toggleReactive() {
    if (actions.recording()) return;
    reactive = !reactive;
    live.setAttribute('aria-pressed', String(reactive));
    message(reactive ? 'Реакция на Darkstar' : 'По референсу');
    actions.onLiveChange();
  }
  function toggleHD() {
    if (!actions.recording()) actions.toggleHD();
  }

  // Pointer positions are relative to the projected centre, independent of
  // the size of the HD framebuffer and of any cropping by the viewport.
  function toFrame(x, y) {
    const r = cloud.getBoundingClientRect();
    return [(x-r.left)*720/r.width - 360, (y-r.top)*1280/r.height - 640];
  }
  function moveTo(x, y) {
    const dx = 360*(zoom-1), dy = 640*(zoom-1);
    pan[0] = zoom === 1 ? 0 : limit(x, -dx, dx);
    pan[1] = zoom === 1 ? 0 : limit(y, -dy, dy);
    actions.redraw();
  }
  function scale(z, from = [0,0], to = from) {
    const next = limit(z, 1, 4);
    const ratio = next / zoom;
    zoom = next;
    // Keep the point under the cursor (or moving pinch midpoint) fixed.
    moveTo(to[0] - (from[0]-pan[0])*ratio, to[1] - (from[1]-pan[1])*ratio);
    zoomButton.textContent = Number(zoom.toFixed(1)) + '×';
    zoomButton.setAttribute('aria-label', 'Масштаб левой сцены ' + Math.round(zoom*100) + '%');
    message(Math.round(zoom*100) + '%');
  }
  zoomButton.addEventListener('click', () => scale([1.5, 2, 3, 4].find(z => z > zoom + .001) ?? 1));
  byId('hd').addEventListener('click', toggleHD);
  byId('download').addEventListener('click', () => actions.download());
  play.addEventListener('click', togglePlayback);
  sound.addEventListener('click', toggleSound);
  live.addEventListener('click', toggleReactive);
  slider.setAttribute('aria-valuemax', String(TRACK_LENGTH));
  function scrub(event) {
    if (actions.recording()) return;
    const r = dial.getBoundingClientRect();
    const ratio = seekAngle(event.clientX-r.x-r.width/2, event.clientY-r.y-r.height/2);
    const target = Math.round(ratio * (COUNT-1));
    actions.seek(target);
    message(timeLabel(trackTime(target)) + ' / ' + timeLabel(TRACK_LENGTH));
  }
  dial.addEventListener('pointerdown', event => {
    if (play.contains(event.target) || play.disabled || scrubbing || actions.recording()) return;
    event.preventDefault();
    dial.setPointerCapture(event.pointerId);
    resume = playing;
    scrubbing = true;
    if (playing) actions.play(false);
    scrub(event);
  });
  dial.addEventListener('pointermove', event => {
    if (scrubbing && dial.hasPointerCapture(event.pointerId)) scrub(event);
  });
  dial.addEventListener('lostpointercapture', () => {
    if (!scrubbing) return;
    scrubbing = false;
    if (resume && !actions.recording()) actions.play(true);
  });
  function step(n) {
    if (play.disabled || actions.recording()) return;
    actions.play(false);
    const target = limit(n, 0, COUNT-1);
    actions.seek(target);
    message(timeLabel(trackTime(target)) + ' · ' + (target + 1) + ' / ' + COUNT);
  }
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    show();
    switch (e.code) {
      case 'Space': if (!e.repeat) togglePlayback(); break;
      case 'KeyM': if (!e.repeat) toggleSound(); break;
      case 'KeyA': if (!e.repeat) toggleReactive(); break;
      case 'KeyH': if (!e.repeat) toggleHD(); break;
      case 'ArrowLeft': case 'Comma': step(frame - (e.shiftKey ? secondStep : 1)); break;
      case 'ArrowRight': case 'Period': step(frame + (e.shiftKey ? secondStep : 1)); break;
      case 'Home': step(0); break;
      case 'End': step(COUNT-1); break;
      case 'Minus': case 'NumpadSubtract': scale(zoom/1.12); break;
      case 'Equal': case 'NumpadAdd': scale(zoom*1.12); break;
      case 'Digit0': case 'Numpad0': scale(1); actions.rotate(0,0); break;
      default: return;
    }
    e.preventDefault();
  });
  for (const name of ['pointermove', 'pointerdown', 'focusin']) document.addEventListener(name, show);
  const onLeft = e => actions.solo || e.clientX < innerWidth/2;
  panes.addEventListener('wheel', e => {
    e.preventDefault();
    if (!onLeft(e)) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
    scale(zoom * Math.exp(-e.deltaY * unit * (e.ctrlKey ? .012 : .0018)), toFrame(e.clientX,e.clientY));
  }, {passive:false});

  const points = new Map();
  function pinch() {
    const [a,b] = points.values();
    const centre = toFrame((a.clientX+b.clientX)/2, (a.clientY+b.clientY)/2);
    return { centre, distance:Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)) };
  }
  let first, previousPinch, dragging = false, leftGesture = false;
  panes.addEventListener('pointerdown', e => {
    if (e.button !== 0 || points.size >= 2) return;
    panes.setPointerCapture(e.pointerId);
    points.set(e.pointerId,e);
    if (points.size === 1) {
      first = e;
      leftGesture = onLeft(e);
      dragging = false;
    } else {
      dragging = true;
      leftGesture = leftGesture && onLeft(e);
      if (leftGesture) previousPinch = pinch();
      actions.rotate(0,0);
    }
  });
  panes.addEventListener('pointermove', e => {
    const old = points.get(e.pointerId);
    if (!old) return;
    points.set(e.pointerId,e);
    if (points.size === 2) {
      if (!leftGesture) return;
      const next = pinch();
      scale(zoom * next.distance / previousPinch.distance, previousPinch.centre, next.centre);
      previousPinch = next;
      return;
    }
    const x = e.clientX-first.clientX, y = e.clientY-first.clientY;
    if (!dragging && Math.hypot(x,y) <= 5) return;
    const anchor = dragging ? old : first;
    dragging = true;
    if (!leftGesture) return;
    if (zoom > 1) {
      const r = cloud.getBoundingClientRect();
      moveTo(pan[0] + (e.clientX-anchor.clientX)*720/r.width, pan[1] + (e.clientY-anchor.clientY)*1280/r.height);
    } else {
      actions.rotate(limit(x / 580,-.24,.24), limit(y / 580,-.24,.24));
    }
  });
  function release(e) {
    if (!points.delete(e.pointerId)) return;
    if (points.size === 1) {
      first = points.values().next().value;
      return;
    }
    if (leftGesture) actions.rotate(0,0);
    if (e.type === 'pointerup' && !dragging) togglePlayback();
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) panes.addEventListener(name, release);

  return {
    show, message,
    get zoom() { return zoom; },
    get pan() { return pan; },
    get reactive() { return reactive; },
    ready() { play.disabled = false; },
    play(active) {
      playing = active;
      document.body.classList.toggle('playing', active);
      play.setAttribute('aria-label', active ? 'Пауза' : 'Воспроизвести');
      show();
    },
    position(id) {
      frame = id;
      progress.setAttribute('stroke-dashoffset', 1 - id / (COUNT-1));
      slider.setAttribute('aria-valuenow', trackTime(id).toFixed(3));
      slider.setAttribute('aria-valuetext', timeLabel(trackTime(id)));
    },
    error(error) {
      byId('error').hidden = false;
      byId('error').textContent = error.message;
    }
  };
}

/* =========================
   /script.js
   Got Rhythm — MIDI Sync Version
   ========================= */
   (() => {
    "use strict";
  
    const AUDIO_DIR = "audio";
    const MIDI_DIR = "midis";
    const LS_KEY_NAME = "ktb_player_name";
  
    // ---------------- Tunables ----------------
    const SCHED_AHEAD_SEC = 0.14;
    const SCHED_TICK_MS = 25;
  
    const MATCH_MAX_MS = 180;
  
    const ROLLING_BEATS = 3;
    const LIVE_EVAL_DELAY_BEATS = 0.5;
    const INPUT_IDLE_BEATS = 4;
  
    const TIERS = {
      TIER_5_MS: 28,
      TIER_4_MS: 60,
      TIER_3_MS: 95,
      TIER_2_MS: 135,
    };
  
    const BEAT_FLASH_MS = 120;
    const METRONOME_GAIN = 0.85;
    const DRUM_GAIN = 0.95;
    const UI_GAIN = 0.85;
  
    const GHOST_CLICK_BLOCK_MS = 700;
  
    // ---------------- DOM ----------------
    const $ = (id) => document.getElementById(id);
  
    const beginBtn = $("beginBtn");
    const pauseBtn = $("pauseBtn");
    const settingsBtn = $("settingsBtn");
    const downloadScoreBtn = $("downloadScoreBtn");
  
    const settingsModal = $("settingsModal");
    const rhythmSel = $("rhythmSel");
    const bpmRange = $("bpmRange");
    const bpmNum = $("bpmNum");
    const settingsOk = $("settingsOk");
    const settingsCancel = $("settingsCancel");
  
    const introRhythmSel = $("introRhythmSel");
    const introBpmRange = $("introBpmRange");
    const introBpmNum = $("introBpmNum");
  
    const kickBtn = $("kickBtn");
    const snareBtn = $("snareBtn");
  
    const phaseTitle = $("phaseTitle");
    const phaseSub = $("phaseSub");
    const feedbackOut = $("feedbackOut");
    const scoreBar = $("scoreBar");
    const feedbackCard = $("feedbackCard");
  
    const avgScoreOut = $("avgScoreOut");
    const lastScoreOut = $("lastScoreOut");
    const roundsOut = $("roundsOut");
    const avgMsOut = $("avgMsOut");
    const bestMsOut = $("bestMsOut");
  
    const infoBtn = $("infoBtn");
    const infoModal = $("infoModal");
    const infoOk = $("infoOk");
  
    const introModal = $("introModal");
    const introGotIt = $("introGotIt");
  
    const summaryModal = $("summaryModal");
    const summaryScoreOut = $("summaryScoreOut");
    const summaryClose = $("summaryClose");
    const summaryDownload = $("summaryDownload");
    const modalPlayerNameInput = $("modalPlayerNameInput");
  
    // ---------------- iframe sizing ----------------
    let lastHeight = 0;
    const HEIGHT_BUFFER = 20; 
  
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const h = Math.ceil(entry.contentRect.height) + HEIGHT_BUFFER;
        if (h !== lastHeight) {
          parent.postMessage({ iframeHeight: h }, "*");
          lastHeight = h;
        }
      }
    });
    ro.observe(document.documentElement);
  
    function postHeightNow() {
      try {
        const h = Math.max(
          document.documentElement.scrollHeight,
          document.body ? document.body.scrollHeight : 0
        ) + HEIGHT_BUFFER;
        
        if (h !== lastHeight) {
          parent.postMessage({ iframeHeight: h }, "*");
          lastHeight = h;
        }
      } catch {}
    }
  
    window.addEventListener("load", () => {
      postHeightNow();
      setTimeout(postHeightNow, 250);
      setTimeout(postHeightNow, 1000);
      setTimeout(showIntro, 80);
      
      // Auto load default midi
      handleRhythmChange({ target: introRhythmSel });
    });
  
    window.addEventListener("orientationchange", () => {
      setTimeout(postHeightNow, 100);
      setTimeout(postHeightNow, 500);
    });
  
    // ---------------- Audio Engine ----------------
    let audioCtx = null;
    let masterGain = null;
  
    const bufferCache = new Map();
    const activeVoices = new Set();
    const activeUiVoices = new Set(); 
  
    function ensureAudio() {
      if (audioCtx) return audioCtx;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.9;
      masterGain.connect(audioCtx.destination);
      return audioCtx;
    }
  
    async function resumeAudioIfNeeded() {
      const ctx = ensureAudio();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        try { await ctx.resume(); } catch {}
      }
    }
  
    function trackVoice(src, gain) {
      const voice = { src, gain };
      activeVoices.add(voice);
      src.onended = () => activeVoices.delete(voice);
      return voice;
    }
  
    function stopAllAudio(fadeSec = 0.06) {
      const ctx = ensureAudio();
      if (!ctx) return;
  
      const now = ctx.currentTime;
      const fade = Math.max(0.02, Number.isFinite(fadeSec) ? fadeSec : 0.06);
  
      for (const v of Array.from(activeVoices)) {
        try {
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setTargetAtTime(0, now, fade / 6);
          v.src.stop(now + fade + 0.02);
        } catch {}
      }
    }

    // Completely isolates and stops UI sounds
    function stopUiAudio(fadeSec = 0.02) {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const v of Array.from(activeUiVoices)) {
        try {
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setTargetAtTime(0, now, fadeSec / 3);
          v.src.stop(now + fadeSec + 0.02);
        } catch {}
      }
      activeUiVoices.clear();
    }
  
    function urlFor(name) { return `${AUDIO_DIR}/${name}`; }
  
    async function loadBuffer(url) {
      if (bufferCache.has(url)) return bufferCache.get(url);
      const p = (async () => {
        const ctx = ensureAudio();
        if (!ctx) return null;
        try {
          const res = await fetch(url);
          if (!res.ok) return null;
          const ab = await res.arrayBuffer();
          return await ctx.decodeAudioData(ab);
        } catch { return null; }
      })();
      bufferCache.set(url, p);
      return p;
    }
  
    function playOneShot(buffer, whenSec, gainValue) {
      const ctx = ensureAudio();
      if (!ctx || !masterGain || !buffer) return;
  
      const src = ctx.createBufferSource();
      src.buffer = buffer;
  
      const g = ctx.createGain();
      const gVal = Math.max(0, gainValue);
  
      const dur = Math.max(0.01, buffer.duration);
      const fadeTail = Math.min(0.04, dur * 0.25);
      const endTime = whenSec + dur;
  
      g.gain.setValueAtTime(gVal, whenSec);
      g.gain.setValueAtTime(gVal, Math.max(whenSec, endTime - fadeTail));
      g.gain.linearRampToValueAtTime(0, endTime);
  
      src.connect(g);
      g.connect(masterGain);
  
      trackVoice(src, g);
      src.start(whenSec);
      src.stop(endTime + 0.05);
    }

    // Dedicated function for playing isolated UI Sounds
    function playOneShotUi(buffer, whenSec, gainValue) {
      const ctx = ensureAudio();
      if (!ctx || !masterGain || !buffer) return;
  
      const src = ctx.createBufferSource();
      src.buffer = buffer;
  
      const g = ctx.createGain();
      const gVal = Math.max(0, gainValue);
  
      const dur = Math.max(0.01, buffer.duration);
      const fadeTail = Math.min(0.04, dur * 0.25);
      const endTime = whenSec + dur;
  
      g.gain.setValueAtTime(gVal, whenSec);
      g.gain.setValueAtTime(gVal, Math.max(whenSec, endTime - fadeTail));
      g.gain.linearRampToValueAtTime(0, endTime);
  
      src.connect(g);
      g.connect(masterGain);
  
      const voice = { src, gain: g };
      activeUiVoices.add(voice);
      src.onended = () => { activeUiVoices.delete(voice); };
  
      src.start(whenSec);
      src.stop(endTime + 0.05);
    }
  
    let kickBuf, snareBuf, metroHighBuf, metroLowBuf;
    let selectBuf, backBuf;
  
    async function preloadAudio() {
      await resumeAudioIfNeeded();
      const [k, s, mh, ml, sel, back] = await Promise.all([
        loadBuffer(urlFor("kick1.mp3")),
        loadBuffer(urlFor("snare1.mp3")),
        loadBuffer(urlFor("metronomehigh.mp3")),
        loadBuffer(urlFor("metronomelow.mp3")),
        loadBuffer(urlFor("select1.mp3")),
        loadBuffer(urlFor("back1.mp3")),
      ]);
      kickBuf = k; snareBuf = s; metroHighBuf = mh; metroLowBuf = ml;
      selectBuf = sel; backBuf = back;
    }
  
    async function playUiSound(buffer) {
      const ctx = ensureAudio();
      if (!ctx || !buffer) return;
      await resumeAudioIfNeeded();
      playOneShotUi(buffer, ctx.currentTime + 0.01, UI_GAIN);
    }
  
    function playMetronomeClick(whenSec, isDownbeat) {
      const buf = isDownbeat ? metroHighBuf : metroLowBuf;
      if (!buf) return;
      playOneShot(buf, whenSec, METRONOME_GAIN);
    }
  
    function playDrum(i, whenSec) {
      const buf = i === "K" ? kickBuf : snareBuf;
      if (!buf) return;
      stopUiAudio(0.04); 
      playOneShot(buf, whenSec, DRUM_GAIN);
    }
  
    // ---------------- UI helpers ----------------
    function setFeedback(html) {
      feedbackOut.innerHTML = html || "";
    }
  
    function setPhase(title, sub) {
      phaseTitle.textContent = title;
      phaseSub.innerHTML = sub || "";
    }
  
    function setFeedbackGlow(score1to5) {
      if (!score1to5) {
        delete feedbackCard.dataset.score;
        scoreBar.style.width = "0%";
        scoreBar.style.background = "var(--score3)";
        return;
      }
      feedbackCard.dataset.score = String(score1to5);
      scoreBar.style.width = "100%";
      const c = score1to5 === 1 ? "var(--score1)"
              : score1to5 === 2 ? "var(--score2)"
              : score1to5 === 3 ? "var(--score3)"
              : score1to5 === 4 ? "var(--score4)"
              : "var(--score5)";
      scoreBar.style.background = c;
    }
  
    let beatDots = [];
    function renderBeatDots(barLength) {
      const container = $("beatLights");
      if (!container) return;
      container.innerHTML = "";
      beatDots = [];
      for (let i = 0; i < barLength; i++) {
        const dot = document.createElement("div");
        dot.className = "beatDot";
        if (barLength === 8) {
          dot.dataset.color = i < 4 ? "purple" : "orange";
        } else {
          dot.dataset.color = "green";
        }
        container.appendChild(dot);
        beatDots.push(dot);
      }
    }
  
    function flashBeatDot(idx0toN) {
      if (idx0toN >= beatDots.length) return;
      beatDots.forEach((d, i) => d.classList.toggle("on", i === idx0toN));
      setTimeout(() => {
        beatDots.forEach((d, i) => { if (i === idx0toN) d.classList.remove("on"); });
      }, BEAT_FLASH_MS);
    }
  
    function flashPad(btn) {
      btn.classList.remove("flash");
      btn.offsetWidth;
      btn.classList.add("flash");
    }
  
    function syncNames(val) {
      if (modalPlayerNameInput && modalPlayerNameInput.value !== val) modalPlayerNameInput.value = val;
    }
    modalPlayerNameInput?.addEventListener("input", e => syncNames(e.target.value));
  
  
    // ---------------- MIDI Parser ----------------
    const BAR_LENGTHS = {
      "Generic Rock 1 110BPM.mid": 4,
      "Generic Rock 2 92BPM.mid": 4,
      "Rock Synchopated 1 92BPM.mid": 4,
      "Coldplay Fix You 70BPM.mid": 4,
      "Declan Mckenna Brazil 121BPM.mid": 8,
      "ABBA Waterloo 148BPM.mid": 8,
      "Queen Don't Stop Me Now 157BPM.mid": 4,
      "Tom Odell Another Love 123BPM.mid": 4,
      "The Fray How To Save A Life 122BPM.mid": 4
    };

    let currentMidi = { hits: [], barLength: 4 };

    function parseMidi(buffer, filename) {
      const view = new Uint8Array(buffer);
      let offset = 0;
      let format = 0, tracks = 0, division = 96;
      let events = [];

      function readString(len) {
        let s = "";
        for(let i=0; i<len; i++) s += String.fromCharCode(view[offset++]);
        return s;
      }
      function readU32() {
        let v = (view[offset]<<24) | (view[offset+1]<<16) | (view[offset+2]<<8) | view[offset+3];
        offset += 4; return v>>>0;
      }
      function readU16() {
        let v = (view[offset]<<8) | view[offset+1];
        offset += 2; return v;
      }
      function readVLQ() {
        let v = 0, b = 0;
        do {
          b = view[offset++];
          v = (v << 7) | (b & 0x7F);
        } while (b & 0x80);
        return v;
      }

      const header = readString(4);
      if (header !== "MThd") throw new Error("Not a MIDI file");
      const hdLen = readU32();
      format = readU16();
      tracks = readU16();
      division = readU16();

      for (let t = 0; t < tracks; t++) {
        const trkHdr = readString(4);
        const trkLen = readU32();
        if (trkHdr !== "MTrk") { offset += trkLen; continue; }
        let trkEnd = offset + trkLen;
        let absoluteTicks = 0;
        let runningStatus = 0;

        while (offset < trkEnd) {
          const dt = readVLQ();
          absoluteTicks += dt;
          let status = view[offset];
          if (status >= 0x80) { runningStatus = status; offset++; }
          else { status = runningStatus; }

          const type = status >> 4;
          
          if (type === 0x8 || type === 0x9) {
            const note = view[offset++];
            const vel = view[offset++];
            if (type === 0x9 && vel > 0) {
              events.push({ ticks: absoluteTicks, note });
            }
          } else if (type === 0xA || type === 0xB || type === 0xE) {
            offset += 2;
          } else if (type === 0xC || type === 0xD) {
            offset += 1;
          } else if (status === 0xFF) {
            offset++; // Skip metaType
            const len = readVLQ();
            offset += len;
          } else if (status === 0xF0 || status === 0xF7) {
            const len = readVLQ();
            offset += len;
          }
        }
      }

      // Convert to hits
      let hits = [];
      for (const ev of events) {
        const timeInBeats = ev.ticks / division;
        const noteMod = ev.note % 12;
        let inst = null;
        if (noteMod === 0) inst = "K"; // 'c' notes
        else if (noteMod === 4) inst = "S"; // 'e' notes
        
        if (inst) hits.push({ timeInBeats, inst });
      }

      const barLength = BAR_LENGTHS[filename] || 4;

      if (hits.length > 0) {
        const firstBeatRaw = Math.min(...hits.map(h => h.timeInBeats));
        const firstBeatGrid = Math.round(firstBeatRaw);
        
        const barOffset = Math.floor(firstBeatGrid / 4) * 4;
        
        let normalizedHits = [];
        for (const h of hits) {
          let cleanShifted = (h.timeInBeats - barOffset) % barLength;
          if (cleanShifted < 0) cleanShifted += barLength; 
          
          // FIX: Quantize strictly to 32nd notes to eliminate DAW export micro-jitter (erases false 35ms offsets)
          cleanShifted = Math.round(cleanShifted * 8) / 8; 
          if (cleanShifted >= barLength) cleanShifted = 0; 
          
          if (!normalizedHits.some(n => Math.abs(n.timeInBeats - cleanShifted) < 0.01 && n.inst === h.inst)) {
              normalizedHits.push({ timeInBeats: cleanShifted, inst: h.inst });
          }
        }
        hits = normalizedHits;
      }

      return { hits, barLength };
    }

    async function loadSelectedMidi(filename) {
      try {
        const res = await fetch(`${MIDI_DIR}/${filename}`);
        if (!res.ok) throw new Error("Failed to load");
        const buf = await res.arrayBuffer();
        currentMidi = parseMidi(buf, filename);
      } catch (err) {
        console.warn("Could not load MIDI (ensure you are running a local server!). Using fallback rhythm.", err);
        currentMidi = { hits: [{timeInBeats: 0, inst: "K"}, {timeInBeats: 1, inst: "S"}, {timeInBeats: 2, inst: "K"}, {timeInBeats: 3, inst: "S"}], barLength: 4 };
      }
      renderBeatDots(currentMidi.barLength);
    }

    async function handleRhythmChange(e) {
      const sel = e.target;
      if (!sel) return;
      const opt = sel.options[sel.selectedIndex];
      
      const bpm = opt.getAttribute("data-bpm");
      if (bpm) syncBpmInputs({ value: bpm });
  
      if (sel === introRhythmSel && rhythmSel) rhythmSel.value = sel.value;
      if (sel === rhythmSel && introRhythmSel) introRhythmSel.value = sel.value;
  
      await loadSelectedMidi(sel.value);
    }
  
    introRhythmSel?.addEventListener("change", handleRhythmChange);
    rhythmSel?.addEventListener("change", handleRhythmChange);
  
  
    // ---------------- Scoring ----------------
  const LIVE_FEEDBACK = {
    1: "Listen to the beat - try and match it!",
    2: "You're a little out",
    3: "Not bad!",
    4: "Good!",
    5: "Excellent! You are on beat!",
  };

  const FINAL_AVG_TEXT = (avg) => {
    const rounded = Math.round(avg);
    if (rounded <= 1) return "You scored an average of 1/5 - You're down but you're not out! Give it another go and see if you can improve ☝️";
    if (rounded === 2) return "You scored an average of 2/5 - That's not a bad way to begin, but I reckon you've got a higher score in you!";
    if (rounded === 3) return "You scored an average of 3/5 - That's not bad at all, though the higher scores are calling your name 😉";
    if (rounded === 4) return "You scored an average of 4/5 - That's pretty great! A score to be proud of, but can you go one further? 💪🧐";
    return "Average 5/5: Nice one! You were consistently on beat! Time to move on to the next game in the series!";
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function bpmValue() { return clamp(Number(bpmNum?.value) || 90, 40, 140); }
  function beatDurSec() { return 60 / bpmValue(); }

  // ---------------- Session stats ----------------
  const scoreState = { 
    notesJudged: 0, 
    lastScore: null, 
    totalScore: 0, 
    avgScore: 0, 
    totalErrMs: 0, 
    avgErrMs: 0, 
    bestErrMs: Infinity 
  };

  let upcomingNotes = [];
  let recentEvals = [];
  let summarySnapshot = null;

  function setScoreUI() {
    if(roundsOut) roundsOut.textContent = String(scoreState.notesJudged);
    if(lastScoreOut) lastScoreOut.textContent = scoreState.lastScore ? `${scoreState.lastScore}/5` : "—";
    if(avgScoreOut) avgScoreOut.textContent = scoreState.notesJudged ? `${scoreState.avgScore.toFixed(1)}/5` : "—";
    if(avgMsOut) avgMsOut.textContent = scoreState.notesJudged ? `${Math.round(scoreState.avgErrMs)}ms` : "—";
    if(bestMsOut) bestMsOut.textContent = scoreState.notesJudged && Number.isFinite(scoreState.bestErrMs) ? `${Math.round(scoreState.bestErrMs)}ms` : "—";
  }

  function snapshotFromState() {
    return {
      beats: scoreState.notesJudged, 
      last: scoreState.lastScore, 
      avg: scoreState.avgScore,
      avgErrMs: scoreState.avgErrMs, 
      bestErrMs: scoreState.bestErrMs,
      bpm: bpmValue(), 
      rhythmLabel: rhythmSel?.options[rhythmSel.selectedIndex]?.text || "Rhythm",
    };
  }

  function updateLiveUI(score, avgErrMs) {
    setFeedbackGlow(score);
    const msg = LIVE_FEEDBACK[score] || "";
    const msStr = avgErrMs !== null ? `~${Math.round(avgErrMs)}ms` : "Perfect rest";
    setFeedback(
      `<div class="scoreBigWrap"><div class="scoreBigLine">${score}/5</div></div>
       <div class="scoreBelow">${msg}<br/><span class="dim">Rolling accuracy (last 3 hits): ${msStr}</span></div>`
    );
  }

  function showNoRecentInput() {
    setFeedbackGlow(null);
    setFeedback(`<div class="scoreBigWrap"><div class="scoreBigWord">No input detected</div></div>`);
  }

  // Pure 1-to-1 Evaluation
  function handleJudgment(errMs) {
    // 1. Add current raw error to history FIRST
    recentEvals.push({ errMs });
    if (recentEvals.length > ROLLING_BEATS) recentEvals.shift();

    // 2. Calculate rolling average ms from the last 3 beats
    const rollingAvgErr = recentEvals.reduce((s, e) => s + e.errMs, 0) / recentEvals.length;

    // 3. Determine the live score (1-5) based on the ROLLING AVERAGE
    let score = 1;
    if (rollingAvgErr <= TIERS.TIER_5_MS) score = 5;
    else if (rollingAvgErr <= TIERS.TIER_4_MS) score = 4;
    else if (rollingAvgErr <= TIERS.TIER_3_MS) score = 3;
    else if (rollingAvgErr <= TIERS.TIER_2_MS) score = 2;

    // 4. Update session stats
    scoreState.notesJudged += 1;
    scoreState.totalErrMs += errMs;
    scoreState.avgErrMs = scoreState.totalErrMs / scoreState.notesJudged;
    
    // 5. Force the overall average score to match the overall average ms strictly
    let globalAvgScore = 1;
    if (scoreState.avgErrMs <= TIERS.TIER_5_MS) globalAvgScore = 5;
    else if (scoreState.avgErrMs <= TIERS.TIER_4_MS) globalAvgScore = 4;
    else if (scoreState.avgErrMs <= TIERS.TIER_3_MS) globalAvgScore = 3;
    else if (scoreState.avgErrMs <= TIERS.TIER_2_MS) globalAvgScore = 2;

    scoreState.avgScore = globalAvgScore;
    scoreState.lastScore = score;
    
    if (errMs < scoreState.bestErrMs) scoreState.bestErrMs = errMs;

    setScoreUI();
    updateLiveUI(score, rollingAvgErr);
  }

  // ---------------- Scheduler ----------------
  let started = false;
  let paused = false;
  let schedTimer = null;
  let nextBeatTimeSec = 0;
  let globalBeatIndex = 0;

  let hasEverHit = false;
  let lastInputTimeSec = -Infinity;

  function setControls() {
    if (beginBtn) {
      if (!started) {
        beginBtn.textContent = "Begin Game";
        beginBtn.classList.add("pulse", "primary");
      } else {
        beginBtn.textContent = "End Game";
        beginBtn.classList.remove("pulse", "primary");
      }
    }
    if (pauseBtn) pauseBtn.disabled = !started;
    
    const canHit = started && !paused;
    if (kickBtn) kickBtn.disabled = !canHit;
    if (snareBtn) snareBtn.disabled = !canHit;
  }

  function scheduleTick() {
    const ctx = ensureAudio();
    if (!ctx || !started || paused) return;

    const bd = beatDurSec();
    const now = ctx.currentTime;

    while (nextBeatTimeSec < now + SCHED_AHEAD_SEC) {
      const inBarIdx = globalBeatIndex % currentMidi.barLength;
      const isDownbeat = (globalBeatIndex % 4) === 0;
      
      playMetronomeClick(nextBeatTimeSec, isDownbeat);
      const dtMs = Math.max(0, (nextBeatTimeSec - now) * 1000);
      window.setTimeout(() => flashBeatDot(inBarIdx), dtMs);

      if (currentMidi && currentMidi.hits.length > 0) {
        for (const hit of currentMidi.hits) {
          if (hit.timeInBeats >= inBarIdx && hit.timeInBeats < inBarIdx + 1) {
            const beatOffset = hit.timeInBeats - inBarIdx;
            const hitTimeSec = nextBeatTimeSec + beatOffset * bd;
            
            playDrum(hit.inst, hitTimeSec);

            upcomingNotes.push({
               tSec: hitTimeSec,
               inst: hit.inst,
               judged: false
            });
          }
        }
      }
      
      globalBeatIndex += 1;
      nextBeatTimeSec += bd;
    }

    // Idle Detection
    const isIdle = !hasEverHit || (now - lastInputTimeSec > INPUT_IDLE_BEATS * bd);
    
    if (isIdle) showNoRecentInput();
    setPhase("Playing", "Match the looping rhythm. Pause with <strong>Space</strong>.");

    // Miss Logic
    for (let i = 0; i < upcomingNotes.length; i++) {
      const note = upcomingNotes[i];
      if (!note.judged && now > note.tSec + (MATCH_MAX_MS / 1000)) {
        note.judged = true;
        // Don't penalize misses if they put the controller down (idle)
        if (!isIdle) {
           handleJudgment(MATCH_MAX_MS); 
        }
      }
    }

    // Memory Cleanup
    while (upcomingNotes.length > 0 && upcomingNotes[0].judged && now > upcomingNotes[0].tSec + 1) {
      upcomingNotes.shift();
    }
  }

  function startScheduler() {
    if (schedTimer) window.clearInterval(schedTimer);
    schedTimer = window.setInterval(scheduleTick, SCHED_TICK_MS);
  }
  function stopScheduler() {
    if (schedTimer) window.clearInterval(schedTimer);
    schedTimer = null;
  }

  // ---------------- Input ----------------
  function registerHit(i) {
    const ctx = ensureAudio();
    if (!ctx || !started || paused) return;
    const now = ctx.currentTime;
    
    hasEverHit = true;
    lastInputTimeSec = now;
    
    playDrum(i, now);
    if (i === "K" && kickBtn) flashPad(kickBtn); 
    else if (i === "S" && snareBtn) flashPad(snareBtn);
    
    // Look for the closest valid note to match this input
    let bestNote = null;
    let minDiff = MATCH_MAX_MS / 1000;

    for (const note of upcomingNotes) {
      if (note.judged || note.inst !== i) continue;
      const diff = Math.abs(note.tSec - now);
      if (diff <= minDiff) {
        minDiff = diff;
        bestNote = note;
      }
    }

    if (bestNote) {
      bestNote.judged = true;
      handleJudgment(minDiff * 1000);
    } else {
      // Input fell completely outside the 180ms window of any note (Extra/Rogue hit)
      handleJudgment(MATCH_MAX_MS);
    }
  }

  let ignoreClicksUntilTs = 0;
  function shouldIgnoreClickNow() { return performance.now() < ignoreClicksUntilTs; }

  function bindImmediatePad(btn, instrument) {
    if(!btn) return;
    btn.addEventListener("pointerdown", async (e) => {
      if (btn.disabled) return;
      e.preventDefault(); e.stopPropagation();
      ignoreClicksUntilTs = performance.now() + GHOST_CLICK_BLOCK_MS;
      await resumeAudioIfNeeded();
      try { if (btn.setPointerCapture && e.pointerId != null) btn.setPointerCapture(e.pointerId); } catch {}
      registerHit(instrument);
    }, { passive: false });

    btn.addEventListener("click", (e) => {
      if (shouldIgnoreClickNow()) { e.preventDefault(); e.stopPropagation(); return; }
      registerHit(instrument);
    });
  }

  // ---------------- Modals ----------------
    function showModal(el) { el?.classList.remove("hidden"); postHeightNow(); }
    function hideModal(el) { el?.classList.add("hidden"); postHeightNow(); }
  
    // Info
    infoBtn?.addEventListener("click", async () => { 
      await playUiSound(selectBuf);
      if (started && !paused) togglePause(); 
      showModal(infoModal); 
    });
    infoOk?.addEventListener("click", async () => { await playUiSound(backBuf); hideModal(infoModal); });
    infoModal?.addEventListener("click", async (e) => { if (e.target === infoModal) { await playUiSound(backBuf); hideModal(infoModal); } });
  
    // Intro
    function showIntro() { showModal(introModal); introGotIt?.focus(); }
    function hideIntro() { hideModal(introModal); beginBtn?.focus(); }
    introGotIt?.addEventListener("click", async () => { 
      await playUiSound(selectBuf); 
      hideIntro(); 
    });
    introModal?.addEventListener("click", async (e) => { if (e.target === introModal) { await playUiSound(backBuf); hideIntro(); } });
  
    // Settings
    let pendingRhythm = null;
    let pendingBpm = null;
    function openSettings() {
      if(rhythmSel) pendingRhythm = rhythmSel.value;
      pendingBpm = bpmValue();
      if(bpmRange) bpmRange.value = String(pendingBpm);
      if(bpmNum) bpmNum.value = String(pendingBpm);
      showModal(settingsModal);
    }
    async function closeSettings(apply) {
      if (apply) {
        await playUiSound(selectBuf);
        resetStateToIdle();
      } else {
        await playUiSound(backBuf);
        if (pendingRhythm != null && rhythmSel) rhythmSel.value = pendingRhythm;
        if (pendingBpm != null) {
          if(bpmRange) bpmRange.value = String(pendingBpm);
          if(bpmNum) bpmNum.value = String(pendingBpm);
          syncBpmInputs(bpmNum);
        }
      }
      hideModal(settingsModal);
    }
    
    settingsBtn?.addEventListener("click", async () => { 
      await playUiSound(selectBuf); 
      if (started && !paused) togglePause(); 
      openSettings(); 
    });
    settingsOk?.addEventListener("click", () => closeSettings(true));
    settingsCancel?.addEventListener("click", () => closeSettings(false));
    settingsModal?.addEventListener("click", (e) => { if (e.target === settingsModal) closeSettings(false); });
  
    // Summary
    let returnToIntroAfterSummary = false;
    function showSummary() {
      summarySnapshot = snapshotFromState();
      const avgText = summarySnapshot.beats ? `${summarySnapshot.avg.toFixed(1)}/5` : "—";
      const bestText = summarySnapshot.msEvals && Number.isFinite(summarySnapshot.bestErrMs) ? `${Math.round(summarySnapshot.bestErrMs)}ms` : "—";
      const avgMsText = summarySnapshot.msEvals ? `${Math.round(summarySnapshot.avgErrMs)}ms` : "—";
      
      const html = `
        <div class="scoreItem"><span class="scoreK">Beats Played</span><span class="scoreV">${summarySnapshot.beats}</span></div>
        <div class="scoreItem"><span class="scoreK">Average Score</span><span class="scoreV">${avgText}</span></div>
        <div class="scoreItem"><span class="scoreK">Avg ms Accuracy</span><span class="scoreV">${avgMsText}</span></div>
        <div class="scoreItem"><span class="scoreK">Best Accuracy</span><span class="scoreV">${bestText}</span></div>
        <div style="margin-top: 16px; font-weight: 600; opacity: 0.9;">${FINAL_AVG_TEXT(summarySnapshot.avg || 0)}</div>
      `;
      if(summaryScoreOut) summaryScoreOut.innerHTML = html;
      showModal(summaryModal);
      summaryClose?.focus();
    }
    async function hideSummaryHandler() {
      await playUiSound(backBuf);
      hideModal(summaryModal);
      if (returnToIntroAfterSummary) {
        returnToIntroAfterSummary = false;
        showIntro();
      }
    }
    summaryClose?.addEventListener("click", hideSummaryHandler);
    summaryModal?.addEventListener("click", async (e) => { if (e.target === summaryModal) hideSummaryHandler(); });
  
    document.addEventListener("keydown", async (e) => {
      if (e.key === "Escape") {
        if (infoModal && !infoModal.classList.contains("hidden")) { await playUiSound(backBuf); hideModal(infoModal); }
        if (settingsModal && !settingsModal.classList.contains("hidden")) closeSettings(false);
        if (summaryModal && !summaryModal.classList.contains("hidden")) hideSummaryHandler();
      }
    });
  
    // ---------------- PNG Output ----------------
    function downloadBlob(blob, filename) {
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      a.href = url; a.download = filename;
      document.body.appendChild(a);
      a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    }
  
    function drawRoundRect(ctx, x, y, w, h, r) {
      const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
  
    function getScoreSource() {
      if (summarySnapshot && summaryModal && !summaryModal.classList.contains("hidden")) return summarySnapshot;
      return snapshotFromState();
    }
  
    async function downloadScoreCardPng(playerName) {
      const name = String(playerName || "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
      if (name) try { localStorage.setItem(LS_KEY_NAME, name.slice(0, 32)); } catch {}
  
      const src = getScoreSource();
      const avgText = src.beats ? `${src.avg.toFixed(1)}/5` : "—";
      const avgMsText = src.msEvals ? `${Math.round(src.avgErrMs)}ms` : "—";
      const bestText = src.msEvals && Number.isFinite(src.bestErrMs) ? `${Math.round(src.bestErrMs)}ms` : "—";
  
      let printRhythm = src.rhythmLabel;
  
      const W = 720;
      const rows = [
        ["Rhythm", printRhythm],
        ["Metronome", `${src.bpm} bpm`],
        ["Beats Played", String(src.beats)],
        ["Average Score", avgText],
        ["Avg ms Accuracy", avgMsText],
        ["Best Accuracy", bestText],
      ];
  
      const rowH = 58;
      const baseContentH = 340; 
      const H = baseContentH + (rows.length * (rowH + 14)) + 80; 
      const dpr = window.devicePixelRatio || 1;
  
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
  
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);
  
      const pad = 34;
      const cardX = pad, cardY = pad, cardW = W - pad * 2, cardH = H - pad * 2;
  
      ctx.fillStyle = "#f9f9f9";
      drawRoundRect(ctx, cardX, cardY, cardW, cardH, 18);
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 1;
      ctx.stroke();
  
      const titleImg = await new Promise(res => { const img = new Image(); img.onload = ()=>res(img); img.onerror = ()=>res(null); img.src = "images/title.png"; });
      let yCursor = cardY + 26;
  
      if (titleImg) {
        const imgMaxW = Math.min(520, cardW - 40);
        const imgMaxH = 92;
        const r = Math.min(imgMaxW / titleImg.width, imgMaxH / titleImg.height);
        const dw = titleImg.width * r, dh = titleImg.height * r;
        ctx.drawImage(titleImg, (W - dw)/2, yCursor, dw, dh);
        yCursor += imgMaxH + 32;
      }
  
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.font = "800 18px Arial, Helvetica, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("www.eartraininglab.com", W / 2, yCursor);
      yCursor += 36;
  
      ctx.fillStyle = "#111";
      ctx.font = "700 26px Arial, Helvetica, sans-serif";
      ctx.fillText("Score Card", W / 2, yCursor);
      yCursor += 30;
  
      if (name) {
        ctx.font = "800 18px Arial, Helvetica, sans-serif";
        ctx.fillStyle = "rgba(0,0,0,0.70)";
        ctx.fillText(`Name: ${name}`, W / 2, yCursor);
        yCursor += 22;
      } else {
        yCursor += 12;
      }
  
      ctx.textAlign = "left";
      const rowX = cardX + 26;
      const rowW = cardW - 52;
  
      for (const [k, v] of rows) {
        ctx.fillStyle = "#ffffff";
        drawRoundRect(ctx, rowX, yCursor, rowW, rowH, 14);
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.16)";
        ctx.stroke();
  
        ctx.fillStyle = "rgba(0,0,0,0.70)";
        ctx.font = "900 18px Arial, Helvetica, sans-serif";
        ctx.fillText(k, rowX + 16, yCursor + 33);
  
        ctx.fillStyle = "#111";
        ctx.font = "900 22px Arial, Helvetica, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(v, rowX + rowW - 16, yCursor + 37);
        ctx.textAlign = "left";
  
        yCursor += rowH + 14;
      }
  
      ctx.textAlign = "center";
      ctx.font = "800 14px Arial, Helvetica, sans-serif";
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillText("Keep The Beat! - www.eartraininglab.com", W / 2, cardY + cardH - 24);
  
      const fileBase = name ? `${name.replace(/\s+/g, "_")}_scorecard` : "scorecard";
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${fileBase}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, "image/png");
    }
  
    // Bind the download buttons
    downloadScoreBtn?.addEventListener("click", async () => {
      await playUiSound(selectBuf);
      const prev = localStorage.getItem(LS_KEY_NAME) || "";
      const name = window.prompt("Enter your name for the score card:", prev) ?? "";
      const trimmed = String(name).trim();
      if (trimmed) localStorage.setItem(LS_KEY_NAME, trimmed);
      await downloadScoreCardPng(trimmed);
    });
  
    summaryDownload?.addEventListener("click", async () => {
      await playUiSound(selectBuf);
      const name = modalPlayerNameInput?.value || "";
      await downloadScoreCardPng(name);
    });
  
    // ---------------- Core Logic ----------------
  function resetStateToIdle() {
    started = false; paused = false;
    stopScheduler(); stopAllAudio(0.06);

    nextBeatTimeSec = 0; globalBeatIndex = 0;
    upcomingNotes = []; recentEvals = [];
    scoreState.notesJudged = 0; scoreState.lastScore = null; scoreState.totalScore = 0; scoreState.avgScore = 0;
    scoreState.totalErrMs = 0; scoreState.avgErrMs = 0; scoreState.bestErrMs = Infinity;

    summarySnapshot = null;
    hasEverHit = false; lastInputTimeSec = -Infinity;

    setScoreUI(); setFeedbackGlow(null);
    setPhase("Ready", "Press <strong>Begin Game</strong> to start.");
    setFeedback("Press <strong>Begin Game</strong> to start.");
    beatDots.forEach((d) => d.classList.remove("on"));
    
    if(pauseBtn) pauseBtn.textContent = "Pause (Space)";
    setControls(); postHeightNow();
  }

  async function beginGame() {
    await preloadAudio();
    await resumeAudioIfNeeded();
    const ctx = ensureAudio(); if (!ctx) return;

    started = true; paused = false;
    nextBeatTimeSec = ctx.currentTime + 0.10;
    globalBeatIndex = 0; 
    upcomingNotes = []; recentEvals = [];

    scoreState.notesJudged = 0; scoreState.lastScore = null; scoreState.totalScore = 0; scoreState.avgScore = 0;
    scoreState.totalErrMs = 0; scoreState.avgErrMs = 0; scoreState.bestErrMs = Infinity;

    summarySnapshot = null;
    hasEverHit = false; lastInputTimeSec = -Infinity;

    setScoreUI(); setFeedbackGlow(null);
    setPhase("Starting", "Find the beat…");
    showNoRecentInput();
    setControls(); startScheduler();
  }
  
    async function restartGame() {
      stopAllAudio(0.06);
      stopScheduler();
      await beginGame();
    }
  
    async function togglePause() {
      if (!started) return;
      const ctx = ensureAudio(); if (!ctx) return;
      if (!paused) {
        paused = true; if(pauseBtn) pauseBtn.textContent = "Continue";
        setPhase("Paused", "Press <strong>Continue</strong> (or <strong>Space</strong>) to resume.");
        setFeedback("Paused."); setControls();
        try { await ctx.suspend(); } catch {}
        return;
      }
      try { await ctx.resume(); } catch {}
      paused = false; if(pauseBtn) pauseBtn.textContent = "Pause (Space)"; setControls();
    }
  
    // ---------------- Events Hookups ----------------
    function syncBpmInputs(from) {
      if(!from) return;
      const v = clamp(Number(from.value), 40, 140);
      if(bpmRange && bpmRange.value !== String(v)) bpmRange.value = String(v); 
      if(bpmNum && bpmNum.value !== String(v)) bpmNum.value = String(v);
      if(introBpmRange && introBpmRange.value !== String(v)) introBpmRange.value = String(v); 
      if(introBpmNum && introBpmNum.value !== String(v)) introBpmNum.value = String(v);
      const ctx = ensureAudio();
      if (ctx && started && !paused) {
        nextBeatTimeSec = Math.max(nextBeatTimeSec, ctx.currentTime + 0.05);
      }
    }
  
    bpmRange?.addEventListener("input", () => syncBpmInputs(bpmRange));
    bpmNum?.addEventListener("input", () => syncBpmInputs(bpmNum));
    introBpmRange?.addEventListener("input", () => syncBpmInputs(introBpmRange));
    introBpmNum?.addEventListener("input", () => syncBpmInputs(introBpmNum));
  
    beginBtn?.addEventListener("click", async () => {
      if (!started) {
        await beginGame();
      } else {
        await playUiSound(selectBuf);
        returnToIntroAfterSummary = true;
        showSummary();
        resetStateToIdle();
      }
    });
  
    pauseBtn?.addEventListener("click", togglePause);
  
    bindImmediatePad(kickBtn, "K");
    bindImmediatePad(snareBtn, "S");
  
    document.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      const isTypingTarget = e.target instanceof Element && !!e.target.closest("input, textarea, select, [contenteditable='true']");
      if (e.code === "Space" && !isTypingTarget) {
        e.preventDefault(); togglePause(); return;
      }
      if (!started || paused) return;
      if (e.code === "ArrowLeft") { e.preventDefault(); registerHit("K"); return; }
      if (e.code === "ArrowRight") { e.preventDefault(); registerHit("S"); return; }
    });
  
    const savedName = localStorage.getItem(LS_KEY_NAME) || "";
    if (modalPlayerNameInput) modalPlayerNameInput.value = savedName.slice(0, 32);
    
    resetStateToIdle();
})();
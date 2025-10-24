/* learn.js — read/write compatible with pc_capsules_index, pc_capsule_<id>, author_capsules */
(function(){
  'use strict';

  const INDEX_KEY = 'pc_capsules_index';
  const CAPSULE_PREFIX = 'pc_capsule_';
  const AGG_KEY = 'author_capsules';
  const PROGRESS_PREFIX = 'pc_progress_';

  // DOM refs (bound on DOMContentLoaded)
  let capsuleSelect, capsuleTitle, notesPane, flashPane, quizPane;
  let cardFront, cardBack, flashInner, progressLabel, mainProgress, prevBtn, nextBtn;
  let markKnownBtn, markUnknownBtn, quizArea, quizProgress, restartQuizBtn;
  let exportBtn;

  // in-memory
  let capsules = {}; // key -> capsule object
  let currentId = null;
  let cardIndex = 0;
  let knownSet = new Set();
  let quizState = { idx:0, score:0, answered:[] };

  /* ---------- utilities ---------- */
  function safeParse(s, fallback){
    try{ return JSON.parse(s); } catch(e){ return fallback; }
  }
  function nowISO(){ return (new Date()).toISOString(); }
  function slug(s){ return String(s||'').toLowerCase().replace(/[^a-z0-9\-]+/g,'-').replace(/(^-|-$)/g,''); }
  function dispatchStorageEvent(key){
    try{
      window.dispatchEvent(new CustomEvent('pc:storage-synced', { detail:{ key } }));
    }catch(e){ /* ignore */ }
  }

  /* ---------- load functions ---------- */
  function loadAggregated(){
    const raw = localStorage.getItem(AGG_KEY);
    if(!raw) return null;
    return safeParse(raw, null);
  }

  function loadFromIndex(){
    const rawIdx = localStorage.getItem(INDEX_KEY);
    if(!rawIdx) return null;
    const idx = safeParse(rawIdx, null);
    if(!Array.isArray(idx)) return null;
    const out = {};
    idx.forEach(entry=>{
      try{
        const rawCaps = localStorage.getItem(CAPSULE_PREFIX + entry.id);
        if(rawCaps){
          out[entry.id] = safeParse(rawCaps, null) || {
            id: entry.id,
            meta:{ title: entry.title || '', subject: entry.subject || '', level: entry.level || ''},
            notes:[], flashcards:[], quiz:[]
          };
        } else {
          out[entry.id] = {
            id: entry.id,
            meta:{ title: entry.title || '', subject: entry.subject || '', level: entry.level || ''},
            notes:[], flashcards:[], quiz:[]
          };
        }
      }catch(e){
        out[entry.id] = { id: entry.id, meta:{ title: entry.title || '', subject: entry.subject || '', level: entry.level || ''}, notes:[], flashcards:[], quiz:[] };
      }
    });
    return out;
  }

  function buildCapsulesMap(){
    // Prefer aggregated view if present (backwards compatibility with author)
    const agg = loadAggregated();
    if(agg && typeof agg === 'object' && Object.keys(agg).length){
      const map = {};
      Object.keys(agg).forEach(k=>{
        const v = agg[k] || {};
        map[k] = {
          id: k,
          meta: {
            title: v.title || k,
            subject: v.subject || v.cat || '',
            level: v.level || 'Beginner',
            description: v.description || ''
          },
          notes: (typeof v.notes === 'string') ? v.notes.split('\n').map(s=>s.trim()).filter(Boolean) : (Array.isArray(v.notes) ? v.notes : []),
          flashcards: Array.isArray(v.cards) ? v.cards.map(c=>({ front: c.front||'', back: c.back||'' })) : (Array.isArray(v.flashcards) ? v.flashcards : []),
          quiz: Array.isArray(v.quiz) ? v.quiz.map(q=>({
            question: q.q || q.question || q.text || '',
            choices: q.choices || q.options || [],
            correctIndex: (q.correct != null) ? q.correct : (q.correctIndex != null ? q.correctIndex : 0),
            explanation: q.explanation || q.explain || ''
          })) : (Array.isArray(v.quiz) ? v.quiz : [])
        };
      });
      return map;
    }

    const byIndex = loadFromIndex();
    if(byIndex) return byIndex;

    // fallback: find any pc_capsule_ keys
    const out = {};
    Object.keys(localStorage).forEach(k=>{
      if(k.indexOf(CAPSULE_PREFIX) === 0){
        try{
          const full = safeParse(localStorage.getItem(k), null);
          if(!full) return;
          const key = full.id || (full.meta && full.meta.title ? slug(full.meta.title) : k.replace(CAPSULE_PREFIX,''));
          out[key] = {
            id: key,
            meta: full.meta || { title: full.meta?.title || key, subject: full.meta?.subject || '', level: full.meta?.level || 'Beginner' },
            notes: Array.isArray(full.notes) ? full.notes : (typeof full.notes === 'string' ? full.notes.split('\n').filter(Boolean) : []),
            flashcards: Array.isArray(full.flashcards) ? full.flashcards : (Array.isArray(full.cards) ? full.cards : []),
            quiz: Array.isArray(full.quiz) ? full.quiz : []
          };
        }catch(e){ /* ignore malformed entries */ }
      }
    });
    return out;
  }

  /* ---------- persist single capsule and aggregated ---------- */
  function persistCapsuleObject(keyId, capsuleObj){
    try{
      localStorage.setItem(CAPSULE_PREFIX + keyId, JSON.stringify(capsuleObj));
    }catch(e){ console.warn('persist capsule failed', e); }

    // upsert index metadata
    try{
      const rawIdx = localStorage.getItem(INDEX_KEY);
      const arr = rawIdx ? safeParse(rawIdx, []) : [];
      const idx = arr.findIndex(x=>x.id === keyId);
      const metaEntry = {
        id: keyId,
        title: (capsuleObj && capsuleObj.meta && capsuleObj.meta.title) ? capsuleObj.meta.title : (arr[idx] && arr[idx].title) || '',
        subject: capsuleObj?.meta?.subject || '',
        level: capsuleObj?.meta?.level || 'Beginner',
        updatedAt: capsuleObj?.updatedAt || nowISO()
      };
      if(idx >= 0) arr[idx] = { ...arr[idx], ...metaEntry };
      else arr.unshift(metaEntry);
      localStorage.setItem(INDEX_KEY, JSON.stringify(arr));
    }catch(e){ /* ignore */ }

    // regenerate aggregated view for author compatibility
    updateAggregatedFromStore();

    // notify same-tab listeners
    dispatchStorageEvent(AGG_KEY);
  }

  function updateAggregatedFromStore(){
    try{
      const rawIdx = localStorage.getItem(INDEX_KEY);
      const out = {};
      if(rawIdx){
        const arr = safeParse(rawIdx, []);
        if(Array.isArray(arr)){
          arr.forEach(entry=>{
            try{
              const raw = localStorage.getItem(CAPSULE_PREFIX + entry.id);
              let full = raw ? safeParse(raw, null) : null;
              if(!full) full = { id: entry.id, meta: { title: entry.title || '', subject: entry.subject || '', level: entry.level || '' }, notes:[], flashcards:[], quiz:[] };
              const key = (full.meta && full.meta.title) ? slug(full.meta.title) : (full.id || entry.id);
              out[key] = {
                title: full.meta?.title || entry.title || key,
                level: full.meta?.level || entry.level || 'Beginner',
                subject: full.meta?.subject || entry.subject || '',
                notes: (Array.isArray(full.notes) ? full.notes.join('\n') : (typeof full.notes === 'string' ? full.notes : '')),
                cards: Array.isArray(full.flashcards) ? full.flashcards.map(fc=>({ front: fc.front||'', back: fc.back||'' })) : [],
                quiz: Array.isArray(full.quiz) ? full.quiz.map(q=>({ q: q.question || q.q || '', choices: q.choices || [], correct: q.correctIndex != null ? q.correctIndex : (q.correct != null ? q.correct : 0) })) : []
              };
            }catch(err){ console.warn('updateAggregatedFromStore entry failed', err); }
          });
        }
      } else {
        // no index: include any pc_capsule_ keys
        Object.keys(localStorage).forEach(k=>{
          if(k.indexOf(CAPSULE_PREFIX)===0){
            try{
              const full = safeParse(localStorage.getItem(k), null);
              if(!full) return;
              const key = (full.meta && full.meta.title) ? slug(full.meta.title) : (full.id || k.replace(CAPSULE_PREFIX,''));
              out[key] = {
                title: full.meta?.title || key,
                level: full.meta?.level || 'Beginner',
                subject: full.meta?.subject || '',
                notes: Array.isArray(full.notes) ? full.notes.join('\n') : (typeof full.notes === 'string' ? full.notes : ''),
                cards: Array.isArray(full.flashcards) ? full.flashcards.map(fc=>({front:fc.front||'', back:fc.back||''})) : [],
                quiz: Array.isArray(full.quiz) ? full.quiz.map(q=>({ q: q.question||q.q||'', choices: q.choices||[], correct: q.correctIndex!=null? q.correctIndex : (q.correct!=null? q.correct:0) })) : []
              };
            }catch(e){ /*ignore*/ }
          }
        });
      }
      localStorage.setItem(AGG_KEY, JSON.stringify(out));
    }catch(e){ console.warn('updateAggregatedFromStore failed', e); }
  }

  /* ---------- UI helpers ---------- */
  function clearSelect(){
    if(!capsuleSelect) return;
    capsuleSelect.innerHTML = '';
  }

  function populateSelect(preserve){
    if(!capsuleSelect) return;
    const prev = preserve ? capsuleSelect.value : null;
    clearSelect();
    const map = buildCapsulesMap();
    capsules = map;
    const keys = Object.keys(map);
    if(!keys.length){
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '— no capsules —';
      capsuleSelect.appendChild(opt);
      return;
    }
    keys.forEach(k=>{
      const c = map[k];
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = (c.meta && c.meta.title) ? c.meta.title : (c.title || k);
      capsuleSelect.appendChild(opt);
    });
    // restore selection if possible
    if(prev && document.querySelector(`#capsuleSelect option[value="${prev}"]`)){
      capsuleSelect.value = prev;
    }
  }

  function showNotesEditor(key){
    const caps = capsules[key];
    if(!caps || !notesPane) return;
    currentId = key;

    notesPane.innerHTML = '';
    const wrap = document.createElement('div');

    const subjLabel = document.createElement('label');
    subjLabel.className = 'small text-muted';
    subjLabel.textContent = 'Subject';
    const subjInput = document.createElement('input');
    subjInput.type = 'text';
    subjInput.id = 'learn-subject-input';
    subjInput.className = 'form-control form-control-sm mb-2';
    subjInput.value = caps.meta && (caps.meta.subject || caps.meta.subject === '') ? (caps.meta.subject || '') : (caps.subject || '');

    const notesLabel = document.createElement('label');
    notesLabel.className = 'small text-muted mt-2';
    notesLabel.textContent = 'Notes (one per line)';
    const notesArea = document.createElement('textarea');
    notesArea.id = 'learn-notes-area';
    notesArea.className = 'form-control';
    notesArea.rows = 6;
    notesArea.value = Array.isArray(caps.notes) ? caps.notes.join('\n') : String(caps.notes || '');

    const hint = document.createElement('div');
    hint.className = 'small text-muted mt-2';
    hint.textContent = 'Edits are saved automatically to local storage.';

    wrap.appendChild(subjLabel);
    wrap.appendChild(subjInput);
    wrap.appendChild(notesLabel);
    wrap.appendChild(notesArea);
    wrap.appendChild(hint);
    notesPane.appendChild(wrap);

    // handlers: debounce save
    let tmrSub = null, tmrNotes = null;
    subjInput.addEventListener('input', ()=> {
      if(tmrSub) clearTimeout(tmrSub);
      tmrSub = setTimeout(()=> {
        saveSubjectAndPersist(currentId, subjInput.value.trim());
      }, 500);
    });
    notesArea.addEventListener('input', ()=> {
      if(tmrNotes) clearTimeout(tmrNotes);
      tmrNotes = setTimeout(()=> {
        const arr = notesArea.value.split('\n').map(s=>s.trim()).filter(Boolean);
        saveNotesAndPersist(currentId, arr);
      }, 700);
    });
  }

  function saveNotesAndPersist(key, notesArray){
    if(!key) return;
    if(!capsules[key]) capsules[key] = { id:key, meta:{ title:key, subject:'', level:'Beginner' }, notes:[], flashcards:[], quiz:[] };
    capsules[key].notes = Array.isArray(notesArray) ? notesArray : [];
    const existingRaw = localStorage.getItem(CAPSULE_PREFIX + key);
    let full = existingRaw ? safeParse(existingRaw, null) : null;
    if(!full) full = { schema:'pocket-classroom/v1', id:key, meta:{ title: capsules[key].meta?.title || key, subject: capsules[key].meta?.subject || '', level: capsules[key].meta?.level || '' }, notes:[], flashcards:[], quiz:[], updatedAt: nowISO() };
    full.notes = capsules[key].notes;
    full.updatedAt = nowISO();
    persistCapsuleObject(key, full);
    capsules[key] = full;
  }

  function saveSubjectAndPersist(key, subjectStr){
    if(!key) return;
    if(!capsules[key]) capsules[key] = { id:key, meta:{ title:key, subject:'', level:'Beginner' }, notes:[], flashcards:[], quiz:[] };
    if(!capsules[key].meta) capsules[key].meta = { title: capsules[key].meta?.title || key, subject:'', level:'Beginner' };
    capsules[key].meta.subject = subjectStr || '';
    const existingRaw = localStorage.getItem(CAPSULE_PREFIX + key);
    let full = existingRaw ? safeParse(existingRaw, null) : null;
    if(!full) full = { schema:'pocket-classroom/v1', id:key, meta:{ title: capsules[key].meta.title || key, subject: capsules[key].meta.subject || '', level: capsules[key].meta.level || '' }, notes:[], flashcards:[], quiz:[], updatedAt: nowISO() };
    full.meta = full.meta || {};
    full.meta.subject = capsules[key].meta.subject;
    full.updatedAt = nowISO();
    persistCapsuleObject(key, full);
    capsules[key] = full;
  }

  /* ---------- progress helpers ---------- */
  function loadProgress(id){
    if(!id) return { cardIndex:0, known:[] };
    const raw = localStorage.getItem(PROGRESS_PREFIX + id);
    if(!raw) return { cardIndex:0, known:[] };
    const parsed = safeParse(raw, null);
    if(!parsed) return { cardIndex:0, known:[] };
    return { cardIndex: parsed.cardIndex || 0, known: Array.isArray(parsed.known) ? parsed.known : (Array.isArray(parsed.knownFlashcards) ? parsed.knownFlashcards : []) };
  }
  function saveProgress(id, cardIdx, knownArr){
    if(!id) return;
    try{
      const obj = { cardIndex: cardIdx||0, known: Array.isArray(knownArr) ? knownArr : [], updatedAt: nowISO() };
      localStorage.setItem(PROGRESS_PREFIX + id, JSON.stringify(obj));
      window.dispatchEvent(new CustomEvent('pc:progress-updated', { detail:{ id } }));
    }catch(e){ console.warn('saveProgress', e); }
  }

  /* ---------- rendering and lifecycle ---------- */
  function bindDom(){
    capsuleSelect = document.getElementById('capsuleSelect');
    capsuleTitle = document.getElementById('capsuleTitle') || null;
    notesPane = document.getElementById('notesPane') || null;
    flashPane = document.getElementById('flashPane') || null;
    quizPane = document.getElementById('quizPane') || null;

    cardFront = document.getElementById('cardFront') || null;
    cardBack = document.getElementById('cardBack') || null;
    flashInner = document.getElementById('flashcard-inner') || null;
    progressLabel = document.getElementById('progressLabel') || null;
    mainProgress = document.getElementById('mainProgress') || null;
    prevBtn = document.getElementById('prevBtn') || null;
    nextBtn = document.getElementById('nextBtn') || null;
    markKnownBtn = document.getElementById('markKnown') || null;
    markUnknownBtn = document.getElementById('markUnknown') || null;

    quizArea = document.getElementById('quizArea') || null;
    quizProgress = document.getElementById('quizProgress') || null;
    restartQuizBtn = document.getElementById('restartQuiz') || null;

    exportBtn = document.getElementById('exportBtn') || null;
  }

  function attachEvents(){
    if(capsuleSelect){
      capsuleSelect.addEventListener('change', ()=>{
        const key = capsuleSelect.value;
        if(!key) return;
        capsules = buildCapsulesMap();
        currentId = key;
        const caps = capsules[key];
        if(capsuleTitle) capsuleTitle.textContent = caps && caps.meta && caps.meta.title ? caps.meta.title : (caps && caps.title ? caps.title : key);
        // show panes (notes + flash by default)
        if(notesPane) notesPane.style.display = 'block';
        if(flashPane) flashPane.style.display = 'block';
        if(quizPane) quizPane.style.display = 'none';
        showNotesEditor(key);
        // init flash/quiz state
        const prog = loadProgress(key);
        cardIndex = prog.cardIndex || 0;
        knownSet = new Set(Array.isArray(prog.known) ? prog.known : []);
        updateFlashcardUI();
        renderQuizUI();
      });

      // populate initial options
      populateSelect();
    }

    // flip card by clicking inner container
    if(flashInner){
      flashInner.addEventListener('click', ()=>{
        flashInner.classList.toggle('flipped');
        // toggling visibility handled via CSS `.flipped` class; no inline style required here
      });
    }

    if(prevBtn) prevBtn.addEventListener('click', ()=>{
      cardIndex = Math.max(0, cardIndex - 1);
      updateFlashcardUI();
    });
    if(nextBtn) nextBtn.addEventListener('click', ()=>{
      const caps = capsules[currentId];
      if(!caps || !caps.flashcards) return;
      cardIndex = Math.min(caps.flashcards.length - 1, cardIndex + 1);
      updateFlashcardUI();
    });
    if(markKnownBtn) markKnownBtn.addEventListener('click', ()=>{
      if(!currentId) return;
      knownSet.add(cardIndex);
      saveProgress(currentId, cardIndex, Array.from(knownSet));
      updateFlashcardUI();
    });
    if(markUnknownBtn) markUnknownBtn.addEventListener('click', ()=>{
      if(!currentId) return;
      knownSet.delete(cardIndex);
      saveProgress(currentId, cardIndex, Array.from(knownSet));
      updateFlashcardUI();
    });

    // mode tabs - selector may vary; try both #modeTabs and .mode-tabs
    const tabContainers = document.querySelectorAll('#modeTabs .nav-link, .mode-tabs .nav-link');
    if(tabContainers && tabContainers.length){
      tabContainers.forEach(t=>{
        t.addEventListener('click', (ev)=>{
          ev.preventDefault();
          const mode = t.dataset.mode;
          // set active classes
          tabContainers.forEach(x=>x.classList.remove('active'));
          t.classList.add('active');
          if(notesPane) notesPane.style.display = 'none';
          if(flashPane) flashPane.style.display = 'none';
          if(quizPane) quizPane.style.display = 'none';
          if(mode === 'notes' && notesPane) notesPane.style.display = 'block';
          if(mode === 'flash' && flashPane) flashPane.style.display = 'block';
          if(mode === 'quiz' && quizPane) quizPane.style.display = 'block';
        });
      });
    }

    if(restartQuizBtn) restartQuizBtn.addEventListener('click', ()=>{
      quizState = { idx:0, score:0, answered:[] };
      renderQuizUI();
    });

    if(exportBtn){
      exportBtn.addEventListener('click', ()=>{
        if(!currentId) return alert('No capsule selected');
        const full = localStorage.getItem(CAPSULE_PREFIX + currentId);
        const payload = full ? full : JSON.stringify(capsules[currentId] || {}, null, 2);
        const blob = new Blob([payload], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        const name = (capsules[currentId] && capsules[currentId].meta && capsules[currentId].meta.title) ? slug(capsules[currentId].meta.title) : currentId;
        a.download = `${name}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(a.href);
      });
    }

    // sync on storage changes (cross-tab)
    window.addEventListener('storage', (ev)=>{
      try{
        if(!ev.key) return;
        if(ev.key === AGG_KEY || ev.key === INDEX_KEY || ev.key.indexOf(CAPSULE_PREFIX) === 0){
          const prev = currentId;
          populateSelect(true);
          if(prev && document.querySelector(`#capsuleSelect option[value="${prev}"]`)){
            capsuleSelect.value = prev;
            capsuleSelect.dispatchEvent(new Event('change'));
          } else if(capsuleSelect.options && capsuleSelect.options[0]){
            capsuleSelect.value = capsuleSelect.options[0].value;
            capsuleSelect.dispatchEvent(new Event('change'));
          }
        }
      }catch(e){ console.warn(e); }
    });

    // custom same-tab notify
    window.addEventListener('pc:storage-synced', (ev)=>{
      populateSelect(true);
    });
  }

  function updateFlashcardUI(){
    const caps = capsules[currentId];
    if(!caps || !caps.flashcards || !caps.flashcards.length){
      if(cardFront) cardFront.textContent = 'No flashcards';
      if(cardBack) cardBack.textContent = '';
      if(progressLabel) progressLabel.textContent = '0 / 0';
      if(mainProgress) { mainProgress.style.width = '0%'; mainProgress.textContent = '0%'; }
      return;
    }
    if(cardIndex < 0) cardIndex = 0;
    if(cardIndex >= caps.flashcards.length) cardIndex = caps.flashcards.length - 1;
    const card = caps.flashcards[cardIndex] || { front:'', back:'' };
    if(cardFront) cardFront.textContent = card.front || '';
    if(cardBack) cardBack.textContent = card.back || '';
    if(progressLabel) progressLabel.textContent = `${cardIndex+1} / ${caps.flashcards.length}`;
    const pct = Math.round(((cardIndex+1) / caps.flashcards.length) * 100);
    if(mainProgress){ mainProgress.style.width = pct + '%'; mainProgress.textContent = pct + '%'; }

    // mark Known/Unknown button state
    if(markKnownBtn) markKnownBtn.disabled = knownSet.has(cardIndex);
    if(markUnknownBtn) markUnknownBtn.disabled = !knownSet.has(cardIndex);

    // persist progress (but avoid writing on every render unnecessarily? still OK for simplicity)
    saveProgress(currentId, cardIndex, Array.from(knownSet));
  }

  function renderQuizUI(){
    if(!quizArea) return;
    quizArea.innerHTML = '';
    const caps = capsules[currentId];
    if(!caps || !caps.quiz || !caps.quiz.length){
      quizArea.innerHTML = '<p class="small text-muted">No quiz questions.</p>';
      if(quizProgress) { quizProgress.style.width = '0%'; quizProgress.textContent = '0%'; }
      return;
    }
    // clamp index
    if(quizState.idx < 0) quizState.idx = 0;
    if(quizState.idx >= caps.quiz.length) quizState.idx = caps.quiz.length - 1;

    const q = caps.quiz[quizState.idx] || {};
    const container = document.createElement('div');
    const qNumber = document.createElement('div');
    qNumber.className = 'mb-2';
    qNumber.innerHTML = `<strong>Q ${quizState.idx+1} / ${caps.quiz.length}</strong>`;
    const qText = document.createElement('div');
    qText.className = 'mb-3';
    qText.innerHTML = `<div>${escapeHtml(q.question || q.q || q.text || '')}</div>`;

    container.appendChild(qNumber);
    container.appendChild(qText);

    const opts = document.createElement('div');
    opts.className = 'd-flex flex-column gap-2';

    (Array.isArray(q.choices) ? q.choices : []).forEach((choice, i)=>{
      const b = document.createElement('button');
      b.className = 'btn btn-outline-light quiz-option text-start';
      b.type = 'button';
      b.innerHTML = escapeHtml(choice || '');
      b.addEventListener('click', ()=>{
        // disable options once answered
        Array.from(opts.children).forEach(ch=> ch.disabled = true);
        const correctIndex = (q.correctIndex != null) ? q.correctIndex : (q.correct != null ? q.correct : 0);
        if(i === correctIndex){
          quizState.score++;
          b.classList.remove('btn-outline-light'); b.classList.add('btn-success');
        } else {
          b.classList.remove('btn-outline-light'); b.classList.add('btn-danger');
          if(opts.children[correctIndex]) { opts.children[correctIndex].classList.remove('btn-outline-light'); opts.children[correctIndex].classList.add('btn-success'); }
        }
        if(!quizState.answered.includes(quizState.idx)) quizState.answered.push(quizState.idx);
        const pct = Math.round((quizState.score / caps.quiz.length) * 100);
        if(quizProgress){ quizProgress.style.width = pct + '%'; quizProgress.textContent = pct + '%'; }
      });
      opts.appendChild(b);
    });

    container.appendChild(opts);

    const nav = document.createElement('div');
    nav.className = 'd-flex gap-2 mt-3';
    const nextQ = document.createElement('button');
    nextQ.className = 'btn btn-primary btn-sm ms-auto';
    nextQ.textContent = (quizState.idx < caps.quiz.length - 1) ? 'Next Question' : 'Finish Quiz';
    nextQ.addEventListener('click', ()=>{
      if(quizState.idx < caps.quiz.length - 1){
        quizState.idx++;
        renderQuizUI();
      } else {
        const total = caps.quiz.length || 1;
        const pct = Math.round((quizState.score / total) * 100);
        // update bestScore in progress if needed
        try{
          const prRaw = localStorage.getItem(PROGRESS_PREFIX + currentId);
          const pr = prRaw ? safeParse(prRaw, { bestScore:0, known:[] }) : { bestScore:0, known:[] };
          const prevBest = pr.bestScore || 0;
          if(pct > prevBest){
            pr.bestScore = pct;
            localStorage.setItem(PROGRESS_PREFIX + currentId, JSON.stringify(pr));
            alert(`Quiz finished — Score ${quizState.score} / ${total} (${pct}%) — 🎉 New best!`);
          } else {
            alert(`Quiz finished — Score ${quizState.score} / ${total} (${pct}%)`);
          }
        }catch(e){
          alert(`Quiz finished — Score ${quizState.score} / ${total} (${pct}%)`);
        }
        // reset quiz
        quizState = { idx:0, score:0, answered:[] };
        renderQuizUI();
      }
    });
    nav.appendChild(nextQ);
    container.appendChild(nav);

    quizArea.appendChild(container);
  }

  function escapeHtml(s){ return String(s||'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":"&#39;"}[ch])); }

  /* ---------- initialize on load ---------- */
  function init(){
    bindDom();
    populateSelect();
    attachEvents();

    // select first capsule automatically if present
    if(capsuleSelect && capsuleSelect.options && capsuleSelect.options.length){
      const first = capsuleSelect.options[0];
      if(first && first.value){
        capsuleSelect.value = first.value;
        capsuleSelect.dispatchEvent(new Event('change'));
      }
    }
  }

  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // expose for debugging
  window.__pocket_learn = {
    rebuild: ()=>{ populateSelect(); },
    buildMap: buildCapsulesMap,
    persistCapsuleObject,
    updateAggregatedFromStore
  };
})();

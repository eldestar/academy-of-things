/*
 * Tiny static course engine. No build step, no backend, no external binaries.
 * Only external dependency: marked.js (Markdown rendering), loaded from cdnjs.
 * Progress is stored client-side in localStorage, scoped per course slug.
 */

async function loadManifest() {
  const res = await fetch('./manifest.json');
  return res.json();
}

function progressKey(courseSlug) {
  return `academy-of-things:${courseSlug}:progress`;
}

function loadProgress(courseSlug) {
  try {
    return JSON.parse(storageGet(progressKey(courseSlug))) || {};
  } catch (e) {
    return {};
  }
}

function saveProgress(courseSlug, progress) {
  storageSet(progressKey(courseSlug), JSON.stringify(progress));
}

function markComplete(courseSlug, lessonId) {
  const progress = loadProgress(courseSlug);
  if (progress[lessonId] && progress[lessonId].completed) return;
  progress[lessonId] = { completed: true, completedAt: new Date().toISOString() };
  saveProgress(courseSlug, progress);
}

// Author-supplied text (titles, stems, notes) is plain text, never HTML.
function esc(s) {
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}

// One theme choice for every course, so it is deliberately not namespaced by
// slug. The inline script in course.html reads the same key before first paint.
const THEME_KEY = 'academy-of-things:theme';

// Whatever localStorage refuses (private mode, quota) is kept here instead, so
// choices and progress still work for the life of the page; they just won't persist.
const memoryStorage = new Map();

function storageGet(key) {
  if (memoryStorage.has(key)) return memoryStorage.get(key);
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

function storageSet(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    memoryStorage.delete(key);
  } catch (e) {
    memoryStorage.set(key, value);
  }
}

// Radio group styled as a segmented control; native radios give keyboard and
// screen-reader behaviour for free. Option values double as visible labels.
function segmented(container, name, label, options, value, onChange) {
  container.innerHTML = '';
  container.classList.add('segmented');
  container.setAttribute('role', 'radiogroup');
  container.setAttribute('aria-label', label);
  options.forEach((opt) => {
    const lab = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.value = opt;
    input.checked = opt === value;
    input.addEventListener('change', () => onChange(opt));
    const text = document.createElement('span');
    text.textContent = opt;
    lab.append(input, text);
    container.appendChild(lab);
  });
}

function initThemeSwitcher() {
  const current = document.documentElement.dataset.theme || 'system';
  segmented(document.getElementById('theme-switcher'), 'theme', 'Theme', ['system', 'light', 'dark'], current, (theme) => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    storageSet(THEME_KEY, theme === 'system' ? null : theme);
  });
}

const LEVEL_RE = /^[a-z0-9-]+$/;
let level = null; // selected level slug, or null when the course declares none

function levelKey(courseSlug) {
  return `academy-of-things:${courseSlug}:level`;
}

// Keep only well-formed slugs: the level ends up in a fetched file name.
function normalizeLevels(manifest) {
  const raw = manifest.levels;
  if (raw === undefined) {
    manifest.levels = [];
    return;
  }
  manifest.levels = Array.isArray(raw) ? [...new Set(raw.filter((l) => typeof l === 'string' && LEVEL_RE.test(l)))] : [];
  if (!Array.isArray(raw) || manifest.levels.length !== raw.length) {
    console.warn('manifest.json: ignored invalid "levels" entries (use lowercase letters, digits and hyphens)');
  }
}

// ?level= wins (and is saved), then storage, then the first declared level.
// Anything the manifest does not declare is ignored.
function resolveLevel(manifest, search) {
  const levels = manifest.levels;
  if (!levels.length) return null;
  const fromUrl = new URLSearchParams(search).get('level');
  if (levels.includes(fromUrl)) {
    storageSet(levelKey(manifest.slug), fromUrl);
    return fromUrl;
  }
  const stored = storageGet(levelKey(manifest.slug));
  return levels.includes(stored) ? stored : levels[0];
}

// Try lesson.<level>.md (or quiz.<level>.json) first, then the plain file.
// Only a 404 means the variant does not exist; any other answer, errors
// included, is final. `variant` says which file answered; `path` is that file.
async function fetchVariant(lessonId, base, ext, lvl) {
  if (lvl) {
    const variantPath = `lessons/${lessonId}/${base}.${lvl}.${ext}`;
    const res = await fetch(`./${variantPath}`);
    if (res.status !== 404) return { res, variant: true, path: variantPath };
  }
  const path = `lessons/${lessonId}/${base}.${ext}`;
  return { res: await fetch(`./${path}`), variant: false, path };
}

function initLevelSwitcher(manifest, onChange) {
  if (!manifest.levels.length) return;
  const el = document.getElementById('level-switcher');
  el.hidden = false;
  segmented(el, 'level', 'Reading level', manifest.levels, level, onChange);
}

function currentLessonId(manifest) {
  return new URLSearchParams(location.search).get('lesson') || manifest.lessons[0].id;
}

const STATUS_TEXT = { stub: 'coming next', done: 'completed', current: 'in progress', todo: 'not started' };

function renderSidebar(manifest, activeId, progress) {
  const list = document.getElementById('lesson-list');
  list.innerHTML = '';
  const isDone = (l) => !!(progress[l.id] && progress[l.id].completed);

  manifest.lessons.forEach((lesson) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `?lesson=${lesson.id}`;
    const current = lesson.id === activeId;
    // precedence: stub, then done, then current (open and unfinished), then todo
    let state = 'todo';
    if (lesson.stub) state = 'stub';
    else if (isDone(lesson)) state = 'done';
    else if (current) state = 'current';
    a.classList.add('is-' + state);
    if (current) {
      a.classList.add('active');
      a.setAttribute('aria-current', 'page');
    }

    const icon = document.createElement('span');
    icon.className = 'status';
    icon.setAttribute('aria-hidden', 'true');
    const title = document.createElement('span');
    title.textContent = lesson.title;
    const status = document.createElement('span');
    status.className = 'sr-only';
    status.textContent = ` (${STATUS_TEXT[state]})`;
    a.append(icon, title, status);
    li.appendChild(a);
    list.appendChild(li);
  });

  const written = manifest.lessons.filter((l) => !l.stub);
  const done = written.filter(isDone).length;
  const segments = document.getElementById('progress-segments');
  segments.innerHTML = '';
  written.forEach((l) => {
    const s = document.createElement('span');
    if (isDone(l)) s.className = 'done';
    segments.appendChild(s);
  });
  document.getElementById('progress-label').textContent = `${done} of ${written.length} complete`;
}

// ─── Option order ────────────────────────────────────────────────────────────
// Authors (and generators) tend to put the right answer in the same slot, and
// readers learn the slot instead of the material. Options are shown in a
// seeded order: stable for one attempt, reshuffled on "Try again".

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// mulberry32: a small, well-known 32-bit PRNG. Plenty for shuffling four options.
function seededRandom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function optionOrder(count, seedText, shuffle) {
  const order = [...Array(count).keys()];
  if (!shuffle) return order;
  const rnd = seededRandom(hashString(seedText));
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// An option is a plain string, or { "text": ..., "why": ... } where `why` says
// what wrong idea leads someone to pick it (shown only to readers who did).
function optionText(o) {
  return typeof o === 'string' ? o : (o && o.text) || '';
}
function optionWhy(o) {
  return o && typeof o === 'object' && o.why ? String(o.why) : '';
}

// ─── Confidence ──────────────────────────────────────────────────────────────
// Optional, per answer. A confident wrong answer usually means a misunderstanding;
// a correct guess means the idea has not landed yet. Both are worth saying.

const CONFIDENCE = [
  ['Guessing', 25],
  ['Unsure', 50],
  ['Fairly sure', 75],
  ['Certain', 100],
];
const SURE = 75; // at or above this, a wrong answer counts as a confident miss
const DONT_KNOW = 'dont-know';

function attemptsKey(courseSlug) {
  return `academy-of-things:${courseSlug}:attempts`;
}

// Keeps the last few checked attempts per lesson: what was picked, whether it
// was right, and how sure the reader said they were. Nothing reads it yet
// beyond this page; it is there so a review mode can build on it.
const ATTEMPTS_KEPT = 10;
function recordAttempt(courseSlug, lessonId, attempt) {
  if (!courseSlug || !lessonId) return;
  let all = {};
  try {
    all = JSON.parse(storageGet(attemptsKey(courseSlug))) || {};
  } catch (e) {
    all = {};
  }
  const list = Array.isArray(all[lessonId]) ? all[lessonId] : [];
  list.push(attempt);
  all[lessonId] = list.slice(-ATTEMPTS_KEPT);
  storageSet(attemptsKey(courseSlug), JSON.stringify(all));
}

// ctx: { slug, lessonId, level, attempt, onPass }
function renderQuiz(container, quiz, ctx) {
  if (!quiz || !quiz.questions || !quiz.questions.length) return;
  container.appendChild(buildQuiz(quiz, { attempt: 0, ...ctx }));
}

function buildQuiz(quiz, ctx) {
  const shuffleQuiz = quiz.shuffle !== false;
  const offerDontKnow = quiz.dont_know !== false;
  const askConfidence = quiz.confidence !== false;

  const wrap = document.createElement('div');
  wrap.className = 'quiz';
  const heading = document.createElement('h2');
  heading.textContent = 'Check your understanding';
  const note = document.createElement('p');
  note.className = 'passing-note';
  note.textContent = quiz.passing_note || 'Answer every question, then check your results.';
  wrap.append(heading, note);
  if (askConfidence) {
    const hint = document.createElement('p');
    hint.className = 'confidence-hint';
    hint.textContent = 'Saying how sure you are is optional. It lets the results point out lucky guesses and confident misses.';
    wrap.appendChild(hint);
  }

  const answers = {}; // qi -> original option index, or DONT_KNOW
  const sureness = {}; // qi -> confidence number
  const groupName = 'q' + Math.random().toString(36).slice(2, 8);
  const qDivs = [];

  quiz.questions.forEach((q, qi) => {
    const qDiv = document.createElement('div');
    qDiv.className = 'question';
    qDiv.setAttribute('role', 'group');
    qDiv.setAttribute('aria-labelledby', `${groupName}-stem-${qi}`);
    const stem = document.createElement('p');
    stem.className = 'stem';
    stem.id = `${groupName}-stem-${qi}`;
    stem.textContent = `${qi + 1}. ${q.stem}`;
    qDiv.appendChild(stem);

    const options = Array.isArray(q.options) ? q.options : [];
    const shuffle = shuffleQuiz && q.shuffle !== false;
    const order = optionOrder(options.length, `${ctx.slug}|${ctx.lessonId}|${ctx.level || ''}|${qi}|${ctx.attempt}`, shuffle);

    const optsDiv = document.createElement('div');
    optsDiv.className = 'options';
    const confDiv = document.createElement('div');

    function addOption(value, text, extraClass) {
      const label = document.createElement('label');
      label.className = 'option' + (extraClass ? ' ' + extraClass : '');
      label.dataset.value = String(value);
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `${groupName}-${qi}`;
      input.addEventListener('change', () => {
        answers[qi] = value;
        qDiv.classList.remove('unanswered');
        if (askConfidence) confDiv.hidden = value === DONT_KNOW;
      });
      const span = document.createElement('span');
      span.className = 'option-text';
      span.textContent = text;
      const mark = document.createElement('span');
      mark.className = 'mark';
      label.append(input, span, mark);
      optsDiv.appendChild(label);
    }
    order.forEach((oi) => addOption(oi, optionText(options[oi])));
    if (offerDontKnow) addOption(DONT_KNOW, "I don't know", 'dont-know');
    qDiv.appendChild(optsDiv);

    if (askConfidence) {
      confDiv.className = 'confidence';
      confDiv.hidden = true;
      const lab = document.createElement('span');
      lab.className = 'confidence-label';
      lab.id = `${groupName}-conf-${qi}`;
      lab.textContent = 'How sure are you?';
      const seg = document.createElement('div');
      segmented(seg, `${groupName}-conf-${qi}`, `How sure are you about question ${qi + 1}?`, CONFIDENCE.map(([t]) => t), null, (t) => {
        sureness[qi] = CONFIDENCE.find(([label]) => label === t)[1];
      });
      confDiv.append(lab, seg);
      qDiv.appendChild(confDiv);
    }

    const feedback = document.createElement('div');
    feedback.className = 'feedback';
    qDiv.appendChild(feedback);

    const expl = document.createElement('div');
    expl.className = 'explanation';
    expl.textContent = q.explanation || '';
    qDiv.appendChild(expl);

    qDivs.push(qDiv);
    wrap.appendChild(qDiv);
  });

  const checkBtn = document.createElement('button');
  checkBtn.className = 'primary';
  checkBtn.type = 'button';
  checkBtn.textContent = 'Check answers';
  const retryBtn = document.createElement('button');
  retryBtn.className = 'secondary';
  retryBtn.type = 'button';
  retryBtn.textContent = 'Try again';
  retryBtn.hidden = true;
  wrap.append(checkBtn, retryBtn);

  const resultDiv = document.createElement('div');
  resultDiv.setAttribute('role', 'status');
  wrap.appendChild(resultDiv);

  function addFeedback(qDiv, className, text) {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    qDiv.querySelector('.feedback').appendChild(p);
  }

  checkBtn.addEventListener('click', () => {
    const missing = quiz.questions.map((_, qi) => qi).filter((qi) => answers[qi] === undefined);
    if (missing.length) {
      qDivs.forEach((d, qi) => d.classList.toggle('unanswered', missing.includes(qi)));
      resultDiv.innerHTML = '';
      const warn = document.createElement('div');
      warn.className = 'quiz-result fail';
      warn.textContent = `Answer every question first, or pick "I don't know". ${missing.length} still blank.`;
      if (!offerDontKnow) warn.textContent = `Answer every question first: ${missing.length} still blank.`;
      resultDiv.appendChild(warn);
      qDivs[missing[0]].scrollIntoView({ block: 'center' });
      return;
    }

    let correct = 0;
    let confidentMisses = 0;
    let luckyGuesses = 0;
    const record = [];
    quiz.questions.forEach((q, qi) => {
      const qDiv = qDivs[qi];
      const picked = answers[qi];
      const conf = picked === DONT_KNOW ? null : sureness[qi] ?? null;
      const right = picked === q.correct_index;
      qDiv.querySelectorAll('.option').forEach((o) => {
        o.classList.remove('correct', 'incorrect');
        const mark = o.querySelector('.mark');
        mark.textContent = '';
        const value = o.dataset.value === DONT_KNOW ? DONT_KNOW : Number(o.dataset.value);
        if (value === q.correct_index) {
          o.classList.add('correct');
          mark.textContent = '✓ correct';
        } else if (value === picked) {
          o.classList.add('incorrect');
          mark.textContent = value === DONT_KNOW ? 'your answer' : '✗ your answer';
        }
      });
      qDiv.querySelector('.feedback').innerHTML = '';
      if (!right && picked !== DONT_KNOW) {
        const why = optionWhy(q.options[picked]);
        if (why) addFeedback(qDiv, 'why', `About your answer: ${why}`);
      }
      if (!right && picked !== DONT_KNOW && conf !== null && conf >= SURE) {
        confidentMisses++;
        addFeedback(qDiv, 'calibration', 'You were sure of this one, so it is more likely a misunderstanding than a slip. Reread the part of the lesson it covers.');
      } else if (right && conf !== null && conf <= CONFIDENCE[0][1]) {
        luckyGuesses++;
        addFeedback(qDiv, 'calibration', 'Right, but you were guessing. Treat it as not learned yet.');
      }
      qDiv.querySelector('.explanation').classList.add('show');
      if (right) correct++;
      record.push({ q: qi, picked: picked === DONT_KNOW ? null : picked, correct: right, confidence: conf });
    });

    const total = quiz.questions.length;
    const pct = Math.round((correct / total) * 100);
    const passThreshold = quiz.pass_threshold_pct || 80;
    const passed = pct >= passThreshold;

    recordAttempt(ctx.slug, ctx.lessonId, {
      at: new Date().toISOString(),
      level: ctx.level || null,
      correct,
      total,
      passed,
      answers: record,
    });

    resultDiv.innerHTML = '';
    const result = document.createElement('div');
    result.className = 'quiz-result ' + (passed ? 'pass' : 'fail');
    const lines = [
      passed
        ? `Passed: ${correct}/${total} correct (${pct}%). Lesson marked complete.`
        : `${correct}/${total} correct (${pct}%), below the ${passThreshold}% bar. Read the explanations, then try again.`,
    ];
    if (confidentMisses) {
      lines.push(`${confidentMisses} confident ${confidentMisses === 1 ? 'miss' : 'misses'}: you were sure and wrong, which usually points to a misunderstanding. Start with ${confidentMisses === 1 ? 'that one' : 'those'}.`);
    }
    if (luckyGuesses) {
      lines.push(`${luckyGuesses} lucky ${luckyGuesses === 1 ? 'guess' : 'guesses'}: right, but you said you were guessing.`);
    }
    lines.forEach((text) => {
      const p = document.createElement('p');
      p.textContent = text;
      result.appendChild(p);
    });
    resultDiv.appendChild(result);

    wrap.querySelectorAll('input').forEach((i) => { i.disabled = true; });
    checkBtn.hidden = true;
    if (passed) {
      if (ctx.onPass) ctx.onPass();
    } else {
      retryBtn.hidden = false;
      retryBtn.focus();
    }
  });

  // A retry gets a fresh attempt with a new option order, so the reader has to
  // find the answer again rather than remember where it was.
  retryBtn.addEventListener('click', () => {
    const next = buildQuiz(quiz, { ...ctx, attempt: ctx.attempt + 1 });
    wrap.replaceWith(next);
    next.querySelector('.option input').focus({ preventScroll: true });
    next.querySelector('.question').scrollIntoView({ block: 'start' });
  });

  return wrap;
}

function showProblem(el, message) {
  const p = document.createElement('div');
  p.className = 'quiz-result fail';
  p.textContent = message;
  el.appendChild(p);
}

let renderToken = 0;

async function renderLesson(manifest, lessonId) {
  const token = ++renderToken; // a slower earlier render must not overwrite a newer one
  const lvl = level; // the level this render is for; a later switch bumps renderToken
  const lesson = manifest.lessons.find((l) => l.id === lessonId) || manifest.lessons[0];
  const progress = loadProgress(manifest.slug);
  renderSidebar(manifest, lesson.id, progress);

  document.title = `${lesson.title} — ${manifest.title}`;
  const article = document.getElementById('lesson-content');
  const quizContainer = document.getElementById('quiz-container');
  quizContainer.innerHTML = '';

  renderNav(manifest, lesson);

  if (lesson.stub) {
    article.innerHTML = `<h1>${esc(lesson.title)}</h1><blockquote>Not written yet — outline only. This section is planned next; see the repo README for the current build status.</blockquote>${lesson.outline ? marked.parse(lesson.outline) : ''}`;
    return;
  }

  let md;
  let usedVariant = false;
  let mdPath = `lessons/${lesson.id}/lesson.md`;
  try {
    const { res: mdRes, variant, path } = await fetchVariant(lesson.id, 'lesson', 'md', lvl);
    mdPath = path;
    if (!mdRes.ok) throw new Error(`HTTP ${mdRes.status}`);
    md = await mdRes.text();
    usedVariant = variant;
  } catch (e) {
    if (token !== renderToken) return;
    article.innerHTML = `<h1>${esc(lesson.title)}</h1>`;
    showProblem(article, `Could not load ${mdPath} (${e.message}). Check that the folder name matches the id in manifest.json.`);
    return;
  }
  if (token !== renderToken) return;
  article.innerHTML = marked.parse(md);
  if (lvl && !usedVariant) {
    const note = document.createElement('p');
    note.className = 'level-note';
    note.textContent = `No ${lvl} version of this lesson; showing the standard text.`;
    const first = article.firstElementChild;
    if (first && first.tagName === 'H1') first.after(note);
    else article.prepend(note);
  }

  let quiz = null;
  try {
    const { res: quizRes, path: quizPath } = await fetchVariant(lesson.id, 'quiz', 'json', lvl);
    if (quizRes.ok) {
      try {
        quiz = await quizRes.json();
      } catch (e) {
        if (token === renderToken) showProblem(quizContainer, `${quizPath} is not valid JSON (${e.message}), so this lesson has no quiz.`);
        return;
      }
    } else if (quizRes.status !== 404) {
      // a missing quiz is a 404; any other failure must not pass for a reading-only lesson
      if (token === renderToken) showProblem(quizContainer, `Could not load ${quizPath} (HTTP ${quizRes.status}), so the quiz did not load and the lesson is not marked complete.`);
      return;
    }
  } catch (e) {
    if (token === renderToken) showProblem(quizContainer, `Could not load this lesson's quiz (${e.message}), so it is not marked complete. Reload to try again.`);
    return;
  }
  if (token !== renderToken) return;

  if (quiz && quiz.questions && quiz.questions.length) {
    renderQuiz(quizContainer, quiz, {
      slug: manifest.slug,
      lessonId: lesson.id,
      level: lvl,
      onPass: () => {
        markComplete(manifest.slug, lesson.id);
        renderSidebar(manifest, lesson.id, loadProgress(manifest.slug));
      },
    });
  } else {
    // reading-only lesson: opening it counts as completing it (see FORMAT.md)
    markComplete(manifest.slug, lesson.id);
    renderSidebar(manifest, lesson.id, loadProgress(manifest.slug));
  }
}

function renderNav(manifest, lesson) {
  const idx = manifest.lessons.findIndex((l) => l.id === lesson.id);
  const prev = manifest.lessons[idx - 1];
  const next = manifest.lessons[idx + 1];
  const nav = document.getElementById('lesson-nav');
  nav.innerHTML = '';
  [[prev, '← ', ''], [next, '', ' →']].forEach(([target, before, after]) => {
    const a = document.createElement('a');
    if (target) {
      a.href = `?lesson=${target.id}`;
      a.textContent = before + target.title + after;
    } else {
      a.hidden = true;
    }
    nav.appendChild(a);
  });
}

async function initCourse() {
  initThemeSwitcher();
  const manifest = await loadManifest();
  document.getElementById('course-title').textContent = manifest.title;
  document.getElementById('course-subtitle').textContent = manifest.subtitle || '';

  normalizeLevels(manifest);
  level = resolveLevel(manifest, location.search);
  // ?level= only seeds the saved level; drop it so the URL never disagrees with the page after a switch
  const seeded = new URL(location.href);
  if (seeded.searchParams.has('level')) {
    seeded.searchParams.delete('level');
    history.replaceState(null, '', seeded);
  }
  initLevelSwitcher(manifest, async (value) => {
    level = value;
    storageSet(levelKey(manifest.slug), value);
    await renderLesson(manifest, currentLessonId(manifest));
  });

  await renderLesson(manifest, currentLessonId(manifest));

  window.addEventListener('popstate', async () => {
    await renderLesson(manifest, currentLessonId(manifest));
  });

  async function go(e) {
    const a = e.target.closest('a');
    if (!a || a.hidden) return;
    e.preventDefault();
    const url = new URL(a.href);
    history.pushState({}, '', url);
    await renderLesson(manifest, url.searchParams.get('lesson'));
    window.scrollTo(0, 0);
  }
  document.getElementById('lesson-list').addEventListener('click', go);
  document.getElementById('lesson-nav').addEventListener('click', go);
}

initCourse();

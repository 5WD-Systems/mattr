'use strict';

const APP_VERSION = '0.2.0';
const SCHEMA_VERSION = '0.2.0';
const KEY = 'stiCoachPrototypeState';
const REVIEWER_MINUTES = 15;
const MOM_IDLE_MINUTES = 5;

const defaults = {
  schemaVersion: SCHEMA_VERSION,
  appVersion: APP_VERSION,
  onboardingComplete: false,
  user: {
    userId: '',
    learnerName: '',
    experienceLevel: 'Never driven manual',
    preferredTone: 'Calm and direct',
    confidence: 1,
    safetyAcknowledgedAt: null,
    createdAt: null,
    updatedAt: null
  },
  dedication: {
    dedicationId: 'DEDICATION-001',
    message: 'You do not have to master it all at once. Learn the car, take your time, and come home safe.',
    author: 'Mom',
    createdAt: null,
    active: true
  },
  vehicle: {
    profileVersion: 1,
    updatedAt: null,
    baseline: {
      year: 2015,
      make: 'Subaru',
      model: 'WRX STI',
      engine: 'EJ25/EJ257',
      transmission: 'STI six-speed manual',
      drivetrain: 'All-wheel drive',
      dccd: 'Present'
    },
    components: {
      clutch: component('Clutch'),
      flywheel: component('Flywheel'),
      exhaust: component('Exhaust'),
      hillAssist: component('Hill assist')
    },
    changeLog: []
  },
  progress: {
    sessions: [],
    helpEvents: [],
    skills: {
      'Bite-point control': {
        skillId: 'SKILL-BITE-POINT',
        state: 'Not started',
        confidence: 1,
        evidenceRefs: [],
        lastPractisedAt: null,
        updatedAt: null
      }
    },
    milestones: []
  },
  momNotes: [],
  settings: {
    reducedMotion: false,
    textScale: 1,
    soundEnabled: false,
    momModePinHash: '53c2ca22474189820c578a2a15f9cc14078e3770dc1f8b227a95358f4fe84fca',
    momModePinSalt: 'c20fa7b25de1c51870af7d40',
    reviewerPinHash: 'f657bf197f05f9a819da70e1d3deb9553b848f592af5965eaea7fe38c9832ec6',
    reviewerPinSalt: '4841f5ff6710b7bb3e27b22e',
    reviewerModeExpiresAt: null,
    lastBackupAt: null,
    lastRestoreAt: null
  }
};

function component(name) {
  return {
    category: name,
    componentName: name,
    status: 'Unknown',
    configuration: 'Unknown',
    manufacturer: '',
    model: '',
    confirmationSource: '',
    dateConfirmed: null,
    notes: '',
    affectedGuidanceAreas: [],
    updatedAt: null
  };
}

let state = loadState();
let helpTopic = null;
let drill = null;
let glossary = [];
let lessons = [];
let helpAnswers = {};
let currentQuestionId = null;
let activeDrillStartedAt = null;
let momSessionExpiresAt = 0;
let momTimer = null;

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function merge(base, incoming) {
  if (Array.isArray(base)) return Array.isArray(incoming) ? incoming : base;
  if (base && typeof base === 'object') {
    const output = { ...base };
    for (const key of Object.keys(incoming || {})) {
      output[key] = key in base ? merge(base[key], incoming[key]) : incoming[key];
    }
    return output;
  }
  return incoming === undefined ? base : incoming;
}

function migrateState(raw) {
  if (!raw || typeof raw !== 'object') return deepClone(defaults);
  if (raw.schemaVersion === SCHEMA_VERSION) return merge(deepClone(defaults), raw);

  if (raw.schemaVersion === '0.1.0' || !raw.schemaVersion) {
    const migrated = deepClone(defaults);
    migrated.onboardingComplete = Boolean(raw.onboardingComplete);
    migrated.user.learnerName = raw.user?.learnerName || '';
    migrated.user.experienceLevel = raw.user?.experienceLevel || migrated.user.experienceLevel;
    migrated.user.confidence = numberInRange(raw.user?.confidence, 1, 5, 1);
    migrated.user.safetyAcknowledgedAt = raw.user?.safetyAcknowledged ? new Date().toISOString() : null;
    migrated.user.userId = raw.user?.userId || safeUuid();
    migrated.user.createdAt = raw.user?.createdAt || new Date().toISOString();
    migrated.user.updatedAt = new Date().toISOString();

    if (typeof raw.dedication === 'string') migrated.dedication.message = raw.dedication.replace(/\s*—\s*Mom\s*$/, '');
    migrated.dedication.createdAt = raw.dedication?.createdAt || new Date().toISOString();

    const oldVehicle = raw.vehicle || {};
    const oldComponents = oldVehicle.components || {};
    for (const key of Object.keys(migrated.vehicle.components)) {
      const old = oldComponents[key];
      if (!old) continue;
      migrated.vehicle.components[key] = merge(migrated.vehicle.components[key], old);
      if (old.status === 'Confirmed' && !old.configuration) migrated.vehicle.components[key].configuration = 'Aftermarket';
    }
    migrated.vehicle.updatedAt = oldVehicle.updatedAt || new Date().toISOString();

    migrated.progress.sessions = Array.isArray(raw.progress?.sessions) ? raw.progress.sessions : [];
    migrated.progress.helpEvents = Array.isArray(raw.progress?.helpEvents) ? raw.progress.helpEvents : [];
    if (raw.progress?.skills?.['Bite-point control']) {
      migrated.progress.skills['Bite-point control'] = merge(
        migrated.progress.skills['Bite-point control'],
        raw.progress.skills['Bite-point control']
      );
    }
    migrated.momNotes = Array.isArray(raw.momNotes) ? raw.momNotes : [];
    migrated.settings.reducedMotion = Boolean(raw.settings?.reducedMotion);
    migrated.settings.textScale = numberInRange(raw.settings?.textScale, 0.9, 1.3, 1);
    migrated.settings.lastBackupAt = raw.settings?.lastBackupAt || null;
    return migrated;
  }

  throw new Error(`Unsupported schema version: ${raw.schemaVersion}`);
}

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    const loaded = migrateState(raw);
    validateState(loaded);
    localStorage.setItem(KEY, JSON.stringify(loaded));
    return loaded;
  } catch (error) {
    console.warn('State load reset:', error.message);
    return deepClone(defaults);
  }
}

function saveState(candidate = state) {
  validateState(candidate);
  localStorage.setItem(KEY, JSON.stringify(candidate));
}

function validateState(candidate) {
  if (!candidate || typeof candidate !== 'object') throw new Error('State must be an object.');
  if (candidate.schemaVersion !== SCHEMA_VERSION) throw new Error('State schema is not supported.');
  if (!candidate.user || typeof candidate.user !== 'object') throw new Error('User profile is missing.');
  if (!candidate.vehicle?.components || typeof candidate.vehicle.components !== 'object') throw new Error('Vehicle profile is missing.');
  if (!Array.isArray(candidate.vehicle.changeLog)) throw new Error('Vehicle change log is invalid.');
  if (!Array.isArray(candidate.progress?.sessions)) throw new Error('Practice sessions are invalid.');
  if (!Array.isArray(candidate.progress?.helpEvents)) throw new Error('Help events are invalid.');
  if (!Array.isArray(candidate.progress?.milestones)) throw new Error('Milestones are invalid.');
  if (!Array.isArray(candidate.momNotes)) throw new Error('Mom notes are invalid.');
  if (!candidate.settings || typeof candidate.settings !== 'object') throw new Error('Settings are missing.');
}

async function init() {
  [helpTopic, drill, glossary, lessons] = await Promise.all([
    fetchJson('data/help-stall-launch.json'),
    fetchJson('data/drill-bite-point-hold.json'),
    fetchJson('data/glossary.json'),
    fetchJson('data/lessons.json')
  ]);

  expireReviewerModeIfNeeded();
  applyAccessibility();
  addEventListener('online', renderCurrent);
  addEventListener('offline', renderCurrent);
  document.addEventListener('click', touchMomSession, true);
  document.addEventListener('keydown', touchMomSession, true);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Service worker:', error.message));
  }

  render(state.onboardingComplete ? 'home' : 'onboarding');
}

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Unable to load ${path}.`);
  return response.json();
}

function el(id) {
  return document.getElementById(id);
}

function render(route) {
  window.currentRoute = route;
  window.scrollTo(0, 0);
  const renderer = {
    onboarding,
    home,
    help,
    practice,
    learn,
    progress,
    vehicle,
    profile,
    mom,
    momAuthor,
    settings,
    glossary: glossaryPage
  }[route] || home;
  renderer();
}

function renderCurrent() {
  render(window.currentRoute || (state.onboardingComplete ? 'home' : 'onboarding'));
}

function go(route) {
  if (window.currentRoute === 'momAuthor' && route !== 'momAuthor') closeMomSession();
  render(route);
}

function header(title, back = true) {
  const reviewer = reviewerActive();
  const network = navigator.onLine === false ? 'Offline' : 'Online';
  const reviewerBanner = reviewer
    ? `<div class="status-banner" role="status">Controlled reviewer mode — Technical Review content preview enabled for ${reviewerMinutesLeft()} more minute(s).</div>`
    : '';

  return `<header>
    ${back ? '<button class="back" onclick="go(\'home\')" aria-label="Back to home">←</button>' : ''}
    <div><div class="brand">MATTR</div><div class="version">Prototype ${APP_VERSION}</div></div>
    <div class="spacer"></div>
    <div class="header-meta"><span class="network ${network.toLowerCase()}">${network}</span><span class="small">${escapeHtml(title)}</span></div>
  </header>${reviewerBanner}`;
}

function nav(active = '') {
  return `<nav class="bottom-nav" aria-label="Primary">
    <button class="${active === 'help' ? 'active' : ''}" onclick="go('help')">Help</button>
    <button class="${active === 'practice' ? 'active' : ''}" onclick="go('practice')">Practice</button>
    <button class="${active === 'learn' ? 'active' : ''}" onclick="go('learn')">Learn</button>
    <button class="${active === 'progress' ? 'active' : ''}" onclick="go('progress')">Progress</button>
  </nav>`;
}

function shell(content, title = 'Home', back = true, active = '') {
  el('app').innerHTML = header(title, back) + `<main>${content}</main>` + (state.onboardingComplete ? nav(active) : '');
}

function onboarding(edit = false) {
  const clutch = onboardingComponentValue(state.vehicle.components.clutch);
  const exhaust = onboardingComponentValue(state.vehicle.components.exhaust);
  shell(`<div class="eyebrow">A gift for learning well</div>
    <h1>${edit ? 'Learner profile' : 'Welcome to MATTR'}</h1>
    <div class="dedication">${escapeHtml(state.dedication.message)} <span>— ${escapeHtml(state.dedication.author)}</span></div>

    <label for="name">Learner name</label>
    <input id="name" value="${escapeAttr(state.user.learnerName)}" placeholder="Name" autocomplete="name">

    <label for="exp">Experience</label>
    <select id="exp">${options([
      'Never driven manual',
      'Tried once or twice',
      'Practising basics',
      'Can drive but lacks confidence',
      'Returning after a long break'
    ], state.user.experienceLevel)}</select>

    <label for="tone">Preferred guidance tone</label>
    <select id="tone">${options(['Calm and direct', 'Extra reassurance', 'Brief and practical'], state.user.preferredTone)}</select>

    <label for="conf">Current confidence: <span id="confv">${state.user.confidence}</span>/5</label>
    <input id="conf" type="range" min="1" max="5" value="${state.user.confidence}" oninput="confv.textContent=this.value">

    <div class="card approved">
      <strong>Confirmed vehicle baseline</strong>
      <p>2015 Subaru WRX STI · EJ25/EJ257 · STI six-speed · AWD · DCCD present.</p>
    </div>

    <label for="onboardClutch">What is known about the clutch?</label>
    <select id="onboardClutch">${options(componentKnowledgeValues(), clutch)}</select>

    <label for="onboardExhaust">What is known about the exhaust?</label>
    <select id="onboardExhaust">${options(componentKnowledgeValues(), exhaust)}</select>

    <div class="card notice">
      <strong>Local and private</strong>
      <p class="small">Profile, progress, notes, and backups remain on this device unless you export a backup file.</p>
    </div>

    <label class="card checkbox-row">
      <input id="safe" type="checkbox" ${state.user.safetyAcknowledgedAt ? 'checked' : ''}>
      <span>I will use this app only while safely parked or with a supervising passenger.</span>
    </label>

    <div class="actions">
      <button class="primary wide" onclick="finishOnboarding(${edit})">${edit ? 'Save profile without resetting progress' : 'Begin with Help available'}</button>
      ${edit ? '<button class="ghost wide" onclick="go(\'settings\')">Cancel</button>' : ''}
    </div>`, edit ? 'Profile' : 'First run', edit, '');
}

function profile() {
  onboarding(true);
}

function finishOnboarding(edit = false) {
  try {
    const now = new Date().toISOString();
    if (!el('safe').checked) return alert('Safety acknowledgement is required.');

    const next = deepClone(state);
    const previousComponents = {
      clutch: componentSummary(next.vehicle.components.clutch),
      exhaust: componentSummary(next.vehicle.components.exhaust)
    };

    next.user.userId = next.user.userId || safeUuid();
    next.user.learnerName = el('name').value.trim();
    next.user.experienceLevel = el('exp').value;
    next.user.preferredTone = el('tone').value;
    next.user.confidence = Number(el('conf').value);
    next.user.safetyAcknowledgedAt = next.user.safetyAcknowledgedAt || now;
    next.user.createdAt = next.user.createdAt || now;
    next.user.updatedAt = now;
    next.dedication.createdAt = next.dedication.createdAt || now;

    applyKnowledgeSelection(next.vehicle.components.clutch, el('onboardClutch').value);
    applyKnowledgeSelection(next.vehicle.components.exhaust, el('onboardExhaust').value);
    next.vehicle.updatedAt = now;

    if (edit) {
      const changes = [];
      for (const key of ['clutch', 'exhaust']) {
        const currentSummary = componentSummary(next.vehicle.components[key]);
        if (currentSummary !== previousComponents[key]) {
          changes.push({
            changeId: safeUuid(),
            component: next.vehicle.components[key].componentName,
            previousSummary: previousComponents[key],
            newSummary: currentSummary,
            changedAt: now,
            reason: 'Onboarding profile update',
            affectedCoachingRules: affectedRulesFor(key),
            notificationIssued: true
          });
        }
      }
      if (changes.length) {
        next.vehicle.profileVersion += 1;
        next.vehicle.changeLog.push(...changes);
      }
    }

    next.onboardingComplete = true;
    saveState(next);
    state = next;
    alert(edit ? 'Profile updated. Existing progress was preserved.' : 'Profile saved. Your first recommendation is ready.');
    go('home');
  } catch (error) {
    alert(`Profile update failed: ${error.message}`);
  }
}

function home() {
  const name = state.user.learnerName ? `, ${escapeHtml(state.user.learnerName)}` : '';
  const next = recommendation();
  shell(`<div class="eyebrow">Parked-use driving companion</div>
    <h1>What do you need${name}?</h1>
    <p class="muted">One clear next step. No judgement.</p>
    <div class="card notice recommendation"><strong>Recommended next</strong><p>${escapeHtml(next.text)}</p></div>
    <div class="home-grid">
      <button class="home-card help-card" onclick="go('help')"><div><strong>I Need Help</strong><span>Tell me what happened in plain language.</span></div></button>
      <button class="home-card secondary" onclick="go('practice')"><div><strong>I’m Going to Practice</strong><span>Start a short, focused session.</span></div></button>
      <button class="home-card ghost" onclick="go('learn')"><div><strong>I Want to Learn</strong><span>Understand the car and the skill.</span></div></button>
      <button class="home-card progress-card" onclick="go('progress')"><div><strong>My Progress</strong><span>See sessions, confidence, and next steps.</span></div></button>
    </div>
    <div class="actions">
      <button class="ghost wide" onclick="go('vehicle')">Vehicle profile</button>
      <button class="ghost wide" onclick="go('settings')">Settings, Mom Mode, backup</button>
    </div>`, 'Home', false);
}

function contentGate(item, previewFn) {
  if (item.status === 'Approved' || reviewerActive()) return previewFn();
  return lockedContent(item.title, item.status);
}

function lockedContent(title, status) {
  return `<div class="card warning">
    <span class="pill review">${escapeHtml(status || 'Technical Review')}</span>
    <h1>${escapeHtml(title)}</h1>
    <p>This content is not available in learner mode until a qualified human reviewer approves it.</p>
    <p class="small">The prototype preserves the technical-review gate rather than exposing unapproved coaching.</p>
    <div class="actions"><button class="ghost wide" onclick="go('settings')">Open owner and reviewer controls</button></div>
  </div>`;
}

function help() {
  helpAnswers = {};
  currentQuestionId = helpTopic.questionFlow.start;
  shell(`<div class="eyebrow">What happened?</div>
    <h1>Describe it in everyday words.</h1>
    <div class="stack">
      <button class="choice" onclick="startHelp()">I stalled</button>
      <button class="choice" disabled>The car jerked <span class="muted">— later phase</span></button>
      <button class="choice" disabled>I smelled the clutch <span class="muted">— later phase</span></button>
      <button class="choice" disabled>I’m not sure what happened <span class="muted">— later phase</span></button>
    </div>
    <p class="small muted">Prototype scope intentionally proves one complete topic before scaling the catalogue.</p>`, 'Help', true, 'help');
}

function startHelp() {
  shell(contentGate(helpTopic, questionHtml), 'Help', true, 'help');
}

function questionHtml() {
  const question = helpTopic.questions.find(item => item.id === currentQuestionId);
  const index = helpTopic.questions.findIndex(item => item.id === currentQuestionId);
  return `<div class="question-count">Question ${index + 1} of up to ${helpTopic.questions.length}</div>
    <h1>${escapeHtml(question.text)}</h1>
    <div class="stack">${question.responses.map(response =>
      `<button class="choice" onclick="answerHelp('${escapeJs(question.id)}','${escapeJs(response)}')">${escapeHtml(response)}</button>`
    ).join('')}</div>
    <div class="card notice help-safety">
      <strong>Safety rule</strong>
      <p class="small">Smoke, fire, severe leaks, loss of braking or steering, overheating, severe vibration, or abnormal drivetrain impact override technique advice.</p>
    </div>`;
}

function answerHelp(questionId, value) {
  helpAnswers[questionId] = value;
  const transition = helpTopic.questionFlow.transitions[questionId]?.[value]
    || helpTopic.questionFlow.transitions[questionId]?.['*'];

  if (!transition) return showHelpResult();
  if (transition.resultRuleId) return showHelpResult(transition.resultRuleId);
  if (transition.evaluate) return showHelpResult();
  currentQuestionId = transition.nextQuestionId;
  shell(questionHtml(), 'Help', true, 'help');
}

function matchRule(forcedRuleId = null) {
  if (forcedRuleId) return helpTopic.rules.find(rule => rule.id === forcedRuleId);
  for (const rule of helpTopic.rules) {
    if (rule.else) continue;
    const matches = Object.entries(rule.if || {}).every(([key, value]) => helpAnswers[key] === value);
    if (matches) return rule;
  }
  return helpTopic.rules.find(rule => rule.else);
}

function vehicleModifier() {
  const clutch = state.vehicle.components.clutch;
  if (clutch.status === 'Confirmed' && clutch.configuration === 'Aftermarket') return helpTopic.vehicleModifiers.clutchConfirmedAftermarket;
  if (clutch.status === 'Confirmed' && clutch.configuration === 'Factory') return helpTopic.vehicleModifiers.clutchConfirmedFactory;
  if (clutch.status === 'Suspected') return helpTopic.vehicleModifiers.clutchSuspected;
  return helpTopic.vehicleModifiers.clutchUnknown;
}

function showHelpResult(forcedRuleId = null) {
  const rule = matchRule(forcedRuleId);
  const now = new Date().toISOString();
  const event = {
    helpEventId: safeUuid(),
    topicId: helpTopic.contentId,
    occurredAt: now,
    responses: { ...helpAnswers },
    ruleId: rule.id,
    classification: rule.classification,
    confidence: rule.confidence,
    safetyOverride: rule.safetyOverride || null,
    recommendedAction: rule.action,
    recommendedDrillId: rule.linkedDrillId || helpTopic.linkedDrillId,
    contentVersion: helpTopic.version,
    vehicleProfileVersion: state.vehicle.profileVersion
  };
  state.progress.helpEvents.push(event);
  saveState();

  const canDrill = !rule.safetyOverride && event.recommendedDrillId;
  shell(`<span class="pill review">${escapeHtml(helpTopic.status)}</span>
    <h1>${escapeHtml(rule.classification)}</h1>
    ${rule.safetyOverride ? `<div class="card safety"><strong>Safety override</strong><p>${escapeHtml(rule.safetyOverride)}</p></div>` : ''}
    <div class="result-section"><h2>What most likely happened</h2><p>${escapeHtml(rule.explanation)}</p></div>
    <div class="result-section"><h2>Why it may have happened</h2><p>${escapeHtml(rule.why)}</p></div>
    <div class="result-section"><h2>Confidence and uncertainty</h2><p>${escapeHtml(rule.confidence)}. ${escapeHtml(vehicleModifier())}</p></div>
    <div class="result-section"><h2>One next action</h2><div class="card notice"><strong>${escapeHtml(rule.action)}</strong></div></div>
    <div class="result-section"><h2>What not to do</h2><p>${escapeHtml(rule.doNot)}</p></div>
    <div class="result-section"><h2>When to stop and seek help</h2><p>${escapeHtml(rule.inspectionThreshold)}</p></div>
    <div class="actions">
      ${canDrill ? '<button class="primary wide" onclick="openDrill()">Open recommended bite-point drill</button>' : ''}
      <button class="ghost wide" onclick="go('home')">Return home</button>
    </div>`, 'Result', true, 'help');
}

function practice() {
  const next = recommendation();
  shell(`<h1>Practice</h1>
    <div class="card notice"><strong>Recommended now</strong><p>${escapeHtml(next.text)}</p>
      <button class="primary wide" onclick="openDrill()">Open bite-point drill</button>
    </div>
    <p class="small muted">Additional drills remain outside this prototype baseline.</p>`, 'Practice', true, 'practice');
}

function openDrill() {
  activeDrillStartedAt = new Date().toISOString();
  shell(contentGate(drill, drillHtml), 'Practice', true, 'practice');
}

function drillHtml() {
  return `<span class="pill review">${escapeHtml(drill.status)}</span>
    <h1>${escapeHtml(drill.title)}</h1>
    <p>${escapeHtml(drill.goal)}</p>
    <div class="card"><div class="kv"><span>Estimated duration</span><strong>${escapeHtml(drill.estimatedDuration)}</strong></div><div class="kv"><span>Repetition target</span><strong>${escapeHtml(drill.repetitionTarget)}</strong></div></div>
    <h2>Why this matters</h2><p>${escapeHtml(drill.whyItMatters)}</p>
    <h2>Before you start</h2><div class="card">${bulletList(drill.requirements)}</div>
    <h2>Steps</h2><div class="stack">${drill.steps.map((step, index) => `<div class="card"><strong>${index + 1}</strong><p>${escapeHtml(step)}</p></div>`).join('')}</div>
    <h2>Signs of improvement</h2><div class="card">${bulletList(drill.successIndicators)}</div>
    <h2>Stop conditions</h2><div class="card safety">${bulletList(drill.stopConditions)}</div>
    <div class="actions"><button class="primary wide" onclick="reviewDrill()">Finish and review session</button><button class="ghost wide" onclick="go('practice')">Exit without recording</button></div>`;
}

function reviewDrill() {
  shell(`<div class="eyebrow">End-of-session review</div>
    <h1>Record what happened</h1>
    <label for="completed">Was the session completed?</label>
    <select id="completed">${options(['Yes', 'Partly', 'No'], 'Yes')}</select>
    <label for="afterConfidence">How confident did you feel? <span id="afterConfidenceValue">${state.user.confidence}</span>/5</label>
    <input id="afterConfidence" type="range" min="1" max="5" value="${state.user.confidence}" oninput="afterConfidenceValue.textContent=this.value">
    <label for="wentWell">What went well?</label><textarea id="wentWell" maxlength="300"></textarea>
    <label for="difficult">What was difficult?</label><textarea id="difficult" maxlength="300"></textarea>
    <label for="observation">Optional supervisor observation</label><textarea id="observation" maxlength="300"></textarea>
    <label for="needsHelp">Did anything happen that needs Help?</label><select id="needsHelp">${options(['No', 'Yes', "I'm not sure"], 'No')}</select>
    <label for="nextChoice">Next preference</label><select id="nextChoice">${options(['Repeat this drill', 'Continue when ready'], 'Repeat this drill')}</select>
    <div class="actions"><button class="primary wide" onclick="completeDrill()">Save session</button></div>`, 'Session review', true, 'practice');
}

function completeDrill() {
  const now = new Date().toISOString();
  const session = {
    sessionId: safeUuid(),
    drillId: drill.contentId,
    startedAt: activeDrillStartedAt || now,
    completedAt: now,
    status: el('completed').value === 'Yes' ? 'Completed' : el('completed').value === 'Partly' ? 'Partially completed' : 'Not completed',
    confidenceBefore: state.user.confidence,
    confidenceAfter: Number(el('afterConfidence').value),
    learnerReflection: {
      wentWell: el('wentWell').value.trim(),
      difficult: el('difficult').value.trim(),
      needsHelp: el('needsHelp').value,
      nextChoice: el('nextChoice').value
    },
    instructorObservation: el('observation').value.trim(),
    relatedHelpEventIds: recentRelatedHelpIds(),
    vehicleProfileVersion: state.vehicle.profileVersion
  };
  state.progress.sessions.push(session);
  state.user.confidence = session.confidenceAfter;
  updateBitePointSkill(session);
  addMilestoneIfNeeded();
  saveState();
  activeDrillStartedAt = null;
  alert('Session saved. Completion does not require perfection.');
  if (session.learnerReflection.needsHelp !== 'No') return go('help');
  go('progress');
}

function updateBitePointSkill(session) {
  const skill = state.progress.skills['Bite-point control'];
  const completedCount = state.progress.sessions.filter(item => item.drillId === drill.contentId && item.status === 'Completed').length;
  skill.state = completedCount >= 3 ? 'Improving' : completedCount >= 1 ? 'Introduced' : 'Practising';
  skill.confidence = session.confidenceAfter;
  skill.lastPractisedAt = session.completedAt;
  skill.updatedAt = session.completedAt;
  skill.evidenceRefs = [...(skill.evidenceRefs || []), session.sessionId];
}

function addMilestoneIfNeeded() {
  if (state.progress.sessions.length === 1 && !state.progress.milestones.some(item => item.milestoneId === 'MILESTONE-FIRST-PRACTICE')) {
    state.progress.milestones.push({
      milestoneId: 'MILESTONE-FIRST-PRACTICE',
      title: 'First completed practice record',
      achievedAt: new Date().toISOString(),
      evidenceRefs: [state.progress.sessions[0].sessionId],
      displayedAt: new Date().toISOString()
    });
  }
}

function learn() {
  const visible = lessons.filter(item => item.status === 'Approved' || reviewerActive());
  if (!visible.length) {
    shell(lockedContent('Learning library', 'Technical Review'), 'Learn', true, 'learn');
    return;
  }
  shell(`<h1>Learn</h1><div class="stack">${visible.map(item => `<div class="card"><span class="pill ${item.status === 'Approved' ? 'approved' : 'review'}">${escapeHtml(item.status)}</span><h2>${escapeHtml(item.title)}</h2><p>${escapeHtml(item.objective)}</p><p class="small">Related practice: ${escapeHtml(item.relatedDrillId)}</p></div>`).join('')}</div>`, 'Learn', true, 'learn');
}

function progress() {
  const skill = state.progress.skills['Bite-point control'];
  const recentSessions = [...state.progress.sessions].reverse().slice(0, 3);
  const recentHelp = [...state.progress.helpEvents].reverse().slice(0, 3);
  const latestMomNote = state.momNotes.length ? state.momNotes[state.momNotes.length - 1] : null;
  const next = recommendation();
  shell(`<h1>Your progress</h1>
    <p>You are making progress. Confidence may rise and fall; it is not the same as competence.</p>
    <div class="card">
      <div class="kv"><span>Practice sessions</span><strong>${state.progress.sessions.length}</strong></div>
      <div class="kv"><span>Help events</span><strong>${state.progress.helpEvents.length}</strong></div>
      <div class="kv"><span>Bite-point control</span><strong>${escapeHtml(skill.state)}</strong></div>
      <div class="kv"><span>Confidence</span><strong>${skill.confidence}/5</strong></div>
      <div class="kv"><span>Milestones</span><strong>${state.progress.milestones.length}</strong></div>
    </div>
    <div class="card notice recommendation"><strong>Recommended next</strong><p>${escapeHtml(next.text)}</p></div>
    <h2>Recent practice</h2>
    ${recentSessions.length ? recentSessions.map(session => historyCard(`${drill.title} — ${session.status}`, session.completedAt, `Confidence ${session.confidenceBefore} → ${session.confidenceAfter}`)).join('') : emptyState('Complete your first practice session to begin tracking your journey.')}
    <h2>Recent Help</h2>
    ${recentHelp.length ? recentHelp.map(event => historyCard(event.classification, event.occurredAt, event.recommendedAction)).join('') : emptyState('No Help events recorded yet.')}
    <h2>Latest Mom note</h2>
    ${latestMomNote ? `<div class="card"><span class="pill">From Mom</span><p>${escapeHtml(latestMomNote.message)}</p><p class="small muted">${formatDate(latestMomNote.createdAt)}</p></div>` : emptyState('No saved notes yet.')}
    <h2>Vehicle updates</h2>
    ${state.vehicle.changeLog.length ? [...state.vehicle.changeLog].reverse().slice(0, 3).map(change => historyCard(change.component, change.changedAt, `${change.previousSummary} → ${change.newSummary}`)).join('') : emptyState('No vehicle profile changes recorded yet.')}
    <div class="actions"><button class="ghost wide" onclick="go('mom')">Mom notes</button></div>`, 'Progress', true, 'progress');
}

function vehicle() {
  shell(`<h1>Vehicle profile</h1>
    <div class="card approved"><strong>Confirmed baseline</strong><p>2015 Subaru WRX STI · EJ25/EJ257 · STI six-speed manual · AWD · DCCD present.</p></div>
    <p class="small muted">Profile version ${state.vehicle.profileVersion}. Historical sessions retain the version used when they were recorded.</p>
    ${componentEditor('clutch', 'Clutch')}
    ${componentEditor('flywheel', 'Flywheel')}
    ${componentEditor('exhaust', 'Exhaust')}
    ${componentEditor('hillAssist', 'Hill assist')}
    <div class="card notice"><strong>Why this matters</strong><p>Unknown and suspected components trigger cautious wording. Confirmed factory and confirmed aftermarket configurations are treated differently.</p></div>
    <div class="actions"><button class="primary wide" onclick="saveVehicle()">Save without resetting progress</button></div>`, 'Vehicle profile');
}

function componentEditor(key, label) {
  const item = state.vehicle.components[key];
  const statuses = key === 'hillAssist'
    ? ['Unknown', 'Suspected', 'Confirmed', 'Not installed']
    : ['Unknown', 'Suspected', 'Confirmed'];
  return `<section class="component-editor"><h2>${escapeHtml(label)}</h2>
    <label for="${key}Status">Evidence status</label><select id="${key}Status">${options(statuses, item.status)}</select>
    <label for="${key}Configuration">Configuration</label><select id="${key}Configuration">${options(['Unknown', 'Factory', 'Aftermarket'], item.configuration)}</select>
    <label for="${key}Maker">Manufacturer</label><input id="${key}Maker" value="${escapeAttr(item.manufacturer)}" placeholder="Enter only when supported by evidence">
    <label for="${key}Model">Model or part number</label><input id="${key}Model" value="${escapeAttr(item.model)}">
    <label for="${key}Source">Confirmation source</label><input id="${key}Source" value="${escapeAttr(item.confirmationSource)}" placeholder="Invoice, marking, inspection, installer record">
  </section>`;
}

function saveVehicle() {
  try {
    const next = deepClone(state);
    const changes = [];
    for (const key of ['clutch', 'flywheel', 'exhaust', 'hillAssist']) {
      const previous = next.vehicle.components[key];
      const updated = {
        ...previous,
        status: el(`${key}Status`).value,
        configuration: el(`${key}Configuration`).value,
        manufacturer: el(`${key}Maker`).value.trim(),
        model: el(`${key}Model`).value.trim(),
        confirmationSource: el(`${key}Source`).value.trim(),
        dateConfirmed: el(`${key}Status`).value === 'Confirmed' ? (previous.dateConfirmed || new Date().toISOString()) : null,
        updatedAt: new Date().toISOString()
      };
      validateComponent(updated, key);
      if (componentSummary(previous) !== componentSummary(updated)) {
        changes.push({
          changeId: safeUuid(),
          component: previous.componentName,
          previousSummary: componentSummary(previous),
          newSummary: componentSummary(updated),
          changedAt: updated.updatedAt,
          reason: updated.confirmationSource || 'User profile update',
          affectedCoachingRules: affectedRulesFor(key),
          notificationIssued: true
        });
      }
      next.vehicle.components[key] = updated;
    }

    if (!changes.length) return alert('No vehicle profile changes were detected.');
    next.vehicle.profileVersion += 1;
    next.vehicle.updatedAt = new Date().toISOString();
    next.vehicle.changeLog.push(...changes);
    saveState(next);
    state = next;
    alert(`Vehicle profile updated to version ${state.vehicle.profileVersion}. ${state.progress.sessions.length} existing session(s) and ${state.progress.helpEvents.length} Help event(s) were preserved.`);
    go('home');
  } catch (error) {
    alert(`Vehicle profile was not changed: ${error.message}`);
  }
}

function validateComponent(item, key) {
  if (item.status === 'Confirmed' && item.configuration === 'Unknown') throw new Error(`${item.componentName}: choose Factory or Aftermarket when status is Confirmed.`);
  if (item.status === 'Unknown' && item.configuration !== 'Unknown') throw new Error(`${item.componentName}: Unknown evidence status must keep configuration Unknown.`);
  if (item.status === 'Suspected' && item.configuration !== 'Aftermarket') throw new Error(`${item.componentName}: Suspected status is reserved for a suspected aftermarket configuration.`);
  if (item.status === 'Not installed' && item.configuration !== 'Unknown') throw new Error(`${item.componentName}: Not installed status must keep configuration Unknown.`);
  if (item.status === 'Not installed' && key !== 'hillAssist') throw new Error(`${item.componentName}: Not installed is not valid for this required vehicle system.`);
  if (item.status === 'Confirmed' && item.configuration === 'Aftermarket' && !item.confirmationSource) throw new Error(`${item.componentName}: add a confirmation source for confirmed aftermarket status.`);
}

function mom() {
  shell(`<h1>Mom notes</h1>
    <p>Notes are clearly separated from system coaching and remain local to this device.</p>
    ${state.momNotes.length ? [...state.momNotes].reverse().map(note => `<div class="card"><span class="pill">From Mom</span><p>${escapeHtml(note.message)}</p><p class="small muted">${formatDate(note.createdAt)}</p></div>`).join('') : emptyState('No saved notes yet.')}
    <div class="actions"><button class="secondary wide" onclick="enterMomMode()">Enter protected Mom Mode</button></div>`, 'Mom Mode');
}

async function enterMomMode() {
  const pin = prompt('Enter the 4-digit Mom Mode PIN');
  if (!pin || !(await verifyPin(pin, state.settings.momModePinSalt, state.settings.momModePinHash))) return alert('PIN not accepted.');
  startMomSession();
  go('momAuthor');
}

function momAuthor() {
  if (!momSessionActive()) return go('mom');
  shell(`<div class="eyebrow">Author mode</div>
    <h1>Mom Mode</h1>
    <div class="card notice"><strong>Protected local authoring</strong><p>This mode is for encouragement and observations, not hidden grading or surveillance. It locks automatically after ${MOM_IDLE_MINUTES} minutes of inactivity.</p></div>
    <label for="momText">Message for the next session</label><textarea id="momText" maxlength="240"></textarea>
    <div class="actions"><button class="primary wide" onclick="saveMomNote()">Save note and exit</button><button class="ghost wide" onclick="exitMomMode()">Exit without saving</button></div>`, 'Mom Mode');
}

function saveMomNote() {
  if (!momSessionActive()) return alert('Mom Mode timed out. Re-enter the PIN.');
  const message = el('momText').value.trim();
  if (!message) return alert('Enter a note.');
  const now = new Date().toISOString();
  state.momNotes.push({
    noteId: safeUuid(),
    createdAt: now,
    relatedSessionOrSkill: null,
    message,
    status: 'shown',
    authorType: 'mother',
    lastEditedAt: now
  });
  saveState();
  closeMomSession();
  go('progress');
}

function startMomSession() {
  momSessionExpiresAt = Date.now() + MOM_IDLE_MINUTES * 60_000;
  resetMomTimer();
}

function touchMomSession() {
  if (window.currentRoute !== 'momAuthor' || !momSessionActive()) return;
  momSessionExpiresAt = Date.now() + MOM_IDLE_MINUTES * 60_000;
  resetMomTimer();
}

function resetMomTimer() {
  clearTimeout(momTimer);
  const remaining = Math.max(0, momSessionExpiresAt - Date.now());
  momTimer = setTimeout(() => {
    closeMomSession();
    alert('Mom Mode locked after inactivity.');
    go('mom');
  }, remaining);
}

function momSessionActive() {
  return momSessionExpiresAt > Date.now();
}

function closeMomSession() {
  clearTimeout(momTimer);
  momTimer = null;
  momSessionExpiresAt = 0;
}

function exitMomMode() {
  closeMomSession();
  go('progress');
}

function settings() {
  const reviewer = reviewerActive();
  shell(`<h1>Settings and controls</h1>
    <div class="card warning"><strong>Technical-content control</strong><p>Only Approved content is available in learner mode. Reviewer mode is a time-limited owner-controlled preview.</p>
      <div class="actions">${reviewer
        ? '<button class="danger wide" onclick="disableReviewerMode()">Exit reviewer mode now</button>'
        : '<button class="secondary wide" onclick="enableReviewerMode()">Enter reviewer mode with PIN</button>'}
        <button class="ghost wide" onclick="changeReviewerPin()">Change reviewer PIN</button>
      </div>
    </div>
    <h2>Accessibility</h2>
    <label class="card checkbox-row"><input id="reducedMotion" type="checkbox" ${state.settings.reducedMotion ? 'checked' : ''} onchange="saveAccessibility()"><span>Reduce motion</span></label>
    <label for="textScale">Text size</label><select id="textScale" onchange="saveAccessibility()">${options(['0.9', '1', '1.1', '1.2', '1.3'], String(state.settings.textScale))}</select>
    <div class="actions">
      <button class="ghost wide" onclick="exportData()">Export complete backup</button>
      <label class="button ghost wide" for="importFile">Restore from backup<input class="hidden" id="importFile" type="file" accept="application/json" onchange="importData(this.files[0])"></label>
      <button class="ghost wide" onclick="go('glossary')">Unified search and glossary</button>
      <button class="ghost wide" onclick="go('profile')">Learner profile and dedication</button>
      <button class="ghost wide" onclick="go('mom')">Mom Mode</button>
      <button class="ghost wide" onclick="changeMomPin()">Change Mom Mode PIN</button>
    </div>
    <p class="small muted">Last backup: ${state.settings.lastBackupAt ? formatDate(state.settings.lastBackupAt) : 'Not yet exported'}<br>Last restore: ${state.settings.lastRestoreAt ? formatDate(state.settings.lastRestoreAt) : 'Not yet restored'}</p>`, 'Settings');
}

async function enableReviewerMode() {
  const pin = prompt('Enter the 6-digit reviewer PIN');
  if (!pin || !(await verifyPin(pin, state.settings.reviewerPinSalt, state.settings.reviewerPinHash))) return alert('Reviewer PIN not accepted.');
  state.settings.reviewerModeExpiresAt = new Date(Date.now() + REVIEWER_MINUTES * 60_000).toISOString();
  saveState();
  alert(`Reviewer mode enabled for ${REVIEWER_MINUTES} minutes.`);
  renderCurrent();
}

async function changeReviewerPin() {
  await changeProtectedPin('reviewer');
}

async function changeMomPin() {
  await changeProtectedPin('mom');
}

async function changeProtectedPin(kind) {
  const isReviewer = kind === 'reviewer';
  const label = isReviewer ? 'reviewer' : 'Mom Mode';
  const digits = isReviewer ? 6 : 4;
  const saltKey = isReviewer ? 'reviewerPinSalt' : 'momModePinSalt';
  const hashKey = isReviewer ? 'reviewerPinHash' : 'momModePinHash';
  const current = prompt(`Enter the current ${label} PIN`);
  if (!current || !(await verifyPin(current, state.settings[saltKey], state.settings[hashKey]))) return alert('Current PIN not accepted.');
  const next = prompt(`Enter a new ${digits}-digit ${label} PIN`);
  if (!new RegExp(`^\\d{${digits}}$`).test(next || '')) return alert(`Use exactly ${digits} digits.`);
  const confirm = prompt('Enter the new PIN again');
  if (next !== confirm) return alert('The new PIN entries did not match.');
  const salt = randomSalt();
  state.settings[saltKey] = salt;
  state.settings[hashKey] = await sha256Text(`${salt}:${next}`);
  if (isReviewer) state.settings.reviewerModeExpiresAt = null;
  saveState();
  alert(`${isReviewer ? 'Reviewer' : 'Mom Mode'} PIN changed.`);
  renderCurrent();
}

function randomSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function disableReviewerMode() {
  state.settings.reviewerModeExpiresAt = null;
  saveState();
  renderCurrent();
}

function reviewerActive() {
  expireReviewerModeIfNeeded();
  return Boolean(state.settings.reviewerModeExpiresAt && new Date(state.settings.reviewerModeExpiresAt).getTime() > Date.now());
}

function expireReviewerModeIfNeeded() {
  const expires = state.settings?.reviewerModeExpiresAt;
  if (expires && new Date(expires).getTime() <= Date.now()) {
    state.settings.reviewerModeExpiresAt = null;
    try { saveState(); } catch (_) {}
  }
}

function reviewerMinutesLeft() {
  return Math.max(1, Math.ceil((new Date(state.settings.reviewerModeExpiresAt).getTime() - Date.now()) / 60_000));
}

function saveAccessibility() {
  if (el('reducedMotion')) state.settings.reducedMotion = el('reducedMotion').checked;
  if (el('textScale')) state.settings.textScale = Number(el('textScale').value);
  saveState();
  applyAccessibility();
}

function applyAccessibility() {
  document.documentElement.style.setProperty('--text-scale', String(state.settings.textScale || 1));
  document.documentElement.dataset.reducedMotion = state.settings.reducedMotion ? 'true' : 'false';
}

function glossaryPage() {
  shell(`<h1>Unified search and glossary</h1>
    <input id="search" placeholder="Search everyday or technical terms" oninput="filterSearch(this.value)">
    <div id="searchList" class="stack search-results">${searchCards('')}</div>`, 'Search');
}

function filterSearch(query) {
  el('searchList').innerHTML = searchCards(query);
}

function searchCards(query) {
  const normalized = query.trim().toLowerCase();
  const records = buildSearchIndex().filter(record => {
    const matches = !normalized || record.searchText.includes(normalized);
    const permitted = record.status === 'Approved' || reviewerActive();
    return matches && permitted;
  });

  if (!records.length) {
    return emptyState(reviewerActive()
      ? 'No matching prototype content was found.'
      : 'No Approved learner content matches yet. Technical Review content remains hidden.');
  }

  return records.map(record => `<div class="card"><span class="pill ${record.status === 'Approved' ? 'approved' : 'review'}">${escapeHtml(record.status)}</span><span class="pill">${escapeHtml(record.type)}</span><h2>${escapeHtml(record.title)}</h2><p>${escapeHtml(record.summary)}</p></div>`).join('');
}

function buildSearchIndex() {
  const records = [];
  for (const item of glossary) records.push({ type: 'Glossary', title: item.term, summary: item.definition, status: item.status, searchText: `${item.term} ${item.definition} ${(item.aliases || []).join(' ')}`.toLowerCase() });
  records.push({ type: 'Help', title: helpTopic.title, summary: helpTopic.learnerPhrases.join(' · '), status: helpTopic.status, searchText: `${helpTopic.title} ${helpTopic.learnerPhrases.join(' ')} ${helpTopic.searchAliases.join(' ')}`.toLowerCase() });
  records.push({ type: 'Practice', title: drill.title, summary: drill.goal, status: drill.status, searchText: `${drill.title} ${drill.goal} ${(drill.searchAliases || []).join(' ')}`.toLowerCase() });
  for (const item of lessons) records.push({ type: 'Lesson', title: item.title, summary: item.objective, status: item.status, searchText: `${item.title} ${item.objective} ${(item.searchAliases || []).join(' ')}`.toLowerCase() });
  return records;
}

async function exportData() {
  try {
    const backupState = deepClone(state);
    const base = {
      backupFormat: 'STI-Coach-Portable-Backup',
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      entityCounts: entityCounts(backupState),
      state: backupState
    };
    const checksum = await sha256Text(stableStringify(base));
    const payload = { ...base, checksum: { algorithm: 'SHA-256', value: checksum } };
    downloadJson(payload, `mattr-backup-${new Date().toISOString().slice(0, 10)}.json`);
    state.settings.lastBackupAt = base.exportedAt;
    saveState();
    alert('Complete backup exported with schema validation and SHA-256 checksum.');
  } catch (error) {
    alert(`Backup export failed: ${error.message}`);
  }
}

async function importData(file) {
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text());
    let restored;

    if (incoming.backupFormat === 'STI-Coach-Portable-Backup') {
      const checksum = incoming.checksum?.value;
      if (!checksum) throw new Error('Backup checksum is missing.');
      const base = { ...incoming };
      delete base.checksum;
      const calculated = await sha256Text(stableStringify(base));
      if (calculated !== checksum) throw new Error('Backup checksum does not match.');
      restored = migrateState(incoming.state);
    } else {
      restored = migrateState(incoming);
    }

    validateState(restored);
    restored.settings.lastRestoreAt = new Date().toISOString();
    localStorage.setItem(KEY, JSON.stringify(restored));
    state = restored;
    applyAccessibility();
    alert('Backup restored. Current data was replaced only after full validation.');
    go('home');
  } catch (error) {
    alert(`Restore failed. Current data was not replaced: ${error.message}`);
  } finally {
    if (el('importFile')) el('importFile').value = '';
  }
}

function recommendation() {
  if (!state.progress.sessions.length) {
    return { id: 'DRILL-BITE-POINT-HOLD', text: 'Begin with the bite-point introduction and one short supervised practice.' };
  }
  const latest = state.progress.sessions[state.progress.sessions.length - 1];
  if (latest.learnerReflection?.nextChoice === 'Repeat this drill' || latest.confidenceAfter <= 2) {
    return { id: 'DRILL-BITE-POINT-HOLD', text: 'Repeat the bite-point hold drill in a safe, level area.' };
  }
  return { id: 'DRILL-BITE-POINT-HOLD', text: 'Repeat the bite-point hold drill until the engagement point feels easier to recognize.' };
}

function recentRelatedHelpIds() {
  return state.progress.helpEvents.slice(-3).map(item => item.helpEventId);
}

function componentKnowledgeValues() {
  return ['Unknown', 'Suspected aftermarket', 'Confirmed factory', 'Confirmed aftermarket'];
}

function onboardingComponentValue(item) {
  if (item.status === 'Suspected') return 'Suspected aftermarket';
  if (item.status === 'Confirmed' && item.configuration === 'Factory') return 'Confirmed factory';
  if (item.status === 'Confirmed' && item.configuration === 'Aftermarket') return 'Confirmed aftermarket';
  return 'Unknown';
}

function applyKnowledgeSelection(item, value) {
  if (value === 'Suspected aftermarket') {
    item.status = 'Suspected';
    item.configuration = 'Aftermarket';
  } else if (value === 'Confirmed factory') {
    item.status = 'Confirmed';
    item.configuration = 'Factory';
  } else if (value === 'Confirmed aftermarket') {
    item.status = 'Confirmed';
    item.configuration = 'Aftermarket';
  } else {
    item.status = 'Unknown';
    item.configuration = 'Unknown';
  }
  item.updatedAt = new Date().toISOString();
}

function componentSummary(item) {
  const details = [item.status, item.configuration, item.manufacturer, item.model].filter(Boolean);
  return details.join(' / ');
}

function affectedRulesFor(key) {
  return {
    clutch: ['HELP-STALL-LAUNCH', 'DRILL-BITE-POINT-HOLD'],
    flywheel: ['HELP-STALL-LAUNCH', 'DRILL-BITE-POINT-HOLD'],
    exhaust: ['HELP-STALL-LAUNCH sound interpretation'],
    hillAssist: ['Future hill-start guidance']
  }[key] || [];
}

function options(values, selected) {
  return values.map(value => `<option value="${escapeAttr(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${escapeHtml(value)}</option>`).join('');
}

function bulletList(items) {
  return items.map(item => `<p>• ${escapeHtml(item)}</p>`).join('');
}

function historyCard(title, date, detail) {
  return `<div class="card history-card"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail || '')}</p><p class="small muted">${formatDate(date)}</p></div>`;
}

function emptyState(message) {
  return `<div class="card muted">${escapeHtml(message)}</div>`;
}

function formatDate(value) {
  if (!value) return 'Not recorded';
  return new Date(value).toLocaleString();
}

function entityCounts(candidate) {
  return {
    practiceSessions: candidate.progress.sessions.length,
    helpEvents: candidate.progress.helpEvents.length,
    skills: Object.keys(candidate.progress.skills).length,
    milestones: candidate.progress.milestones.length,
    momNotes: candidate.momNotes.length,
    vehicleChanges: candidate.vehicle.changeLog.length
  };
}

function downloadJson(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function verifyPin(pin, salt, expectedHash) {
  if (!/^\d+$/.test(pin)) return false;
  return (await sha256Text(`${salt}:${pin}`)) === expectedHash;
}

async function sha256Text(text) {
  if (globalThis.crypto?.subtle?.digest) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  return sha256Fallback(text);
}

function sha256Fallback(input) {
  const ascii = unescape(encodeURIComponent(input));
  const maxWord = Math.pow(2, 32);
  let initialHash = sha256Fallback.initialHash;
  let constants = sha256Fallback.constants;

  if (!initialHash || !constants) {
    initialHash = [];
    constants = [];
    const isComposite = {};
    for (let candidate = 2; constants.length < 64; candidate += 1) {
      if (!isComposite[candidate]) {
        for (let multiple = candidate * candidate; multiple < 313; multiple += candidate) isComposite[multiple] = true;
        if (initialHash.length < 8) initialHash.push(Math.pow(candidate, 0.5) * maxWord | 0);
        constants.push(Math.pow(candidate, 1 / 3) * maxWord | 0);
      }
    }
    sha256Fallback.initialHash = initialHash;
    sha256Fallback.constants = constants;
  }

  const hash = initialHash.slice();
  const words = [];
  let message = ascii + '\x80';
  while (message.length % 64 !== 56) message += '\x00';

  for (let index = 0; index < message.length; index += 1) {
    words[index >> 2] |= message.charCodeAt(index) << ((3 - index) % 4) * 8;
  }

  const bitLength = ascii.length * 8;
  words[words.length] = Math.floor(bitLength / maxWord);
  words[words.length] = bitLength;

  for (let block = 0; block < words.length; block += 16) {
    const working = hash.slice();
    const schedule = words.slice(block, block + 16);

    for (let round = 0; round < 64; round += 1) {
      const w15 = schedule[round - 15];
      const w2 = schedule[round - 2];
      const a = working[0];
      const e = working[4];
      const word = round < 16 ? schedule[round] : (
        schedule[round - 16]
        + ((w15 >>> 7 | w15 << 25) ^ (w15 >>> 18 | w15 << 14) ^ (w15 >>> 3))
        + schedule[round - 7]
        + ((w2 >>> 17 | w2 << 15) ^ (w2 >>> 19 | w2 << 13) ^ (w2 >>> 10))
      ) | 0;
      schedule[round] = word;
      const temp1 = (
        working[7]
        + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7))
        + ((e & working[5]) ^ (~e & working[6]))
        + constants[round]
        + word
      ) | 0;
      const temp2 = (
        ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10))
        + ((a & working[1]) ^ (a & working[2]) ^ (working[1] & working[2]))
      ) | 0;
      working.unshift((temp1 + temp2) | 0);
      working[4] = (working[4] + temp1) | 0;
      working.pop();
    }

    for (let index = 0; index < 8; index += 1) hash[index] = (hash[index] + working[index]) | 0;
  }

  return hash.map(value => {
    let hex = '';
    for (let shift = 3; shift >= 0; shift -= 1) hex += ((value >> (shift * 8)) & 255).toString(16).padStart(2, '0');
    return hex;
  }).join('');
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function numberInRange(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function safeUuid() {
  return crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[character]);
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function escapeJs(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ');
}

window.go = go;
window.finishOnboarding = finishOnboarding;
window.startHelp = startHelp;
window.answerHelp = answerHelp;
window.openDrill = openDrill;
window.reviewDrill = reviewDrill;
window.completeDrill = completeDrill;
window.saveVehicle = saveVehicle;
window.enterMomMode = enterMomMode;
window.saveMomNote = saveMomNote;
window.exitMomMode = exitMomMode;
window.enableReviewerMode = enableReviewerMode;
window.disableReviewerMode = disableReviewerMode;
window.changeReviewerPin = changeReviewerPin;
window.changeMomPin = changeMomPin;
window.saveAccessibility = saveAccessibility;
window.exportData = exportData;
window.importData = importData;
window.filterSearch = filterSearch;

init().catch(error => {
  document.getElementById('app').innerHTML = `<main><h1>Prototype failed to load</h1><p>${escapeHtml(error.message)}</p></main>`;
});

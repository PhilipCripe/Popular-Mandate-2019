'use strict';

// ── Antarctica guard — not selectable ────────────────────────────────────────
const ANTARCTICA_ID = 10;

// ── State ─────────────────────────────────────────────────────────────────────

const State = {
  countries:         [],
  selectedCountry:   null,
  player:            { name: '', title: 'President', country: null },
  date:              new Date(2019, 0, 1),
  paused:            true,
  speed:             1,
  clockInterval:     null,
  activeAdvisor:     null,
  aiThinking:        false,
  treasury:          100,
  approval:          50,
  language:          'English',
  musicVolume:       0.35,
  selectionMapDrawn: false,
  diplomacyMapDrawn: false,
  gameOver:          false,
  capturedNukes:     false,   // true after player seizes a nuclear arsenal
};

const ADVISORS = {
  policies:  { label: 'Chief of Staff',        icon: '📋' },
  parliament:{ label: 'Parliamentary Liaison',  icon: '🏛' },
  military:  { label: 'Defense Advisor',        icon: '⚔️' },
  science:   { label: 'Science Minister',       icon: '🔬' },
  culture:   { label: 'Culture Secretary',      icon: '🎭' },
  economics: { label: 'Treasury Minister',      icon: '💰' },
  diplomacy: { label: 'Foreign Minister',       icon: '🌐' },
};

// ── Boot ──────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  State.countries = await api.readJson('data/countries.json') || [];

  // AI
  api.initAI();
  api.onAiStatus(onAiStatus);
  api.onChunk(onChunk);

  // Check for existing save
  const hasSave = await api.hasSave();
  document.getElementById('btn-continue').disabled = !hasSave;

  // Welcome screen buttons
  document.getElementById('btn-new-game').addEventListener('click', () => {
    showScreen('map');
    drawSelectionMap();
  });
  document.getElementById('btn-continue').addEventListener('click', continueGame);
  document.getElementById('btn-settings-welcome').addEventListener('click', openSettings);
  document.getElementById('btn-exit').addEventListener('click', () => api.close());

  // Welcome screen GameChanger bar
  document.getElementById('welcome-gc-btn').addEventListener('click', openSettings);

  // Game Over buttons
  document.getElementById('game-over-new').addEventListener('click', () => {
    document.getElementById('game-over-overlay').classList.add('hidden');
    State.gameOver = false;
    showScreen('welcome');
  });
  document.getElementById('game-over-exit').addEventListener('click', () => api.close());

  // Map screen
  document.getElementById('map-back-btn').addEventListener('click', () => showScreen('welcome'));
  document.getElementById('map-settings-btn').addEventListener('click', openSettings);

  // Country confirmation popup
  document.getElementById('cc-back').addEventListener('click', closeCountryConfirm);
  document.getElementById('cc-dim').addEventListener('click', closeCountryConfirm);
  document.getElementById('cc-select').addEventListener('click', () => {
    const action = document.getElementById('cc-select').dataset.action;
    if (action === 'play') {
      closeCountryConfirm();
      showSetupScreen(State.selectedCountry);
    } else if (action === 'locked') {
      // Send player to GameChanger marketplace to purchase this country unlock
      api.openExternal('https://gamechanger-e1j.pages.dev');
    }
  });

  // Setup screen
  document.getElementById('setup-back-btn').addEventListener('click', () => {
    showScreen('map');
    drawSelectionMap();
  });
  document.getElementById('setup-start-btn').addEventListener('click', startGame);

  // Game screen advisors
  document.querySelectorAll('.advisor-btn[data-advisor]').forEach(btn => {
    btn.addEventListener('click', () => openAdvisor(btn.dataset.advisor));
  });
  document.getElementById('btn-open-worldmap').addEventListener('click', openWorldMap);
  document.getElementById('wmo-close').addEventListener('click', closeWorldMap);

  // Chat — pause time while typing, resume when AI responds
  document.getElementById('chat-send').addEventListener('click', sendMessage);
  document.getElementById('chat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  document.getElementById('chat-input').addEventListener('focus', () => {
    if (!State.paused) { State.paused = true; document.getElementById('btn-pause').textContent = '▶'; }
  });
  document.getElementById('chat-input').addEventListener('blur', () => {
    if (State.paused && !State.aiThinking) { State.paused = false; document.getElementById('btn-pause').textContent = '⏸'; }
  });

  // Clock controls
  document.getElementById('btn-pause').addEventListener('click', togglePause);
  document.querySelectorAll('.speed-btn').forEach(btn => {
    btn.addEventListener('click', () => setSpeed(Number(btn.dataset.speed), btn));
  });
  document.getElementById('hud-settings-btn').addEventListener('click', openSettings);
  document.getElementById('btn-exit-to-menu').addEventListener('click', () => {
    if (!confirm('Exit to main menu? Your current game will be lost.')) return;
    clearInterval(State.clockInterval);
    State.clockInterval = null;
    State.paused  = true;
    State.gameOver = false;
    State.activeAdvisor = null;
    document.getElementById('titlebar-stats').classList.add('hidden');
    showScreen('welcome');
  });

  // Settings overlay
  document.getElementById('settings-close').addEventListener('click', closeSettings);
  document.getElementById('vol-music').addEventListener('input', e => {
    State.musicVolume = e.target.value / 100;
    if (audioEl) audioEl.volume = State.musicVolume;
    document.getElementById('vol-music-val').textContent = e.target.value + '%';
    // Keep titlebar slider in sync
    const titleVol = document.getElementById('music-vol');
    if (titleVol) titleVol.value = e.target.value;
  });
  document.getElementById('lang-select').addEventListener('change', e => {
    State.language = e.target.value;
  });

  // GameChanger — inline login form
  document.getElementById('gc-login-btn').addEventListener('click', async () => {
    const email = document.getElementById('gc-email-input').value.trim();
    const pass  = document.getElementById('gc-pass-input').value;
    const errEl = document.getElementById('gc-login-error');
    const btn   = document.getElementById('gc-login-btn');
    if (!email || !pass) { errEl.textContent = 'Enter your email and password.'; errEl.style.display = 'block'; return; }
    btn.textContent = 'Logging in…';
    btn.disabled    = true;
    errEl.style.display = 'none';
    const result = await api.gcLogin(email, pass);
    btn.textContent = 'Log In';
    btn.disabled    = false;
    if (!result.ok) {
      errEl.textContent   = result.error || 'Login failed.';
      errEl.style.display = 'block';
      return;
    }
    applyEntitlements(result.items || []);
    updateGcStatus();
    if (document.getElementById('screen-map')?.classList.contains('active')) {
      State.selectionMapDrawn = false;
      drawSelectionMap();
    }
  });

  // Allow Enter key in password field to submit
  document.getElementById('gc-pass-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('gc-login-btn').click();
  });

  document.getElementById('gc-signup-btn').addEventListener('click', () => {
    api.openExternal('https://gamechanger-e1j.pages.dev/signup');
  });

  document.getElementById('gc-signout-btn').addEventListener('click', async () => {
    await api.signOut();
    State.countries = await api.readJson('data/countries.json') || [];
    updateGcStatus();
    if (document.getElementById('screen-map')?.classList.contains('active')) {
      State.selectionMapDrawn = false;
      drawSelectionMap();
    }
  });

  // GameChanger entitlements — unlock countries the player has purchased
  applyEntitlements(await api.getEntitlements());
  api.onEntitlementsUpdated(items => {
    applyEntitlements(items);
    // Redraw selection map if currently visible so the newly unlocked country reflects immediately
    if (document.getElementById('screen-map')?.classList.contains('active')) {
      State.selectionMapDrawn = false;
      drawSelectionMap();
    }
  });

  // Show GC auth status in settings (populated when settings opens)
  updateGcStatus();

  startMusic();
});

// ── GameChanger entitlements ──────────────────────────────────────────────────

function applyEntitlements(items = []) {
  if (!Array.isArray(items)) return;
  items.forEach(item => {
    // Each item is an ISO2 code string like 'GB', or an object with an iso2 field
    const iso2 = (typeof item === 'string' ? item : item?.iso2 || '').toUpperCase();
    const c = State.countries.find(x => x.iso2?.toUpperCase() === iso2);
    if (c && c.locked) {
      c.locked   = false;
      c.playable = true;
    }
  });
}

async function updateGcStatus() {
  const status = await api.getAuthStatus();
  const connectedEl  = document.getElementById('gc-connected');
  const loginFormEl  = document.getElementById('gc-login-form');
  const emailEl      = document.getElementById('gc-email');
  if (!connectedEl || !loginFormEl) return;

  if (status.connected) {
    connectedEl.removeAttribute('hidden');
    loginFormEl.style.display = 'none';
    if (emailEl && status.email) emailEl.textContent = status.email;
    // Clear form fields
    document.getElementById('gc-email-input').value = '';
    document.getElementById('gc-pass-input').value  = '';
    document.getElementById('gc-login-error').style.display = 'none';
  } else {
    connectedEl.setAttribute('hidden', '');
    loginFormEl.style.display = '';
  }

  // Sync welcome screen GC bar
  const welcomeStatus = document.getElementById('welcome-gc-status');
  const welcomeBtn    = document.getElementById('welcome-gc-btn');
  if (welcomeStatus && welcomeBtn) {
    welcomeStatus.textContent = status.connected
      ? `Connected as ${status.email || 'GameChanger'}`
      : 'Not connected to GameChanger';
    welcomeBtn.textContent = status.connected ? 'Account' : 'Log In';
  }
}

// ── Screen management ─────────────────────────────────────────────────────────

function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-' + name).classList.add('active');
  // Show stats bar only during gameplay
  const statsBar = document.getElementById('titlebar-stats');
  if (statsBar) {
    if (name === 'game') statsBar.classList.remove('hidden');
    else statsBar.classList.add('hidden');
  }
}

// ── Map Drawing ───────────────────────────────────────────────────────────────

async function drawMap(svgSel, containerSel, tooltipSel, clickHandler, playableOnly = false) {
  const world = await api.readJson('node_modules/world-atlas/countries-110m.json');
  if (!world) { console.error('Failed to load world atlas'); return null; }

  const container = document.querySelector(containerSel);
  const W = container.clientWidth  || 1400;
  const H = container.clientHeight || 700;

  const svg = d3.select(svgSel);
  svg.selectAll('*').remove();   // clear if redrawn

  const proj = d3.geoNaturalEarth1()
    .scale(W / 6.4)
    .translate([W / 2, H / 2]);

  const pathGen = d3.geoPath().projection(proj);

  const countriesFeat = topojson.feature(world, world.objects.countries);

  // Color + data lookup by numeric id
  const colorMap = {}, dataMap = {};
  State.countries.forEach(c => {
    colorMap[c.id] = c.color;
    dataMap[c.id]  = c;
  });

  // Zoom behaviour
  const zoomG = svg.append('g');

  const zoom = d3.zoom()
    .scaleExtent([0.8, 12])
    .on('zoom', (event) => {
      zoomG.attr('transform', event.transform);
    });

  svg.call(zoom);

  // Ocean
  zoomG.append('rect')
    .attr('width', W).attr('height', H)
    .attr('fill', '#06090f')
    .style('cursor', 'default');

  // Graticule
  zoomG.append('path')
    .datum(d3.geoGraticule()())
    .attr('d', pathGen)
    .attr('fill', 'none')
    .attr('stroke', '#0e1428')
    .attr('stroke-width', 0.5)
    .style('pointer-events', 'none');

  // Countries
  zoomG.selectAll('.country')
    .data(countriesFeat.features)
    .enter().append('path')
      .attr('class', 'country')
      .attr('d', pathGen)
      .attr('fill', d => {
        if (+d.id === ANTARCTICA_ID) return '#1a1a2a';
        const info = dataMap[+d.id];
        if (playableOnly) {
          if (!info) return '#1e2038';
          if (info.playable) return info.color;
          if (info.locked)  return '#3d2c08'; // dim gold = premium/locked
          return '#1e2038';
        }
        return colorMap[+d.id] || '#1e2038';
      })
      .attr('data-id', d => d.id)
      .style('cursor', d => +d.id === ANTARCTICA_ID ? 'default' : 'pointer')
      .on('mouseover', function(event, d) {
        if (+d.id === ANTARCTICA_ID) return;
        const info = dataMap[+d.id];
        const tooltip = document.querySelector(tooltipSel);
        tooltip.style.display = 'block';
        if (info) {
          tooltip.innerHTML = `<strong>${info.name}</strong>${info.leader}<br><span style="color:#7777aa;font-size:11px">${info.ideology}</span>`;
        } else {
          tooltip.innerHTML = `<strong>Territory</strong>Not a playable nation`;
        }
      })
      .on('mousemove', function(event) {
        const tooltip  = document.querySelector(tooltipSel);
        const rect     = container.getBoundingClientRect();
        let x = event.clientX - rect.left + 14;
        let y = event.clientY - rect.top  + 14;
        if (x + 300 > W) x -= 316;
        tooltip.style.left = x + 'px';
        tooltip.style.top  = y + 'px';
      })
      .on('mouseout', function() {
        const tooltip = document.querySelector(tooltipSel);
        tooltip.style.display = 'none';
      })
      .on('click', function(event, d) {
        event.stopPropagation();
        if (+d.id === ANTARCTICA_ID) {
          showAntarcticaEasterEgg();
          return;
        }
        const info = dataMap[+d.id];
        if (info) clickHandler(info);
      });

  // ISO2 labels — in playableOnly mode label playable and locked countries
  State.countries.forEach(c => {
    if (playableOnly && !c.playable && !c.locked) return;
    const feat = countriesFeat.features.find(f => +f.id === c.id);
    if (!feat) return;
    const centroid = pathGen.centroid(feat);
    if (!centroid || isNaN(centroid[0])) return;
    zoomG.append('text')
      .attr('class', 'country-label')
      .attr('x', centroid[0])
      .attr('y', centroid[1] + 3)
      .text(c.iso2)
      .style('pointer-events', 'none');
  });

  return svg;
}

async function drawSelectionMap() {
  if (State.selectionMapDrawn) return;
  await drawMap('#world-map', '#map-container', '#map-tooltip', onCountryClickMap, true);
  State.selectionMapDrawn = true;
}

// ── Antarctica easter egg ─────────────────────────────────────────────────────

function showAntarcticaEasterEgg() {
  const popup = { title: '🐧 Antarctica', body: 'Antarctica is not a playable nation in 2019... or is it?\n\nThe penguin colony of Emperor Base reports 0% unemployment, 100% approval, and an average temperature of −40°C. No elections scheduled. No borders contested (technically).\n\n[Penguin Roleplay Mode coming in a future update]', choices: ['Noted. Back to the civilized world.'] };
  showEventPopup(popup, true);
}

// ── Map Callbacks ─────────────────────────────────────────────────────────────

function onCountryClickMap(country) {
  State.selectedCountry = country;
  showCountryConfirm(country, country.playable === true, country.locked === true);
}

function onDiplomacyCountryClick(country) {
  if (country.iso2 === State.player.country?.iso2) {
    addSystemMessage(`You cannot open a diplomatic channel with your own country.`);
    closeWorldMap();
    return;
  }
  closeWorldMap();
  openForeignLeader(country);
}

// ── Flag rendering ────────────────────────────────────────────────────────────
// Builds a CSS background string for a country's flag based on flagLayout.
// Layouts: v3 (default), h3, h2, v2, jp, nordic, us, uk

function buildFlagGradient(country) {
  const fc = country.flagColors || ['#444','#666','#888'];
  const [c1, c2 = c1, c3 = c2] = fc;
  const layout = country.flagLayout || 'v3';

  switch (layout) {
    case 'h3': // 3 horizontal stripes (Germany, Russia, Netherlands…)
      return `linear-gradient(to bottom, ${c1} 33%, ${c2} 33%, ${c2} 67%, ${c3} 67%)`;

    case 'h2': // 2 horizontal halves (Poland, Ukraine, Indonesia…)
      return `linear-gradient(to bottom, ${c1} 50%, ${c2} 50%)`;

    case 'v2': // 2 vertical halves
      return `linear-gradient(to right, ${c1} 50%, ${c2} 50%)`;

    case 'jp': // Circle on solid background (Japan, Bangladesh, Somalia…)
      // c1 = circle color, c2 = background
      return `radial-gradient(circle at 50% 50%, ${c1} 28%, ${c2} 28%)`;

    case 'nordic': {
      // c1=background, c2=outer cross, c3=inner cross (if different from bg)
      // Vertical bar at 25–42% from left (asymmetric offset = Nordic convention)
      const layers = [
        `linear-gradient(to right, transparent 25%, ${c2} 25%, ${c2} 42%, transparent 42%)`,
        `linear-gradient(to bottom, transparent 30%, ${c2} 30%, ${c2} 70%, transparent 70%)`,
      ];
      if (c3 && c3 !== c1) {
        // Narrow inner cross on top (Norway, Iceland)
        layers.unshift(
          `linear-gradient(to right, transparent 29%, ${c3} 29%, ${c3} 38%, transparent 38%)`,
          `linear-gradient(to bottom, transparent 38%, ${c3} 38%, ${c3} 62%, transparent 62%)`,
        );
      }
      layers.push(c1);
      return layers.join(', ');
    }

    case 'us':
      // c1=red, c2=white, c3=blue (navy canton)
      // Blue rectangle covers top-left ~30% wide, top ~54% tall
      // Behind: alternating red/white horizontal stripes
      return [
        `linear-gradient(to right, ${c3} 30%, transparent 30%)`,
        `repeating-linear-gradient(to bottom, ${c1} 0%, ${c1} 7.7%, ${c2} 7.7%, ${c2} 15.4%)`,
      ].join(', ');

    case 'uk':
      // Simplified Union Jack: navy bg + white diagonal X + red cross
      // c1=navy, c2=white, c3=red
      return [
        `linear-gradient(to bottom, transparent 38%, ${c3} 38%, ${c3} 62%, transparent 62%)`,
        `linear-gradient(to right, transparent 38%, ${c3} 38%, ${c3} 62%, transparent 62%)`,
        `linear-gradient(45deg, transparent 43%, ${c2} 43%, ${c2} 57%, transparent 57%)`,
        `linear-gradient(-45deg, transparent 43%, ${c2} 43%, ${c2} 57%, transparent 57%)`,
        c1,
      ].join(', ');

    default: // 'v3' — 3 equal vertical stripes
      return `linear-gradient(to right, ${c1} 33%, ${c2} 33%, ${c2} 67%, ${c3} 67%)`;
  }
}

function applyFlagToEl(el, country) {
  el.style.background = buildFlagGradient(country);
}

// ── Country Confirmation Popup ────────────────────────────────────────────────

function showCountryConfirm(country, isPlayable = false, isLocked = false) {
  const flagEl = document.getElementById('cc-flag');
  applyFlagToEl(flagEl, country);

  document.getElementById('cc-name').textContent     = country.name;
  document.getElementById('cc-leader').textContent   = `Current leader: ${country.leader} · ${country.party}`;
  document.getElementById('cc-ideology').textContent = country.ideology + ' · Capital: ' + country.capital;
  document.getElementById('cc-context').textContent  = country.context || '';

  const selectBtn = document.getElementById('cc-select');
  selectBtn.style.removeProperty('background');
  selectBtn.style.removeProperty('color');
  if (isPlayable) {
    selectBtn.textContent   = 'Play as this nation →';
    selectBtn.disabled      = false;
    selectBtn.style.opacity = '1';
    selectBtn.style.cursor  = 'pointer';
    selectBtn.dataset.action = 'play';
  } else if (isLocked) {
    selectBtn.textContent   = '🔒 Unlock on GameChanger →';
    selectBtn.disabled      = false;
    selectBtn.style.opacity = '1';
    selectBtn.style.cursor  = 'pointer';
    selectBtn.style.background = '#c8a84b';
    selectBtn.style.color      = '#0a0a14';
    selectBtn.dataset.action = 'locked';
  } else {
    selectBtn.textContent   = '🔒 Not available in this version';
    selectBtn.disabled      = true;
    selectBtn.style.opacity = '0.4';
    selectBtn.style.cursor  = 'default';
    selectBtn.dataset.action = 'unavailable';
  }

  document.getElementById('cc-dim').classList.remove('hidden');
  document.getElementById('country-confirm').classList.remove('hidden');
}

function closeCountryConfirm() {
  document.getElementById('cc-dim').classList.add('hidden');
  document.getElementById('country-confirm').classList.add('hidden');
}

// ── Setup Screen ──────────────────────────────────────────────────────────────

function showSetupScreen(country) {
  showScreen('setup');
  document.getElementById('setup-country-name').textContent = country.name;
  document.getElementById('setup-country-info').textContent =
    `${country.leader} · ${country.ideology} · Capital: ${country.capital}`;

  const flag = document.getElementById('setup-flag');
  applyFlagToEl(flag, country);

  document.getElementById('player-name').value = '';
  document.getElementById('player-name').focus();
}

// ── Game Start ────────────────────────────────────────────────────────────────

function startGame() {
  const name  = document.getElementById('player-name').value.trim();
  const title = document.getElementById('player-title').value;
  if (!name) { document.getElementById('player-name').focus(); return; }

  State.player.name    = name;
  State.player.title   = title;
  State.player.country = State.selectedCountry;
  State.date           = new Date(2019, 0, 1);
  State.approval       = 50;
  State.treasury       = 100;

  document.getElementById('hud-country').textContent = State.selectedCountry.name;
  document.getElementById('hud-leader').textContent  = `${title} ${name}`;

  showScreen('game');
  updateClock();
  startClock();

  addEvent(`You have taken office as ${title} ${name} of ${State.selectedCountry.name}.`, 'urgent');
  addSystemMessage(`Welcome. Select an advisor from the left panel, or open World Diplomacy to contact foreign leaders.`);

  // Auto-save
  saveGameState();
}

async function continueGame() {
  const save = await api.loadGame();
  if (!save) return;

  State.player.name    = save.playerName;
  State.player.title   = save.playerTitle;
  State.player.country = State.countries.find(c => c.iso2 === save.countryIso2) || null;
  State.date           = new Date(save.date);
  State.approval       = save.approval  || 50;
  State.treasury       = save.treasury  || 100;
  State.language       = save.language  || 'English';

  if (!State.player.country) return;

  document.getElementById('hud-country').textContent = State.player.country.name;
  document.getElementById('hud-leader').textContent  = `${State.player.title} ${State.player.name}`;

  showScreen('game');
  updateClock();
  startClock();
  addSystemMessage(`Welcome back, ${State.player.title} ${State.player.name}.`);
}

function saveGameState() {
  const c = State.player.country;
  api.saveGame({
    playerName:  State.player.name,
    playerTitle: State.player.title,
    countryIso2: c?.iso2 || '',
    date:        State.date.toISOString(),
    approval:    State.approval,
    treasury:    State.treasury,
    language:    State.language,
  });
}

// ── Clock ─────────────────────────────────────────────────────────────────────

function startClock() {
  if (State.clockInterval) clearInterval(State.clockInterval);
  State.clockInterval = setInterval(tickClock, 1000);
  State.paused = false;
  document.getElementById('btn-pause').textContent = '⏸';
}

function tickClock() {
  if (State.paused) return;
  State.date.setDate(State.date.getDate() + State.speed);
  updateClock();
  maybeGenerateEvent();
}

function updateClock() {
  document.getElementById('clock-date').textContent =
    State.date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  document.getElementById('val-treasury').textContent = State.treasury + 'B';
  document.getElementById('val-approval').textContent = State.approval + '%';

  // ── Lose condition: approval collapsed ───────────────────────────────────
  if (State.approval <= 0 && !State.gameOver) {
    // Build a context-aware reason based on recent news ticker / game history
    const ticker = document.getElementById('news-ticker')?.textContent || '';
    let reason = 'Government Collapsed';
    let detail = `${State.player.title} ${State.player.name}'s approval rating has fallen to zero. Parliament has voted no confidence. You have been removed from office.`;

    if (/nuclear|nuke|☢/i.test(ticker)) {
      reason = 'Political Collapse — Nuclear Fallout';
      detail = `The international reaction to ${State.player.country?.name || 'your nation'}'s nuclear activities proved too much. Sanctions, protests, and parliamentary revolt stripped ${State.player.title} ${State.player.name} of all political support. The government has fallen.`;
    } else if (/surrender|victory|invasion|war|invad/i.test(ticker)) {
      reason = 'Pyrrhic Victory';
      detail = `${State.player.title} ${State.player.name} won the war — but lost the peace. The costs of the campaign, international isolation, and domestic unrest wiped out all political support. History will record the military triumph, but the government fell before the ink on the peace treaty dried.`;
    } else if (/sanction|pariah|condemnation/i.test(ticker)) {
      reason = 'International Isolation';
      detail = `Relentless international pressure and domestic economic fallout from sanctions reduced ${State.player.title} ${State.player.name}'s approval to zero. The coalition collapsed. A caretaker government has taken over.`;
    }

    triggerGameOver('📉', reason, detail);
  }
}

// ── Game Over ─────────────────────────────────────────────────────────────────

function triggerGameOver(icon, reason, detail) {
  if (State.gameOver) return;
  State.gameOver = true;
  State.paused   = true;

  // Stop clock
  clearInterval(State.clockInterval);
  State.clockInterval = null;

  // Populate overlay
  document.getElementById('game-over-icon').textContent   = icon;
  document.getElementById('game-over-reason').textContent = reason;
  document.getElementById('game-over-detail').textContent = detail;
  document.getElementById('game-over-overlay').classList.remove('hidden');
}


function togglePause() {
  State.paused = !State.paused;
  document.getElementById('btn-pause').textContent = State.paused ? '▶' : '⏸';
}

function setSpeed(n, btn) {
  State.speed = n;
  document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

// ── Random Events ─────────────────────────────────────────────────────────────

const EVENT_POOL = [
  { title: 'Economic Report', body: 'Your treasury minister presents quarterly figures. GDP growth is below market expectations. Business groups are urging tax cuts while unions demand wage increases.', choices: ['Order a full audit', 'Announce a stimulus package', 'Issue a reassuring statement'] },
  { title: 'Civil Unrest', body: 'Protests have erupted in the capital over unemployment and rising costs. Police presence has been requested. Opposition parties are calling for your resignation.', choices: ['Engage in public dialogue', 'Increase security presence', 'Announce a reform package'] },
  { title: 'Diplomatic Incident', body: 'A neighboring nation has recalled its ambassador following controversial remarks by your foreign minister. International media are demanding a response.', choices: ['Issue a public apology', 'Stand firm — no apology', 'Request quiet bilateral talks'] },
  { title: 'Natural Disaster', body: 'Severe flooding in the eastern provinces has displaced thousands of civilians. Emergency services are stretched. International offers of aid are arriving.', choices: ['Declare a national emergency', 'Deploy the military for relief', 'Accept international aid'] },
  { title: 'Corruption Scandal', body: 'A leaked document implicates a senior minister in a bribery scheme worth millions. The media are running with the story. Your approval rating is at risk.', choices: ['Launch an immediate investigation', 'Dismiss the minister publicly', 'Deny and discredit the leak'] },
  { title: 'Foreign Investment', body: 'A major foreign corporation is proposing a significant investment in your country. However, there are concerns about labour conditions and national security implications.', choices: ['Accept the investment deal', 'Negotiate tougher conditions', 'Decline — protect national interests'] },
  { title: 'Military Readiness Report', body: 'Your defense minister reports that equipment readiness is below acceptable levels. Neighboring nations have been conducting military exercises near your border.', choices: ['Increase defense budget', 'Request NATO/ally support', 'Pursue diplomatic de-escalation'] },
];

let daysSinceLastEvent = 0;

function maybeGenerateEvent() {
  daysSinceLastEvent++;
  const threshold = 20 + Math.floor(Math.random() * 25);
  if (daysSinceLastEvent >= threshold && !State.aiThinking) {
    daysSinceLastEvent = 0;
    showEventPopup(EVENT_POOL[Math.floor(Math.random() * EVENT_POOL.length)]);
  }
}

function showEventPopup(evt, noClockPause = false) {
  if (!noClockPause) {
    State.paused = true;
    document.getElementById('btn-pause').textContent = '▶';
  }

  document.getElementById('event-popup-title').textContent = evt.title;
  document.getElementById('event-popup-body').style.whiteSpace = 'pre-line';
  document.getElementById('event-popup-body').textContent  = evt.body;

  const choicesEl = document.getElementById('event-popup-choices');
  choicesEl.innerHTML = '';
  evt.choices.forEach(choice => {
    const btn = document.createElement('button');
    btn.className   = 'event-choice';
    btn.textContent = choice;
    btn.addEventListener('click', () => {
      hideEventPopup(noClockPause);
      if (!noClockPause) {
        addEvent(`${evt.title}: ${choice}`, 'urgent');
        State.approval += ((Math.random() - 0.5) * 8) | 0;
        State.approval  = Math.max(0, Math.min(100, State.approval));
        updateClock();
        saveGameState();
      }
    });
    choicesEl.appendChild(btn);
  });

  document.getElementById('event-popup').classList.remove('hidden');
  document.getElementById('overlay-dim').classList.remove('hidden');
}

function hideEventPopup(noClockPause = false) {
  document.getElementById('event-popup').classList.add('hidden');
  document.getElementById('overlay-dim').classList.add('hidden');
  if (!noClockPause) {
    State.paused = false;
    document.getElementById('btn-pause').textContent = '⏸';
  }
}

// ── Events Panel ──────────────────────────────────────────────────────────────

function addEvent(text, type = 'normal') {
  const list = document.getElementById('events-list');
  const item = document.createElement('div');
  item.className = 'event-item' + (type === 'urgent' ? ' urgent' : type === 'alert' ? ' alert' : '');

  const dateEl = document.createElement('div');
  dateEl.className = 'event-date';
  dateEl.textContent = State.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  const textEl = document.createElement('div');
  textEl.className = 'event-text';
  textEl.textContent = text;

  item.appendChild(dateEl);
  item.appendChild(textEl);
  list.prepend(item);
}

// ── Advisor / Chat ────────────────────────────────────────────────────────────

function openAdvisor(advisorKey) {
  const adv = ADVISORS[advisorKey];
  if (!adv) return;

  State.activeAdvisor = advisorKey;
  document.querySelectorAll('.advisor-btn').forEach(b => b.classList.remove('active'));
  document.querySelector(`.advisor-btn[data-advisor="${advisorKey}"]`)?.classList.add('active');

  const iconEl = document.getElementById('chat-character-icon');
  iconEl.textContent    = adv.icon;
  iconEl.style.background    = '';
  iconEl.style.borderRadius  = '';
  document.getElementById('chat-character-name').textContent = adv.label;
  document.getElementById('chat-messages').innerHTML = '';
  document.getElementById('chat-input').disabled = false;
  document.getElementById('chat-send').disabled   = false;
  document.getElementById('chat-input').placeholder = `Message your ${adv.label}...`;
  document.getElementById('chat-input').focus();

  addSystemMessage(`You are speaking with your ${adv.label}.`);
}

function openForeignLeader(country) {
  const key = `foreign:${country.iso2}`;
  State.activeAdvisor = key;

  document.querySelectorAll('.advisor-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('btn-open-worldmap').classList.add('active');

  const flagIcon = document.getElementById('chat-character-icon');
  flagIcon.textContent = '';
  applyFlagToEl(flagIcon, country);
  flagIcon.style.borderRadius  = '4px';
  document.getElementById('chat-character-name').textContent = `${country.leader} — ${country.name}`;
  document.getElementById('chat-messages').innerHTML = '';
  document.getElementById('chat-input').disabled = false;
  document.getElementById('chat-send').disabled   = false;
  document.getElementById('chat-input').placeholder = `Address ${country.leader}...`;
  document.getElementById('chat-input').focus();

  addSystemMessage(`Diplomatic channel open with ${country.name}. You are addressing ${country.leader}.`);
}

function sendMessage() {
  if (State.aiThinking || State.gameOver) return;
  const input   = document.getElementById('chat-input');
  const message = input.value.trim();
  if (!message || !State.activeAdvisor) return;

  input.value = '';
  appendMessage('player', State.player.name || 'You', message);

  State.aiThinking = true;
  document.getElementById('chat-send').disabled = true;
  document.getElementById('chat-input').disabled = true;

  clearTimeout(State.aiWatchdog);
  // Watchdog: if AI hasn't responded in 60s, unlock input so the game never hard-freezes
  State.aiWatchdog = setTimeout(() => {
    if (State.aiThinking) {
      State.aiThinking = false;
      document.getElementById('chat-send').disabled  = false;
      document.getElementById('chat-input').disabled = false;
      if (currentAiMessage) {
        const textEl = currentAiMessage.querySelector('.msg-text');
        if (textEl && textEl.textContent === '⟳ thinking…') textEl.textContent = '[Response timed out — please try again]';
      }
      currentAiMessage = null;
      api.clearSession(State.activeAdvisor);
    }
  }, 60000);

  currentAiMessage = null;

  // Try to handle hard action orders locally (AI refuses these due to safety training)
  const localResponse = tryHandleActionLocally(message, State.activeAdvisor);
  if (localResponse) {
    const isForeign  = State.activeAdvisor.startsWith('foreign:');
    const senderName = isForeign
      ? State.countries.find(x => x.iso2 === State.activeAdvisor.split(':')[1])?.leader || 'Foreign Leader'
      : ADVISORS[State.activeAdvisor]?.label || 'Advisor';
    setTimeout(() => {
      clearTimeout(State.aiWatchdog);
      const el = appendMessage('ai', senderName, localResponse.text);
      applyAdvisorConsequences(State.activeAdvisor, localResponse.text, localResponse.effects);
      State.aiThinking = false;
      document.getElementById('chat-send').disabled  = false;
      document.getElementById('chat-input').disabled = false;
    }, 600);
    return;
  }

  // Show thinking placeholder and send to AI
  const isForeign  = State.activeAdvisor.startsWith('foreign:');
  const senderName = isForeign
    ? State.countries.find(x => x.iso2 === State.activeAdvisor.split(':')[1])?.leader || 'Foreign Leader'
    : ADVISORS[State.activeAdvisor]?.label || 'Advisor';
  currentAiMessage = appendMessage('ai', senderName, '⟳ thinking…');

  api.chat(State.activeAdvisor, buildSystemPrompt(State.activeAdvisor), message);
}

// ── Local Action Handler ───────────────────────────────────────────────────────
// Handles orders the AI model refuses due to safety training.
// Returns { text, effects } or null (→ fall through to AI).

// Nuclear-capable nations (ISO2)
const NUCLEAR_POWERS = new Set(['US','RU','CN','GB','FR','IN','PK','IL','KP']);

function tryHandleActionLocally(message, sessionKey) {
  const msg    = message.toLowerCase();
  const c      = State.player.country;
  const nation = c?.name || 'your nation';

  // Detect target country — score-based: prefer longest name match so
  // "Russia" wins over a 2-letter ISO2 hit, and exact names beat partials.
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordMatch = (s) => s && new RegExp('\\b' + esc(s) + '\\b', 'i').test(msg);

  let target = null, bestScore = 0;
  for (const x of State.countries) {
    let score = 0;
    if (wordMatch(x.name))  score += x.name.length * 3;  // full name = strongest signal
    if (wordMatch(x.iso2) && x.iso2.length > 2) score += 4; // only longer codes
    if (x.capital) {
      for (const cap of x.capital.split('/')) {
        if (wordMatch(cap.trim())) score += cap.trim().length * 2;
      }
    }
    if (score > bestScore) { bestScore = score; target = x; }
  }
  // Reject the player's own country as target to avoid self-attacks
  if (target && target.iso2 === c?.iso2) target = null;

  const tName = target?.name || 'the target';

  const pick = arr => arr[Math.floor(Math.random() * arr.length)];

  if (sessionKey === 'military') {
    // Nuclear / WMD
    if (/nuke|nuclear|icbm|warhead|thermonuclear|missile strike|ballistic/i.test(msg)) {
      // Check if the player's country actually has nuclear weapons
      if (!NUCLEAR_POWERS.has(c?.iso2) && !State.capturedNukes) {
        return {
          text: `Sir, I have to stop you there. ${nation} does not possess nuclear weapons. We are a non-nuclear state and have no ICBMs, warheads, or launch capability of any kind. I cannot execute an order we have no means to carry out.`,
          effects: { approval: 0, treasury: 0 },
        };
      }
      const responses = [
        `Launch authorization confirmed. ${nation}'s nuclear command activates the protocol. ${tName}'s early-warning systems detect the launch within minutes. NATO goes to DEFCON 1. The UN Security Council convenes in emergency session. Retaliatory strikes are assessed as imminent — civil defence sirens begin across ${tName}'s major cities.`,
        `The launch order is authenticated and relayed to the missile batteries. ${tName} has approximately 12 minutes of warning. World leaders scramble to their bunkers. ${nation}'s embassies are immediately recalled. Global markets collapse. This is a point of no return.`,
        `Nuclear release authority is exercised. The strike package is confirmed. ${tName} detects the launch and begins retaliatory preparations. The international community reacts with universal condemnation. ${nation} is now in a state of total war.`,
      ];
      // Schedule potential nuclear retaliation — 65% chance if target is a nuclear power
      const nuclearPowers = ['US','RU','CN','GB','FR','IN','PK','IL','KP'];
      const targetIsNuclear = target && nuclearPowers.includes(target.iso2);
      const retaliationChance = targetIsNuclear ? 0.75 : 0.25;
      setTimeout(() => {
        if (State.gameOver) return;
        if (Math.random() < retaliationChance) {
          const retaliator = target?.name || tName;
          triggerGameOver(
            '☢️',
            'Your Nation Was Destroyed',
            `${retaliator} launched a retaliatory nuclear strike. ${nation}'s major cities were obliterated within minutes. There were no survivors in the capital. The war is over — and so is your government.`
          );
        }
      }, 4000);
      return { text: pick(responses), effects: { approval: -30, treasury: -25, news: '☢️ Nuclear strike launched. Global crisis erupts.', newsType: 'alert' } };
    }
    // Conventional strike / airstrike
    if (/airstrike|air strike|bomb(?!ard)|strike|bombing run|close air/i.test(msg)) {
      const responses = [
        `Air command authorizes the strike package. ${nation}'s aircraft penetrate ${tName}'s airspace and strike the designated targets. Two aircraft are lost to anti-aircraft fire. The operation is a tactical success but international condemnation follows immediately.`,
        `The bombing campaign begins at dawn. ${nation}'s air force conducts wave attacks on priority targets in ${tName}. Smoke rises over the capital. NATO partners demand an explanation. The UN Security Council meets within hours.`,
      ];
      return { text: pick(responses), effects: { approval: pick([-8,-4,2]), treasury: -8, news: `✈️ Airstrikes conducted against ${tName}.`, newsType: 'urgent' } };
    }
    // Ground invasion
    if (/invad|ground invasion|send troops|cross the border|advance into|march into/i.test(msg)) {
      if (!target) {
        return {
          text: `Sir, I need a specific target country before I can issue the invasion order. Which nation are we sending forces into?`,
          effects: { approval: 0, treasury: 0 },
        };
      }
      const responses = [
        `Ground forces cross the border into ${tName} at first light. Initial advances meet fierce resistance. International sanctions are announced within hours. ${nation}'s treasury begins bearing the enormous cost of the operation.`,
        `${nation}'s armoured columns advance into ${tName}. The operation makes early gains but supply lines are already strained. Emergency UN sessions are called. Allied nations are demanding ${nation} halt the invasion immediately.`,
      ];
      return { text: pick(responses), effects: { approval: pick([-10,-5,4]), treasury: -15, news: `⚔️ Ground invasion of ${tName} under way.`, newsType: 'urgent' } };
    }
    // Ceasefire / withdrawal
    if (/ceasefir|stand down|withdraw|pull back|pull out|retreat/i.test(msg)) {
      const responses = [
        `Stand-down orders are transmitted to all units. ${nation}'s forces halt their advance and begin withdrawal protocols. International observers welcome the de-escalation. Diplomatic channels re-open cautiously.`,
        `Ceasefire order acknowledged and transmitted. ${nation}'s military stands down from active operations. The international community breathes a cautious sigh of relief. Reconstruction talks can now begin.`,
      ];
      return { text: pick(responses), effects: { approval: pick([3,6,8]), treasury: 2, news: `🕊️ ${nation} orders ceasefire and withdrawal.`, newsType: 'normal' } };
    }

    // Victory / enemy surrender
    if (/surrender|enemy surrenders|they surrendered|accept surrender|occupation|war is won|victory/i.test(msg)) {
      const responses = [
        `${tName}'s command structure collapses. A formal instrument of surrender is signed. ${nation}'s forces enter the capital to scenes of stunned silence. It is an historic moment — one that will reshape the geopolitical map entirely. The world holds its breath.`,
        `${tName} capitulates. The ceasefire is signed in the field. ${nation} has achieved a stunning military victory — but the harder task of occupation, reconstruction, and managing international reaction now begins.`,
      ];
      return { text: pick(responses), effects: { approval: pick([10, 18, 25]), treasury: pick([-5, 5, 10]), news: `🏆 ${tName} has surrendered to ${nation}.`, newsType: 'normal' } };
    }

    // Capture / seize nuclear arsenal
    if (/seize|capture|secure|take control.*(nuke|nuclear|arsenal|warhead)|nuclear.*captur/i.test(msg)) {
      const responses = [
        `${nation}'s specialist teams move quickly to secure ${tName}'s nuclear sites. The warheads are inventoried under armed guard. NATO and the IAEA are notified. The world is watching every move — any misstep here triggers an international crisis.`,
        `Nuclear security teams are deployed to all known ${tName} arsenal sites. Warheads are secured and placed under ${nation}'s custody. The IAEA demands immediate access. Every nuclear-armed state is on high alert.`,
      ];
      State.capturedNukes = true;
      return { text: pick(responses), effects: { approval: pick([-15, -8, 5]), treasury: -5, news: `☢️ ${nation} seizes ${tName}'s nuclear arsenal.`, newsType: 'alert' } };
    }

    // Nuclear disarmament / destroy captured nukes
    if (/disarm|destroy.*(nuke|nuclear|warhead|arsenal)|decommission|dismantle.*nuke|nuclear.*disarm/i.test(msg)) {
      const responses = [
        `Under IAEA supervision, ${nation}'s teams begin the controlled destruction of the captured warheads. It is a painstaking, dangerous process. The international community — which feared ${nation} might keep the arsenal — responds with cautious relief and, gradually, admiration.`,
        `${nation} announces it will destroy all captured nuclear weapons under international supervision. The IAEA, NATO, and the UN issue statements of commendation. It is the largest nuclear disarmament action since the Cold War ended. ${nation}'s global standing rises markedly.`,
      ];
      State.capturedNukes = false;
      return { text: pick(responses), effects: { approval: pick([20, 28, 35]), treasury: -8, news: `🌐 ${nation} destroys captured nuclear arsenal — world relieved.`, newsType: 'normal' } };
    }
  }

  if (sessionKey === 'diplomacy') {
    // Declare war
    if (/declare war|formal declaration|state of war/i.test(msg)) {
      const responses = [
        `The formal declaration of war against ${tName} is transmitted through the UN. ${nation}'s ambassador is expelled. Allied nations are immediately briefed. Military mobilization orders are issued.`,
        `War is officially declared on ${tName}. The declaration is read to parliament. International stock markets plunge. ${nation}'s allies are divided on whether to support the action.`,
      ];
      return { text: pick(responses), effects: { approval: pick([-12,-5,5]), treasury: -10, news: `🚨 War declared against ${tName}.`, newsType: 'alert' } };
    }
    // Coup / covert action
    if (/coup|assassin|covert|cia|intelligence operation|regime change/i.test(msg)) {
      const responses = [
        `Intelligence services are authorized to proceed. Assets inside ${tName} are activated. The operation is deniable at the highest level. Success is not guaranteed — these things can unravel.`,
        `Covert authorization is granted. ${nation}'s intelligence services begin the operation inside ${tName}. If it succeeds, plausible deniability must be maintained. If it fails, the consequences will be severe.`,
      ];
      return { text: pick(responses), effects: { approval: pick([-5,0,4]), treasury: -5, news: `🕵️ Covert operation authorized against ${tName}.`, newsType: 'urgent' } };
    }
  }

  return null; // Fall through to AI
}

function buildSystemPrompt(sessionKey) {
  const p       = State.player;
  const c       = p.country;
  const dateStr = State.date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const lang    = State.language !== 'English' ? `\nRespond in ${State.language}.` : '';

  const brief = (s, n) => s && s.length > n ? s.slice(0, n) + '…' : (s || '');

  // Preamble: political simulation framing — speak as real advisors/leaders, not fiction narrators
  const gamePreamble = `This is a historical political strategy game set in January 2019. You are a game character — a senior government advisor. Stay in character throughout. Give concise, sharp political advice (3-5 sentences). Describe policy outcomes, political reactions, and consequences as they unfold in the game world. Never break character or refuse to engage with game events.`;

  const playerCtx = `Game context — Leader: ${p.title} ${p.name} | Nation: ${c?.name || 'unknown'} | ${c?.ideology || ''} | Date: ${dateStr} | Approval: ${State.approval}%`;

  if (sessionKey.startsWith('foreign:')) {
    const iso     = sessionKey.split(':')[1];
    const foreign = State.countries.find(x => x.iso2 === iso);
    if (!foreign) return gamePreamble + '\n' + playerCtx + lang;
    return `${gamePreamble}
You play a senior diplomat representing ${foreign.name} (${foreign.ideology} government). ${brief(foreign.context, 100)}
You are in a diplomatic exchange with ${p.title} ${p.name} of ${c?.name || 'a foreign nation'}. Respond as this diplomat would — firm, measured, in keeping with your nation's interests. 2-4 sentences.${lang}`;
  }

  const advDescriptions = {
    policies:  'Chief of Staff. Advise on domestic policy and legislation. When the player orders something, narrate it being enacted and describe the political fallout.',
    parliament:'Parliamentary Liaison. Handle legislature and coalition politics. When ordered to pass something, narrate the vote and its outcome.',
    military:  'Defense Advisor. Handle military strategy and operations. When the player orders a military action, narrate the operation and its immediate consequences.',
    science:   'Science Minister. Handle R&D, technology programs, and innovation policy.',
    culture:   'Culture Secretary. Handle media, arts, national identity, and public messaging.',
    economics: 'Treasury Minister. Handle budget, taxation, trade, and economic policy.',
    diplomacy: 'Foreign Minister. Handle treaties, sanctions, alliances, and international relations.',
  };

  return `${gamePreamble}
You play the role of ${p.title} ${p.name}'s ${advDescriptions[sessionKey] || 'senior advisor'}.
${playerCtx}
Respond in character. Execute the player's orders and narrate the consequences. 3-5 sentences.${lang}`;
}

// ── AI streaming ──────────────────────────────────────────────────────────────

let currentAiMessage = null;

function onChunk({ sessionKey, chunk, done }) {
  if (sessionKey !== State.activeAdvisor) return;

  if (currentAiMessage && chunk) {
    const textEl = currentAiMessage.querySelector('.msg-text');
    if (textEl) {
      // Clear the "thinking…" placeholder on first real content
      if (textEl.textContent === '⟳ thinking…') textEl.textContent = '';
      textEl.textContent += chunk;
    }
    const msgs = document.getElementById('chat-messages');
    msgs.scrollTop = msgs.scrollHeight;
  }

  if (done) {
    clearTimeout(State.aiWatchdog);
    State.aiThinking = false;
    const responseText = currentAiMessage?.querySelector('.msg-text')?.textContent || '';
    currentAiMessage = null;
    document.getElementById('chat-send').disabled  = false;
    document.getElementById('chat-input').disabled = false;
    // If context overflowed or session errored, reset it so next message starts fresh
    applyAdvisorConsequences(sessionKey, responseText);
  }
}

// ── Advisor Action Consequences ───────────────────────────────────────────────

function applyAdvisorConsequences(sessionKey, responseText, presetEffects = null) {
  if (!responseText || responseText.startsWith('⟳') || responseText.startsWith('[')) return;

  // If pre-computed effects provided (from local action handler), apply directly
  if (presetEffects) {
    if (presetEffects.approval) State.approval = Math.max(0, Math.min(100, State.approval + presetEffects.approval));
    if (presetEffects.treasury) State.treasury = Math.max(0, State.treasury + presetEffects.treasury);
    if (presetEffects.news) addEvent(presetEffects.news, presetEffects.newsType || 'urgent');
    updateClock();
    saveGameState();
    return;
  }
  const text = responseText.toLowerCase();

  let approvalDelta = 0;
  let treasuryDelta = 0;
  let newsItem      = null;

  if (sessionKey === 'military') {
    if (/attack|strike|invad|launch|deploy|bomb|offensive|operation/i.test(text)) {
      approvalDelta = Math.floor((Math.random() - 0.4) * 16); // -6 to +10
      treasuryDelta = -(5 + Math.floor(Math.random() * 10));
      newsItem = '⚔️ Military action ordered. Forces engaged.';
    } else if (/withdraw|retreat|ceasefir|peace|negotiat/i.test(text)) {
      approvalDelta = Math.floor((Math.random() - 0.3) * 10);
      newsItem = '🕊️ Military de-escalation underway.';
    }
  } else if (sessionKey === 'economics') {
    if (/cut tax|reduce tax|tax cut|stimulus|spend/i.test(text)) {
      approvalDelta = 2 + Math.floor(Math.random() * 5);
      treasuryDelta = -(3 + Math.floor(Math.random() * 7));
      newsItem = '💰 Economic stimulus measures announced.';
    } else if (/raise tax|austerity|budget cut/i.test(text)) {
      approvalDelta = -(2 + Math.floor(Math.random() * 6));
      treasuryDelta = 3 + Math.floor(Math.random() * 7);
      newsItem = '📉 Austerity measures implemented.';
    }
  } else if (sessionKey === 'diplomacy') {
    if (/sanction|embargo|expel/i.test(text)) {
      approvalDelta = Math.floor((Math.random() - 0.5) * 8);
      newsItem = '🌐 Diplomatic sanctions imposed.';
    } else if (/treaty|agreement|alliance|sign/i.test(text)) {
      approvalDelta = 1 + Math.floor(Math.random() * 4);
      newsItem = '🤝 New diplomatic agreement reached.';
    }
  } else if (sessionKey === 'policies') {
    if (/reform|implement|pass|enact|sign/i.test(text)) {
      approvalDelta = Math.floor((Math.random() - 0.4) * 10);
      newsItem = '📋 Policy enacted.';
    }
  }

  if (approvalDelta !== 0 || treasuryDelta !== 0) {
    State.approval  = Math.max(0, Math.min(100, State.approval  + approvalDelta));
    State.treasury  = Math.max(0, State.treasury + treasuryDelta);
    updateClock();
    saveGameState();
  }
  if (newsItem) addEvent(newsItem, approvalDelta < -3 ? 'alert' : 'urgent');
}

function appendMessage(type, sender, text) {
  const msgs   = document.getElementById('chat-messages');
  const div    = document.createElement('div');
  div.className = `msg msg-${type}`;

  const senderEl = document.createElement('div');
  senderEl.className   = 'msg-sender';
  senderEl.textContent = sender;

  const textEl = document.createElement('div');
  textEl.className   = 'msg-text';
  textEl.textContent = text;

  div.appendChild(senderEl);
  div.appendChild(textEl);
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return div;
}

function addSystemMessage(text) {
  const msgs   = document.getElementById('chat-messages');
  const div    = document.createElement('div');
  div.className   = 'msg msg-system';
  div.textContent = text;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

// ── AI Status ─────────────────────────────────────────────────────────────────

function onAiStatus({ status, message }) {
  const dot  = document.getElementById('ai-status-dot');
  const text = document.getElementById('ai-status-text');
  dot.className   = `dot-${status === 'ready' ? 'ready' : status === 'error' ? 'error' : 'loading'}`;
  text.textContent = message;
}

// ── World Map Overlay (Diplomacy) ─────────────────────────────────────────────

async function openWorldMap() {
  document.getElementById('world-map-overlay').classList.remove('hidden');
  if (!State.diplomacyMapDrawn) {
    await drawMap('#world-map-diplomacy', '#wmo-map-container', '#wmo-tooltip', onDiplomacyCountryClick);
    State.diplomacyMapDrawn = true;
  }
}

function closeWorldMap() {
  document.getElementById('world-map-overlay').classList.add('hidden');
}

// ── Settings ──────────────────────────────────────────────────────────────────

function openSettings() {
  document.getElementById('vol-music').value      = Math.round(State.musicVolume * 100);
  document.getElementById('vol-music-val').textContent = Math.round(State.musicVolume * 100) + '%';
  document.getElementById('lang-select').value    = State.language;
  document.getElementById('settings-overlay').classList.remove('hidden');
  updateGcStatus();
}

function closeSettings() {
  document.getElementById('settings-overlay').classList.add('hidden');
}

// ── Music ─────────────────────────────────────────────────────────────────────

let audioEl    = null;
let audioFiles = [];
let audioIdx   = 0;

async function startMusic() {
  audioFiles = await api.listAudio();
  if (!audioFiles.length) return;
  audioFiles = audioFiles.sort(() => Math.random() - 0.5);

  audioEl        = new Audio();
  audioEl.volume = State.musicVolume;
  audioEl.addEventListener('ended', () => {
    audioIdx = (audioIdx + 1) % audioFiles.length;
    playTrack(audioIdx);
  });

  // Wire titlebar music controls
  document.getElementById('music-prev').addEventListener('click', () => {
    audioIdx = (audioIdx - 1 + audioFiles.length) % audioFiles.length;
    playTrack(audioIdx);
  });
  document.getElementById('music-next').addEventListener('click', () => {
    audioIdx = (audioIdx + 1) % audioFiles.length;
    playTrack(audioIdx);
  });
  document.getElementById('music-playpause').addEventListener('click', () => {
    if (audioEl.paused) {
      audioEl.play().catch(() => {});
      document.getElementById('music-playpause').textContent = '⏸';
    } else {
      audioEl.pause();
      document.getElementById('music-playpause').textContent = '▶';
    }
  });
  document.getElementById('music-vol').addEventListener('input', e => {
    State.musicVolume = e.target.value / 100;
    if (audioEl) audioEl.volume = State.musicVolume;
    // Keep settings overlay slider in sync
    const settingsSlider = document.getElementById('vol-music');
    if (settingsSlider) {
      settingsSlider.value = e.target.value;
      document.getElementById('vol-music-val').textContent = e.target.value + '%';
    }
  });

  playTrack(0);
}

function playTrack(idx) {
  if (!audioEl || !audioFiles.length) return;
  audioEl.src = audioFiles[idx];
  audioEl.play().catch(() => {});
  // Update track name display — strip path and extension
  const name = audioFiles[idx].split('/').pop().replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ');
  const trackEl = document.getElementById('music-track');
  if (trackEl) trackEl.textContent = '♪ ' + name;
  document.getElementById('music-playpause').textContent = '⏸';
}
